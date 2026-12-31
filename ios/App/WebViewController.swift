import SafariServices
import UIKit
import WebKit

/// 앱 화면 전체. 사장님 웹(app.<도메인>)을 웹뷰로 띄운다.
/// - 앱 호스트(AppConfig.hosts)는 앱 안에서, 다른 http(s) 주소는 Safari 화면으로, tel: · mailto: 등은 해당 앱으로 연다
/// - window.open 으로 연 창은 아래에서 올라오는 시트로 띄운다
/// - 공유 · 바깥 열기 · 테마 · 푸시 · 파일 받기 · 인쇄는 app-bridge/bridge.js(window.liteApp)가 보내는 메시지로 처리한다
/// - 웹뷰는 화면 전체(상태바 · 홈 바 밑까지)를 그린다. 웹이 env(safe-area-inset-*) 로 비운다 (viewport-fit=cover)
final class WebViewController: UIViewController {
    private var webView: WKWebView!
    private let errorView = ErrorView()
    private var downloads: [ObjectIdentifier: URL] = [:]
    /// 상태바 글자색: dark = 검정 글자(밝은 화면), light = 흰 글자(어두운 화면)
    private var statusBarLight = false

    override var preferredStatusBarStyle: UIStatusBarStyle { statusBarLight ? .lightContent : .darkContent }

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.applicationNameForUserAgent = "Mobile/15E148 \(AppConfig.userAgentSuffix)"
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        // viewport 의 user-scalable=no 를 따른다 (손가락 두 개로 확대 안 함)
        config.ignoresViewportScaleLimits = false

        let controller = config.userContentController
        if let path = Bundle.main.path(forResource: "bridge", ofType: "js"), let source = try? String(contentsOfFile: path, encoding: .utf8) {
            controller.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        controller.add(WeakMessageHandler(self), name: "lite")

        webView = makeWebView(config)
        // 화면 가장자리를 밀어 뒤로 · 앞으로 (웹 방문 기록)
        webView.allowsBackForwardNavigationGestures = true
        webView.scrollView.alwaysBounceHorizontal = false
        webView.scrollView.showsHorizontalScrollIndicator = false
        // 당겨서 새로고침은 웹이 한다. 위아래 튕김은 두되 웹 내용이 시스템 여백만큼 밀리지 않게 한다
        webView.scrollView.contentInsetAdjustmentBehavior = .never

        let root = UIView()
        root.backgroundColor = UIColor(named: "LaunchBg") ?? .systemBackground
        webView.translatesAutoresizingMaskIntoConstraints = false
        errorView.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(webView)
        root.addSubview(errorView)
        NSLayoutConstraint.activate([
            // 상태바 밑까지 그린다. 위 · 아래 여백은 웹이 env(safe-area-inset-*) 로 둔다
            webView.topAnchor.constraint(equalTo: root.topAnchor),
            webView.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            errorView.topAnchor.constraint(equalTo: root.topAnchor),
            errorView.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            errorView.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            errorView.trailingAnchor.constraint(equalTo: root.trailingAnchor),
        ])
        errorView.isHidden = true
        errorView.onRetry = { [weak self] in self?.retry() }
        view = root
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        PushCenter.shared.web = self
        // 알림을 눌러 앱이 켜졌으면 그 화면부터
        let first = PushCenter.shared.pendingLink ?? AppConfig.startURL
        PushCenter.shared.pendingLink = nil
        webView.load(URLRequest(url: first))
    }

    /// 알림을 눌렀을 때 (앱이 떠 있음): 미리보기 창이 떠 있으면 닫고, 웹에 'lite-push-open' 을 보낸다.
    /// 웹이 앱 화면이 아니거나 아직 불러오는 중이면 그 주소를 바로 연다
    func openFromPush(_ url: URL) {
        if presentedViewController != nil { dismiss(animated: false) }
        guard errorView.isHidden, let cur = webView.url, AppConfig.isInternal(cur), !webView.isLoading else { return load(url) }
        guard let data = try? JSONSerialization.data(withJSONObject: ["url": url.absoluteString]), let json = String(data: data, encoding: .utf8) else { return load(url) }
        webView.evaluateJavaScript("window.__liteOpen ? (window.__liteOpen(\(json)), 1) : 0") { [weak self] r, _ in
            if (r as? Int) != 1 { self?.load(url) }
        }
    }

