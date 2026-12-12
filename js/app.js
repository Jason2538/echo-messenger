/**
 * Echo (디스코드 형식) 메인 애플리케이션 — 실제 Google Apps Script 백엔드 연동
 * - 자동 로그인(me), 실시간 동기화(SyncEngine), 낙관적 전송, 읽음(markRead), 입력 중(typing), 대용량 파일, 푸시 설정
 */
import { CONFIG } from '../config.js';
import { callApi, getToken, setToken, onConnectionChange } from './api.js';
import { SyncEngine } from './sync.js';
import { loadPrefs, savePrefs, applyPrefsToDom, kvGet, kvSet } from './store.js';
import {
  el,
  icon,
  avatarEl,
  showToast,
  showInAppBanner,
  playChime,
  formatBytes,
  openSheet,
} from './ui/dom.js';
import { renderAuthScreen } from './auth.js';
import { renderDiscordChat } from './chat.js';
import { renderAppleApp } from './apple-ui.js';
import { registerServiceWorker, requestNotificationPermission, updateAppBadge, setNotificationRoomHandler } from './push.js';

let prefs = null;
let syncEngine = null;
let connectionStatus = 'online';

const state = {
  me: null,
  friends: [],
  rooms: [],
  messagesByRoom: {},
  memberReadByRoom: {},
  typingByRoom: {},
  storage: { usedBytes: 0, limitBytes: 15 * 1024 * 1024 * 1024 },
};

// 현재 선택된 뷰
let activeMode = 'home'; // 'home' (DM & 친구) | 'groups' (그룹 서버)
let homeView = 'friends'; // 'friends' | 'dm'
let activeRoomId = null;
let showMembers = window.innerWidth >= 1024;
let mobileNavOpen = window.innerWidth < 768;
let markReadTimer = null;

onConnectionChange((st) => {
  connectionStatus = st;
});

function updateTotalBadge() {
  const total = state.rooms.reduce((s, r) => s + (r.unreadCount || 0), 0);
  updateAppBadge(total);
  return total;
}

/** 서버에서 초기 데이터 로드 (방 목록, 친구 목록, 저장 공간) */
async function loadInitialData() {
  const [roomsRes, friendsRes, storageRes] = await Promise.all([
    callApi('listRooms'),
    callApi('listFriends'),
    callApi('storageInfo'),
  ]);
  if (roomsRes.ok && roomsRes.data?.rooms) {
    state.rooms = roomsRes.data.rooms;
    for (const r of state.rooms) {
      const reads = {};
      for (const m of r.members || []) reads[m.userId] = m.lastReadSeq || 0;
      state.memberReadByRoom[r.roomId] = reads;
    }
    if (syncEngine && roomsRes.data.userVer) syncEngine.knownUserVer = roomsRes.data.userVer;
  }
  if (friendsRes.ok && friendsRes.data?.friends) {
    state.friends = friendsRes.data.friends;
  }
  if (storageRes.ok && storageRes.data) {
    state.storage = storageRes.data;
  }

  // 방이 있으면 첫 방을 기본 선택 (데스크톱)
  if (!activeRoomId && state.rooms.length > 0 && window.innerWidth >= 768) {
    await selectRoom(state.rooms[0].roomId, false);
  }
  render();
}

/** 방 선택 + 히스토리 로드 + SyncEngine 대상 전환 */
async function selectRoom(roomId, closeMobileNav = true) {
  const room = state.rooms.find((r) => r.roomId === roomId);
  if (!room) return;
  activeRoomId = roomId;
  activeMode = room.type === 'group' ? 'groups' : 'home';
  if (room.type === 'dm') homeView = 'dm';
  if (closeMobileNav) mobileNavOpen = false;

  // IndexedDB 캐시된 메시지 먼저 표시 (오프라인 지원)
  const cached = await kvGet(`msgs_${roomId}`, null);
  if (cached && !state.messagesByRoom[roomId]) {
    state.messagesByRoom[roomId] = cached;
  }
  render();

  const hist = await callApi('history', { roomId, limit: 50 });
  if (hist.ok && hist.data?.messages) {
    state.messagesByRoom[roomId] = hist.data.messages;
    await kvSet(`msgs_${roomId}`, hist.data.messages.slice(-50));
    const maxSeq = hist.data.messages[hist.data.messages.length - 1]?.seq || 0;
    if (syncEngine) {
      syncEngine.setOpenRoom(roomId, maxSeq);
      if (hist.data.roomVer) syncEngine.knownRoomVer = hist.data.roomVer;
    }
    scheduleMarkRead(roomId, maxSeq);
    render();
  }
}

