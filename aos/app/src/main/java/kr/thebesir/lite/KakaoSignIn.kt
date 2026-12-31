package kr.thebesir.lite

import android.app.Activity
import android.content.Context
import android.net.Uri
import android.webkit.WebView
import androidx.appcompat.app.AlertDialog
import com.kakao.sdk.common.KakaoSdk
import com.kakao.sdk.common.model.ClientError
import com.kakao.sdk.common.model.ClientErrorCause
import com.kakao.sdk.user.UserApiClient
import org.json.JSONObject

/**
 * 카카오 로그인을 웹 화면(계정 · 비밀번호 입력) 대신 깔려 있는 카카오톡 앱으로 한다 (2027-01-01). iOS 의 KakaoSignIn.swift 와 같다.
 * 웹의 '/auth/kakao' 가 kauth.kakao.com/oauth/authorize?...&state=... 로 가려 하면 MainActivity 가 막고 이걸 부른다.
 * 카카오톡에서 받은 액세스 토큰과 그 state 를 웹의 카카오 콜백(/auth/callback/kakao)에 form POST 로 넘긴다.
 * 웹이 state 쿠키를 확인하고, 서버는 토큰이 우리 카카오 앱(KAKAO_APP_ID) 것인지 확인한다.
 * 카카오톡이 없거나 네이티브 앱 키가 비어 있으면 예전처럼 웹 화면으로 한다.
 */
object KakaoSignIn {
    private val key get() = BuildConfig.KAKAO_KEY.trim()

    /** 앱이 켜질 때 한 번 */
    fun setup(context: Context) {
        if (key.isNotEmpty()) KakaoSdk.init(context.applicationContext, key)
    }

    /** 카카오톡으로 로그인할 수 있나 (키가 있고 카카오톡이 깔려 있음) */
    fun available(context: Context): Boolean =
        key.isNotEmpty() && UserApiClient.instance.isKakaoTalkLoginAvailable(context)

    /** 카카오 로그인 시작 주소인가 */
    fun isAuthorize(uri: Uri): Boolean =
        uri.host?.lowercase() == "kauth.kakao.com" && (uri.path ?: "").startsWith("/oauth/authorize")

    fun start(activity: Activity, webView: WebView, origin: Uri, authorize: Uri) {
        val state = authorize.getQueryParameter("state") ?: ""
        val callback = origin.buildUpon().path("/auth/callback/kakao").clearQuery().fragment(null).build().toString()
        UserApiClient.instance.loginWithKakaoTalk(activity) { token, error ->
            if (error != null) {
                // 사용자가 취소했으면 조용히 로그인 화면에 남는다
                if (error is ClientError && error.reason == ClientErrorCause.Cancelled) return@loginWithKakaoTalk
                return@loginWithKakaoTalk fail(activity, "카카오 로그인에 실패했어요. 다시 시도해 주세요.")
            }
            if (token == null) return@loginWithKakaoTalk fail(activity, "카카오 로그인 정보를 받지 못했어요. 다시 시도해 주세요.")
            post(webView, callback, mapOf("access_token" to token.accessToken, "state" to state))
        }
    }

    /** 웹뷰에서 콜백으로 form POST (state 쿠키를 같이 보내고, 로그인 쿠키가 웹뷰에 남게 웹뷰가 직접 보낸다) */
    private fun post(webView: WebView, action: String, fields: Map<String, String>) {
        val d = JSONObject().put("action", action).put("fields", JSONObject(fields))
        val js = """
            (function (d) {
              var f = document.createElement('form');
              f.method = 'POST'; f.action = d.action; f.style.display = 'none';
              Object.keys(d.fields).forEach(function (k) {
                var i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = d.fields[k]; f.appendChild(i);
              });
              document.body.appendChild(f); f.submit();
            })($d);
        """.trimIndent()
        webView.post { webView.evaluateJavascript(js, null) }
    }

    private fun fail(activity: Activity, message: String) {
        if (activity.isFinishing) return
        AlertDialog.Builder(activity).setMessage(message).setPositiveButton("확인", null).show()
    }
}
