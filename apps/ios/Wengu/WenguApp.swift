import SwiftUI

@main
struct WenguApp: App {
    @State private var store: LibraryStore
    @AppStorage("appearance") private var appearance = "system"

    init() {
        var file: URL? = URL.applicationSupportDirectory.appending(path: "library.sqlite")
        var testing = false
        #if DEBUG
        testing = CommandLine.arguments.contains("-uiTesting")
        if testing || CommandLine.arguments.contains("-emptyTesting") { file = nil }
        #endif
        _store = State(initialValue: LibraryStore(file: file, testing: testing))
    }

    var body: some Scene {
        WindowGroup {
            Group {
                if store.revision > 0 {
                    if store.showStart { StartView().id(store.connection?.head.space) }
                    else { tabs }
                } else {
                    if store.error != nil {
                        ContentUnavailableView("资料库未打开", systemImage: "externaldrive.badge.exclamationmark")
                    } else {
                        ProgressView("正在打开资料库")
                    }
                }
            }
            .task(id: store.error == nil) { if store.revision == 0 && store.error == nil { await store.refresh() } }
            .environment(store)
            .tint(.seal)
            .preferredColorScheme(appearance == "system" ? nil : (appearance == "dark" ? .dark : .light))
            .alert("本机资料", isPresented: Binding(get: { store.error != nil }, set: { if !$0 { store.error = nil } })) {
                Button(store.revision == 0 ? "重试" : "好") { store.error = nil }
            } message: { Text(store.error ?? "") }
        }
    }

    private var tabs: some View {
        TabView {
            Tab("今日", systemImage: "sun.horizon") { HomeView() }
            Tab("卡片", systemImage: "rectangle.stack") { NavigationStack { Browser() } }
            Tab("统计", systemImage: "chart.bar") { Statistics() }
        }
    }
}

struct HomeView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var deal
    @Environment(\.scenePhase) private var scenePhase
    @State private var reviewing = false
    @State private var settings = false
    private var stream: String? {
        guard scenePhase == .active, !settings, !reviewing, !editor, !newDeck,
              let current = store.connection, current.enabled else { return nil }
        return current.head.space
    }
    @State private var editor = false
    @State private var newDeck = false

    var body: some View {
        NavigationStack {
            TimelineView(.periodic(from: .now, by: 10)) { timeline in
                let now = timeline.date
                let counts = store.library.counts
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
                                today(counts, question: store.library.question, fanWidth: fanWidth)
                                decks()
                            }
                        }
                        .frame(width: page.contentWidth)
                        .padding(.top, width < 600 ? 21 : (page.sideBySide ? 80 : 48))
                        .padding(.bottom, 24)
                        .frame(maxWidth: .infinity)
                    }
                    .background(Color.paper)
                    .disabled(store.saving)
                }
            }
            .task {
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(15)) } catch { return }
                    if !reviewing && !settings && !editor && !newDeck && scenePhase == .active {
                        if store.connection?.enabled == true { await store.sync() }
                        else { await store.refresh() }
                    }
                }
            }
            .task(id: stream) {
                guard let stream, let config = store.connection else { return }
                var retry = 1
                while !Task.isCancelled {
                    do {
                        try await config.observe { rev in
                            guard self.stream == stream, store.connection?.head.rev != rev else { return }
                            await store.sync()
                        }
                    } catch is CancellationError { return }
                    catch { /* Periodic sync remains available when events are blocked. */ }
                    do { try await Task.sleep(for: .seconds(retry)) } catch { return }
                    retry = min(60, retry * 2)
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
                    if store.saving { ProgressView() }
                    Menu("添加", systemImage: "plus") {
                        Button("添加卡片", systemImage: "rectangle.stack.badge.plus") { editor = true }
                        Button("新建卡组", systemImage: "folder.badge.plus") { newDeck = true }
                    }.accessibilityIdentifier("add").disabled(store.saving)
                    Button("设置", systemImage: "gearshape") { settings = true }.accessibilityIdentifier("settings").disabled(store.saving)
                }
            }
            .fullScreenCover(isPresented: $reviewing, onDismiss: store.studyEnded) {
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

    private func today(_ counts: QueueCounts, question: String?, fanWidth: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 3) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(counts.total > 0 || store.library.total == 0 ? "今日待复习" : store.library.limitedReviews > 0 ? "今日计划已完成" : "已完成当前复习")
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
            if store.library.limitedReviews > 0 {
                Text("还有 \(store.library.limitedReviews) 张到期卡超出今日上限。")
                    .font(.subheadline).foregroundStyle(Color.muted).padding(.bottom, 12)
            }
            if counts.total > 0 {
                PrimaryButton("开始复习", icon: "arrow.right") { reviewing = true }
                    .accessibilityIdentifier("studyAll")
            } else if store.library.total == 0 {
                PrimaryButton("添加第一张卡片", icon: "plus") { editor = true }
            } else if let ms = store.library.nextDue {
                let date = Date(milliseconds: ms)
                Text("下一张学习卡在 \(date, style: .time) 到期").foregroundStyle(Color.muted)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func decks() -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("我的卡组").font(.title3.bold())
                Spacer()
                Text("\(store.library.decks.count) 组 · \(store.library.total) 张")
                    .font(.subheadline).foregroundStyle(Color.muted)
            }.padding(.bottom, 8)
            ForEach(store.library.decks) { deck in
                NavigationLink(value: deck) {
                    deckRow(deck)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("deck-\(deck.name)")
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

    private func deckRow(_ deck: Deck) -> some View {
        let count = deck.counts.total
        return HStack(spacing: 16) {
            DeckCover(deck: deck)
            VStack(alignment: .leading, spacing: 4) {
                Text(deck.name).font(.body.weight(.medium))
                Text("共 \(deck.total) 张").font(.caption).foregroundStyle(Color.muted)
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
