# Android

사장님 웹(app.<도메인>)을 띄우는 WebView 셸. 앱은 하나다 (flavor 없음).

| 앱 이름 | applicationId | 여는 주소 |
|---|---|---|
| 더비서 라이트 | kr.thebesir.lite | https://lite.the-besir.com |

이름 · ID · 주소 · 버전(versionCode, versionName)은 `app/build.gradle.kts` 에서 바꾼다. versionCode 는 올릴 때마다 +1.
AGP 8.13 · Gradle 8.14.3 · Kotlin 2.2 · compileSdk/targetSdk 36 · minSdk 26.

## 열기
Android Studio 에서 `aos` 폴더를 연다. 명령줄은 `./gradlew` (JDK 는 Android Studio 내장 것을 쓰면 된다:
`export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"`). SDK 위치는 `local.properties` 의 `sdk.dir`(레포 제외).

```bash
./gradlew assembleDebug                                          # app/build/outputs/apk/debug/app-debug.apk
./gradlew installDebug -PliteStartUrl=http://10.0.2.2:16000      # 에뮬레이터에서 맥의 로컬 app 개발 서버 열기 (debug 만)
```
개발 빌드는 크롬 `chrome://inspect` 로 웹뷰를 검사할 수 있고, `src/debug/res/xml/network_security_config.xml` 로 10.0.2.2 · localhost 만 http 를 연다.

## 구성
| 파일 | 내용 |
|---|---|
| `app/src/main/java/kr/thebesir/lite/MainActivity.kt` | 웹뷰. 앱 호스트는 앱 안에서, 다른 주소는 Custom Tab, tel: · intent: 등은 해당 앱. 사진 올리기(카메라 포함), 미리보기 창, 인쇄, 첨부파일 받기, 뒤로 가기 = 웹 방문 기록 뒤로, 연결 오류 화면, 화면 끝까지 그리기(안전 영역 → 웹) |
| `app/src/main/java/kr/thebesir/lite/PushService.kt` | FCM 푸시 받기 → 알림 그리기, 누르면 link 열기 |
| `../app-bridge/bridge.js` | iOS 와 같이 쓰는 스크립트 (assets 로 들어간다). `window.liteApp` API · 이벤트 (사용법은 파일 맨 위 주석) |
| `app/src/main/res/drawable/ic_launcher_foreground.xml` · `mipmap-anydpi-v26/` | 적응형 아이콘 (자리표시: 남색 바탕 흰 L, 테마 아이콘 포함) |
| `app/src/main/ic_launcher-playstore.png` | Play 스토어 아이콘 512px (자리표시) |

- 화면: edge-to-edge 로 상태바 · 내비게이션 바 밑까지 그린다. 앱이 그 크기를 `window.__liteInsets` 로 넘기면 bridge 가
  CSS 변수 `--lite-safe-top` · `--lite-safe-bottom` · `--lite-safe-left` · `--lite-safe-right` 에 넣는다(키보드가 열리면 bottom 0, 웹뷰가 키보드만큼 줄어든다).
  웹은 `var(--lite-safe-top, env(safe-area-inset-top, 0px))` 처럼 쓴다.
- 사진 올리기: `<input type="file" accept="image/*">` 는 사진 · 파일 고르기와 카메라 찍기를 같이 보여 준다(`capture` 속성이면 카메라 바로).
  카메라 앱에 맡기므로 CAMERA 권한은 없다.
- 웹에서 앱인지는 User-Agent 끝의 `TheBesirLite/1.0.0 Android` 또는 `window.liteApp` 으로 안다.

## 출시 준비 상태 (2026-12-22)
| 항목 | 상태 |
|---|---|
| applicationId · 주소 | 됨 (kr.thebesir.lite · lite.the-besir.com) |
| 아이콘 · 색 | 됨 (더비서 로고, 512px · 그래픽 이미지는 `docs/store/`) |
| 업로드 키 | 됨 (`upload.jks` · `keystore.properties`, 레포 제외 — 1Password 에도 보관할 것) |
| 서명 aab | 됨 (`./gradlew bundleRelease`) |
| 푸시 | **아직** — Firebase 프로젝트 · `app/google-services.json` · 서버 `FCM_SERVICE_ACCOUNT` |
| Play Console 앱 | **아직** — 개발자 계정(사업자 등록 뒤 조직 계정 권장). 개인 계정이면 비공개 테스트 12명 · 14일이 먼저다 |
| 스토어 글 · 데이터 보안 · 콘텐츠 등급 | `docs/store/README.md`. 스크린샷은 아직 |

## 서명 · 빌드
```bash
cd aos
keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
cp keystore.properties.example keystore.properties   # 비밀번호 채우기
./gradlew bundleRelease
# → app/build/outputs/bundle/release/app-release.aab
```
업로드 키(`upload.jks`)와 `keystore.properties` 는 레포에 넣지 않는다(.gitignore). 잃어버리면 Play Console 에서 업로드 키 재설정을 요청해야 하니 1Password 등에 같이 보관한다.
앱 서명은 Play App Signing(Google 보관)을 쓴다.

## 푸시 알림
`PushService.kt` + `MainActivity.askPush()`. Firebase(FCM)를 쓴다. `app/google-services.json` 이 있을 때만 켜진다(없으면 푸시 없이 빌드되고 `liteApp.requestPush()` 는 `null`, 레포 제외).
1. Firebase 콘솔에서 프로젝트를 만들고 Android 앱(applicationId)을 등록한다
2. google-services.json 을 받아 `aos/app/google-services.json` 에 둔다
3. 프로젝트 설정 → 서비스 계정 → 새 비공개 키(JSON) → 서버 환경변수에 넣는다 (레포에 넣지 않는다)

웹이 `liteApp.requestPush()` 를 부르면 Android 13+ 는 알림 권한을 묻고, 토큰을 `lite-push-token`(`{ token, platform: 'android', sandbox: false }`) 이벤트로 돌려준다.
서버는 데이터 메시지(`title` · `body` · `link`)로 보내고 앱이 알림을 그린다. 알림을 누르면 link(앱 안 주소, 예 `/reviews/123`)를 연다.
앱이 떠 있으면 웹에 `lite-push-open`(`{ url }`) 이벤트를 보내고, 웹이 `preventDefault()` 하지 않으면 그 주소로 이동한다.
