import SwiftUI

struct Browser: View {
    var deck: Deck?
    @Environment(LibraryStore.self) private var store
    @State private var search = ""
    @State private var selected: Card?
    @State private var reviewing = false

    @State private var page = Page()
    @State private var loading = false

    private func load(more: Bool = false) async {
        let query = search
        let version = store.revision
        let offset = more ? page.cards.count : 0
        loading = true
        defer { loading = false }
        do {
            let result: Page = try await store.engine.call(Command(op: "browse", deckId: deck?.id, query: query, offset: offset))
            guard !Task.isCancelled, search == query, store.revision == version else { return }
            if more { page.cards.append(contentsOf: result.cards) }
            else { page = result }
        } catch { store.error = error.localizedDescription }
    }

    var body: some View {
        List {
            if let deck, search.isEmpty {
                let counts = store.library.decks.first { $0.id == deck.id }?.counts ?? deck.counts
                VStack(alignment: .leading, spacing: 15) {
                    Breakdown(counts: counts).padding(.horizontal, 12).padding(.top, 16)
                    if counts.total > 0 {
                        PrimaryButton("复习 \(counts.total) 张", icon: "arrow.right") { reviewing = true }
                            .accessibilityIdentifier("studyDeck")
                    } else if let ms = page.nextDue {
                        let due = Date(milliseconds: ms)
                        Text("下一张学习卡在 \(due, style: .time) 到期").foregroundStyle(Color.muted)
                    }
                }
                .listRowBackground(Color.clear).listRowInsets(EdgeInsets()).listRowSeparator(.hidden)
                .padding(.bottom, 4)
            }

            Section {
                ForEach(page.cards) { card in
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
                            } else if card.due {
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
                            Task { _ = await store.save(Command(op: "save", card: copy)) }
                        }.tint(.goldInk)
                    }
                    .listRowBackground(Color.sheet)
                }
                if page.cards.count < page.total {
                    Button("加载更多") { Task { await load(more: true) } }.disabled(loading)
                }
                if page.cards.isEmpty && !loading {
                    ContentUnavailableView(search.isEmpty ? "还没有卡片" : "没有匹配的卡片",
                                           systemImage: search.isEmpty ? "rectangle.stack" : "magnifyingglass")
                        .listRowBackground(Color.clear)
                }
            } header: { Text("\(page.total) 张卡片") }
        }
        .scrollContentBackground(.hidden)
        .frame(maxWidth: 808)
        .frame(maxWidth: .infinity)
        .background(Color.paper)
        .task(id: "\(store.revision):\(search)") { await load() }
        .task {
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(15)) } catch { return }
                if !reviewing && deck != nil { await store.refresh() }
            }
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
        .fullScreenCover(isPresented: $reviewing, onDismiss: store.studyEnded) { StudyView(deck: deck) }
    }
}

extension Card {
    static func blank(in library: Library, deck: Deck?) -> Card {
        Card(id: 0,
             deckId: deck?.id ?? library.decks.first?.id ?? 0, question: "", answer: "")
    }
}

struct CardEditor: View {
    @Environment(LibraryStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State var card: Card

    private var isNew: Bool { card.id == 0 }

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
            .libraryAlert(store)
            .navigationTitle(isNew ? "添加卡片" : "编辑卡片")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") {
                        Task { if await store.save(Command(op: "save", card: card)) { dismiss() } }
                    }
                    .disabled(store.saving || [card.question, card.answer].contains { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })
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

    var body: some View {
        NavigationStack {
            Form {
                TextField("卡组名称", text: $name).listRowBackground(Color.sheet)
            }
            .scrollContentBackground(.hidden).background(Color.paper)
            .libraryAlert(store)
            .navigationTitle("新建卡组")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("新建") {
                        Task { if await store.save(Command(op: "create", name: name)) { dismiss() } }
                    }.disabled(trimmed.isEmpty || store.saving)
                }
            }
        }
        .presentationDetents([.medium])
    }
}

private extension View {
    func libraryAlert(_ store: LibraryStore) -> some View {
        alert("无法保存", isPresented: Binding(get: { store.error != nil }, set: { if !$0 { store.error = nil } })) {
            Button("好") { store.error = nil }
        } message: { Text(store.error ?? "") }
    }
}
