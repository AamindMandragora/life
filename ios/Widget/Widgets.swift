import SwiftUI
import WidgetKit

// The Life widgets. Each one comes in small, medium and large (the big 2×2), and some on the lock screen.

let homeSizes: [WidgetFamily] = [.systemSmall, .systemMedium, .systemLarge]
func accent(_ d: WData) -> Color { Color(hex: d.color) ?? .purple }

// ---------- Today ----------
struct TodayView: View {
    @Environment(\.widgetFamily) var family
    let entry: LifeEntry
    var body: some View {
        Card(entry: entry) { d in
            let late = d.todo.filter { $0.late }.count
            let todays = d.todo.filter { $0.late || String($0.due.prefix(10)) <= d.date }
            let next = d.events.first { !$0.allDay && String($0.start.prefix(10)) == d.date }
            switch family {
            case .accessoryInline:
                Text(next.map { "\(Fmt.time($0.start, d.clock)) \($0.title)" } ?? "\(todays.count) to do · \(Fmt.pts(d.points.today)) pts")
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 1) {
                    Text("\(todays.count) to do · \(Fmt.pts(d.points.today)) pts").font(.headline)
                    if let n = next { Text("\(Fmt.time(n.start, d.clock)) \(n.title)").lineLimit(1) }
                    else if let t = todays.first { Text(t.title).lineLimit(1) }
                }.frame(maxWidth: .infinity, alignment: .leading)
            case .systemLarge:
                VStack(alignment: .leading, spacing: 8) {
                    HStack(alignment: .lastTextBaseline, spacing: 8) {
                        Text(Fmt.dayNum(d.date)).font(.custom("Georgia", size: 54)).foregroundStyle(accent(d))
                        VStack(alignment: .leading, spacing: 0) {
                            Text(Fmt.weekday(d.date)).font(.system(size: 15, weight: .semibold))
                            Text(Fmt.monthName(d.date)).font(.system(size: 12)).foregroundStyle(.secondary)
                        }
                        Spacer()
                        VStack(alignment: .trailing, spacing: 0) {
                            Text(Fmt.pts(d.points.today)).font(.custom("Georgia", size: 26))
                            Text("pts today").font(.system(size: 10)).foregroundStyle(.secondary)
                        }
                    }
                    let evs = d.events.filter { String($0.start.prefix(10)) <= Fmt.addDays(d.date, 1) }.prefix(4)
                    if !evs.isEmpty {
                        Header(title: "Coming up", color: accent(d))
                        ForEach(Array(evs.enumerated()), id: \.offset) { _, e in EventRow(e: e, d: d) }
                    }
                    Header(title: "To do", color: accent(d), trailing: late > 0 ? "\(late) late" : nil)
                    let n = evs.isEmpty ? 9 : max(3, 8 - evs.count)
                    if d.todo.isEmpty { Empty(text: "Nothing due. Don’t get used to it.") }
                    ForEach(Array(d.todo.prefix(n).enumerated()), id: \.offset) { _, t in TodoRow(t: t, d: d) }
                    Spacer(minLength: 0)
                    if let s = d.special.first, s.days <= 7 {
                        Text("✱ \(s.title)\(s.label.map { " · " + $0 } ?? "") · \(s.days == 0 ? "today" : s.days == 1 ? "tomorrow" : "in \(s.days) days")").font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
            default:
                HStack(alignment: .top, spacing: 16) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(Fmt.dayNum(d.date)).font(.custom("Georgia", size: family == .systemSmall ? 52 : 60)).foregroundStyle(accent(d)).lineLimit(1).minimumScaleFactor(0.6)
                        Text(Fmt.weekday(d.date)).font(.system(size: 12, weight: .semibold))
                        Spacer(minLength: 4)
                        Text("\(Fmt.pts(d.points.today)) pts today").font(.system(size: 11)).foregroundStyle(.secondary)
                        Text(todays.isEmpty ? "All done" : "\(todays.count) to do" + (late > 0 ? " · \(late) late" : ""))
                            .font(.system(size: 11)).foregroundStyle(late > 0 ? Color.late : Color.secondary)
                    }
                    if family != .systemSmall {
                        VStack(alignment: .leading, spacing: 5) {
                            if let n = next {
                                Text("NEXT · \(Fmt.time(n.start, d.clock))").font(.system(size: 9, weight: .bold)).foregroundStyle(accent(d))
                                Text(n.title).font(.system(size: 13, weight: .semibold)).lineLimit(1)
                                Spacer().frame(height: 2)
                            }
                            ForEach(Array(d.todo.prefix(next == nil ? 4 : 3).enumerated()), id: \.offset) { _, t in TodoRow(t: t, d: d, showDue: false) }
                            if d.todo.isEmpty && next == nil { Empty(text: "Nothing due. Don’t get used to it.") }
                            Spacer(minLength: 0)
                        }
                    }
                }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
    }
}
struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "LifeToday", intent: TodayConfig.self, provider: TodayProvider()) { TodayView(entry: $0) }
            .configurationDisplayName("Today")
            .description("The date, what's due, what's next and your points. Tick tasks off right here.")
            .supportedFamilies(homeSizes + [.accessoryRectangular, .accessoryInline])
    }
}

