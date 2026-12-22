import Foundation
import SwiftUI
import WidgetKit
import AppIntents

// Everything the widgets show comes from one call, GET /api/widget (?tag= for a page), cached for when the phone is offline.

struct WData: Codable {
    var now: String
    var date: String
    var color: String
    var clock: Int
    var weekStart: Int
    var points: Pts
    var todo: [Todo]
    var events: [Ev]
    var month: Month
    var goals: [Goal]
    var habits: [Habit]
    var rewards: [Reward]
    var people: [Person]
    var special: [Special]
    var pages: [PageRef]
    var page: PageData?
}
struct Pts: Codable { var today: Double; var week: Double; var balance: Double; var lifetime: Double; var level: Int; var levelProgress: Double; var levelNeeds: Double; var perDay: [Double] }
struct Todo: Codable, Hashable { var ref: String; var title: String; var due: String; var late: Bool; var color: String?; var tag: String? }
struct Ev: Codable, Hashable { var ref: String; var title: String; var start: String; var end: String?; var allDay: Bool; var color: String?; var location: String? }
struct Month: Codable { var first: String; var counts: [String: Int] }
struct Goal: Codable, Hashable { var name: String; var level: Int; var levelName: String?; var nextName: String?; var progress: Double; var needs: Double; var week: Double; var score: Double }
struct Habit: Codable, Hashable { var name: String; var count: Int; var target: Int; var period: String; var streak: Int; var best: Int; var atRisk: Bool; var needed: Int }
struct Reward: Codable, Hashable { var name: String; var cost: Double?; var canClaim: Bool }
struct Person: Codable, Hashable { var name: String; var me: Bool; var color: String; var week: Double; var today: Double; var level: Int }
struct Special: Codable, Hashable { var title: String; var kind: String; var date: String; var days: Int; var label: String? }
struct PageRef: Codable, Hashable { var tag: String; var label: String; var color: String }
struct PageData: Codable { var tag: String; var label: String; var color: String; var why: String?; var todo: [Todo]; var events: [Ev] }

struct LifeEntry: TimelineEntry {
    let date: Date
    var data: WData?
    var message: String? = nil
    var page: String? = nil
}

enum Life {
    static func base(_ server: String? = nil) -> String {
        ((server?.isEmpty == false ? server : nil) ?? Shared.server).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }

    static func decoder() -> JSONDecoder { let d = JSONDecoder(); d.keyDecodingStrategy = .convertFromSnakeCase; return d }

    // Loads fresh data, or the last good copy when Life can't be reached.
    static func load(page: String? = nil, key: String? = nil, server: String? = nil) async -> LifeEntry {
        let k = (key?.isEmpty == false ? key! : Shared.key)
        guard !k.isEmpty else { return LifeEntry(date: .now, message: Shared.group == nil ? "No app group: the widget can't see the app's sign-in." : "Open the Life app and tap Connect in Settings → iPhone.", page: page) }
        let cacheKey = "cache:" + (page ?? "")
        var path = base(server) + "/api/widget"
        if let p = page, !p.isEmpty, let q = p.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) { path += "?tag=" + q }
        do {
            guard let url = URL(string: path) else { throw URLError(.badURL) }
            var r = URLRequest(url: url)
            r.setValue("Bearer " + k, forHTTPHeaderField: "Authorization")
            r.timeoutInterval = 15
            let (data, resp) = try await URLSession.shared.data(for: r)
            guard (resp as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.userAuthenticationRequired) }
            let d = try decoder().decode(WData.self, from: data)
            Shared.defaults.set(data, forKey: cacheKey)
            return LifeEntry(date: .now, data: d, page: page)
        } catch {
            if let c = Shared.defaults.data(forKey: cacheKey), let d = try? decoder().decode(WData.self, from: c) { return LifeEntry(date: .now, data: d, page: page) }
            return LifeEntry(date: .now, message: "Couldn't reach Life.", page: page)
        }
    }

    static func pagePath(_ tag: String?) -> String { "/t/" + ((tag ?? "").addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? "") }

    // Opens the app at a page of Life, e.g. "/t/school" or "/goals".
    static func link(_ path: String) -> URL {
        var c = URLComponents(); c.scheme = "lifeapp"; c.host = "open"; c.queryItems = [URLQueryItem(name: "path", value: path)]
        return c.url ?? URL(string: "lifeapp://open")!
    }
}

// Tap a box in a widget to finish the task, without opening the app.
struct DoneIntent: AppIntent {
    static var title: LocalizedStringResource = "Mark done"
    static var description = IntentDescription("Checks off a task in Life.")
    @Parameter(title: "Task") var ref: String
    init() {}
    init(ref: String) { self.ref = ref }
    func perform() async throws -> some IntentResult {
        let id = ref.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? ref
        if let url = URL(string: Life.base() + "/api/items/" + id + "/done") {
            var r = URLRequest(url: url)
            r.httpMethod = "POST"
            r.setValue("Bearer " + Shared.key, forHTTPHeaderField: "Authorization")
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
            r.httpBody = Data("{}".utf8)
            _ = try? await URLSession.shared.data(for: r)
        }
        // Drop it from every cached copy right away, so the widget redraws without it even before Life answers.
        for k in Shared.defaults.dictionaryRepresentation().keys where k.hasPrefix("cache:") {
            if let c = Shared.defaults.data(forKey: k), var d = try? Life.decoder().decode(WData.self, from: c) {
                d.todo.removeAll { $0.ref == ref }
                d.page?.todo.removeAll { $0.ref == ref }
                let enc = JSONEncoder(); enc.keyEncodingStrategy = .convertToSnakeCase
                if let out = try? enc.encode(d) { Shared.defaults.set(out, forKey: k) }
            }
        }
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}

// ---------- timelines ----------
struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> LifeEntry { .sample }
    func getSnapshot(in context: Context, completion: @escaping (LifeEntry) -> Void) {
        if context.isPreview { return completion(.sample) }
        Task { completion(await Life.load()) }
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<LifeEntry>) -> Void) {
        Task { completion(Timeline(entries: [await Life.load()], policy: .after(Date().addingTimeInterval(15 * 60)))) }
    }
}

