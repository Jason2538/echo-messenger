/**
 * 온보딩 및 로그인·회원가입 화면
 */
import { CONFIG } from '../config.js';
import { el, showToast } from './ui/dom.js';
import { isIosSafariNotInstalled, requestNotificationPermission } from './push.js';
import { savePrefs } from './store.js';

const SLIDES = [
  {
    img: 'assets/illustrations/onboarding-chat.svg',
    title: '가볍고 선명한 대화',
    desc: '아이폰과 갤럭시 어디서나 앱처럼 설치해 바로 열리는 나만의 메신저 Echo.',
  },
  {
    img: 'assets/illustrations/onboarding-read.svg',
    title: '실시간 읽음과 입력 중',
    desc: '상대가 읽으면 사라지는 숫자 1과 자연스러운 입력 중 표시로 대화가 생생해요.',
  },
  {
    img: 'assets/illustrations/onboarding-files.svg',
    title: '크기 제한 없는 파일 공유',
    desc: '원본 사진부터 대용량 동영상까지 내 구글 드라이브로 안전하게 주고받아요.',
  },
];

/** 온보딩 화면 렌더링 */
export function renderOnboarding({ onComplete, deferredInstallPrompt }) {
  let step = 0;
  const showIosGuide = isIosSafariNotInstalled();
  const root = el('div', { className: 'screen onboarding-screen' });

  const renderStep = () => {
    root.innerHTML = '';

    // 상단 건너뛰기
    root.appendChild(
      el(
        'div',
        { style: { display: 'flex', justifyContent: 'flex-end' } },
        el('button', {
          type: 'button',
          style: { color: 'var(--text-secondary)', fontSize: '15px', padding: '6px 4px', minHeight: '44px' },
          text: '건너뛰기',
          onClick: async () => {
            await savePrefs({ onboardingDone: true });
            onComplete();
          },
        })
      )
    );

    if (showIosGuide && step === 0) {
      root.appendChild(
        el(
          'div',
          { className: 'onboarding-slides' },
          el('img', { className: 'onboarding-illust', src: 'assets/illustrations/ios-install.svg', alt: '홈 화면에 추가 안내' }),
          el('h1', { className: 'onboarding-title', text: '홈 화면에 추가해 보세요' }),
          el('p', {
            className: 'onboarding-desc',
            text: '아이폰에서 푸시 알림을 받으려면 사파리 하단 공유 버튼을 눌러 "홈 화면에 추가"로 설치해야 해요.',
          })
        )
      );
    } else {
      const idx = showIosGuide ? step - 1 : step;
      const slide = SLIDES[Math.min(idx, SLIDES.length - 1)];
      root.appendChild(
        el(
          'div',
          { className: 'onboarding-slides' },
          el('img', { className: 'onboarding-illust', src: slide.img, alt: slide.title }),
          el('h1', { className: 'onboarding-title', text: slide.title }),
          el('p', { className: 'onboarding-desc', text: slide.desc })
        )
      );
    }

    const total = SLIDES.length + (showIosGuide ? 1 : 0);
    const isLast = step >= total - 1;

    const dots = el(
      'div',
      { className: 'dots' },
      Array.from({ length: total }, (_, i) =>
        el('span', { className: `dot ${i === step ? 'active' : ''}` })
      )
    );

    const actions = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });

    if (deferredInstallPrompt) {
      actions.appendChild(
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-block',
          text: '홈 화면에 앱 설치',
          onClick: async () => {
            deferredInstallPrompt.prompt();
            await deferredInstallPrompt.userChoice;
          },
        })
      );
    }

    if (isLast) {
      actions.appendChild(
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-block',
          text: '알림 켜기',
          onClick: () => requestNotificationPermission(),
        })
      );
    }

    actions.appendChild(
      el('button', {
        type: 'button',
        className: 'btn btn-primary btn-block',
        text: isLast ? 'Echo 시작하기' : '다음',
        onClick: async () => {
          if (isLast) {
            await savePrefs({ onboardingDone: true });
            onComplete();
          } else {
            step += 1;
            renderStep();
          }
        },
      })
    );

    root.appendChild(el('div', {}, dots, actions));
  };

  renderStep();
  return root;
}