// ---------- To do ----------
struct TodoView: View {
    @Environment(\.widgetFamily) var family
    let entry: LifeEntry
    var body: some View {
        Card(entry: entry, path: entry.page.map { Life.pagePath($0) } ?? "/tasks") { d in
            let list = d.page?.todo ?? d.todo
            let title = d.page?.label ?? "To do"
            let col = Color(hex: d.page?.color) ?? accent(d)
            let late = list.filter { $0.late }.count
            switch family {
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 1) {
                    Text("\(list.count) to do" + (late > 0 ? " · \(late) late" : "")).font(.headline)
                    ForEach(Array(list.prefix(2).enumerated()), id: \.offset) { _, t in Text(t.title).lineLimit(1) }
                }.frame(maxWidth: .infinity, alignment: .leading)
            case .systemSmall:
                VStack(alignment: .leading, spacing: 5) {
                    HStack(alignment: .firstTextBaseline) {
                        Text("\(list.count)").font(.custom("Georgia", size: 30)).foregroundStyle(col)
                        Text(late > 0 ? "\(late) late" : "to do").font(.system(size: 11, weight: .semibold)).foregroundStyle(late > 0 ? Color.late : .secondary)
                    }
                    ForEach(Array(list.prefix(4).enumerated()), id: \.offset) { _, t in TodoRow(t: t, d: d, size: 12, showDue: false) }
                    if list.isEmpty { Empty(text: "All clear.") }
                    Spacer(minLength: 0)
                }
            default:
                let n = family == .systemLarge ? 13 : 5
                VStack(alignment: .leading, spacing: family == .systemLarge ? 6 : 5) {
                    Header(title: title, color: col, trailing: "\(list.count) open" + (late > 0 ? " · \(late) late" : ""))
                    if family == .systemLarge {
                        let groups = group(list.prefix(n), d)
                        ForEach(Array(groups.enumerated()), id: \.offset) { _, g in
                            Text(g.0).font(.system(size: 10, weight: .semibold)).foregroundStyle(g.0 == "Late" ? Color.late : .secondary).padding(.top, 2)
                            ForEach(Array(g.1.enumerated()), id: \.offset) { _, t in TodoRow(t: t, d: d, showDue: g.0 == "Later" || g.0 == "Late") }
                        }
                    } else {
                        ForEach(Array(list.prefix(n).enumerated()), id: \.offset) { _, t in TodoRow(t: t, d: d) }
                    }
                    if list.isEmpty { Empty(text: "Nothing due. Don’t get used to it.") }
                    Spacer(minLength: 0)
                }
            }
        }
    }
    func group(_ xs: ArraySlice<Todo>, _ d: WData) -> [(String, [Todo])] {
        var out: [(String, [Todo])] = []
        let tm = Fmt.addDays(d.date, 1)
        for t in xs {
            let day = String(t.due.prefix(10))
            let g = t.late && day < d.date ? "Late" : day <= d.date ? "Today" : day == tm ? "Tomorrow" : "Later"
            if let i = out.firstIndex(where: { $0.0 == g }) { out[i].1.append(t) } else { out.append((g, [t])) }
        }
        return out
    }
}
struct TodoWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "LifeTodo", intent: TodoConfig.self, provider: TodoProvider()) { TodoView(entry: $0) }
            .configurationDisplayName("To do")
            .description("Your open tasks, late ones first. Tap a box to finish one.")
            .supportedFamilies(homeSizes + [.accessoryRectangular])
    }
}

