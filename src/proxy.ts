// proxy.ts — generic GET/POST 실행기 (api-tester.md#5)
// 레지스트리 id 하나로 토스 호출을 실행하고, 응답을 "가공 없이 그대로" CallResult 로 반환한다.
// 재시도는 토큰 만료(401) 1회뿐 — 나머지 4xx/5xx 는 원본 보존을 위해 그대로 돌려준다(api-tester.md#3).
//
// 쓰기(POST 주문)는 실제 체결되므로 dryRun=true 면 네트워크를 타지 않고 "보낼 요청"만 구성해 반환한다.

import { findEndpoint, type EndpointMeta } from './endpoints.js';
import { TokenManager, TokenIssueError } from './token.js';

const READ_TIMEOUT_MS = 5000; // 조회 기준 타임아웃(toss-client.md#7)
const WRITE_TIMEOUT_MS = 10000; // 주문(쓰기)은 타임아웃 오인을 줄이려 조금 길게
const ACCOUNT_HEADER = 'X-Tossinvest-Account';

export type HttpMethod = 'GET' | 'POST';

export interface CallRequestInput {
  id: string;
  pathParams?: Record<string, string>;
  query?: Record<string, string>;
  /** POST 바디 원본 입력(필드명→값). 빈 값은 빌드 시 제외된다. */
  body?: Record<string, unknown>;
  /** oneOf 바디에서 선택된 variant id (예: createOrder 의 quantity/amount). */
  variant?: string;
  /** needsAccount 엔드포인트에 붙일 accountSeq. 미선택이면 헤더를 생략(토스가 400 을 주는 동작 확인용). */
  account?: string | number;
  /** true 면 실제 전송하지 않고 "보낼 요청"만 구성해 반환(주문 미리보기). */
  dryRun?: boolean;
}

export interface CallResult {
  status: number; // 토스 HTTP 상태 (타임아웃/네트워크/로컬오류/dry-run 은 0)
  timeMs: number; // 요청→응답 소요
  request: {
    method: HttpMethod;
    url: string; // 완성된 full URL
    headers: Record<string, string>; // Authorization 은 "Bearer ***" 로 마스킹
    body?: unknown; // POST 일 때 실제로 보낸(또는 dry-run 으로 보낼) JSON 바디
  };
  responseHeaders: Record<string, string>; // 특히 X-RateLimit-*, X-Request-Id
  body: unknown; // 성공 envelope {result} 또는 에러 {error} 그대로
  ok: boolean; // status < 400 && status > 0
  /** true 면 전송되지 않은 미리보기 결과(dry-run). */
  dryRun?: boolean;
}

/** {symbol}/{orderId} 치환 + 빈 값 제외 쿼리스트링으로 full URL 을 만든다. */
export function buildUrl(
  baseUrl: string,
  ep: EndpointMeta,
  pathParams: Record<string, string>,
  query: Record<string, string>,
): string {
  let path = ep.path;
  for (const p of ep.pathParams) {
    const v = (pathParams[p.name] ?? '').trim();
    path = path.replace(`{${p.name}}`, encodeURIComponent(v));
  }
  const search = new URLSearchParams();
  for (const q of ep.query) {
    const v = (query[q.name] ?? '').trim();
    if (v !== '') search.append(q.name, v); // 빈/미입력 키는 제외(api-tester.md#5)
  }
  const qs = search.toString();
  return `${baseUrl}${path}${qs ? `?${qs}` : ''}`;
}

/**
 * POST 바디를 레지스트리 정의대로 구성한다.
 * - 선택된 variant 에 속하지 않는 필드는 제외(예: 수량기반 선택 시 orderAmount 제외).
 * - boolean 필드는 true 일 때만 포함(서버 기본 false).
 * - 그 외는 비어 있지 않을 때만 포함(스펙상 quantity/price 등도 문자열로 전송).
 */
export function buildBody(
  ep: EndpointMeta,
  bodyInput: Record<string, unknown>,
  variant?: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of ep.body ?? []) {
    if (f.variants && variant && !f.variants.includes(variant)) continue;
    const raw = bodyInput[f.name];
    if (f.type === 'boolean') {
      if (raw === true || raw === 'true') out[f.name] = true;
      continue;
    }
    const v = raw === undefined || raw === null ? '' : String(raw).trim();
    if (v !== '') out[f.name] = v;
  }
  return out;
}

