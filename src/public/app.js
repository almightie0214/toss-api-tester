// app.js — 테스터 프런트 (빌드 없음, vanilla JS)
// /tester/* API 만 호출한다. 토스 API 를 직접 부르지 않는다(api-tester.md#6).
// 읽기(GET)는 바로 실행, 쓰기(POST 주문)는 dry-run 미리보기 기본 + [실제 전송]은 확인 모달.

'use strict';

const state = {
  endpoints: [],
  selectedId: null,
  search: '',
  variant: null, // 현재 선택 endpoint 의 oneOf 바디 variant id
  history: [], // { id, method, summary, result, ts } 최신이 앞. 최대 10
  viewing: 0, // history 인덱스
};
const MAX_HISTORY = 10;
const CATEGORY_ORDER = ['Account', 'Asset', 'MarketData', 'StockInfo', 'MarketInfo', 'OrderHistory', 'OrderInfo', 'OrderWrite'];
const CATEGORY_LABEL = { OrderWrite: 'Order · 쓰기' };

// 필드명/enum 값을 "한국어 (원래 값)" 으로 보여주기 위한 사전. 없으면 원래 값 그대로.
const FIELD_LABELS = {
  symbol: '종목', symbols: '종목목록', side: '주문방향', orderType: '호가유형',
  quantity: '수량', price: '가격', orderAmount: '주문금액', timeInForce: '유효조건',
  clientOrderId: '주문식별자', confirmHighValueOrder: '고액주문확인', orderId: '주문ID',
  status: '상태', from: '시작일', to: '종료일', cursor: '커서', limit: '개수', count: '개수',
  currency: '통화', baseCurrency: '기준통화', quoteCurrency: '상대통화',
  dateTime: '일시', date: '날짜', interval: '간격', before: '이전커서', adjusted: '수정주가',
};
const ENUM_LABELS = {
  LIMIT: '지정가', MARKET: '시장가', BUY: '매수', SELL: '매도',
  DAY: '당일', CLS: '종가', KRW: '원화', USD: '달러',
  OPEN: '대기중', CLOSED: '종료', '1m': '1분봉', '1d': '일봉',
};
function fieldLabelText(name) {
  const ko = FIELD_LABELS[name];
  return ko ? `${ko} (${name})` : name;
}
function optionLabel(val) {
  if (val === '') return '(기본값)';
  const ko = ENUM_LABELS[val];
  return ko ? `${ko} (${val})` : val;
}

let modalState = null; // { ep, inputs } — 확인 모달이 들고 있는 컨텍스트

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
  // 계좌 선택이 바뀌면 폼 전체를 다시 그리지 않고 경고 문구만 갱신(입력값 보존).
  $('accountSelect').addEventListener('change', updateAccountWarn);

  $('epSearch').addEventListener('input', (e) => {
    state.search = e.target.value.trim().toLowerCase();
    renderEndpointList();
  });

  $('themeToggle').addEventListener('click', toggleTheme);
  applyTheme(currentTheme()); // 버튼 라벨 동기화(테마는 head 인라인 스크립트가 이미 적용)

  // 모달
  $('confirmCancel').addEventListener('click', closeModal);
  $('confirmSend').addEventListener('click', onConfirmSend);
  $('confirmModal').addEventListener('click', (e) => {
    if (e.target === $('confirmModal')) closeModal();
  });

  document.addEventListener('keydown', onKeydown);

  await loadRegistry();
  await refreshToken();
}

function onKeydown(e) {
  // Esc: 모달 닫기
  if (e.key === 'Escape') {
    if (!$('confirmModal').hidden) closeModal();
    return;
  }
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'select' || tag === 'textarea';
  // "/": 검색창 포커스
  if (e.key === '/' && !typing) {
    e.preventDefault();
    $('epSearch').focus();
    return;
  }
  // Ctrl/Cmd+Enter: 현재 엔드포인트 실행(읽기=실행, 쓰기=미리보기). 실제 전송은 단축키로 하지 않는다.
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    const ep = currentEndpoint();
    if (!ep) return;
    e.preventDefault();
    if (ep.write) executePreview(ep);
    else executeRead(ep);
  }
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

function currentEndpoint() {
  return state.endpoints.find((e) => e.id === state.selectedId) || null;
}

