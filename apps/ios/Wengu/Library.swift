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

struct Deck: Identifiable, Decodable, Hashable {
    let id: Int
    let name: String
    let symbol: String
    let cover: Int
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
    private let testing: Bool

    func settingKey(_ type: Int) -> String {
        (connection?.email == nil ? "device" : connection?.head.space ?? "device") + ".type.\(type)"
    }

    func pinned(_ type: Int) -> Bool {
        UserDefaults.standard.bool(forKey: settingKey(type) + ".pin")
    }

    init(file: URL?, testing: Bool = false) {
        localFile = file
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

    private func transfer(_ current: Connection) async {
        syncStatus = "正在同步…"
        do {
            let next = try await current.synchronize(engine: engine)
            try next.save()
            connection = next
            syncStatus = "已同步 · 版本 \(next.head.rev)"
        } catch { syncStatus = error.localizedDescription }
        do {
            library = try await engine.call(Command(op: "home"))
            revision += 1
        } catch { self.error = error.localizedDescription }
    }

    func sync() async {
        guard !saving, !studying, let connection else { return }
        saving = true
        defer { saving = false }
        await transfer(connection)
    }

    func importPackage(_ data: Data) async throws -> ArchiveReply {
        saving = true
        defer { saving = false }
        let result: ArchiveReply = try await engine.call(Command(op: "import", body: data.base64EncodedString()))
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

    func studyEnded() {
        revision += 1
        Task { await refresh() }
    }
}
