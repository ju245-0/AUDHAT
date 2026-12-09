// @vitest-environment jsdom
// Phase B1 screens: login, activation, role routing, admin and designer management, one-time codes, dev launcher still works.
import { afterEach, describe, expect, it } from 'vitest';
import { ACTIVITIES } from '../../src/activities.js';
import { createApp } from '../../src/ui/app.js';
import { createSessionManager } from '../../src/auth/sessionManager.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryDesignerStore, createMemoryStorage } from '../../src/storage/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { fakeAudioContext } from '../activities/fakes.js';
import { setActiveDesigner } from '../../src/designer/active.js';
import { USERS, createFakeServer } from './fakeServer.js';

const until = async (fn, label) => { for (const end = Date.now() + 4000; Date.now() < end;) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 0)); } throw new Error(`timed out waiting for ${label}`); };
const q = (s) => document.querySelector(s);
const qa = (s) => [...document.querySelectorAll(s)];
const type = (sel, value) => { const el = q(sel); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); };
const submit = (sel) => q(sel).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
const text = () => document.body.textContent;

let app = null;
afterEach(() => { app?.dispose(); app = null; setActiveDesigner(null); });

function open({ devEntry = false, ...serverOpts } = {}) {
  const server = createFakeServer({ users: USERS, ...serverOpts });
  const local = createMemoryStorage();
  const copied = [];
  const session = createSessionManager({ fetchFn: server, local, localDesigner: createMemoryDesignerStore(), apply: () => {}, timers: { set: () => 0, clear: () => {} }, onSessionLost: (m) => app.sessionLost(m) });
  const root = document.createElement('div'); document.body.replaceChildren(root);
  app = createApp({ root, services: {
    session, storage: session.storage, personalization: createPersonalizationStub(), getAudioContext: () => fakeAudioContext({ state: 'suspended' }),
    createProvider: (m) => createStimulusProvider({ loader: { loadManifest: async () => { throw new Error('none'); }, loadClip: async () => ({}) }, mode: m }),
    clock: { now: () => 1e9 }, win: window, doc: document, activities: ACTIVITIES, download: () => {}, copyText: async (t) => { copied.push(t); }, devEntry, confirm: () => true,
  } });
  app.start();
  return { server, copied, local, session };
}
const login = async (id, pw = 'correct-horse-1') => { await until(() => q('#login-id'), 'login form'); type('#login-id', id); type('#login-password', pw); submit('.login-form'); };

