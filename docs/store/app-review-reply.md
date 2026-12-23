# App Review 답변 (Guideline 2.1 - Information Needed, 2026-12-23)

App Store Connect 의 심사 답장과 "앱 심사 정보 › 메모" 두 곳에 아래 영어 글을 그대로 붙여 넣는다.
`<PASSWORD>` 는 심사 계정 비밀번호로 바꾼다 (레포에 적지 않는다). 화면 녹화 파일은 답장에 첨부한다.

---

```
Hello App Review Team,

Thank you for reviewing The Besir Lite (더비서 라이트). Please find the requested information below. A screen recording made on a physical iPhone running the latest iOS is attached.

1. Screen recording
The attached recording starts with launching the app and shows:
- Sign up with Sign in with Apple and the first-time setup (onboarding and consent).
- Signing in with the demo account below.
- The main features: home dashboard, review inbox, AI reply drafts, creating a new post with an AI caption, and the comment inbox.
- Accessing the paid features: the demo account has an active subscription that was purchased on our website.
- Account deletion: Settings > 탈퇴 (Delete account).

2. Purpose and target audience
The Besir Lite is a business tool for owners of small local shops in Korea, such as restaurants and cafés. Owners get many customer reviews on Naver (Korea's largest map and place-review platform) and comments on Instagram and Threads. They rarely have time to answer them or to write posts. The app collects reviews and comments from the owner's own business accounts in one place. It drafts replies and social media posts with AI in the owner's tone. The owner checks each draft, edits it if needed, and publishes it. This saves owners time, and customers get timely replies.

3. How to access the main features
- Open the app and tap "아이디로 로그인" (Sign in with ID) at the bottom of the login screen.
- ID: thebesir-review
- Password: <PASSWORD>
- A test store with sample reviews, comments and posts is already connected to this account, so no setup is needed.
- Home (홈): rating trend, followers and this week's tasks.
- Reviews (리뷰): Naver reviews. Tap a review to see the AI reply draft, edit it and register it.
- Post (게시물): tap "글 만들기", add a photo and a short memo, and the AI writes a caption for Instagram/Threads.
- Comments (댓글): comments on the store's Instagram/Threads posts, with AI reply drafts.
- Settings (설정): connected channels, notifications, plan, terms, and account deletion (탈퇴).
New users sign in with Kakao, Naver or Sign in with Apple. Account deletion is available to every user at Settings > 탈퇴. It deletes the account and all connected data.

4. External services
- Sign-in: Sign in with Apple, Kakao Login, Naver Login
- Store data: Naver Smart Place (the owner's own store reviews; the owner connects their own account)
- Social media: Meta Instagram Graph API and Threads API (the owner connects their own business accounts through Meta's official login)
- AI: Anthropic Claude (drafts replies and post captions)
- Database and file storage: Supabase
- Server and web hosting: Cloudtype, Vercel
- Push notifications: Firebase Cloud Messaging / Apple Push Notification service
- Payments: NicePayments (web only; see item 7)

5. Regional differences
The service is for businesses in Korea and depends on Korean platforms (Naver Smart Place, Kakao). The app is distributed in Korea only. It works the same way for all users.

6. Regulated industry / third-party material
The app does not operate in a regulated industry. It only shows content from the owner's own business accounts on Naver, Instagram and Threads, which the owner authorizes through each platform's login. It does not show third-party copyrighted material.

User-generated content: the app has no social features between app users. Users cannot see or contact each other. The reviews and comments shown are left by customers on the owner's own Naver, Instagram and Threads pages. Those platforms moderate them under their own reporting and blocking tools. In the app, the owner can only reply to them as their business.

7. In-App Purchase
The app does not sell anything and does not use In-App Purchase. Subscription plans are sold only on our website (lite.the-besir.com) to business customers. The app has no purchase buttons, prices, external purchase links or calls to action. Users who subscribed on the web can use the paid features in the app after signing in (Guideline 3.1.3(b) Multiplatform Services). The demo account already has an active subscription, so you can use all features.

Distribution: the app is available to any small business owner in Korea and is not limited to a specific company or organization.

Thank you.
```
