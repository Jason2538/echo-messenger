/**
 * 디스코드 스타일 채팅 뷰 (Cozy 메시지 스트림 + 호버 액션 바 + 꺾인 답장 + 우측 멤버 목록)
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

/** 디스코드 채팅 메인 영역 렌더링 */
export function renderDiscordChat({
  state,
  channel, // { roomId, kind: 'channel'|'dm', name, topic, presence, userId, typingUsers }
  messages,
  members,
  showMembers,
  onToggleMembers,
  onOpenMobileNav,
  onSendMessage,
  onReact,
  onEditMessage,
  onDeleteMessage,
}) {
  let replyTo = null;
  let editingMsg = null;
  let searchOpen = false;
  let searchQuery = '';

  const stage = el('div', { className: 'main-stage' });

  // 상단 채널/DM 헤더
  const searchInput = el('input', {
    className: 'input-pill',
    type: 'search',
    placeholder: '이 채널에서 검색',
    style: { width: '170px', minHeight: '30px', height: '30px', fontSize: '13px', display: 'none' },
    onInput: (e) => {
      searchQuery = e.target.value.trim().toLowerCase();
      renderMessages();
    },
  });

  const topbar = el(
    'header',
    { className: 'chat-topbar' },
    el(
      'button',
      {
        type: 'button',
        className: 'icon-btn mobile-only',
        'aria-label': '채널 목록 열기',
        onClick: onOpenMobileNav,
      },
      icon('back')
    ),
    el(
      'div',
      { className: 'chat-topbar-title' },
      channel.kind === 'channel'
        ? el('span', { className: 'channel-hash', text: '#' })
        : avatarEl({ id: channel.userId || channel.roomId, name: channel.name, size: 'xs', presence: channel.presence || 'online' }),
      el('span', { className: 'chat-topbar-name', text: channel.name }),
      channel.topic ? el('span', { className: 'chat-topbar-topic', text: channel.topic }) : null
    ),
    searchInput,
    el(
      'button',
      {
        type: 'button',
        className: 'icon-btn',
        'aria-label': '메시지 검색',
        onClick: () => {
          searchOpen = !searchOpen;
          searchInput.style.display = searchOpen ? 'block' : 'none';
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
      {
        type: 'button',
        className: `icon-btn ${showMembers ? 'active' : ''}`,
        'aria-label': '멤버 목록 표시',
        onClick: onToggleMembers,
      },
      icon('friends')
    )
  );

  // 메시지 스트림 영역
  const msgList = el('div', { className: 'dc-messages scroll-y' });
  const readMap = state.memberReadByRoom[channel.roomId] || {};

  const calcUnread = (msg) => {
    const others = Object.entries(readMap).filter(([uid]) => uid !== msg.senderId);
    return others.filter(([, seq]) => (seq || 0) < msg.seq).length;
  };

  const renderMessages = (scrollToBottom = false) => {
    msgList.innerHTML = '';

    // 채널/DM 환영 배너
    if (!searchQuery) {
      msgList.appendChild(
        el(
          'div',
          { className: 'dc-welcome' },
          channel.kind === 'channel'
            ? el('div', { className: 'dc-welcome-badge', text: '#' })
            : el('div', { style: { marginBottom: '10px' } }, avatarEl({ id: channel.userId || channel.roomId, name: channel.name, size: 'lg', presence: channel.presence })),
          el('h2', { text: channel.kind === 'channel' ? `#${channel.name}에 오신 것을 환영해요!` : channel.name }),
          el('p', {
            text:
              channel.kind === 'channel'
                ? `#${channel.name} 채널의 시작이에요. ${channel.topic || ''}`
                : `${channel.name}님과의 다이렉트 메시지 시작입니다.`,
          })
        )
      );
    }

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
        msgList.appendChild(el('div', { className: 'dc-date-divider', text: dateStr }));
      }

      const prev = filtered[idx - 1];
      const isMe = msg.senderId === state.me.userId;
      const isGrouped =
        prev &&
        prev.senderId === msg.senderId &&
        !msg.replyToSeq &&
        msg.createdAt - prev.createdAt < 5 * 60 * 1000;

      const unread = calcUnread(msg);

      const startReply = () => {
        replyTo = msg;
        editingMsg = null;
        updateReplyBanner();
        textarea.focus();
      };
      const startEdit = () => {
        editingMsg = msg;
        replyTo = null;
        textarea.value = msg.text || '';
        updateComposer();
        updateReplyBanner();
        textarea.focus();
      };
      const doDelete = () => {
        onDeleteMessage(channel.roomId, msg.seq);
        renderMessages();
      };
      const doReact = (emoji) => {
        onReact(channel.roomId, msg.seq, emoji);
        renderMessages();
      };

      const row = el('div', {
        className: `dc-msg ${!isGrouped ? 'group-start' : ''}`,
        dataset: { seq: String(msg.seq) },
      });

      // 답장 꺾인 연결선
      if (msg.replyToSeq) {
        const orig = messages.find((m) => m.seq === msg.replyToSeq);
        if (orig) {
          row.appendChild(
            el(
              'div',
              {
                className: 'dc-reply-ref',
                onClick: () => {
                  const target = msgList.querySelector(`.dc-msg[data-seq="${orig.seq}"]`);
                  if (target) {
                    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    target.classList.add('msg-highlight');
                    setTimeout(() => target.classList.remove('msg-highlight'), 1000);
                  }
                },
              },
              avatarEl({ id: orig.senderId, name: orig.senderName, size: 'xs' }),
              el('strong', { style: { color: orig.roleColor || 'var(--text-strong)' }, text: `@${orig.senderName}` }),
              el('span', { className: 'dc-reply-ref-text', text: orig.deletedAt ? '삭제된 메시지입니다' : orig.text || orig.fileName || '첨부파일' })
            )
          );
        }
      }

      // 아바타 또는 호버 타임스탬프
      if (!isGrouped) {
        row.appendChild(
          el('div', { className: 'dc-msg-avatar' }, avatarEl({ id: msg.senderId, name: msg.senderName, size: 'md' }))
        );
        row.appendChild(
          el(
            'div',
            { className: 'dc-msg-header' },
            el('span', {
              className: 'dc-msg-author',
              style: msg.roleColor ? { color: msg.roleColor } : null,
              text: msg.senderName,
            }),
            el('span', { className: 'dc-msg-time', text: `오늘 ${formatTime(msg.createdAt)}` }),
            unread > 0 ? el('span', { className: 'dc-msg-unread', title: `${unread}명 안 읽음`, text: String(unread) }) : null
          )
        );
      } else {
        row.appendChild(el('span', { className: 'dc-msg-hover-time', text: formatTime(msg.createdAt) }));
      }

      // 본문
      if (msg.deletedAt) {
        row.appendChild(el('div', { className: 'dc-msg-content deleted', text: '삭제된 메시지입니다' }));
      } else {
        if (msg.text) {
          const emojiOnly = !msg.replyToSeq && isEmojiOnly(msg.text);
          const contentEl = el('div', { className: `dc-msg-content ${emojiOnly ? 'emoji-only' : ''}` });
          renderTextWithLinks(contentEl, msg.text);
          if (msg.editedAt) {
            contentEl.appendChild(el('span', { className: 'dc-msg-edited', text: '(수정됨)' }));
          }
          row.appendChild(contentEl);
        }

        if (msg.type === 'image' && msg.imageUrl) {
          row.appendChild(
            el('img', {
              className: 'dc-img-embed',
              src: msg.imageUrl,
              alt: msg.fileName || '이미지',
              onClick: () => openLightbox({ src: msg.imageUrl, caption: msg.fileName }),
            })
          );
        }

        if (msg.type === 'file') {
          row.appendChild(
            el(
              'div',
              {
                className: 'dc-file-embed',
                onClick: () => showToast(`${msg.fileName} 다운로드`),
              },
              el('img', { src: filetypeIconPath(msg.fileName, msg.mimeType), alt: '파일' }),
              el(
                'div',
                { style: { flex: '1', minWidth: '0' } },
                el('div', { className: 'dc-file-name', text: msg.fileName }),
                el('div', { className: 'dc-file-size', text: formatBytes(msg.fileSize) })
              ),
              icon('download', 'icon icon-sm')
            )
          );
        }

        // 반응 칩
        if (msg.reactions && msg.reactions.length > 0) {
          row.appendChild(
            el(
              'div',
              { className: 'dc-reactions' },
              msg.reactions.map((r) =>
                el('button', {
                  type: 'button',
                  className: `dc-reaction-chip ${r.users.includes(state.me.userId) ? 'mine' : ''}`,
                  text: `${r.emoji} ${r.users.length}`,
                  onClick: () => doReact(r.emoji),
                })
              )
            )
          );
        }

        // 데스크톱 호버 플로팅 액션 툴바
        const hoverBar = el(
          'div',
          { className: 'dc-hover-actions' },
          el('button', { type: 'button', title: '좋아요', text: '❤️', onClick: () => doReact('❤️') }),
          el('button', { type: 'button', title: '최고', text: '👍', onClick: () => doReact('👍') }),
          el('button', { type: 'button', title: '답장', onClick: startReply }, icon('reply', 'icon icon-sm')),
          isMe && msg.type === 'text'
            ? el('button', { type: 'button', title: '수정', onClick: startEdit }, icon('edit', 'icon icon-sm'))
            : null,
          isMe
            ? el('button', { type: 'button', title: '삭제', style: { color: 'var(--danger)' }, onClick: doDelete }, icon('trash', 'icon icon-sm'))
            : null
        );
        row.appendChild(hoverBar);

        // 모바일 롱프레스 / 우클릭 컨텍스트 메뉴
        let pressTimer = null;
        const openMenu = () =>
          openContextMenu(msg, isMe, {
            onReply: startReply,
            onCopy: () => {
              navigator.clipboard?.writeText(msg.text || msg.fileName || '');
              showToast('메시지를 복사했어요');
            },
            onEdit: startEdit,
            onDelete: doDelete,
            onReact: doReact,
          });
        row.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          openMenu();
        });
        row.addEventListener('pointerdown', () => {
          pressTimer = setTimeout(openMenu, 480);
        });
        row.addEventListener('pointerup', () => clearTimeout(pressTimer));
        row.addEventListener('pointercancel', () => clearTimeout(pressTimer));
        row.addEventListener('pointermove', () => clearTimeout(pressTimer));
      }

      msgList.appendChild(row);
    });

    if (scrollToBottom) {
      requestAnimationFrame(() => {
        msgList.scrollTop = msgList.scrollHeight;
      });
    }
  };

  // 답장 / 수정 배너
  const replyBanner = el('div', { className: 'dc-reply-banner', style: { display: 'none' } });
  const composerBox = el('div', { className: 'dc-composer' });

  const updateReplyBanner = () => {
    replyBanner.innerHTML = '';
    if (!replyTo && !editingMsg) {
      replyBanner.style.display = 'none';
      composerBox.classList.remove('has-reply');
      return;
    }
    replyBanner.style.display = 'flex';
    composerBox.classList.add('has-reply');
    replyBanner.append(
      el('span', {
        text: editingMsg
          ? '메시지 수정 중 — Enter로 저장'
          : `${replyTo.senderName}님에게 답장 중`,
      }),
      el(
        'button',
        {
          type: 'button',
          className: 'icon-btn',
          style: { minWidth: '24px', minHeight: '24px' },
          onClick: () => {
            replyTo = null;
            editingMsg = null;
            updateReplyBanner();
          },
        },
        icon('close', 'icon icon-sm')
      )
    );
  };

  const textarea = el('textarea', {
    rows: '1',
    placeholder:
      channel.kind === 'channel'
        ? `#${channel.name}에 메시지 보내기`
        : `@${channel.name}에게 메시지 보내기`,
  });

  const sendBtn = el(
    'button',
    {
      type: 'button',
      className: 'dc-send-btn',
      'aria-label': '전송',
      onClick: () => handleSend(),
    },
    icon('send', 'icon icon-sm')
  );

  const updateComposer = () => {
    textarea.style.height = 'auto';
    textarea.style.height = textarea.value ? `${Math.min(textarea.scrollHeight, 120)}px` : '';
    sendBtn.classList.toggle('ready', textarea.value.trim().length > 0);
  };

  textarea.addEventListener('input', updateComposer);
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      handleSend();
      requestAnimationFrame(() => {
        textarea.value = '';
        updateComposer();
      });
    }
  });

  const handleSend = () => {
    const text = textarea.value.trim();
    if (!text) return;
    if (editingMsg) {
      onEditMessage(channel.roomId, editingMsg.seq, text);
      editingMsg = null;
    } else {
      onSendMessage(channel.roomId, text, replyTo?.seq || null);
      playChime();
      replyTo = null;
    }
    textarea.value = '';
    updateComposer();
    updateReplyBanner();
    renderMessages(true);
  };

  composerBox.append(
    el(
      'button',
      {
        type: 'button',
        className: 'icon-btn',
        'aria-label': '파일 업로드',
        onClick: () => openAttachModal(),
      },
      icon('plus')
    ),
    textarea,
    sendBtn
  );

  // 하단 입력 중 표시 바
  const typingBar = el('div', { className: 'dc-typing-bar' });
  if (channel.typingUsers && channel.typingUsers.length > 0) {
    typingBar.append(
      el(
        'span',
        { className: 'typing-dots' },
        el('span', { className: 'typing-dot' }),
        el('span', { className: 'typing-dot' }),
        el('span', { className: 'typing-dot' })
      ),
      el('strong', { style: { color: 'var(--text-strong)' }, text: channel.typingUsers.join(', ') }),
      el('span', { text: '님이 입력하고 있어요…' })
    );
  }

  const chatCol = el(
    'div',
    { className: 'chat-column' },
    msgList,
    el('div', { className: 'dc-composer-wrap' }, replyBanner, composerBox, typingBar)
  );

  // 우측 멤버 목록 사이드바
  const split = el('div', { className: 'chat-body-split' }, chatCol);
  if (showMembers) {
    const online = members.filter((m) => m.presence !== 'offline');
    const offline = members.filter((m) => m.presence === 'offline');
    const memSidebar = el(
      'aside',
      { className: 'members-sidebar scroll-y' },
      el('div', { className: 'members-group-title', text: `온라인 — ${online.length}` }),
      online.map((m) =>
        el(
          'div',
          { className: 'member-row' },
          avatarEl({ id: m.userId, name: m.displayName, size: 'sm', presence: m.presence }),
          el(
            'div',
            { style: { flex: '1', minWidth: '0' } },
            el('div', {
              style: { fontSize: '14px', fontWeight: '600', color: m.roleColor || 'var(--text-strong)' },
              text: m.displayName,
            }),
            m.statusMessage
              ? el('div', { className: 'channel-row-sub', text: m.statusMessage })
              : null
          )
        )
      ),
      offline.length > 0 ? el('div', { className: 'members-group-title', text: `오프라인 — ${offline.length}` }) : null,
      offline.map((m) =>
        el(
          'div',
          { className: 'member-row offline' },
          avatarEl({ id: m.userId, name: m.displayName, size: 'sm', presence: 'offline' }),
          el('div', { style: { fontSize: '14px', fontWeight: '500' }, text: m.displayName })
        )
      )
    );
    split.appendChild(memSidebar);
  }

  stage.append(topbar, split);
  renderMessages(true);
  return stage;
}

