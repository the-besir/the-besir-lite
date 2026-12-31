package kr.thebesir.lite

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import org.json.JSONException
import org.json.JSONObject
import java.io.File

/** 소셜 로그인 화면 호스트 (카카오 · 네이버 · 애플) */
private val LOGIN_HOSTS = setOf("kauth.kakao.com", "accounts.kakao.com", "appleid.apple.com")

/**
 * 앱 화면 전체. 사장님 웹(app.<도메인>)을 웹뷰로 띄운다. iOS 의 WebViewController 와 같은 규칙.
 * - 앱 호스트(BuildConfig.HOSTS)는 앱 안에서, 다른 http(s) 주소는 Custom Tab 으로, tel: · mailto: · intent: 등은 해당 앱으로 연다
 * - window.open 으로 연 창은 위에 덮는 화면으로 띄운다
 * - 공유 · 바깥 열기 · 테마 · 푸시 · 파일 받기 · 인쇄는 app-bridge/bridge.js(window.liteApp)가 보내는 메시지로 처리한다
 * - 화면 끝까지(edge-to-edge) 그린다. 상태바 · 내비게이션 바 · 노치 크기는 window.__liteInsets 로 웹에 넘겨
 *   웹이 CSS 변수 --lite-safe-top · bottom · left · right 로 비운다. 키보드가 열리면 그만큼 웹뷰를 줄인다
 * - 뒤로 가기: 미리보기 창 닫기 → 웹 방문 기록 뒤로 → 앱을 뒤로 보낸다
 */
class MainActivity : AppCompatActivity() {
    private lateinit var root: FrameLayout
    private lateinit var webView: WebView
    private lateinit var errorView: LinearLayout
    private var popupView: LinearLayout? = null
    private var popupWebView: WebView? = null

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var cameraFile: File? = null
    private var cameraUri: Uri? = null

    /** 지금 상태바 · 내비게이션 바 · 노치 (px). 키보드가 열려 있으면 bottom 은 0 */
    private var safe: Insets = Insets.NONE
    private var bars: Insets = Insets.NONE
    private var resumedOnce = false

    private val hosts: Set<String> by lazy {
        (BuildConfig.HOSTS.split(",") + (Uri.parse(BuildConfig.START_URL).host ?: ""))
            .map { it.trim().lowercase() }
            .filter { it.isNotEmpty() }
            .toSet()
    }
    private val bridgeJs: String by lazy { assets.open("bridge.js").bufferedReader().use { it.readText() } }
    private val fileAuthority get() = "$packageName.files"

