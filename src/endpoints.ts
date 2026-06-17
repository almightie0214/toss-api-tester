// endpoints.ts — 17개 GET 엔드포인트 레지스트리 (단일 소스)
// 설계: .fable-loop/design/api-tester.md#4
// 근거 스펙: reference/openapi.json (파라미터 이름·필수여부·enum 은 스펙에서 직접 대조).
//
// 프런트 폼 자동 생성(public/app.js)과 백엔드 라우팅(proxy.ts)이 모두 이 배열만 읽는다.
// 핸들러를 17벌 손으로 짜지 않는 이유: 문서·코드 명칭 불일치가 이 프로젝트 최다 실수이기 때문.

export type Category =
  | 'Account'
  | 'Asset'
  | 'MarketData'
  | 'StockInfo'
  | 'MarketInfo'
  | 'OrderHistory'
  | 'OrderInfo';

export interface QueryParam {
  name: string;
  required: boolean;
  /** 폼 기본 입력값(클릭 한 번으로 실행해볼 수 있게). */
  example?: string;
  /** 값이 정해진 경우 select 로 렌더링. */
  enum?: string[];
  /** 폼에 회색으로 표시되는 도움말. */
  note?: string;
}

export interface PathParam {
  name: string;
  example?: string;
  note?: string;
}

export interface EndpointMeta {
  id: string;
  category: Category;
  method: 'GET';
  /** {orderId}/{symbol} 같은 치환 토큰을 포함한 경로. */
  path: string;
  summary: string;
  query: QueryParam[];
  pathParams: PathParam[];
  /** true 면 X-Tossinvest-Account 헤더(선택 계좌의 accountSeq)가 필요. */
  needsAccount: boolean;
  /** 표시용 rate limit 그룹 (테스터는 클라이언트측 rate limit 미적용 — api-tester.md#7). */
  rateGroup: string;
  /** 엔드포인트별 함정·주의 (스펙 근거). */
  note?: string;
}

const SYMBOL = '005930'; // 삼성전자 — 예시용 KR 심볼
const SYMBOLS = '005930,000660'; // 삼성전자, SK하이닉스