// ---------- Up next ----------
struct AgendaView: View {
    @Environment(\.widgetFamily) var family
    let entry: LifeEntry
    var body: some View {
        Card(entry: entry, path: "/cal") { d in
            let evs = d.events
            switch family {
            case .accessoryInline:
                Text(evs.first.map { "\(Fmt.when($0, d)) \($0.title)" } ?? "Nothing coming up")
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 1) {
                    ForEach(Array(evs.prefix(3).enumerated()), id: \.offset) { i, e in Text("\(Fmt.when(e, d)) \(e.title)").font(i == 0 ? .headline : .body).lineLimit(1) }
                    if evs.isEmpty { Text("Nothing coming up") }
                }.frame(maxWidth: .infinity, alignment: .leading)
            case .systemSmall:
                VStack(alignment: .leading, spacing: 3) {
                    Header(title: "Up next", color: accent(d))
                    if let e = evs.first {
                        Text(Fmt.when(e, d)).font(.custom("Georgia", size: 24)).foregroundStyle(Color(hex: e.color) ?? accent(d)).lineLimit(1).minimumScaleFactor(0.6)
                        Text(e.title).font(.system(size: 14, weight: .semibold)).lineLimit(2)
                        if let l = e.location { Text(l).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1) }
                        Spacer(minLength: 0)
                        if evs.count > 1 { Text("then \(evs[1].title) · \(Fmt.when(evs[1], d))").font(.system(size: 10)).foregroundStyle(.secondary).lineLimit(2) }
                    } else { Empty(text: "A clear calendar."); Spacer(minLength: 0) }
                }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            case .systemMedium:
                VStack(alignment: .leading, spacing: 5) {
                    Header(title: "Up next", color: accent(d))
                    ForEach(Array(evs.prefix(5).enumerated()), id: \.offset) { _, e in EventRow(e: e, d: d) }
                    if evs.isEmpty { Empty(text: "A clear calendar.") }
                    Spacer(minLength: 0)
                }
            default:
                // Large: the next days, each under its own heading.
                let days = byDay(Array(evs.prefix(14)))
                VStack(alignment: .leading, spacing: 4) {
                    Header(title: "Up next", color: accent(d))
                    ForEach(Array(days.prefix(6).enumerated()), id: \.offset) { _, g in
                        Text(Fmt.day(g.0, today: d.date) + (Fmt.days(d.date, g.0) > 1 ? "" : " · " + Fmt.weekday(g.0, short: true))).font(.system(size: 11, weight: .bold)).foregroundStyle(g.0 == d.date ? accent(d) : .primary).padding(.top, 3)
                        ForEach(Array(g.1.prefix(4).enumerated()), id: \.offset) { _, e in
                            HStack(spacing: 7) {
                                RoundedRectangle(cornerRadius: 1).fill(Color(hex: e.color) ?? accent(d)).frame(width: 3, height: 16)
                                Text(e.allDay ? "all day" : Fmt.time(e.start, d.clock)).font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary).frame(width: 52, alignment: .leading)
                                Text(e.title).font(.system(size: 13)).lineLimit(1)
                                Spacer(minLength: 0)
                                if let l = e.location { Text(l).font(.system(size: 10)).foregroundStyle(.secondary).lineLimit(1) }
                            }
                        }
                    }
                    if evs.isEmpty { Empty(text: "Two clear weeks. Suspicious.") }
                    Spacer(minLength: 0)
                }
            }
        }
    }
    func byDay(_ xs: [Ev]) -> [(String, [Ev])] {
        var out: [(String, [Ev])] = []
        for e in xs { let k = String(e.start.prefix(10)); if let i = out.firstIndex(where: { $0.0 == k }) { out[i].1.append(e) } else { out.append((k, [e])) } }
        return out
    }
}
struct AgendaWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "LifeAgenda", provider: Provider()) { AgendaView(entry: $0) }
            .configurationDisplayName("Up next")
            .description("Your next events, by day.")
            .supportedFamilies(homeSizes + [.accessoryRectangular, .accessoryInline])
    }
}

