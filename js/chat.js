/**
 * 채팅방 화면 — 블러 헤더, 연속 말풍선 묶기, 읽음 "1", 입력 중 점 3개, 답장/반응/수정/삭제, 방 내 검색, visualViewport 키보드 보정
 */
import {
  el,
  icon,
  avatarEl,
  openSheet,
  openLightbox,
  showToast,
  formatTime,
  formatBytes,
  filetypeIconPath,
  renderTextWithLinks,
  isEmojiOnly,
  playChime,
} from './ui/dom.js';

const REACTIONS = ['❤️', '👍', '😂', '😮', '😢', '🙏'];

/** 채팅방 화면 렌더링 */
export function renderChatScreen({
  state,
  room,
  messages,
  onBack,
  onOpenInfo,
  onSendMessage,
  onReact,
  onEditMessage,
  onDeleteMessage,
}) {
  let replyTo = null;
  let editingMsg = null;
  let searchOpen = false;
  let searchQuery = '';

  const screen = el('div', { className: 'screen screen-push' });

  // iOS 키보드 올라올 때 입력창 가림 방지 (visualViewport)
  const onViewportResize = () => {
    if (!window.visualViewport) return;
    screen.style.height = `${window.visualViewport.height}px`;
  };
  window.visualViewport?.addEventListener('resize', onViewportResize);

  // 상단 블러 헤더
  const headerSub = el('div', {
    className: `chat-header-sub ${room.typingUsers?.length ? 'typing' : ''}`,
    text: room.typingUsers?.length
      ? room.type === 'group'
        ? room.typingUsers.length > 1
          ? `${room.typingUsers.length}명이 입력 중…`
          : `${room.typingUsers[0]} 님이 입력 중…`
        : '입력 중…'
      : room.type === 'group'
      ? `멤버 ${room.members.length}명`
      : '온라인',
  });

  const searchBar = el('div', { className: 'search-box', style: { display: 'none', margin: '6px 12px' } });
  const searchInput = el('input', {
    type: 'search',
    placeholder: '이 방에서 메시지 검색',
    onInput: (e) => {
      searchQuery = e.target.value.trim().toLowerCase();
      renderMessages();
    },
  });
  searchBar.append(icon('search', 'icon icon-sm'), searchInput);

  // 1:1 방은 상대방 userId로 아바타 색상 통일
  const otherMember = room.type === 'dm' ? room.members.find((m) => m.userId !== state.me.userId) : null;
  const roomAvatarId = otherMember ? otherMember.userId : room.roomId;

  const navBar = el(
    'header',
    { className: 'nav-bar always-title scrolled' },
    el(
      'div',
      { className: 'nav-left', style: { minWidth: '44px' } },
      el('button', { className: 'icon-btn', type: 'button', 'aria-label': '뒤로', onClick: cleanupAndBack }, icon('back'))
    ),
    el(
      'div',
      { className: 'chat-header-info', style: { flex: '1' }, onClick: onOpenInfo },
      avatarEl({ id: roomAvatarId, name: room.title, size: 'sm' }),
      el(
        'div',
        { className: 'chat-header-text' },
        el('div', { className: 'chat-header-name', text: room.title }),
        headerSub
      )
    ),
    el(
      'div',
      { className: 'nav-right', style: { minWidth: 'auto' } },
      el(
        'button',
        {
          className: 'icon-btn',
          type: 'button',
          'aria-label': '방 안 검색',
          onClick: () => {
            searchOpen = !searchOpen;
            searchBar.style.display = searchOpen ? 'flex' : 'none';
            if (searchOpen) searchInput.focus();
            else {
              searchQuery = '';
              searchInput.value = '';
              renderMessages();
            }
          },
        },
        icon('search')
      ),
      el(
        'button',
        { className: 'icon-btn', type: 'button', 'aria-label': '방 정보', onClick: onOpenInfo },
        icon('info')
      )
    )
  );

  // 메시지 목록 영역
  const msgList = el('div', { className: 'chat-messages scroll-y' });

  // 읽음 수 계산: 보낸 사람 제외 멤버 중 lastReadSeq < seq 인 사람 수
  const calcUnread = (msg) => {
    const others = room.members.filter((m) => m.userId !== msg.senderId);
    return others.filter((m) => (m.lastReadSeq || 0) < msg.seq).length;
  };

  const renderMessages = (scrollToBottom = false) => {
    msgList.innerHTML = '';
    const filtered = searchQuery
      ? messages.filter((m) => (m.text || m.fileName || '').toLowerCase().includes(searchQuery))
      : messages;

    let lastDateStr = '';

    filtered.forEach((msg, idx) => {
      const dateStr = new Date(msg.createdAt).toLocaleDateString('ko-KR', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        weekday: 'short',
      });
      if (dateStr !== lastDateStr) {
        lastDateStr = dateStr;
        msgList.appendChild(el('div', { className: 'date-divider', text: dateStr }));
      }

      if (msg.type === 'system') {
        msgList.appendChild(el('div', { className: 'msg-system', text: msg.text }));
        return;
      }

      const prev = filtered[idx - 1];
      const next = filtered[idx + 1];
      const isMe = msg.senderId === state.me.userId;
      const samePrev =
        prev &&
        prev.type !== 'system' &&
        prev.senderId === msg.senderId &&
        msg.createdAt - prev.createdAt < 60000;
      const sameNext =
        next &&
        next.type !== 'system' &&
        next.senderId === msg.senderId &&
        next.createdAt - msg.createdAt < 60000;

      const bubble = buildBubble(msg, messages);

      // 길게 누르기 / 우클릭 컨텍스트 메뉴
      let pressTimer = null;
      const openMenu = () => openMessageContextMenu(msg, isMe, {
        onReply: () => {
          replyTo = msg;
          editingMsg = null;
          updateReplyBar();
          textarea.focus();
        },
        onCopy: () => {
          navigator.clipboard?.writeText(msg.text || msg.fileName || '');
          showToast('메시지를 복사했어요');
        },
        onEdit: () => {
          editingMsg = msg;
          replyTo = null;
          textarea.value = msg.text || '';
          updateComposerState();
          updateReplyBar();
          textarea.focus();
        },
        onDelete: () => {
          onDeleteMessage(room.roomId, msg.seq);
          renderMessages();
        },
        onReact: (emoji) => {
          onReact(room.roomId, msg.seq, emoji);
          renderMessages();
        },
      });

      bubble.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openMenu();
      });
      bubble.addEventListener('pointerdown', () => {
        pressTimer = setTimeout(openMenu, 460);
      });
      bubble.addEventListener('pointerup', () => clearTimeout(pressTimer));
      bubble.addEventListener('pointercancel', () => clearTimeout(pressTimer));
      bubble.addEventListener('pointermove', () => clearTimeout(pressTimer));

      const unread = calcUnread(msg);
      const meta = el(
        'div',
        { className: 'msg-meta' },
        unread > 0 ? el('span', { className: 'msg-unread', text: String(unread) }) : null,
        !sameNext ? el('span', { className: 'msg-time', text: formatTime(msg.createdAt) }) : null
      );

      // 반응 칩
      const reactionsEl =
        msg.reactions && msg.reactions.length > 0
          ? el(
              'div',
              { className: 'msg-reactions' },
              msg.reactions.map((r) =>
                el('button', {
                  type: 'button',
                  className: `reaction-chip ${r.users.includes(state.me.userId) ? 'mine' : ''}`,
                  text: `${r.emoji} ${r.users.length}`,
                  onClick: () => {
                    onReact(room.roomId, msg.seq, r.emoji);
                    renderMessages();
                  },
                })
              )
            )
          : null;

      const row = el(
        'div',
        {
          className: `msg-row ${isMe ? 'me' : 'other'} ${!samePrev ? 'group-start' : ''} ${!sameNext ? 'group-end' : ''}`,
          dataset: { seq: String(msg.seq) },
        },
        !isMe
          ? el(
              'div',
              { className: 'msg-avatar-slot' },
              !samePrev ? avatarEl({ id: msg.senderId, name: msg.senderName, size: 'sm' }) : null
            )
          : null,
        el(
          'div',
          { className: 'msg-col' },
          !isMe && !samePrev ? el('div', { className: 'msg-sender-name', text: msg.senderName }) : null,
          el('div', { className: 'msg-bubble-line' }, bubble, meta),
          reactionsEl
        )
      );

      msgList.appendChild(row);
    });

    // 입력 중 말풍선 (상대방이 타이핑 중일 때)
    if (room.typingUsers && room.typingUsers.length > 0 && !searchQuery) {
      msgList.appendChild(
        el(
          'div',
          { className: 'msg-row other group-start group-end' },
          el('div', { className: 'msg-avatar-slot' }, avatarEl({ id: roomAvatarId, name: room.typingUsers[0], size: 'sm' })),
          el(
            'div',
            { className: 'typing-bubble', 'aria-label': '상대방이 입력 중입니다' },
            el('span', { className: 'typing-dot' }),
            el('span', { className: 'typing-dot' }),
            el('span', { className: 'typing-dot' })
          )
        )
      );
    }

    if (scrollToBottom) {
      requestAnimationFrame(() => {
        msgList.scrollTop = msgList.scrollHeight;
      });
    }
  };

  // 답장 / 수정 미리보기 바
  const replyBar = el('div', { className: 'reply-preview-bar', style: { display: 'none' } });
  const updateReplyBar = () => {
    replyBar.innerHTML = '';
    if (!replyTo && !editingMsg) {
      replyBar.style.display = 'none';
      return;
    }
    replyBar.style.display = 'flex';
    replyBar.append(
      el(
        'div',
        { style: { flex: '1', minWidth: '0' } },
        el('div', {
          style: { fontWeight: '700', fontSize: '12px', color: 'var(--accent)' },
          text: editingMsg ? '메시지 수정 중' : `${replyTo.senderName} 에게 답장`,
        }),
        el('div', {
          style: {
            fontSize: '13px',
            color: 'var(--text-secondary)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          },
          text: editingMsg ? editingMsg.text : replyTo.text || replyTo.fileName || '첨부파일',
        })
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'icon-btn',
          style: { minWidth: '32px', minHeight: '32px' },
          onClick: () => {
            replyTo = null;
            editingMsg = null;
            updateReplyBar();
          },
        },
        icon('close', 'icon icon-sm')
      )
    );
  };

  // 하단 캡슐 입력창
  const textarea = el('textarea', {
    className: 'composer-textarea',
    rows: '1',
    placeholder: '메시지 입력',
  });

  const sendBtn = el(
    'button',
    {
      type: 'button',
      className: 'composer-send-btn',
      'aria-label': '전송',
      onClick: () => handleSend(),
    },
    icon('send', 'icon icon-sm')
  );

  const updateComposerState = () => {
    textarea.style.height = 'auto';
    textarea.style.height = textarea.value ? `${Math.min(textarea.scrollHeight, 112)}px` : '';
    sendBtn.classList.toggle('ready', textarea.value.trim().length > 0);
  };

  textarea.addEventListener('input', updateComposerState);
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      handleSend();
      requestAnimationFrame(() => {
        textarea.value = '';
        updateComposerState();
      });
    }
  });

  const handleSend = () => {
    const text = textarea.value.trim();
    if (!text) return;
    if (editingMsg) {
      onEditMessage(room.roomId, editingMsg.seq, text);
      editingMsg = null;
    } else {
      onSendMessage(room.roomId, text, replyTo?.seq || null);
      playChime();
      replyTo = null;
    }
    textarea.value = '';
    updateComposerState();
    updateReplyBar();
    renderMessages(true);
  };

  const attachBtn = el(
    'button',
    {
      type: 'button',
      className: 'icon-btn',
      style: { minWidth: '40px', minHeight: '40px' },
      'aria-label': '파일 첨부',
      onClick: () => openAttachSheet(),
    },
    icon('plus')
  );

  const composerWrap = el(
    'div',
    { className: 'chat-composer-wrap' },
    replyBar,
    el(
      'div',
      { className: 'chat-composer' },
      attachBtn,
      el('div', { className: 'composer-input-shell' }, textarea, sendBtn)
    )
  );

  function cleanupAndBack() {
    window.visualViewport?.removeEventListener('resize', onViewportResize);
    screen.classList.remove('visible');
    setTimeout(onBack, 280);
  }

  // 왼쪽 끝 스와이프 뒤로가기
  let startX = 0;
  screen.addEventListener('touchstart', (e) => {
    startX = e.touches[0].clientX;
  }, { passive: true });
  screen.addEventListener('touchend', (e) => {
    if (startX < 28 && e.changedTouches[0].clientX - startX > 80) {
      cleanupAndBack();
    }
  }, { passive: true });

  screen.append(navBar, searchBar, msgList, composerWrap);
  renderMessages(true);
  requestAnimationFrame(() => screen.classList.add('visible'));
  return screen;
}

