# iOS

사장님 웹(app.<도메인>)을 띄우는 WebView 셸. 앱은 하나다 (안성깍두기 셸의 Owner 타깃을 바탕으로, 본사 앱 · 음성 기능은 뺐다).

| 타깃 · 스킴 | 앱 이름 | 번들 ID | 여는 주소 |
|---|---|---|---|
| Lite | 더비서 라이트 | kr.thebesir.lite (자리표시) | https://app.thebesir-lite.com (자리표시) |

이름 · 번들 ID · 주소는 `project.yml` 의 `LITE_*` · `PRODUCT_BUNDLE_IDENTIFIER` 에서 바꾼다.
버전은 `MARKETING_VERSION`(1.0.0) · `CURRENT_PROJECT_VERSION`(빌드 번호, 올릴 때마다 +1).

## 열기
Xcode 프로젝트는 `project.yml` 로 만든다 (레포에 넣지 않는다).
```bash
brew install xcodegen
cd ios && xcodegen        # TheBesirLite.xcodeproj 생성
open TheBesirLite.xcodeproj
```
Xcode 26 이상이 필요하다 (App Store 는 iOS 26 SDK 로 만든 빌드만 받는다). iOS 16 이상에서 돈다.

로컬 개발 서버를 띄우려면 Xcode › Product › Scheme › Edit Scheme › Run › Arguments 에 `-liteStartURL http://localhost:16000`
(실기기는 맥의 IP). 개발(Debug) 빌드에서만 먹는다. Safari › 개발자 메뉴로 웹뷰를 검사할 수 있다(Debug 빌드).

## 구성
| 파일 | 내용 |
|---|---|
| `App/WebViewController.swift` | 웹뷰. 앱 호스트는 앱 안에서, 다른 주소는 Safari 화면, tel: · mailto: · 카카오톡 등은 해당 앱. alert · confirm · prompt, 연결 오류 화면, 첨부파일 받기 → 공유 시트, 가장자리 밀어 뒤로 가기 |
| `App/PopupViewController.swift` | window.open 으로 연 창 (아래에서 올라오는 시트). 닫기 · 인쇄 |
| `App/Push.swift` | 푸시 알림 (APNs 토큰 → 웹, 알림 누르면 link 열기) |
| `App/AppConfig.swift` | 시작 주소 · 앱 호스트 · User-Agent |
| `App/PrivacyInfo.xcprivacy` | 개인정보 매니페스트 (추적 없음, 수집 없음) |
| `../app-bridge/bridge.js` | Android 와 같이 쓰는 스크립트. `window.liteApp` API · 이벤트 (사용법은 파일 맨 위 주석) |
| `App/Assets.xcassets` | 앱 아이콘(1024px) · 실행 화면 바탕색 · 강조색 |

- 화면: 웹뷰가 상태바 · 홈 바 밑까지 그린다. 웹은 `viewport-fit=cover`(bridge 가 넣는다) + `env(safe-area-inset-*)`
  (또는 `var(--lite-safe-top)` 등)로 여백을 둔다. 확대는 막고, 당겨서 새로고침은 웹이 한다.
- 사진 올리기: `<input type="file" accept="image/*">` 를 누르면 iOS 가 카메라 · 사진 보관함 · 파일을 고르게 한다
  (권한 문구는 `App/Info.plist` 의 NSCameraUsageDescription · NSPhotoLibraryUsageDescription).
  마이크 권한 문구는 뺐다. 동영상을 소리와 함께 찍어 올리게 되면 NSMicrophoneUsageDescription 을 다시 넣어야 한다.
- 웹에서 앱인지는 User-Agent 끝의 `TheBesirLite/1.0.0 iOS` 또는 `window.liteApp` 으로 안다.

## 출시 전에 바꿀 것
1. `project.yml`: `DEVELOPMENT_TEAM`(Apple 팀 ID), `PRODUCT_BUNDLE_IDENTIFIER`, `LITE_START_URL` · `LITE_HOSTS`(실제 도메인)
2. 앱 아이콘: `App/Assets.xcassets/AppIcon.appiconset/icon-1024.png` 는 자리표시(남색 바탕 흰 L)다. 1024×1024, 투명 없음(알파 채널 없음)으로 바꾼다
3. 실행 화면 색 `LaunchBg`(밝게 흰색 · 어둡게 #0B0B0F) · 강조색 `AccentColor`(#4F46E5) 를 브랜드 색으로
4. App Store Connect 에 같은 번들 ID 로 앱 만들기 · 개인정보 처리방침 URL · 심사용 시험 계정

## App Store Connect 에 올리기
```bash
ios/scripts/upload.sh          # CURRENT_PROJECT_VERSION 을 먼저 올린다
```
Xcode → Settings → Accounts 에 `DEVELOPMENT_TEAM` 팀 계정이 로그인돼 있으면 그 계정으로 서명 · 업로드한다.
App Store Connect API 키로 올리려면 `ios/asc-api-key.p8`(레포 제외, `*.p8` 은 .gitignore)를 두고 `ASC_KEY_ID` · `ASC_ISSUER_ID` 환경변수를 넣는다.

## 푸시 알림
`App/Push.swift`. 로그인한 웹이 `liteApp.requestPush()` 를 부르면 알림 권한을 묻고 APNs 기기 토큰을
`lite-push-token` 이벤트(`{ token, platform: 'ios', sandbox }`)로 돌려준다. 웹이 서버에 등록한다.
거절하면 `requestPush()` 가 `null` 로 끝난다(`liteApp.openSettings()` 로 설정 화면을 열어 켜게 한다).

알림 데이터에 `link`(앱 안 주소, 예 `/reviews/123`)를 넣으면 누를 때 그 화면을 연다.
앱이 떠 있으면 웹에 `lite-push-open`(`{ url }`) 이벤트를 보내고, 웹이 `preventDefault()` 하지 않으면 그 주소로 이동한다.
`App/App.entitlements` 의 aps-environment 는 내보낼 때 Xcode 가 production 으로 바꾼다. `sandbox: true` 토큰(Xcode 로 바로 깐 빌드)은 APNs 시험 서버로 보내야 한다.

서버에 넣을 키: developer.apple.com → Keys → + → Apple Push Notifications service (APNs) → .p8 받기 (레포에 넣지 않는다).
`APNS_KEY_ID` · `APNS_TEAM_ID` · `APNS_KEY`(.p8 내용) · 토픽은 번들 ID.
