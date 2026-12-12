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
}

struct Page: Decodable {
    var cards: [Card] = []
    var total = 0
    var nextDue: Int?
}

struct Session: Decodable {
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
    let engine: MobileEngine
    private let testing: Bool

    init(file: URL?, testing: Bool = false) {
        engine = MobileEngine(file: file)
        self.testing = testing && file == nil
    }

    func refresh() async {
        do {
            let opening = revision == 0
            let command = opening ? Command(op: "open", testing: testing) : Command(op: "home")
            library = try await engine.call(command)
            if opening { revision += 1 }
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
