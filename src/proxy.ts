// proxy.ts — generic GET 실행기 (api-tester.md#5)
// 레지스트리 id 하나로 토스 GET 을 실행하고, 응답을 "가공 없이 그대로" CallResult 로 반환한다.
// 재시도는 토큰 만료(401) 1회뿐 — 나머지 4xx/5xx 는 원본 보존을 위해 그대로 돌려준다(api-tester.md#3).

import { findEndpoint, type EndpointMeta } from './endpoints.js';
import { TokenManager, TokenIssueError } from './token.js';

const REQUEST_TIMEOUT_MS = 5000; // 조회 기준 타임아웃(toss-client.md#7)
const ACCOUNT_HEADER = 'X-Tossinvest-Account';

export interface CallRequestInput {
  id: string;
  pathParams?: Record<string, string>;
  query?: Record<string, string>;
  /** needsAccount 엔드포인트에 붙일 accountSeq. 미선택이면 헤더를 생략(토스가 400 을 주는 동작 확인용). */
  account?: string | number;
}

export interface CallResult {
  status: number; // 토스 HTTP 상태 (타임아웃/네트워크/로컬오류는 0)
  timeMs: number; // 요청→응답 소요
  request: {
    method: 'GET';
    url: string; // 완성된 full URL
    headers: Record<string, string>; // Authorization 은 "Bearer ***" 로 마스킹
  };
  responseHeaders: Record<string, string>; // 특히 X-RateLimit-*, X-Request-Id
  body: unknown; // 성공 envelope {result} 또는 에러 {error} 그대로
  ok: boolean; // status < 400 && status > 0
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

function headersToObject(h: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  h.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

function localError(url: string, displayHeaders: Record<string, string>, code: string, message: string): CallResult {
  return {
    status: 0,
    timeMs: 0,
    request: { method: 'GET', url, headers: displayHeaders },
    responseHeaders: {},
    body: { error: { code, message } },
    ok: false,
  };
}

/**
 * 레지스트리 id 로 토스 GET 을 실행한다.
 * @param tokenManager 자격증명 미입력이면 null — 그 경우 no-credentials 결과를 반환.
 */
export async function executeCall(
  baseUrl: string,
  tokenManager: TokenManager | null,
  input: CallRequestInput,
): Promise<CallResult> {
  const ep = findEndpoint(input.id);
  const pathParams = input.pathParams ?? {};
  const query = input.query ?? {};

  // url 은 에러 표시에도 쓰이므로 먼저 만든다(ep 가 없으면 빈 문자열).
  const url = ep ? buildUrl(baseUrl, ep, pathParams, query) : '';

  if (!ep) {
    return localError('', {}, 'unknown-endpoint', `알 수 없는 엔드포인트 id: ${input.id}`);
  }

  // 경로 파라미터는 URL 구조상 필수 — 비어 있으면 토스로 보내봐야 의미가 없으므로 로컬 가드.
  for (const p of ep.pathParams) {
    if (!(pathParams[p.name] ?? '').trim()) {
      return localError(url, {}, 'missing-path-param', `경로 파라미터 '${p.name}' 가 필요합니다`);
    }
  }

  if (!tokenManager) {
    return localError(
      url,
      {},
      'no-credentials',
      '자격증명이 없습니다. .env(TOSS_CLIENT_ID/SECRET) 또는 인증 영역에서 입력하세요.',
    );
  }

  // 계좌 헤더: needsAccount 이고 account 가 주어졌을 때만 첨부.
  // 미선택 시 일부러 생략 → 토스가 400 account-header-required 를 주는 동작을 그대로 확인(api-tester.md#5).
  const accountHeader =
    ep.needsAccount && input.account !== undefined && String(input.account).trim() !== ''
      ? String(input.account).trim()
      : null;

  let token: string;
  try {
    token = await tokenManager.getToken();
  } catch (err) {
    if (err instanceof TokenIssueError) {
      return localError(url, {}, 'token-issue-failed', err.message);
    }
    return localError(url, {}, 'token-issue-failed', err instanceof Error ? err.message : String(err));
  }

  // 실제 전송 헤더와 표시용(마스킹) 헤더를 분리한다.
  const sendHeaders: Record<string, string> = { Authorization: `Bearer ${token}` };
  const displayHeaders: Record<string, string> = { Authorization: 'Bearer ***' };
  if (accountHeader) {
    sendHeaders[ACCOUNT_HEADER] = accountHeader;
    displayHeaders[ACCOUNT_HEADER] = accountHeader; // accountSeq 는 비밀이 아니므로 그대로 표시
  }

  // 1차 호출. 401 expired/invalid 면 토큰 1회 재발급 후 그 호출만 1회 재시도(api-tester.md#5).
  let result = await sendOnce(url, sendHeaders, displayHeaders);
  if (result.status === 401 && isExpiredOrInvalid(result.body)) {
    tokenManager.invalidate();
    try {
      const fresh = await tokenManager.getToken(true);
      sendHeaders.Authorization = `Bearer ${fresh}`;
      result = await sendOnce(url, sendHeaders, displayHeaders);
    } catch (err) {
      return localError(url, displayHeaders, 'token-issue-failed', err instanceof Error ? err.message : String(err));
    }
  }
  return result;
}

function isExpiredOrInvalid(body: unknown): boolean {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return code === 'expired-token' || code === 'invalid-token';
}

async function sendOnce(
  url: string,
  sendHeaders: Record<string, string>,
  displayHeaders: Record<string, string>,
): Promise<CallResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const startedAt = Date.now();
  try {
    const res = await fetch(url, { method: 'GET', headers: sendHeaders, signal: controller.signal });
    const timeMs = Date.now() - startedAt;

    const text = await res.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      /* JSON 이 아니면 원문 텍스트 그대로 보존 */
    }

    return {
      status: res.status,
      timeMs,
      request: { method: 'GET', url, headers: displayHeaders },
      responseHeaders: headersToObject(res.headers),
      body,
      ok: res.ok,
    };
  } catch (err) {
    const timeMs = Date.now() - startedAt;
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    return {
      status: 0,
      timeMs,
      request: { method: 'GET', url, headers: displayHeaders },
      responseHeaders: {},
      body: {
        error: {
          code: isTimeout ? 'timeout' : 'network-error',
          message: isTimeout ? `요청이 ${REQUEST_TIMEOUT_MS}ms 안에 끝나지 않음` : err instanceof Error ? err.message : String(err),
        },
      },
      ok: false,
    };
  } finally {
    clearTimeout(timer);
  }
}
