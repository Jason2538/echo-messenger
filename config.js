/**
 * Echo 공개 설정 파일
 * - GitHub Pages 공개 저장소에 포함되므로 비밀값(서비스 계정 키, 초대 코드 등)은 절대 넣지 않습니다.
 * - 2단계(GAS 배포)와 5단계(Firebase 설정)에서 실제 값으로 채워집니다.
 */
export const CONFIG = {
  APP_NAME: 'Echo',
  APP_VERSION: '0.1.0-ui',
  // true이면 백엔드 연결 전 가짜 데이터(Mock)로 전체 UI를 체험할 수 있습니다.
  MOCK_MODE: true,
  // Google Apps Script 웹앱 배포 URL (2단계 배포 완료 — 업데이트 시 -i 로 동일 배포 유지)
  GAS_URL: 'https://script.google.com/macros/s/AKfycbwONzBdTxG16gpVxlE4hONdeZME6vfhpBhx7p75jj2qUspTwd-wOC4HvuSXzr1ByZ-zqg/exec',
  // Firebase 웹 앱 공개 설정 (5단계에서 설정)
  FIREBASE: {
    apiKey: '',
    authDomain: '',
    projectId: '',
    storageBucket: '',
    messagingSenderId: '',
    appId: '',
  },
  // Web Push VAPID 공개키 (5단계에서 설정)
  VAPID_PUBLIC_KEY: '',
  // 기본 폴링 간격 (ms)
  POLL_INTERVALS: {
    ACTIVE_ROOM: 1500,
    ROOM_LIST: 4000,
    IDLE_MAX: 10000,
    IDLE_THRESHOLD: 120000,
  },
  // 파일 업로드 설정
  UPLOAD: {
    CHUNK_SIZE: 8 * 1024 * 1024, // 8MB (256KB 배수)
    RELAY_CHUNK_SIZE: 15 * 1024 * 1024, // base64 변환 시 20MB 이내
    HIGH_QUALITY_MAX_DIM: 2048,
    AVATAR_MAX_DIM: 512,
  },
};