struct TodayConfig: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Life"
    static var description = IntentDescription("Today from Life.")
    @Parameter(title: "API key (optional if the app is connected)") var key: String?
    @Parameter(title: "Server (optional)") var server: String?
}
struct TodayProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> LifeEntry { .sample }
    func snapshot(for c: TodayConfig, in context: Context) async -> LifeEntry { context.isPreview ? .sample : await Life.load(key: c.key, server: c.server) }
    func timeline(for c: TodayConfig, in context: Context) async -> Timeline<LifeEntry> {
        Timeline(entries: [await Life.load(key: c.key, server: c.server)], policy: .after(Date().addingTimeInterval(15 * 60)))
    }
}

struct PageConfig: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Page"
    static var description = IntentDescription("Pick a page of Life.")
    @Parameter(title: "Page (e.g. school)") var page: String?
}
struct PageProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> LifeEntry { .sample }
    func snapshot(for c: PageConfig, in context: Context) async -> LifeEntry { context.isPreview ? .sample : await Life.load(page: c.page) }
    func timeline(for c: PageConfig, in context: Context) async -> Timeline<LifeEntry> {
        Timeline(entries: [await Life.load(page: c.page)], policy: .after(Date().addingTimeInterval(15 * 60)))
    }
}

struct TodoConfig: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "To do"
    static var description = IntentDescription("Your open tasks. Leave the page empty for all of them.")
    @Parameter(title: "Only this page (optional)") var page: String?
}
struct TodoProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> LifeEntry { .sample }
    func snapshot(for c: TodoConfig, in context: Context) async -> LifeEntry { context.isPreview ? .sample : await Life.load(page: c.page) }
    func timeline(for c: TodoConfig, in context: Context) async -> Timeline<LifeEntry> {
        Timeline(entries: [await Life.load(page: c.page)], policy: .after(Date().addingTimeInterval(15 * 60)))
    }
}

// ---------- the sample the widget gallery shows ----------
extension LifeEntry {
    static var sample: LifeEntry {
        let today = Fmt.ymd(Date())
        let tm = Fmt.ymd(Date().addingTimeInterval(86400))
        let d = WData(
            now: today + "T09:30", date: today, color: "#7047eb", clock: 12, weekStart: 0,
            points: Pts(today: 4, week: 23, balance: 41, lifetime: 180, level: 5, levelProgress: 30, levelNeeds: 50, perDay: [2, 5, 0, 3, 6, 4, 1, 0, 7, 3, 5, 2, 6, 4]),
            todo: [Todo(ref: "a", title: "Apply to Acme", due: today, late: true, color: "#8250df", tag: "jobs"), Todo(ref: "b", title: "HW 12", due: today + "T21:00", late: false, color: "#e16f24", tag: "school"), Todo(ref: "c", title: "Buy groceries", due: tm, late: false, color: "#e5534b", tag: "food"), Todo(ref: "d", title: "Read ch. 4", due: tm, late: false, color: "#e16f24", tag: "school")],
            events: [Ev(ref: "e", title: "Interview: Acme", start: today + "T14:00", end: today + "T15:00", allDay: false, color: "#8250df", location: "Zoom"), Ev(ref: "f", title: "Gym", start: today + "T18:00", end: today + "T19:00", allDay: false, color: "#4f7cff", location: nil), Ev(ref: "g", title: "CS 374 lecture", start: tm + "T11:00", end: tm + "T12:15", allDay: false, color: "#e16f24", location: "Siebel")],
            month: Month(first: String(today.prefix(8)) + "01", counts: [today: 3, tm: 2]),
            goals: [Goal(name: "Get an internship", level: 3, levelName: "Interviewing", nextName: "Offer", progress: 6, needs: 15, week: 4, score: 21), Goal(name: "Lose 10 lb", level: 2, levelName: nil, nextName: nil, progress: 3, needs: 10, week: 2, score: 8)],
            habits: [Habit(name: "Gym", count: 2, target: 3, period: "week", streak: 4, best: 6, atRisk: false, needed: 1), Habit(name: "Apply", count: 0, target: 1, period: "day", streak: 9, best: 12, atRisk: true, needed: 1)],
            rewards: [Reward(name: "Boba run", cost: 30, canClaim: true)],
            people: [Person(name: "You", me: true, color: "#7047eb", week: 23, today: 4, level: 5), Person(name: "Friend", me: false, color: "#e5534b", week: 19, today: 2, level: 4)],
            special: [Special(title: "Mom's birthday", kind: "birthday", date: tm, days: 1, label: "turns 50")],
            pages: [PageRef(tag: "school", label: "school", color: "#e16f24")],
            page: PageData(tag: "school", label: "School", color: "#e16f24", why: "Graduate without an all-nighter.", todo: [Todo(ref: "b", title: "HW 12", due: today + "T21:00", late: false, color: "#e16f24", tag: "school")], events: [Ev(ref: "g", title: "CS 374 lecture", start: tm + "T11:00", end: tm + "T12:15", allDay: false, color: "#e16f24", location: "Siebel")]))
        return LifeEntry(date: .now, data: d)
    }
}
