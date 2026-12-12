import SwiftUI

@main
struct WenguApp: App {
    @State private var store: LibraryStore
    @AppStorage("appearance") private var appearance = "system"

    init() {
        var file: URL? = URL.applicationSupportDirectory.appending(path: "demo.json")
        #if DEBUG
        if CommandLine.arguments.contains("-uiTesting") { file = nil }
        #endif
        _store = State(initialValue: LibraryStore(file: file))
    }

    var body: some Scene {
        WindowGroup {
            TabView {
                Tab("今日", systemImage: "sun.horizon") { HomeView() }
                Tab("卡片", systemImage: "rectangle.stack") { NavigationStack { Browser() } }
                Tab("统计", systemImage: "chart.bar") { Statistics() }
            }
            .environment(store)
            .tint(.seal)
            .preferredColorScheme(appearance == "system" ? nil : (appearance == "dark" ? .dark : .light))
            .alert("本机资料", isPresented: Binding(get: { store.error != nil }, set: { if !$0 { store.error = nil } })) {
                Button("好") { store.error = nil }
            } message: { Text(store.error ?? "") }
        }
    }
}

struct HomeView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var deal
    @State private var reviewing = false
    @State private var settings = false
    @State private var editor = false
    @State private var newDeck = false

    var body: some View {
        NavigationStack {
            TimelineView(.periodic(from: .now, by: 10)) { timeline in
                let now = timeline.date
                let queue = store.library.studyQueue(nil, now: now)
                let counts = QueueCounts(queue)
                GeometryReader { proxy in
                    let width = proxy.size.width
                    let page = PageLayout(proxy.size)
                    let layout = page.sections(spacing: 34)
                    let fanWidth = width < 600 ? min(206, width / 2) : page.contentWidth * (page.sideBySide ? 0.25 : 0.5)
                    ScrollView {
                        VStack(alignment: .leading, spacing: 0) {
                            Text(now.formatted(.dateTime.month().day().weekday(.wide).locale(Locale(identifier: "zh_CN"))))
                                .font(.subheadline).foregroundStyle(Color.muted)
                            layout {
                                today(counts, question: queue.first?.question, now: now, fanWidth: fanWidth)
                                decks(now: now)
                            }
                        }
                        .frame(width: page.contentWidth)
                        .padding(.top, width < 600 ? 21 : (page.sideBySide ? 80 : 48))
                        .padding(.bottom, 24)
                        .frame(maxWidth: .infinity)
                    }
                    .background(Color.paper)
                }
            }
            .navigationDestination(for: Deck.self) { Browser(deck: $0) }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    HStack(spacing: 8) {
                        Image("Mark").resizable().scaledToFit().foregroundStyle(Color.seal).frame(width: 30, height: 22)
                        Text("温故").font(.title2.bold())
                    }.fixedSize()
                }.sharedBackgroundVisibility(.hidden)
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Menu("添加", systemImage: "plus") {
                        Button("添加卡片", systemImage: "rectangle.stack.badge.plus") { editor = true }
                        Button("新建卡组", systemImage: "folder.badge.plus") { newDeck = true }
                    }.accessibilityIdentifier("add")
                    Button("设置", systemImage: "gearshape") { settings = true }.accessibilityIdentifier("settings")
                }
            }
            .fullScreenCover(isPresented: $reviewing) {
                if reduceMotion {
                    StudyView()
                } else {
                    StudyView().navigationTransition(.zoom(sourceID: "topCard", in: deal))
                }
            }
            .sheet(isPresented: $settings) { SettingsView() }
            .sheet(isPresented: $editor) { CardEditor(card: .blank(in: store.library, deck: nil)) }
            .sheet(isPresented: $newDeck) { CreateDeck() }
        }
        .foregroundStyle(Color.ink)
    }

    private func today(_ counts: QueueCounts, question: String?, now: Date, fanWidth: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 3) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(counts.total > 0 ? "今日待复习" : "已完成当前复习")
                        .font(.title3.weight(.medium))
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        total(counts, expanded: fanWidth > 240)
                        Text("张").font(.subheadline).foregroundStyle(Color.muted)
                    }
                    estimate(counts)
                }
                Spacer(minLength: 0)
                ReviewFan(counts: counts, question: question, namespace: deal)
                    .aspectRatio(1.5, contentMode: .fit)
                    .frame(width: fanWidth)
                    .offset(x: 4, y: -3)
            }
            .padding(.top, 8)
            Breakdown(counts: counts).padding(.vertical, 16)
            if counts.total > 0 {
                PrimaryButton("开始复习", icon: "arrow.right") { reviewing = true }
                    .accessibilityIdentifier("studyAll")
            } else if let date = store.library.nextLearning(in: nil, now: now) {
                Text("下一张学习卡在 \(date, style: .time) 到期").foregroundStyle(Color.muted)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func decks(now: Date) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("我的卡组").font(.title3.bold())
                Spacer()
                Text("\(store.library.decks.count) 组 · \(store.library.cards.count) 张")
                    .font(.subheadline).foregroundStyle(Color.muted)
            }.padding(.bottom, 8)
            ForEach(store.library.decks) { deck in
                NavigationLink(value: deck) {
                    deckRow(deck, now: now)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("deck-\(deck.id)")
                if deck != store.library.decks.last { Divider().padding(.leading, 56) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func estimate(_ counts: QueueCounts) -> some View {
        if counts.total > 0 {
            Label("约 \(counts.minutes) 分钟", systemImage: "clock")
                .font(.footnote).foregroundStyle(Color.muted)
        }
    }

    private func total(_ counts: QueueCounts, expanded: Bool) -> some View {
        Text("\(counts.total)")
            .font(.reviewCount(size: expanded ? 84 : 64))
            .foregroundStyle(Color.ink)
            .lineLimit(1)
            .minimumScaleFactor(0.45)
            .contentTransition(.numericText())
    }

    private func deckRow(_ deck: Deck, now: Date) -> some View {
        let count = store.library.queue(deck.id, now: now).count
        return HStack(spacing: 16) {
            DeckCover(deck: deck)
            VStack(alignment: .leading, spacing: 4) {
                Text(deck.name).font(.body.weight(.medium))
                Text("共 \(store.library.cards(in: deck.id).count) 张").font(.caption).foregroundStyle(Color.muted)
            }
            Spacer()
            HStack(spacing: 13) {
                if count > 0 {
                    Text("\(count)").font(.body.monospacedDigit())
                        .accessibilityLabel("待复习 \(count) 张")
                } else {
                    Image(systemName: "checkmark").foregroundStyle(Color.greenInk).accessibilityLabel("已完成")
                }
                Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(Color.muted.opacity(0.55))
            }
        }.padding(.vertical, 13).contentShape(Rectangle())
    }
}
