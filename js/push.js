/**
 * 푸시 알림 및 서비스워커 등록 모듈
 * - 5단계에서 Firebase JS SDK(모듈 버전) + VAPID + sw.js 통합 푸시와 연동됩니다.
 */
import { CONFIG } from '../config.js';
import { showToast } from './ui/dom.js';

/** 서비스워커 등록 */
export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.register('./sw.js');
    return reg;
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

/** 알림 권한 요청 (반드시 사용자 버튼 클릭 이벤트에서 호출) */
export async function requestNotificationPermission() {
  if (!('Notification' in window)) {
    showToast('이 브라우저는 알림을 지원하지 않습니다');
    return 'unsupported';
  }
  const perm = await Notification.requestPermission();
  if (perm === 'granted') {
    showToast(CONFIG.MOCK_MODE ? '알림이 켜졌습니다 (5단계에서 FCM 연동)' : '알림이 켜졌습니다');
  } else {
    showToast('알림 권한이 허용되지 않았습니다');
  }
  return perm;
}

/** 앱 아이콘 배지 업데이트 (지원 기기) */
export function updateAppBadge(count) {
  try {
    if ('setAppBadge' in navigator) {
      if (count > 0) navigator.setAppBadge(count);
      else navigator.clearAppBadge();
    }
  } catch {
    // 미지원 환경 무시
  }
}