describe('login screen', () => {
  it('shows the login first (not the old code start screen) with the id and password hints; no participant code field, no mode boxes', async () => {
    open();
    await until(() => q('.login-form'), 'login');
    expect(text()).not.toContain('대문자와 소문자를 구분하지 않아요'); expect(text()).not.toContain('AUDHAT 웹');
    expect(q('h1.brand').textContent).toBe('AUDHAT'); expect(q('.logo-slot')).not.toBeNull(); expect(q('img')).toBeNull(); // an empty logo slot, no broken image
    expect(q('label[for="login-id"]').textContent).toBe('ID'); expect(q('#login-id-hint').textContent).toBe('대소문자 구분 없음.'); expect(q('#login-id').getAttribute('aria-describedby')).toBe('login-id-hint');
    expect(q('label[for="login-password"]').textContent).toBe('비밀번호'); expect(q('.login-submit').textContent).toBe('로그인'); expect(q('.to-activate').textContent).toBe('회원가입');
    expect(q('#participant-code')).toBeNull(); expect(q('.mode-toggle')).toBeNull(); expect(q('.counselor-toggle')).toBeNull(); expect(q('.designer-toggle')).toBeNull();
    expect(q('label[for="login-id"]')).not.toBeNull(); expect(q('.error[role="alert"]')).not.toBeNull();
  });
  it('a wrong login shows ONE generic Korean message whether or not the id exists', async () => {
    open();
    await login('nobody.here', 'x-wrong-pass'); await until(() => q('.error').textContent, 'error');
    const first = q('.error').textContent;
    type('#login-id', 'kid.one'); type('#login-password', 'bad-password-1'); submit('.login-form');
    await until(() => q('.error').textContent === first && q('#login-password').value === '', 'same message');
    expect(first).toBe('아이디 또는 비밀번호가 맞지 않아요.');
  });
  it('the login screen no longer offers the backup (the feature itself stays); the offline start still says so plainly', async () => {
    const downloads = []; const server = createFakeServer({ users: USERS }); server.state.down = true;
    const local = createMemoryStorage(); await local.saveRecord({ userId: 'P1', activityId: 'dictation', recordedAt: '2026-12-01T00:00:00.000Z', data: {} });
    const session = createSessionManager({ fetchFn: server, local, localDesigner: createMemoryDesignerStore(), apply: () => {} });
    const root = document.createElement('div'); document.body.replaceChildren(root);
    app = createApp({ root, services: { session, storage: session.storage, personalization: createPersonalizationStub(), getAudioContext: () => fakeAudioContext({ state: 'suspended' }), createProvider: () => ({}), clock: { now: () => 1e9 }, win: window, doc: document, activities: ACTIVITIES, download: (t) => downloads.push(t) } });
    app.start(); await until(() => q('.login-form'), 'login');
    expect(text()).toContain('서버에 연결할 수 없어요'); // offline at start is said plainly
    expect(q('.backup')).toBeNull(); expect(text()).not.toContain('이 기기의 기록 백업 받기'); expect(text()).not.toContain('백업은 이 기기에 저장된 기록을 파일로 내려받아요');
    expect(downloads).toHaveLength(0);
    expect(JSON.parse(await session.backupJson()).records).toHaveLength(1); // the backup function is still there (staff home: 이 기기의 기록 백업)
  });
});

describe('activation screen', () => {
  it('checks the password length and confirmation before asking the server; shows the server message; success goes back to login', async () => {
    const { server } = open(); await until(() => q('.to-activate'), 'link'); q('.to-activate').click();
    await until(() => q('.activate-form'), 'activate form');
    expect(text()).toContain('비밀번호는 8자 이상이에요'); expect(text()).toContain('대문자로 쓰면 소문자로 바뀌어요');
    expect(q('label[for="act-name"]').textContent).toBe('이름'); expect(q('label[for="act-birth"]').textContent).toBe('생년월일'); expect(q('#act-birth').type).toBe('date');
    type('#act-code', 'BAD'); type('#act-login-id', 'New.Person'); type('#act-password', 'long-enough-1'); type('#act-password2', 'long-enough-1'); submit('.activate-form');
    expect(q('.error').textContent).toMatch(/빈 칸/); // name and birth date are required too
    type('#act-name', '가상 이름'); type('#act-birth', '2999-01-01'); submit('.activate-form');
    expect(q('.error').textContent).toMatch(/오늘 이후/);
    type('#act-birth', '2012-05-05'); type('#act-password', 'short'); type('#act-password2', 'short'); submit('.activate-form');
    expect(q('.error').textContent).toMatch(/8자 이상/);
    type('#act-password', 'long-enough-1'); type('#act-password2', 'different-1'); submit('.activate-form');
    expect(q('.error').textContent).toMatch(/서로 달라요/);
    expect(server.state.calls.some((c) => c.url === '/auth/activate')).toBe(false);
    type('#act-password2', 'long-enough-1'); submit('.activate-form');
    await until(() => q('.error').textContent.includes('활성화 코드를 확인'), 'server message');
    type('#act-code', 'GOOD-CODE'); submit('.activate-form');
    await until(() => q('.login-form'), 'back to login'); expect(text()).toContain('계정이 만들어졌어요');
    const sent = server.state.calls.filter((c) => c.url === '/auth/activate').at(-1);
    expect(JSON.stringify(sent.body ?? sent)).toContain('2012-05-05');
  });
});

