import Foundation

// The app and the widget share the server and key through an app group.
// SideStore and AltStore re-sign the app with your Apple ID and rename its group (they add your team ID),
// so the group is found at run time: whichever candidate the system actually gave us.
enum Shared {
    static let baseGroup = "group.com.life.app"
    static let defaultServer = "https://life.advayth.workers.dev"

    static let group: String? = {
        var names: [String] = []
        if let alt = Bundle.main.object(forInfoDictionaryKey: "ALTAppGroups") as? [String] { names += alt }
        names.append(baseGroup)
        // A team id is 10 capital letters and digits; SideStore/AltStore put it in the bundle id too.
        let parts = (Bundle.main.bundleIdentifier ?? "").split(separator: ".").map(String.init)
        for p in parts where p.count == 10 && p.allSatisfy({ $0.isUppercase || $0.isNumber }) { names += [baseGroup + "." + p, "group." + p + ".com.life.app"] }
        if let id = Bundle.main.bundleIdentifier {
            let app = id.hasSuffix(".widget") ? String(id.dropLast(7)) : id.replacingOccurrences(of: ".widget.", with: ".")
            names += ["group." + app, "group." + id]
        }
        return names.first { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) != nil }
    }()

    static var defaults: UserDefaults { group.flatMap { UserDefaults(suiteName: $0) } ?? .standard }
    static var server: String {
        get { defaults.string(forKey: "server").flatMap { $0.isEmpty ? nil : $0 } ?? defaultServer }
        set { defaults.set(newValue, forKey: "server") }
    }
    static var key: String {
        get { defaults.string(forKey: "key") ?? "" }
        set { defaults.set(newValue, forKey: "key") }
    }
}
