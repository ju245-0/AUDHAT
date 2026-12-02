// Minimal management screens. Admin: create designers / counselors, list accounts, reset code, disable / enable. Designer: own subjects only.
// A one-time code is shown ONCE (with a copy button and a warning) and is never kept.
import { h } from '../ui/dom.js';
import { messageOf } from '../storage/index.js';

const ROLE_LABEL = { subject: '참가자', designer: '설계자', counselor: '상담가', admin: '관리자' };
const STATUS_LABEL = { active: '사용 중', invited: '활성화 전', disabled: '비활성' };
const roleText = (roles) => roles.map((r) => ROLE_LABEL[r] ?? r).join(', ');

export function createAccountScreens({ frame, api, copyText, back, now = () => new Date() }) {
  const notice = h('p', { class: 'notice', role: 'status' }, '');
  const errorLine = h('p', { class: 'error', role: 'alert' }, '');
  const say = (t, bad = false) => { (bad ? errorLine : notice).textContent = t; (bad ? notice : errorLine).textContent = ''; };
  const run = async (promise, okText, after) => {
    const r = await promise;
    if (!r.ok) { say(messageOf(r), true); return null; }
    if (okText) say(okText);
    if (after) await after(r);
    return r;
  };

  /** The code box. `code` exists only in this node; leaving the screen drops it. */
  function codeBox(title, code, expiresAt) {
    const copied = h('span', { class: 'copied', role: 'status' }, '');
    return h('div', { class: 'once-code card', role: 'group', 'aria-label': title },
      h('h3', {}, title),
      h('p', { class: 'code-value' }, code),
      h('p', { class: 'warn' }, '이 코드는 지금 한 번만 보여요. 화면을 벗어나면 다시 볼 수 없어요. 지금 복사해서 본인에게 전해 주세요.'),
      expiresAt ? h('p', { class: 'hint' }, `사용 기한: ${new Date(expiresAt).toLocaleString('ko-KR')}`) : null,
      h('button', { type: 'button', class: 'copy-code', onclick: async () => { try { await copyText(code); copied.textContent = '복사했어요.'; } catch { copied.textContent = '복사하지 못했어요. 코드를 직접 선택해 복사해 주세요.'; } } }, '복사'), copied);
  }
  const codeFrom = (r) => r.body.activationCode ?? r.body.resetCode;

  // ------------------------------------------------------------ admin
  async function showAdmin() {
    const onceSlot = h('div', {});
    const list = h('div', { class: 'user-list' });
    const create = (role) => h('button', { type: 'button', class: `create-${role}`, onclick: () => run(api.post('/users', { roles: [role] }), `${ROLE_LABEL[role]} 계정을 만들었어요.`, (r) => { onceSlot.replaceChildren(codeBox(`${r.body.code} 활성화 코드`, codeFrom(r), r.body.expiresAt)); return refresh(); }) }, `${ROLE_LABEL[role]} 계정 만들기`);
    async function refresh() {
      const r = await api.get('/users');
      if (!r.ok) { say(messageOf(r, '목록을 불러오지 못했어요'), true); return; }
      list.replaceChildren(h('table', { class: 'users' },
        h('caption', {}, '계정 목록 (아이디는 관리자에게만 보여요)'),
        h('thead', {}, h('tr', {}, ['코드', '역할', '상태', '아이디', ''].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, r.body.users.map((u) => h('tr', { 'data-code': u.code },
          h('th', { scope: 'row' }, u.code), h('td', {}, roleText(u.roles)), h('td', {}, STATUS_LABEL[u.status] ?? u.status), h('td', {}, u.loginId ?? '-'),
          h('td', {}, u.roles.includes('admin') ? '' : [
            u.status !== 'disabled' ? h('button', { type: 'button', class: 'reset-code', onclick: () => run(api.post(`/users/${u.code}/reset-code`), '새 코드를 만들었어요.', (x) => { onceSlot.replaceChildren(codeBox(`${u.code} ${x.body.purpose === 'activation' ? '활성화' : '재설정'} 코드`, codeFrom(x), x.body.expiresAt)); }) }, '코드 재발급') : null,
            u.status === 'disabled'
              ? h('button', { type: 'button', class: 'enable', onclick: () => run(api.post(`/users/${u.code}/enable`), `${u.code} 계정을 다시 사용해요.`, refresh) }, '다시 사용')
              : h('button', { type: 'button', class: 'disable', onclick: () => run(api.post(`/users/${u.code}/disable`), `${u.code} 계정을 비활성화했어요.`, refresh) }, '비활성화')]))))));
    }
    frame(h('h2', {}, '계정 관리'), h('div', { class: 'row' }, create('designer'), create('counselor')), notice, errorLine, onceSlot, list,
      h('button', { type: 'button', class: 'back link', onclick: back }, '← 돌아가기'));
    await refresh();
  }

  // ------------------------------------------------------------ designer: own subjects
  async function showSubjects() {
    const onceSlot = h('div', {});
    const list = h('div', { class: 'subject-list' });
    const counselorInput = h('input', { type: 'text', id: 'counselor-code-input', autocomplete: 'off', placeholder: 'C-0001' });
    async function refresh() {
      const r = await api.get('/subjects');
      if (!r.ok) { say(messageOf(r, '목록을 불러오지 못했어요'), true); return; }
      list.replaceChildren(r.body.subjects.length === 0 ? h('p', {}, '아직 참가자가 없어요.') : h('table', { class: 'subjects' },
        h('caption', {}, '내 참가자'),
        h('thead', {}, h('tr', {}, ['코드', '상태', '결과 공개', '적용 설정', ''].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, r.body.subjects.map((s) => h('tr', { 'data-code': s.code },
          h('th', { scope: 'row' }, s.code), h('td', {}, STATUS_LABEL[s.status] ?? s.status),
          h('td', {}, h('label', {}, h('input', { type: 'checkbox', class: 'disclosure', checked: s.resultDisclosure, onchange: (e) => run(api.put(`/subjects/${s.code}/disclosure`, { resultDisclosure: e.target.checked }), '결과 공개 설정을 바꿨어요.', refresh) }), ' 서버의 /my/results 공개(참가자 결과 탭과는 상관없어요)')),
          h('td', {}, s.settingsSource?.ownerType === 'DESIGNER' ? `내 설정 버전 ${s.settingsSource.version}` : (s.settingsSource?.ownerType === 'SYSTEM' ? `전체 기본 설정 버전 ${s.settingsSource.version}` : '내장 기본값')),
          h('td', {}, h('button', { type: 'button', class: 'reset-code', onclick: () => run(api.post(`/subjects/${s.code}/reset-code`), '새 코드를 만들었어요.', (x) => { onceSlot.replaceChildren(codeBox(`${s.code} ${x.body.purpose === 'activation' ? '활성화' : '재설정'} 코드`, codeFrom(x), x.body.expiresAt)); }) }, '코드 재발급'),
            h('button', { type: 'button', class: 'link-counselor', onclick: () => (counselorInput.value.trim() ? run(api.post(`/subjects/${s.code}/counselors`, { counselorCode: counselorInput.value.trim() }), `${s.code}에 상담가 ${counselorInput.value.trim()}를 연결했어요.`) : say('아래 칸에 상담가 코드를 먼저 적어 주세요.', true)) }, '상담가 연결'),
            h('button', { type: 'button', class: 'unlink-counselor', onclick: () => (counselorInput.value.trim() ? run(api.del(`/subjects/${s.code}/counselors`, { counselorCode: counselorInput.value.trim() }), `${s.code}에서 상담가 ${counselorInput.value.trim()} 연결을 풀었어요.`) : say('아래 칸에 상담가 코드를 먼저 적어 주세요.', true)) }, '연결 해제')))))));
    }
    frame(h('h2', {}, '내 참가자'),
      h('button', { type: 'button', class: 'create-subject', onclick: () => run(api.post('/subjects', {}), '참가자 계정을 만들었어요.', (r) => { onceSlot.replaceChildren(codeBox(`${r.body.code} 활성화 코드`, codeFrom(r), r.body.expiresAt)); return refresh(); }) }, '참가자 만들기'),
      notice, errorLine, onceSlot, list,
      h('div', { class: 'field' }, h('label', { for: 'counselor-code-input' }, '연결·해제할 상담가 코드'), counselorInput),
      h('button', { type: 'button', class: 'back link', onclick: back }, '← 돌아가기'));
    await refresh();
  }
  return { showAdmin, showSubjects };
}