// ---------- Month ----------
struct MonthView: View {
    @Environment(\.widgetFamily) var family
    let entry: LifeEntry
    var body: some View {
        Card(entry: entry, path: "/cal/month") { d in
            if family == .systemLarge { month(d) } else { week(d) }
        }
    }
    func cell(_ ymd: String, _ d: WData, big: Bool) -> some View {
        let n = d.month.counts[ymd] ?? 0
        let today = ymd == d.date
        return VStack(spacing: 2) {
            Text(Fmt.dayNum(ymd)).font(.system(size: big ? 14 : 13, weight: today ? .bold : .regular))
                .foregroundStyle(today ? Color.white : (ymd < d.date ? Color.secondary : Color.primary))
                .frame(width: big ? 26 : 24, height: big ? 26 : 24)
                .background(Circle().fill(today ? accent(d) : Color.clear))
            HStack(spacing: 2) { ForEach(0..<min(n, 3), id: \.self) { _ in Circle().fill(accent(d).opacity(ymd < d.date ? 0.35 : 0.9)).frame(width: 4, height: 4) } }.frame(height: 4)
        }.frame(maxWidth: .infinity)
    }
    func heads(_ d: WData) -> [String] {
        let s = ["S", "M", "T", "W", "T", "F", "S"]
        return (0..<7).map { s[($0 + d.weekStart) % 7] }
    }
    func month(_ d: WData) -> some View {
        let first = d.month.first
        let wd = (Fmt.date(first).map { Fmt.cal.component(.weekday, from: $0) } ?? 1) - 1
        let lead = (wd - d.weekStart + 7) % 7
        let len = Fmt.date(first).flatMap { Fmt.cal.range(of: .day, in: .month, for: $0)?.count } ?? 30
        let cells: [String?] = Array(repeating: nil, count: lead) + (0..<len).map { Optional(Fmt.addDays(first, $0)) }
        let rows: [[String?]] = stride(from: 0, to: cells.count, by: 7).map { (i: Int) -> [String?] in
            let row: [String?] = Array(cells[i..<min(i + 7, cells.count)])
            let pad: [String?] = Array(repeating: nil, count: max(0, i + 7 - cells.count))
            return row + pad
        }
        let todayList = d.events.filter { String($0.start.prefix(10)) == d.date }.prefix(2)
        return VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .lastTextBaseline) {
                Text(Fmt.monthName(d.date)).font(.custom("Georgia", size: 24))
                Spacer()
                Text("\(d.todo.count) to do").font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary)
            }
            HStack { ForEach(Array(heads(d).enumerated()), id: \.offset) { _, h in Text(h).font(.system(size: 10, weight: .bold)).foregroundStyle(.secondary).frame(maxWidth: .infinity) } }
            ForEach(Array(rows.enumerated()), id: \.offset) { _, r in
                HStack(spacing: 0) { ForEach(Array(r.enumerated()), id: \.offset) { _, c in if let c { cell(c, d, big: true) } else { Color.clear.frame(maxWidth: .infinity, maxHeight: 1) } } }
            }
            Spacer(minLength: 0)
            ForEach(Array(todayList.enumerated()), id: \.offset) { _, e in EventRow(e: e, d: d, size: 12) }
        }
    }
    func week(_ d: WData) -> some View {
        let wd = (Fmt.date(d.date).map { Fmt.cal.component(.weekday, from: $0) } ?? 1) - 1
        let start = Fmt.addDays(d.date, -((wd - d.weekStart + 7) % 7))
        let days = (0..<7).map { Fmt.addDays(start, $0) }
        let small = family == .systemSmall
        return VStack(alignment: .leading, spacing: 6) {
            HStack { Text(Fmt.monthName(d.date)).font(.custom("Georgia", size: small ? 16 : 18)); Spacer() }
            if small {
                Text(Fmt.dayNum(d.date)).font(.custom("Georgia", size: 44)).foregroundStyle(accent(d))
                Text("\(d.month.counts[d.date] ?? 0) things today").font(.system(size: 11)).foregroundStyle(.secondary)
            } else {
                HStack { ForEach(Array(heads(d).enumerated()), id: \.offset) { _, h in Text(h).font(.system(size: 10, weight: .bold)).foregroundStyle(.secondary).frame(maxWidth: .infinity) } }
                HStack(spacing: 0) { ForEach(days, id: \.self) { cell($0, d, big: false) } }
                Spacer(minLength: 0)
                ForEach(Array(d.events.prefix(2).enumerated()), id: \.offset) { _, e in EventRow(e: e, d: d, size: 12) }
            }
            Spacer(minLength: 0)
        }
    }
}
struct MonthWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "LifeMonth", provider: Provider()) { MonthView(entry: $0) }
            .configurationDisplayName("Calendar")
            .description("The month at a glance (large) or this week (medium), with a dot for each thing on a day.")
            .supportedFamilies(homeSizes)
    }
}

