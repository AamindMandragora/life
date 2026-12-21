import WidgetKit
import SwiftUI
import AppIntents

// Today from Life: the date, points, what's due (late ones in red) and the next event.
// Uses the server and key the app saved; you can also type them into the widget's own settings.

struct LifeConfig: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Life"
    static var description = IntentDescription("Today from Life.")
    @Parameter(title: "API key (optional if the app is connected)") var key: String?
    @Parameter(title: "Server (optional)") var server: String?
}

struct Todo: Hashable { let title: String; let late: Bool }

struct LifeEntry: TimelineEntry {
    let date: Date
    var day = 0
    var weekday = ""
    var points = "0"
    var todos: [Todo] = []
    var lateCount = 0
    var next: (time: String, title: String)? = nil
    var color = Color(red: 0.44, green: 0.28, blue: 0.92)
    var message: String? = nil

    static let sample = LifeEntry(date: .now, day: 21, weekday: "Monday", points: "3", todos: [Todo(title: "HW 12", late: false), Todo(title: "Apply to Acme", late: true)], lateCount: 1, next: ("2:00", "Interview"))
}

struct Provider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> LifeEntry { .sample }
    func snapshot(for configuration: LifeConfig, in context: Context) async -> LifeEntry {
        context.isPreview ? .sample : await load(configuration)
    }
    func timeline(for configuration: LifeConfig, in context: Context) async -> Timeline<LifeEntry> {
        Timeline(entries: [await load(configuration)], policy: .after(Date().addingTimeInterval(15 * 60)))
    }

    private func load(_ c: LifeConfig) async -> LifeEntry {
        let key = (c.key?.isEmpty == false ? c.key : nil) ?? Shared.key
        let server = ((c.server?.isEmpty == false ? c.server : nil) ?? Shared.server).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        var e = LifeEntry(date: .now)
        guard !key.isEmpty else { e.message = "Open the Life app and connect it."; return e }
        do {
            async let dayJ = get(server, "day", key)
            async let progJ = get(server, "progress", key)
            async let setJ = get(server, "settings", key)
            let (day, prog, set) = try await (dayJ, progJ, setJ)
            let date = day["date"] as? String ?? ""
            e.day = Int(date.suffix(2)) ?? 0
            let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"
            if let d = f.date(from: date) { f.dateFormat = "EEEE"; e.weekday = f.string(from: d) }
            let pts = (prog["today_points"] as? NSNumber)?.doubleValue ?? 0
            e.points = pts == pts.rounded() ? String(Int(pts)) : String(format: "%.1f", pts)
            let overdue = (day["overdue"] as? [[String: Any]]) ?? []
            let due = ((day["due"] as? [[String: Any]]) ?? []).filter { ($0["done"] as? Bool) != true }
            e.lateCount = overdue.count
            e.todos = overdue.map { Todo(title: $0["title"] as? String ?? "", late: true) } + due.map { Todo(title: $0["title"] as? String ?? "", late: false) }
            let now = String((day["now"] as? String ?? "").dropFirst(11).prefix(5))
            if let ev = ((day["events"] as? [[String: Any]]) ?? []).first(where: { ($0["all_day"] as? Bool) != true && String((($0["end"] as? String) ?? "").dropFirst(11).prefix(5)) > now }) {
                e.next = (clock(String(((ev["start"] as? String) ?? "").dropFirst(11).prefix(5))), ev["title"] as? String ?? "")
            }
            if let hex = set["color"] as? String, let col = Color(hex: hex) { e.color = col }
        } catch {
            e.message = "Couldn't reach Life."
        }
        return e
    }

    private func get(_ server: String, _ path: String, _ key: String) async throws -> [String: Any] {
        guard let url = URL(string: server + "/api/" + path) else { throw URLError(.badURL) }
        var r = URLRequest(url: url)
        r.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
        r.timeoutInterval = 15
        let (data, resp) = try await URLSession.shared.data(for: r)
        guard (resp as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.userAuthenticationRequired) }
        return (try JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }

    private func clock(_ hm: String) -> String {
        let p = hm.split(separator: ":").compactMap { Int($0) }
        guard p.count == 2 else { return hm }
        let h = p[0] % 12 == 0 ? 12 : p[0] % 12
        return p[1] == 0 ? "\(h)\(p[0] < 12 ? "am" : "pm")" : String(format: "%d:%02d", h, p[1])
    }
}

extension Color {
    init?(hex: String) {
        var s = hex.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 6, let v = UInt32(s, radix: 16) else { return nil }
        self.init(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255)
    }
}

struct LifeView: View {
    @Environment(\.widgetFamily) var family
    let entry: LifeEntry

    var body: some View {
        Group {
            if let m = entry.message {
                Text(m).font(.system(size: 13, weight: .semibold))
            } else if family == .accessoryRectangular {
                VStack(alignment: .leading, spacing: 1) {
                    Text("\(entry.todos.count) to do · \(entry.points) pts").font(.headline)
                    if let n = entry.next { Text("\(n.time) \(n.title)").lineLimit(1) }
                    else if let t = entry.todos.first { Text(t.title).lineLimit(1) }
                }
            } else {
                HStack(alignment: .top, spacing: 16) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(entry.day)").font(.custom("Georgia", size: family == .systemSmall ? 52 : 60)).foregroundStyle(entry.color).lineLimit(1).minimumScaleFactor(0.6)
                        Text(entry.weekday).font(.system(size: 12, weight: .semibold))
                        Spacer(minLength: 4)
                        Text("\(entry.points) pts today").font(.system(size: 11)).foregroundStyle(.secondary)
                        Text(entry.todos.isEmpty ? "All done" : "\(entry.todos.count) to do" + (entry.lateCount > 0 ? " · \(entry.lateCount) late" : ""))
                            .font(.system(size: 11)).foregroundStyle(entry.lateCount > 0 ? Color.red : Color.secondary)
                    }
                    if family != .systemSmall {
                        VStack(alignment: .leading, spacing: 5) {
                            if let n = entry.next {
                                Text("NEXT · \(n.time)").font(.system(size: 9, weight: .bold)).foregroundStyle(entry.color)
                                Text(n.title).font(.system(size: 13, weight: .semibold)).lineLimit(1)
                                Spacer().frame(height: 2)
                            }
                            ForEach(entry.todos.prefix(entry.next == nil ? 4 : 3), id: \.self) { t in
                                HStack(spacing: 6) {
                                    Rectangle().stroke(t.late ? Color.red : Color.secondary, lineWidth: 1.2).frame(width: 10, height: 10)
                                    Text(t.title).font(.system(size: 13)).lineLimit(1)
                                }
                            }
                            if entry.todos.isEmpty && entry.next == nil {
                                Text("Nothing due. Don’t get used to it.").font(.custom("Georgia", size: 15))
                            }
                            Spacer(minLength: 0)
                        }
                        Spacer(minLength: 0)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .containerBackground(for: .widget) { Color(.systemBackground) }
        .widgetURL(URL(string: Shared.server))
    }
}

struct LifeWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "LifeToday", intent: LifeConfig.self, provider: Provider()) { entry in
            LifeView(entry: entry)
        }
        .configurationDisplayName("Life")
        .description("Today: what's due, what's next, your points.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
    }
}

@main
struct LifeWidgets: WidgetBundle {
    var body: some Widget { LifeWidget() }
}