    private func load(_ url: URL) {
        errorView.isHidden = true
        webView.load(URLRequest(url: url))
    }

    func runScript(_ js: String) {
        guard isViewLoaded else { return }
        webView.evaluateJavaScript(js)
    }

    fileprivate func makeWebView(_ config: WKWebViewConfiguration) -> WKWebView {
        let w = WKWebView(frame: .zero, configuration: config)
        w.navigationDelegate = self
        w.uiDelegate = self
        w.isOpaque = false
        w.backgroundColor = .clear
        #if DEBUG
            if #available(iOS 16.4, *) { w.isInspectable = true }
        #endif
        return w
    }

    private func retry() {
        errorView.isHidden = true
        if webView.url == nil || webView.url?.absoluteString == "about:blank" {
            webView.load(URLRequest(url: AppConfig.startURL))
        } else {
            webView.reload()
        }
    }

    /// 지금 가장 위에 떠 있는 화면 (알림창 · 공유 시트를 여기서 띄운다)
    private var top: UIViewController {
        var vc: UIViewController = self
        while let p = vc.presentedViewController, !p.isBeingDismissed { vc = p }
        return vc
    }

    private var popup: PopupViewController? {
        var vc: UIViewController? = presentedViewController
        var found: PopupViewController?
        while let c = vc {
            if let p = (c as? UINavigationController)?.viewControllers.first as? PopupViewController { found = p }
            vc = c.presentedViewController
        }
        return found
    }

    private func openSafari(_ url: URL) {
        let vc = SFSafariViewController(url: url)
        vc.dismissButtonStyle = .close
        top.present(vc, animated: true)
    }

    private func openExternal(_ url: URL) {
        UIApplication.shared.open(url) { [weak self] ok in
            guard !ok, let self else { return }
            self.alert("이 링크를 열 수 있는 앱이 없습니다.")
        }
    }

    private func alert(_ message: String) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "확인", style: .default))
        top.present(a, animated: true)
    }

    private func presentShare(_ items: [Any]) {
        guard !items.isEmpty else { return }
        let vc = UIActivityViewController(activityItems: items, applicationActivities: nil)
        let host = top
        vc.popoverPresentationController?.sourceView = host.view
        vc.popoverPresentationController?.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 0, height: 0)
        vc.popoverPresentationController?.permittedArrowDirections = []
        host.present(vc, animated: true)
    }

    /// 임시 폴더에 원래 파일 이름 그대로 둘 자리를 만든다
    private func tempFile(_ name: String) -> URL {
        let safe = name.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: ":", with: "_")
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent(safe.isEmpty ? "download" : safe)
    }

    private func printPage(_ target: WKWebView) {
        let info = UIPrintInfo(dictionary: nil)
        info.outputType = .general
        info.jobName = target.title?.isEmpty == false ? target.title! : "더비서 라이트"
        let pc = UIPrintInteractionController.shared
        pc.printInfo = info
        pc.printFormatter = target.viewPrintFormatter()
        pc.present(animated: true)
    }

    /// liteApp.setTheme({ statusBar, background })
    private func applyTheme(statusBar: String, background: String) {
        statusBarLight = statusBar == "light"
        if let c = UIColor(hex: background) { view.backgroundColor = c }
        setNeedsStatusBarAppearanceUpdate()
    }
}

// MARK: - 이동 규칙 · 오류 · 파일 받기

