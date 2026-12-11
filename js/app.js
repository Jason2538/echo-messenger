/**
 * Echo 메인 애플리케이션 & 라우터
 * - 하단 반투명 탭바 3개(채팅 / 친구 / 설정)
 * - History API를 연동해 안드로이드 뒤로가기 버튼이 자연스럽게 "이전 화면"으로 동작합니다.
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
import { renderOnboarding, renderAuthScreen } from './auth.js';
import { renderRoomsTab, renderRoomInfoScreen } from './rooms.js';
import { renderFriendsTab } from './friends.js';
import { renderChatScreen } from './chat.js';
import {
  registerServiceWorker,
  requestNotificationPermission,
  updateAppBadge,
} from './push.js';
import { onConnectionChange } from './api.js';

let state = createMockState();
let prefs = null;
let loggedIn = CONFIG.MOCK_MODE; // 1단계 프로토타입에서는 바로 탭 화면 확인 가능(설정에서 로그인/온보딩 전환 가능)
let activeTab = 'rooms'; // rooms | friends | settings
let openRoomId = null;
let openRoomInfo = false;
let authView = null; // null | 'onboarding' | 'auth'
let connectionStatus = 'online';
let deferredInstallPrompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
});

onConnectionChange((st) => {
  connectionStatus = st;
});

/** 전체 안 읽은 메시지 합계 계산 및 앱 배지 반영 */
function getTotalUnread() {
  const total = state.rooms.reduce((sum, r) => sum + (r.unreadCount || 0), 0);
  updateAppBadge(total);
  return total;
}

