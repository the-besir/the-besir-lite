import Foundation

/// 앱 설정. project.yml 의 LITE_* 설정이 Info.plist 를 거쳐 들어온다.
enum AppConfig {
    private static func value(_ key: String) -> String {
        (Bundle.main.object(forInfoDictionaryKey: key) as? String)?.trimmingCharacters(in: .whitespaces) ?? ""
    }

    /// 앱이 처음 여는 주소.
    /// 개발 빌드는 실행 인자로 바꿀 수 있다: Xcode › Scheme › Arguments 에 `-liteStartURL http://localhost:16000`
    static let startURL: URL = {
        #if DEBUG
            if let s = UserDefaults.standard.string(forKey: "liteStartURL"), let u = URL(string: s), u.host != nil { return u }
        #endif
        return URL(string: value("LiteStartURL"))!
    }()

    /// 앱 안에서 여는 호스트. 나머지 http(s) 주소는 Safari 화면으로 연다
    static let hosts: Set<String> = {
        var s = Set(value("LiteHosts").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces).lowercased() })
        if let h = startURL.host?.lowercased() { s.insert(h) }
        s.remove("")
        return s
    }()

    static let version = (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "0"

    /// 웹에서 앱인지 알 수 있게 User-Agent 끝에 붙인다. 예: "TheBesirLite/1.0.0 iOS" (bridge.js 도 이 값으로 platform · version 을 안다)
    static let userAgentSuffix = "TheBesirLite/\(version) iOS"

    /// 소셜 로그인 화면. 앱 안(웹뷰)에서 열어야 로그인 쿠키가 앱에 남는다 (Safari 로 열면 로그인이 Safari 에만 남는다)
    static let loginHosts: Set<String> = ["kauth.kakao.com", "accounts.kakao.com", "nid.naver.com", "appleid.apple.com"]

    /// 소셜 로그인 화면이면 앱 안에서 연다. 웹 브리지 · 푸시 링크 같은 신뢰 판단에는 쓰지 않는다.
    static func isLoginPage(_ url: URL) -> Bool {
        url.scheme?.lowercased() == "https" && loginHosts.contains(url.host?.lowercased() ?? "")
    }

    static func isInternal(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http" else { return false }
        return hosts.contains(url.host?.lowercased() ?? "")
    }
}
