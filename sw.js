/**
 * Echo 통합 서비스워커 (앱 셸 캐시 + FCM 백그라운드 고우선순위 푸시 알림)
 * - GitHub Pages 하위 경로(/echo-messenger/) scope에 맞춰 상대 경로로 동작합니다.
 */

const CACHE_VERSION = 'echo-shell-v3';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './config.js',
  './css/tokens.css',
  './css/base.css',
  './css/components.css',
  './css/screens.css',
  './css/apple.css',
  './assets/icons/sprite.svg',
  './assets/app-icon/icon-192.png',
  './assets/app-icon/icon-512.png',
  './assets/app-icon/badge-96.png',
];

// Firebase compat SDK (백그라운드 푸시 처리용)
try {
  importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
  importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');
} catch (e) {
  // 오프라인 설치 시 무시
}

let fcmInitialized = false;

/** 메인 스레드에서 전달받은 Firebase 공개 설정으로 백그라운드 메시징 초기화 */
function initFcmIfNeeded(fbConfig) {
  if (fcmInitialized || !fbConfig || !fbConfig.apiKey || typeof firebase === 'undefined') return;
  try {
    if (!firebase.apps.length) {
      firebase.initializeApp(fbConfig);
    }
    const messaging = firebase.messaging();
    messaging.onBackgroundMessage((payload) => {
      const data = payload.data || {};
      const notif = payload.notification || {};
      const title = data.title || notif.title || 'Echo';
      const body = data.body || notif.body || '새 메시지가 도착했습니다';
      const roomId = data.roomId || '';
      const tag = data.tag || roomId || 'echo';

      self.registration.showNotification(title, {
        body,
        icon: './assets/app-icon/icon-192.png',
        badge: './assets/app-icon/badge-96.png',
        tag,
        renotify: true,
        requireInteraction: true,
        silent: false,
        vibrate: [200, 100, 200],
        data: { roomId },
      });
    });
    fcmInitialized = true;
  } catch (e) {
    // 초기화 실패 무시
  }
}

self.addEventListener('message', (event) => {
  if (event.data?.type === 'INIT_FCM') {
    initFcmIfNeeded(event.data.firebaseConfig);
  } else if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

/** 알림 클릭 시 열린 Echo 창으로 포커스 + 해당 방 이동, 없으면 새 창 열기 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const roomId = event.notification.data?.roomId || '';
  const targetUrl = roomId ? `./#room/${encodeURIComponent(roomId)}` : './';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.focus();
          if (roomId) client.postMessage({ type: 'OPEN_ROOM', roomId });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // GAS API 및 Google Drive 업/다운로드는 캐시하지 않음
  if (
    url.hostname.includes('script.google.com') ||
    url.hostname.includes('googleusercontent.com') ||
    url.hostname.includes('googleapis.com')
  ) {
    return;
  }
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.ok && url.origin === self.location.origin) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
