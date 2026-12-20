import UIKit
import UserNotifications

/// 푸시 알림. 웹이 bridge.js 의 liteApp.requestPush() 를 부르면 권한을 묻고 APNs 기기 토큰을 받아
/// window.__litePushToken({ token, platform: 'ios', sandbox }) 로 돌려준다 → 'lite-push-token' 이벤트 (웹이 서버에 등록).
/// 거절하면 window.__litePushDenied(). 알림을 누르면 알림의 link(앱 안 주소)를 연다.
final class PushCenter: NSObject, UNUserNotificationCenterDelegate {
    static let shared = PushCenter()

    /// 토큰을 돌려주고 링크를 열 화면
    weak var web: WebViewController?
    /// 앱이 꺼진 상태에서 알림을 눌러 켜졌을 때, 화면이 뜨면 열 주소
    var pendingLink: URL?
    private var token: String?

    /// Xcode 에서 바로 깐 개발 빌드는 APNs 시험 서버(sandbox) 토큰을 받는다
    private var sandbox: Bool {
        #if DEBUG
            true
        #else
            false
        #endif
    }

    func start() {
        UNUserNotificationCenter.current().delegate = self
    }

    /// 처음이면 권한을 묻는다. 이미 허용했으면 토큰만 다시 받는다(토큰은 바뀔 수 있다)
    func request() {
        if let token { deliver(token) }
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            DispatchQueue.main.async {
                if granted {
                    UIApplication.shared.registerForRemoteNotifications()
                } else {
                    self.denied()
                }
            }
        }
    }

    func didRegister(_ deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        token = hex
        deliver(hex)
    }

    /// 시뮬레이터 · 푸시 권한(entitlement) 없는 서명이면 토큰을 못 받는다
    func didFail() {
        denied()
    }

    private func denied() {
        web?.runScript("window.__litePushDenied && window.__litePushDenied()")
    }

    private func deliver(_ hex: String) {
        let payload: [String: Any] = ["platform": "ios", "token": hex, "sandbox": sandbox]
        guard let data = try? JSONSerialization.data(withJSONObject: payload), let json = String(data: data, encoding: .utf8) else { return }
        web?.runScript("window.__litePushToken && window.__litePushToken(\(json))")
    }

    /// 알림의 link 를 앱 주소로 바꾼다 ("/reviews/1" 또는 앱 호스트의 전체 주소). 앱 호스트가 아닌 주소는 열지 않는다
    static func url(from info: [AnyHashable: Any]) -> URL? {
        guard let link = info["link"] as? String, !link.isEmpty, let u = URL(string: link, relativeTo: AppConfig.startURL)?.absoluteURL,
              AppConfig.isInternal(u) else { return nil }
        return u
    }

    // MARK: UNUserNotificationCenterDelegate

    /// 앱을 보고 있을 때도 배너로 보여 준다
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }

    /// 알림을 누르면 그 화면으로 (앱이 떠 있으면 웹에 'lite-push-open', 꺼져 있었으면 그 주소로 켠다)
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        if let u = Self.url(from: response.notification.request.content.userInfo) {
            DispatchQueue.main.async {
                if let web = self.web, web.isViewLoaded { web.openFromPush(u) } else { self.pendingLink = u }
            }
        }
        completionHandler()
    }
}