    private val fileLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        val cb = fileCallback ?: return@registerForActivityResult
        fileCallback = null
        var uris: Array<Uri>? = null
        if (r.resultCode == RESULT_OK) {
            val data = r.data
            val clip = data?.clipData
            uris = when {
                clip != null && clip.itemCount > 0 -> Array(clip.itemCount) { clip.getItemAt(it).uri }
                data?.data != null -> arrayOf(data.data!!)
                cameraUri != null && (cameraFile?.length() ?: 0L) > 0L -> arrayOf(cameraUri!!)
                else -> null
            }
        }
        cb.onReceiveValue(uris)
    }

    /** 알림 권한(Android 13+)을 허용하면 기기 토큰을 웹에 넘긴다 */
    private val notifyPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) sendPushToken() else pushDenied()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)

        root = FrameLayout(this).apply { setBackgroundColor(getColor(R.color.bg)) }
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val imeOpen = ime.bottom > bars.bottom
            // 키보드만 웹뷰를 줄인다. 상태바 · 내비게이션 바 자리는 웹이 비운다
            v.setPadding(0, 0, 0, if (imeOpen) ime.bottom else 0)
            safe = Insets.of(bars.left, bars.top, bars.right, if (imeOpen) 0 else bars.bottom)
            sendInsets()
            popupView?.setPadding(bars.left, bars.top, bars.right, if (imeOpen) 0 else bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        KakaoSignIn.setup(this)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        CookieManager.getInstance().setAcceptCookie(true)
        webView = WebView(this)
        setUp(webView)
        root.addView(webView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))

        errorView = makeErrorView()
        root.addView(errorView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        setContentView(root)
        // 웹이 setTheme 을 부르기 전: 휴대폰 어둡게 모드를 따른다
        val night = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        setStatusBar(lightIcons = night)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    popupView != null -> closePopup()
                    webView.canGoBack() -> webView.goBack()
                    else -> moveTaskToBack(true)
                }
            }
        })

        // 알림을 눌러 앱이 켜졌으면 그 화면부터
        webView.loadUrl(linkOf(intent) ?: BuildConfig.START_URL)
    }

    /** 앱이 켜져 있을 때 알림을 누르면 (singleTask): 웹에 'lite-push-open', 안 되면 그 주소를 바로 연다 */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val link = linkOf(intent) ?: return
        closePopup()
        if (errorView.visibility == View.VISIBLE || !isInternal(Uri.parse(webView.url ?: "")) || webView.progress < 100) {
            errorView.visibility = View.GONE
            return webView.loadUrl(link)
        }
        val json = JSONObject().put("url", link)
        webView.evaluateJavascript("window.__liteOpen ? (window.__liteOpen($json), 1) : 0") { r ->
            if (r != "1") webView.loadUrl(link)
        }
    }

    /** 알림의 link("/reviews/1" 또는 앱 호스트의 전체 주소) → 전체 주소. 바깥 주소는 열지 않는다 */
    private fun linkOf(intent: Intent?): String? {
        val link = intent?.getStringExtra(PushService.EXTRA_LINK)?.takeIf { it.isNotBlank() } ?: return null
        intent.removeExtra(PushService.EXTRA_LINK)
        if (link.startsWith("/") && !link.startsWith("//")) {
            val start = Uri.parse(BuildConfig.START_URL)
            return "${start.scheme}://${start.encodedAuthority}$link"
        }
        return link.takeIf { isInternal(Uri.parse(it)) }
    }

    // ───────── 푸시 알림: 웹이 liteApp.requestPush() 를 부르면 권한을 묻고 FCM 토큰을 돌려준다

    private fun askPush() {
        // app/google-services.json 없이 만든 빌드는 푸시가 없다
        if (FirebaseApp.getApps(this).isEmpty()) return pushDenied()
        PushService.channel(this)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notifyPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
            return
        }
        sendPushToken()
    }

    private fun sendPushToken() {
        FirebaseMessaging.getInstance().token
            .addOnSuccessListener { t ->
                if (t.isNullOrEmpty()) return@addOnSuccessListener pushDenied()
                val json = JSONObject()
                    .put("platform", "android")
                    .put("token", t)
                    .put("sandbox", false)
                runJs("window.__litePushToken && window.__litePushToken($json)")
            }
            .addOnFailureListener { pushDenied() }
    }

    private fun pushDenied() = runJs("window.__litePushDenied && window.__litePushDenied()")

    /** 휴대폰 설정 › 이 앱 알림 */
    private fun openNotificationSettings() {
        val i = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        try {
            startActivity(i)
        } catch (e: ActivityNotFoundException) {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
        }
    }

    private fun runJs(js: String) {
        if (::webView.isInitialized) webView.evaluateJavascript(js, null)
    }

    /** 안전 영역을 CSS px(= dp)로 웹에 넘긴다 */
    private fun sendInsets() {
        if (!::webView.isInitialized) return
        val d = resources.displayMetrics.density
        val json = JSONObject()
            .put("top", safe.top / d)
            .put("right", safe.right / d)
            .put("bottom", safe.bottom / d)
            .put("left", safe.left / d)
        runJs("window.__liteInsets && window.__liteInsets($json)")
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        // 백그라운드에서 다시 앞으로 → 웹에 'lite-resume' (처음 켤 때는 보내지 않는다)
        if (resumedOnce) runJs("window.__liteResume && window.__liteResume()")
        resumedOnce = true
    }

    override fun onPause() {
        webView.onPause()
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        popupWebView?.destroy()
        webView.destroy()
        super.onDestroy()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setUp(w: WebView) {
        w.setBackgroundColor(Color.TRANSPARENT)
        // 앱처럼: 가로 스크롤바 · 확대를 끈다 (웹 쪽은 bridge.js). 당겨서 새로고침은 웹이 한다
        w.isHorizontalScrollBarEnabled = false
        w.settings.apply {
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            javaScriptEnabled = true
            domStorageEnabled = true
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            allowFileAccess = false
            allowContentAccess = true
            // 웹에서 앱인지 알 수 있게 붙인다. 예: "TheBesirLite/1.0.0 Android" (bridge.js 도 이 값으로 platform · version 을 안다)
            userAgentString = "$userAgentString TheBesirLite/${BuildConfig.VERSION_NAME} Android"
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, false)

        val origins = hosts.flatMap { listOf("https://$it", "http://$it") }.toSet() +
            Uri.parse(BuildConfig.START_URL).let { "${it.scheme}://${it.encodedAuthority}" }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            // 앱 호스트 페이지에만 window.LiteAndroid 를 넣는다
            WebViewCompat.addWebMessageListener(w, "LiteAndroid", origins) { view, message, _, _, _ ->
                message.data?.let { onMessage(view, it) }
            }
        } else {
            w.addJavascriptInterface(Bridge(w), "LiteAndroid")
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(w, bridgeJs, origins)
        }

        w.webViewClient = Client()
        w.webChromeClient = Chrome()
        w.setDownloadListener { url, userAgent, disposition, mime, _ -> download(url, userAgent, disposition, mime) }
    }

    /** WEB_MESSAGE_LISTENER 가 없는 오래된 웹뷰용. 앱 호스트 페이지일 때만 받는다 */
    inner class Bridge(private val w: WebView) {
        @JavascriptInterface
        fun postMessage(json: String) {
            runOnUiThread { if (isInternal(Uri.parse(w.url ?: ""))) onMessage(w, json) }
        }
    }

    private fun onMessage(view: WebView, json: String) {
        val o = try {
            JSONObject(json)
        } catch (e: JSONException) {
            return
        }
        val main = view === webView
        when (o.optString("type")) {
            "ready" -> if (main) sendInsets()
            "share" -> shareText(o.optString("title"), o.optString("text"), o.optString("url"))
            "open" -> openExternal(o.optString("url"))
            "theme" -> if (main) applyTheme(o.optString("statusBar"), o.optString("background"))
            "push" -> if (main) askPush()
            "settings" -> openNotificationSettings()
            "download" -> shareFile(o.optString("name"), o.optString("mime"), o.optString("data"))
            "print" -> printPage(popupWebView ?: view)
        }
    }

    /** 소셜 로그인 화면: 웹뷰 안에서 열어야 로그인 쿠키가 앱에 남는다. 브리지 · 푸시 링크 신뢰 판단에는 쓰지 않는다 */
    private fun isLoginPage(uri: Uri): Boolean =
        uri.scheme.equals("https", ignoreCase = true) && (uri.host?.lowercase() ?: "") in LOGIN_HOSTS

    private fun isInternal(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase()
        return (scheme == "https" || scheme == "http") && hosts.contains(uri.host?.lowercase() ?: "")
    }

    /** true 면 웹뷰가 열지 않는다 */
    private fun route(view: WebView, uri: Uri): Boolean {
        when (uri.scheme?.lowercase()) {
            "http", "https" -> {
                // 카카오 로그인은 카카오톡이 깔려 있으면 카카오톡 앱으로 (없으면 아래에서 웹 화면으로)
                if (view === webView && KakaoSignIn.isAuthorize(uri) && KakaoSignIn.available(this)) {
                    val cur = Uri.parse(webView.url ?: "").takeIf { isInternal(it) } ?: Uri.parse(BuildConfig.START_URL)
                    KakaoSignIn.start(this, webView, cur, uri)
                    return true
                }
                // 앱 호스트 · 소셜 로그인 화면(카카오 · 네이버 · 애플)은 앱 안에서 연다
                if (isInternal(uri) || isLoginPage(uri)) return false
                openTab(uri)
                // 빈 미리보기 창이 바깥 주소로 가려던 것이면 창을 닫는다
                // (getUrl 은 이미 가려던 주소를 돌려주므로 방문 기록으로 판단한다)
                if (view === popupWebView && view.copyBackForwardList().size == 0) root.post { closePopup() }
                return true
            }
            "about", "blob", "data", "javascript" -> return false
            else -> {
                launchExternal(uri)
                return true
            }
        }
    }

    /** tel: · sms: · mailto: · intent:(카카오톡 · 결제 앱 등) */
    private fun launchExternal(uri: Uri) {
        if (uri.scheme.equals("intent", ignoreCase = true)) {
            try {
                val intent = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)
                    .addCategory(Intent.CATEGORY_BROWSABLE)
                    .setComponent(null)
                try {
                    startActivity(intent)
                } catch (e: ActivityNotFoundException) {
                    val fallback = intent.getStringExtra("browser_fallback_url")
                    if (fallback != null) openTab(Uri.parse(fallback)) else toast(R.string.no_app)
                }
            } catch (e: Exception) {
                toast(R.string.no_app)
            }
            return
        }
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (e: ActivityNotFoundException) {
            toast(R.string.no_app)
        }
    }

    /** liteApp.openExternal(url): 앱 밖(기본 브라우저 · 해당 앱)으로 연다 */
    private fun openExternal(url: String) {
        val uri = Uri.parse(url)
        when (uri.scheme?.lowercase()) {
            null, "javascript", "file", "data", "blob", "about", "content" -> return
            "intent" -> launchExternal(uri)
            else -> try {
                startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
            } catch (e: ActivityNotFoundException) {
                toast(R.string.no_app)
            }
        }
    }

    private fun openTab(uri: Uri) {
        try {
            CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(this, uri)
        } catch (e: ActivityNotFoundException) {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, uri))
            } catch (e2: ActivityNotFoundException) {
                toast(R.string.no_app)
            }
        }
    }

    private inner class Client : WebViewClient() {
        // 오류가 난 로드에도 기본 오류 페이지가 그려져 onPageCommitVisible 이 불린다. 그때 오류 화면을 숨기지 않게 한다
        private var failed = false

        override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
            if (view === webView) failed = false
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame) return false
            return route(view, request.url)
        }

        override fun onPageCommitVisible(view: WebView, url: String?) {
            if (view === webView && !failed) errorView.visibility = View.GONE
            if (view === webView) sendInsets()
        }

        override fun onPageFinished(view: WebView, url: String?) {
            // DOCUMENT_START_SCRIPT 가 없는 웹뷰용. bridge.js 는 두 번 넣어도 한 번만 돈다
            if (isInternal(Uri.parse(url ?: ""))) view.evaluateJavascript(bridgeJs, null)
            if (view === webView) sendInsets()
            CookieManager.getInstance().flush()
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame && view === webView) {
                failed = true
                errorView.visibility = View.VISIBLE
            }
        }

        override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean {
            // 웹뷰 렌더러가 죽으면 화면을 새로 만든다 (웹뷰 정리는 onDestroy 에서)
            recreate()
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: android.os.Message): Boolean {
            val child = WebView(this@MainActivity)
            setUp(child)
            showPopup(child)
            (resultMsg.obj as WebView.WebViewTransport).webView = child
            resultMsg.sendToTarget()
            return true
        }

        // 웹의 카메라 · 마이크 직접 사용(getUserMedia)은 쓰지 않는다. 사진은 file input 으로 올린다
        override fun onPermissionRequest(request: PermissionRequest) {
            request.deny()
        }

        override fun onCloseWindow(window: WebView) {
            if (window === popupWebView) root.post { closePopup() }
        }

        // 기본 대화상자는 제목에 'The page at "주소" says:' 가 붙는다
        override fun onJsAlert(view: WebView, url: String?, message: String?, result: JsResult): Boolean {
            AlertDialog.Builder(this@MainActivity)
                .setMessage(message)
                .setPositiveButton(R.string.ok) { _, _ -> result.confirm() }
                .setOnCancelListener { result.confirm() }
                .show()
            return true
        }

        override fun onJsConfirm(view: WebView, url: String?, message: String?, result: JsResult): Boolean {
            AlertDialog.Builder(this@MainActivity)
                .setMessage(message)
                .setNegativeButton(R.string.cancel) { _, _ -> result.cancel() }
                .setPositiveButton(R.string.ok) { _, _ -> result.confirm() }
                .setOnCancelListener { result.cancel() }
                .show()
            return true
        }

        override fun onJsPrompt(view: WebView, url: String?, message: String?, defaultValue: String?, result: JsPromptResult): Boolean {
            val input = EditText(this@MainActivity).apply { setText(defaultValue) }
            AlertDialog.Builder(this@MainActivity)
                .setMessage(message)
                .setView(input)
                .setNegativeButton(R.string.cancel) { _, _ -> result.cancel() }
                .setPositiveButton(R.string.ok) { _, _ -> result.confirm(input.text.toString()) }
                .setOnCancelListener { result.cancel() }
                .show()
            return true
        }

        /** <input type="file">: 사진 · 파일 고르기. 사진을 받는 칸이면 카메라로 찍기도 같이 보여 준다 */
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback

            val pick = params.createIntent()
            if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)

            val accepts = params.acceptTypes.filter { it.isNotBlank() }
            val image = accepts.isEmpty() || accepts.any { it.startsWith("image") || it == "*/*" || it.startsWith(".") }
            val extras = mutableListOf<Intent>()
            cameraFile = null
            cameraUri = null
            if (image) {
                val dir = File(cacheDir, "camera").apply { mkdirs() }
                val f = File(dir, "photo_${System.currentTimeMillis()}.jpg")
                val uri = FileProvider.getUriForFile(this@MainActivity, fileAuthority, f)
                val cam = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
                    .putExtra(MediaStore.EXTRA_OUTPUT, uri)
                    .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                if (cam.resolveActivity(packageManager) != null) {
                    cameraFile = f
                    cameraUri = uri
                    extras += cam
                }
            }
            // capture 속성(<input capture>)이면 카메라를 바로 연다
            val direct = params.isCaptureEnabled && extras.isNotEmpty()
            val launch = if (direct) {
                extras.first()
            } else {
                Intent.createChooser(pick, getString(R.string.choose_file))
                    .putExtra(Intent.EXTRA_INITIAL_INTENTS, extras.toTypedArray())
            }
            try {
                fileLauncher.launch(launch)
            } catch (e: ActivityNotFoundException) {
                fileCallback = null
                callback.onReceiveValue(null)
            }
            return true
        }
    }

    /** window.open 으로 연 창을 위에 덮는다. 위 막대에 닫기 · 인쇄 */
    private fun showPopup(child: WebView) {
        closePopup()
        val bg = getColor(R.color.bg)
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(Button(context, null, android.R.attr.borderlessButtonStyle).apply {
                setText(R.string.close)
                setOnClickListener { closePopup() }
            })
            addView(View(context), LinearLayout.LayoutParams(0, 1, 1f))
            addView(Button(context, null, android.R.attr.borderlessButtonStyle).apply {
                setText(R.string.print)
                setOnClickListener { printPage(child) }
            })
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(bg)
            isClickable = true
            setPadding(bars.left, bars.top, bars.right, safe.bottom)
            addView(bar, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(child, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        }
        root.addView(box, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        popupView = box
        popupWebView = child
    }

    private fun closePopup() {
        popupView?.let { root.removeView(it) }
        popupWebView?.destroy()
        popupView = null
        popupWebView = null
    }

    private fun printPage(target: WebView) {
        val pm = getSystemService(PrintManager::class.java) ?: return
        val name = target.title?.takeIf { it.isNotBlank() && it != "about:blank" } ?: getString(R.string.app_name)
        pm.print(name, target.createPrintDocumentAdapter(name), PrintAttributes.Builder().build())
    }

    /** liteApp.share({ title, text, url }) → 공유 시트 */
    private fun shareText(title: String, text: String, url: String) {
        val body = listOf(text, url).map { it.trim() }.filter { it.isNotEmpty() }.joinToString("\n")
        if (body.isEmpty() && title.isBlank()) return
        val send = Intent(Intent.ACTION_SEND)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_TEXT, body.ifEmpty { title })
        if (title.isNotBlank()) send.putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TITLE, title)
        startActivity(Intent.createChooser(send, title.ifBlank { getString(R.string.share) }))
    }

    /** bridge.js 가 보낸 파일(blob · data 다운로드)을 임시로 저장하고 공유 시트를 연다 (iOS 와 같게) */
    private fun shareFile(name: String, mime: String, base64: String) {
        val bytes = try {
            Base64.decode(base64, Base64.DEFAULT)
        } catch (e: IllegalArgumentException) {
            return
        }
        val dir = File(cacheDir, "shared/${System.currentTimeMillis()}").apply { mkdirs() }
        val safeName = name.replace(Regex("[/\\\\:]"), "_").ifBlank { "download" }
        val file = File(dir, safeName).apply { writeBytes(bytes) }
        val uri = FileProvider.getUriForFile(this, fileAuthority, file)
        val send = Intent(Intent.ACTION_SEND)
            .setType(mime.substringBefore(';').ifBlank { "application/octet-stream" })
            .putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        startActivity(Intent.createChooser(send, getString(R.string.share_file)))
    }

    /** 서버가 첨부파일로 내려 주는 주소 (blob · data 는 bridge.js 가 처리) */
    private fun download(url: String, userAgent: String, disposition: String?, mime: String?) {
        if (!url.startsWith("http")) return
        val name = URLUtil.guessFileName(url, disposition, mime)
        val req = DownloadManager.Request(Uri.parse(url)).apply {
            CookieManager.getInstance().getCookie(url)?.let { addRequestHeader("Cookie", it) }
            addRequestHeader("User-Agent", userAgent)
            setMimeType(mime)
            setTitle(name)
            setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            } else {
                setDestinationInExternalFilesDir(this@MainActivity, Environment.DIRECTORY_DOWNLOADS, name)
            }
        }
        getSystemService(DownloadManager::class.java)?.enqueue(req)
        toast(R.string.download_started)
    }

    /** liteApp.setTheme({ statusBar: 'light' | 'dark', background: '#RRGGBB' }) */
    private fun applyTheme(statusBar: String, background: String) {
        setStatusBar(lightIcons = statusBar == "light")
        parseColor(background)?.let {
            root.setBackgroundColor(it)
            window.setBackgroundDrawable(ColorDrawable(it))
        }
    }

    /** lightIcons: 흰 글자 · 아이콘 (어두운 화면용) */
    private fun setStatusBar(lightIcons: Boolean) {
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !lightIcons
            isAppearanceLightNavigationBars = !lightIcons
        }
    }

    private fun parseColor(s: String): Int? {
        var h = s.trim()
        if (!h.startsWith("#")) return null
        if (h.length == 4) h = "#" + h.substring(1).map { "$it$it" }.joinToString("")
        if (h.length != 7) return null
        return try {
            Color.parseColor(h)
        } catch (e: IllegalArgumentException) {
            null
        }
    }

    private fun makeErrorView(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setBackgroundColor(getColor(R.color.bg))
        setPadding(64, 0, 64, 0)
        visibility = View.GONE
        isClickable = true
        addView(TextView(context).apply {
            setText(R.string.error_network)
            setTextColor(getColor(R.color.text_muted))
            textSize = 15f
            gravity = Gravity.CENTER
        })
        addView(Button(context).apply {
            setText(R.string.retry)
            setOnClickListener {
                errorView.visibility = View.GONE
                if (webView.url.isNullOrEmpty()) webView.loadUrl(BuildConfig.START_URL) else webView.reload()
            }
        }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = 32 })
    }

    private fun toast(res: Int) = Toast.makeText(this, res, Toast.LENGTH_SHORT).show()
}