/** 말풍선 콘텐츠 생성 */
function buildBubble(msg, allMessages) {
  if (msg.deletedAt) {
    return el('div', { className: 'msg-bubble deleted', text: '삭제된 메시지입니다' });
  }

  if (msg.type === 'image') {
    return el(
      'div',
      { className: 'msg-bubble msg-media' },
      el('img', {
        src: msg.imageUrl,
        alt: msg.fileName || '사진',
        onClick: () => openLightbox({ src: msg.imageUrl, caption: msg.fileName }),
      })
    );
  }

  if (msg.type === 'file') {
    return el(
      'div',
      {
        className: 'msg-bubble',
        style: { cursor: 'pointer' },
        onClick: () => showToast(`${msg.fileName} 다운로드`),
      },
      el(
        'div',
        { className: 'msg-file-card' },
        el('img', { src: filetypeIconPath(msg.fileName, msg.mimeType), alt: '파일 아이콘' }),
        el(
          'div',
          { className: 'msg-file-info' },
          el('div', { className: 'msg-file-name', text: msg.fileName }),
          el('div', { className: 'msg-file-size', text: formatBytes(msg.fileSize) })
        ),
        icon('download', 'icon icon-sm')
      )
    );
  }

  const emojiOnly = !msg.replyToSeq && isEmojiOnly(msg.text);
  const bubble = el('div', { className: `msg-bubble ${emojiOnly ? 'emoji-only' : ''}` });

  // 답장 인용 표시
  if (msg.replyToSeq) {
    const orig = allMessages.find((m) => m.seq === msg.replyToSeq);
    if (orig) {
      bubble.appendChild(
        el(
          'div',
          {
            className: 'msg-reply-quote',
            onClick: (e) => {
              e.stopPropagation();
              const target = document.querySelector(`.msg-row[data-seq="${orig.seq}"]`);
              if (target) {
                target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                target.classList.add('msg-highlight');
                setTimeout(() => target.classList.remove('msg-highlight'), 950);
              }
            },
          },
          el('div', { className: 'msg-reply-author', text: orig.senderName }),
          el('div', { text: orig.deletedAt ? '삭제된 메시지입니다' : orig.text || orig.fileName || '첨부파일' })
        )
      );
    }
  }

  const textSpan = el('span');
  renderTextWithLinks(textSpan, msg.text || '');
  bubble.appendChild(textSpan);

  if (msg.editedAt) {
    bubble.appendChild(el('span', { className: 'msg-edited', text: '수정됨' }));
  }
  return bubble;
}

