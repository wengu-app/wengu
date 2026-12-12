import SwiftUI

struct Statistics: View {
    @Environment(LibraryStore.self) private var store

    var body: some View {
        NavigationStack {
            TimelineView(.periodic(from: .now, by: 60)) { time in
                let today = StudyDay.start(time.date)
                let days = Dictionary(grouping: store.library.history) { StudyDay.start($0.date) }
                let cutoff = StudyDay.start(today, offset: -29)
                let month = store.library.history.filter { $0.date >= cutoff }
                let reviews = month.filter(\.wasReview)
                GeometryReader { proxy in
                    let page = PageLayout(proxy.size)
                    let layout = page.sections(spacing: 24)
                    ScrollView {
                        VStack(alignment: .leading, spacing: 24) {
                            HStack(spacing: 0) {
                                metric("今日复习", "\(days[today]?.count ?? 0)")
                                metric("近 30 天", "\(month.count)")
                                metric("记住率", retention(reviews))
                            }
                            Divider()
                            layout {
                                rhythm(today: today, days: days)
                                if !page.sideBySide { Divider() }
                                ratings(month)
                            }
                        }
                        .frame(width: page.contentWidth)
                        .padding(.vertical, 24)
                        .frame(maxWidth: .infinity)
                    }
                    .background(Color.paper)
                }
            }
            .navigationTitle("统计").foregroundStyle(Color.ink)
        }
    }

    private func rhythm(today: Date, days: [Date: [Review]]) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            HStack {
                Text("复习节律").font(.title3.bold())
                Spacer()
                Text("近 16 周").font(.subheadline).foregroundStyle(Color.muted)
            }
            VStack(spacing: 10) {
                HStack(spacing: 4) {
                    ForEach(0..<16, id: \.self) { week in
                        VStack(spacing: 4) {
                            ForEach(0..<7, id: \.self) { day in
                                let offset = 7 * week + day - 111
                                let date = StudyDay.start(today, offset: offset)
                                let count = days[date]?.count ?? 0
                                RoundedRectangle(cornerRadius: 3)
                                    .fill(Color.ink.opacity(shade(count)))
                                    .aspectRatio(1, contentMode: .fit)
                                    .overlay {
                                        if offset == 0 { RoundedRectangle(cornerRadius: 3).stroke(Color.seal, lineWidth: 1.5) }
                                    }
                                    .accessibilityLabel("\(date, style: .date) 复习 \(count) 次")
                            }
                        }
                    }
                }
                HStack {
                    Text(StudyDay.start(today, offset: -111), format: .dateTime.month().day())
                    Spacer()
                    Text("今天")
                }.font(.caption).foregroundStyle(Color.muted)
            }
        }
        .frame(maxWidth: .infinity)
    }

    private func ratings(_ month: [Review]) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            Text("近 30 天评分").font(.title3.bold())
            ForEach(Rating.allCases, id: \.self) { rating in
                let count = month.filter { $0.input.rating == rating }.count
                HStack(spacing: 16) {
                    Text(rating.title).font(.subheadline)
                    ProgressView(value: Double(count), total: Double(max(1, month.count)))
                        .tint(rating.color).scaleEffect(x: 1, y: 1.7)
                    Text("\(count)").monospacedDigit().frame(minWidth: 32, alignment: .trailing)
                }.accessibilityElement(children: .combine)
            }
            Text("记住率按近 30 天复习卡中选择「困难」「良好」或「简单」的比例计算。统计包含示例记录，每天凌晨 4 点更新日期。")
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
        case 0: 0.06
        case 1...3: 0.2
        case 4...6: 0.4
        case 7...9: 0.62
        default: 0.9
        }
    }

    private func retention(_ reviews: [Review]) -> String {
        guard !reviews.isEmpty else { return "—" }
        let passed = reviews.filter { $0.input.rating != .again }.count
        return (Double(passed) / Double(reviews.count)).formatted(.percent.precision(.fractionLength(0)))
    }
}
