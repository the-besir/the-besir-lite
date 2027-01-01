# bridge.js 가 부르는 window.LiteAndroid.postMessage (WEB_MESSAGE_LISTENER 가 없는 오래된 웹뷰용)
-keepclassmembers class kr.thebesir.lite.MainActivity$Bridge {
    @android.webkit.JavascriptInterface <methods>;
}

# 카카오 SDK 가 쓰는 OkHttp 의 선택 의존성 (없어도 된다)
-dontwarn org.bouncycastle.jsse.**
-dontwarn org.conscrypt.**
-dontwarn org.openjsse.**
