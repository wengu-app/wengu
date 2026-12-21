import SwiftUI
import UniformTypeIdentifiers

struct Browser: View {
    var deck: Deck?
    @Environment(LibraryStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var filter = SearchFilter()
    @State private var filtering = false
    @State private var planning: Deck?
    @State private var rename = false
    @State private var deleting = false
    @State private var name = ""
    private var current: Deck? {
        guard let deck else { return nil }
        return deck.id == 0 ? store.library.decks.first : store.library.decks.first { $0.id == deck.id }
    }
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
            let result: Page = try await store.engine.call(Command(op: "browse", deckId: current?.id, query: query, offset: offset, filter: filter))
            guard !Task.isCancelled, search == query, store.revision == version else { return }
            if more { page.cards.append(contentsOf: result.cards) }
            else { page = result }
        } catch { store.error = error.localizedDescription }
    }

    var body: some View {
        List {
            if filter != SearchFilter() { Button("清除筛选") { filter = SearchFilter() } }
            if let deck = current, search.isEmpty {
                let counts = store.library.decks.first { $0.id == deck.id }?.counts ?? deck.counts
                VStack(alignment: .leading, spacing: 15) {
                    Breakdown(counts: counts).padding(.horizontal, 12).padding(.top, 16)
                    if deck.limitedReviews > 0 {
                        Text("还有 \(deck.limitedReviews) 张到期卡超出今日上限。").font(.subheadline).foregroundStyle(Color.muted)
                    }
                    if let plan = deck.plan {
                        Button { planning = deck } label: {
                            HStack {
                                Label("学习计划", systemImage: "slider.horizontal.3")
                                Spacer()
                                Text("今天新卡 \(plan.newToday) · 复习 \(plan.reviewsToday)").foregroundStyle(Color.muted)
                                Image(systemName: "chevron.right").font(.caption)
                            }.font(.subheadline).padding(.horizontal, 12).frame(minHeight: 40).contentShape(Rectangle())
                        }.buttonStyle(.plain).accessibilityIdentifier("deckPlan")
                    }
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
                                Text(card.summary == "" ? "媒体卡片" : card.summary ?? card.question).lineLimit(1).fontWeight(.medium)
                                Text(card.subtitle ?? card.answer).font(.subheadline).foregroundStyle(Color.muted).lineLimit(1)
                                if !card.tags.isEmpty || card.buried == true || (card.flag ?? 0) > 0 {
                                    Text(((card.flag ?? 0) > 0 ? "⚑ \(card.flag ?? 0) " : "") +
                                         (card.buried == true ? "已搁置 " : "") + card.tags)
                                        .font(.caption).foregroundStyle(Color.seal).lineLimit(1)
                                }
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
        .onChange(of: store.revision) {
            if deck != nil && current == nil { dismiss() }
        }
        .task(id: "\(store.revision):\(filter.hashValue):\(search)") { await load() }
        .task {
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(15)) } catch { return }
                if !reviewing && deck != nil { await store.refresh() }
            }
        }
        .foregroundStyle(Color.ink)
        .navigationTitle(current?.name ?? "卡片")
        .searchable(text: $search, prompt: "搜索问题、答案和笔记")
        .toolbar {
            Menu("卡片操作", systemImage: "ellipsis.circle") {
                Button("筛选与排序", systemImage: "line.3.horizontal.decrease") { filtering = true }
                if let current, current.id != 0 {
                    Button("重命名卡组", systemImage: "pencil") { name = current.name; rename = true }
                    Button("删除卡组", systemImage: "trash", role: .destructive) { deleting = true }
                }
                if let undo = store.library.undo {
                    Button("撤销 · " + undo, systemImage: "arrow.uturn.backward") {
                        Task { _ = await store.save(Command(op: "restore")) }
                    }
                }
            }.accessibilityIdentifier("cardActions")
            Button("添加卡片", systemImage: "plus") {
                selected = Card.blank(in: store.library, deck: current)
            }.accessibilityIdentifier("addCard")
        }
        .alert("重命名卡组", isPresented: $rename) {
            TextField("卡组名称", text: $name)
            Button("保存") { Task { _ = await store.save(Command(op: "rename", deckId: current?.id, name: name)) } }
            Button("取消", role: .cancel) {}
        }
        .confirmationDialog("删除此卡组和子卡组中的卡片？", isPresented: $deleting, titleVisibility: .visible) {
            Button("删除", role: .destructive) { Task { _ = await store.save(Command(op: "deleteDeck", deckId: current?.id)) } }
        }
        .sheet(item: $planning) { group in
            if let plan = group.plan { StudyPlanView(deck: group, plan: plan) }
        }
        .sheet(isPresented: $filtering) { FilterView(value: filter, scoped: deck != nil) { filter = $0 } }
        .sheet(item: $selected) { CardEditor(card: $0) }
        .fullScreenCover(isPresented: $reviewing, onDismiss: store.studyEnded) { StudyView(deck: current) }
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

    @State private var deleting = false
    @State private var picking = false
    @State private var preview: Item?
    @State private var draft: Draft?
    private var types: [Template] {
        store.library.types.sorted { store.pinned($0.id) && !store.pinned($1.id) }
    }
    private var draftKey: [String] {
        [String(card.typeId), card.question, card.answer, card.note] + card.extra
    }
    private func updateItem(_ item: Item, _ action: String, deckID: Int? = nil) {
        let cmd = Command(op: action == "unbury" ? "unbury" : "item", deckId: deckID, id: item.id, action: action)
        Task { if await store.save(cmd) { dismiss() } }
    }
    private var type: Template? { store.library.types.first { $0.id == card.typeId } }
    private var fields: [String] { type?.fields ?? ["正面", "背面", "补充说明"] }
    private var isNew: Bool { card.id == 0 }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("卡组", selection: $card.deckId) {
                        ForEach(store.library.decks) { deck in Text(deck.name).tag(deck.id) }
                    }
                    if isNew {
                        Picker("笔记类型", selection: $card.typeId) {
                            ForEach(types) { type in Text(type.name).tag(type.id) }
                        }.accessibilityIdentifier("type").onChange(of: card.typeId) {
                            card.extra = Array(repeating: "", count: max(0, fields.count - 3))
                        }
                    } else { Text(type?.name ?? "").foregroundStyle(Color.muted) }
                }.listRowBackground(Color.sheet)
                Section(fields.first ?? "正面") {
                    if type?.cloze == true { Text("用 {{c1::内容}} 标记填空，用 c2 添加另一张卡。").font(.caption) }
                    TextField("问题", text: $card.question, axis: .vertical)
                        .lineLimit(3...).accessibilityIdentifier("front")
                }.listRowBackground(Color.sheet)
                if fields.count > 1 {
                    Section(fields[1]) {
                        TextField("答案", text: $card.answer, axis: .vertical)
                            .lineLimit(3...).accessibilityIdentifier("back")
                        if fields.count > 2 {
                            TextField(fields[2] + "（可选）", text: $card.note, axis: .vertical).lineLimit(2...)
                        }
                        ForEach(card.extra.indices, id: \.self) { index in
                            if fields.indices.contains(index + 3) {
                                TextField(fields[index + 3], text: $card.extra[index], axis: .vertical)
                            }
                        }
                    }.listRowBackground(Color.sheet)
                }
                Section {
                    if isNew, !card.question.isEmpty, let draft { Text(draft.message).font(.footnote).foregroundStyle(Color.muted) }
                    TextField("标签 · 用空格分隔", text: $card.tags)
                    Toggle("编辑 HTML 源码", isOn: $card.rich)
                    Button("正面插入图片或音频") { picking = true }
                }.listRowBackground(Color.sheet)
                if !isNew {
                    Section {
                        Toggle("暂停复习", isOn: $card.suspended)
                        ForEach(card.items ?? []) { item in
                            Menu(item.label) {
                                Button("预览") { preview = item }
                                if item.id != card.id {
                                    Menu("移动至") {
                                        ForEach(store.library.decks) { deck in
                                            Button(deck.name) { updateItem(item, "move", deckID: deck.id) }
                                        }
                                    }
                                    Button(item.suspended ? "恢复此卡片" : "暂停此卡片") {
                                        updateItem(item, item.suspended ? "resume" : "suspend")
                                    }
                                }
                                if item.buried { Button("取消搁置") { updateItem(item, "unbury") } }
                            }
                        }
                        Button("删除笔记", role: .destructive) { deleting = true }
                    }.listRowBackground(Color.sheet)
                }
            }
            .task(id: draftKey) {
                guard isNew else { return }
                do {
                    try await Task.sleep(for: .milliseconds(150))
                    let result: Draft = try await store.engine.call(Command(op: "draft", card: card))
                    if !Task.isCancelled { draft = result }
                } catch is CancellationError { return }
                catch { store.error = error.localizedDescription }
            }
            .confirmationDialog("删除笔记及全部关联卡片？", isPresented: $deleting, titleVisibility: .visible) {
                Button("删除", role: .destructive) {
                    Task { if await store.save(Command(op: "delete", id: card.id)) { dismiss() } }
                }
            }
            .fileImporter(isPresented: $picking, allowedContentTypes: [.image, .audio]) { result in
                Task {
                    do {
                        let url = try result.get()
                        guard let type = UTType(filenameExtension: url.pathExtension), let ext = type.preferredFilenameExtension,
                              type.conforms(to: .image) || type.conforms(to: .audio) else { throw CocoaError(.fileReadCorruptFile) }
                        let bytes = try await readPickedFile(url)
                        let reply: ArchiveReply = try await store.engine.call(Command(op: "media",
                            name: UUID().uuidString + "." + ext, body: bytes.base64EncodedString()))
                        guard let name = reply.name else { throw CocoaError(.fileWriteUnknown) }
                        card.rich = true
                        card.question += type.conforms(to: .audio) ? "[sound:\(name)]" : "<img src=\"\(name)\">"
                    } catch { store.error = error.localizedDescription }
                }
            }
            .sheet(item: $preview) { item in
                RichCard(id: item.id, type: card.typeId, revealed: true, reveal: {}).presentationDragIndicator(.visible)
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
                    .disabled(store.saving || card.question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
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

struct FilterView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State var value: SearchFilter
    let scoped: Bool
    let apply: (SearchFilter) -> Void

    var body: some View {
        NavigationStack {
            Form {
                if !scoped {
                    Picker("卡组", selection: $value.deckId) {
                        Text("全部").tag(Int?.none)
                        ForEach(store.library.decks) { deck in Text(deck.name).tag(Optional(deck.id)) }
                    }
                }
                Picker("状态", selection: $value.state) {
                    Text("全部").tag(String?.none)
                    ForEach(Array(zip(["new","learning","review","due","flagged","suspended","buried"],
                                      ["新卡","学习中","复习","到期","已标记","已暂停","已搁置"])), id: \.0) { id, label in
                        Text(label).tag(Optional(id))
                    }
                }
                Picker("标签", selection: $value.tags) {
                    Text("全部").tag([String]?.none)
                    ForEach(store.library.tags, id: \.self) { tag in Text(tag).tag(Optional([tag])) }
                }
                Picker("类型", selection: $value.noteTypeId) {
                    Text("全部").tag(Int?.none)
                    ForEach(store.library.types.filter { $0.id > 0 }) { type in Text(type.name).tag(Optional(type.id)) }
                }
                Picker("排序", selection: $value.sort.by) {
                    Text("创建时间").tag("created")
                    Text("修改时间").tag("modified")
                    Text("排序字段").tag("sortField")
                }
                Picker("顺序", selection: $value.sort.direction) {
                    Text("升序").tag("asc")
                    Text("降序").tag("desc")
                }.pickerStyle(.segmented)
                Button("清除筛选") { value = SearchFilter() }
            }.navigationTitle("筛选与排序").navigationBarTitleDisplayMode(.inline)
                .toolbar { Button("应用") { apply(value); dismiss() } }
        }
    }
}
