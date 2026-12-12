import SwiftUI

struct Browser: View {
    var deck: Deck?
    @Environment(LibraryStore.self) private var store
    @State private var search = ""
    @State private var selected: Card?
    @State private var reviewing = false

    private var cards: [Card] {
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        return store.library.cards(in: deck?.id).filter { card in
            query.isEmpty || [card.question, card.answer, card.note].contains { $0.localizedStandardContains(query) }
        }
    }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 10)) { time in
            List {
                if let deck, search.isEmpty {
                    let counts = QueueCounts(store.library.queue(deck.id, now: time.date))
                    VStack(alignment: .leading, spacing: 15) {
                        Breakdown(counts: counts).padding(.horizontal, 12).padding(.top, 16)
                        if counts.total > 0 {
                            PrimaryButton("复习 \(counts.total) 张", icon: "arrow.right") { reviewing = true }
                                .accessibilityIdentifier("studyDeck")
                        } else if let due = store.library.nextLearning(in: deck.id, now: time.date) {
                            Text("下一张学习卡在 \(due, style: .time) 到期").foregroundStyle(Color.muted)
                        }
                    }
                    .listRowBackground(Color.clear).listRowInsets(EdgeInsets()).listRowSeparator(.hidden)
                    .padding(.bottom, 4)
                }

                Section {
                    ForEach(cards) { card in
                        Button { selected = card } label: {
                            HStack(spacing: 12) {
                                if deck == nil, let group = store.library.decks.first(where: { $0.id == card.deckId }) {
                                    DeckCover(deck: group)
                                }
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(card.question).lineLimit(1).fontWeight(.medium)
                                    Text(card.answer).font(.subheadline).foregroundStyle(Color.muted).lineLimit(1)
                                }
                                Spacer()
                                if card.suspended {
                                    Image(systemName: "pause.circle").accessibilityLabel("已暂停")
                                } else if card.due <= time.date {
                                    Circle().fill(Color.seal).frame(width: 6, height: 6).accessibilityLabel("待复习")
                                }
                            }
                            .contentShape(Rectangle()).padding(.vertical, 4)
                        }
                        .buttonStyle(.plain)
                        .swipeActions {
                            Button(card.suspended ? "恢复" : "暂停", systemImage: card.suspended ? "play" : "pause") {
                                var copy = card
                                copy.suspended.toggle()
                                _ = store.upsert(copy)
                            }.tint(.goldInk)
                        }
                        .listRowBackground(Color.sheet)
                    }
                    if cards.isEmpty {
                        ContentUnavailableView(search.isEmpty ? "还没有卡片" : "没有匹配的卡片",
                                               systemImage: search.isEmpty ? "rectangle.stack" : "magnifyingglass")
                            .listRowBackground(Color.clear)
                    }
                } header: { Text("\(cards.count) 张卡片") }
            }
            .scrollContentBackground(.hidden)
            .frame(maxWidth: 808)
            .frame(maxWidth: .infinity)
            .background(Color.paper)
        }
        .foregroundStyle(Color.ink)
        .navigationTitle(deck?.name ?? "卡片")
        .searchable(text: $search, prompt: "搜索问题、答案和笔记")
        .toolbar {
            Button("添加卡片", systemImage: "plus") {
                selected = Card.blank(in: store.library, deck: deck)
            }.accessibilityIdentifier("addCard")
        }
        .sheet(item: $selected) { CardEditor(card: $0) }
        .fullScreenCover(isPresented: $reviewing) { StudyView(deck: deck) }
    }
}

extension Card {
    static func blank(in library: Library, deck: Deck?) -> Card {
        Card(id: (library.cards.map(\.id).max() ?? 0) + 1,
             deckId: deck?.id ?? library.decks[0].id, question: "", answer: "")
    }
}

struct CardEditor: View {
    @Environment(LibraryStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State var card: Card

    private var isNew: Bool { !store.library.cards.contains { $0.id == card.id } }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("卡组", selection: $card.deckId) {
                        ForEach(store.library.decks) { deck in Text(deck.name).tag(deck.id) }
                    }
                }.listRowBackground(Color.sheet)
                Section("正面") {
                    TextField("问题", text: $card.question, axis: .vertical)
                        .lineLimit(3...).accessibilityIdentifier("front")
                }.listRowBackground(Color.sheet)
                Section("背面") {
                    TextField("答案", text: $card.answer, axis: .vertical)
                        .lineLimit(3...).accessibilityIdentifier("back")
                    TextField("补充说明（可选）", text: $card.note, axis: .vertical).lineLimit(2...)
                }.listRowBackground(Color.sheet)
                if !isNew {
                    Toggle("暂停复习", isOn: $card.suspended).listRowBackground(Color.sheet)
                }
            }
            .scrollContentBackground(.hidden).background(Color.paper)
            .navigationTitle(isNew ? "添加卡片" : "编辑卡片")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") {
                        if store.upsert(card) { dismiss() }
                    }
                    .disabled([card.question, card.answer].contains { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })
                    .accessibilityIdentifier("saveCard")
                }
            }
        }
    }
}

struct CreateDeck: View {
    @Environment(LibraryStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var duplicate: Bool { store.library.decks.contains { $0.name.localizedCaseInsensitiveCompare(trimmed) == .orderedSame } }

    var body: some View {
        NavigationStack {
            Form {
                TextField("卡组名称", text: $name).listRowBackground(Color.sheet)
                if duplicate { Text("已有同名卡组").foregroundStyle(Color.seal) }
            }
            .scrollContentBackground(.hidden).background(Color.paper)
            .navigationTitle("新建卡组")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("新建") { if store.createDeck(trimmed) { dismiss() } }.disabled(trimmed.isEmpty || duplicate)
                }
            }
        }
        .presentationDetents([.medium])
    }
}
