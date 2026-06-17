// app.js — 테스터 프런트 (빌드 없음, vanilla JS)
// /tester/* API 만 호출한다. 토스 API 를 직접 부르지 않는다(api-tester.md#6).

'use strict';

const state = {
  endpoints: [],
  selectedId: null,
  history: [], // { id, summary, result, ts } 최신이 앞. 최대 10
  viewing: 0, // history 인덱스
};
const MAX_HISTORY = 10;
const CATEGORY_ORDER = ['Account', 'Asset', 'MarketData', 'StockInfo', 'MarketInfo', 'OrderHistory', 'OrderInfo'];

const $ = (id) => document.getElementById(id);

async function api(method, path, body) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  const text = await res.text();
  try {
    return { ok: res.ok, status: res.status, data: text ? JSON.parse(text) : null };
  } catch {
    return { ok: res.ok, status: res.status, data: text };
  }
}

// ---------- 초기화 ----------
async function init() {
  $('saveCredBtn').addEventListener('click', saveCredentials);
  $('refreshTokenBtn').addEventListener('click', refreshToken);
  $('loadAccountsBtn').addEventListener('click', loadAccounts);
  // 계좌 선택이 바뀌면 폼의 계좌 헤더 경고를 갱신 (한 번만 바인딩)
  $('accountSelect').addEventListener('change', () => {
    if (state.selectedId) renderForm();
  });

  await loadRegistry();
  await refreshToken();
}

async function loadRegistry() {
  const { ok, data } = await api('GET', '/tester/registry');
  if (!ok || !data || !Array.isArray(data.endpoints)) {
    $('endpointList').innerHTML = '<p class="muted loading">레지스트리 로딩 실패</p>';
    return;
  }
  state.endpoints = data.endpoints;
  renderEndpointList();
}

function renderEndpointList() {
  const byCat = {};
  for (const ep of state.endpoints) {
    (byCat[ep.category] ||= []).push(ep);
  }
  const nav = $('endpointList');
  nav.innerHTML = '';
  for (const cat of CATEGORY_ORDER) {
    const eps = byCat[cat];
    if (!eps) continue;
    const group = document.createElement('div');
    group.className = 'cat-group';
    const title = document.createElement('div');
    title.className = 'cat-title';
    title.textContent = cat;
    group.appendChild(title);
    for (const ep of eps) {
      const item = document.createElement('div');
      item.className = 'ep-item' + (ep.id === state.selectedId ? ' selected' : '');
      item.dataset.id = ep.id;
      const idLine = document.createElement('div');
      idLine.className = 'ep-id';
      idLine.textContent = ep.id;
      if (ep.needsAccount) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = '계좌';
        idLine.appendChild(badge);
      }
      const summary = document.createElement('div');
      summary.className = 'ep-summary';
      summary.textContent = ep.summary;
      item.appendChild(idLine);
      item.appendChild(summary);
      item.addEventListener('click', () => selectEndpoint(ep.id));
      group.appendChild(item);
    }
    nav.appendChild(group);
  }
}

// ---------- 엔드포인트 선택 · 폼 ----------
function selectEndpoint(id) {
  state.selectedId = id;
  renderEndpointList();
  renderForm();
}

function fieldId(kind, name) {
  return `f_${kind}_${name}`;
}

function renderForm() {
  const ep = state.endpoints.find((e) => e.id === state.selectedId);
  if (!ep) return;
  const area = $('formArea');
  area.innerHTML = '';

  const h2 = document.createElement('h2');
  h2.textContent = ep.id;
  area.appendChild(h2);

  const method = document.createElement('div');
  method.className = 'form-method';
  method.innerHTML = `<span class="verb">GET</span> ${escapeHtml(ep.path)} <span class="muted">· ${escapeHtml(ep.rateGroup)}</span>`;
  area.appendChild(method);

  if (ep.note) {
    const note = document.createElement('div');
    note.className = 'ep-note';
    note.textContent = '⚠ ' + ep.note;
    area.appendChild(note);
  }

  // path 파라미터
  for (const p of ep.pathParams) {
    area.appendChild(buildField('path', p, true));
  }
  // query 파라미터
  for (const q of ep.query) {
    area.appendChild(buildField('query', q, q.required));
  }
  if (ep.pathParams.length === 0 && ep.query.length === 0) {
    const none = document.createElement('p');
    none.className = 'muted';
    none.textContent = '파라미터 없음.';
    area.appendChild(none);
  }

  // 실행 줄
  const runRow = document.createElement('div');
  runRow.className = 'run-row';
  const btn = document.createElement('button');
  btn.id = 'runBtn';
  btn.textContent = 'GET 실행';
  btn.addEventListener('click', () => executeCall(ep));
  runRow.appendChild(btn);

  if (ep.needsAccount) {
    const warn = document.createElement('span');
    warn.className = 'acct-warn';
    const sel = $('accountSelect').value;
    warn.textContent = sel
      ? `계좌 헤더: accountSeq=${sel}`
      : '계좌 미선택 — X-Tossinvest-Account 없이 호출됩니다(토스가 400 account-header-required 를 줄 수 있음).';
    runRow.appendChild(warn);
  }
  area.appendChild(runRow);
}