/** 읽음 처리 0.5초 디바운스 */
function scheduleMarkRead(roomId, seq) {
  if (!roomId || !seq || document.visibilityState !== 'visible') return;
  clearTimeout(markReadTimer);
  markReadTimer = setTimeout(async () => {
    const res = await callApi('markRead', { roomId, seq }, { retries: 1 });
    if (res.ok) {
      const room = state.rooms.find((r) => r.roomId === roomId);
      if (room) room.unreadCount = 0;
      if (!state.memberReadByRoom[roomId]) state.memberReadByRoom[roomId] = {};
      state.memberReadByRoom[roomId][state.me.userId] = seq;
      updateTotalBadge();
    }
  }, 500);
}

/** SyncEngine 업데이트 핸들러 */
function handleSyncUpdate(data) {
  let changed = false;

  if (data.rooms) {
    const prevUnread = new Map(state.rooms.map((r) => [r.roomId, r.unreadCount || 0]));
    state.rooms = data.rooms;
    for (const r of state.rooms) {
      const reads = {};
      for (const m of r.members || []) reads[m.userId] = m.lastReadSeq || 0;
      state.memberReadByRoom[r.roomId] = reads;
      // 다른 방에 새 메시지 도착 시 인앱 배너 + 알림음
      if (r.roomId !== activeRoomId && (r.unreadCount || 0) > (prevUnread.get(r.roomId) || 0) && !r.muted) {
        if (prefs.sound) playChime();
        showInAppBanner({
          title: r.title,
          body: prefs.hidePreview ? '새 메시지가 도착했습니다' : r.lastMessagePreview || '새 메시지',
          onClick: () => selectRoom(r.roomId),
        });
      }
    }
    changed = true;
  }

  if (activeRoomId && data.memberReads) {
    state.memberReadByRoom[activeRoomId] = data.memberReads;
    changed = true;
  }

  if (activeRoomId && Array.isArray(data.typing)) {
    const room = state.rooms.find((r) => r.roomId === activeRoomId);
    const names = data.typing.map((uid) => {
      const m = room?.members?.find((x) => x.userId === uid);
      return m ? m.displayName : '상대방';
    });
    const prev = (state.typingByRoom[activeRoomId] || []).join(',');
    if (prev !== names.join(',')) {
      state.typingByRoom[activeRoomId] = names;
      changed = true;
    }
  }

  if (activeRoomId && Array.isArray(data.newMessages) && data.newMessages.length > 0) {
    const list = state.messagesByRoom[activeRoomId] || (state.messagesByRoom[activeRoomId] = []);
    let maxSeq = list[list.length - 1]?.seq || 0;
    for (const m of data.newMessages) {
      if (!list.some((x) => x.seq === m.seq)) {
        list.push(m);
        if (m.seq > maxSeq) maxSeq = m.seq;
      }
    }
    if (syncEngine) syncEngine.lastSeq = maxSeq;
    kvSet(`msgs_${activeRoomId}`, list.slice(-50));
    scheduleMarkRead(activeRoomId, maxSeq);
    changed = true;
  }

  if (changed) render();
}

