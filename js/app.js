/**
 * Echo (디스코드 형식) 메인 애플리케이션 & 3단 반응형 라우터
 * - 데스크톱: [서버 레일] + [채널/DM 사이드바 + 내 상태 바] + [메인 채팅/친구] + [우측 멤버 목록]
 * - 모바일: [서버+채널/DM 드로어 + 하단 4탭바] ↔ [메인 채팅]
 */
import { CONFIG } from '../config.js';
import { createMockState } from './mock.js';
import { loadPrefs, savePrefs, applyPrefsToDom } from './store.js';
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
import { registerServiceWorker, requestNotificationPermission, updateAppBadge } from './push.js';

let state = createMockState();
let prefs = null;
let loggedIn = CONFIG.MOCK_MODE;

// 현재 선택된 컨텍스트
let activeServerId = 'srv_echo'; // 'home'(DM) 또는 serverId
let activeRoomId = 'ch_echo_general'; // roomId 또는 null(친구 화면)
let homeView = 'friends'; // 'friends' | 'dm'
let friendsFilter = 'online'; // 'online' | 'all'
let showMembers = window.innerWidth >= 1024;
let mobileNavOpen = false; // 모바일에서 서버/채널 목록 화면 열림 여부

function updateTotalBadge() {
  const srvUnread = state.servers.reduce(
    (s, srv) => s + srv.channels.reduce((c, ch) => c + (ch.unreadCount || 0), 0),
    0
  );
  const dmUnread = state.dms.reduce((s, d) => s + (d.unreadCount || 0), 0);
  updateAppBadge(srvUnread + dmUnread);
  return { srvUnread, dmUnread };
}

function getActiveChannelInfo() {
  if (activeServerId === 'home') {
    const dm = state.dms.find((d) => d.roomId === activeRoomId);
    if (!dm) return null;
    return {
      roomId: dm.roomId,
      kind: 'dm',
      name: dm.title,
      topic: dm.statusText,
      presence: dm.presence,
      userId: dm.userId,
      typingUsers: dm.typingUsers || [],
    };
  }
  const srv = state.servers.find((s) => s.serverId === activeServerId);
  const ch = srv?.channels.find((c) => c.roomId === activeRoomId);
  if (!ch) return null;
  return {
    roomId: ch.roomId,
    kind: 'channel',
    name: ch.name,
    topic: ch.topic,
    typingUsers: ch.roomId === 'ch_echo_general' ? ['박서연'] : [],
  };
}