/** 메인 렌더링 */
function render() {
  const app = document.getElementById('app');
  if (!app) return;
  app.innerHTML = '';

  // 온보딩 또는 로그인 화면
  if (authView === 'onboarding') {
    app.appendChild(
      renderOnboarding({
        deferredInstallPrompt,
        onComplete: () => {
          authView = loggedIn ? null : 'auth';
          render();
        },
      })
    );
    return;
  }

  if (authView === 'auth' || !loggedIn) {
    app.appendChild(
      renderAuthScreen({
        onLoginSuccess: ({ loginId, displayName }) => {
          state.me.loginId = loginId;
          state.me.displayName = displayName;
          loggedIn = true;
          authView = null;
          render();
        },
        onOpenOnboarding: () => {
          authView = 'onboarding';
          render();
        },
      })
    );
    return;
  }

  // 기본 탭 화면
  if (activeTab === 'rooms') {
    app.appendChild(
      renderRoomsTab({
        state,
        connectionStatus,
        onOpenRoom: (roomId) => {
          openRoomId = roomId;
          const room = state.rooms.find((r) => r.roomId === roomId);
          if (room) room.unreadCount = 0;
          history.pushState({ roomId }, '', `#room/${roomId}`);
          render();
        },
        onCreateChat: (userIds, title) => {
          if (userIds.length === 1) {
            const f = state.friends.find((x) => x.userId === userIds[0]);
            if (f) openOrCreateDm(f);
          } else {
            const members = [
              { userId: state.me.userId, displayName: state.me.displayName, lastReadSeq: 0 },
              ...userIds.map((uid) => {
                const f = state.friends.find((x) => x.userId === uid);
                return { userId: uid, displayName: f?.displayName || uid, lastReadSeq: 0 };
              }),
            ];
            const roomId = `grp_${Date.now()}`;
            const groupTitle = title || members.slice(1).map((m) => m.displayName).join(', ');
            state.rooms.unshift({
              roomId,
              type: 'group',
              title: groupTitle,
              pinned: false,
              muted: false,
              unreadCount: 0,
              lastMessagePreview: '그룹 채팅방이 만들어졌어요',
              lastMessageAt: Date.now(),
              members,
              typingUsers: [],
            });
            state.messagesByRoom[roomId] = [
              {
                seq: 1,
                messageId: `sys_${Date.now()}`,
                senderId: 'system',
                type: 'system',
                text: `${groupTitle} 그룹방이 생성되었습니다.`,
                createdAt: Date.now(),
              },
            ];
            openRoomId = roomId;
            render();
          }
        },
        onTogglePin: (roomId) => {
          const r = state.rooms.find((x) => x.roomId === roomId);
          if (r) {
            r.pinned = !r.pinned;
            showToast(r.pinned ? '상단에 고정했어요' : '고정을 해제했어요');
            render();
          }
        },
        onToggleMute: (roomId) => {
          const r = state.rooms.find((x) => x.roomId === roomId);
          if (r) {
            r.muted = !r.muted;
            showToast(r.muted ? '이 방 알림을 껐어요' : '이 방 알림을 켰어요');
            render();
          }
        },
        onLeaveRoom: (roomId) => {
          state.rooms = state.rooms.filter((x) => x.roomId !== roomId);
          showToast('채팅방을 나갔어요');
          render();
        },
      })
    );
  } else if (activeTab === 'friends') {
    app.appendChild(
      renderFriendsTab({
        state,
        onStartDm: (friend) => openOrCreateDm(friend),
        onAddFriend: (loginId) => {
          if (state.friends.some((f) => f.loginId === loginId)) {
            showToast('이미 친구 목록에 있어요');
            return;
          }
          state.friends.push({
            userId: `u_${Date.now()}`,
            loginId,
            displayName: loginId,
            statusMessage: 'Echo 새 친구',
            favorite: false,
          });
          showToast(`@${loginId} 님을 친구로 추가했어요`);
          render();
        },
        onToggleFavorite: (userId) => {
          const f = state.friends.find((x) => x.userId === userId);
          if (f) {
            f.favorite = !f.favorite;
            showToast(f.favorite ? '즐겨찾기에 추가했어요' : '즐겨찾기에서 해제했어요');
            render();
          }
        },
      })
    );
  } else {
    app.appendChild(renderSettingsTab());
  }

  // 하단 반투명 탭바
  app.appendChild(renderTabBar());

  // 열려 있는 채팅방 (스택 push)
  if (openRoomId) {
    const room = state.rooms.find((r) => r.roomId === openRoomId);
    if (room) {
      const msgs = state.messagesByRoom[room.roomId] || [];
      app.appendChild(
        renderChatScreen({
          state,
          room,
          messages: msgs,
          onBack: () => {
            openRoomId = null;
            openRoomInfo = false;
            render();
          },
          onOpenInfo: () => {
            openRoomInfo = true;
            render();
          },
          onSendMessage: (rid, text, replyToSeq) => {
            const list = state.messagesByRoom[rid] || (state.messagesByRoom[rid] = []);
            const nextSeq = (list[list.length - 1]?.seq || 0) + 1;
            list.push({
              seq: nextSeq,
              messageId: `m_${Date.now()}`,
              senderId: state.me.userId,
              senderName: state.me.displayName,
              type: 'text',
              text,
              replyToSeq,
              createdAt: Date.now(),
              reactions: [],
            });
            const targetRoom = state.rooms.find((r) => r.roomId === rid);
            if (targetRoom) {
              targetRoom.lastMessagePreview = text;
              targetRoom.lastMessageAt = Date.now();
              const meMember = targetRoom.members.find((m) => m.userId === state.me.userId);
              if (meMember) meMember.lastReadSeq = nextSeq;
            }
          },
          onReact: (rid, seq, emoji) => {
            const msg = (state.messagesByRoom[rid] || []).find((m) => m.seq === seq);
            if (!msg) return;
            msg.reactions = msg.reactions || [];
            let entry = msg.reactions.find((r) => r.emoji === emoji);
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
              showToast('모두에게 삭제했어요');
            }
          },
        })
      );

      if (openRoomInfo) {
        app.appendChild(
          renderRoomInfoScreen({
            room,
            messages: msgs,
            onBack: () => {
              openRoomInfo = false;
              render();
            },
            onToggleMute: (rid) => {
              const target = state.rooms.find((r) => r.roomId === rid);
              if (target) target.muted = !target.muted;
            },
            onLeaveRoom: (rid) => {
              state.rooms = state.rooms.filter((r) => r.roomId !== rid);
              openRoomId = null;
              openRoomInfo = false;
              showToast('채팅방을 나갔어요');
            },
          })
        );
      }
    }
  }
}

/** 1:1 채팅방 열기 또는 생성 */
function openOrCreateDm(friend) {
  const pair = [state.me.userId, friend.userId].sort();
  const dmId = `dm_${pair[0]}_${pair[1]}`;
  let room = state.rooms.find((r) => r.roomId === dmId);
  if (!room) {
    room = {
      roomId: dmId,
      type: 'dm',
      title: friend.displayName,
      pinned: false,
      muted: false,
      unreadCount: 0,
      lastMessagePreview: '',
      lastMessageAt: Date.now(),
      members: [
        { userId: state.me.userId, displayName: state.me.displayName, lastReadSeq: 0 },
        { userId: friend.userId, displayName: friend.displayName, lastReadSeq: 0 },
      ],
      typingUsers: [],
    };
    state.rooms.unshift(room);
    state.messagesByRoom[dmId] = [];
  }
  activeTab = 'rooms';
  openRoomId = dmId;
  room.unreadCount = 0;
  render();
}