export const ENDPOINTS: EndpointMeta[] = [
  // ---- Account ----
  {
    id: 'accounts',
    category: 'Account',
    method: 'GET',
    path: '/api/v1/accounts',
    summary: '계좌 목록 조회',
    query: [],
    pathParams: [],
    needsAccount: false, // 이 호출로 accountSeq 를 얻으므로 계좌 헤더 불필요
    rateGroup: 'ACCOUNT',
    note: '계좌 헤더가 필요 없는 유일한 Account/Order 계열 호출. 응답의 accountSeq 가 다른 계좌 호출의 헤더 값이 된다.',
  },

  // ---- Asset ----
  {
    id: 'holdings',
    category: 'Asset',
    method: 'GET',
    path: '/api/v1/holdings',
    summary: '보유 주식 조회',
    query: [{ name: 'symbol', required: false, example: '', note: '비우면 전체 보유 종목' }],
    pathParams: [],
    needsAccount: true,
    rateGroup: 'ASSET',
  },

  // ---- Market Data ----
  {
    id: 'prices',
    category: 'MarketData',
    method: 'GET',
    path: '/api/v1/prices',
    summary: '현재가 조회 (다중 심볼)',
    query: [{ name: 'symbols', required: true, example: SYMBOLS, note: 'csv, 최대 200개. 입력 문자열 그대로 전달' }],
    pathParams: [],
    needsAccount: false,
    rateGroup: 'MARKET_DATA',
  },
  {
    id: 'orderbook',
    category: 'MarketData',
    method: 'GET',
    path: '/api/v1/orderbook',
    summary: '호가 조회',
    query: [{ name: 'symbol', required: true, example: SYMBOL }],
    pathParams: [],
    needsAccount: false,
    rateGroup: 'MARKET_DATA',
    note: '프로덕션 TossClient 는 의도적으로 미구현(strategy.md#5). 테스터는 탐색 목적이라 포함한다.',
  },
  {
    id: 'trades',
    category: 'MarketData',
    method: 'GET',
    path: '/api/v1/trades',
    summary: '최근 체결 내역 조회',
    query: [
      { name: 'symbol', required: true, example: SYMBOL },
      { name: 'count', required: false, example: '20', note: '기본 50, 최대 50' },
    ],
    pathParams: [],
    needsAccount: false,
    rateGroup: 'MARKET_DATA',
    note: '프로덕션 TossClient 는 의도적으로 미구현. 테스터는 포함한다.',
  },
  {
    id: 'price-limits',
    category: 'MarketData',
    method: 'GET',
    path: '/api/v1/price-limits',
    summary: '상/하한가 조회',
    query: [{ name: 'symbol', required: true, example: SYMBOL }],
    pathParams: [],
    needsAccount: false,
    rateGroup: 'MARKET_DATA',
  },
  {
    id: 'candles',
    category: 'MarketData',
    method: 'GET',
    path: '/api/v1/candles',
    summary: '캔들 차트 조회 (1분봉·일봉)',
    query: [
      { name: 'symbol', required: true, example: SYMBOL },
      { name: 'interval', required: true, example: '1m', enum: ['1m', '1d'] },
      { name: 'count', required: false, example: '100', note: '기본 100' },
      { name: 'before', required: false, example: '', note: 'date-time(ISO 8601). 페이지네이션 커서(응답 nextBefore 값)' },
      { name: 'adjusted', required: false, example: '', enum: ['', 'true', 'false'], note: '수정주가 여부. 기본 true' },
    ],
    pathParams: [],
    needsAccount: false,
    rateGroup: 'MARKET_DATA_CHART',
  },

  // ---- Stock Info ----
  {
    id: 'stocks',
    category: 'StockInfo',
    method: 'GET',
    path: '/api/v1/stocks',
    summary: '종목 기본 정보 조회 (다중 심볼)',
    query: [{ name: 'symbols', required: true, example: SYMBOLS, note: 'csv, 최대 200개' }],
    pathParams: [],
    needsAccount: false,
    rateGroup: 'STOCK',
  },
  {
    id: 'stock-warnings',
    category: 'StockInfo',
    method: 'GET',
    path: '/api/v1/stocks/{symbol}/warnings',
    summary: '매수 유의사항 조회',
    query: [],
    pathParams: [{ name: 'symbol', example: SYMBOL }],
    needsAccount: false,
    rateGroup: 'STOCK',
  },

  // ---- Market Info ----
  {
    id: 'exchange-rate',
    category: 'MarketInfo',
    method: 'GET',
    path: '/api/v1/exchange-rate',
    summary: 'KRW↔USD 환율 조회',
    query: [
      { name: 'baseCurrency', required: true, example: 'USD', enum: ['KRW', 'USD'] },
      { name: 'quoteCurrency', required: true, example: 'KRW', enum: ['KRW', 'USD'] },
      { name: 'dateTime', required: false, example: '', note: 'date-time(ISO 8601). 비우면 최신' },
    ],
    pathParams: [],
    needsAccount: false,
    rateGroup: 'MARKET_INFO',
    note: '프로덕션 TossClient 는 KRW 단일 통화라 미구현. 테스터는 포함한다.',
  },
  {
    id: 'market-calendar-KR',
    category: 'MarketInfo',
    method: 'GET',
    path: '/api/v1/market-calendar/KR',
    summary: '국내 장 운영 정보 (KRX·NXT)',
    query: [{ name: 'date', required: false, example: '', note: 'date(YYYY-MM-DD). 비우면 오늘 기준' }],
    pathParams: [],
    needsAccount: false,
    rateGroup: 'MARKET_INFO',
  },
  {
    id: 'market-calendar-US',
    category: 'MarketInfo',
    method: 'GET',
    path: '/api/v1/market-calendar/US',
    summary: '해외 장 운영 정보',
    query: [{ name: 'date', required: false, example: '', note: 'date(YYYY-MM-DD). 비우면 오늘 기준' }],
    pathParams: [],
    needsAccount: false,
    rateGroup: 'MARKET_INFO',
    note: '프로덕션 TossClient 는 미구현. 테스터는 포함한다.',
  },

  // ---- Order History ----
  {
    id: 'orders',
    category: 'OrderHistory',
    method: 'GET',
    path: '/api/v1/orders',
    summary: '주문 목록 조회 (대기중/종료)',
    query: [
      { name: 'status', required: true, example: 'OPEN', enum: ['OPEN', 'CLOSED'] },
      { name: 'symbol', required: false, example: '' },
      { name: 'from', required: false, example: '', note: 'date(YYYY-MM-DD)' },
      { name: 'to', required: false, example: '', note: 'date(YYYY-MM-DD)' },
      { name: 'cursor', required: false, example: '', note: '페이지네이션 커서(응답 nextCursor 값)' },
      { name: 'limit', required: false, example: '20', note: '기본 20' },
    ],
    pathParams: [],
    needsAccount: true,
    rateGroup: 'ORDER_HISTORY',
    note: 'status=CLOSED 는 현재 400 closed-not-supported 를 반환한다(toss-client.md#3). 그 400 동작 자체를 확인하는 게 목적이므로 그대로 보여준다.',
  },
  {
    id: 'order-detail',
    category: 'OrderHistory',
    method: 'GET',
    path: '/api/v1/orders/{orderId}',
    summary: '주문 상세 조회 (모든 상태)',
    query: [],
    pathParams: [{ name: 'orderId', example: '', note: 'createOrder 응답의 orderId' }],
    needsAccount: true,
    rateGroup: 'ORDER_HISTORY',
  },

  // ---- Order Info ----
  {
    id: 'buying-power',
    category: 'OrderInfo',
    method: 'GET',
    path: '/api/v1/buying-power',
    summary: '매수 가능 금액 조회',
    query: [{ name: 'currency', required: true, example: 'KRW', enum: ['KRW', 'USD'] }],
    pathParams: [],
    needsAccount: true,
    rateGroup: 'ORDER_INFO',
  },
  {
    id: 'sellable-quantity',
    category: 'OrderInfo',
    method: 'GET',
    path: '/api/v1/sellable-quantity',
    summary: '판매 가능 수량 조회',
    query: [{ name: 'symbol', required: true, example: SYMBOL }],
    pathParams: [],
    needsAccount: true,
    rateGroup: 'ORDER_INFO',
  },
  {
    id: 'commissions',
    category: 'OrderInfo',
    method: 'GET',
    path: '/api/v1/commissions',
    summary: '매매 수수료 조회',
    query: [],
    pathParams: [],
    needsAccount: true,
    rateGroup: 'ORDER_INFO',
    note: 'openapi.json 상 쿼리 파라미터가 없다(헤더만 필요). api-tester.md#4 의 marketCountry? 는 스펙에 없어 제외 — 스펙이 우선(CLAUDE.local.md).',
  },
];

export function findEndpoint(id: string): EndpointMeta | undefined {
  return ENDPOINTS.find((e) => e.id === id);
}