/** 메인 렌더링 */
function render() {
  const app = document.getElementById('app');
  if (!app) return;
  app.innerHTML = '';

  if (!state.me) {
    app.appendChild(
      renderAuthScreen({
        onLoginSuccess: async (user) => {
          state.me = user;
          startRealtimeSync();
          await loadInitialData();
        },
      })
    );
    return;
  }

  // 애플(iOS / iMessage) 디자인 모드 분기 (실제 백엔드 기능 100% 동일)
  if (prefs?.uiStyle === 'apple') {
    updateTotalBadge();
    app.appendChild(
      renderAppleApp({
        state,
        activeRoomId,
        onSelectRoom: (rid) => selectRoom(rid, true),
        onCloseRoom: () => {
          activeRoomId = null;
          render();
        },
        onOpenDm: async (f) => {
          const res = await callApi('openDm', { targetUserId: f.userId });
          if (!res.ok) return showToast(res.error?.message || 'DM 생성 실패');
          await loadInitialData();
          await selectRoom(res.data.roomId, true);
        },
        onTypingChange: (rid, isTyping) => {
          callApi('typing', { roomId: rid, isTyping }, { retries: 0 });
        },
        onSendMessage: (rid, text, replyToSeq) => sendTextMessage(rid, text, replyToSeq),
        onFileUploaded: (rid, msg) => {
          const list = state.messagesByRoom[rid] || (state.messagesByRoom[rid] = []);
          if (!list.some((x) => x.seq === msg.seq)) list.push({ ...msg, senderName: state.me.displayName });
          render();
        },
        onReact: async (rid, seq, emoji) => {
          await callApi('react', { roomId: rid, seq, emoji });
          await selectRoom(rid, false);
        },
        onEditMessage: async (rid, seq, newText) => {
          const res = await callApi('editMessage', { roomId: rid, seq, text: newText });
          if (res.ok) await selectRoom(rid, false);
        },
        onDeleteMessage: async (rid, seq) => {
          const res = await callApi('deleteMessage', { roomId: rid, seq });
          if (res.ok) await selectRoom(rid, false);
        },
        onOpenAddFriend: () => openAddFriendModal(),
        onOpenCreateGroup: () => openCreateGroupModal(),
        onOpenSettings: () => openSettingsModal(),
        onSwitchToDiscord: async () => {
          prefs = await savePrefs({ uiStyle: 'discord' });
          showToast('디스코드 스타일로 전환했습니다');
          render();
        },
      })
    );
    return;
  }

  const dmRooms = state.rooms.filter((r) => r.type === 'dm');
  const groupRooms = state.rooms.filter((r) => r.type === 'group');
  const dmUnread = dmRooms.reduce((s, r) => s + (r.unreadCount || 0), 0);
  const groupUnread = groupRooms.reduce((s, r) => s + (r.unreadCount || 0), 0);
  updateTotalBadge();

  const shell = el('div', { className: `discord-shell ${mobileNavOpen ? 'mobile-nav-open' : ''}` });

  // 1열: 서버 레일 (DM 홈 + 그룹방들 + 새 그룹 만들기)
  shell.appendChild(renderServerRail(dmUnread, groupRooms, groupUnread));

  // 2열: 채널 / DM 사이드바
  shell.appendChild(renderChannelSidebar(dmRooms, groupRooms));

  // 3열: 메인 영역
  const activeRoom = state.rooms.find((r) => r.roomId === activeRoomId);
  if (!activeRoom || (activeMode === 'home' && homeView === 'friends')) {
    shell.appendChild(renderFriendsMain());
  } else {
    const msgs = state.messagesByRoom[activeRoom.roomId] || [];
    const other = activeRoom.type === 'dm' ? activeRoom.members.find((m) => m.userId !== state.me.userId) : null;
    shell.appendChild(
      renderDiscordChat({
        state,
        channel: {
          roomId: activeRoom.roomId,
          kind: activeRoom.type,
          name: activeRoom.title,
          topic: activeRoom.type === 'group' ? `멤버 ${activeRoom.members.length}명` : '',
          presence: 'online',
          userId: other?.userId || activeRoom.roomId,
          typingUsers: state.typingByRoom[activeRoom.roomId] || [],
        },
        messages: msgs,
        members: activeRoom.members || [],
        showMembers,
        onToggleMembers: () => {
          showMembers = !showMembers;
          render();
        },
        onOpenMobileNav: () => {
          mobileNavOpen = true;
          render();
        },
        onTypingChange: (rid, isTyping) => {
          callApi('typing', { roomId: rid, isTyping }, { retries: 0 });
        },
        onSendMessage: (rid, text, replyToSeq) => sendTextMessage(rid, text, replyToSeq),
        onFileUploaded: (rid, msg) => {
          const list = state.messagesByRoom[rid] || (state.messagesByRoom[rid] = []);
          if (!list.some((x) => x.seq === msg.seq)) {
            list.push({ ...msg, senderName: state.me.displayName });
          }
          render();
        },
        onReact: async (rid, seq, emoji) => {
          await callApi('react', { roomId: rid, seq, emoji });
          await selectRoom(rid, false);
        },
        onEditMessage: async (rid, seq, newText) => {
          const res = await callApi('editMessage', { roomId: rid, seq, text: newText });
          if (!res.ok) return showToast(res.error?.message || '수정 실패');
          showToast('메시지를 수정했어요');
          await selectRoom(rid, false);
        },
        onDeleteMessage: async (rid, seq) => {
          const res = await callApi('deleteMessage', { roomId: rid, seq });
          if (!res.ok) return showToast(res.error?.message || '삭제 실패');
          showToast('모두에게 삭제했어요');
          await selectRoom(rid, false);
        },
      })
    );
  }

  shell.appendChild(renderMobileTabbar(dmUnread, groupUnread));
  app.appendChild(shell);
}