// ---------- Points ----------
struct PointsView: View {
    @Environment(\.widgetFamily) var family
    let entry: LifeEntry
    var body: some View {
        Card(entry: entry, path: "/goals") { d in
            let p = d.points
            let lv = p.levelNeeds > 0 ? p.levelProgress / p.levelNeeds : 0
            switch family {
            case .accessoryCircular:
                Gauge(value: lv) { Text("Lv") } currentValueLabel: { Text("\(p.level)") }.gaugeStyle(.accessoryCircularCapacity)
            case .accessoryInline:
                Text("Level \(p.level) · \(Fmt.pts(p.week)) pts this week")
            case .systemSmall:
                VStack(spacing: 6) {
                    Ring(value: lv, label: "\(p.level)", color: accent(d), size: 70)
                    Text("\(Fmt.pts(p.today)) today · \(Fmt.pts(p.week)) week").font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.7)
                    Text("\(Fmt.pts(p.levelNeeds - p.levelProgress)) to level \(p.level + 1)").font(.system(size: 10)).foregroundStyle(.secondary)
                }.frame(maxWidth: .infinity, maxHeight: .infinity)
            default:
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 14) {
                        Ring(value: lv, label: "\(p.level)", color: accent(d), size: 76)
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 14) {
                                stat(Fmt.pts(p.today), "today"); stat(Fmt.pts(p.week), "this week"); stat(Fmt.pts(p.balance), "to spend")
                            }
                            Spark(values: p.perDay, color: accent(d))
                        }
                    }
                    if family == .systemLarge {
                        Header(title: "Big goals", color: accent(d))
                        ForEach(Array(d.goals.prefix(3).enumerated()), id: \.offset) { _, g in GoalRow(g: g, color: accent(d)) }
                        if d.goals.isEmpty { Text("No big goals yet.").font(.system(size: 12)).foregroundStyle(.secondary) }
                        Header(title: "Rewards", color: accent(d))
                        ForEach(Array(d.rewards.prefix(3).enumerated()), id: \.offset) { _, r in
                            HStack { Text(r.name).font(.system(size: 13)).lineLimit(1); Spacer(); Text(r.canClaim ? "ready" : r.cost.map { "\(Fmt.pts($0)) pts" } ?? "locked").font(.system(size: 11, weight: r.canClaim ? .bold : .regular)).foregroundStyle(r.canClaim ? accent(d) : .secondary) }
                        }
                        Spacer(minLength: 0)
                    }
                }
            }
        }
    }
    func stat(_ v: String, _ l: String) -> some View {
        VStack(alignment: .leading, spacing: 0) { Text(v).font(.custom("Georgia", size: 20)); Text(l).font(.system(size: 9)).foregroundStyle(.secondary) }
    }
}
struct PointsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "LifePoints", provider: Provider()) { PointsView(entry: $0) }
            .configurationDisplayName("Points")
            .description("Your level, points by day, and (large) goals and rewards.")
            .supportedFamilies(homeSizes + [.accessoryCircular, .accessoryInline])
    }
}

