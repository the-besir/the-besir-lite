# API 규격 (server)

- 기본 경로 `/api/v1`. 응답 모양은 `packages/shared/src/types.ts`.
- 인증: `Authorization: Bearer <JWT>`(사장님 · 운영자). 맥미니는 `Bearer <작업장 접속 키>`(Worker 별).
- 오류: `{ statusCode, message }`, 메시지는 한국어 문장.
- app · admin 은 자기 `/api/*` 중계(BFF)를 거쳐 부른다. 토큰은 httpOnly 쿠키 `lite_token`.

## 로그인
| 메서드 | 경로 | 본문 | 응답 |
|---|---|---|---|
| POST | `/auth/oauth/:provider` (kakao · naver, 아이폰 앱만 apple) | `{ code, redirectUri }` | `{ token, me: Me, isNew, linked }` — 카카오 · 네이버에서 이름 · 성별 · 연령대 · 휴대폰을 받는다 (기존 회원은 빈 칸만 채움). 로그인 수단은 `Account`(User 1:N). 처음 쓰는 로그인 수단이 준 연락처가 **카카오 · 네이버가 확인해 준 연락처(phoneVerified)** 와 같은 사장님이 있으면 그 사람에 붙인다(`linked: true`). 직접 입력한 번호와는 합치지 않는다 |
| POST | `/auth/operator/google` (운영자 콘솔) | `{ code, redirectUri }` | `{ token, me }` — 운영자만. 처음이면 `ADMIN_EMAILS` · `ADMIN_EMAIL_DOMAINS` 에 맞을 때 운영자로 만든다. 사장님 계정은 안 만든다. 토큰은 로그인마다 따로라 여러 곳 동시 사용 |
| POST | `/auth/dev-login` (`AUTH_DEV=on` 일 때만) | `{ email, name?, role? }` | `{ token, me }` |
| GET | `/me` | | `Me` (`logins`: 묶인 로그인 수단, `profileComplete` 가 false 면 앱이 `/signup` 으로, `setup`: 처음 시작 튜토리얼 카드 · 네이버 · 인스타 · 스레드 상태와 `done`) |
| PUT | `/me/profile` | `{ name, gender: M\|F, ageRange: "30-39" 등, phone }` | `Me` — 소셜에서 못 받은 가입 정보 (모두 필수) |
| DELETE | `/me` | | 탈퇴 (연결 · 비번 · 세션 삭제, 맥 프로필 삭제 작업) |

## 매장
| 메서드 | 경로 | 본문 | 응답 |
|---|---|---|---|
| POST | `/naver/connect` | `{ username, password, newStore? }` | `Connection` — 매장 등록 화면 대신. 매장이 없으면(또는 newStore) 자리표시 매장을 만들고 `naver.login` 을 쌓는다. 로그인이 끝나 맥미니가 `places` 를 보내면 첫 매장을 채우고 나머지는 요금제 매장 수까지 만든다 |
| GET | `/stores` | | `Store[]` |
| GET | `/places/search?q=` | | `{ placeId, name, address, category }[]` (네이버 검색 API) |
| POST | `/stores` | `{ name, industry, address, placeId }` | `Store` (요금제 매장 수 확인) — 만들면 공개 리뷰 읽기 작업을 바로 쌓는다 |
| PATCH | `/stores/:id` | `Partial<Store>` (tone 포함) | `Store` |
| GET | `/stores/:id/home` | | `HomeSummary` |
| GET | `/stores/:id/analytics?days=30` | | `Analytics` |
| GET | `/stores/:id/sales?from&to` | | 기간 매출(최대 1년, 기본 30일): `{ from, to, channels: [{ channel, label, orders, amount, fee, deliveryCost, settle, cancelled }], total: { orders, amount, fee, deliveryCost, settle, cancelled }, menus: [{ name, qty, amount }](완료 주문, 10개), days: [{ date, channel, orders, amount, delivery, takeout, eatin, cancelled, fee, deliveryCost, settle }], sync: [{ channel, status, lastAt, backfilledTo, done }] }` |
| GET | `/stores/:id/sales/orders?date&channel&cursor` | | 주문 목록 100건씩 `{ orders, next }` |
| GET | `/stores/:id/sales/insights` | | 대시보드 매출 `SalesInsights`(packages/shared types.ts): 오늘(지난주 같은 요일 같은 시각까지와 비교) · 이번 달(지난달 같은 기간) · 최근 30일(그 전 30일, 객단가) · 날짜별 30일 · 배달앱별 수수료율 · 요일별(8주) · 시간대(4주) · 메뉴 TOP 5 · 배달/포장 · 취소 · 입금 예정 + 한 줄 인사이트 `insights: [{ kind, tone, text }]` (server/src/sales/insights.ts) |

