# server — 더비서 라이트 API

NestJS 11 + Prisma 7(Postgres). 기본 포트 **16080**, 경로 `/api/v1`. 기획 `docs/PLAN.md`, 규격 `docs/API.md`, 응답 모양 `@lite/shared`.

```bash
cp .env.example .env        # DATABASE_URL · JWT_SECRET · DATA_ENCRYPTION_KEY 는 꼭
pnpm --filter server exec prisma migrate deploy
pnpm --filter server db:seed  # 데모 데이터 + 맥미니 접속 키 출력
pnpm dev:server
```

- 로그인: 카카오 · 네이버 OAuth(`/auth/oauth/:provider`), 개발은 `AUTH_DEV=on` + `/auth/dev-login`.
- 맥미니(`the-besir-collector`)는 `/collector/*` 를 Worker 접속 키로 부른다. 키는 admin › 맥미니에서 발급(한 번만 보임).
- AI: `AI_VIA=local`(기본)이면 맥미니 구독 Claude 가 `/collector/ai/lease` 로 가져간다. `api` 면 서버가 Claude API 로 같은 지시문을 돌린다.
- 루틴(수집 일정 · 자동 답글 · 예약 게시 · 정기결제 09시 · 맥 재배정)은 `src/routines/lite-routines.ts`.
- 확인: `pnpm --filter server typecheck · test · build`, `prisma validate`.

| 폴더 | 내용 |
|---|---|
| `src/core` | 공용 서비스 (구독 · 사용량, 감사로그, 연결 끊기) |
| `src/jobs` | 작업 대기열 · 종류 · 맥 배정 규칙 |
| `src/collector` | 맥미니 v2 (heartbeat · lease · done/fail · 세션 · 추가 인증 · AI) |
| `src/ai` | AI 대기열 · 작업 종류별 지시문 · 서버 예비 실행기 |
| `src/meta` | 인스타 · 스레드 Graph API |
| `src/billing` | 요금제 한도(순수 함수) · 토스 브랜드페이 · 정기결제 |
| `src/stores` `inbox` `posts` `connections` `files` `notifications` `admin` | 화면 API |
