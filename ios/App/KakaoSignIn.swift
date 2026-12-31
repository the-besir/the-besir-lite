import KakaoSDKAuth
import KakaoSDKCommon
import KakaoSDKUser
import UIKit
import WebKit

/// 카카오 로그인을 웹 화면(계정 · 비밀번호 입력) 대신 깔려 있는 카카오톡 앱으로 한다 (2027-01-01).
/// 웹의 '/auth/kakao' 가 kauth.kakao.com/oauth/authorize?...&state=... 로 가려 하면 WebViewController 가 막고 이걸 부른다.
/// 카카오톡에서 받은 액세스 토큰과 그 state 를 웹의 카카오 콜백(/auth/callback/kakao)에 form POST 로 넘긴다.
/// 웹이 state 쿠키를 확인하고, 서버는 토큰이 우리 카카오 앱(KAKAO_APP_ID) 것인지 확인한다.
/// 카카오톡이 없거나 네이티브 앱 키가 비어 있으면 예전처럼 웹 화면으로 한다.
final class KakaoSignIn {
    private weak var webView: WKWebView?
    private weak var host: UIViewController?
    private let callback: URL
    private let state: String
    private var keepAlive: KakaoSignIn?

    private static var appKey: String {
        (Bundle.main.object(forInfoDictionaryKey: "KakaoNativeAppKey") as? String)?.trimmingCharacters(in: .whitespaces) ?? ""
    }

    /// 앱이 켜질 때 한 번
    static func setup() {
        guard !appKey.isEmpty else { return }
        KakaoSDK.initSDK(appKey: appKey)
    }

    /// 카카오톡으로 로그인할 수 있나 (키가 있고 카카오톡이 깔려 있음)
    static var available: Bool {
        !appKey.isEmpty && UIApplication.shared.canOpenURL(URL(string: "kakaokompassauth://authorize")!)
    }

    /// 카카오 로그인 시작 주소인가
    static func isAuthorize(_ url: URL) -> Bool {
        url.host?.lowercased() == "kauth.kakao.com" && url.path.hasPrefix("/oauth/authorize")
    }

    init(webView: WKWebView, host: UIViewController, origin: URL, authorizeURL: URL) {
        self.webView = webView
        self.host = host
        var c = URLComponents()
        c.scheme = origin.scheme
        c.host = origin.host
        c.port = origin.port
        c.path = "/auth/callback/kakao"
        callback = c.url ?? AppConfig.startURL.appendingPathComponent("auth/callback/kakao")
        state = URLComponents(url: authorizeURL, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "state" }?.value ?? ""
    }

    func start() {
        keepAlive = self
        UserApi.shared.loginWithKakaoTalk { [weak self] token, error in
            guard let self else { return }
            defer { self.keepAlive = nil }
            if let error {
                // 사용자가 취소했으면 조용히 로그인 화면에 남는다
                if case let SdkError.ClientFailed(reason, _) = error, reason == .Cancelled { return }
                return self.fail("카카오 로그인에 실패했어요. 다시 시도해 주세요.")
            }
            guard let token else { return self.fail("카카오 로그인 정보를 받지 못했어요. 다시 시도해 주세요.") }
            self.post(["access_token": token.accessToken, "state": self.state])
        }
    }

    /// 웹뷰에서 콜백으로 form POST (state 쿠키를 같이 보내고, 로그인 쿠키가 웹뷰에 남게 웹뷰가 직접 보낸다)
    private func post(_ fields: [String: String]) {
        guard let data = try? JSONSerialization.data(withJSONObject: ["action": callback.absoluteString, "fields": fields]),
              let json = String(data: data, encoding: .utf8)
        else { return fail("카카오 로그인 정보를 넘기지 못했어요.") }
        let js = """
        (function (d) {
          var f = document.createElement('form');
          f.method = 'POST'; f.action = d.action; f.style.display = 'none';
          Object.keys(d.fields).forEach(function (k) {
            var i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = d.fields[k]; f.appendChild(i);
          });
          document.body.appendChild(f); f.submit();
        })(\(json));
        """
        webView?.evaluateJavaScript(js)
    }

    private func fail(_ message: String) {
        guard let host else { return }
        var top: UIViewController = host
        while let p = top.presentedViewController, !p.isBeingDismissed { top = p }
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "확인", style: .default))
        top.present(a, animated: true)
    }
}