## 수신함
| 메서드 | 경로 | 본문 | 응답 |
|---|---|---|---|
| GET | `/stores/:id/inbox?kind=review\|comment&status=todo&channel=all&sentiment=all&q=` | | `{ items: InboxItem[], counts: InboxCounts }` — 리뷰함은 kind=review(네이버), 댓글함은 kind=comment(인스타 · 스레드). `counts.byKind` 는 답 안 한 개수 |
| POST | `/inbox/:itemId/reply` | `{ body }` | `InboxItem` (status queued) — 네이버 · 배달: 맥미니 `*.review-reply`, ig · th: 서버가 바로 등록 |
| POST | `/inbox/:itemId/redraft` | `{ hint? }` | `AiJobState` — 끝나면 item.drafts 가 바뀐다 |
| POST | `/stores/:id/inbox/bulk-reply` | `{ ids }` (각 항목 첫 초안) | `{ queued }` |

## 게시물
| 메서드 | 경로 | 본문 | 응답 |
|---|---|---|---|
| POST | `/files/presign` | `{ mime, size }` | `{ uploadUrl \| null, headers, key, url, kind }` — 저장소로 바로 PUT (Vercel 4.5MB 제한 피함). null 이면 `/files` 로. 사진 30MB · 영상 500MB |
| POST | `/files/complete` | `{ key, mime, size }` | `{ url, kind }` |
| POST | `/files` (multipart) | `file` | `{ url, kind }` (100MB) |
| GET | `/files/proxy?url=` | | 우리 저장소의 png · jpg · webp 만 (캔버스에 틀을 그릴 때) |
| GET | `/templates/tone` · `/templates/post` | | 켜진 말투 · 게시글 템플릿 |
| POST | `/stores/:id/captions` | `{ memo, media: string[], channels }` | `AiJobState<CaptionDraft[]>` |
| GET | `/ai/jobs/:jobId` | | `AiJobState` (화면은 2초마다, 55초까지) |
| GET | `/stores/:id/posts?status=` | | `Post[]` |
| POST | `/stores/:id/posts` | `{ memo, caption, hashtags, media: (string \| PostMediaInput)[], channels, templateId?, templateTexts?, scheduledAt \| null }` | `Post` (null = 지금 바로). 사진은 앱이 템플릿을 입혀 올리고, 영상은 `{ url, overlayUrl, ratio }` 로 보내면 올리기 직전 서버가 ffmpeg 로 비율 맞추고 틀을 입힌다 (render pending → done) |
| PATCH · DELETE | `/posts/:id` | | 예약 바꾸기 · 취소 |

## 연결
| 메서드 | 경로 | 본문 | 응답 |
|---|---|---|---|
| GET | `/stores/:id/connections` | | `Connection[]` (모든 채널, 없으면 status none) |
| POST | `/stores/:id/connections/:channel` | `{ username, password }` (mac 채널) | `Connection` (connecting) — 서버가 `*.login` 작업을 쌓는다 |
| GET | `/pos/vendors` | | `PosVendorOption[]` 연동 코드가 있는 POS |
| POST | `/stores/:id/pos` | `{ username, password, siteUrl, vendor? \| vendorName? }` | `Connection` — 연동된 POS 면 connecting(`pos.login`), 처음 보는 POS 면 **pending** + `PosVendor` 신청 + `pos.build` |
| GET | `/connections/:id` | | `Connection` (화면은 2초마다. challenge 면 인증 화면) |
| POST | `/connections/:id/challenge` | `{ answer }` (approve 는 빈 값) | `Connection` |
| GET | `/oauth/:channel/start?storeId=` (ig · th) | | Meta 로그인으로 이동 |
| GET | `/oauth/:channel/callback` | | 토큰 저장 후 앱 `/settings/connections?ok=ig` 로 |
| DELETE | `/connections/:id` | | 비번 · 토큰 · 세션 삭제, 맥 `profile.delete` |

