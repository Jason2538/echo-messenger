/**
 * 실시간 동기화(적응형 폴링) 모듈
 * - 3단계에서 GAS Sync.gs(ver:user / ver:room 캐시 비교)와 연동됩니다.
 */
import { CONFIG } from '../config.js';
import { callApi } from './api.js';

export class SyncEngine {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.timer = null;
    this.running = false;
    this.openRoomId = null;
    this.knownUserVer = 0;
    this.knownRoomVer = 0;
    this.lastSeq = 0;
    this.lastActivity = Date.now();
  }

  touch() {
    this.lastActivity = Date.now();
  }

  setOpenRoom(roomId, lastSeq = 0) {
    this.openRoomId = roomId;
    this.knownRoomVer = 0;
    this.lastSeq = lastSeq;
    this.touch();
    if (this.running) this.schedule(50);
  }

  start() {
    if (this.running || CONFIG.MOCK_MODE) return;
    this.running = true;
    document.addEventListener('visibilitychange', this._onVis);
    this.schedule(100);
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    document.removeEventListener('visibilitychange', this._onVis);
  }

  _onVis = () => {
    if (document.visibilityState === 'visible') {
      this.touch();
      this.schedule(50);
    } else {
      clearTimeout(this.timer);
    }
  };

  _nextDelay() {
    if (document.visibilityState !== 'visible') return null;
    const idleMs = Date.now() - this.lastActivity;
    const base = this.openRoomId
      ? CONFIG.POLL_INTERVALS.ACTIVE_ROOM
      : CONFIG.POLL_INTERVALS.ROOM_LIST;
    if (idleMs > CONFIG.POLL_INTERVALS.IDLE_THRESHOLD) {
      return CONFIG.POLL_INTERVALS.IDLE_MAX;
    }
    return base;
  }

  schedule(ms) {
    clearTimeout(this.timer);
    if (!this.running) return;
    const wait = ms ?? this._nextDelay();
    if (wait === null) return;
    this.timer = setTimeout(() => this.tick(), wait);
  }

  async tick() {
    if (!this.running || document.visibilityState !== 'visible') return;
    const res = await callApi(
      'sync',
      {
        knownUserVer: this.knownUserVer,
        openRoomId: this.openRoomId,
        knownRoomVer: this.knownRoomVer,
        lastSeq: this.lastSeq,
      },
      { retries: 1 }
    );
    if (res.ok && res.data) {
      if (res.data.userVer) this.knownUserVer = res.data.userVer;
      if (res.data.roomVer) this.knownRoomVer = res.data.roomVer;
      if (this.onUpdate) this.onUpdate(res.data);
    }
    this.schedule();
  }
}