/** 메인 렌더링 */
function render() {
  const app = document.getElementById('app');
  if (!app) return;
  app.innerHTML = '';

  if (!loggedIn) {
    app.appendChild(
      renderAuthScreen({
        onLoginSuccess: ({ loginId, displayName }) => {
          state.me.loginId = loginId;
          state.me.displayName = displayName;
          loggedIn = true;
          render();
        },
      })
    );
    return;
  }

  const { dmUnread } = updateTotalBadge();
  const shell = el('div', { className: `discord-shell ${mobileNavOpen ? 'mobile-nav-open' : ''}` });

  // 1열: 최좌측 서버 레일
  shell.appendChild(renderServerRail(dmUnread));

  // 2열: 채널 / DM 사이드바
  shell.appendChild(renderChannelSidebar());

  // 3열: 메인 영역 (채팅 또는 친구 관리)
  if (activeServerId === 'home' && homeView === 'friends') {
    shell.appendChild(renderFriendsMain());
  } else {
    const channel = getActiveChannelInfo();
    if (channel) {
      const msgs = state.messagesByRoom[channel.roomId] || [];
      const members =
        channel.kind === 'dm'
          ? [state.me, ...state.friends.filter((f) => f.userId === channel.userId)]
          : state.allMembers;

      shell.appendChild(
        renderDiscordChat({
          state,
          channel,
          messages: msgs,
          members,
          showMembers,
          onToggleMembers: () => {
            showMembers = !showMembers;
            render();
          },
          onOpenMobileNav: () => {
            mobileNavOpen = true;
            render();
          },
          onSendMessage: (rid, text, replyToSeq) => {
            const list = state.messagesByRoom[rid] || (state.messagesByRoom[rid] = []);
            const nextSeq = (list[list.length - 1]?.seq || 0) + 1;
            list.push({
              seq: nextSeq,
              senderId: state.me.userId,
              senderName: state.me.displayName,
              roleColor: state.me.roleColor,
              type: 'text',
              text,
              replyToSeq,
              createdAt: Date.now(),
              reactions: [],
            });
            if (!state.memberReadByRoom[rid]) state.memberReadByRoom[rid] = {};
            state.memberReadByRoom[rid][state.me.userId] = nextSeq;
          },
          onReact: (rid, seq, emoji) => {
            const msg = (state.messagesByRoom[rid] || []).find((m) => m.seq === seq);
            if (!msg) return;
            msg.reactions = msg.reactions || [];
            const entry = msg.reactions.find((r) => r.emoji === emoji);
            if (!entry) {
              msg.reactions.push({ emoji, users: [state.me.userId] });
            } else if (entry.users.includes(state.me.userId)) {
              entry.users = entry.users.filter((u) => u !== state.me.userId);
              if (entry.users.length === 0) msg.reactions = msg.reactions.filter((r) => r.emoji !== emoji);
            } else {
              entry.users.push(state.me.userId);
            }
          },
          onEditMessage: (rid, seq, newText) => {
            const msg = (state.messagesByRoom[rid] || []).find((m) => m.seq === seq);
            if (msg) {
              msg.text = newText;
              msg.editedAt = Date.now();
              showToast('메시지를 수정했어요');
            }
          },
          onDeleteMessage: (rid, seq) => {
            const msg = (state.messagesByRoom[rid] || []).find((m) => m.seq === seq);
            if (msg) {
              msg.deletedAt = Date.now();
              msg.text = '';
              showToast('메시지를 삭제했어요');
            }
          },
        })
      );
    }
  }

  // 모바일 하단 4탭바 (네비게이션 열려 있을 때 표시)
  shell.appendChild(renderMobileTabbar(dmUnread));
  app.appendChild(shell);
}

/** 1열: 최좌측 서버 레일 */
function renderServerRail(dmUnread) {
  const rail = el('nav', { className: 'server-rail', 'aria-label': '서버 목록' });

  // DM 홈 버튼
  rail.appendChild(
    el(
      'div',
      { className: `rail-item-wrap ${activeServerId === 'home' ? 'active' : ''} ${dmUnread > 0 ? 'has-unread' : ''}` },
      el('span', { className: 'rail-pill' }),
      el(
        'button',
        {
          type: 'button',
          className: 'rail-btn',
          title: '다이렉트 메시지 & 친구',
          onClick: () => {
            activeServerId = 'home';
            homeView = 'dm';
            if (!state.dms.some((d) => d.roomId === activeRoomId)) {
              activeRoomId = state.dms[0]?.roomId || null;
            }
            render();
          },
        },
        icon('chat-fill'),
        dmUnread > 0 ? el('span', { className: 'badge rail-badge', text: String(dmUnread) }) : null
      )
    )
  );

  rail.appendChild(el('div', { className: 'rail-sep' }));

  // 서버 아이콘 목록
  for (const srv of state.servers) {
    const unread = srv.channels.reduce((s, c) => s + (c.unreadCount || 0), 0);
    const isActive = activeServerId === srv.serverId;
    rail.appendChild(
      el(
        'div',
        { className: `rail-item-wrap ${isActive ? 'active' : ''} ${unread > 0 ? 'has-unread' : ''}` },
        el('span', { className: 'rail-pill' }),
        el(
          'button',
          {
            type: 'button',
            className: 'rail-btn',
            title: srv.name,
            style: isActive ? { background: srv.color } : null,
            text: srv.short,
            onClick: () => {
              activeServerId = srv.serverId;
              const first = srv.channels[0];
              if (first) {
                activeRoomId = first.roomId;
                first.unreadCount = 0;
              }
              render();
            },
          },
          unread > 0 ? el('span', { className: 'badge rail-badge', text: String(unread) }) : null
        )
      )
    );
  }

  // 새 서버 추가 버튼
  rail.appendChild(
    el(
      'div',
      { className: 'rail-item-wrap' },
      el(
        'button',
        {
          type: 'button',
          className: 'rail-btn add-btn',
          title: '새 서버 만들기',
          onClick: () => openCreateServerModal(),
        },
        icon('plus')
      )
    )
  );

  return rail;
}