## 구독
| 메서드 | 경로 | 본문 | 응답 |
|---|---|---|---|
| GET | `/subscription` | | `Subscription` |
| POST | `/billing/brandpay/auth` | `{ code, customerKey }` | 브랜드페이 결제수단 등록 확인 |
| POST | `/subscription` | `{ plan, cycle }` | `Subscription` (첫 결제) |
| POST | `/subscription/cancel` · `/subscription/resume` | | `Subscription` |
| GET | `/payments` | | `Payment[]` |
| POST | `/billing/webhook/toss` | 토스 웹훅 | |

## 알림
| 메서드 | 경로 | 본문 |
|---|---|---|
| POST | `/push/token` | `{ token, platform: ios \| android \| web }` |
| GET · PATCH | `/notifications/settings` | `{ badReview, dailyDigest, weeklyReport, challenge }` |

## 운영자 (`role = OPERATOR`)
| 메서드 | 경로 | 응답 |
|---|---|---|
| GET | `/admin/summary` | `AdminSummary` |
| GET | `/admin/owners?q=&plan=&status=` | `AdminOwner[]` |
| GET | `/admin/owners/:id` | `{ owner, stores, connections, payments }` |
| GET | `/admin/workers` | `Worker[]` |
| POST | `/admin/workers` · DELETE `/admin/workers/:id` | 접속 키 발급(한 번만 보여 줌) · 회수 |
| GET | `/admin/connections?status=&channel=` | `AdminConnection[]` (문제 있는 것 먼저) |
| POST | `/admin/connections/:id/move` `{ workerId }` | 계정을 다른 맥으로 |
| GET | `/admin/jobs?state=&kind=` | `JobRow[]` |
| POST | `/admin/jobs/:id/retry` | |
| GET | `/admin/ai-usage?days=` | `AiUsageRow[]` |
| GET | `/admin/payments?status=` | `Payment[]` |
| GET · POST · PATCH · DELETE | `/admin/templates/tone[/:id]` | 말투 템플릿 (이름 · 설명 · 안내 · 예시 · 이모지 · 켜기 · 순서) |
| GET · POST · PATCH · DELETE | `/admin/templates/post[/:id]` | 게시글 템플릿 (비율 1:1 · 4:5 · 9:16, 투명 PNG 틀, 글자 자리 최대 8개, 사진 · 영상) |

## 맥미니 작업장 (`the-besir-collector`, 규격 v2)
안성깍두기 v1(`/collector/lease · jobs/:id/done · fail · heartbeat`, `/collector/ai/*`)과 같은 모양에 아래를 더한다. 인증은 Worker 접속 키.

| 메서드 | 경로 | 본문 | 응답 |
|---|---|---|---|
| POST | `/collector/heartbeat` | `{ worker, kind, version, running, concurrency, profiles, disk, subscription? }` | `{ ok }` |
| POST | `/collector/lease` | `{ worker, kinds, max }` | `[{ id, kind, params, attempts }]` — 이 맥에 배정된 연결 + 배정 안 된 새 연결만. 로그인 작업과 배달앱 매출 작업(`delivery.<ch>.sales`, 로그인이 풀렸으면 다시 로그인)만 `params.username · password` 를 붙인다 |
| POST | `/collector/jobs/:id/done` | `{ result }` | |
| POST | `/collector/jobs/:id/fail` | `{ error, retry, needsLogin, screenshot? }` | |
| POST | `/collector/jobs/:id/session` | `{ connectionId, state }` | 세션 암호화 저장 |
| POST | `/collector/jobs/:id/challenge` | `{ type, image?, message }` | 사장님께 푸시, Connection.status=challenge |
| GET | `/collector/jobs/:id/challenge` | | `{ answer \| null, canceled }` (맥이 3초마다, 4분까지) |
| POST | `/collector/ai/lease` | `{ worker, max }` | `[{ id, kind, system, prompt, schema, effort }]` |
| POST | `/collector/ai/jobs/:id/done` | `{ worker, text, model, usage }` | 서버가 JSON 을 읽어 저장 |
| POST | `/collector/ai/jobs/:id/fail` | `{ worker, error, retry }` | |

### `naver.login` 결과 (라이트 v2)
매장 등록 화면이 없으므로 로그인이 끝나면 그 계정의 스마트플레이스 매장 목록을 같이 보낸다.

