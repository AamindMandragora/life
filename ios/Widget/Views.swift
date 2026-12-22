import SwiftUI
import WidgetKit
import AppIntents

// Small pieces every Life widget is built from.

extension Color {
    init?(hex: String?) {
        guard var s = hex?.trimmingCharacters(in: .whitespaces) else { return nil }
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 6, let v = UInt32(s, radix: 16) else { return nil }
        self.init(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255)
    }
    static let late = Color(red: 0.9, green: 0.28, blue: 0.3)
}

enum Fmt {
    static let cal: Calendar = { var c = Calendar(identifier: .gregorian); c.timeZone = .current; return c }()
    static func formatter(_ f: String) -> DateFormatter {
        let d = DateFormatter(); d.calendar = cal; d.locale = Locale(identifier: "en_US_POSIX"); d.timeZone = .current; d.dateFormat = f; return d
    }
    static func ymd(_ d: Date) -> String { formatter("yyyy-MM-dd").string(from: d) }
    static func date(_ s: String) -> Date? { formatter("yyyy-MM-dd").date(from: String(s.prefix(10))) }
    static func days(_ from: String, _ to: String) -> Int {
        guard let a = date(from), let b = date(to) else { return 0 }
        return cal.dateComponents([.day], from: a, to: b).day ?? 0
    }
    static func addDays(_ ymd: String, _ n: Int) -> String {
        guard let d = date(ymd), let e = cal.date(byAdding: .day, value: n, to: d) else { return ymd }
        return self.ymd(e)
    }
    static func timed(_ s: String) -> Bool { s.count > 10 }
    static func time(_ iso: String, _ clock: Int) -> String {
        let hm = String(iso.dropFirst(11).prefix(5))
        let p = hm.split(separator: ":").compactMap { Int($0) }
        guard p.count == 2 else { return hm }
        if clock == 24 { return hm }
        let h = p[0] % 12 == 0 ? 12 : p[0] % 12
        let ap = p[0] < 12 ? "am" : "pm"
        return p[1] == 0 ? "\(h)\(ap)" : String(format: "%d:%02d", h, p[1]) + ap
    }
    static func weekday(_ ymd: String, short: Bool = false) -> String { date(ymd).map { formatter(short ? "EEE" : "EEEE").string(from: $0) } ?? "" }
    static func monthName(_ ymd: String) -> String { date(ymd).map { formatter("MMMM").string(from: $0) } ?? "" }
    static func dayNum(_ ymd: String) -> String { String(Int(ymd.suffix(2)) ?? 0) }
    static func day(_ ymd: String, today: String) -> String {
        let n = days(today, String(ymd.prefix(10)))
        if n == 0 { return "Today" }
        if n == 1 { return "Tomorrow" }
        if n == -1 { return "Yesterday" }
        if n > 1 && n < 7 { return weekday(ymd) }
        return date(ymd).map { formatter("MMM d").string(from: $0) } ?? ymd
    }
    static func due(_ t: Todo, _ d: WData) -> String {
        let day = String(t.due.prefix(10))
        if day == d.date { return timed(t.due) ? time(t.due, d.clock) : "today" }
        if day < d.date { let n = days(day, d.date); return n == 1 ? "1 day late" : "\(n) days late" }
        return day == addDays(d.date, 1) ? "tomorrow" : Fmt.day(day, today: d.date).lowercased()
    }
    static func pts(_ v: Double) -> String { v == v.rounded() ? String(Int(v)) : String(format: "%.1f", v) }
    static func when(_ e: Ev, _ d: WData) -> String {
        let day = String(e.start.prefix(10))
        if e.allDay { return day == d.date ? "all day" : Fmt.day(day, today: d.date) }
        let t = time(e.start, d.clock)
        return day == d.date ? t : Fmt.day(day, today: d.date) + " " + t
    }
}

struct Header: View {
    let title: String
    var color: Color = .secondary
    var trailing: String? = nil
    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title.uppercased()).font(.system(size: 10, weight: .bold)).tracking(0.8).foregroundStyle(color)
            Spacer(minLength: 4)
            if let t = trailing { Text(t).font(.system(size: 10, weight: .semibold)).foregroundStyle(.secondary) }
        }
    }
}

