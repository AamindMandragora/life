import Foundation

// The app and the widget share the server and key through an app group.
enum Shared {
    static let group = "group.com.life.app"
    static let defaultServer = "https://life-staging.advayth.workers.dev"
    static var defaults: UserDefaults { UserDefaults(suiteName: group) ?? .standard }
    static var server: String {
        get { defaults.string(forKey: "server").flatMap { $0.isEmpty ? nil : $0 } ?? defaultServer }
        set { defaults.set(newValue, forKey: "server") }
    }
    static var key: String {
        get { defaults.string(forKey: "key") ?? "" }
        set { defaults.set(newValue, forKey: "key") }
    }
}
