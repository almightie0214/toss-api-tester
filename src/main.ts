// main.ts — 테스터 백엔드 부트스트랩 (api-tester.md#2,#5)
// 127.0.0.1:TESTER_PORT 만 리슨하는 로컬 전용·무인증 개발 도구.
// 자체 HTTP API(/tester/*)로 브라우저 UI 를 받치고, 토스 GET/POST 호출은 proxy.executeCall 로 위임한다.

import express, { type Request, type Response } from 'express';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import { ENDPOINTS } from './endpoints.js';
import { TokenManager } from './token.js';
import { executeCall, type CallRequestInput } from './proxy.js';

// ---- .env 로더 (의존성 0개. dotenv 미사용 — 독립 실행형 도구 유지) ----
function loadDotEnv(path: string): void {
  if (!existsSync(path)) return;
  const text = readFileSync(path, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    // 셸에 빈 값으로 선언된 변수(예: TOSS_CLIENT_ID=)가 .env 값을 가리지 않도록 빈 문자열도 미설정으로 취급.
    const existing = process.env[key];
    if (key && (existing === undefined || existing === '')) process.env[key] = val;
  }
}

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, '..'); // dist → 프로젝트 루트
loadDotEnv(resolve(projectRoot, '.env'));

// ---- 설정 ----
const PORT = Number(process.env.TESTER_PORT ?? 8789);
const BASE_URL = process.env.TOSS_API_BASE_URL ?? 'https://openapi.tossinvest.com';
const HOST = '127.0.0.1';

// public/ 은 tsc 가 복사하지 않으므로 소스 경로에서 서빙한다.
const publicDir = [
  resolve(here, '../src/public'), // 컴파일 실행: dist/main.js 기준
  resolve(here, 'public'), // 혹시 동일 위치에 있을 경우
  resolve(projectRoot, 'src/public'),
].find((p) => existsSync(p));

// ---- 자격증명: secret 은 서버 메모리에만. 응답·로그에 절대 미포함(api-tester.md#7) ----
let tokenManager: TokenManager | null = null;
function setCredentials(clientId: string, clientSecret: string): void {
  tokenManager = new TokenManager(BASE_URL, clientId, clientSecret);
}
if (process.env.TOSS_CLIENT_ID && process.env.TOSS_CLIENT_SECRET) {
  setCredentials(process.env.TOSS_CLIENT_ID, process.env.TOSS_CLIENT_SECRET);
}

const app = express();
app.use(express.json());

// 1) 자격증명 주입 (UI 입력). secret 은 받기만 하고 되돌려주지 않는다.
app.post('/tester/credentials', (req: Request, res: Response) => {
  const { clientId, clientSecret } = (req.body ?? {}) as { clientId?: string; clientSecret?: string };
  if (!clientId || !clientSecret) {
    res.status(400).json({ ok: false, error: 'clientId 와 clientSecret 가 모두 필요합니다' });
    return;
  }
  setCredentials(String(clientId), String(clientSecret));
  res.json({ ok: true });
});

// 2) 토큰 상태 (없으면 발급 시도)
app.get('/tester/token', async (_req: Request, res: Response) => {
  if (!tokenManager) {
    res.json({ valid: false, expiresInSec: 0, error: '자격증명 없음' });
    return;
  }
  try {
    await tokenManager.getToken();
    res.json(tokenManager.status());
  } catch (err) {
    res.json({ valid: false, expiresInSec: 0, error: err instanceof Error ? err.message : String(err) });
  }
});

// 3) 레지스트리 (프런트 폼 생성용)
app.get('/tester/registry', (_req: Request, res: Response) => {
  res.json({ endpoints: ENDPOINTS });
});

// 4) 계좌 목록 (드롭다운용) — accounts 호출 결과에서 accountSeq 추출
app.get('/tester/accounts', async (_req: Request, res: Response) => {
  if (!tokenManager) {
    res.status(400).json({ accounts: [], error: '자격증명 없음' });
    return;
  }
  const result = await executeCall(BASE_URL, tokenManager, { id: 'accounts' });
  if (!result.ok) {
    res.status(200).json({ accounts: [], error: `계좌 조회 실패 (status ${result.status})`, detail: result.body });
    return;
  }
  // 성공 envelope: { result: Account[] }. 방어적으로 result 가 없으면 body 자체를 본다.
  const payload = (result.body as { result?: unknown } | null)?.result ?? result.body;
  const accounts = Array.isArray(payload) ? payload : [];
  res.json({ accounts });
});

// 5) 핵심: 레지스트리 id 로 토스 GET/POST 실행. Toss 가 에러를 줘도 그 내용을 200 으로 감싸 전달한다.
//    input.dryRun=true 면 실제 전송 없이 "보낼 요청"만 구성해 돌려준다(주문 미리보기).
app.post('/tester/call', async (req: Request, res: Response) => {
  const input = (req.body ?? {}) as CallRequestInput;
  if (!input.id) {
    res.status(400).json({ error: 'id 가 필요합니다' });
    return;
  }
  const result = await executeCall(BASE_URL, tokenManager, input);
  res.json(result);
});

// 정적 UI
if (publicDir) {
  app.use(express.static(publicDir));
} else {
  console.warn('[tester] public 디렉토리를 찾지 못했습니다. UI 가 제공되지 않습니다.');
}

app.listen(PORT, HOST, () => {
  console.log(`[tester] http://${HOST}:${PORT} 에서 실행 중`);
  console.log(`[tester] base URL: ${BASE_URL}`);
  console.log(`[tester] 자격증명: ${tokenManager ? '환경변수(.env 포함)에서 로드됨' : '미설정 (UI 인증 영역에서 입력)'}`);
});
