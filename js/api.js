/**
 * Google Apps Script 웹앱 API 클라이언트
 * - CORS 프리플라이트를 피하기 위해 항상 POST + text/plain;charset=utf-8 + JSON 문자열을 사용합니다.
 * - 실패 또는 할당량 초과 시 지수 백오프로 재시도합니다.
 */
import { CONFIG } from '../config.js';
import { kvGet, kvSet, kvDel } from './store.js';

let cachedToken = null;
let connectionListeners = new Set();

export function onConnectionChange(fn) {
  connectionListeners.add(fn);
  return () => connectionListeners.delete(fn);
}

function notifyConnection(status) {
  for (const fn of connectionListeners) fn(status);
}

export async function getToken() {
  if (cachedToken) return cachedToken;
  cachedToken = await kvGet('session_token', null);
  return cachedToken;
}

export async function setToken(token) {
  cachedToken = token;
  if (token) await kvSet('session_token', token);
  else await kvDel('session_token');
}

/**
 * Apps Script 단일 엔드포인트(doPost) 호출
 * @param {string} action - API 액션명
 * @param {object} params - 요청 파라미터
 * @param {object} opts - { retries, silent }
 */
export async function callApi(action, params = {}, opts = {}) {
  if (CONFIG.MOCK_MODE || !CONFIG.GAS_URL) {
    return { ok: true, data: { mock: true, action } };
  }

  const token = await getToken();
  const payload = JSON.stringify({ action, token, ...params });
  const maxRetries = opts.retries ?? 2;

  let attempt = 0;
  let delay = 600;

  while (true) {
    try {
      const res = await fetch(CONFIG.GAS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: payload,
        redirect: 'follow',
      });

      if (res.status === 429 || res.status >= 500) {
        throw new Error(`HTTP_${res.status}`);
      }

      const json = await res.json();
      if (!json.ok && json.error?.message?.includes('Service invoked too many times')) {
        throw new Error('QUOTA_EXCEEDED');
      }

      notifyConnection('online');
      return json;
    } catch (err) {
      attempt += 1;
      notifyConnection('reconnecting');
      if (attempt > maxRetries) {
        return {
          ok: false,
          error: {
            code: 'NETWORK_ERROR',
            message: err?.message || '서버에 연결할 수 없습니다.',
          },
        };
      }
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 8000);
    }
  }
}