function buildField(kind, param, required) {
  const wrap = document.createElement('div');
  wrap.className = 'field' + (kind === 'path' ? ' path' : '');
  const label = document.createElement('label');
  label.setAttribute('for', fieldId(kind, param.name));
  label.innerHTML = escapeHtml(param.name) + (required ? '<span class="req">*</span>' : '');
  if (param.enum) {
    const kindSpan = document.createElement('span');
    kindSpan.className = 'kind';
    kindSpan.textContent = 'enum';
    label.appendChild(kindSpan);
  }
  wrap.appendChild(label);

  let input;
  if (param.enum) {
    input = document.createElement('select');
    for (const opt of param.enum) {
      const o = document.createElement('option');
      o.value = opt;
      o.textContent = opt === '' ? '(기본값)' : opt;
      input.appendChild(o);
    }
    if (param.example !== undefined) input.value = param.example;
  } else {
    input = document.createElement('input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.spellcheck = false;
    if (param.example) input.value = param.example;
    input.placeholder = param.required ? '필수' : '선택';
  }
  input.id = fieldId(kind, param.name);
  input.dataset.kind = kind;
  input.dataset.name = param.name;
  wrap.appendChild(input);

  if (param.note) {
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = param.note;
    wrap.appendChild(hint);
  }
  return wrap;
}

// ---------- 실행 ----------
async function executeCall(ep) {
  const btn = $('runBtn');
  btn.disabled = true;
  const original = btn.textContent;
  btn.innerHTML = '<span class="spinner"></span> 호출 중…';

  const pathParams = {};
  const query = {};
  for (const el of $('formArea').querySelectorAll('[data-kind]')) {
    const val = el.value;
    if (el.dataset.kind === 'path') pathParams[el.dataset.name] = val;
    else query[el.dataset.name] = val;
  }
  const account = ep.needsAccount ? $('accountSelect').value : '';

  const body = { id: ep.id, pathParams, query };
  if (account) body.account = account;

  const { data } = await api('POST', '/tester/call', body);

  btn.disabled = false;
  btn.textContent = original;

  pushHistory(ep, data);
}

function pushHistory(ep, result) {
  state.history.unshift({ id: ep.id, summary: ep.summary, result, ts: timeLabel() });
  if (state.history.length > MAX_HISTORY) state.history.pop();
  state.viewing = 0;
  renderResult();
}

function timeLabel() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function renderResult() {
  const area = $('resultArea');
  area.hidden = false;

  // 히스토리 탭
  const tabs = $('historyTabs');
  tabs.innerHTML = '';
  state.history.forEach((h, i) => {
    const tab = document.createElement('div');
    tab.className = 'history-tab' + (i === state.viewing ? ' active' : '');
    const st = h.result ? h.result.status : '?';
    tab.innerHTML = `<span class="st">${st}</span> ${escapeHtml(h.id)} <span class="muted">${h.ts}</span>`;
    tab.addEventListener('click', () => {
      state.viewing = i;
      renderResult();
    });
    tabs.appendChild(tab);
  });

  const h = state.history[state.viewing];
  const out = $('resultBody');
  out.innerHTML = '';
  if (!h || !h.result) {
    out.innerHTML = '<p class="muted">결과 없음</p>';
    return;
  }
  const r = h.result;

  // 헤드: 상태 + 소요시간
  const head = document.createElement('div');
  head.className = 'result-head';
  const pill = document.createElement('span');
  let cls = 'zero';
  if (r.status > 0 && r.status < 400) cls = 'ok';
  else if (r.status >= 400) cls = 'err';
  pill.className = 'status-pill ' + cls;
  pill.textContent = r.status === 0 ? 'NO RESPONSE (0)' : `HTTP ${r.status}`;
  head.appendChild(pill);
  const tm = document.createElement('span');
  tm.className = 'time-ms';
  tm.textContent = `${r.timeMs} ms`;
  head.appendChild(tm);
  out.appendChild(head);

  // 보낸 요청
  out.appendChild(block('보낸 요청', (() => {
    const div = document.createElement('div');
    div.className = 'kv';
    const headerLines = Object.entries(r.request.headers || {})
      .map(([k, v]) => `  <span class="k">${escapeHtml(k)}:</span> ${escapeHtml(v)}`)
      .join('\n');
    div.innerHTML =
      `<span class="k">GET</span> ${escapeHtml(r.request.url)}\n` +
      (headerLines ? `<span class="k">headers:</span>\n${headerLines}` : '');
    const pre = document.createElement('pre');
    pre.innerHTML = div.innerHTML;
    return pre;
  })()));

  // 응답 헤더 (rate limit / request id 강조)
  if (r.responseHeaders && Object.keys(r.responseHeaders).length) {
    out.appendChild(block('응답 헤더', (() => {
      const pre = document.createElement('pre');
      pre.className = 'kv';
      pre.innerHTML = Object.entries(r.responseHeaders)
        .map(([k, v]) => {
          const lk = k.toLowerCase();
          const hl = lk.startsWith('x-ratelimit') || lk === 'x-request-id' || lk === 'retry-after';
          const kk = hl ? `<span class="hl">${escapeHtml(k)}</span>` : `<span class="k">${escapeHtml(k)}</span>`;
          return `${kk}: ${escapeHtml(v)}`;
        })
        .join('\n');
      return pre;
    })()));
  }

  // 응답 본문 (+복사)
  const bodyBlock = block('응답 본문', (() => {
    const pre = document.createElement('pre');
    pre.innerHTML = jsonHtml(r.body);
    return pre;
  })());
  const copyBtn = document.createElement('button');
  copyBtn.className = 'ghost copy-btn';
  copyBtn.textContent = '본문 복사';
  copyBtn.addEventListener('click', () => {
    navigator.clipboard.writeText(JSON.stringify(r.body, null, 2)).then(() => {
      copyBtn.textContent = '복사됨!';
      setTimeout(() => (copyBtn.textContent = '본문 복사'), 1200);
    });
  });
  bodyBlock.querySelector('.block-title').appendChild(copyBtn);
  out.appendChild(bodyBlock);
}

function block(title, contentEl) {
  const wrap = document.createElement('div');
  wrap.className = 'result-block';
  const t = document.createElement('div');
  t.className = 'block-title';
  const span = document.createElement('span');
  span.textContent = title;
  t.appendChild(span);
  wrap.appendChild(t);
  wrap.appendChild(contentEl);
  return wrap;
}

// ---------- 인증 · 토큰 · 계좌 ----------
async function saveCredentials() {
  const clientId = $('clientId').value.trim();
  const clientSecret = $('clientSecret').value;
  const msg = $('credMsg');
  if (!clientId || !clientSecret) {
    msg.textContent = 'client_id / client_secret 를 모두 입력하세요';
    return;
  }
  msg.textContent = '저장 중…';
  const { ok, data } = await api('POST', '/tester/credentials', { clientId, clientSecret });
  if (ok && data && data.ok) {
    msg.textContent = '저장됨 (서버 메모리)';
    $('clientSecret').value = ''; // secret 은 화면에 남기지 않는다
    await refreshToken();
  } else {
    msg.textContent = (data && data.error) || '저장 실패';
  }
  setTimeout(() => (msg.textContent = ''), 2500);
}

async function refreshToken() {
  const dot = $('tokenDot');
  const text = $('tokenText');
  text.textContent = '확인 중…';
  dot.className = 'dot';
  const { data } = await api('GET', '/tester/token');
  if (data && data.valid) {
    dot.className = 'dot valid';
    text.textContent = `토큰 유효 · 만료까지 ${data.expiresInSec}s`;
  } else {
    dot.className = 'dot invalid';
    text.textContent = '토큰 없음' + (data && data.error ? ` (${data.error})` : '');
  }
}

async function loadAccounts() {
  const sel = $('accountSelect');
  const btn = $('loadAccountsBtn');
  btn.disabled = true;
  btn.textContent = '불러오는 중…';
  const { data } = await api('GET', '/tester/accounts');
  btn.disabled = false;
  btn.textContent = '계좌 불러오기';

  sel.innerHTML = '<option value="">계좌 미선택</option>';
  const accounts = (data && data.accounts) || [];
  if (!accounts.length) {
    const o = document.createElement('option');
    o.value = '';
    o.textContent = data && data.error ? `조회 실패: ${data.error}` : '계좌 없음';
    sel.appendChild(o);
    return;
  }
  for (const a of accounts) {
    const o = document.createElement('option');
    o.value = a.accountSeq;
    o.textContent = `${a.accountNo} (seq ${a.accountSeq}${a.accountType ? ', ' + a.accountType : ''})`;
    sel.appendChild(o);
  }
}

// ---------- 유틸 ----------
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// JSON 을 구문 강조된 HTML 로 (본문 표시용)
function jsonHtml(value) {
  let json;
  try {
    json = JSON.stringify(value, null, 2);
  } catch {
    return escapeHtml(String(value));
  }
  if (json === undefined) return escapeHtml(String(value));
  return json.replace(
    /("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g,
    (match) => {
      let cls = 'j-num';
      if (/^"/.test(match)) {
        cls = /:$/.test(match) ? 'j-key' : 'j-str';
      } else if (/true|false/.test(match)) {
        cls = 'j-bool';
      } else if (/null/.test(match)) {
        cls = 'j-null';
      }
      return `<span class="${cls}">${escapeHtml(match)}</span>`;
    },
  );
}

init();