/** 하단 반투명 탭바 */
function renderTabBar() {
  const totalUnread = getTotalUnread();
  const tabs = [
    { id: 'rooms', label: '채팅', iconName: 'chat', badge: totalUnread },
    { id: 'friends', label: '친구', iconName: 'friends', badge: 0 },
    { id: 'settings', label: '설정', iconName: 'settings', badge: 0 },
  ];

  return el(
    'nav',
    { className: 'tab-bar', 'aria-label': '주 메뉴' },
    tabs.map((t) => {
      const isActive = activeTab === t.id;
      return el(
        'button',
        {
          type: 'button',
          className: `tab-item ${isActive ? 'active' : ''}`,
          'aria-current': isActive ? 'page' : null,
          onClick: () => {
            activeTab = t.id;
            render();
          },
        },
        el(
          'span',
          { className: 'tab-icon-wrap' },
          icon(isActive ? `${t.iconName}-fill` : t.iconName),
          t.badge > 0 ? el('span', { className: 'badge', text: t.badge > 99 ? '99+' : String(t.badge) }) : null
        ),
        el('span', { text: t.label })
      );
    })
  );
}

/** 설정 탭 화면 */
function renderSettingsTab() {
  const screen = el('div', { className: 'screen screen-grouped screen-tabs-pad' });

  const navBar = el(
    'header',
    { className: 'nav-bar' },
    el('div', { className: 'nav-left' }),
    el('div', { className: 'nav-title-center', text: '설정' }),
    el('div', { className: 'nav-right' })
  );

  const scroller = el('div', { className: 'scroll-y', style: { flex: '1' } });
  scroller.addEventListener('scroll', () => {
    navBar.classList.toggle('scrolled', scroller.scrollTop > 36);
  });

  // 테마 세그먼트
  const themeSeg = el(
    'div',
    { className: 'segmented' },
    [
      { id: 'system', label: '시스템' },
      { id: 'light', label: '라이트' },
      { id: 'dark', label: '다크' },
    ].map((opt) =>
      el('button', {
        type: 'button',
        className: prefs.theme === opt.id ? 'active' : '',
        text: opt.label,
        onClick: async () => {
          prefs = await savePrefs({ theme: opt.id });
          render();
        },
      })
    )
  );

  // 글자 크기 3단계 세그먼트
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
          render();
        },
      })
    )
  );

  const usedRatio = Math.min(100, Math.round((state.storage.usedBytes / state.storage.limitBytes) * 100));

  scroller.append(
    el('div', { className: 'large-title-wrap' }, el('h1', { className: 'large-title', text: '설정' })),

    // 내 프로필 섹션
    el(
      'div',
      { className: 'list-section' },
      el(
        'div',
        { className: 'list-card' },
        el(
          'button',
          {
            type: 'button',
            className: 'list-row pressable',
            onClick: () => openProfileEditSheet(),
          },
          avatarEl({ id: state.me.userId, name: state.me.displayName, size: 'lg' }),
          el(
            'div',
            { className: 'list-row-main' },
            el('div', { className: 'list-row-title', style: { fontWeight: '700', fontSize: '18px' }, text: state.me.displayName }),
            el('div', { className: 'list-row-sub', text: state.me.statusMessage || '상태 메시지를 입력해 보세요' }),
            el('div', { className: 'list-row-sub', text: `@${state.me.loginId}` })
          ),
          icon('chevron-right', 'icon icon-sm')
        )
      )
    ),

    // 화면 설정
    el(
      'div',
      { className: 'list-section' },
      el('div', { className: 'list-section-title', text: '화면' }),
      el(
        'div',
        { className: 'list-card', style: { padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '14px' } },
        el('div', {}, el('div', { style: { fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '6px' }, text: '테마' }), themeSeg),
        el('div', {}, el('div', { style: { fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '6px' }, text: '글자 크기' }), fontSeg)
      )
    ),

    // 알림 설정
    el(
      'div',
      { className: 'list-section' },
      el('div', { className: 'list-section-title', text: '알림' }),
      el(
        'div',
        { className: 'list-card' },
        el(
          'div',
          { className: 'list-row' },
          icon('bell'),
          el('div', { className: 'list-row-main', text: '알림 받기' }),
          el('button', {
            type: 'button',
            className: 'ios-switch',
            role: 'switch',
            'aria-checked': String(prefs.notifications),
            onClick: async () => {
              if (!prefs.notifications) await requestNotificationPermission();
              prefs = await savePrefs({ notifications: !prefs.notifications });
              render();
            },
          })
        ),
        el(
          'div',
          { className: 'list-row' },
          icon('lock'),
          el('div', { className: 'list-row-main', text: '알림 미리보기 숨기기' }),
          el('button', {
            type: 'button',
            className: 'ios-switch',
            role: 'switch',
            'aria-checked': String(prefs.hidePreview),
            onClick: async () => {
              prefs = await savePrefs({ hidePreview: !prefs.hidePreview });
              render();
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
                body: '앱이 열려 있을 때는 이렇게 부드러운 배너로 알려드려요.',
              });
            },
          },
          icon('send'),
          el('div', { className: 'list-row-main', style: { color: 'var(--accent)' }, text: '테스트 알림 보내기' })
        )
      )
    ),

    // 저장 공간
    el(
      'div',
      { className: 'list-section' },
      el('div', { className: 'list-section-title', text: 'Google Drive 저장 공간' }),
      el(
        'div',
        { className: 'list-card', style: { padding: '14px 16px' } },
        el(
          'div',
          { style: { display: 'flex', justifyContent: 'space-between', fontSize: '14px' } },
          el('span', { text: `${formatBytes(state.storage.usedBytes)} 사용 중` }),
          el('span', { style: { color: 'var(--text-secondary)' }, text: `전체 ${formatBytes(state.storage.limitBytes)}` })
        ),
        el('div', { className: 'storage-bar' }, el('div', { className: 'storage-bar-fill', style: { width: `${usedRatio}%` } }))
      )
    ),

    // 계정 및 미리보기 화면 전환
    el(
      'div',
      { className: 'list-section' },
      el('div', { className: 'list-section-title', text: '계정 및 앱 정보' }),
      el(
        'div',
        { className: 'list-card' },
        el(
          'div',
          { className: 'list-row' },
          el('div', { className: 'list-row-main', text: '서버 상태' }),
          el(
            'span',
            { className: 'status-pill' },
            el('span', { className: 'status-dot' }),
            CONFIG.MOCK_MODE ? 'UI 미리보기 모드' : '정상 연결됨'
          )
        ),
        el(
          'div',
          { className: 'list-row' },
          el('div', { className: 'list-row-main', text: '앱 버전' }),
          el('span', { style: { fontSize: '14px', color: 'var(--text-secondary)' }, text: CONFIG.APP_VERSION })
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'list-row pressable',
            onClick: () => {
              authView = 'onboarding';
              render();
            },
          },
          el('div', { className: 'list-row-main', text: '온보딩 화면 보기' }),
          icon('chevron-right', 'icon icon-sm')
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'list-row pressable',
            style: { color: 'var(--danger)' },
            onClick: () => {
              loggedIn = false;
              authView = 'auth';
              showToast('로그아웃되었습니다');
              render();
            },
          },
          icon('logout'),
          el('div', { className: 'list-row-main', text: '로그아웃' })
        )
      )
    )
  );

  screen.append(navBar, scroller);
  return screen;
}

