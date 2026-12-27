import SwiftUI

struct Statistics: View {
    @Environment(LibraryStore.self) private var store

    @State private var deckID: Int?
    @State private var report: Report?

    var body: some View {
        NavigationStack {
            Group {
                if let report {
                    GeometryReader { proxy in
                        let page = PageLayout(proxy.size)
                        let layout = page.sections(spacing: 24)
                        ScrollView {
                            VStack(alignment: .leading, spacing: 24) {
                                HStack(spacing: 0) {
                                    metric("今日复习", "\(report.today)")
                                    metric("近 30 天", "\(report.month)")
                                    metric("记住率", report.retention)
                                }
                                Divider()
                                layout {
                                    rhythm(report.history)
                                    if !page.sideBySide { Divider() }
                                    ratings(report)
                                }
                                Divider()
                                Text("到期预测 · 今天起 31 天").font(.title3.bold())
                                let peak = max(1, report.upcoming.max() ?? 0)
                                if !report.upcoming.contains(where: { $0 > 0 }) {
                                    Text("未来 31 天暂无到期卡片").foregroundStyle(Color.muted)
                                } else {
                                    HStack(alignment: .bottom, spacing: 3) {
                                        ForEach(Array(report.upcoming.enumerated()), id: \.offset) { index, count in
                                            RoundedRectangle(cornerRadius: 3).fill(index == 0 ? Color.seal : Color.blueInk)
                                                .frame(height: count == 0 ? 0 : max(1, 96 * CGFloat(count) / CGFloat(peak)))
                                                .accessibilityLabel("\(index) 天后 \(count) 张")
                                        }
                                    }
                                }
                                ForEach(report.lines, id: \.self) { Text($0) }
                            }
                            .frame(width: page.contentWidth)
                            .padding(.vertical, 24)
                            .frame(maxWidth: .infinity)
                        }
                        .background(Color.paper)
                    }
                } else { ProgressView() }
            }
            .toolbar {
                Menu {
                    Picker("卡组", selection: $deckID) {
                        Text("全部卡组").tag(Int?.none)
                        ForEach(store.library.decks) { deck in Text(deck.name).tag(Optional(deck.id)) }
                    }
                } label: { Text(store.library.decks.first { $0.id == deckID }?.name ?? "全部卡组").lineLimit(1) }
            }
            .task(id: "\(store.revision):\(deckID ?? 0)") {
                while !Task.isCancelled {
                    do {
                        let next: Report = try await store.engine.call(Command(op: "stats", deckId: deckID))
                        guard !Task.isCancelled else { return }
                        report = next
                    }
                    catch { store.error = error.localizedDescription; return }
                    do { try await Task.sleep(for: .seconds(60)) } catch { return }
                }
            }
            .task(id: store.connection?.enabled) {
                guard store.connection?.enabled == true else { return }
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(15)) } catch { return }
                    await store.sync()
                }
            }
            .navigationTitle("统计").foregroundStyle(Color.ink)
        }
    }

    private func rhythm(_ days: [Report.Day]) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            HStack {
                Text("复习节律").font(.title3.bold())
                Spacer()
                Text("近 16 周").font(.subheadline).foregroundStyle(Color.muted)
            }
            if !days.contains(where: { $0.reviews > 0 }) {
                Text("近 16 周暂无复习记录").foregroundStyle(Color.muted)
            } else {
                VStack(spacing: 10) {
                    HStack(spacing: 4) {
                        ForEach(0..<16, id: \.self) { week in
                            VStack(spacing: 4) {
                                ForEach(0..<7, id: \.self) { day in
                                    let offset = 7 * week + day
                                    let date = days[offset].date
                                    let count = days[offset].reviews
                                    RoundedRectangle(cornerRadius: 3)
                                        .fill(Color.ink.opacity(shade(count)))
                                        .aspectRatio(1, contentMode: .fit)
                                        .overlay {
                                            if offset == days.count - 1 { RoundedRectangle(cornerRadius: 3).stroke(Color.seal, lineWidth: 1.5) }
                                        }
                                        .accessibilityLabel("\(date, style: .date) 复习 \(count) 次")
                                }
                            }
                        }
                    }
                    HStack {
                        Text(days[0].date, format: .dateTime.month().day())
                        Spacer()
                        Text("今天")
                    }.font(.caption).foregroundStyle(Color.muted)
                }
            }
        }
        .frame(maxWidth: .infinity)
    }

    private func ratings(_ report: Report) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            Text("近 30 天评分").font(.title3.bold())
            ForEach(Rating.allCases, id: \.self) { rating in
                let count = report.ratings[rating.rawValue - 1]
                HStack(spacing: 16) {
                    Text(rating.title).font(.subheadline)
                    ProgressView(value: Double(count), total: Double(max(1, report.month)))
                        .tint(rating.color).scaleEffect(x: 1, y: 1.7)
                    Text("\(count)").monospacedDigit().frame(minWidth: 32, alignment: .trailing)
                }.accessibilityElement(children: .combine)
            }
            Text("记住率按近 30 天复习卡中选择「困难」「良好」或「简单」的比例计算。每天 \(report.rolloverHour) 点开始新的学习日。")
                .font(.footnote).lineSpacing(4).foregroundStyle(Color.muted)
        }
        .frame(maxWidth: .infinity)
    }

    private func metric(_ name: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(name).font(.subheadline).foregroundStyle(Color.muted)
            Text(value).font(.system(.largeTitle, design: .serif)).lineLimit(1).minimumScaleFactor(0.65)
        }.frame(maxWidth: .infinity, alignment: .leading)
    }

    private func shade(_ count: Int) -> Double {
        switch count {
        case 0: 0
        case 1...3: 0.2
        case 4...6: 0.4
        case 7...9: 0.62
        default: 0.9
        }
    }
}