/** 2열: 채널 / DM 사이드바 */
function renderChannelSidebar() {
  const sidebar = el('aside', { className: 'channel-sidebar' });

  if (activeServerId === 'home') {
    sidebar.appendChild(
      el(
        'div',
        { className: 'sidebar-header' },
        el(
          'button',
          {
            type: 'button',
            className: 'sidebar-search-btn',
            onClick: () => openAddFriendModal(),
          },
          icon('search', 'icon icon-sm'),
          '대화 찾기 또는 친구 추가'
        )
      )
    );

    const list = el('div', { className: 'sidebar-list scroll-y' });

    // 친구 메뉴
    list.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: `channel-row ${homeView === 'friends' ? 'active' : ''}`,
          onClick: () => {
            homeView = 'friends';
            mobileNavOpen = false;
            render();
          },
        },
        icon('friends'),
        el('span', { className: 'channel-row-name', text: '친구' })
      )
    );

    list.appendChild(
      el(
        'div',
        { className: 'sidebar-category' },
        el('span', { text: '다이렉트 메시지' }),
        el(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            style: { minWidth: '22px', minHeight: '22px' },
            title: '새 DM 시작',
            onClick: () => openAddFriendModal(),
          },
          icon('plus', 'icon icon-sm')
        )
      )
    );

    for (const dm of state.dms) {
      const isActive = homeView === 'dm' && activeRoomId === dm.roomId;
      list.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: `channel-row ${isActive ? 'active' : ''} ${dm.unreadCount > 0 ? 'unread' : ''}`,
            onClick: () => {
              homeView = 'dm';
              activeRoomId = dm.roomId;
              dm.unreadCount = 0;
              mobileNavOpen = false;
              render();
            },
          },
          avatarEl({ id: dm.userId, name: dm.title, size: 'sm', presence: dm.presence }),
          el(
            'div',
            { style: { flex: '1', minWidth: '0' } },
            el('div', { className: 'channel-row-name', text: dm.title }),
            el('div', { className: 'channel-row-sub', text: dm.statusText })
          ),
          dm.unreadCount > 0 ? el('span', { className: 'badge', text: String(dm.unreadCount) }) : null
        )
      );
    }

    sidebar.appendChild(list);
  } else {
    const srv = state.servers.find((s) => s.serverId === activeServerId);
    sidebar.appendChild(
      el(
        'div',
        { className: 'sidebar-header' },
        el('span', { text: srv?.name || '서버' }),
        el(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            title: '새 채널 추가',
            onClick: () => openCreateChannelModal(srv),
          },
          icon('plus', 'icon icon-sm')
        )
      )
    );

    const list = el('div', { className: 'sidebar-list scroll-y' });
    const cats = [...new Set((srv?.channels || []).map((c) => c.category))];

    for (const cat of cats) {
      list.appendChild(el('div', { className: 'sidebar-category' }, el('span', { text: cat })));
      for (const ch of srv.channels.filter((c) => c.category === cat)) {
        const isActive = activeRoomId === ch.roomId;
        list.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: `channel-row ${isActive ? 'active' : ''} ${ch.unreadCount > 0 ? 'unread' : ''}`,
              onClick: () => {
                activeRoomId = ch.roomId;
                ch.unreadCount = 0;
                mobileNavOpen = false;
                render();
              },
            },
            el('span', { className: 'channel-hash', text: '#' }),
            el('span', { className: 'channel-row-name', text: ch.name }),
            ch.muted ? icon('bell-off', 'icon icon-sm') : null,
            ch.unreadCount > 0 ? el('span', { className: 'badge', text: String(ch.unreadCount) }) : null
          )
        );
      }
    }
    sidebar.appendChild(list);
  }

  // 하단 내 상태 바 (디스코드 시그니처)
  sidebar.appendChild(
    el(
      'div',
      { className: 'user-panel' },
      avatarEl({ id: state.me.userId, name: state.me.displayName, size: 'sm', presence: state.me.presence }),
      el(
        'div',
        { className: 'user-panel-info', onClick: () => openSettingsModal() },
        el('div', { className: 'user-panel-name', text: state.me.displayName }),
        el('div', { className: 'user-panel-status', text: state.me.statusMessage || '온라인' })
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'icon-btn',
          'aria-label': '사용자 설정',
          onClick: () => openSettingsModal(),
        },
        icon('settings')
      )
    )
  );

  return sidebar;
}