extension WebViewController: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, let scheme = url.scheme?.lowercased() else { return decisionHandler(.allow) }
        if action.shouldPerformDownload { return decisionHandler(.download) }
        switch scheme {
        case "http", "https":
            // 애플 로그인은 iOS 기본 창으로 (웹 화면 대신. 심사 지침 4.8 · Services ID 없이 번들 ID 로 검증)
            if AppleSignIn.isAuthorize(url), action.targetFrame?.isMainFrame != false {
                decisionHandler(.cancel)
                let cur = webView.url.flatMap { AppConfig.isInternal($0) ? $0 : nil } ?? AppConfig.startURL
                AppleSignIn(webView: webView, host: self, origin: cur).start()
                return
            }
            // 카카오 로그인은 카카오톡이 깔려 있으면 카카오톡 앱으로 (없으면 아래에서 웹 화면으로)
            if KakaoSignIn.isAuthorize(url), KakaoSignIn.available, action.targetFrame?.isMainFrame != false {
                decisionHandler(.cancel)
                let cur = webView.url.flatMap { AppConfig.isInternal($0) ? $0 : nil } ?? AppConfig.startURL
                KakaoSignIn(webView: webView, host: self, origin: cur, authorizeURL: url).start()
                return
            }
            // 앱 호스트, 그리고 페이지 안의 iframe(지도 · 결제창 등)은 그대로 연다
            // 앱 호스트 · 소셜 로그인 화면(카카오 · 네이버 · 애플)은 앱 안에서 연다
            if AppConfig.isInternal(url) || AppConfig.isLoginPage(url) || action.targetFrame?.isMainFrame == false { return decisionHandler(.allow) }
            decisionHandler(.cancel)
            openSafari(url)
            // 빈 미리보기 창이 바깥 주소로 가려던 것이면 창을 닫는다
            if webView !== self.webView, webView.url == nil || webView.url?.absoluteString == "about:blank" {
                closePopup(webView)
            }
        case "about", "blob", "data":
            decisionHandler(.allow)
        default:
            // tel: · sms: · mailto: · 카카오톡 · 결제 앱 등
            decisionHandler(.cancel)
            openExternal(url)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let attachment = (response.response as? HTTPURLResponse)?
            .value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") ?? false
        decisionHandler(attachment || !response.canShowMIMEType ? .download : .allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        if webView === self.webView { errorView.isHidden = true }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showError(webView, error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showError(webView, error)
    }

    private func showError(_ webView: WKWebView, _ error: Error) {
        let e = error as NSError
        // 취소(-999)와 다운로드로 바뀐 이동(102)은 오류가 아니다
        if e.code == NSURLErrorCancelled || (e.domain == "WebKitErrorDomain" && e.code == 102) { return }
        guard webView === self.webView else { return }
        errorView.message = e.domain == NSURLErrorDomain ? "인터넷 연결을 확인한 뒤 다시 시도해 주세요." : "화면을 불러오지 못했습니다."
        errorView.isHidden = false
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }
}

extension WebViewController: WKDownloadDelegate {
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let dest = tempFile(suggestedFilename)
        downloads[ObjectIdentifier(download)] = dest
        completionHandler(dest)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        presentShare([file])
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloads.removeValue(forKey: ObjectIdentifier(download))
        alert("파일을 받지 못했습니다.")
    }
}

// MARK: - 새 창 · 알림창

extension WebViewController: WKUIDelegate {
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, let scheme = url.scheme?.lowercased() {
            if (scheme == "http" || scheme == "https") && !AppConfig.isInternal(url) {
                openSafari(url)
                return nil
            }
            if !["http", "https", "about", "blob", "data"].contains(scheme) {
                openExternal(url)
                return nil
            }
        }
        // 빈 창(미리보기 · 인쇄용), blob · data 주소, 앱 호스트 주소는 시트로 띄운다
        let child = makeWebView(configuration)
        let nav = UINavigationController(rootViewController: PopupViewController(webView: child))
        top.present(nav, animated: true)
        return child
    }

    func webViewDidClose(_ webView: WKWebView) {
        closePopup(webView)
    }

    fileprivate func closePopup(_ webView: WKWebView) {
        guard webView !== self.webView else { return }
        var vc: UIViewController? = presentedViewController
        while let c = vc {
            if let p = (c as? UINavigationController)?.viewControllers.first as? PopupViewController, p.webView === webView {
                c.presentingViewController?.dismiss(animated: true)
                return
            }
            vc = c.presentedViewController
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler() })
        top.present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "취소", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler(true) })
        top.present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        a.addTextField { $0.text = defaultText }
        a.addAction(UIAlertAction(title: "취소", style: .cancel) { _ in completionHandler(nil) })
        a.addAction(UIAlertAction(title: "확인", style: .default) { [weak a] _ in completionHandler(a?.textFields?.first?.text) })
        top.present(a, animated: true)
    }
}

