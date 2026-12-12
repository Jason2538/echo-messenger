/**
 * Firebase Cloud Messaging (모듈 버전) + 통합 서비스워커 푸시 알림 모듈
 * - 반드시 사용자가 버튼을 눌렀을 때만 알림 권한을 요청합니다 (iOS 필수 규칙).
 */
import { CONFIG } from '../config.js';
import { callApi } from './api.js';
import { showToast, showInAppBanner, playChime } from './ui/dom.js';

let swReg = null;
let onOpenRoomCallback = null;

export function setNotificationRoomHandler(fn) {
  onOpenRoomCallback = fn;
}

/** 서비스워커 등록 및 업데이트 감지 */
export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    swReg = await navigator.serviceWorker.register('./sw.js');

    // Firebase 설정이 있으면 서비스워커에 전달
    if (CONFIG.FIREBASE?.apiKey) {
      const sendCfg = () => {
        swReg.active?.postMessage({ type: 'INIT_FCM', firebaseConfig: CONFIG.FIREBASE });
      };
      if (swReg.active) sendCfg();
      swReg.addEventListener('updatefound', () => {
        const nw = swReg.installing;
        nw?.addEventListener('statechange', () => {
          if (nw.state === 'activated') {
            sendCfg();
            showToast('새 버전이 적용되었습니다. 새로고침해 주세요.');
          }
        });
      });
    }

    // 알림 탭 시 해당 방으로 이동
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'OPEN_ROOM' && event.data.roomId && onOpenRoomCallback) {
        onOpenRoomCallback(event.data.roomId);
      }
    });

    return swReg;
  } catch {
    return null;
  }
}

/** iOS 사파리 미설치 여부 판별 */
export function isIosSafariNotInstalled() {
  const ua = navigator.userAgent;
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  return isIos && !isStandalone;
}

function detectPlatform() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

/**
 * 알림 권한 요청 + FCM 토큰 발급 및 서버 등록
 * (반드시 사용자 버튼 클릭 핸들러에서 호출)
 */
export async function requestNotificationPermission() {
  if (!('Notification' in window)) {
    showToast('이 브라우저는 웹 푸시 알림을 지원하지 않습니다');
    return 'unsupported';
  }
  if (isIosSafariNotInstalled()) {
    showToast('아이폰은 사파리 공유 → "홈 화면에 추가"로 설치한 뒤 알림을 켤 수 있어요');
    return 'ios_not_installed';
  }

  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    showToast('알림 권한이 허용되지 않았습니다');
    return perm;
  }

  if (!CONFIG.FIREBASE?.apiKey || !CONFIG.VAPID_PUBLIC_KEY) {
    showToast('알림 권한 허용 완료! (Firebase 키 연결 후 백그라운드 푸시가 활성화됩니다)');
    return perm;
  }

  try {
    const [{ initializeApp, getApps }, { getMessaging, getToken, onMessage, isSupported }] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging.js'),
    ]);

    if (!(await isSupported())) {
      showToast('이 환경에서는 백그라운드 푸시가 지원되지 않습니다');
      return 'unsupported';
    }

    const app = getApps().length ? getApps()[0] : initializeApp(CONFIG.FIREBASE);
    const messaging = getMessaging(app);
    const reg = swReg || (await registerServiceWorker());
    if (reg?.active) {
      reg.active.postMessage({ type: 'INIT_FCM', firebaseConfig: CONFIG.FIREBASE });
    }

    const fcmToken = await getToken(messaging, {
      vapidKey: CONFIG.VAPID_PUBLIC_KEY,
      serviceWorkerRegistration: reg,
    });

    if (fcmToken) {
      await callApi('registerPushToken', {
        fcmToken,
        platform: detectPlatform(),
        userAgent: navigator.userAgent.slice(0, 180),
      });
      showToast('백그라운드 푸시 알림이 활성화되었습니다!');
    }

    // 포그라운드 메시지 수신 시 인앱 배너 + 알림음
    onMessage(messaging, (payload) => {
      const data = payload.data || {};
      const notif = payload.notification || {};
      playChime();
      showInAppBanner({
        title: data.title || notif.title || 'Echo',
        body: data.body || notif.body || '새 메시지가 도착했습니다',
        onClick: () => {
          if (data.roomId && onOpenRoomCallback) onOpenRoomCallback(data.roomId);
        },
      });
    });

    return 'granted';
  } catch (err) {
    showToast('푸시 등록 중 오류: ' + (err?.message || '알 수 없음'));
    return 'error';
  }
}

/** 앱 아이콘 배지 업데이트 */
export function updateAppBadge(count) {
  try {
    if ('setAppBadge' in navigator) {
      if (count > 0) navigator.setAppBadge(count);
      else navigator.clearAppBadge();
    }
  } catch {}
}
