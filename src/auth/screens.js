// Login, activation, password reset, role chooser and the small sync line. Korean, plain, keyboard friendly (real <form>, labels, role="alert" errors, no emoji).
import { h } from '../ui/dom.js';
import { AREAS } from './roles.js';

const PASSWORD_MIN = 8;

export function createAuthScreens({ frame, session, onLoggedIn, download, interceptId = null }) {
  const field = (id, label, attrs = {}) => { const input = h('input', { id, ...attrs }); return { input, row: h('div', { class: 'field' }, h('label', { for: id }, label), input) }; };
  /** A password field with a show / hide button (the button never submits the form; the field starts hidden and is hidden again by the browser when the screen is replaced). */
  const passwordField = (id, label, attrs = {}) => {
    const input = h('input', { id, type: 'password', ...attrs });
    const toggle = h('button', { type: 'button', class: 'pw-toggle link', 'aria-controls': id, 'aria-pressed': 'false', onclick: () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      toggle.textContent = show ? '숨기기' : '보기';
      toggle.setAttribute('aria-pressed', String(show));
      toggle.setAttribute('aria-label', show ? '비밀번호 숨기기' : '비밀번호 보기');
    } }, '보기');
    toggle.setAttribute('aria-label', '비밀번호 보기');
    return { input, row: h('div', { class: 'field' }, h('label', { for: id }, label), h('div', { class: 'pw-wrap' }, input, toggle)) };
  };

  function showLogin(message = '') {
    const error = h('p', { class: 'error', role: 'alert' }, message);
    const id = field('login-id', '아이디', { type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false' });
    const pw = passwordField('login-password', '비밀번호', { autocomplete: 'current-password' });
    const submit = h('button', { type: 'submit', class: 'login-submit' }, '로그인');
    const form = h('form', { class: 'login-form', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      if (interceptId?.(id.input.value)) { id.input.value = ''; return; }
      if (!id.input.value.trim() || !pw.input.value) { error.textContent = '아이디와 비밀번호를 입력해 주세요.'; return; }
      submit.disabled = true; error.textContent = '';
      const r = await session.login(id.input.value, pw.input.value);
      submit.disabled = false;
      if (r.ok) { pw.input.value = ''; onLoggedIn(r.user); } else { error.textContent = r.message; pw.input.value = ''; }
    } }, id.row, pw.row, submit, error);
    frame(
      h('h1', {}, 'AUDHAT 웹'),
      h('p', { class: 'note' }, '아이디는 대문자와 소문자를 구분하지 않아요. 화면에는 소문자로 보여요.'),
      form,
      h('div', { class: 'small-row' },
        h('button', { type: 'button', class: 'to-activate link', onclick: () => showActivate() }, '활성화 코드로 계정 만들기'),
        h('button', { type: 'button', class: 'to-reset link', onclick: () => showReset() }, '재설정 코드로 비밀번호 바꾸기'),
        h('button', { type: 'button', class: 'backup link', onclick: () => backup() }, '이 기기의 기록 백업 받기')),
      h('p', { class: 'note' }, '백업은 이 기기에 저장된 기록을 파일로 내려받아요. 서버와 통신하지 않아요.'));
  }

  async function backup() { download(await session.backupJson()); }

  function showActivate() {
    const error = h('p', { class: 'error', role: 'alert' }, '');
    const code = field('act-code', '활성화 코드', { type: 'text', autocomplete: 'off', spellcheck: 'false' });
    const id = field('act-login-id', '아이디', { type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', 'aria-describedby': 'act-id-hint' });
    const pw = passwordField('act-password', '비밀번호', { autocomplete: 'new-password', 'aria-describedby': 'act-pw-hint' });
    const pw2 = passwordField('act-password2', '비밀번호 한 번 더', { autocomplete: 'new-password' });
    const submit = h('button', { type: 'submit', class: 'activate-submit' }, '계정 만들기');
    const form = h('form', { class: 'activate-form', novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); error.textContent = '';
      if (!code.input.value.trim() || !id.input.value.trim() || !pw.input.value) { error.textContent = '빈 칸을 모두 채워 주세요.'; return; }
      if (pw.input.value.length < PASSWORD_MIN) { error.textContent = `비밀번호는 ${PASSWORD_MIN}자 이상이어야 해요.`; return; }
      if (pw.input.value !== pw2.input.value) { error.textContent = '비밀번호가 서로 달라요.'; return; }
      submit.disabled = true;
      const r = await session.activate(code.input.value, id.input.value, pw.input.value);
      submit.disabled = false;
      if (r.ok) showLogin('계정이 만들어졌어요. 방금 정한 아이디와 비밀번호로 로그인해 주세요.'); else error.textContent = r.message;
    } }, code.row, id.row, h('p', { class: 'hint', id: 'act-id-hint' }, '아이디는 4~32자, 영문 소문자·숫자와 . _ - 만 써요. 대문자로 쓰면 소문자로 바뀌어요.'),
    pw.row, h('p', { class: 'hint', id: 'act-pw-hint' }, `비밀번호는 ${PASSWORD_MIN}자 이상이에요.`), pw2.row, submit, error);
    frame(h('h2', {}, '계정 만들기'), form, h('button', { type: 'button', class: 'back link', onclick: () => showLogin() }, '로그인으로 돌아가기'));
  }

  /** The code from the admin (비밀번호 재설정 코드) + a new password. The login id is not asked: the code belongs to one account. */
  function showReset() {
    const error = h('p', { class: 'error', role: 'alert' }, '');
    const code = field('reset-code', '재설정 코드', { type: 'text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
    const pw = passwordField('reset-password', '새 비밀번호', { autocomplete: 'new-password', 'aria-describedby': 'reset-pw-hint' });
    const pw2 = passwordField('reset-password2', '새 비밀번호 한 번 더', { autocomplete: 'new-password' });
    const submit = h('button', { type: 'submit', class: 'reset-submit' }, '비밀번호 바꾸기');
    const form = h('form', { class: 'activate-form reset-form', novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); error.textContent = '';
      if (!code.input.value.trim() || !pw.input.value) { error.textContent = '빈 칸을 모두 채워 주세요.'; return; }
      if (pw.input.value.length < PASSWORD_MIN) { error.textContent = `비밀번호는 ${PASSWORD_MIN}자 이상이어야 해요.`; return; }
      if (pw.input.value !== pw2.input.value) { error.textContent = '비밀번호가 서로 달라요.'; return; }
      submit.disabled = true;
      const r = await session.reset(code.input.value, pw.input.value);
      submit.disabled = false;
      if (r.ok) showLogin('비밀번호를 바꿨어요. 다른 기기의 로그인은 모두 풀렸어요. 새 비밀번호로 로그인해 주세요.'); else error.textContent = r.message;
    } }, code.row, pw.row, h('p', { class: 'hint', id: 'reset-pw-hint' }, `비밀번호는 ${PASSWORD_MIN}자 이상이에요. 재설정 코드는 관리자에게 받고, 만든 지 24시간 안에 한 번만 쓸 수 있어요.`), pw2.row, submit, error);
    frame(h('h2', {}, '비밀번호 바꾸기'), form, h('button', { type: 'button', class: 'back link', onclick: () => showLogin() }, '로그인으로 돌아가기'));
  }

  /** More than one role: pick where to go. */
  function showChooser(user, areas, go) {
    frame(h('h2', {}, '어디로 갈까요?'),
      h('ul', { class: 'list' }, areas.map((a) => h('li', { class: 'card' }, h('button', { type: 'button', class: `area area-${a}`, onclick: () => go(a) }, AREAS[a])))));
  }

  /** A small status line for the corner of the screen (subject). null when nothing to say. */
  function syncLine(status) {
    if (!status) return null;
    const bits = [];
    if (status.paused) bits.push('로그인이 필요해요. 기록 전송이 멈춰 있어요.');
    else if (status.offline) bits.push('서버에 연결되지 않아 기록을 이 기기에 보관 중이에요.');
    if (status.pending > 0 && !status.paused) bits.push(`보낼 기록 ${status.pending}개`);
    if (status.conflict > 0) bits.push(`서버에 같은 번호의 다른 기록이 있어 보내지 못한 기록 ${status.conflict}개(이 기기에는 그대로 있어요)`);
    if (status.invalid > 0) bits.push(`서버가 받지 않은 기록 ${status.invalid}개(이 기기에는 그대로 있어요)`);
    if (status.settings === 'cache') bits.push('설정을 서버에서 받지 못해 이 기기에 저장된 설정을 쓰고 있어요.');
    if (status.settings === 'builtin') bits.push('설정을 서버에서 받지 못해 기본 설정을 쓰고 있어요.');
    return h('p', { class: `sync-line${status.conflict || status.invalid ? ' sync-warn' : ''}`, role: 'status' }, bits.length ? bits.join(' · ') : '모든 기록이 서버에 보내졌어요.');
  }
  return { showLogin, showActivate, showReset, showChooser, syncLine, backup };
}