describe('role routing on screen', () => {
  it('a subject goes straight to the activity flow with a logout button, and sees no sync line or account code while all is well', async () => {
    open(); await login('kid.one');
    await until(() => q('input[name="preferred"]'), 'today');
    expect(text()).toContain('오늘의 활동'); expect(q('.app-header .logout').hidden).toBe(false);
    expect(q('.sync-slot').hidden).toBe(true); expect(text()).not.toContain('모든 기록이 서버에 보내졌어요'); expect(q('.who')).toBeNull(); expect(text()).not.toMatch(/S-\d{4}/); // participant: no sync line, no account code, no reserved space
  });
  it('G: the participant home has no export button (raw records stay with the counselor / designer)', async () => {
    open(); await login('kid.one');
    await until(() => q('input[name="preferred"]'), 'today');
    await until(() => q('.go-home') && !q('.go-home').hidden, 'home button in the header'); q('.go-home').click();
    await until(() => q('.today-summary'), 'home');
    expect(q('.export')).toBeNull(); expect(text()).not.toContain('기록 내보내기');
    expect(q('.tab-results')).not.toBeNull(); // the results tab stays
  });
  it('the fixed header carries ← 이전 화면 / 처음으로 / 로그아웃; screens have no back link or logout of their own; the header is absent on the login screen', async () => {
    open(); await until(() => q('.login-form'), 'login');
    expect(q('.app-header').hidden).toBe(true);
    await login('multi.one'); await until(() => q('.area-designer'), 'chooser');
    expect(q('.app-header').hidden).toBe(false); expect(q('.go-back').disabled).toBe(true); expect(q('.app-header .logout').hidden).toBe(false);
    expect(document.querySelectorAll('.logout').length).toBe(1);
    q('.area-counselor').click(); await until(() => q('.counselor-empty'), 'counselor list');
    expect(q('.screen .back')).toBeNull(); expect(q('.go-back').disabled).toBe(false);
    q('.go-back').click(); await until(() => q('.area-designer'), 'chooser again');
  });
  it('logout returns to the login screen', async () => {
    open(); await login('kid.one'); await until(() => q('.app-header .logout'), 'logout'); q('.app-header .logout').click();
    await until(() => q('.login-form'), 'login again');
  });
  it('a person with two roles gets a chooser and can reach each area', async () => {
    open(); await login('multi.one');
    await until(() => q('.area-designer'), 'chooser'); expect(q('.area-counselor')).not.toBeNull(); expect(q('.area-admin')).toBeNull();
    q('.area-counselor').click(); await until(() => q('.counselor-empty'), 'counselor list');
    q('.back').click(); await until(() => q('.area-designer'), 'chooser again'); q('.area-designer').click();
    await until(() => q('.go-subjects'), 'designer home');
  });
  it('a designer sees the designer area: own subjects, designer mode, test modes; admin sees accounts and shared settings', async () => {
    open(); await login('des.one'); await until(() => q('.go-designer'), 'designer home');
    expect(q('.go-subjects')).not.toBeNull(); expect(q('.go-accounts')).toBeNull(); expect(q('.go-links')).toBeNull(); expect(q('.go-test')).not.toBeNull();
    q('.app-header .logout').click(); await until(() => q('.login-form'), 'login');
    await login('admin.one'); await until(() => q('.go-accounts'), 'admin home'); expect(q('.go-subjects')).toBeNull(); expect(q('.go-links')).not.toBeNull();
  });
  it('the designer screens run on the server store and say which version is in use and who it reaches', async () => {
    const { server } = open(); await login('des.one'); await until(() => q('.go-designer'), 'home'); q('.go-designer').click();
    await until(() => q('.banner-designer'), 'designer screen');
    await until(() => q('.settings-scope'), 'scope line'); expect(q('.settings-scope').textContent).toMatch(/사용 중인 버전이 없어요|사용 중인 버전/);
    expect(server.state.calls.some((c) => c.url === '/settings/versions')).toBe(true);
  });
});