// ---------- Goals ----------
struct GoalRow: View {
    let g: Goal
    var color: Color = .purple
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text("\(g.level)").font(.custom("Georgia", size: 17)).foregroundStyle(color)
                Text(g.name).font(.system(size: 13, weight: .semibold)).lineLimit(1)
                if let n = g.levelName { Text(n).font(.system(size: 10, weight: .semibold)).padding(.horizontal, 5).padding(.vertical, 1).background(Capsule().fill(color.opacity(0.15))).lineLimit(1) }
                Spacer(minLength: 0)
                Text("+\(Fmt.pts(g.week)) wk").font(.system(size: 10)).foregroundStyle(.secondary)
            }
            Bar(value: g.needs > 0 ? g.progress / g.needs : 0, color: color)
        }
    }
}
struct GoalsView: View {
    @Environment(\.widgetFamily) var family
    let entry: LifeEntry
    var body: some View {
        Card(entry: entry, path: "/goals") { d in
            if family == .systemSmall, let g = d.goals.first {
                VStack(alignment: .leading, spacing: 4) {
                    Header(title: "Goal", color: accent(d))
                    Text(g.name).font(.system(size: 14, weight: .semibold)).lineLimit(2)
                    HStack(alignment: .lastTextBaseline, spacing: 4) {
                        Text("\(g.level)").font(.custom("Georgia", size: 40)).foregroundStyle(accent(d))
                        Text(g.levelName ?? "level").font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    Bar(value: g.needs > 0 ? g.progress / g.needs : 0, color: accent(d))
                    Text("\(Fmt.pts(g.needs - g.progress)) to \(g.nextName ?? "level \(g.level + 1)")").font(.system(size: 10)).foregroundStyle(.secondary).lineLimit(1)
                }
            } else {
                VStack(alignment: .leading, spacing: family == .systemLarge ? 12 : 8) {
                    Header(title: "Big goals", color: accent(d), trailing: "level \(d.points.level) overall")
                    ForEach(Array(d.goals.prefix(family == .systemLarge ? 7 : 3).enumerated()), id: \.offset) { _, g in
                        GoalRow(g: g, color: accent(d))
                        if family == .systemLarge { Text("\(Fmt.pts(g.progress)) / \(Fmt.pts(g.needs)) to \(g.nextName ?? "level \(g.level + 1)") · \(Fmt.pts(g.score)) all time").font(.system(size: 10)).foregroundStyle(.secondary).padding(.top, -6) }
                    }
                    if d.goals.isEmpty { Empty(text: "Add a big goal on the Goals page.") }
                    Spacer(minLength: 0)
                }
            }
        }
    }
}
struct GoalsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "LifeGoals", provider: Provider()) { GoalsView(entry: $0) }
            .configurationDisplayName("Big goals")
            .description("Each big goal's level and how close the next one is.")
            .supportedFamilies(homeSizes)
    }
}

// ---------- Habits ----------
struct HabitsView: View {
    @Environment(\.widgetFamily) var family
    let entry: LifeEntry
    var body: some View {
        Card(entry: entry, path: "/goals") { d in
            let risk = d.habits.filter { $0.atRisk }
            if family == .accessoryRectangular {
                VStack(alignment: .leading, spacing: 1) {
                    Text(risk.isEmpty ? "Habits on track" : "\(risk.count) at risk").font(.headline)
                    ForEach(Array((risk.isEmpty ? d.habits : risk).prefix(2).enumerated()), id: \.offset) { _, h in Text("\(h.name) \(h.count)/\(h.target)").lineLimit(1) }
                }.frame(maxWidth: .infinity, alignment: .leading)
            } else {
                let n = family == .systemLarge ? 8 : family == .systemMedium ? 4 : 3
                VStack(alignment: .leading, spacing: family == .systemLarge ? 10 : 7) {
                    Header(title: "Habits", color: accent(d), trailing: risk.isEmpty ? nil : "\(risk.count) at risk")
                    ForEach(Array(d.habits.prefix(n).enumerated()), id: \.offset) { _, h in
                        if family == .systemSmall {
                            HStack { Text(h.name).font(.system(size: 13, weight: .semibold)).lineLimit(1).foregroundStyle(h.atRisk ? Color.late : .primary); Spacer(); Text("\(h.count)/\(h.target)").font(.system(size: 12)).foregroundStyle(.secondary) }
                        } else {
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 8) {
                                    Text(h.name).font(.system(size: 13, weight: .semibold)).lineLimit(1)
                                    Pips(h: h, color: accent(d))
                                    Spacer(minLength: 0)
                                    Text(h.streak > 0 ? "\(h.streak) \(h.period == "day" ? "day" : "wk") streak" : "no streak").font(.system(size: 10, weight: .semibold)).foregroundStyle(h.streak > 0 ? accent(d) : .secondary)
                                }
                                if family == .systemLarge || h.atRisk {
                                    Text(h.atRisk ? "needs \(h.needed) more \(h.period == "day" ? "today" : "this week")" : "\(h.count) of \(h.target) \(h.period == "day" ? "today" : "this week") · best \(h.best)").font(.system(size: 10)).foregroundStyle(h.atRisk ? Color.late : .secondary)
                                }
                            }
                        }
                    }
                    if d.habits.isEmpty { Empty(text: "No habits yet.") }
                    Spacer(minLength: 0)
                }
            }
        }
    }
}
struct HabitsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "LifeHabits", provider: Provider()) { HabitsView(entry: $0) }
            .configurationDisplayName("Habits")
            .description("This period's count, streaks, and what's at risk.")
            .supportedFamilies(homeSizes + [.accessoryRectangular])
    }
}