function openContextMenu(msg, isMe, { onReply, onCopy, onEdit, onDelete, onReact }) {
  const root = document.getElementById('overlay-root');
  if (!root) return;
  const close = () => {
    backdrop.classList.remove('open');
    setTimeout(() => backdrop.remove(), 160);
  };
  const backdrop = el(
    'div',
    { className: 'context-backdrop', onClick: close },
    el(
      'div',
      { className: 'reaction-bar', onClick: (e) => e.stopPropagation() },
      REACTIONS.map((emoji) =>
        el('button', { type: 'button', text: emoji, onClick: () => { onReact(emoji); close(); } })
      )
    ),
    el(
      'div',
      { className: 'context-menu', onClick: (e) => e.stopPropagation() },
      el('button', { type: 'button', onClick: () => { onReply(); close(); } }, el('span', { text: '답장하기' }), icon('reply', 'icon icon-sm')),
      msg.text ? el('button', { type: 'button', onClick: () => { onCopy(); close(); } }, el('span', { text: '텍스트 복사' }), icon('copy', 'icon icon-sm')) : null,
      isMe && msg.type === 'text'
        ? el('button', { type: 'button', onClick: () => { onEdit(); close(); } }, el('span', { text: '메시지 수정' }), icon('edit', 'icon icon-sm'))
        : null,
      isMe
        ? el('button', { type: 'button', className: 'danger', onClick: () => { onDelete(); close(); } }, el('span', { text: '메시지 삭제' }), icon('trash', 'icon icon-sm'))
        : null
    )
  );
  root.appendChild(backdrop);
  requestAnimationFrame(() => backdrop.classList.add('open'));
}

function openAttachModal() {
  let close;
  const content = el(
    'div',
    { className: 'list-card' },
    [
      { iconName: 'photo', label: '사진 · 동영상 업로드 (원본 / 고화질)' },
      { iconName: 'file', label: '대용량 파일 업로드 (Google Drive)' },
      { iconName: 'camera', label: '카메라로 촬영' },
    ].map((item) =>
      el(
        'button',
        {
          type: 'button',
          className: 'list-row pressable',
          onClick: () => {
            close();
            showToast('6단계에서 Google Drive 대용량 업로드가 연결됩니다');
          },
        },
        icon(item.iconName),
        el('div', { className: 'list-row-main', text: item.label })
      )
    )
  );
  close = openSheet({ title: '파일 첨부', content });
}
