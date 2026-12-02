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

  // ------------------------------------------------------------ designer: own subjects (admin: every subject, no creating)
  async function showSubjects({ admin = false } = {}) {
    const onceSlot = h('div', {});
    const list = h('div', { class: 'subject-list' });
    const settingsText = (s) => (s.settingsSource?.ownerType === 'DESIGNER' ? `내 설정 버전 ${s.settingsSource.version}` : (s.settingsSource?.ownerType === 'SYSTEM' ? `전체 기본 설정 버전 ${s.settingsSource.version}` : '내장 기본값'));
    async function refresh() {
      const r = await api.get('/subjects');
      if (!r.ok) { say(messageOf(r, '목록을 불러오지 못했어요'), true); return; }
      list.replaceChildren(r.body.subjects.length === 0 ? h('p', {}, '아직 참가자가 없어요.') : h('div', { class: 'table-wrap' }, h('table', { class: 'subjects' },
        h('caption', {}, admin ? '전체 참가자' : '내 참가자'),
        h('thead', {}, h('tr', {}, ['코드', admin ? '담당 설계자' : null, '상태', '결과 공개', '적용 설정', ''].filter((t) => t !== null).map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, r.body.subjects.map((s) => h('tr', { 'data-code': s.code },
          h('th', { scope: 'row' }, s.code), admin ? h('td', {}, s.ownerDesignerCode ?? '-') : null, h('td', {}, STATUS_LABEL[s.status] ?? s.status),
          h('td', {}, h('label', {}, h('input', { type: 'checkbox', class: 'disclosure', checked: s.resultDisclosure, onchange: (e) => run(api.put(`/subjects/${s.code}/disclosure`, { resultDisclosure: e.target.checked }), '결과 공개 설정을 바꿨어요.', refresh) }), ' 결과 공개 표시(기록용)')),
          h('td', {}, settingsText(s)),
          h('td', { class: 'row-actions' }, h('button', { type: 'button', class: 'reset-code', onclick: () => run(api.post(`/subjects/${s.code}/reset-code`), '새 코드를 만들었어요.', (x) => { onceSlot.replaceChildren(codeBox(`${s.code} ${x.body.purpose === 'activation' ? '활성화' : '재설정'} 코드`, codeFrom(x), x.body.expiresAt)); }) }, '코드 다시 만들기'),
            h('button', { type: 'button', class: 'manage-links', 'data-code': s.code, onclick: () => showLinks(s.code, { admin }) }, '상담가 연결'))))))));
    }
    frame(h('h2', {}, admin ? '전체 참가자' : '내 참가자'),
      admin ? null : h('button', { type: 'button', class: 'create-subject', onclick: () => run(api.post('/subjects', {}), '참가자 계정을 만들었어요.', (r) => { onceSlot.replaceChildren(codeBox(`${r.body.code} 활성화 코드`, codeFrom(r), r.body.expiresAt)); return refresh(); }) }, '참가자 만들기'),
      notice, errorLine, onceSlot, list,
      h('button', { type: 'button', class: 'back link', onclick: back }, '← 돌아가기'));
    await refresh();
  }

  // ------------------------------------------------------------ B2b: who is linked to one subject (admin / owning designer). Unlinking deletes nothing.
  const timeOf = (iso) => (iso ?? '').replace('T', ' ').slice(0, 16);
  async function showLinks(code, { admin = false } = {}) {
    const [links, log] = await Promise.all([api.get(`/subjects/${code}/counselors`), api.get(`/subjects/${code}/notes`)]);
    const input = h('input', { type: 'text', id: 'link-code-input', autocomplete: 'off', placeholder: 'C-0001', 'aria-label': '연결할 상담가 코드' });
    const confirmSlot = h('div', { class: 'confirm-slot', role: 'group' });
    const askConfirm = (text, label, action) => {
      confirmSlot.replaceChildren(h('div', { class: 'confirm-box card' }, h('p', { class: 'confirm-text' }, text),
        h('button', { type: 'button', class: 'confirm-yes', onclick: async () => { confirmSlot.replaceChildren(); const r = await action(); if (r) await showLinks(code, { admin }); } }, label),
        h('button', { type: 'button', class: 'confirm-no link', onclick: () => confirmSlot.replaceChildren() }, '취소')));
    };
    const doLink = (c) => run(api.post(`/subjects/${code}/counselors`, { counselorCode: c }), `${code}에 상담가 ${c}를 연결했어요.`);
    const doUnlink = (c) => run(api.del(`/subjects/${code}/counselors`, { counselorCode: c }), `${code}에서 상담가 ${c}의 연결을 풀었어요.`);
    const exclusions = log.ok ? log.body.notes.filter((n) => n.entryType !== 'note') : [];
    frame(
      h('button', { type: 'button', class: 'back link', onclick: () => showSubjects({ admin }) }, '← 참가자 목록'),
      h('h2', {}, `${code} 상담가 연결`), notice, errorLine,
      !links.ok ? h('p', { class: 'error', role: 'alert' }, messageOf(links, '연결 목록을 불러오지 못했어요')) : h('div', {},
        h('h3', {}, '지금 연결된 상담가'),
        links.body.linked.length === 0 ? h('p', { class: 'empty linked-empty' }, '연결된 상담가가 없어요.') : h('ul', { class: 'list linked' }, links.body.linked.map((l) => h('li', { class: 'card linked-row', 'data-counselor': l.counselorCode },
          h('span', {}, h('strong', {}, l.counselorCode), ` · ${timeOf(l.linkedAt)}부터`),
          h('button', { type: 'button', class: 'unlink', onclick: () => askConfirm(`${l.counselorCode}의 연결을 풀까요? 이 상담가는 ${code}의 기록을 바로 볼 수 없게 돼요. 이미 남긴 메모와 제외 표시는 지워지지 않아요.`, '연결 풀기', () => doUnlink(l.counselorCode)) }, '연결 풀기')))),
        links.body.former.length ? h('details', { class: 'former' }, h('summary', {}, `이전에 연결했던 상담가 ${links.body.former.length}건`), h('ul', { class: 'list' }, links.body.former.map((l) => h('li', { class: 'card' }, `${l.counselorCode} · ${timeOf(l.linkedAt)} ~ ${timeOf(l.unlinkedAt)}`)))) : null),
      h('div', { class: 'field link-add' }, h('label', { for: 'link-code-input' }, '연결할 상담가 코드'), input,
        h('button', { type: 'button', class: 'link-counselor', onclick: () => { const c = input.value.trim(); if (!c) { say('연결할 상담가 코드를 먼저 적어 주세요.', true); return; } askConfirm(`상담가 ${c}를 ${code}에 연결할까요? 연결하면 이 상담가가 ${code}의 모든 기록을 볼 수 있어요.`, '연결하기', () => doLink(c)); } }, '연결')),
      confirmSlot,
      h('h3', {}, '제외 표시 (보기만 가능)'),
      h('p', { class: 'note' }, '연결된 상담가 누구나 세션 기록을 리포트에서 제외하거나 되돌릴 수 있어요. 기록 자체는 바뀌지 않아요.'),
      exclusions.length === 0 ? h('p', { class: 'empty exclusions-empty' }, '제외 표시가 없어요.') : h('div', { class: 'table-wrap' }, h('table', { class: 'exclusion-table' },
        h('thead', {}, h('tr', {}, ['시각', '작성자', '구분', '기록', '사유'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, exclusions.slice().reverse().map((n) => h('tr', {}, h('td', {}, timeOf(n.createdAt)), h('td', {}, n.counselorCode), h('td', {}, n.entryType === 'exclusion' ? '제외' : '제외 취소'), h('td', { class: 'wrap' }, n.recordId), h('td', { class: 'wrap' }, n.reason ?? '')))))));
  }
  return { showAdmin, showSubjects, showLinks };
}
