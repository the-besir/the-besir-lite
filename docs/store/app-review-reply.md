# App Review 답변 (Guideline 2.1 - Information Needed, 2026-12-23)

App Store Connect 의 "앱 심사 정보 › 메모"(4,000자 이하)에 아래 영어 글을 붙여 넣는다. 심사 답장(400자 이하)은 맨 아래 짧은 글을 쓴다.
`<PASSWORD>` 는 심사 계정 비밀번호로 바꾼다 (레포에 적지 않는다). 화면 녹화 파일은 답장에 첨부한다.

---

```
Hello App Review Team,

Thank you for reviewing The Besir Lite (더비서 라이트). A screen recording made on a physical iPhone with the latest iOS is attached.

1. Screen recording
The recording starts with launching the app and shows, in order:
- Sign up with Sign in with Apple, then entering the owner's profile (name, gender, age range, phone).
- Account deletion: Settings > 탈퇴 (Delete account).
- Signing in with the demo account below.
- Main features: home dashboard, review inbox with AI reply drafts, comment inbox, and creating a post with AI.
- Paid features: the demo account has an active subscription bought on our website. Settings > 요금제 (Plan) shows it.

2. Purpose and target audience
The app is a business tool for owners of small shops in Korea, such as restaurants and cafés. Owners get many reviews on Naver (Korea's largest place-review platform) and comments on Instagram and Threads, but have little time to answer them or to write posts. The app gathers reviews and comments from the owner's own business accounts in one place. AI drafts replies and posts in the owner's tone. The owner checks, edits and publishes them.

3. How to access the main features
- On the login screen, tap the headline "리뷰 답글부터 인스타까지" 5 times. The ID sign-in form appears (it is hidden for regular users).
- ID: thebesir-review
- Password: <PASSWORD>
- A test store with sample reviews, comments and posts is already connected. No setup is needed.
- 홈 (Home): rating trend, followers and today's tasks.
- 리뷰 (Reviews): tap a review to see three AI reply drafts. Pick one, edit it and register it.
- 댓글 (Comments): Instagram/Threads comments with AI reply drafts.
- 게시물 (Posts): tap "AI 게시글 만들기", add a photo and a short memo, and AI writes the caption.
- 설정 (Settings): channels, notifications, plan, terms and account deletion.
New users sign in with Kakao or Sign in with Apple. Any user can delete their account at Settings > 탈퇴. This deletes the account and all connected data.

4. External services
- Sign-in: Sign in with Apple, Kakao Login
- Store reviews: Naver Smart Place (the owner connects their own account)
- Social media: Instagram Graph API and Threads API by Meta (official Meta login)
- AI: Anthropic Claude (reply and post drafts)
- Database and storage: Supabase
- Hosting: Cloudtype, Vercel
- Push notifications: Apple Push Notification service
- Payments: NicePayments, on the website only (see 7)

5. Regional differences
The service is for businesses in Korea and relies on Korean platforms (Naver, Kakao). The app is distributed in Korea only and works the same for all users.

6. Regulated industry / third-party material
The app is not in a regulated industry and shows no third-party copyrighted material. It only shows content from the owner's own Naver, Instagram and Threads accounts, which the owner authorizes through each platform's login.
User-generated content: app users cannot see or contact each other. Reviews and comments are left by customers on the owner's own pages, and those platforms moderate them with their own reporting and blocking tools. In the app the owner can only reply as their business.

7. In-App Purchase
The app does not use In-App Purchase and sells nothing. Subscriptions are sold only on our website (lite.the-besir.com). The app has no purchase buttons, prices or links to outside purchases. Users who subscribed on the web can use paid features in the app after signing in (Guideline 3.1.3(b)).

The app is available to any small business owner in Korea, not to one specific company.

Thank you.
```

## 심사 답장 (400자 이하)

```
The Besir Lite helps small shop owners in Korea answer Naver reviews and Instagram/Threads comments and write posts with AI. Recording attached. Demo: tap the login headline 5 times to show ID sign-in, ID thebesir-review, PW <PASSWORD>. Delete account: Settings > 탈퇴. Services: Apple/Kakao login, Naver, Meta API, Claude AI, Supabase, APNs. Korea only. No IAP: plans sold on web only, no purchase links in app (3.1.3(b)).
```