/** 1열: 서버 레일 */
function renderServerRail(dmUnread, groupRooms, groupUnread) {
  const rail = el('nav', { className: 'server-rail', 'aria-label': '서버 목록' });

  rail.appendChild(
    el(
      'div',
      { className: `rail-item-wrap ${activeMode === 'home' ? 'active' : ''} ${dmUnread > 0 ? 'has-unread' : ''}` },
      el('span', { className: 'rail-pill' }),
      el(
        'button',
        {
          type: 'button',
          className: 'rail-btn',
          title: '다이렉트 메시지 & 친구',
          onClick: () => {
            activeMode = 'home';
            homeView = 'friends';
            render();
          },
        },
        icon('chat-fill'),
        dmUnread > 0 ? el('span', { className: 'badge rail-badge', text: String(dmUnread) }) : null
      )
    )
  );

  rail.appendChild(el('div', { className: 'rail-sep' }));

  // 그룹 채팅방 서버 아이콘
  rail.appendChild(
    el(
      'div',
      { className: `rail-item-wrap ${activeMode === 'groups' ? 'active' : ''} ${groupUnread > 0 ? 'has-unread' : ''}` },
      el('span', { className: 'rail-pill' }),
      el(
        'button',
        {
          type: 'button',
          className: 'rail-btn',
          title: '그룹 채널',
          text: 'EC',
          onClick: () => {
            activeMode = 'groups';
            if (groupRooms[0]) selectRoom(groupRooms[0].roomId, false);
            else render();
          },
        },
        groupUnread > 0 ? el('span', { className: 'badge rail-badge', text: String(groupUnread) }) : null
      )
    )
  );

  rail.appendChild(
    el(
      'div',
      { className: 'rail-item-wrap' },
      el(
        'button',
        {
          type: 'button',
          className: 'rail-btn add-btn',
          title: '새 그룹방 만들기',
          onClick: () => openCreateGroupModal(),
        },
        icon('plus')
      )
    )
  );

  return rail;
}

/** 2열: 채널 / DM 사이드바 */
function renderChannelSidebar(dmRooms, groupRooms) {
  const sidebar = el('aside', { className: 'channel-sidebar' });

  if (activeMode === 'home') {
    sidebar.appendChild(
      el(
        'div',
        { className: 'sidebar-header' },
        el(
          'button',
          { type: 'button', className: 'sidebar-search-btn', onClick: () => openAddFriendModal() },
          icon('search', 'icon icon-sm'),
          '아이디로 친구 추가'
        )
      )
    );

    const list = el('div', { className: 'sidebar-list scroll-y' });
    list.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: `channel-row ${homeView === 'friends' ? 'active' : ''}`,
          onClick: () => {
            homeView = 'friends';
            activeRoomId = null;
            mobileNavOpen = false;
            render();
          },
        },
        icon('friends'),
        el('span', { className: 'channel-row-name', text: `친구 (${state.friends.length})` })
      )
    );

    list.appendChild(
      el(
        'div',
        { className: 'sidebar-category' },
        el('span', { text: '다이렉트 메시지' }),
        el('button', { type: 'button', className: 'icon-btn', style: { minWidth: '22px', minHeight: '22px' }, onClick: () => openAddFriendModal() }, icon('plus', 'icon icon-sm'))
      )
    );

    for (const r of dmRooms) {
      const other = r.members.find((m) => m.userId !== state.me.userId);
      list.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: `channel-row ${homeView === 'dm' && activeRoomId === r.roomId ? 'active' : ''} ${r.unreadCount > 0 ? 'unread' : ''}`,
            onClick: () => selectRoom(r.roomId, true),
          },
          avatarEl({ id: other?.userId || r.roomId, name: r.title, size: 'sm', presence: 'online' }),
          el(
            'div',
            { style: { flex: '1', minWidth: '0' } },
            el('div', { className: 'channel-row-name', text: r.title }),
            el('div', { className: 'channel-row-sub', text: r.lastMessagePreview || '대화를 시작해 보세요' })
          ),
          r.unreadCount > 0 ? el('span', { className: 'badge', text: r.unreadCount > 99 ? '99+' : String(r.unreadCount) }) : null
        )
      );
    }
    sidebar.appendChild(list);
  } else {
    sidebar.appendChild(
      el(
        'div',
        { className: 'sidebar-header' },
        el('span', { text: 'Echo 그룹 채널' }),
        el('button', { type: 'button', className: 'icon-btn', title: '새 그룹방', onClick: () => openCreateGroupModal() }, icon('plus', 'icon icon-sm'))
      )
    );

    const list = el('div', { className: 'sidebar-list scroll-y' });
    list.appendChild(el('div', { className: 'sidebar-category' }, el('span', { text: '텍스트 채널' })));

    if (groupRooms.length === 0) {
      list.appendChild(
        el('div', { style: { padding: '14px 10px', fontSize: '13px', color: 'var(--text-secondary)' }, text: '아직 그룹 채널이 없어요. + 버튼으로 만들어 보세요!' })
      );
    }
    for (const r of groupRooms) {
      list.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: `channel-row ${activeRoomId === r.roomId ? 'active' : ''} ${r.unreadCount > 0 ? 'unread' : ''}`,
            onClick: () => selectRoom(r.roomId, true),
          },
          el('span', { className: 'channel-hash', text: '#' }),
          el('span', { className: 'channel-row-name', text: r.title }),
          r.unreadCount > 0 ? el('span', { className: 'badge', text: String(r.unreadCount) }) : null
        )
      );
    }
    sidebar.appendChild(list);
  }

  // 하단 내 상태 바
  sidebar.appendChild(
    el(
      'div',
      { className: 'user-panel' },
      avatarEl({ id: state.me.userId, name: state.me.displayName, size: 'sm', presence: 'online' }),
      el(
        'div',
        { className: 'user-panel-info', onClick: () => openSettingsModal() },
        el('div', { className: 'user-panel-name', text: state.me.displayName }),
        el('div', {
          className: 'user-panel-status',
          text: connectionStatus === 'reconnecting' ? '연결 중…' : `@${state.me.loginId}`,
        })
      ),
      el('button', { type: 'button', className: 'icon-btn', 'aria-label': '설정', onClick: () => openSettingsModal() }, icon('settings'))
    )
  );

  return sidebar;
}

