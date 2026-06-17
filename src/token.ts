// token.ts — 테스터 전용 자급식 TokenManager
// 설계: api-tester.md#3 는 src/shared/toss/token.ts(TokenManager) 재사용을 명시하나,
// 그 코드는 아직 설계만 있고 구현이 없다(이 저장소는 설계 전용). 사용자가 "독립 실행형 도구"를
// 선택했으므로, toss-client.md#6 의 토큰 로직을 자격증명 주입형으로 이 파일에 자족 구현한다.
// 프로덕션 TossClient 가 구현되면 이 파일은 그 TokenManager 로 교체할 수 있다.
//
// 토큰은 메모리에만 보관한다(DB·파일 저장 금지 — toss-client.md#6).

const TOKEN_REQUEST_TIMEOUT_MS = 5000;
const SAFETY_MARGIN_MS = 60_000; // 만료 60초 전부터는 만료로 간주(toss-client.md#6)

export interface TokenStatus {
  valid: boolean;
  expiresInSec: number;
}

/** 토큰 발급 자체가 실패했을 때(자격증명 오류 등) 던지는 오류. */
export class TokenIssueError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
    this.name = 'TokenIssueError';
  }
}

interface RawTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

export class TokenManager {
  private accessToken: string | null = null;
  private expiresAt = 0; // epoch ms. 안전 마진이 이미 반영된 값.
  private inflight: Promise<string> | null = null;

  constructor(
    private readonly baseUrl: string,
    private readonly clientId: string,
    private readonly clientSecret: string,
  ) {}

  /** 유효 토큰을 반환. 없거나 만료(마진 포함)면 발급한다. force=true 면 무조건 재발급. */
  async getToken(force = false): Promise<string> {
    if (!force && this.accessToken && Date.now() < this.expiresAt) {
      return this.accessToken;
    }
    return this.issue();
  }

  /** 동시 요청이 몰려도 발급은 in-flight promise 공유로 1회만 수행(toss-client.md#6). */
  private issue(): Promise<string> {
    if (this.inflight) return this.inflight;
    this.inflight = this.requestToken().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  /** 401 expired/invalid 수신 시 호출: 토큰 폐기 후 다음 getToken 이 재발급하도록. */
  invalidate(): void {
    this.accessToken = null;
    this.expiresAt = 0;
  }

  status(): TokenStatus {
    const valid = !!this.accessToken && Date.now() < this.expiresAt;
    return {
      valid,
      expiresInSec: valid ? Math.max(0, Math.floor((this.expiresAt - Date.now()) / 1000)) : 0,
    };
  }

  private async requestToken(): Promise<string> {
    const url = `${this.baseUrl}/oauth2/token`;
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.clientId,
      client_secret: this.clientSecret,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TOKEN_REQUEST_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: controller.signal,
      });
    } catch (err) {
      const reason = err instanceof Error && err.name === 'AbortError' ? 'timeout' : 'network-error';
      throw new TokenIssueError(`토큰 발급 ${reason}`, 0, { error: { code: reason } });
    } finally {
      clearTimeout(timer);
    }

    const raw = await res.text();
    let parsed: unknown = raw;
    try {
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      /* keep raw text */
    }

    if (!res.ok) {
      // 자격증명 오류 등. 본문은 그대로 전파하되 secret 은 절대 포함하지 않는다.
      throw new TokenIssueError(`토큰 발급 실패 (HTTP ${res.status})`, res.status, parsed);
    }

    const data = parsed as RawTokenResponse;
    if (!data || typeof data.access_token !== 'string' || typeof data.expires_in !== 'number') {
      throw new TokenIssueError('토큰 응답 형식이 예상과 다름', res.status, parsed);
    }

    this.accessToken = data.access_token;
    this.expiresAt = Date.now() + data.expires_in * 1000 - SAFETY_MARGIN_MS;
    return this.accessToken;
  }
}