/** 친구 관리 메인 화면 (디스코드 친구 탭 스타일) */
function renderFriendsMain() {
  const stage = el('div', { className: 'main-stage' });
  const list = state.friends.filter((f) => (friendsFilter === 'online' ? f.presence !== 'offline' : true));

  stage.append(
    el(
      'header',
      { className: 'chat-topbar' },
      el(
        'button',
        { type: 'button', className: 'icon-btn mobile-only', onClick: () => { mobileNavOpen = true; render(); } },
        icon('back')
      ),
      icon('friends'),
      el('span', { className: 'chat-topbar-name', style: { marginRight: '10px' }, text: '친구' }),
      el(
        'div',
        { style: { display: 'flex', gap: '6px', flex: '1' } },
        el('button', {
          type: 'button',
          className: `btn ${friendsFilter === 'online' ? 'btn-secondary' : ''}`,
          style: { minHeight: '30px', padding: '0 12px' },
          text: '온라인',
          onClick: () => { friendsFilter = 'online'; render(); },
        }),
        el('button', {
          type: 'button',
          className: `btn ${friendsFilter === 'all' ? 'btn-secondary' : ''}`,
          style: { minHeight: '30px', padding: '0 12px' },
          text: '모두',
          onClick: () => { friendsFilter = 'all'; render(); },
        })
      ),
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
      el('div', {
        className: 'list-section-title',
        text: `${friendsFilter === 'online' ? '온라인' : '모든 친구'} — ${list.length}`,
      }),
      el(
        'div',
        { className: 'list-card' },
        list.map((f) =>
          el(
            'div',
            { className: 'list-row pressable' },
            avatarEl({ id: f.userId, name: f.displayName, size: 'md', presence: f.presence }),
            el(
              'div',
              { className: 'list-row-main' },
              el('div', { className: 'list-row-title', text: f.displayName }),
              el('div', { className: 'list-row-sub', text: `${f.statusMessage || ''} · @${f.loginId}` })
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'icon-btn',
                title: '메시지 보내기',
                onClick: () => openOrCreateDm(f),
              },
              icon('chat')
            )
          )
        )
      )
    )
  );
  return stage;
}

/** 1:1 DM 열기 또는 생성 */
function openOrCreateDm(friend) {
  let dm = state.dms.find((d) => d.userId === friend.userId);
  if (!dm) {
    const pair = [state.me.userId, friend.userId].sort();
    const roomId = `dm_${pair[0]}_${pair[1]}`;
    dm = {
      roomId,
      userId: friend.userId,
      title: friend.displayName,
      presence: friend.presence,
      statusText: friend.statusMessage || '',
      unreadCount: 0,
      muted: false,
      typingUsers: [],
    };
    state.dms.unshift(dm);
    state.messagesByRoom[roomId] = [];
  }
  activeServerId = 'home';
  homeView = 'dm';
  activeRoomId = dm.roomId;
  mobileNavOpen = false;
  render();
}