// A task you can tick right on the widget.
struct TodoRow: View {
    let t: Todo
    let d: WData
    var size: CGFloat = 13
    var showDue = true
    var body: some View {
        HStack(spacing: 7) {
            Button(intent: DoneIntent(ref: t.ref)) {
                RoundedRectangle(cornerRadius: 2).stroke(t.late ? Color.late : (Color(hex: t.color) ?? .secondary), lineWidth: 1.4)
                    .frame(width: size - 1, height: size - 1)
                    .contentShape(Rectangle())
            }.buttonStyle(.plain)
            Text(t.title).font(.system(size: size)).lineLimit(1)
            Spacer(minLength: 2)
            if showDue { Text(Fmt.due(t, d)).font(.system(size: size - 3)).foregroundStyle(t.late ? Color.late : .secondary).lineLimit(1) }
        }
    }
}

struct EventRow: View {
    let e: Ev
    let d: WData
    var size: CGFloat = 13
    var body: some View {
        HStack(spacing: 7) {
            RoundedRectangle(cornerRadius: 1).fill(Color(hex: e.color) ?? Color(hex: d.color) ?? .purple).frame(width: 3, height: size + 3)
            Text(Fmt.when(e, d)).font(.system(size: size - 2, weight: .semibold)).foregroundStyle(.secondary).lineLimit(1).fixedSize()
            Text(e.title).font(.system(size: size)).lineLimit(1)
            Spacer(minLength: 0)
        }
    }
}

struct Bar: View {
    let value: Double
    var color: Color = .purple
    var height: CGFloat = 5
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Rectangle().fill(Color.secondary.opacity(0.18))
                Rectangle().fill(color).frame(width: max(0, min(1, value)) * g.size.width)
            }
        }.frame(height: height)
    }
}

struct Pips: View {
    let h: Habit
    var color: Color = .purple
    var body: some View {
        HStack(spacing: 3) {
            ForEach(0..<min(max(h.target, h.count), 10), id: \.self) { i in
                Circle().fill(i < h.count ? color : Color.clear).overlay(Circle().stroke(i < h.count ? color : (h.atRisk ? Color.late : Color.secondary.opacity(0.5)), lineWidth: 1.2)).frame(width: 8, height: 8)
            }
        }
    }
}

struct Ring: View {
    let value: Double
    let label: String
    var color: Color = .purple
    var size: CGFloat = 64
    var body: some View {
        ZStack {
            Circle().stroke(Color.secondary.opacity(0.18), lineWidth: size / 10)
            Circle().trim(from: 0, to: max(0.01, min(1, value))).stroke(color, style: StrokeStyle(lineWidth: size / 10, lineCap: .round)).rotationEffect(.degrees(-90))
            VStack(spacing: -2) {
                Text("LEVEL").font(.system(size: size / 8, weight: .bold)).foregroundStyle(.secondary)
                Text(label).font(.custom("Georgia", size: size / 2.4)).minimumScaleFactor(0.5).lineLimit(1)
            }
        }.frame(width: size, height: size)
    }
}

struct Spark: View {
    let values: [Double]
    var color: Color = .purple
    var body: some View {
        let mx = max(values.max() ?? 1, 1)
        HStack(alignment: .bottom, spacing: 3) {
            ForEach(Array(values.enumerated()), id: \.offset) { i, v in
                RoundedRectangle(cornerRadius: 1.5).fill(i == values.count - 1 ? color : color.opacity(0.45))
                    .frame(maxWidth: .infinity).frame(height: max(2, CGFloat(v / mx) * 44))
            }
        }.frame(height: 44, alignment: .bottom)
    }
}

struct Empty: View {
    let text: String
    var body: some View { Text(text).font(.custom("Georgia", size: 15)).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading) }
}

// Every widget: the message if there is one, the system background, and where a tap goes.
struct Card<Content: View>: View {
    let entry: LifeEntry
    var path: String = "/"
    @ViewBuilder let content: (WData) -> Content
    var body: some View {
        Group {
            if let d = entry.data { content(d) }
            else { Text(entry.message ?? "Loading…").font(.system(size: 13, weight: .semibold)).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading) }
        }
        .containerBackground(for: .widget) { Color(.systemBackground) }
        .widgetURL(Life.link(path))
    }
}
