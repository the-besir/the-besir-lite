# bridge.js 가 부르는 window.LiteAndroid.postMessage (WEB_MESSAGE_LISTENER 가 없는 오래된 웹뷰용)
-keepclassmembers class kr.thebesir.lite.MainActivity$Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
