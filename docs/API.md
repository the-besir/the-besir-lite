# API 규격 (server)

- 기본 경로 `/api/v1`. 응답 모양은 `packages/shared/src/types.ts`.
- 인증: `Authorization: Bearer <JWT>`(사장님 · 운영자). 맥미니는 `Bearer <작업장 접속 키>`(Worker 별).
- 오류: `{ statusCode, message }`, 메시지는 한국어 문장.
- app · admin 은 자기 `/api/*` 중계(BFF)를 거쳐 부른다. 토큰은 httpOnly 쿠키 `lite_token`.

## 로그인
| 메서드 | 경로 | 본문 | 응답 |
|---|---|---|---|
| POST | `/auth/oauth/:provider` (kakao · apple · naver) | `{ code, redirectUri }` | `{ token, me: Me, isNew }` |
| POST | `/auth/operator/google` (운영자 콘솔) | `{ code, redirectUri }` | `{ token, me }` — 운영자만. 처음이면 `ADMIN_EMAILS` · `ADMIN_EMAIL_DOMAINS` 에 맞을 때 운영자로 만든다. 사장님 계정은 안 만든다. 토큰은 로그인마다 따로라 여러 곳 동시 사용 |
| POST | `/auth/dev-login` (`AUTH_DEV=on` 일 때만) | `{ email, name?, role? }` | `{ token, me }` |
| GET | `/me` | | `Me` |
| DELETE | `/me` | | 탈퇴 (연결 · 비번 · 세션 삭제, 맥 프로필 삭제 작업) |

## 매장
| 메서드 | 경로 | 본문 | 응답 |
|---|---|---|---|
| GET | `/stores` | | `Store[]` |
| GET | `/places/search?q=` | | `{ placeId, name, address, category }[]` (네이버 검색 API) |
| POST | `/stores` | `{ name, industry, address, placeId }` | `Store` (요금제 매장 수 확인) — 만들면 공개 리뷰 읽기 작업을 바로 쌓는다 |
| PATCH | `/stores/:id` | `Partial<Store>` (tone 포함) | `Store` |
| GET | `/stores/:id/home` | | `HomeSummary` |
| GET | `/stores/:id/analytics?days=30` | | `Analytics` |

## 수신함
| 메서드 | 경로 | 본문 | 응답 |
|---|---|---|---|
| GET | `/stores/:id/inbox?status=todo&channel=all&sentiment=all&q=` | | `{ items: InboxItem[], counts: InboxCounts }` |
| POST | `/inbox/:itemId/reply` | `{ body }` | `InboxItem` (status queued) — 네이버 · 배달: 맥미니 `*.review-reply`, ig · th: 서버가 바로 등록 |
| POST | `/inbox/:itemId/redraft` | `{ hint? }` | `AiJobState` — 끝나면 item.drafts 가 바뀐다 |
| POST | `/stores/:id/inbox/bulk-reply` | `{ ids }` (각 항목 첫 초안) | `{ queued }` |

## 게시물
| 메서드 | 경로 | 본문 | 응답 |
|---|---|---|---|
| POST | `/files` (multipart) | `file` | `{ url, kind }` |
| POST | `/stores/:id/captions` | `{ memo, media: string[], channels }` | `AiJobState<CaptionDraft[]>` |
| GET | `/ai/jobs/:jobId` | | `AiJobState` (화면은 2초마다, 55초까지) |
| GET | `/stores/:id/posts?status=` | | `Post[]` |
| POST | `/stores/:id/posts` | `{ memo, caption, hashtags, media, channels, scheduledAt \| null }` | `Post` (null = 지금 바로) |
| PATCH · DELETE | `/posts/:id` | | 예약 바꾸기 · 취소 |

## 연결
| 메서드 | 경로 | 본문 | 응답 |
|---|---|---|---|
| GET | `/stores/:id/connections` | | `Connection[]` (모든 채널, 없으면 status none) |
| POST | `/stores/:id/connections/:channel` | `{ username, password }` (mac 채널) | `Connection` (connecting) — 서버가 `*.login` 작업을 쌓는다 |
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

## 맥미니 작업장 (`the-besir-collector`, 규격 v2)
안성깍두기 v1(`/collector/lease · jobs/:id/done · fail · heartbeat`, `/collector/ai/*`)과 같은 모양에 아래를 더한다. 인증은 Worker 접속 키.

| 메서드 | 경로 | 본문 | 응답 |
|---|---|---|---|
| POST | `/collector/heartbeat` | `{ worker, kind, version, running, concurrency, profiles, disk, subscription? }` | `{ ok }` |
| POST | `/collector/lease` | `{ worker, kinds, max }` | `[{ id, kind, params, attempts }]` — 이 맥에 배정된 연결 + 배정 안 된 새 연결만. 로그인 작업만 `params.password` 를 붙인다 |
| POST | `/collector/jobs/:id/done` | `{ result }` | |
| POST | `/collector/jobs/:id/fail` | `{ error, retry, needsLogin, screenshot? }` | |
| POST | `/collector/jobs/:id/session` | `{ connectionId, state }` | 세션 암호화 저장 |
| POST | `/collector/jobs/:id/challenge` | `{ type, image?, message }` | 사장님께 푸시, Connection.status=challenge |
| GET | `/collector/jobs/:id/challenge` | | `{ answer \| null, canceled }` (맥이 3초마다, 4분까지) |
| POST | `/collector/ai/lease` | `{ worker, max }` | `[{ id, kind, system, prompt, schema, effort }]` |
| POST | `/collector/ai/jobs/:id/done` | `{ worker, text, model, usage }` | 서버가 JSON 을 읽어 저장 |
| POST | `/collector/ai/jobs/:id/fail` | `{ worker, error, retry }` | |
