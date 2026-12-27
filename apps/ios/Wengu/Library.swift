import Foundation
import Observation

enum Rating: Int, Codable, CaseIterable {
    case again = 1, hard, good, easy
}

struct Command: Encodable {
    let op: String
    var testing: Bool?
    var deckId: Int?
    var query: String?
    var offset: Int?
    var name: String?
    var card: Card?
    var token: Int?
    var rating: Rating?
    var takenMs: Int?
    var body: String?
    var previous: SyncHead?
    var id: Int?
    var flag: Int?
    var action: String?
    var space: String?
    var response: HTTPReply?
    var media: Bool?
    var scheduling: Bool?
    var filter: SearchFilter?
    var plan: DeckPlan?
    var format: String?
    var staged: Bool?
    var batch: Bool?
    var interaction: ArtifactResult?
}

struct SearchFilter: Encodable, Hashable {
    struct Sort: Encodable, Hashable { var by = "created"; var direction = "asc" }
    var state: String?
    var tags: [String]?
    var noteTypeId: Int?
    var deckId: Int?
    var sort = Sort()
}

struct HTTPReply: Codable { let status: Int; let body: String }
struct ArchiveReply: Decodable { var body: String?; var message: String?; var warnings: [String]?; var name: String? }
struct Item: Codable, Identifiable {
    let id: Int
    let label: String
    let deckId: Int
    let suspended: Bool
    let buried: Bool
}
struct Draft: Decodable { let count: Int; let message: String }
struct Template: Decodable, Identifiable {
    let id: Int
    let name: String
    let fields: [String]
    let cloze: Bool
}

struct DeckPlan: Codable, Hashable {
    let day: Int
    var newPerDay: Int
    var reviewsPerDay: Int
    var retentionPercent: Int
    var newToday: Int
    var reviewsToday: Int
    let newStudied: Int
    let reviewStudied: Int
}

struct Deck: Identifiable, Decodable, Hashable {
    let id: Int
    let name: String
    let symbol: String
    let cover: Int
    let plan: DeckPlan?
    let limitedReviews: Int
    let hasChildren: Bool
    let counts: QueueCounts
    let total: Int
}

struct Card: Identifiable, Codable {
    let id: Int
    var deckId: Int
    var question: String
    var answer: String
    var note = ""
    var suspended = false
    var due = false
    var typeId = -1
    var rich = false
    var extra: [String] = []
    var tags = ""
    var summary: String?
    var subtitle: String?
    var buried: Bool?
    var flag: Int?
    var items: [Item]?
}

struct QueueCounts: Decodable, Hashable {
    var new = 0
    var learning = 0
    var review = 0
    var total = 0
    var minutes = 0
}

struct Library: Decodable {
    var limitedReviews = 0
    var decks: [Deck] = []
    var counts = QueueCounts()
    var total = 0
    var question: String?
    var nextDue: Int?
    var createdId: Int?
    var types: [Template] = []
    var tags: [String] = []
    var undo: String?
}

struct Page: Decodable {
    var cards: [Card] = []
    var total = 0
    var nextDue: Int?
}

struct Session: Decodable {
    let limitedReviews: Int
    let why: [String]
    let rich: Bool
    let typeId: Int
    let flag: Int
    let token: Int
    let remaining: Int
    let done: Int
    let canUndo: Bool
    let labels: [String]
    let card: Card?
    let nextDue: Int?
}

struct Report: Decodable {
    struct Day: Decodable {
        let dayStartMs: Int
        let reviews: Int
        var date: Date { Date(milliseconds: dayStartMs) }
    }
    let rolloverHour: Int
    let history: [Day]
    let today: Int
    let month: Int
    let ratings: [Int]
    let retention: String
    let lines: [String]
    let upcoming: [Int]
}

extension Date {
    init(milliseconds: Int) { self.init(timeIntervalSince1970: Double(milliseconds) / 1000) }
}

@MainActor @Observable
final class LibraryStore {
    private(set) var library = Library()
    private(set) var revision = 0
    private(set) var saving = false
    var error: String?
    private(set) var engine: MobileEngine
    private let localFile: URL?
    private(set) var connection: Connection?
    private(set) var syncStatus = ""
    var studying = false
    private var hydration: Task<Void, Never>?
    private let testing: Bool
    private(set) var firstRun = true
    private(set) var restoring = false
    private(set) var localCount = UserDefaults.standard.integer(forKey: "localCardCount")
    var showStart: Bool { firstRun || restoring || (library.total == 0 && library.decks.allSatisfy { $0.id == 0 }) }
    var canCopy: Bool { localCount > 0 && connection?.email != nil && connection?.head.rev == 0 && !restoring && library.total == 0 }

    func useLocal() {
        firstRun = false
        if localFile != nil { UserDefaults.standard.set(true, forKey: "started") }
    }