// ---------- 사이드바 목록 ----------
function renderEndpointList() {
  const q = state.search;
  const match = (ep) => !q || ep.id.toLowerCase().includes(q) || (ep.summary || '').toLowerCase().includes(q);

  const byCat = {};
  for (const ep of state.endpoints) {
    if (!match(ep)) continue;
    (byCat[ep.category] ||= []).push(ep);
  }
  const nav = $('endpointList');
  nav.innerHTML = '';

  let shown = 0;
  for (const cat of CATEGORY_ORDER) {
    const eps = byCat[cat];
    if (!eps) continue;
    const group = document.createElement('div');
    group.className = 'cat-group' + (cat === 'OrderWrite' ? ' write-group' : '');
    const title = document.createElement('div');
    title.className = 'cat-title';
    title.textContent = CATEGORY_LABEL[cat] || cat;
    group.appendChild(title);
    for (const ep of eps) {
      shown++;
      const item = document.createElement('div');
      item.className = 'ep-item' + (ep.id === state.selectedId ? ' selected' : '') + (ep.write ? ' write' : '');
      item.dataset.id = ep.id;

      const idLine = document.createElement('div');
      idLine.className = 'ep-id';
      idLine.appendChild(methodBadge(ep.method));
      const name = document.createElement('span');
      name.className = 'ep-name';
      name.textContent = ep.id;
      idLine.appendChild(name);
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
  if (shown === 0) {
    nav.innerHTML = `<p class="muted loading">"${escapeHtml(q)}" 와 일치하는 엔드포인트가 없습니다.</p>`;
  }
}

function methodBadge(method) {
  const span = document.createElement('span');
  span.className = 'method-badge ' + (method === 'POST' ? 'post' : 'get');
  span.textContent = method;
  return span;
}

// ---------- 엔드포인트 선택 · 폼 ----------
function selectEndpoint(id) {
  state.selectedId = id;
  const ep = currentEndpoint();
  state.variant = ep && ep.bodyVariants && ep.bodyVariants.length ? ep.bodyVariants[0].id : null;
  renderEndpointList();
  renderForm();
}

function fieldId(kind, name) {
  return `f_${kind}_${name}`;
}

function renderForm() {
  const ep = currentEndpoint();
  if (!ep) return;
  const area = $('formArea');
  area.innerHTML = '';

  const h2 = document.createElement('h2');
  h2.appendChild(methodBadge(ep.method));
  const idSpan = document.createElement('span');
  idSpan.textContent = ep.id;
  h2.appendChild(idSpan);
  area.appendChild(h2);

  const method = document.createElement('div');
  method.className = 'form-method';
  method.innerHTML = `${escapeHtml(ep.path)} <span class="muted">· ${escapeHtml(ep.rateGroup)}</span>`;
  area.appendChild(method);

  if (ep.write) {
    const w = document.createElement('div');
    w.className = 'write-warn';
    w.innerHTML =
      '⚠ <b>실제 체결되는 쓰기 요청</b>입니다. 기본은 미리보기(dry-run, 전송 안 함)이며, ' +
      '[실제 전송]은 확인 후에만 호출됩니다.';
    area.appendChild(w);
  }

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
  // query 파라미터 (읽기)
  for (const qp of ep.query) {
    area.appendChild(buildField('query', qp, qp.required));
  }

  // 바디 variant 선택 + 바디 필드 (쓰기)
  if (ep.method === 'POST') {
    if (ep.bodyVariants && ep.bodyVariants.length) {
      area.appendChild(buildVariantSelector(ep));
    }
    const bodyWrap = document.createElement('div');
    bodyWrap.id = 'bodyFields';
    area.appendChild(bodyWrap);
    renderBodyFields(ep);
  }

  if (ep.pathParams.length === 0 && ep.query.length === 0 && ep.method === 'GET') {
    const none = document.createElement('p');
    none.className = 'muted';
    none.textContent = '파라미터 없음.';
    area.appendChild(none);
  }

  // 실행 줄
  const runRow = document.createElement('div');
  runRow.className = 'run-row';
  if (ep.write) {
    const preview = makeButton('요청 미리보기 (dry-run)', '', () => executePreview(ep));
    preview.id = 'runBtn';
    const send = makeButton('실제 전송', 'danger', () => requestRealSend(ep));
    send.id = 'sendBtn';
    runRow.appendChild(preview);
    runRow.appendChild(send);
  } else {
    const run = makeButton(`${ep.method} 실행`, '', () => executeRead(ep));
    run.id = 'runBtn';
    runRow.appendChild(run);
  }

  if (ep.needsAccount) {
    const warn = document.createElement('span');
    warn.className = 'acct-warn';
    runRow.appendChild(warn);
  }
  area.appendChild(runRow);
  updateAccountWarn();
}

function buildVariantSelector(ep) {
  const wrap = document.createElement('div');
  wrap.className = 'field variant';
  const label = document.createElement('label');
  label.textContent = ep.bodyVariantLabel || '방식';
  wrap.appendChild(label);
  const sel = document.createElement('select');
  sel.id = 'variantSelect';
  for (const v of ep.bodyVariants) {
    const o = document.createElement('option');
    o.value = v.id;
    o.textContent = v.label;
    sel.appendChild(o);
  }
  sel.value = state.variant;
  sel.addEventListener('change', () => {
    state.variant = sel.value;
    renderBodyFields(ep);
    updateVariantHint(ep);
  });
  wrap.appendChild(sel);
  const hint = document.createElement('div');
  hint.className = 'hint';
  hint.id = 'variantHint';
  wrap.appendChild(hint);
  wrap.appendChild(document.createElement('div')); // spacer
  setTimeout(() => updateVariantHint(ep), 0);
  return wrap;
}

function updateVariantHint(ep) {
  const hint = $('variantHint');
  if (!hint) return;
  const v = (ep.bodyVariants || []).find((x) => x.id === state.variant);
  hint.textContent = v && v.note ? v.note : '';
}

// 현재 variant 의 바디 필드만 렌더(이전 입력값은 이름 기준으로 보존).
function renderBodyFields(ep) {
  const wrap = $('bodyFields');
  if (!wrap) return;
  const snapshot = snapshotBody();
  wrap.innerHTML = '';
  const fields = (ep.body || []).filter((f) => !f.variants || !state.variant || f.variants.includes(state.variant));
  if (fields.length === 0 && (ep.body || []).length === 0) {
    const none = document.createElement('p');
    none.className = 'muted';
    none.textContent = '요청 바디 없음 ({}).';
    wrap.appendChild(none);
    return;
  }
  for (const f of fields) {
    wrap.appendChild(buildField('body', f, f.required));
  }
  // 보존된 값 복원
  for (const el of wrap.querySelectorAll('[data-kind="body"]')) {
    const name = el.dataset.name;
    if (!(name in snapshot)) continue;
    if (el.type === 'checkbox') el.checked = !!snapshot[name];
    else el.value = snapshot[name];
  }
}

function snapshotBody() {
  const out = {};
  const wrap = $('bodyFields');
  if (!wrap) return out;
  for (const el of wrap.querySelectorAll('[data-kind="body"]')) {
    out[el.dataset.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return out;
}

function buildField(kind, param, required) {
  const isBool = param.type === 'boolean';
  const wrap = document.createElement('div');
  wrap.className = 'field' + (kind === 'path' ? ' path' : '') + (isBool ? ' bool' : '');

  const label = document.createElement('label');
  label.setAttribute('for', fieldId(kind, param.name));
  label.innerHTML = escapeHtml(fieldLabelText(param.name)) + (required ? '<span class="req">*</span>' : '');
  if (param.enum) {
    const kindSpan = document.createElement('span');
    kindSpan.className = 'kind';
    kindSpan.textContent = 'enum';
    label.appendChild(kindSpan);
  }

  let input;
  if (isBool) {
    input = document.createElement('input');
    input.type = 'checkbox';
  } else if (param.enum) {
    input = document.createElement('select');
    for (const opt of param.enum) {
      const o = document.createElement('option');
      o.value = opt;
      o.textContent = optionLabel(opt);
      input.appendChild(o);
    }
    if (param.example !== undefined) input.value = param.example;
  } else {
    input = document.createElement('input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.spellcheck = false;
    if (param.example) input.value = param.example;
    input.placeholder = required ? '필수' : '선택';
  }
  input.id = fieldId(kind, param.name);
  input.dataset.kind = kind;
  input.dataset.name = param.name;

  if (isBool) {
    // 체크박스는 라벨 옆에 인라인
    const line = document.createElement('div');
    line.className = 'bool-line';
    line.appendChild(input);
    line.appendChild(label);
    wrap.appendChild(line);
  } else {
    wrap.appendChild(label);
    wrap.appendChild(input);
  }

  if (param.note) {
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = param.note;
    wrap.appendChild(hint);
  }
  return wrap;
}

function makeButton(text, cls, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  if (cls) b.className = cls;
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

// ---------- 입력 수집 · 실행 ----------
function collectInputs(ep) {
  const pathParams = {};
  const query = {};
  const body = {};
  for (const el of $('formArea').querySelectorAll('[data-kind]')) {
    const kind = el.dataset.kind;
    const name = el.dataset.name;
    if (kind === 'path') pathParams[name] = el.value;
    else if (kind === 'query') query[name] = el.value;
    else if (kind === 'body') body[name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  const account = ep.needsAccount ? $('accountSelect').value : '';
  return { pathParams, query, body, account, variant: state.variant };
}

async function doCall(ep, inputs, dryRun) {
  const payload = {
    id: ep.id,
    pathParams: inputs.pathParams,
    query: inputs.query,
    body: inputs.body,
    variant: inputs.variant,
    dryRun: !!dryRun,
  };
  if (inputs.account) payload.account = inputs.account;
  const { data } = await api('POST', '/tester/call', payload);
  return data;
}

function setRunning(btn, running, runningLabel) {
  if (!btn) return;
  if (running) {
    btn.dataset.label = btn.textContent;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> ${runningLabel || '호출 중…'}`;
  } else {
    btn.disabled = false;
    btn.textContent = btn.dataset.label || btn.textContent;
  }
}

// 읽기(GET): 바로 실행
async function executeRead(ep) {
  const btn = $('runBtn');
  setRunning(btn, true);
  const result = await doCall(ep, collectInputs(ep), false);
  setRunning(btn, false);
  pushHistory(ep, result);
}

// 쓰기: 미리보기(dry-run) — 전송하지 않고 보낼 요청만 확인
async function executePreview(ep) {
  const btn = $('runBtn');
  setRunning(btn, true, '미리보기…');
  const result = await doCall(ep, collectInputs(ep), true);
  setRunning(btn, false);
  pushHistory(ep, result);
}

// 쓰기: [실제 전송] — 먼저 dry-run 으로 정확히 "보낼 요청"을 받아 확인 모달에 띄운다.
async function requestRealSend(ep) {
  const btn = $('sendBtn');
  const inputs = collectInputs(ep);
  setRunning(btn, true, '확인 준비…');
  const preview = await doCall(ep, inputs, true);
  setRunning(btn, false);
  // dry-run 이 정상 미리보기가 아니면(예: 경로 파라미터 누락) 그 에러를 결과로 보여준다.
  if (!preview || !preview.dryRun) {
    pushHistory(ep, preview);
    return;
  }
  openConfirmModal(ep, inputs, preview);
}

// ---------- 확인 모달 ----------
function openConfirmModal(ep, inputs, preview) {
  modalState = { ep, inputs };
  $('confirmSummary').innerHTML = buildSummaryHtml(ep, inputs);
  $('confirmReq').textContent = requestText(preview.request);
  $('confirmModal').hidden = false;
  $('confirmSend').focus();
}

function closeModal() {
  $('confirmModal').hidden = true;
  modalState = null;
}

async function onConfirmSend() {
  if (!modalState) return;
  const { ep, inputs } = modalState;
  const btn = $('confirmSend');
  setRunning(btn, true, '전송 중…');
  const result = await doCall(ep, inputs, false);
  setRunning(btn, false);
  closeModal();
  pushHistory(ep, result);
}

function buildSummaryHtml(ep, inputs) {
  const b = inputs.body || {};
  const acct = inputs.account ? `accountSeq ${escapeHtml(inputs.account)}` : '<span class="warn-text">계좌 미선택</span>';
  const rows = [];
  if (ep.id === 'create-order') {
    const sideKo = b.side === 'BUY' ? '매수' : b.side === 'SELL' ? '매도' : b.side || '?';
    const sideCls = b.side === 'BUY' ? 'buy' : 'sell';
    let qtyPart;
    if (inputs.variant === 'amount') qtyPart = `${escapeHtml(b.orderAmount || '?')} 달러어치`;
    else qtyPart = `${escapeHtml(b.quantity || '?')}주` + (b.price ? ` @ ${escapeHtml(b.price)}` : ' (시장가)');
    rows.push(`<div class="sum-main"><span class="side ${sideCls}">${sideKo}</span> <b>${escapeHtml(b.symbol || '?')}</b> · ${escapeHtml(b.orderType || '')} · ${qtyPart}</div>`);
  } else if (ep.id === 'modify-order') {
    rows.push(`<div class="sum-main"><b>주문 정정</b> · ${escapeHtml(b.orderType || '')}${b.quantity ? ' · ' + escapeHtml(b.quantity) + '주' : ''}${b.price ? ' @ ' + escapeHtml(b.price) : ''}</div>`);
    rows.push(`<div class="sum-line">orderId: <code>${escapeHtml(inputs.pathParams.orderId || '?')}</code></div>`);
  } else if (ep.id === 'cancel-order') {
    rows.push(`<div class="sum-main"><b>주문 취소</b></div>`);
    rows.push(`<div class="sum-line">orderId: <code>${escapeHtml(inputs.pathParams.orderId || '?')}</code></div>`);
  }
  rows.push(`<div class="sum-line">계좌: ${acct}</div>`);
  return rows.join('');
}

// ---------- 결과 ----------
function pushHistory(ep, result) {
  state.history.unshift({ id: ep.id, method: ep.method, summary: ep.summary, result, ts: timeLabel() });
  if (state.history.length > MAX_HISTORY) state.history.pop();
  state.viewing = 0;
  renderResult();
}

// 특정 이력 항목 삭제 후 보고 있던 인덱스를 보정.
function deleteHistory(i) {
  state.history.splice(i, 1);
  if (state.viewing > i) state.viewing -= 1;
  else if (state.viewing === i) state.viewing = Math.min(i, state.history.length - 1);
  if (state.viewing < 0) state.viewing = 0;
  renderResult();
}

function timeLabel() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function renderResult() {
  const area = $('resultArea');
  if (state.history.length === 0) {
    area.hidden = true; // 이력이 비면 결과 영역 숨김
    return;
  }
  area.hidden = false;

  // 히스토리 탭 (각 탭 우측에 × 삭제 버튼)
  const tabs = $('historyTabs');
  tabs.innerHTML = '';
  state.history.forEach((h, i) => {
    const tab = document.createElement('div');
    tab.className = 'history-tab' + (i === state.viewing ? ' active' : '');
    const r = h.result;
    const st = r && r.dryRun ? 'DRY' : r ? r.status : '?';

    const main = document.createElement('span');
    main.className = 'tab-main';
    main.innerHTML = `<span class="st">${st}</span> ${escapeHtml(h.id)} <span class="muted">${h.ts}</span>`;
    main.addEventListener('click', () => {
      state.viewing = i;
      renderResult();
    });

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'tab-close';
    close.textContent = '×';
    close.title = '이력에서 삭제';
    close.setAttribute('aria-label', '이력에서 삭제');
    close.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteHistory(i);
    });

    tab.appendChild(main);
    tab.appendChild(close);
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

  // dry-run 배너
  if (r.dryRun) {
    const banner = document.createElement('div');
    banner.className = 'dryrun-banner';
    banner.innerHTML = '🛈 <b>dry-run 미리보기</b> — 이 요청은 전송되지 않았습니다. 아래는 [실제 전송] 시 보낼 요청입니다.';
    out.appendChild(banner);
  }

  // 헤드: 상태 + 소요시간
  const head = document.createElement('div');
  head.className = 'result-head';
  const pill = document.createElement('span');
  let cls = 'zero';
  if (r.dryRun) cls = 'dry';
  else if (r.status > 0 && r.status < 400) cls = 'ok';
  else if (r.status >= 400) cls = 'err';
  pill.className = 'status-pill ' + cls;
  pill.textContent = r.dryRun ? 'DRY-RUN (미전송)' : r.status === 0 ? 'NO RESPONSE (0)' : `HTTP ${r.status}`;
  head.appendChild(pill);
  if (!r.dryRun) {
    const tm = document.createElement('span');
    tm.className = 'time-ms';
    tm.textContent = `${r.timeMs} ms`;
    head.appendChild(tm);
  }
  out.appendChild(head);

  // 보낸 요청 (+curl 복사)
  const reqBlock = block('보낸 요청', (() => {
    const pre = document.createElement('pre');
    pre.className = 'kv';
    pre.innerHTML = requestHtml(r.request);
    return pre;
  })());
  const curlBtn = document.createElement('button');
  curlBtn.className = 'ghost copy-btn';
  curlBtn.textContent = 'curl 복사';
  curlBtn.addEventListener('click', () => {
    copy(toCurl(r.request), curlBtn, 'curl 복사');
  });
  reqBlock.querySelector('.block-title').appendChild(curlBtn);
  out.appendChild(reqBlock);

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
  const bodyBlock = block(r.dryRun ? '안내' : '응답 본문', (() => {
    const pre = document.createElement('pre');
    pre.innerHTML = jsonHtml(r.body);
    return pre;
  })());
  if (!r.dryRun) {
    const copyBtn = document.createElement('button');
    copyBtn.className = 'ghost copy-btn';
    copyBtn.textContent = '본문 복사';
    copyBtn.addEventListener('click', () => {
      copy(JSON.stringify(r.body, null, 2), copyBtn, '본문 복사');
    });
    bodyBlock.querySelector('.block-title').appendChild(copyBtn);
  }
  out.appendChild(bodyBlock);
}

// 보낸 요청을 색입힌 HTML 로
function requestHtml(req) {
  const verb = `<span class="verb ${req.method === 'POST' ? 'post' : 'get'}">${escapeHtml(req.method)}</span>`;
  let s = `${verb} ${escapeHtml(req.url)}\n`;
  const headers = req.headers || {};
  if (Object.keys(headers).length) {
    s += `<span class="k">headers:</span>\n`;
    s += Object.entries(headers)
      .map(([k, v]) => `  <span class="k">${escapeHtml(k)}:</span> ${escapeHtml(v)}`)
      .join('\n');
  }
  if (req.method === 'POST') {
    s += `\n<span class="k">body:</span>\n${jsonHtml(req.body ?? {})}`;
  }
  return s;
}

// 모달·확인용 평문 요청 텍스트
function requestText(req) {
  let s = `${req.method} ${req.url}\n`;
  for (const [k, v] of Object.entries(req.headers || {})) s += `${k}: ${v}\n`;
  if (req.method === 'POST') s += `\n${JSON.stringify(req.body ?? {}, null, 2)}`;
  return s;
}

function toCurl(req) {
  const lines = [`curl -X ${req.method} '${req.url}'`];
  for (const [k, v] of Object.entries(req.headers || {})) {
    // 실제 access token 은 서버 메모리에만 있어 노출되지 않는다. 플레이스홀더로 둔다.
    const val = k.toLowerCase() === 'authorization' ? 'Bearer $ACCESS_TOKEN' : v;
    lines.push(`  -H '${k}: ${val}'`);
  }
  if (req.method === 'POST') lines.push(`  -d '${JSON.stringify(req.body ?? {})}'`);
  return lines.join(' \\\n');
}

function copy(text, btn, restore) {
  navigator.clipboard.writeText(text).then(() => {
    btn.textContent = '복사됨!';
    setTimeout(() => (btn.textContent = restore), 1200);
  });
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

// ---------- 테마 ----------
function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}
function applyTheme(theme) {
  if (theme === 'dark') document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme; // 라이트 = 기본(속성 없음)
  try {
    localStorage.setItem('tester-theme', theme);
  } catch (e) {
    /* localStorage 불가 환경 무시 */
  }
  const btn = $('themeToggle');
  if (btn) btn.textContent = theme === 'dark' ? '☾ 다크' : '☀ 라이트';
}
function toggleTheme() {
  applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
}

// ---------- 인증 · 토큰 · 계좌 ----------
function updateAccountWarn() {
  const el = document.querySelector('.acct-warn');
  if (!el) return;
  const sel = $('accountSelect').value;
  el.textContent = sel
    ? `계좌 헤더: accountSeq=${sel}`
    : '계좌 미선택 — X-Tossinvest-Account 없이 호출됩니다(토스가 400 account-header-required 를 줄 수 있음).';
  el.classList.toggle('ok', !!sel);
}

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
  updateAccountWarn();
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