/** 로그인 / 회원가입 화면 렌더링 */
export function renderAuthScreen({ onLoginSuccess, onOpenOnboarding }) {
  let mode = 'login'; // login | signup
  const root = el('div', { className: 'screen auth-screen scroll-y' });

  const render = () => {
    root.innerHTML = '';
    const isSignup = mode === 'signup';

    const idInput = el('input', {
      className: 'input-pill',
      type: 'text',
      placeholder: '아이디 (영문 소문자·숫자·_ 4~20자)',
      autocomplete: 'username',
      value: CONFIG.MOCK_MODE && !isSignup ? 'jason' : '',
    });
    const pwInput = el('input', {
      className: 'input-pill',
      type: 'password',
      placeholder: '비밀번호 (8자 이상, 영문+숫자)',
      autocomplete: isSignup ? 'new-password' : 'current-password',
      value: CONFIG.MOCK_MODE && !isSignup ? 'echo1234' : '',
    });
    const nameInput = el('input', {
      className: 'input-pill',
      type: 'text',
      placeholder: '표시 이름 (예: 제이슨)',
    });
    const inviteInput = el('input', {
      className: 'input-pill',
      type: 'text',
      placeholder: '초대 코드 (설정된 경우 입력)',
    });
    const errorEl = el('div', { className: 'auth-error' });

    const submit = (e) => {
      e.preventDefault();
      const loginId = idInput.value.trim();
      const pw = pwInput.value;
      if (!/^[a-z0-9_]{4,20}$/.test(loginId)) {
        errorEl.textContent = '아이디는 영문 소문자·숫자·_ 4~20자로 입력해 주세요.';
        return;
      }
      if (pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) {
        errorEl.textContent = '비밀번호는 영문과 숫자를 포함해 8자 이상이어야 합니다.';
        return;
      }
      if (isSignup && !nameInput.value.trim()) {
        errorEl.textContent = '표시 이름을 입력해 주세요.';
        return;
      }
      errorEl.textContent = '';
      showToast(isSignup ? '가입 완료! 환영합니다.' : '로그인되었습니다.');
      onLoginSuccess({
        loginId,
        displayName: isSignup ? nameInput.value.trim() : '제이슨',
      });
    };

    const form = el(
      'form',
      { className: 'auth-card', onSubmit: submit },
      el('img', { className: 'auth-logo', src: 'assets/app-icon/icon-192.png', alt: 'Echo 로고' }),
      el(
        'div',
        { className: 'auth-heading' },
        el('h1', { text: isSignup ? 'Echo 계정 만들기' : 'Echo 로그인' }),
        el('p', {
          text: isSignup
            ? '아이디와 비밀번호만으로 간편하게 시작하세요.'
            : CONFIG.MOCK_MODE
            ? '미리보기 모드입니다. 바로 로그인 버튼을 눌러 체험하세요.'
            : '내 계정으로 대화를 이어가세요.',
        })
      ),
      el(
        'div',
        { className: 'field-group' },
        idInput,
        pwInput,
        isSignup ? nameInput : null,
        isSignup ? inviteInput : null
      ),
      errorEl,
      el('button', {
        type: 'submit',
        className: 'btn btn-primary btn-block',
        text: isSignup ? '가입하고 시작하기' : '로그인',
      }),
      el(
        'div',
        { style: { display: 'flex', justifyContent: 'center', gap: '16px', marginTop: '4px' } },
        el('button', {
          type: 'button',
          style: { color: 'var(--accent)', fontSize: '14px', fontWeight: '600', minHeight: '44px' },
          text: isSignup ? '이미 계정이 있나요? 로그인' : '새 계정 만들기',
          onClick: () => {
            mode = isSignup ? 'login' : 'signup';
            render();
          },
        }),
        onOpenOnboarding
          ? el('button', {
              type: 'button',
              style: { color: 'var(--text-secondary)', fontSize: '14px', minHeight: '44px' },
              text: '소개 다시 보기',
              onClick: onOpenOnboarding,
            })
          : null
      )
    );

    root.appendChild(form);
  };

  render();
  return root;
}
