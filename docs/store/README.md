# 스토어 등록 자료 (더비서 라이트)

App Store Connect · Play Console 에 그대로 붙여 넣을 글과 답. 2026-12-22 작성.
`[사업자]` 표시는 사업자 등록 뒤에 채운다.

| 파일 | 쓰는 곳 |
|---|---|
| `play-icon-512.png` | Play 앱 아이콘 (512×512) |
| `play-feature-1024x500.png` | Play 그래픽 이미지 (1024×500) |
| iOS 아이콘 | 빌드에 들어 있다 (`ios/App/Assets.xcassets`) |

## 공통

| 항목 | 값 |
|---|---|
| 앱 이름 | 더비서 라이트 |
| 번들 ID · applicationId | kr.thebesir.lite |
| 카테고리 | 비즈니스 (보조: 소셜 네트워킹 없음) |
| 개인정보 처리방침 URL | https://lite.the-besir.com/privacy |
| 이용약관 URL | https://lite.the-besir.com/terms |
| 지원 URL · 연락처 | `[사업자]` 고객센터 이메일 · 전화 (`app/src/lib/legal.ts` 의 COMPANY 와 같게) |
| 가격 | 무료 (앱 안 결제 없음) |
| 광고 | 없음 |

## 설명 글

**부제 (iOS, 30자 이내)**
```
리뷰 답글 · 인스타 게시글을 AI로
```

**짧은 설명 (Play, 80자 이내)**
```
네이버 리뷰 답글과 인스타 · 스레드 게시글을 AI가 사장님 말투로 대신 써 드려요.
```

**프로모션 문구 (iOS, 170자 이내)**
```
밀린 리뷰 답글, 쓸 시간 없던 인스타 글. 더비서 라이트가 사장님 말투로 먼저 써 두면 확인하고 누르기만 하세요.
```

**설명 (iOS · Play 같이)**
```
더비서 라이트는 동네 사장님을 위한 리뷰 · SNS 비서예요.

■ 네이버 리뷰 답글
- 스마트플레이스를 연결하면 답글 안 단 방문자 리뷰를 한곳에 모아요.
- AI가 사장님 말투로 답글 초안을 써 두고, 좋은 리뷰는 자동으로 답글을 달 수도 있어요.
- 아쉬운 리뷰는 따로 알려 드려요. 확인하고 고친 뒤 등록하세요.

■ 인스타그램 · 스레드
- 사진과 한 줄 메모만 주면 채널에 맞는 글과 해시태그를 써 드려요.
- 올릴 시간을 정해 두면 예약 게시돼요.
- 달린 댓글을 모아 보고 바로 답글을 달 수 있어요.

■ 한눈에 보기
- 별점 변화, 팔로워, 이번 주 할 일을 홈에서 확인하세요.
- 새 리뷰 · 댓글은 푸시 알림으로 알려 드려요.

매장이 여러 곳이어도 한 계정에서 바꿔 가며 볼 수 있어요.
```

**키워드 (iOS, 쉼표, 100바이트 이내)**
```
리뷰,답글,사장님,스마트플레이스,인스타,스레드,자영업,매장관리,AI,마케팅
```

## 스크린샷 (올림 2026-12-22)

`screenshots/ios/` (1320×2868, App Store 6.9인치) · `screenshots/aos/` (1080×1920, Play 휴대폰). 둘 다 스토어에 올렸다.
로컬 개발 서버의 시드 데이터(owner@lite.dev, 김사장 한식당)를 휴대폰 크기 브라우저로 찍었다:
1 홈 · 2 댓글함 · 3 AI 답글 초안 · 4 AI 게시글 만들기 · 5 게시물

## 심사 메모 (App Review Information · Play 앱 액세스)

로그인은 카카오 · 네이버 · Apple 만 있다. 첫 화면에서 네이버 스마트플레이스를 연결해야 쓸 수 있으므로
**심사용 계정이 필요하다** — 시험 매장이 이미 연결된 계정을 만들어 아래 칸에 넣는다.

```
This app is a management tool for restaurant and café owners in Korea.
It collects reviews from the owner's Naver Smart Place and Instagram/Threads accounts,
and drafts replies and posts with AI. The owner reviews and publishes them.

Demo account: (심사용 계정 · 비밀번호)
The demo account already has a test store connected, so you can see the review inbox,
AI reply drafts, new post (AI caption) and comment inbox.

Sign in with Apple is supported. Account deletion: Settings > 탈퇴 (Delete account).
No purchases are available in the app.
```

## App Store 개인정보 (App Privacy)

추적(Tracking): **아니요**. 수집하는 항목은 모두 "사용자와 연결됨 · 추적 안 함 · 앱 기능".

| 데이터 | 항목 |
|---|---|
| 연락처 정보 | 이름, 이메일 주소, 전화번호 |
| 사용자 콘텐츠 | 사진 또는 비디오, 기타 사용자 콘텐츠(게시글 · 답글) |
| 식별자 | 사용자 ID |
| 기타 데이터 | 성별 · 연령대 (가입 정보) |
| 구매 항목 | 없음 (앱 안 결제 없음. 웹 결제 정보는 앱에서 수집하지 않음) |
| 진단 · 위치 · 건강 · 검색 기록 | 수집 안 함 |

`ios/App/PrivacyInfo.xcprivacy` 는 "수집 없음"으로 돼 있다. 위 표와 맞추려면 매니페스트의 NSPrivacyCollectedDataTypes 도 채운다
(웹뷰 앱이라 앱 자체는 수집하지 않지만, 심사관은 App Store Connect 답과 서비스 전체를 본다 — App Store Connect 답이 우선).

## Play 데이터 보안

- 데이터 수집: 예 / 공유: 아니요 (처리 위탁만) / 전송 중 암호화: 예 / 삭제 요청: 예 (앱 설정 › 탈퇴, 웹에서도 가능)
- 계정 삭제 URL: https://lite.the-besir.com/settings (로그인 후 탈퇴) — Play 는 앱 밖에서 삭제를 요청할 수 있는 URL 도 요구한다. `[사업자]` 고객센터 이메일로 요청받는다고 적어도 된다
- 수집 항목: 개인 정보(이름 · 이메일 · 전화번호 · 기타 정보: 성별 · 연령대), 사진 및 동영상, 앱 활동(앱 상호작용 · 기타 사용자 생성 콘텐츠), 기기 또는 기타 ID(푸시 토큰)
- 목적: 앱 기능, 계정 관리

## 콘텐츠 등급 · 대상

- Play 콘텐츠 등급 설문: 카테고리 "기타(유틸리티 · 생산성 등)", 폭력 · 성 · 언어 · 약물 · 도박 모두 아니요, 사용자 간 소통: 아니요(공개 SNS 게시는 사장님 본인 계정), 위치 공유: 아니요
- iOS 연령 등급: 모두 "없음" → 4+
- 타깃 연령: 18세 이상, 어린이 대상 아님
- 정부 앱 · 금융 · 건강 · 뉴스 앱: 아니요