// MARK: - bridge.js 메시지 (window.liteApp)

extension WebViewController: WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        // 앱 호스트 페이지(또는 그 페이지가 연 빈 창)가 보낸 것만 받는다
        let origin = message.frameInfo.securityOrigin
        guard AppConfig.hosts.contains(origin.host.lowercased()) || origin.host.isEmpty else { return }
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        let main = message.webView === webView
        switch type {
        case "share":
            var items: [Any] = []
            let text = [body["title"] as? String, body["text"] as? String]
                .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
                .joined(separator: "\n")
            if !text.isEmpty { items.append(text) }
            if let s = body["url"] as? String, let u = URL(string: s), u.scheme != nil { items.append(u) }
            presentShare(items)
        case "open":
            guard let s = body["url"] as? String, let u = URL(string: s), let scheme = u.scheme?.lowercased(),
                  !["javascript", "file", "data", "blob", "about"].contains(scheme) else { return }
            openExternal(u)
        case "theme":
            if main { applyTheme(statusBar: body["statusBar"] as? String ?? "dark", background: body["background"] as? String ?? "") }
        case "push":
            if main {
                PushCenter.shared.web = self
                PushCenter.shared.request()
            }
        case "settings":
            var link = UIApplication.openSettingsURLString
            if #available(iOS 16.0, *) { link = UIApplication.openNotificationSettingsURLString }
            if let u = URL(string: link) { UIApplication.shared.open(u) }
        case "download":
            guard let b64 = body["data"] as? String, let data = Data(base64Encoded: b64) else { return }
            let file = tempFile(body["name"] as? String ?? "download")
            do {
                try data.write(to: file)
                presentShare([file])
            } catch {}
        case "print":
            printPage(popup?.webView ?? message.webView ?? webView)
        default:
            // 'ready' 등: iOS 는 안전 영역을 env() 로 받으므로 할 일이 없다
            break
        }
    }
}

/// WKUserContentController 가 핸들러를 강하게 잡아 화면이 안 풀리는 것을 막는다
private final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}

private extension UIColor {
    /// "#RRGGBB" · "#RGB" (그 밖에는 nil)
    convenience init?(hex: String) {
        var s = hex.trimmingCharacters(in: .whitespaces)
        guard s.hasPrefix("#") else { return nil }
        s.removeFirst()
        if s.count == 3 { s = s.map { "\($0)\($0)" }.joined() }
        guard s.count == 6, let v = UInt32(s, radix: 16) else { return nil }
        self.init(red: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: 1)
    }
}

/// 연결 오류 화면
private final class ErrorView: UIView {
    var onRetry: (() -> Void)?
    private let label = UILabel()

    var message: String {
        get { label.text ?? "" }
        set { label.text = newValue }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(named: "LaunchBg") ?? .systemBackground
        let icon = UIImageView(image: UIImage(systemName: "wifi.exclamationmark"))
        icon.tintColor = .secondaryLabel
        icon.contentMode = .scaleAspectFit
        icon.preferredSymbolConfiguration = UIImage.SymbolConfiguration(pointSize: 40, weight: .regular)
        label.numberOfLines = 0
        label.textAlignment = .center
        label.textColor = .secondaryLabel
        label.font = .systemFont(ofSize: 15)
        var conf = UIButton.Configuration.filled()
        conf.title = "다시 시도"
        conf.cornerStyle = .capsule
        conf.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 28, bottom: 12, trailing: 28)
        let button = UIButton(configuration: conf, primaryAction: UIAction { [weak self] _ in self?.onRetry?() })
        let stack = UIStackView(arrangedSubviews: [icon, label, button])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 32),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -32),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }
}