/** 친구 관리 메인 화면 */
function renderFriendsMain() {
  const stage = el('div', { className: 'main-stage' });
  stage.append(
    el(
      'header',
      { className: 'chat-topbar' },
      el('button', { type: 'button', className: 'icon-btn mobile-only', onClick: () => { mobileNavOpen = true; render(); } }, icon('back')),
      icon('friends'),
      el('span', { className: 'chat-topbar-name', style: { flex: '1' }, text: `친구 (${state.friends.length})` }),
      el('button', {
        type: 'button',
        className: 'btn btn-primary',
        style: { minHeight: '30px', padding: '0 12px', background: 'var(--success)' },
        text: '친구 추가',
        onClick: () => openAddFriendModal(),
      })
    ),
    el(
      'div',
      { className: 'scroll-y', style: { flex: '1', padding: '16px 20px' } },
      state.friends.length === 0
        ? el(
            'div',
            { style: { textAlign: 'center', padding: '48px 16px', color: 'var(--text-secondary)' } },
            el('img', { src: 'assets/illustrations/empty-friends.svg', style: { width: '140px', margin: '0 auto 12px' } }),
            el('div', { style: { fontWeight: '700', color: 'var(--text-strong)', marginBottom: '4px' }, text: '아직 친구가 없어요' }),
            el('div', { style: { fontSize: '13.5px' }, text: '오른쪽 위 "친구 추가" 버튼으로 아이디를 입력해 대화를 시작해 보세요.' })
          )
        : el(
            'div',
            { className: 'list-card' },
            state.friends.map((f) =>
              el(
                'div',
                { className: 'list-row pressable' },
                avatarEl({ id: f.userId, name: f.displayName, size: 'md', presence: 'online' }),
                el(
                  'div',
                  { className: 'list-row-main' },
                  el('div', { className: 'list-row-title', text: f.displayName }),
                  el('div', { className: 'list-row-sub', text: `${f.statusMessage || ''} @${f.loginId}`.trim() })
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-primary',
                    style: { minHeight: '32px', padding: '0 12px', fontSize: '13px' },
                    text: '1:1 채팅',
                    onClick: async () => {
                      const res = await callApi('openDm', { targetUserId: f.userId });
                      if (!res.ok) return showToast(res.error?.message || 'DM 생성 실패');
                      await loadInitialData();
                      await selectRoom(res.data.roomId, true);
                    },
                  }
                )
              )
            )
          )
    )
  );
  return stage;
}