    func copyLocal() async {
        guard !saving, canCopy, let localFile, let current = connection else { return }
        saving = true
        defer { saving = false }
        do {
            let source = MobileEngine(file: localFile)
            let _: Library = try await source.call(Command(op: "open"))
            let (data, warnings) = try await source.export(Command(op: "export", media: true, scheduling: true, format: "wgpkg", staged: true))
            guard warnings.isEmpty else {
                error = "部分内容无法复制，请从设置中导出并检查。"
                return
            }
            // Another device may have added cards while the confirmation was open.
            guard await transfer(current), canCopy else { return }
            let report: ArchiveReply = try await engine.load(data, command: Command(op: "import", format: "wgpkg"))
            await transfer(current)
            if let issues = report.warnings, !issues.isEmpty { error = issues.joined(separator: "\n") }
        } catch { self.error = error.localizedDescription }
    }

    func settingKey(_ type: Int) -> String {
        (connection?.email == nil ? "device" : connection?.head.space ?? "device") + ".type.\(type)"
    }

    func pinned(_ type: Int) -> Bool {
        UserDefaults.standard.bool(forKey: settingKey(type) + ".pin")
    }

    init(file: URL?, testing: Bool = false) {
        localFile = file
        firstRun = file == nil ? !testing : !UserDefaults.standard.bool(forKey: "started")
        engine = MobileEngine(file: file)
        self.testing = testing && file == nil
    }

    private func activate(_ next: Connection?, persist: Bool) async throws {
        var file = localFile
        if let next, next.email != nil {
            guard next.head.space.wholeMatch(of: /[a-f0-9]{32}/) != nil else { throw ServerError.incompatible }
            file = file?.deletingLastPathComponent().appending(path: "account-\(next.head.space).sqlite")
        }
        let candidate = MobileEngine(file: file)
        let result: Library = try await candidate.call(Command(op: "open", testing: testing))
        if persist {
            if let next { try next.save() }
            else { try Connection.forget() }
        }
        if persist, next?.email != nil, connection == nil {
            localCount = library.total
            if localFile != nil { UserDefaults.standard.set(localCount, forKey: "localCardCount") }
        }
        if next != nil || result.total > 0 || result.decks.contains(where: { $0.id != 0 }) { useLocal() }
        if let next, next.enabled {
            let key = "restored." + next.head.space
            let saved = UserDefaults.standard.object(forKey: key) as? Bool
            restoring = saved == false || ((persist || saved == nil) && result.total == 0)
            if restoring { UserDefaults.standard.set(false, forKey: key) }
        } else { restoring = false }
        hydration?.cancel()
        hydration = nil
        engine = candidate
        library = result
        connection = next
        syncStatus = ""
        revision += 1
    }

    func connect(_ next: Connection?) async throws {
        guard !saving else { throw ServerError.keychain }
        saving = true
        defer { saving = false }
        if next == nil { try await connection?.logout() }
        try await activate(next, persist: true)
        if let next, next.enabled { await transfer(next) }
    }

    @discardableResult
    private func transfer(_ current: Connection) async -> Bool {
        syncStatus = "正在同步…"
        var completed = false
        do {
            let next = try await current.synchronize(engine: engine)
            try next.save()
            connection = next
            completed = true
            syncStatus = "已同步"
            if hydration == nil {
                hydration = Task { [weak self, engine] in
                    defer { if self?.engine === engine { self?.hydration = nil } }
                    do { try await next.hydrate(engine: engine) }
                    catch { if !Task.isCancelled { self?.syncStatus = "已同步，部分素材待下载" } }
                }
            }
        } catch { syncStatus = error.localizedDescription }
        do {
            library = try await engine.call(Command(op: "home"))
            if completed {
                restoring = false
                UserDefaults.standard.set(true, forKey: "restored." + current.head.space)
            }
            revision += 1
            return completed
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    func sync() async {
        guard !saving, !studying, let connection else { return }
        saving = true
        defer { saving = false }
        await transfer(connection)
    }

    func importPackage(_ data: Data, format: String) async throws -> ArchiveReply {
        saving = true
        defer { saving = false }
        let result: ArchiveReply = try await engine.load(data, command: Command(op: "import", format: format))
        library = try await engine.call(Command(op: "home"))
        revision += 1
        return result
    }

    func refresh() async {
        guard !saving else { return }
        do {
            if revision == 0 {
                try await activate(localFile == nil ? nil : Connection.load(), persist: false)
                if connection?.enabled == true { await sync() }
            } else {
                let version = revision
                let result: Library = try await engine.call(Command(op: "home"))
                if revision == version && !saving { library = result }
            }
        } catch { self.error = error.localizedDescription }
    }

    func save(_ command: Command) async -> Bool {
        guard !saving else { return false }
        saving = true
        defer { saving = false }
        do {
            library = try await engine.call(command)
            revision += 1
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    func studyChanged() { revision += 1 }

    func studyEnded() {
        revision += 1
        Task { await refresh() }
    }
}
