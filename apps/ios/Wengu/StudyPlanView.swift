import SwiftUI

struct StudyPlanView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let deck: Deck
    let plan: DeckPlan
    @State private var daily: String
    @State private var reviews: String
    @State private var target: String
    @State private var today: String?
    @State private var due: String?
    @State private var only: Bool

    init(deck: Deck, plan: DeckPlan) {
        self.deck = deck
        self.plan = plan
        _daily = State(initialValue: String(plan.newPerDay))
        _reviews = State(initialValue: String(plan.reviewsPerDay))
        _target = State(initialValue: String(plan.retentionPercent))
        _today = State(initialValue: plan.newToday == plan.newPerDay || plan.newToday == 0 ? nil : String(plan.newToday))
        _due = State(initialValue: plan.reviewsToday == plan.reviewsPerDay ? nil : String(plan.reviewsToday))
        _only = State(initialValue: plan.newToday == 0 && plan.newPerDay > 0)
    }

    private var updated: DeckPlan? {
        guard let n = Int(daily), let r = Int(reviews), let pct = Int(target),
              let tn = Int(only ? "0" : today ?? daily), let tr = Int(due ?? reviews),
              [n, r, tn, tr].allSatisfy({ (0...9999).contains($0) }), (70...99).contains(pct) else { return nil }
        var next = plan
        next.newPerDay = n
        next.reviewsPerDay = r
        next.retentionPercent = pct
        next.newToday = tn
        next.reviewsToday = tr
        return next
    }

    private func field(_ label: String, _ value: Binding<String>, extra: Int = 0, studied: Int = 0) -> some View {
        HStack {
            Text(label)
            Spacer()
            if extra > 0 {
                Button("+\(extra)") {
                    value.wrappedValue = String(min(9999, max(studied, Int(value.wrappedValue) ?? 0) + extra))
                }.buttonStyle(.borderless).disabled((Int(value.wrappedValue) ?? 0) >= 9999)
            }
            TextField(label, text: value).keyboardType(.numberPad).monospacedDigit()
                .multilineTextAlignment(.trailing).frame(width: 70).foregroundStyle(Color.ink)
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    field("新卡上限", $daily)
                    field("复习上限", $reviews)
                    field("目标记住率 (%)", $target)
                } header: { Text("每日计划 · " + deck.name) } footer: {
                    Text("目标越高，复习越频繁。修改后从下次评分起生效。")
                    if deck.hasChildren { Text("从本组开始学习时，上限包含子卡组。子卡组仍有各自的上限。") }
                }.listRowBackground(Color.sheet)
                Section {
                    Toggle("今天只复习", isOn: $only).accessibilityIdentifier("reviewOnly")
                    field("新卡上限", Binding(get: { only ? "0" : today ?? daily }, set: { today = $0 }),
                          extra: 10, studied: plan.newStudied).disabled(only)
                    field("复习上限", Binding(get: { due ?? reviews }, set: { due = $0 }),
                          extra: 50, studied: plan.reviewStudied)
                    Button("恢复每日计划") { today = nil; due = nil; only = false }
                } header: { Text("仅限今天") } footer: {
                    Text("今天已学 \(plan.newStudied) 张新卡，已复习 \(plan.reviewStudied) 张。上限包括今天已学的卡片。明天自动恢复每日计划。")
                }.listRowBackground(Color.sheet)
                if updated == nil { Text("张数须为 0 至 9999 的整数，目标记住率为 70% 至 99%。").foregroundStyle(Color.seal) }
            }
            .scrollDismissesKeyboard(.interactively)
            .scrollContentBackground(.hidden).background(Color.paper)
            .navigationTitle("学习计划").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") {
                        guard let updated else { return }
                        Task {
                            if await store.save(Command(op: "plan", deckId: deck.id, plan: updated)) { dismiss() }
                        }
                    }.disabled(updated == nil || store.saving).accessibilityIdentifier("savePlan")
                }
            }
        }
    }
}