/** 모바일 하단 4탭바 */
function renderMobileTabbar(dmUnread, groupUnread) {
  return el(
    'nav',
    { className: 'mobile-tabbar', 'aria-label': '모바일 메뉴' },
    el(
      'button',
      {
        type: 'button',
        className: `mobile-tab-btn ${activeMode === 'groups' ? 'active' : ''}`,
        onClick: () => { activeMode = 'groups'; render(); },
      },
      icon('chat'),
      groupUnread > 0 ? `채널 (${groupUnread})` : '채널'
    ),
    el(
      'button',
      {
        type: 'button',
        className: `mobile-tab-btn ${activeMode === 'home' && homeView === 'dm' ? 'active' : ''}`,
        onClick: () => { activeMode = 'home'; homeView = 'dm'; render(); },
      },
      icon('chat-fill'),
      dmUnread > 0 ? `메시지 (${dmUnread})` : '메시지'
    ),
    el(
      'button',
      {
        type: 'button',
        className: `mobile-tab-btn ${activeMode === 'home' && homeView === 'friends' ? 'active' : ''}`,
        onClick: () => { activeMode = 'home'; homeView = 'friends'; mobileNavOpen = false; render(); },
      },
      icon('friends'),
      '친구'
    ),
    el(
      'button',
      { type: 'button', className: 'mobile-tab-btn', onClick: () => openSettingsModal() },
      icon('settings'),
      '설정'
    )
  );
}