/** 모바일 하단 4탭바 */
function renderMobileTabbar(dmUnread) {
  return el(
    'nav',
    { className: 'mobile-tabbar', 'aria-label': '모바일 메뉴' },
    el(
      'button',
      {
        type: 'button',
        className: `mobile-tab-btn ${activeServerId !== 'home' ? 'active' : ''}`,
        onClick: () => {
          activeServerId = state.servers[0]?.serverId || 'home';
          render();
        },
      },
      icon('chat'),
      '서버'
    ),
    el(
      'button',
      {
        type: 'button',
        className: `mobile-tab-btn ${activeServerId === 'home' && homeView === 'dm' ? 'active' : ''}`,
        onClick: () => {
          activeServerId = 'home';
          homeView = 'dm';
          render();
        },
      },
      icon('chat-fill'),
      dmUnread > 0 ? `메시지 (${dmUnread})` : '메시지'
    ),
    el(
      'button',
      {
        type: 'button',
        className: `mobile-tab-btn ${activeServerId === 'home' && homeView === 'friends' ? 'active' : ''}`,
        onClick: () => {
          activeServerId = 'home';
          homeView = 'friends';
          mobileNavOpen = false;
          render();
        },
      },
      icon('friends'),
      '친구'
    ),
    el(
      'button',
      {
        type: 'button',
        className: 'mobile-tab-btn',
        onClick: () => openSettingsModal(),
      },
      icon('settings'),
      '설정'
    )
  );
}

/** 사용자 설정 모달 */
function openSettingsModal() {
  let close;
  const themeSeg = el(
    'div',
    { className: 'segmented' },
    [
      { id: 'dark', label: '다크 (디스코드 기본)' },
      { id: 'light', label: '라이트' },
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

  const usedRatio = Math.min(100, Math.round((state.storage.usedBytes / state.storage.limitBytes) * 100));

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
          avatarEl({ id: state.me.userId, name: state.me.displayName, size: 'md', presence: state.me.presence }),
          el(
            'div',
            { className: 'list-row-main' },
            el('div', { className: 'list-row-title', text: state.me.displayName }),
            el('div', { className: 'list-row-sub', text: `@${state.me.loginId} · ${state.me.statusMessage}` })
          )
        )
      )
    ),
    el(
      'div',
      { className: 'list-section' },
      el('div', { className: 'list-section-title', text: '디스플레이' }),
      el('div', { style: { marginBottom: '10px' } }, themeSeg),
      fontSeg
    ),
    el(
      'div',
      { className: 'list-section' },
      el('div', { className: 'list-section-title', text: '알림 및 저장 공간' }),
      el(
        'div',
        { className: 'list-card' },
        el(
          'div',
          { className: 'list-row' },
          el('div', { className: 'list-row-main', text: '푸시 알림 받기' }),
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
          'button',
          {
            type: 'button',
            className: 'list-row pressable',
            onClick: () => {
              playChime();
              showInAppBanner({
                title: 'Echo 테스트 알림',
                body: '#일반 — 박서연님이 새 메시지를 보냈어요.',
              });
            },
          },
          el('div', { className: 'list-row-main', style: { color: 'var(--accent)' }, text: '테스트 알림 보내기' })
        ),
        el(
          'div',
          { className: 'list-row', style: { flexDirection: 'column', alignItems: 'stretch', gap: '4px' } },
          el(
            'div',
            { style: { display: 'flex', justifyContent: 'space-between', fontSize: '13px' } },
            el('span', { text: `Google Drive ${formatBytes(state.storage.usedBytes)} 사용` }),
            el('span', { style: { color: 'var(--text-secondary)' }, text: formatBytes(state.storage.limitBytes) })
          ),
          el('div', { className: 'storage-bar' }, el('div', { className: 'storage-bar-fill', style: { width: `${usedRatio}%` } }))
        )
      )
    ),
    el('button', {
      type: 'button',
      className: 'btn btn-danger btn-block',
      text: '로그아웃',
      onClick: () => {
        close();
        loggedIn = false;
        showToast('로그아웃되었습니다');
        render();
      },
    })
  );

  close = openSheet({ title: '사용자 설정', content });
}

