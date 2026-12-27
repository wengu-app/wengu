import SwiftUI

extension Rating {
    var title: String {
        switch self {
        case .again: "重来"
        case .hard: "困难"
        case .good: "良好"
        case .easy: "简单"
        }
    }

    var color: Color {
        switch self {
        case .again: .seal
        case .hard: .goldInk
        case .good: .greenInk
        case .easy: .blueInk
        }
    }
}

struct StudyView: View {
    var deck: Deck?
    @Environment(LibraryStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.horizontalSizeClass) private var sizeClass
    @AppStorage("intervals") private var intervals = true
    @State private var session: Session?
    @State private var editing: Card?
    @State private var editingRevision = 0
    @State private var explaining = false
    @State private var busy = false
    @State private var revealed = false
    @State private var interaction: ArtifactResult?
    @State private var start = ContinuousClock.now
    private var loaded: Bool { session != nil }
    private var done: Int { session?.done ?? 0 }
    private var remaining: Int { session?.remaining ?? 0 }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                ProgressView(value: Double(done), total: Double(max(1, done + remaining)))
                    .tint(.seal).padding(.top, 14)
                    .accessibilityLabel("本轮进度")
                if let card = session?.card {
                    if session?.rich == true {
                        let token = session?.token
                        RichCard(id: card.id, type: card.typeId, revealed: revealed, reveal: reveal) { event in
                            guard !busy, !revealed, session?.token == token else { return }
                            interaction = event
                            if event.autoRate && event.outcome != "completed" && start.duration(to: .now) >= .milliseconds(400) {
                                rate(card, event.outcome == "correct" ? .good : .again, automatic: true)
                            } else { reveal() }
                        }.id(token)
                    } else { face(card).id(card.id) }
                    controls(card)
                        .frame(minHeight: 76)
                        .padding(.bottom, 18)
                } else if loaded {
                    completion
                }
            }
            // Let the miniature question fade out before the full-size text appears.
            .opacity(loaded ? 1 : 0)
            .animation(deck == nil && !reduceMotion ? .easeOut(duration: 0.10).delay(0.08) : nil, value: loaded)
            .frame(maxWidth: 640)
            .padding(.horizontal, 22)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.paper)
            .foregroundStyle(Color.ink)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("结束复习", systemImage: "xmark") { dismiss() }.accessibilityIdentifier("closeStudy")
                }
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 3) {
                        Text(deck?.name ?? "全部卡组").font(.headline).lineLimit(1)
                        Text("本轮剩余 \(remaining) 张").font(.caption).monospacedDigit().foregroundStyle(Color.muted)
                    }
                }
                if let session, let card = session.card {
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu("复习操作", systemImage: "ellipsis.circle") {
                            Button("为什么现在复习？", systemImage: "calendar") { explaining = true }
                            Button("编辑卡片", systemImage: "pencil") { editingRevision = store.revision; editing = card }
                            Button("搁置到明天", systemImage: "moon") { action("bury") }
                            Button("暂停复习", systemImage: "pause") { action("suspend") }
                            Menu("标记", systemImage: session.flag > 0 ? "flag.fill" : "flag") {
                                ForEach(Array(["清除标记","红色","橙色","绿色","蓝色","粉色","青色","紫色"].enumerated()), id: \.offset) { index, name in
                                    Button(index == session.flag ? "✓ " + name : name) { action("flag", flag: index) }
                                }
                            }
                        }.accessibilityIdentifier("reviewActions")
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("撤销评分", systemImage: "arrow.uturn.backward", action: undo)
                        .disabled(session?.canUndo != true).accessibilityIdentifier("undo")
                }
            }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: revealed) { _, new in new }
        .sensoryFeedback(.selection, trigger: done)
        .disabled(busy)
        .alert("排期依据", isPresented: $explaining) { Button("好") {} }
            message: { Text(session?.why.joined(separator: "\n") ?? "") }
        .sheet(item: $editing, onDismiss: {
            if editingRevision != store.revision { Task { await apply(Command(op: "start", deckId: deck?.id)) } }
        }) { CardEditor(card: $0) }
        .onDisappear { store.studying = false }
        .task {
            store.studying = true
            if !loaded { await apply(Command(op: "start", deckId: deck?.id)) }
        }
    }

    private func action(_ name: String, flag: Int? = nil) {
        guard let session else { return }
        Task { await apply(Command(op: "review", token: session.token, flag: flag, action: name),
                           showAnswer: name == "flag" && revealed) }
    }

    private func apply(_ command: Command, showAnswer: Bool = false) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            session = try await store.engine.call(command)
            if command.op != "start" { store.studyChanged() }
            interaction = nil
            revealed = showAnswer
            start = .now
        } catch {
            store.error = error.localizedDescription
            dismiss()
        }
    }

    private func face(_ card: Card) -> some View {
        ScrollView {
            VStack(spacing: 0) {
                if let parent = store.library.decks.first(where: { $0.id == card.deckId }) {
                    Text(parent.name).font(.subheadline).foregroundStyle(Color.muted).padding(.bottom, 30)
                }
                Text(card.question)
                    .font(.system(size: card.question.count < 4 ? 62 : 32, design: .serif))
                    .lineSpacing(6)
                    .accessibilityIdentifier("question")
                if revealed {
                    HStack(spacing: 12) {
                        Rectangle().fill(Color.rule).frame(height: 1)
                        Image("Mark").resizable().scaledToFit().frame(width: 19, height: 13).foregroundStyle(Color.seal)
                        Rectangle().fill(Color.rule).frame(height: 1)
                    }.frame(maxWidth: 168).padding(.vertical, 35)
                    Text(card.answer).font(.title2.weight(.medium)).lineSpacing(5).accessibilityIdentifier("answer")
                    if !card.note.isEmpty {
                        Text(card.note).font(.body).foregroundStyle(Color.muted).lineSpacing(8).padding(.top, 22)
                    }
                }
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 6)
            .padding(.top, sizeClass == .regular ? 156 : 96).padding(.bottom, 30)
        }
        .scrollBounceBehavior(.basedOnSize)
        .contentShape(Rectangle())
        .onTapGesture { if !revealed { reveal() } }
    }

    @ViewBuilder private func controls(_ card: Card) -> some View {
        if revealed {
            GlassEffectContainer(spacing: 6) {
                HStack(spacing: 8) {
                    ForEach(Rating.allCases, id: \.self) { rating in
                        Button {
                            rate(card, rating)
                        } label: {
                            VStack(spacing: 5) {
                                Text(rating.title).font(.headline).foregroundStyle(rating.color)
                                if intervals {
                                    Text(session?.labels[rating.rawValue - 1] ?? "").monospacedDigit()
                                        .font(.caption).foregroundStyle(Color.muted)
                                }
                            }
                            .frame(maxWidth: .infinity, minHeight: 64)
                            .contentShape(Capsule())
                        }
                        .buttonStyle(.plain).glassEffect(.regular.interactive())
                        .accessibilityIdentifier("rate-\(rating.rawValue)")
                    }
                }
            }
        } else {
            PrimaryButton("显示答案", action: reveal).accessibilityIdentifier("reveal")
        }
    }

    private var completion: some View {
        VStack(spacing: 14) {
            Spacer()
            Image(systemName: "checkmark.circle").font(.system(size: 44, weight: .light)).foregroundStyle(Color.seal)
            if let session, session.limitedReviews > 0 {
                Text("今日计划已完成").font(.title.bold())
                Text("还有 \(session.limitedReviews) 张到期卡超出今日上限。").foregroundStyle(Color.muted)
            } else {
                Text("本轮复习完成").font(.title.bold())
                Text("当前到期卡已全部复习").foregroundStyle(Color.muted)
            }
            Text("已评分 \(done) 次").foregroundStyle(Color.muted)
            TimelineView(.periodic(from: .now, by: 5)) { time in
                if let ms = session?.nextDue, Date(milliseconds: ms) <= time.date {
                    Button("继续学习") { Task { await apply(Command(op: "start", deckId: deck?.id)) } }.buttonStyle(.glass)
                } else if let ms = session?.nextDue {
                    let due = Date(milliseconds: ms)
                    Text("下一张学习卡在 \(due, style: .time) 到期").font(.subheadline).foregroundStyle(Color.muted)
                }
            }
            Spacer()
            PrimaryButton("完成") { dismiss() }.padding(.bottom, 24)
        }.frame(maxWidth: .infinity)
    }

    private func reveal() {
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) { revealed = true }
    }

    private func rate(_ card: Card, _ rating: Rating, automatic: Bool = false) {
        guard revealed || automatic, let session, session.card?.id == card.id else { return }
        let elapsed = start.duration(to: .now).components
        let ms = Int(elapsed.seconds * 1_000 + elapsed.attoseconds / 1_000_000_000_000_000)
        var event = interaction
        event?.autoRate = automatic
        Task { await apply(Command(op: "answer", token: session.token, rating: rating, takenMs: ms, interaction: event)) }
    }

    private func undo() {
        Task { await apply(Command(op: "undo"), showAnswer: true) }
    }
}