/** 내 프로필 편집 시트 */
function openProfileEditSheet() {
  let closeSheet;
  const nameInput = el('input', { className: 'input-pill', type: 'text', value: state.me.displayName, placeholder: '표시 이름' });
  const statusInput = el('input', { className: 'input-pill', type: 'text', value: state.me.statusMessage || '', placeholder: '상태 메시지' });
  const form = el(
    'form',
    {
      className: 'field-group',
      style: { padding: '8px 0' },
      onSubmit: (e) => {
        e.preventDefault();
        if (!nameInput.value.trim()) return showToast('이름을 입력해 주세요');
        state.me.displayName = nameInput.value.trim();
        state.me.statusMessage = statusInput.value.trim();
        showToast('프로필을 저장했어요');
        closeSheet();
        render();
      },
    },
    nameInput,
    statusInput,
    el('button', { type: 'submit', className: 'btn btn-primary btn-block', text: '저장' })
  );
  closeSheet = openSheet({ title: '프로필 편집', content: form });
}

/** 안드로이드 뒤로가기 버튼(popstate) 처리 */
window.addEventListener('popstate', () => {
  if (openRoomInfo) {
    openRoomInfo = false;
    render();
  } else if (openRoomId) {
    openRoomId = null;
    render();
  }
});

/** 앱 부트스트랩 */
async function init() {
  prefs = await loadPrefs();
  applyPrefsToDom(prefs);
  registerServiceWorker();
  render();
}

init();