/** 길게 누르기 컨텍스트 메뉴 (iOS 블러 배경 + 반응 바 + 액션 목록) */
function openMessageContextMenu(msg, isMe, { onReply, onCopy, onEdit, onDelete, onReact }) {
  if (msg.deletedAt) return;
  const root = document.getElementById('overlay-root');
  if (!root) return;

  const close = () => {
    backdrop.classList.remove('open');
    setTimeout(() => backdrop.remove(), 200);
  };

  const reactionBar = el(
    'div',
    { className: 'reaction-bar', onClick: (e) => e.stopPropagation() },
    REACTIONS.map((emoji) =>
      el('button', {
        type: 'button',
        text: emoji,
        onClick: () => {
          onReact(emoji);
          close();
        },
      })
    )
  );

  const menu = el(
    'div',
    { className: 'context-menu', onClick: (e) => e.stopPropagation() },
    el(
      'button',
      { type: 'button', onClick: () => { onReply(); close(); } },
      el('span', { text: '답장' }),
      icon('reply', 'icon icon-sm')
    ),
    msg.type === 'text'
      ? el(
          'button',
          { type: 'button', onClick: () => { onCopy(); close(); } },
          el('span', { text: '복사' }),
          icon('copy', 'icon icon-sm')
        )
      : null,
    isMe && msg.type === 'text'
      ? el(
          'button',
          { type: 'button', onClick: () => { onEdit(); close(); } },
          el('span', { text: '수정' }),
          icon('edit', 'icon icon-sm')
        )
      : null,
    isMe
      ? el(
          'button',
          { type: 'button', className: 'danger', onClick: () => { onDelete(); close(); } },
          el('span', { text: '모두에게 삭제' }),
          icon('trash', 'icon icon-sm')
        )
      : null
  );

  const backdrop = el('div', { className: 'context-backdrop', onClick: close }, reactionBar, menu);
  root.appendChild(backdrop);
  requestAnimationFrame(() => backdrop.classList.add('open'));
}

/** + 버튼 첨부 메뉴 시트 */
function openAttachSheet() {
  let closeSheet;
  const content = el(
    'div',
    { className: 'list-card' },
    [
      { iconName: 'photo', label: '사진 · 동영상 (원본 / 고화질 선택)' },
      { iconName: 'file', label: '대용량 파일 (크기 제한 없음)' },
      { iconName: 'camera', label: '카메라로 촬영' },
    ].map((item) =>
      el(
        'button',
        {
          type: 'button',
          className: 'list-row pressable',
          onClick: () => {
            closeSheet();
            showToast('6단계에서 Google Drive 대용량 업로드가 연결됩니다');
          },
        },
        icon(item.iconName),
        el('div', { className: 'list-row-main', text: item.label }),
        icon('chevron-right', 'icon icon-sm')
      )
    )
  );
  closeSheet = openSheet({ title: '첨부하기', content });
}
