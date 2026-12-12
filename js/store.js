/**
 * IndexedDB + localStorage 백업 저장소
 * - 세션 토큰, 최근 대화, 오프라인 전송 대기열, 이어 올리기 상태, 사용자 설정을 저장합니다.
 */

const DB_NAME = 'echo_messenger_db';
const DB_VERSION = 1;
const STORES = ['kv', 'messages', 'outbox', 'uploads'];

let dbPromise = null;

/** IndexedDB 열기 */
function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name);
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

/** 키-값 저장 */
export async function kvSet(key, value) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // IndexedDB 불가 환경 fallback
  }
  try {
    localStorage.setItem(`echo_${key}`, JSON.stringify(value));
  } catch {
    // 용량 초과 무시
  }
}

/** 키-값 조회 */
export async function kvGet(key, fallback = null) {
  try {
    const db = await openDb();
    const val = await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readonly');
      const req = tx.objectStore('kv').get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (val !== undefined) return val;
  } catch {
    // fallback
  }
  try {
    const raw = localStorage.getItem(`echo_${key}`);
    return raw !== null ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

/** 키-값 삭제 */
export async function kvDel(key) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').delete(key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
  try {
    localStorage.removeItem(`echo_${key}`);
  } catch {}
}

/** 기본 앱 설정 로드 (디스코드 다크 기본, 애플 iOS 디자인 전환 지원) */
export async function loadPrefs() {
  const saved = await kvGet('prefs', null);
  return {
    uiStyle: 'discord', // discord | apple
    theme: 'dark', // dark | light
    fontScale: 'medium', // small | medium | large
    notifications: true,
    hidePreview: false,
    sound: true,
    autoDeleteDays: 0,
    onboardingDone: true,
    ...(saved || {}),
  };
}

/** 앱 설정 저장 및 DOM 적용 */
export async function savePrefs(partial) {
  const next = { ...(await loadPrefs()), ...partial };
  await kvSet('prefs', next);
  applyPrefsToDom(next);
  return next;
}

/** 테마·글자 크기·디자인 스타일을 루트 요소에 반영 */
export function applyPrefsToDom(prefs) {
  document.documentElement.setAttribute('data-style', prefs.uiStyle || 'discord');
  document.documentElement.setAttribute('data-theme', prefs.theme || 'dark');
  document.documentElement.setAttribute('data-font-scale', prefs.fontScale || 'medium');
}