describe('management screens', () => {
  it('admin: lists accounts with loginId, creates a designer (code shown once with a copy button), disables and enables', async () => {
    const { server, copied } = open(); await login('admin.one'); await until(() => q('.go-accounts'), 'home'); q('.go-accounts').click();
    await until(() => q('table.users'), 'users');
    expect(q('tr[data-code="S-0001"]').textContent).toContain('kid.one');
    q('.create-designer').click(); await until(() => q('.once-code'), 'code box');
    expect(q('.once-code .code-value').textContent).toBe('ONE-TIME-DESIGNER-CODE'); expect(q('.once-code .warn').textContent).toMatch(/한 번만/);
    q('.copy-code').click(); await until(() => q('.copied').textContent, 'copied'); expect(copied).toEqual(['ONE-TIME-DESIGNER-CODE']);
    q('tr[data-code="S-0001"] .disable').click(); await until(() => q('.confirm-yes'), 'confirm disable');
    expect(q('.confirm-text').textContent).toContain('S-0001'); expect(server.state.calls.some((c) => c.url === '/users/S-0001/disable')).toBe(false); // nothing happens before 예
    q('.confirm-no').click(); expect(q('.confirm-yes')).toBeNull(); expect(server.state.calls.some((c) => c.url === '/users/S-0001/disable')).toBe(false);
    q('tr[data-code="S-0001"] .disable').click(); await until(() => q('.confirm-yes'), 'confirm disable again'); q('.confirm-yes').click(); await until(() => q('tr[data-code="S-0001"] .enable'), 'disabled');
    q('tr[data-code="S-0001"] .enable').click(); await until(() => q('tr[data-code="S-0001"] .disable'), 'enabled');
    expect(server.state.calls.some((c) => c.url === '/users/S-0001/enable')).toBe(true);
    expect(q('tr[data-code="A-0001"] .disable')).toBeNull(); // the admin account has no buttons here
  });
  it('admin: reissues a reset code only after a confirm dialog; the code box stays until it is closed and several codes can be open at once', async () => {
    const { server, copied } = open(); await login('admin.one'); await until(() => q('.go-accounts'), 'home'); q('.go-accounts').click(); await until(() => q('table.users'), 'users');
    q('tr[data-code="S-0001"] .reset-code').click(); await until(() => q('.confirm-yes'), 'confirm reissue');
    expect(q('.confirm-text').textContent).toMatch(/비밀번호 재설정 코드/); expect(q('.confirm-text').textContent).toMatch(/로그인은 모두 풀려요/);
    expect(server.state.calls.some((c) => c.url === '/users/S-0001/reset-code')).toBe(false);
    q('.confirm-no').click(); expect(server.state.calls.some((c) => c.url === '/users/S-0001/reset-code')).toBe(false);
    q('tr[data-code="S-0001"] .reset-code').click(); await until(() => q('.confirm-yes'), 'confirm again'); q('.confirm-yes').click();
    await until(() => q('.once-code'), 'code box'); expect(q('.once-code .code-value').textContent).toBe('ONE-TIME-RESET-ISSUED'); expect(q('.once-code h3').textContent).toContain('재설정');
    q('.create-designer').click(); await until(() => qa('.once-code').length === 2, 'second box'); // the first one was NOT replaced
    expect(qa('.once-code .code-value').map((x) => x.textContent).sort()).toEqual(['ONE-TIME-DESIGNER-CODE', 'ONE-TIME-RESET-ISSUED']);
    q('tr[data-code="S-0001"] .disable').click(); await until(() => q('.confirm-yes'), 'disable confirm'); q('.confirm-no').click();
    expect(qa('.once-code')).toHaveLength(2); // other actions do not clear the boxes
    qa('.dismiss-code')[0].click(); expect(qa('.once-code')).toHaveLength(1);
    q('.copy-code').click(); await until(() => q('.copied').textContent, 'copied'); expect(copied).toHaveLength(1);
    q('.back').click(); await until(() => q('.go-accounts'), 'home again'); expect(text()).not.toMatch(/ONE-TIME-(RESET|DESIGNER)/); // leaving the screen drops the codes
  });
  it('admin: creates a participant with a designer chosen on purpose (or "none"), sees the code once, assigns another designer after a confirm', async () => {
    const { server } = open(); await login('admin.one'); await until(() => q('.go-links'), 'home'); q('.go-links').click();
    await until(() => q('.create-subject-form'), 'participants screen');
    expect(q('.create-subject-form select').textContent).toContain('D-0001'); expect(q('.create-subject-form select').textContent).toContain('담당 없음');
    q('.create-subject').click(); expect(q('.create-subject-form .error').textContent).toMatch(/담당 설계자를 고르거나/); // nothing is chosen by default
    expect(server.state.calls.some((c) => c.method === 'POST' && c.url === '/subjects')).toBe(false);
    const sel = q('.create-subject-form select'); sel.value = 'D-0001'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    submit('.create-subject-form');
    await until(() => q('.once-code'), 'code'); expect(q('.once-code .code-value').textContent).toBe('ONE-TIME-SUBJECT-CODE');
    expect(server.state.calls.find((c) => c.method === 'POST' && c.url === '/subjects').body).toEqual({ ownerDesignerCode: 'D-0001' });
    await until(() => q('tr[data-code="S-0001"]'), 'row'); expect(q('tr[data-code="S-0001"] .owner-select').value).toBe('D-0001');
    expect(q('table.subjects').textContent).not.toMatch(/kid\.one|loginId/);
    const sel2 = q('.create-subject-form select'); sel2.value = 'none'; sel2.dispatchEvent(new Event('change', { bubbles: true })); submit('.create-subject-form');
    await until(() => server.state.subjects?.length === 2, 'second participant');
    expect(server.state.calls.filter((c) => c.method === 'POST' && c.url === '/subjects').at(-1).body).toEqual({}); // "none" = no designer
    // assigning another designer: a confirm first, cancel puts the select back
    const row = () => q('tr[data-code="S-0001"] .owner-select');
    row().value = 'none'; row().dispatchEvent(new Event('change', { bubbles: true })); await until(() => q('.confirm-yes'), 'confirm designer');
    expect(server.state.calls.some((c) => c.url === '/subjects/S-0001/designer')).toBe(false);
    q('.confirm-no').click(); await until(() => row().value === 'D-0001', 'select restored');
    row().value = 'none'; row().dispatchEvent(new Event('change', { bubbles: true })); await until(() => q('.confirm-yes'), 'confirm again'); q('.confirm-yes').click();
    await until(() => server.state.subjects[0].ownerDesignerCode === null, 'designer cleared');
    // reissue and links stay on this admin screen
    q('tr[data-code="S-0001"] .manage-links').click(); await until(() => q('.link-add'), 'links screen'); expect(q('.linked-empty')).not.toBeNull();
    q('#link-code-input').value = 'C-0001'; q('.link-counselor').click(); await until(() => q('.confirm-yes'), 'confirm link'); expect(q('.confirm-text').textContent).toContain('C-0001');
    q('.confirm-yes').click(); await until(() => q('.linked-row[data-counselor="C-0001"]'), 'linked');
    q('.unlink').click(); await until(() => q('.confirm-yes'), 'confirm unlink'); expect(q('.confirm-text').textContent).toContain('지워지지 않아요'); q('.confirm-no').click(); expect(q('.linked-row')).not.toBeNull();
    q('.unlink').click(); await until(() => q('.confirm-yes'), 'again'); q('.confirm-yes').click(); await until(() => q('.linked-empty') && q('.former'), 'unlinked');
  });
  it('designer: only a read-only list of own participants and the disclosure switch (no create, no codes, no links)', async () => {
    const { server } = open();
    server.state.subjects = [{ code: 'S-0001', status: 'active', resultDisclosure: false, ownerDesignerCode: 'D-0001', settingsSource: { ownerType: 'DESIGNER', version: 1 } }];
    await login('des.one'); await until(() => q('.go-subjects'), 'home'); q('.go-subjects').click();
    await until(() => q('tr[data-code="S-0001"]'), 'subjects');
    expect(q('.create-subject')).toBeNull(); expect(q('.create-subject-form')).toBeNull(); expect(q('.reset-code')).toBeNull(); expect(q('.manage-links')).toBeNull(); expect(q('.owner-select')).toBeNull();
    expect(text()).toContain('관리자가 해요');
    expect(q('table.subjects').textContent).not.toMatch(/kid\.one|loginId/);
    q('tr[data-code="S-0001"] .disclosure').click(); await until(() => server.state.subjects[0].resultDisclosure === true, 'disclosure');
    expect(server.state.calls.some((c) => /reset-code|counselors|\/designer$/.test(c.url) || (c.method === 'POST' && c.url === '/subjects'))).toBe(false);
  });
});