// ---------- Scoreboard ----------
struct ScoreView: View {
    @Environment(\.widgetFamily) var family
    let entry: LifeEntry
    var body: some View {
        Card(entry: entry, path: "/together") { d in
            let ps = d.people
            let mx = max(ps.map { $0.week }.max() ?? 1, 1)
            if family == .systemSmall {
                VStack(alignment: .leading, spacing: 6) {
                    Header(title: "This week", color: accent(d))
                    ForEach(Array(ps.prefix(3).enumerated()), id: \.offset) { i, p in
                        HStack(alignment: .firstTextBaseline) {
                            Circle().fill(Color(hex: p.color) ?? .gray).frame(width: 8, height: 8)
                            Text(p.me ? "You" : p.name).font(.system(size: 13, weight: i == 0 ? .bold : .regular)).lineLimit(1)
                            Spacer()
                            Text(Fmt.pts(p.week)).font(.custom("Georgia", size: i == 0 ? 22 : 17))
                        }
                    }
                    Spacer(minLength: 0)
                }
            } else {
                VStack(alignment: .leading, spacing: family == .systemLarge ? 12 : 7) {
                    Header(title: "Scoreboard · this week", color: accent(d))
                    ForEach(Array(ps.prefix(family == .systemLarge ? 8 : 3).enumerated()), id: \.offset) { i, p in
                        let c = Color(hex: p.color) ?? .gray
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text(i == 0 ? "★" : "\(i + 1)").font(.system(size: 11, weight: .bold)).foregroundStyle(c).frame(width: 14)
                                Text(p.me ? "You" : p.name).font(.system(size: 14, weight: .semibold)).lineLimit(1)
                                Text("lv \(p.level)").font(.system(size: 10)).foregroundStyle(.secondary)
                                Spacer()
                                Text("+\(Fmt.pts(p.today)) today").font(.system(size: 10)).foregroundStyle(.secondary)
                                Text(Fmt.pts(p.week)).font(.custom("Georgia", size: 20))
                            }
                            Bar(value: p.week / mx, color: c, height: family == .systemLarge ? 7 : 5)
                        }
                    }
                    if ps.count < 2 { Text("Add a friend on Together to compete.").font(.system(size: 11)).foregroundStyle(.secondary) }
                    Spacer(minLength: 0)
                }
            }
        }
    }
}
struct ScoreWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "LifeScore", provider: Provider()) { ScoreView(entry: $0) }
            .configurationDisplayName("Scoreboard")
            .description("You and your friends: points this week.")
            .supportedFamilies(homeSizes)
    }
}

