# toss-api-tester

토스증권 Open API 를 **브라우저에서 직접 눌러보고 응답을 그대로 확인**하는 로컬 개발 도구.
자격증명만 넣으면 **17개 GET(읽기) + 3개 POST(주문 쓰기)** 엔드포인트를 버튼으로 호출하고,
상태코드·소요시간·보낸 요청·응답 헤더·본문 JSON 을 가공 없이 보여준다.

주문(쓰기)은 **실제 체결**되므로 기본이 **dry-run 미리보기**(전송 안 함)이고, `[실제 전송]` 은
주문 내용 확인 모달을 거친 뒤에만 호출된다.

## 빠른 시작

```bash
npm install

# 자격증명 주입 방법 2가지 (둘 중 하나)
#  1) .env 파일:  cp .env.example .env  후 TOSS_CLIENT_ID / TOSS_CLIENT_SECRET 채우기
#  2) 실행 후 브라우저 UI 상단 "인증 영역" 에서 직접 입력
npm start                 # tsc 빌드 후 http://127.0.0.1:8789 실행
```

브라우저에서 <http://127.0.0.1:8789> 접속.

`client_id` / `client_secret` 은 토스증권 WTS → 설정 → Open API 에서 발급한다.

## 사용법

1. **인증** — client_id/secret 저장 → 토큰 상태가 "유효"로 바뀐다(토큰은 자동 발급·갱신, 직접 만질 필요 없음).
2. **계좌** — `[계좌 불러오기]` 로 accountSeq 드롭다운을 채운다. 계좌 배지(`계좌`)가 붙은 엔드포인트는
   선택한 accountSeq 가 `X-Tossinvest-Account` 헤더로 전달된다. 미선택 시 헤더 없이 호출되어 토스가
   `400 account-header-required` 를 주는 동작을 그대로 확인할 수 있다.
3. **읽기(GET) 호출** — 왼쪽에서 엔드포인트 선택 → 파라미터 입력 → `[GET 실행]`. 결과 패널에 원본 응답이 뜬다.
   직전 호출 10건은 메모리에 탭으로 남는다(영속 저장 없음).
4. **주문(POST) 호출** — `Order · 쓰기` 그룹의 `create-order`·`modify-order`·`cancel-order`.
   `create-order` 는 상단에서 **주문 방식**(수량 기반 / 금액 기반 US MARKET 전용)을 고르면 해당 바디 필드만 나온다.
   - `[요청 미리보기 (dry-run)]` — 전송하지 않고 "보낼 요청"(URL·헤더·바디)만 보여준다. 안전하게 모양을 확인하는 용도.
   - `[실제 전송]` — 주문 요약·요청을 띄우는 **확인 모달**을 거친 뒤 실제 호출한다. **실제 체결되니 주의.**

부가 기능: 좌측 상단 **검색창**(`/` 로 포커스)으로 엔드포인트 필터, 결과의 **`curl 복사`**, 단축키
**`Ctrl/⌘+Enter`**(읽기=실행 / 쓰기=미리보기) · **`Esc`**(모달 닫기).

## 구조

```
src/
├─ main.ts        Express 부트스트랩, 127.0.0.1:TESTER_PORT, .env 로더, /tester/* 라우트
├─ endpoints.ts   레지스트리 (단일 소스 — 폼 생성·요청 빌드가 모두 이걸 읽음): GET 17 + POST 3
├─ token.ts       자급식 OAuth2 Client Credentials TokenManager (메모리 보관)
├─ proxy.ts       generic GET/POST 실행기 (URL·바디 빌드·계좌헤더·타임아웃·401 1회 재시도·dry-run)
└─ public/        index.html · app.js · style.css (빌드 없는 정적 단일 페이지)
```

기술: Node.js 22 + TypeScript 5 (ESM/NodeNext), Express 4, Node 내장 `fetch` + `AbortController`.
런타임 의존성은 `express` 하나뿐.

## 다루는 엔드포인트 (17 GET + 3 POST)

| 카테고리 | 엔드포인트 |
|----------|-----------|
| Account | `accounts` |
| Asset | `holdings`(계좌) |
| MarketData | `prices` · `orderbook` · `trades` · `price-limits` · `candles` |
| StockInfo | `stocks` · `stock-warnings` |
| MarketInfo | `exchange-rate` · `market-calendar-KR` · `market-calendar-US` |
| OrderHistory | `orders`(계좌) · `order-detail`(계좌) |
| OrderInfo | `buying-power`(계좌) · `sellable-quantity`(계좌) · `commissions`(계좌) |
| **Order · 쓰기** | **`create-order`(계좌) · `modify-order`(계좌) · `cancel-order`(계좌)** |

알아둘 동작(스펙 근거):
- `orders status=CLOSED` 는 현재 `400 closed-not-supported` 를 반환한다 — 그 동작 확인이 목적이라 그대로 보여준다.
- `commissions` 는 스펙상 쿼리 파라미터가 없다(계좌 헤더만 필요).
- `create-order` 바디는 `quantity`(수량)·`orderAmount`(금액, US MARKET 전용) 중 **정확히 하나**만 쓴다. 1억원↑ 주문은
  `confirmHighValueOrder=true` 가 필요하고, `clientOrderId` 는 멱등성 키(중복 전송 방지)다.
- POST 3종은 OpenAPI 스펙(`createOrder`/`modifyOrder`/`cancelOrder`)에서 그대로 추출했다.

## 환경변수 (`.env`)

| 키 | 기본값 | 의미 |
|----|--------|------|
| `TESTER_PORT` | `8789` | 리슨 포트 (127.0.0.1 전용) |
| `TOSS_CLIENT_ID` | (없음) | Open API client_id (미설정 시 UI 입력) |
| `TOSS_CLIENT_SECRET` | (없음) | client_secret |
| `TOSS_API_BASE_URL` | `https://openapi.tossinvest.com` | REST base URL |

## 보안

- `127.0.0.1` 바인딩만 — 외부 노출 안 됨. 로그인 없음(로컬·단일 사용자 전제).
- `client_secret` 은 서버 메모리/`.env` 에만 둔다. 브라우저로 되돌려주지 않으며 응답·로그에도 기록하지 않는다.
- 응답·`curl 복사` 에 표시되는 `Authorization` 헤더는 `Bearer ***`(curl 은 `Bearer $ACCESS_TOKEN`)로 마스킹된다 — 실제 토큰은 노출되지 않는다.
- **주문(POST)은 실제 체결된다.** 라이브 키 사용 시 `create-order` 등이 실거래를 일으키므로, 기본 dry-run·확인 모달을
  거치도록 설계했다. 그래도 `[실제 전송]`·확인은 사용자 책임이다. 타임아웃(`status 0`)이 떠도 주문은 체결됐을 수 있으니
  `orders`/`order-detail` 로 확인할 것.
- 외부로 포트를 열어야 한다면 그 전에 인증을 먼저 도입할 것.