describe('password reset screen and the show / hide button', () => {
  it('the login screen links to the reset screen; checks length and confirmation before the server; shows the server message; success returns to login', async () => {
    const { server } = open(); await until(() => q('.to-reset'), 'link'); q('.to-reset').click();
    await until(() => q('.reset-form'), 'reset form');
    expect(q('label[for="reset-code"]')).not.toBeNull(); expect(q('#reset-login-id')).toBeNull(); // the code belongs to one account: no id is asked
    type('#reset-code', 'BAD'); type('#reset-password', 'short'); type('#reset-password2', 'short'); submit('.reset-form');
    expect(q('.error').textContent).toMatch(/8자 이상/);
    type('#reset-password', 'long-enough-1'); type('#reset-password2', 'different-1'); submit('.reset-form');
    expect(q('.error').textContent).toMatch(/서로 달라요/);
    expect(server.state.calls.some((c) => c.url === '/auth/reset')).toBe(false);
    type('#reset-password2', 'long-enough-1'); submit('.reset-form');
    await until(() => q('.error').textContent.includes('코드가 맞지 않거나'), 'server message');
    type('#reset-code', ' GOOD-RESET '); submit('.reset-form');
    await until(() => q('.login-form'), 'back to login'); expect(text()).toContain('비밀번호를 바꿨어요');
    expect(server.state.calls.filter((c) => c.url === '/auth/reset').at(-1).body).toEqual({ code: 'GOOD-RESET', password: 'long-enough-1' }); // trimmed, nothing else sent
  });
  it('every password field has a 보기 / 숨기기 button that does not submit the form (login, activation, reset)', async () => {
    const { server } = open();
    await until(() => q('#login-password'), 'login');
    const check = (ids) => { for (const id of ids) {
      const input = q(`#${id}`); const btn = input.parentElement.querySelector('.pw-toggle');
      expect(btn, id).not.toBeNull(); expect(btn.getAttribute('type')).toBe('button'); expect(input.type).toBe('password'); expect(btn.getAttribute('aria-pressed')).toBe('false');
      btn.click(); expect(input.type, id).toBe('text'); expect(btn.getAttribute('aria-pressed')).toBe('true'); expect(btn.textContent).toBe('숨기기');
      btn.click(); expect(input.type, id).toBe('password'); expect(btn.textContent).toBe('보기');
    } };
    { // the login box has an eye icon INSIDE the box: gray = hidden, black = shown; it does not submit, and Tab skips it
      const input = q('#login-password'); const eye = q('.pw-eye');
      expect(eye.getAttribute('type')).toBe('button'); expect(eye.getAttribute('tabindex')).toBe('-1'); expect(eye.getAttribute('aria-label')).toBe('비밀번호 보기'); expect(eye.getAttribute('aria-pressed')).toBe('false'); expect(input.type).toBe('password');
      eye.click(); expect(input.type).toBe('text'); expect(eye.getAttribute('aria-pressed')).toBe('true'); expect(eye.getAttribute('aria-label')).toBe('비밀번호 숨기기');
      eye.click(); expect(input.type).toBe('password'); expect(eye.getAttribute('aria-pressed')).toBe('false'); expect(eye.getAttribute('aria-label')).toBe('비밀번호 보기');
    }
    q('.to-activate').click(); await until(() => q('.activate-form'), 'activate'); check(['act-password', 'act-password2']);
    q('.back').click(); await until(() => q('.to-reset'), 'login again'); q('.to-reset').click(); await until(() => q('.reset-form'), 'reset'); check(['reset-password', 'reset-password2']);
    expect(server.state.calls.some((c) => c.url === '/auth/login' || c.url === '/auth/activate' || c.url === '/auth/reset')).toBe(false); // toggling never submitted anything
  });
});