function headersToObject(h: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  h.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

function localError(
  method: HttpMethod,
  url: string,
  displayHeaders: Record<string, string>,
  code: string,
  message: string,
  body?: unknown,
): CallResult {
  return {
    status: 0,
    timeMs: 0,
    request: { method, url, headers: displayHeaders, body },
    responseHeaders: {},
    body: { error: { code, message } },
    ok: false,
  };
}

/**
 * 레지스트리 id 로 토스 호출(GET/POST)을 실행한다.
 * @param tokenManager 자격증명 미입력이면 null — 그 경우 no-credentials 결과를 반환(dry-run 은 예외).
 */
export async function executeCall(
  baseUrl: string,
  tokenManager: TokenManager | null,
  input: CallRequestInput,
): Promise<CallResult> {
  const ep = findEndpoint(input.id);
  const pathParams = input.pathParams ?? {};
  const query = input.query ?? {};
  const bodyInput = input.body ?? {};

  if (!ep) {
    return localError('GET', '', {}, 'unknown-endpoint', `알 수 없는 엔드포인트 id: ${input.id}`);
  }

  const method = ep.method;
  // url 은 에러 표시에도 쓰이므로 먼저 만든다.
  const url = buildUrl(baseUrl, ep, pathParams, query);
  const body = method === 'POST' ? buildBody(ep, bodyInput, input.variant) : undefined;

  // 경로 파라미터는 URL 구조상 필수 — 비어 있으면 토스로 보내봐야 의미가 없으므로 로컬 가드.
  for (const p of ep.pathParams) {
    if (!(pathParams[p.name] ?? '').trim()) {
      return localError(method, url, {}, 'missing-path-param', `경로 파라미터 '${p.name}' 가 필요합니다`, body);
    }
  }

  // 계좌 헤더: needsAccount 이고 account 가 주어졌을 때만 첨부.
  // 미선택 시 일부러 생략 → 토스가 400 account-header-required 를 주는 동작을 그대로 확인(api-tester.md#5).
  const accountHeader =
    ep.needsAccount && input.account !== undefined && String(input.account).trim() !== ''
      ? String(input.account).trim()
      : null;

  // 표시용(마스킹) 헤더 — dry-run·실전송 양쪽에서 동일하게 보여준다.
  const displayHeaders: Record<string, string> = { Authorization: 'Bearer ***' };
  if (accountHeader) displayHeaders[ACCOUNT_HEADER] = accountHeader; // accountSeq 는 비밀이 아님
  if (method === 'POST') displayHeaders['Content-Type'] = 'application/json';

  // dry-run: 네트워크를 타지 않고 "보낼 요청"만 구성해 반환(주문 미리보기). 토큰도 발급하지 않는다.
  if (input.dryRun) {
    return {
      status: 0,
      timeMs: 0,
      request: { method, url, headers: displayHeaders, body },
      responseHeaders: {},
      body: { note: 'dry-run — 이 요청은 전송되지 않았습니다. [실제 전송] 으로 실제 호출하세요.' },
      ok: false,
      dryRun: true,
    };
  }

  if (!tokenManager) {
    return localError(
      method,
      url,
      {},
      'no-credentials',
      '자격증명이 없습니다. .env(TOSS_CLIENT_ID/SECRET) 또는 인증 영역에서 입력하세요.',
      body,
    );
  }

  let token: string;
  try {
    token = await tokenManager.getToken();
  } catch (err) {
    if (err instanceof TokenIssueError) {
      return localError(method, url, {}, 'token-issue-failed', err.message, body);
    }
    return localError(method, url, {}, 'token-issue-failed', err instanceof Error ? err.message : String(err), body);
  }

  // 실제 전송 헤더(마스킹 안 됨)를 만든다.
  const sendHeaders: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (accountHeader) sendHeaders[ACCOUNT_HEADER] = accountHeader;
  if (method === 'POST') sendHeaders['Content-Type'] = 'application/json';

  const timeoutMs = ep.write ? WRITE_TIMEOUT_MS : READ_TIMEOUT_MS;

  // 1차 호출. 401 expired/invalid 면 토큰 1회 재발급 후 그 호출만 1회 재시도(api-tester.md#5).
  // (401 은 요청이 처리되지 않았다는 의미이므로 POST 재시도도 안전하다.)
  let result = await sendOnce(method, url, sendHeaders, displayHeaders, body, timeoutMs);
  if (result.status === 401 && isExpiredOrInvalid(result.body)) {
    tokenManager.invalidate();
    try {
      const fresh = await tokenManager.getToken(true);
      sendHeaders.Authorization = `Bearer ${fresh}`;
      result = await sendOnce(method, url, sendHeaders, displayHeaders, body, timeoutMs);
    } catch (err) {
      return localError(method, url, displayHeaders, 'token-issue-failed', err instanceof Error ? err.message : String(err), body);
    }
  }
  return result;
}

function isExpiredOrInvalid(body: unknown): boolean {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return code === 'expired-token' || code === 'invalid-token';
}

async function sendOnce(
  method: HttpMethod,
  url: string,
  sendHeaders: Record<string, string>,
  displayHeaders: Record<string, string>,
  body: Record<string, unknown> | undefined,
  timeoutMs: number,
): Promise<CallResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const init: RequestInit = { method, headers: sendHeaders, signal: controller.signal };
    if (method === 'POST') init.body = JSON.stringify(body ?? {});
    const res = await fetch(url, init);
    const timeMs = Date.now() - startedAt;

    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* JSON 이 아니면 원문 텍스트 그대로 보존 */
    }

    return {
      status: res.status,
      timeMs,
      request: { method, url, headers: displayHeaders, body },
      responseHeaders: headersToObject(res.headers),
      body: parsed,
      ok: res.ok,
    };
  } catch (err) {
    const timeMs = Date.now() - startedAt;
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    return {
      status: 0,
      timeMs,
      request: { method, url, headers: displayHeaders, body },
      responseHeaders: {},
      body: {
        error: {
          code: isTimeout ? 'timeout' : 'network-error',
          message: isTimeout
            ? `요청이 ${timeoutMs}ms 안에 끝나지 않음 (주문은 타임아웃이어도 체결됐을 수 있음 — 주문 목록으로 확인)`
            : err instanceof Error ? err.message : String(err),
        },
      },
      ok: false,
    };
  } finally {
    clearTimeout(timer);
  }
}