// ---------- A page ----------
struct PageView: View {
    @Environment(\.widgetFamily) var family
    let entry: LifeEntry
    var body: some View {
        Card(entry: entry, path: Life.pagePath(entry.data?.page?.tag ?? entry.page)) { d in
            if let pg = d.page {
                let c = Color(hex: pg.color) ?? accent(d)
                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 6) {
                        RoundedRectangle(cornerRadius: 2).fill(c).frame(width: 10, height: 10)
                        Text(pg.label).font(.custom("Georgia", size: family == .systemSmall ? 18 : 20)).lineLimit(1)
                        Spacer(minLength: 0)
                        if family != .systemSmall { Text("\(pg.todo.count) to do").font(.system(size: 10, weight: .semibold)).foregroundStyle(.secondary) }
                    }
                    if family == .systemLarge, let w = pg.why { Text(w).font(.custom("Georgia", size: 12)).italic().foregroundStyle(.secondary).lineLimit(2) }
                    if family == .systemMedium {
                        HStack(alignment: .top, spacing: 12) {
                            VStack(alignment: .leading, spacing: 5) { ForEach(Array(pg.todo.prefix(4).enumerated()), id: \.offset) { _, t in TodoRow(t: t, d: d, size: 12, showDue: false) }; if pg.todo.isEmpty { Empty(text: "Nothing to do.") } }
                            VStack(alignment: .leading, spacing: 5) { ForEach(Array(pg.events.prefix(4).enumerated()), id: \.offset) { _, e in EventRow(e: e, d: d, size: 12) } }
                        }
                    } else {
                        let nt = family == .systemLarge ? 7 : 3
                        ForEach(Array(pg.todo.prefix(nt).enumerated()), id: \.offset) { _, t in TodoRow(t: t, d: d, size: family == .systemSmall ? 12 : 13, showDue: family == .systemLarge) }
                        if family == .systemLarge {
                            if pg.todo.isEmpty { Empty(text: "Nothing to do here.") }
                            if !pg.events.isEmpty { Header(title: "Coming up", color: c).padding(.top, 4) }
                            ForEach(Array(pg.events.prefix(5).enumerated()), id: \.offset) { _, e in EventRow(e: e, d: d) }
                        } else if pg.todo.isEmpty, let e = pg.events.first { EventRow(e: e, d: d, size: 12) }
                    }
                    Spacer(minLength: 0)
                }
            } else {
                Text("Long-press → Edit Widget and type a page, like school.").font(.system(size: 12)).foregroundStyle(.secondary).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
    }
}
struct PageWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "LifePage", intent: PageConfig.self, provider: PageProvider()) { PageView(entry: $0) }
            .configurationDisplayName("A page")
            .description("One page of Life (school, jobs, gym…): its tasks and what's coming up.")
            .supportedFamilies(homeSizes)
    }
}

// ---------- Birthdays and holidays ----------
struct ComingView: View {
    @Environment(\.widgetFamily) var family
    let entry: LifeEntry
    func icon(_ k: String) -> String { k == "anniversary" ? "♥" : k == "birthday" ? "✱" : "✦" }
    func when(_ s: Special) -> String { s.days == 0 ? "today" : s.days == 1 ? "tomorrow" : "in \(s.days) days" }
    var body: some View {
        Card(entry: entry, path: "/settings") { d in
            if family == .systemSmall, let s = d.special.first {
                VStack(alignment: .leading, spacing: 3) {
                    Header(title: "Coming up", color: accent(d))
                    Spacer(minLength: 0)
                    Text(s.days == 0 ? "Today" : "\(s.days)").font(.custom("Georgia", size: 44)).foregroundStyle(accent(d))
                    if s.days > 0 { Text(s.days == 1 ? "day" : "days").font(.system(size: 11)).foregroundStyle(.secondary).padding(.top, -6) }
                    Text("\(icon(s.kind)) \(s.title)").font(.system(size: 13, weight: .semibold)).lineLimit(2)
                    if let l = s.label { Text(l).font(.system(size: 11)).foregroundStyle(.secondary) }
                }.frame(maxWidth: .infinity, alignment: .leading)
            } else {
                VStack(alignment: .leading, spacing: 7) {
                    Header(title: "Birthdays and holidays", color: accent(d))
                    ForEach(Array(d.special.prefix(family == .systemLarge ? 11 : 4).enumerated()), id: \.offset) { _, s in
                        HStack(spacing: 8) {
                            Text(icon(s.kind)).foregroundStyle(accent(d)).frame(width: 14)
                            Text(s.title).font(.system(size: 13, weight: s.days <= 7 ? .semibold : .regular)).lineLimit(1)
                            if let l = s.label { Text(l).font(.system(size: 10)).foregroundStyle(.secondary).lineLimit(1) }
                            Spacer(minLength: 0)
                            Text(when(s)).font(.system(size: 11)).foregroundStyle(s.days <= 7 ? accent(d) : .secondary)
                        }
                    }
                    if d.special.isEmpty { Empty(text: "Add birthdays in Settings.") }
                    Spacer(minLength: 0)
                }
            }
        }
    }
}
struct ComingWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "LifeComing", provider: Provider()) { ComingView(entry: $0) }
            .configurationDisplayName("Birthdays and holidays")
            .description("How many days until the next ones.")
            .supportedFamilies(homeSizes)
    }
}

@main
struct LifeWidgets: WidgetBundle {
    var body: some Widget {
        TodayWidget()
        TodoWidget()
        AgendaWidget()
        MonthWidget()
        PointsWidget()
        GoalsWidget()
        HabitsWidget()
        ScoreWidget()
        PageWidget()
        ComingWidget()
    }
}