describe('the developer launcher still reaches the same screens (DEV build only)', () => {
  it('7777 in the id field opens the launcher; 상담가 화면 and 설계자 모드 work without logging in', async () => {
    open({ devEntry: true });
    await until(() => q('.login-form'), 'login'); type('#login-id', '7777'); submit('.login-form');
    await until(() => q('.dev-launcher'), 'launcher');
    q('.dev-counselor').click(); await until(() => q('.toggle-modes'), 'counselor screen');
    q('.go-start').click();
    await until(() => q('.login-form') || q('.dev-launcher'), 'back');
    if (!q('.dev-launcher')) { type('#login-id', '7777'); submit('.login-form'); await until(() => q('.dev-launcher'), 'launcher again'); }
    q('.dev-designer').click(); await until(() => q('.banner-designer'), 'designer screen');
  });
});

describe('participant UI text round: login keyboard, sync notice, account code', () => {
  it('login: Tab goes ID -> password -> 로그인 (the eye icon is skipped but clickable); Enter in either box or on the button logs in once', async () => {
    const { server } = open(); await until(() => q('.login-form'), 'login');
    const tabbable = qa('.login-form input, .login-form button').filter((el) => el.tabIndex >= 0).map((el) => el.id || el.className);
    expect(tabbable).toEqual(['login-id', 'login-password', 'login-submit']);
    expect(q('.pw-eye').tabIndex).toBe(-1); expect(q('.pw-eye').disabled).toBe(false);
    const logins = () => server.state.calls.filter((c) => c.url === '/auth/login').length;
    const enter = (sel) => q(sel).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    type('#login-id', 'kid.one'); type('#login-password', 'correct-horse-1');
    enter('#login-id'); await until(() => logins() === 1, 'login by Enter in the ID box');
    await until(() => q('input[name="preferred"]'), 'today');
    q('.logout').click(); await until(() => q('.login-form'), 'login again');
    type('#login-id', 'kid.one'); type('#login-password', 'correct-horse-1');
    enter('#login-password'); await until(() => logins() === 2, 'login by Enter in the password box');
    await until(() => q('input[name="preferred"]'), 'today again');
    q('.logout').click(); await until(() => q('.login-form'), 'login a third time');
    type('#login-id', 'kid.one'); type('#login-password', 'correct-horse-1');
    q('.login-submit').click(); await until(() => logins() === 3, 'login by the button (Enter on a focused button clicks it)');
  });

  it('login: the gap above 로그인 and the labels (ID / 비밀번호), the hint under the ID box, no backup text', async () => {
    open(); await until(() => q('.login-form'), 'login');
    expect([...q('.login-form').children].map((c) => c.className.split(' ')[0])).toEqual(['field', 'field', 'login-submit', 'error']);
    expect(q('.login-id-hint').parentElement.querySelector('#login-id')).not.toBeNull(); // the small line sits under the ID box, inside its field
    expect(text()).not.toContain('백업');
  });

  it('participant: a problem shows the sync notice (no account code), and it is gone as soon as the problem is gone; staff keep the account code', async () => {
    const { session } = open(); await login('kid.one'); await until(() => q('input[name="preferred"]'), 'today');
    const states = { offline: { pending: 2, conflict: 0, invalid: 0, paused: false, offline: true, message: '서버에 연결할 수 없어요.', settings: null },
      paused: { pending: 1, conflict: 0, invalid: 0, paused: true, offline: false, message: '로그인이 필요해요.', settings: null },
      failed: { pending: 3, conflict: 0, invalid: 0, paused: false, offline: false, message: '서버가 바빠요. 잠시 뒤 다시 보내요.', settings: null },
      conflict: { pending: 0, conflict: 1, invalid: 0, paused: false, offline: false, message: '', settings: null },
      invalid: { pending: 0, conflict: 0, invalid: 2, paused: false, offline: false, message: '', settings: null },
      settings: { pending: 0, conflict: 0, invalid: 0, paused: false, offline: false, message: '', settings: 'builtin' } };
    const normal = { pending: 0, conflict: 0, invalid: 0, paused: false, offline: false, message: '', settings: null };
    const sending = { ...normal, pending: 1 }; // a record is on its way, nothing has failed: no notice
    const original = session.syncStatus;
    const redraw = async () => { // alternate between 홈 and 오늘의 활동 so a new screen is drawn each time
      if (q('.today-summary')) { q('.tab-today').click(); await until(() => q('input[name="preferred"]'), 'today'); } else { q('.go-home').click(); await until(() => q('.today-summary'), 'home'); }
    };
    const expected = { offline: '서버에 연결되지 않아', paused: '로그인이 필요해요', failed: '보낼 기록 3개', conflict: '보내지 못한 기록 1개', invalid: '받지 않은 기록 2개', settings: '기본 설정을 쓰고 있어요' };
    for (const [name, status] of Object.entries(states)) {
      session.syncStatus = () => status;
      await redraw(); // any screen draws the slot again
      await until(() => !q('.sync-slot').hidden && q('.sync-slot').textContent.includes(expected[name]), `notice ${name}`);
      expect(q('.sync-slot').hidden, name).toBe(false); expect(q('.sync-slot').textContent, name).toContain(expected[name]); expect(q('.who'), name).toBeNull(); expect(text(), name).not.toMatch(/S-\d{4}/);
    }
    for (const status of [normal, sending]) {
      session.syncStatus = () => status;
      await redraw(); await until(() => q('.sync-slot').hidden, 'notice gone');
      expect(q('.sync-slot').hidden).toBe(true); expect(q('.sync-slot').childElementCount).toBe(0); expect(text()).not.toContain('모든 기록이 서버에 보내졌어요');
    }
    session.syncStatus = original;
  });

  it('staff screens keep the account code (admin, designer, counselor)', async () => {
    open(); await login('admin.one'); await until(() => q('.go-accounts'), 'admin home');
    expect(q('.who').textContent).toBe('A-0001'); expect(q('.sync-slot').hidden).toBe(false);
    q('.logout').click(); await until(() => q('.login-form'), 'login');
    await login('des.one'); await until(() => q('.go-subjects'), 'designer home'); expect(q('.who').textContent).toBe('D-0001');
    q('.logout').click(); await until(() => q('.login-form'), 'login');
    await login('couns.one'); await until(() => text().includes('Results'), 'counselor'); expect(text()).toContain('Results'); expect(q('.who')).toBeNull(); expect(text()).not.toContain('C-0001'); // the counselor list no longer shows the account code
  });
});