```json
{ "ok": true, "places": [{ "placeId": "11112222", "name": "온기식당 망원점", "address": "서울 마포구 망원로 1", "category": "한식>백반" }] }
```

- `placeId` 는 숫자 4자리 이상, 최대 50개. 같은 placeId 는 한 번만.
- 서버: 첫 매장으로 자리표시 매장을 채우고, 나머지는 요금제 매장 수까지 만들어 같은 네이버 세션을 붙인 뒤 매장마다 리뷰 읽기를 쌓는다.
- `places` 가 없으면 자리표시 매장("내 매장")이 그대로 남는다 → 맥미니(`the-besir-collector`)가 `/bizes` 목록을 읽어 넣어야 한다.

### 배달앱 매출 (`delivery.<bm|ygy|bdtg>.login` · `.sales`, 2026-12-24)
배민 · 요기요 · 배달특급 사장님 사이트에서 주문 · 매출 · 정산을 가져온다(쿠팡이츠는 사장님 포털이 자동 브라우저를 막아 아직). 이 세 채널은 `LITE_PHASE` 와 상관없이 연결할 수 있다(`@lite/shared` `DELIVERY_SALES`). 리뷰는 아직.

- 로그인이 끝나면 `Connection.salesState` 를 만들고 실시간 + 첫 채우기 작업을 쌓는다.
- `.sales` params `{ mode: live | recent | back, from, to }` (한국 날짜). 실시간은 10분마다 어제 ~ 오늘(루틴 `sales.collect`), 최근 다시 읽기는 매일 04:40 8일 전 ~ 2일 전(`sales.recheck`, 정산 반영), 채우기는 3년 전까지 거꾸로 배민 31일 · 요기요 90일 · 배달특급 365일씩. 채우기 한 구간이 끝나면 다음 구간을 바로 쌓는다.
- 결과 `{ from, to, shops, orders: [SaleOrder], beforeLimit? }`. `SaleOrder` = `{ externalId, shopId, orderedAt(+09:00), status: done|cancelled|progress, service: delivery|takeout|eatin|other, payMethod, menuAmount, discount, deliveryTip, payAmount, fee, deliveryCost, settleAmount, settleDate, items: [{ name, qty, amount, options }], detail }` (수수료 · 배달비는 양수, 정산 전이면 null). `beforeLimit: true` 는 사이트가 더 옛날을 주지 않는다는 뜻(요기요 2년)이라 채우기를 끝낸다.
- 서버는 `SalesOrder`(매장 · 채널 · 주문번호로 하나, 한 번 받은 정산은 비어 와도 지우지 않음)에 넣고 그 날짜들의 `SalesDaily`(채널별 일 합계: 완료 건 · 결제액 · 배달/포장/매장 · 취소 · 수수료 · 배달비 · 입금)를 다시 계산한다. POS 매출도 같은 표에 `channel = pos` 로 넣어 배달 · 포스를 나눠 본다.


### POS 매출 (`pos.login` · `pos.sales` · `pos.build`, 2026-12-26)

- `pos.login` · `pos.sales` params 에 `vendor`(PosVendor.key = 수집기 `src/pos-lite/vendors/<vendor>.ts`) · `site`(사장님이 넣은 접속 사이트) · 아이디 · 비밀번호가 붙는다. 결과는 배달앱 매출과 같은 `{ from, to, shops, orders, beforeLimit? }` (영수증 한 장 = 주문 한 건, channel `pos`). 한 번에 31일, 3년치 채우기 + 10분마다
- `pos.build` (connectionId 없음, 임대 2시간): params `{ vendor, name, siteUrl, hosts, connectionId, username, password }` — 그 POS 를 기다리는 연결 중 하나의 계정. 맥미니 builder 가 연동을 만들어 수집기 레포에 올리고 수집기를 다시 띄운 뒤 done `{ vendor, name, hosts, loginUrl, commit, summary }` → 서버가 PosVendor 를 ready 로 바꾸고 pending 연결마다 `pos.login`. 실패하면 PosVendor failed (운영자 콘솔 › POS 신청에서 다시)
- 운영자: `GET /admin/pos-vendors` · `POST /admin/pos-vendors/:key/build` · `PATCH /admin/pos-vendors/:key { name?, status?: ready | failed, note? }`