/** 새 서버 만들기 모달 */
function openCreateServerModal() {
  let close;
  const input = el('input', { className: 'input-pill', placeholder: '서버 이름 (예: 우리 가족방)' });
  const form = el(
    'form',
    {
      className: 'field-group',
      onSubmit: (e) => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name) return showToast('서버 이름을 입력해 주세요');
        const srvId = `srv_${Date.now()}`;
        const chId = `ch_${Date.now()}`;
        state.servers.push({
          serverId: srvId,
          name,
          short: name.slice(0, 2),
          color: '#5865F2',
          channels: [{ roomId: chId, name: '일반', category: '텍스트 채널', topic: `${name} 기본 채널`, unreadCount: 0, muted: false }],
        });
        state.messagesByRoom[chId] = [];
        activeServerId = srvId;
        activeRoomId = chId;
        close();
        render();
      },
    },
    input,
    el('button', { type: 'submit', className: 'btn btn-primary btn-block', text: '서버 만들기' })
  );
  close = openSheet({ title: '새 서버 만들기', content: form });
}

/** 새 채널 추가 모달 */
function openCreateChannelModal(srv) {
  if (!srv) return;
  let close;
  const input = el('input', { className: 'input-pill', placeholder: '채널 이름 (예: 회의록)' });
  const form = el(
    'form',
    {
      className: 'field-group',
      onSubmit: (e) => {
        e.preventDefault();
        const name = input.value.trim().replace(/\s+/g, '-');
        if (!name) return showToast('채널 이름을 입력해 주세요');
        const chId = `ch_${Date.now()}`;
        srv.channels.push({ roomId: chId, name, category: '텍스트 채널', topic: '', unreadCount: 0, muted: false });
        state.messagesByRoom[chId] = [];
        activeRoomId = chId;
        mobileNavOpen = false;
        close();
        render();
      },
    },
    input,
    el('button', { type: 'submit', className: 'btn btn-primary btn-block', text: '채널 만들기' })
  );
  close = openSheet({ title: `${srv.name}에 채널 추가`, content: form });
}

/** 아이디로 친구 추가 모달 */
function openAddFriendModal() {
  let close;
  const input = el('input', { className: 'input-pill', placeholder: '친구 아이디 입력 (예: alex)' });
  const form = el(
    'form',
    {
      className: 'field-group',
      onSubmit: (e) => {
        e.preventDefault();
        const id = input.value.trim().toLowerCase();
        if (!id) return showToast('아이디를 입력해 주세요');
        if (state.friends.some((f) => f.loginId === id)) return showToast('이미 친구 목록에 있어요');
        state.friends.push({
          userId: `u_${Date.now()}`,
          loginId: id,
          displayName: id,
          statusMessage: 'Echo 새 친구',
          presence: 'online',
          roleColor: '#5865F2',
        });
        showToast(`@${id}님을 친구로 추가했어요`);
        close();
        render();
      },
    },
    input,
    el('button', { type: 'submit', className: 'btn btn-primary btn-block', text: '친구 추가' })
  );
  close = openSheet({ title: '아이디로 친구 추가', content: form });
}

window.addEventListener('resize', () => {
  if (window.innerWidth < 768 && showMembers) {
    showMembers = false;
    render();
  }
});

async function init() {
  prefs = await loadPrefs();
  applyPrefsToDom(prefs);
  registerServiceWorker();
  render();
}

init();
