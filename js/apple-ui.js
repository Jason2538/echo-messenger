/**
 * Echo 애플(iOS / iMessage) 디자인 전용 UI 렌더러
 * - 디스코드 모드와 100% 동일한 실제 GAS 백엔드 상태 및 콜백을 공유합니다.
 */
import {
  el,
  icon,
  avatarEl,
  openLightbox,
  showToast,
  formatTime,
  formatBytes,
  filetypeIconPath,
  renderTextWithLinks,
  isEmojiOnly,
  playChime,
} from './ui/dom.js';
import { uploadFileToRoom, resizeImageFile } from './upload.js';

let appleTab = 'rooms'; // rooms | friends | settings
let appleSearch = '';

function driveThumbUrl(id) {
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w1000`;
}
function driveDownloadUrl(id) {
  return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;
}

/** 애플 스타일 전체 앱 렌더링 */
export function renderAppleApp({
  state,
  activeRoomId,
  onSelectRoom,
  onCloseRoom,
  onOpenDm,
  onSendMessage,
  onTypingChange,
  onReact,
  onEditMessage,
  onDeleteMessage,
  onFileUploaded,
  onOpenAddFriend,
  onOpenCreateGroup,
  onOpenSettings,
  onSwitchToDiscord,
}) {
  const shell = el('div', { className: 'apple-shell' });
  const totalUnread = state.rooms.reduce((s, r) => s + (r.unreadCount || 0), 0);

  // 왼쪽(모바일 기본) 패널: 채팅 / 친구 / 설정 탭
  const sidePane = el('div', { className: 'apple-sidebar-pane' });
  const scroller = el('div', {
    className: 'scroll-y',
    style: { flex: '1', paddingBottom: 'calc(66px + var(--safe-bottom))' },
  });

  if (appleTab === 'rooms') {
    const nav = el(
      'header',
      { className: 'apple-nav' },
      el('button', {
        type: 'button',
        className: 'icon-btn',
        style: { color: 'var(--apple-accent)', fontSize: '13px', fontWeight: '600', padding: '0 8px' },
        text: 'Discord UI',
        title: '디스코드 디자인으로 전환',
        onClick: onSwitchToDiscord,
      }),
      el('div', { className: 'apple-nav-title', text: '채팅' }),
      el('button', { type: 'button', className: 'icon-btn', style: { color: 'var(--apple-accent)' }, onClick: onOpenCreateGroup, 'aria-label': '새 그룹' }, icon('compose'))
    );

    const searchInput = el('input', {
      type: 'search',
      placeholder: '검색',
      value: appleSearch,
      onInput: (e) => {
        appleSearch = e.target.value.trim().toLowerCase();
        renderRoomRows();
      },
    });

    const listBox = el('div');
    const renderRoomRows = () => {
      listBox.innerHTML = '';
      const list = state.rooms.filter(
        (r) => !appleSearch || r.title.toLowerCase().includes(appleSearch) || (r.lastMessagePreview || '').toLowerCase().includes(appleSearch)
      );
      if (list.length === 0) {
        listBox.appendChild(
          el(
            'div',
            { style: { textAlign: 'center', padding: '48px 20px', color: 'var(--apple-sub)' } },
            el('img', { src: 'assets/illustrations/empty-chats.svg', style: { width: '130px', margin: '0 auto 10px' } }),
            el('div', { style: { fontWeight: '700', color: 'var(--apple-text)' }, text: '대화가 아직 없어요' }),
            el('div', { style: { fontSize: '13px', marginTop: '4px' }, text: '친구 탭에서 아이디를 추가해 대화를 시작해 보세요.' })
          )
        );
        return;
      }
      for (const r of list) {
        const other = r.type === 'dm' ? r.members.find((m) => m.userId !== state.me.userId) : null;
        listBox.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: `apple-room-cell ${activeRoomId === r.roomId ? 'active' : ''}`,
              onClick: () => onSelectRoom(r.roomId),
            },
            avatarEl({ id: other?.userId || r.roomId, name: r.title, size: 'md' }),
            el(
              'div',
              { style: { flex: '1', minWidth: '0' } },
              el(
                'div',
                { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' } },
                el('div', { className: 'apple-room-name', text: r.title }),
                el('span', { className: 'apple-time', text: formatTime(r.lastMessageAt) })
              ),
              el(
                'div',
                { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' } },
                el('div', { className: 'apple-room-preview', text: r.lastMessagePreview || '대화를 시작해 보세요' }),
                r.unreadCount > 0 ? el('span', { className: 'badge', text: r.unreadCount > 99 ? '99+' : String(r.unreadCount) }) : null
              )
            )
          )
        );
      }
    };
    renderRoomRows();

    scroller.append(
      el('h1', { className: 'apple-large-title', text: '채팅' }),
      el('div', { className: 'apple-search' }, icon('search', 'icon icon-sm'), searchInput),
      listBox
    );
    sidePane.append(nav, scroller);
  } else if (appleTab === 'friends') {
    const nav = el(
      'header',
      { className: 'apple-nav' },
      el('div', { style: { width: '44px' } }),
      el('div', { className: 'apple-nav-title', text: '친구' }),
      el('button', { type: 'button', className: 'icon-btn', style: { color: 'var(--apple-accent)' }, onClick: onOpenAddFriend, 'aria-label': '친구 추가' }, icon('user-add'))
    );
    scroller.append(
      el('h1', { className: 'apple-large-title', text: '친구' }),
      el(
        'div',
        { style: { padding: '0 16px' } },
        el(
          'div',
          { className: 'list-card', style: { marginBottom: '16px', background: 'var(--apple-input)', border: 'none' } },
          el(
            'div',
            { className: 'list-row' },
            avatarEl({ id: state.me.userId, name: state.me.displayName, size: 'md' }),
            el(
              'div',
              { className: 'list-row-main' },
              el('div', { className: 'list-row-title', text: state.me.displayName }),
              el('div', { className: 'list-row-sub', text: `@${state.me.loginId}` })
            )
          )
        ),
        state.friends.length === 0
          ? el('div', { style: { textAlign: 'center', padding: '40px 12px', color: 'var(--apple-sub)' }, text: '오른쪽 위 사람 추가 버튼으로 친구를 추가해 보세요.' })
          : el(
              'div',
              { className: 'list-card', style: { border: '0.5px solid var(--apple-sep)' } },
              state.friends.map((f) =>
                el(
                  'div',
                  { className: 'list-row' },
                  avatarEl({ id: f.userId, name: f.displayName, size: 'md' }),
                  el(
                    'div',
                    { className: 'list-row-main' },
                    el('div', { className: 'list-row-title', text: f.displayName }),
                    el('div', { className: 'list-row-sub', text: `@${f.loginId}` })
                  ),
                  el('button', {
                    type: 'button',
                    className: 'btn btn-primary',
                    style: { minHeight: '32px', padding: '0 14px', borderRadius: '999px', fontSize: '13px' },
                    text: '채팅',
                    onClick: () => onOpenDm(f),
                  })
                )
              )
            )
      )
    );
    sidePane.append(nav, scroller);
  }

  // 하단 iOS 반투명 3탭바
  sidePane.appendChild(
    el(
      'nav',
      { className: 'apple-tabbar' },
      el(
        'button',
        {
          type: 'button',
          className: `apple-tab-btn ${appleTab === 'rooms' ? 'active' : ''}`,
          onClick: () => { appleTab = 'rooms'; onCloseRoom(); },
        },
        icon(appleTab === 'rooms' ? 'chat-fill' : 'chat'),
        totalUnread > 0 ? `채팅 (${totalUnread})` : '채팅'
      ),
      el(
        'button',
        {
          type: 'button',
          className: `apple-tab-btn ${appleTab === 'friends' ? 'active' : ''}`,
          onClick: () => { appleTab = 'friends'; onCloseRoom(); },
        },
        icon(appleTab === 'friends' ? 'friends-fill' : 'friends'),
        '친구'
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'apple-tab-btn',
          onClick: onOpenSettings,
        },
        icon('settings'),
        '설정'
      )
    )
  );

  // 오른쪽(모바일 푸시) 패널: iMessage 채팅방
  const activeRoom = state.rooms.find((r) => r.roomId === activeRoomId);
  const detailPane = el('div', { className: `apple-detail-pane ${activeRoom ? 'open' : ''}` });

  if (!activeRoom) {
    detailPane.appendChild(
      el(
        'div',
        { style: { flex: '1', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'var(--apple-sub)', gap: '10px' } },
        el('img', { src: 'assets/app-icon/icon-192.png', style: { width: '64px', height: '64px', borderRadius: '16px', opacity: '0.85' } }),
        el('div', { style: { fontSize: '16px', fontWeight: '600', color: 'var(--apple-text)' }, text: '대화방을 선택해 주세요' })
      )
    );
  } else {
    detailPane.appendChild(
      buildAppleChatRoom({
        state,
        room: activeRoom,
        onCloseRoom,
        onSendMessage,
        onTypingChange,
        onReact,
        onFileUploaded,
      })
    );
  }

  shell.append(sidePane, detailPane);
  return shell;
}

/** iMessage 스타일 채팅방 본문 */
function buildAppleChatRoom({ state, room, onCloseRoom, onSendMessage, onTypingChange, onReact, onFileUploaded }) {
  const wrap = el('div', { style: { display: 'flex', flexDirection: 'column', height: '100%' } });
  const other = room.type === 'dm' ? room.members.find((m) => m.userId !== state.me.userId) : null;
  const typingUsers = state.typingByRoom[room.roomId] || [];
  const messages = state.messagesByRoom[room.roomId] || [];
  const readMap = state.memberReadByRoom[room.roomId] || {};

  const nav = el(
    'header',
    { className: 'apple-nav' },
    el('button', { type: 'button', className: 'icon-btn', style: { color: 'var(--apple-accent)' }, onClick: onCloseRoom, 'aria-label': '뒤로' }, icon('back')),
    el(
      'div',
      { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', flex: '1', minWidth: '0' } },
      el('div', { className: 'apple-nav-title', text: room.title }),
      el('div', {
        style: { fontSize: '11.5px', color: typingUsers.length ? 'var(--apple-accent)' : 'var(--apple-sub)' },
        text: typingUsers.length ? '입력 중…' : room.type === 'group' ? `멤버 ${room.members.length}명` : 'Echo 메시지',
      })
    ),
    avatarEl({ id: other?.userId || room.roomId, name: room.title, size: 'xs' })
  );

  const msgList = el('div', { className: 'apple-messages scroll-y' });
  let lastDate = '';

  const calcUnread = (msg) => {
    if (!msg.seq) return 0;
    const others = (room.members || []).filter((m) => m.userId !== msg.senderId);
    return others.filter((m) => (readMap[m.userId] ?? m.lastReadSeq ?? 0) < msg.seq).length;
  };

  messages.forEach((msg, idx) => {
    const dStr = new Date(msg.createdAt || Date.now()).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });
    if (dStr !== lastDate) {
      lastDate = dStr;
      msgList.appendChild(el('div', { className: 'apple-date-pill', text: dStr }));
    }

    const prev = messages[idx - 1];
    const next = messages[idx + 1];
    const isMe = msg.senderId === state.me.userId;
    const samePrev = prev && prev.senderId === msg.senderId && (msg.createdAt - prev.createdAt < 60000);
    const sameNext = next && next.senderId === msg.senderId && (next.createdAt - msg.createdAt < 60000);

    let bubble;
    if (msg.deletedAt) {
      bubble = el('div', { className: 'apple-bubble', style: { opacity: '0.6', fontStyle: 'italic' }, text: '삭제된 메시지입니다' });
    } else if (msg.type === 'image' && msg.fileId) {
      const thumb = driveThumbUrl(msg.fileId);
      bubble = el('img', {
        src: thumb,
        alt: msg.fileName || '사진',
        style: { maxWidth: '230px', maxHeight: '260px', borderRadius: '18px', cursor: 'pointer' },
        onClick: () => openLightbox({ src: thumb, caption: msg.fileName }),
      });
    } else if (msg.type === 'file' && msg.fileId) {
      bubble = el(
        'a',
        {
          className: 'apple-bubble',
          href: driveDownloadUrl(msg.fileId),
          target: '_blank',
          rel: 'noopener noreferrer',
          style: { display: 'flex', alignItems: 'center', gap: '8px', textDecoration: 'none' },
        },
        el('img', { src: filetypeIconPath(msg.fileName, msg.mimeType), style: { width: '32px', height: '32px' } }),
        el('div', {}, el('div', { style: { fontWeight: '600', fontSize: '14px' }, text: msg.fileName }), el('div', { style: { fontSize: '12px', opacity: '0.75' }, text: formatBytes(msg.fileSize) }))
      );
    } else {
      const emoji = isEmojiOnly(msg.text);
      bubble = el('div', { className: `apple-bubble ${emoji ? 'emoji-only' : ''}` });
      renderTextWithLinks(bubble, msg.text || '');
    }

    const unread = calcUnread(msg);
    const meta = el(
      'div',
      { className: 'apple-meta' },
      msg._pending
        ? el('span', { className: 'apple-time', text: '전송 중' })
        : unread > 0
        ? el('span', { className: 'apple-unread', text: String(unread) })
        : null,
      !sameNext ? el('span', { className: 'apple-time', text: formatTime(msg.createdAt) }) : null
    );

    msgList.appendChild(
      el(
        'div',
        { className: `apple-msg-row ${isMe ? 'me' : 'other'} ${!samePrev ? 'group-start' : ''} ${!sameNext ? 'group-end' : ''}` },
        !isMe
          ? el('div', { style: { width: '32px', flexShrink: '0' } }, !samePrev ? avatarEl({ id: msg.senderId, name: msg.senderName || '?', size: 'sm' }) : null)
          : null,
        el(
          'div',
          { className: 'apple-msg-col' },
          !isMe && !samePrev ? el('div', { style: { fontSize: '11.5px', color: 'var(--apple-sub)', margin: '0 0 3px 6px' }, text: msg.senderName || '' }) : null,
          el('div', { className: 'apple-msg-line' }, bubble, meta),
          msg.reactions?.length
            ? el(
                'div',
                { style: { display: 'flex', gap: '4px', marginTop: '4px' } },
                msg.reactions.map((r) =>
                  el('button', {
                    type: 'button',
                    className: 'dc-reaction-chip',
                    style: { borderRadius: '999px' },
                    text: `${r.emoji} ${r.users.length}`,
                    onClick: () => onReact(room.roomId, msg.seq, r.emoji),
                  })
                )
              )
            : null
        )
      )
    );
  });

  if (typingUsers.length > 0) {
    msgList.appendChild(
      el(
        'div',
        { className: 'apple-msg-row other group-start group-end' },
        el('div', { style: { width: '32px' } }),
        el(
          'div',
          { className: 'apple-typing-bubble' },
          el('span', { className: 'typing-dot' }),
          el('span', { className: 'typing-dot' }),
          el('span', { className: 'typing-dot' })
        )
      )
    );
  }

  // 하단 캡슐 입력창
  let lastTyp = 0;
  let typTimer = null;
  const textarea = el('textarea', { rows: '1', placeholder: 'iMessage 스타일 메시지' });
  const sendBtn = el('button', { type: 'button', className: 'apple-send-circle', 'aria-label': '전송' }, icon('send', 'icon icon-sm'));

  const syncInput = () => {
    textarea.style.height = 'auto';
    textarea.style.height = textarea.value ? `${Math.min(textarea.scrollHeight, 110)}px` : '';
    sendBtn.classList.toggle('ready', textarea.value.trim().length > 0);
  };

  const doSend = () => {
    const t = textarea.value.trim();
    if (!t) return;
    clearTimeout(typTimer);
    onTypingChange(room.roomId, false);
    onSendMessage(room.roomId, t, null);
    playChime();
    textarea.value = '';
    syncInput();
  };

  sendBtn.onclick = doSend;
  textarea.addEventListener('input', () => {
    syncInput();
    if (textarea.value.trim()) {
      if (Date.now() - lastTyp > 2500) {
        lastTyp = Date.now();
        onTypingChange(room.roomId, true);
      }
      clearTimeout(typTimer);
      typTimer = setTimeout(() => onTypingChange(room.roomId, false), 4000);
    } else {
      onTypingChange(room.roomId, false);
    }
  });
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      doSend();
      requestAnimationFrame(() => { textarea.value = ''; syncInput(); });
    }
  });

  const fileInput = el('input', {
    type: 'file',
    style: { display: 'none' },
    onChange: async (e) => {
      const f = e.target.files?.[0];
      fileInput.value = '';
      if (!f) return;
      showToast(`${f.name} 업로드 중…`);
      const targetFile = f.type.startsWith('image/') ? await resizeImageFile(f).catch(() => f) : f;
      const res = await uploadFileToRoom({ roomId: room.roomId, file: targetFile });
      if (res.ok && res.message) {
        showToast('업로드 완료!');
        onFileUploaded(room.roomId, res.message);
      } else {
        showToast(res.error || '업로드 실패');
      }
    },
  });

  const composer = el(
    'div',
    { className: 'apple-composer-wrap' },
    el(
      'div',
      { className: 'apple-composer' },
      fileInput,
      el('button', { type: 'button', className: 'icon-btn', style: { color: 'var(--apple-accent)' }, onClick: () => fileInput.click(), 'aria-label': '파일 첨부' }, icon('plus')),
      el('div', { className: 'apple-pill-input' }, textarea, sendBtn)
    )
  );

  wrap.append(nav, msgList, composer);
  requestAnimationFrame(() => { msgList.scrollTop = msgList.scrollHeight; });
  return wrap;
}
