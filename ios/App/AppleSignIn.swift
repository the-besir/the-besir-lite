import AuthenticationServices
import UIKit
import WebKit

/// 애플 로그인을 웹 화면(appleid.apple.com) 대신 iOS 기본 창으로 한다.
/// 웹의 '/login' 이 appleid.apple.com/auth/authorize 로 가려 하면 WebViewController 가 막고 이걸 부른다.
/// 받은 id_token(audience = 번들 ID)을 웹의 애플 콜백(/auth/callback/apple)에 form POST 로 넘긴다 — 웹 로그인과 같은 길.
/// 서버는 APPLE_CLIENT_ID 에 번들 ID(kr.thebesir.lite)만 있으면 검증한다 (Services ID · 애플 로그인 키는 필요 없다).
final class AppleSignIn: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    private weak var webView: WKWebView?
    private weak var host: UIViewController?
    private let callback: URL
    private var keepAlive: AppleSignIn?

    /// 애플 로그인 시작 주소인가
    static func isAuthorize(_ url: URL) -> Bool {
        url.host?.lowercased() == "appleid.apple.com" && url.path.hasPrefix("/auth/authorize")
    }

    init(webView: WKWebView, host: UIViewController, origin: URL) {
        self.webView = webView
        self.host = host
        var c = URLComponents()
        c.scheme = origin.scheme
        c.host = origin.host
        c.port = origin.port
        c.path = "/auth/callback/apple"
        callback = c.url ?? AppConfig.startURL.appendingPathComponent("auth/callback/apple")
    }

    func start() {
        keepAlive = self
        let req = ASAuthorizationAppleIDProvider().createRequest()
        req.requestedScopes = [.fullName, .email]
        let c = ASAuthorizationController(authorizationRequests: [req])
        c.delegate = self
        c.presentationContextProvider = self
        c.performRequests()
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        host?.view.window ?? UIWindow()
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        defer { keepAlive = nil }
        guard let cred = authorization.credential as? ASAuthorizationAppleIDCredential,
              let tokenData = cred.identityToken, let idToken = String(data: tokenData, encoding: .utf8)
        else { return fail("애플 로그인 정보를 받지 못했어요. 다시 시도해 주세요.") }
        var fields: [String: String] = ["id_token": idToken]
        // 이름 · 이메일은 처음 로그인할 때만 온다. 웹 로그인과 같은 모양({ name: { firstName, lastName }, email })으로 넘긴다
        var name: [String: String] = [:]
        if let g = cred.fullName?.givenName, !g.isEmpty { name["firstName"] = g }
        if let f = cred.fullName?.familyName, !f.isEmpty { name["lastName"] = f }
        var user: [String: Any] = [:]
        if !name.isEmpty { user["name"] = name }
        if let e = cred.email { user["email"] = e }
        if !user.isEmpty, let d = try? JSONSerialization.data(withJSONObject: user), let s = String(data: d, encoding: .utf8) { fields["user"] = s }
        post(fields)
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        defer { keepAlive = nil }
        let code = (error as? ASAuthorizationError)?.code
        // 사용자가 닫았으면 조용히 로그인 화면에 남는다
        if code == .canceled { return }
        fail("애플 로그인에 실패했어요. (\((error as NSError).code))")
    }

    /// 웹뷰에서 콜백으로 form POST (쿠키가 웹뷰에 남게 웹뷰가 직접 보낸다)
    private func post(_ fields: [String: String]) {
        guard let data = try? JSONSerialization.data(withJSONObject: ["action": callback.absoluteString, "fields": fields]),
              let json = String(data: data, encoding: .utf8)
        else { return fail("애플 로그인 정보를 넘기지 못했어요.") }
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