/** 사용자 설정 모달 (디자인 스타일 전환 + 방해금지 예외 안내 포함) */
function openSettingsModal() {
  let close;
  const styleSeg = el(
    'div',
    { className: 'segmented' },
    [
      { id: 'discord', label: '디스코드 스타일' },
      { id: 'apple', label: '애플 (iOS) 스타일' },
    ].map((opt) =>
      el('button', {
        type: 'button',
        className: (prefs.uiStyle || 'discord') === opt.id ? 'active' : '',
        text: opt.label,
        onClick: async () => {
          prefs = await savePrefs({ uiStyle: opt.id });
          showToast(opt.id === 'apple' ? '애플(iOS) 디자인으로 전환했습니다' : '디스코드 디자인으로 전환했습니다');
          close();
          render();
        },
      })
    )
  );

  const themeSeg = el(
    'div',
    { className: 'segmented' },
    [
      { id: 'dark', label: '다크 모드' },
      { id: 'light', label: '라이트 모드' },
    ].map((opt) =>
      el('button', {
        type: 'button',
        className: prefs.theme === opt.id ? 'active' : '',
        text: opt.label,
        onClick: async () => {
          prefs = await savePrefs({ theme: opt.id });
          close();
          openSettingsModal();
        },
      })
    )
  );

  const fontSeg = el(
    'div',
    { className: 'segmented' },
    [
      { id: 'small', label: '작게' },
      { id: 'medium', label: '보통' },
      { id: 'large', label: '크게' },
    ].map((opt) =>
      el('button', {
        type: 'button',
        className: prefs.fontScale === opt.id ? 'active' : '',
        text: opt.label,
        onClick: async () => {
          prefs = await savePrefs({ fontScale: opt.id });
          close();
          openSettingsModal();
        },
      })
    )
  );

  const usedRatio = state.storage.limitBytes
    ? Math.min(100, Math.round((state.storage.usedBytes / state.storage.limitBytes) * 100))
    : 0;

  const content = el(
    'div',
    {},
    el(
      'div',
      { className: 'list-section' },
      el('div', { className: 'list-section-title', text: '내 계정' }),
      el(
        'div',
        { className: 'list-card' },
        el(
          'div',
          { className: 'list-row' },
          avatarEl({ id: state.me.userId, name: state.me.displayName, size: 'md', presence: 'online' }),
          el(
            'div',
            { className: 'list-row-main' },
            el('div', { className: 'list-row-title', text: state.me.displayName }),
            el('div', { className: 'list-row-sub', text: `@${state.me.loginId}` })
          )
        )
      )
    ),
    el(
      'div',
      { className: 'list-section' },
      el('div', { className: 'list-section-title', text: '디자인 & 디스플레이' }),
      el('div', { style: { marginBottom: '8px' } }, styleSeg),
      el('div', { style: { marginBottom: '8px' } }, themeSeg),
      fontSeg
    ),
    el(
      'div',
      { className: 'list-section' },
      el('div', { className: 'list-section-title', text: '알림 및 잠금화면·방해금지 안내' }),
      el(
        'div',
        { className: 'list-card' },
        el(
          'div',
          { className: 'list-row' },
          el('div', { className: 'list-row-main', text: '푸시 알림 받기 (고우선순위)' }),
          el('button', {
            type: 'button',
            className: 'ios-switch',
            role: 'switch',
            'aria-checked': String(prefs.notifications),
            onClick: async () => {
              if (!prefs.notifications) await requestNotificationPermission();
              prefs = await savePrefs({ notifications: !prefs.notifications });
              close();
              openSettingsModal();
            },
          })
        ),
        el(
          'div',
          { className: 'list-row', style: { flexDirection: 'column', alignItems: 'flex-start', gap: '4px', fontSize: '12.5px', color: 'var(--text-secondary)' } },
          el('strong', { style: { color: 'var(--text-strong)' }, text: '방해금지 모드에서도 화면 깨우기 설정' }),
          el('span', { text: '• 아이폰: 설정 → 집중 모드 → 방해금지 → 앱 → 허용할 앱에 Echo 추가' }),
          el('span', { text: '• 갤럭시: 설정 → 알림 → 방해 금지 → 앱 알림 → Echo(또는 Chrome) 허용' })
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'list-row pressable',
            onClick: async () => {
              playChime();
              showInAppBanner({ title: 'Echo 테스트 알림', body: '실시간 알림이 정상 동작합니다!' });
              const r = await callApi('testPush');
              if (!r.ok && r.error?.code !== 'NO_PUSH_TOKEN') showToast(r.error?.message || '');
            },
          },
          el('div', { className: 'list-row-main', style: { color: 'var(--accent)' }, text: '테스트 알림 보내기' })
        )
      )
    ),
    el(
      'div',
      { className: 'list-section' },
      el('div', { className: 'list-section-title', text: 'Google Drive 저장 공간' }),
      el(
        'div',
        { className: 'list-card', style: { padding: '12px 14px' } },
        el(
          'div',
          { style: { display: 'flex', justifyContent: 'space-between', fontSize: '13px' } },
          el('span', { text: `${formatBytes(state.storage.usedBytes)} 사용 중` }),
          el('span', { style: { color: 'var(--text-secondary)' }, text: formatBytes(state.storage.limitBytes) })
        ),
        el('div', { className: 'storage-bar' }, el('div', { className: 'storage-bar-fill', style: { width: `${usedRatio}%` } }))
      )
    ),
    el(
      'div',
      { style: { display: 'flex', gap: '8px' } },
      el('button', {
        type: 'button',
        className: 'btn btn-secondary',
        style: { flex: '1' },
        text: '모든 기기 로그아웃',
        onClick: async () => {
          await callApi('logoutAll');
          await doLocalLogout();
          close();
        },
      }),
      el('button', {
        type: 'button',
        className: 'btn btn-danger',
        style: { flex: '1' },
        text: '로그아웃',
        onClick: async () => {
          await callApi('logout');
          await doLocalLogout();
          close();
        },
      })
    )
  );

  close = openSheet({ title: '사용자 설정', content });
}

async function doLocalLogout() {
  syncEngine?.stop();
  await setToken(null);
  state.me = null;
  state.rooms = [];
  state.friends = [];
  activeRoomId = null;
  showToast('로그아웃되었습니다');
  render();
}

/** 아이디로 친구 추가 모달 */
function openAddFriendModal() {
  let close;
  const input = el('input', { className: 'input-pill', placeholder: '친구 아이디 정확히 입력 (예: echo_bob)' });
  const form = el(
    'form',
    {
      className: 'field-group',
      onSubmit: async (e) => {
        e.preventDefault();
        const id = input.value.trim().toLowerCase();
        if (!id) return showToast('아이디를 입력해 주세요');
        const res = await callApi('addFriend', { loginId: id });
        if (!res.ok) return showToast(res.error?.message || '친구를 찾을 수 없습니다');
        showToast(`${res.data.friend.displayName}님을 친구로 추가했어요!`);
        close();
        await loadInitialData();
      },
    },
    input,
    el('button', { type: 'submit', className: 'btn btn-primary btn-block', text: '친구 추가' })
  );
  close = openSheet({ title: '아이디로 친구 추가', content: form });
}

/** 새 그룹방 만들기 모달 */
function openCreateGroupModal() {
  let close;
  const titleInput = el('input', { className: 'input-pill', placeholder: '그룹 채널 이름 (예: 우리 팀)' });
  const selected = new Set();
  const list = el(
    'div',
    { className: 'list-card', style: { maxHeight: '220px', overflowY: 'auto' } },
    state.friends.length === 0
      ? el('div', { style: { padding: '14px', fontSize: '13px', color: 'var(--text-secondary)' }, text: '먼저 친구를 추가해 주세요.' })
      : state.friends.map((f) => {
          const chk = el('input', { type: 'checkbox' });
          chk.onchange = () => {
            if (chk.checked) selected.add(f.userId);
            else selected.delete(f.userId);
          };
          return el(
            'label',
            { className: 'list-row pressable', style: { cursor: 'pointer' } },
            chk,
            avatarEl({ id: f.userId, name: f.displayName, size: 'sm' }),
            el('div', { className: 'list-row-main', text: `${f.displayName} (@${f.loginId})` })
          );
        })
  );

  const form = el(
    'form',
    {
      className: 'field-group',
      onSubmit: async (e) => {
        e.preventDefault();
        if (selected.size === 0) return showToast('최소 1명의 친구를 선택해 주세요');
        const res = await callApi('createGroup', {
          title: titleInput.value.trim() || '새 그룹 채널',
          memberIds: [...selected],
        });
        if (!res.ok) return showToast(res.error?.message || '그룹 생성 실패');
        close();
        await loadInitialData();
        await selectRoom(res.data.roomId, true);
      },
    },
    titleInput,
    list,
    el('button', { type: 'submit', className: 'btn btn-primary btn-block', text: '그룹 채널 만들기' })
  );
  close = openSheet({ title: '새 그룹 채널 만들기', content: form });
}

/** 공통 메시지 전송 (낙관적 UI + GAS send + 사이드바 즉시 갱신) */
async function sendTextMessage(rid, text, replyToSeq) {
  const list = state.messagesByRoom[rid] || (state.messagesByRoom[rid] = []);
  const clientMsgId = crypto.randomUUID ? crypto.randomUUID() : `cid_${Date.now()}_${Math.random()}`;
  const tempMsg = {
    seq: 0,
    clientMsgId,
    senderId: state.me.userId,
    senderName: state.me.displayName,
    type: 'text',
    text,
    replyToSeq,
    createdAt: Date.now(),
    reactions: [],
    _pending: true,
  };
  list.push(tempMsg);
  render();

  const res = await callApi('send', { roomId: rid, type: 'text', text, clientMsgId, replyToSeq });
  if (res.ok && res.data?.message) {
    Object.assign(tempMsg, res.data.message, { senderName: state.me.displayName, _pending: false, _failed: false });
    const targetRoom = state.rooms.find((r) => r.roomId === rid);
    if (targetRoom) {
      targetRoom.lastMessagePreview = text.slice(0, 80);
      targetRoom.lastMessageAt = tempMsg.createdAt;
    }
    if (syncEngine && res.data.roomVer) syncEngine.knownRoomVer = res.data.roomVer;
    if (syncEngine) syncEngine.lastSeq = Math.max(syncEngine.lastSeq, tempMsg.seq);
    kvSet(`msgs_${rid}`, list.slice(-50));
  } else {
    tempMsg._pending = false;
    tempMsg._failed = true;
    showToast(res.error?.message || '전송에 실패했습니다');
  }
  render();
}

function startRealtimeSync() {
  if (syncEngine) syncEngine.stop();
  syncEngine = new SyncEngine(handleSyncUpdate);
  syncEngine.start();
}

window.addEventListener('resize', () => {
  if (window.innerWidth < 768 && showMembers) {
    showMembers = false;
    render();
  }
});

/** 앱 부트스트랩 (자동 로그인 확인) */
async function init() {
  prefs = await loadPrefs();
  applyPrefsToDom(prefs);
  setNotificationRoomHandler((rid) => selectRoom(rid, true));
  registerServiceWorker();

  const token = await getToken();
  if (token) {
    const meRes = await callApi('me', {}, { retries: 1 });
    if (meRes.ok && meRes.data?.user) {
      state.me = meRes.data.user;
      startRealtimeSync();
      await loadInitialData();
      return;
    } else {
      await setToken(null);
    }
  }
  render();
}

init();
