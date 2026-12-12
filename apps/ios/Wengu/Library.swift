import Foundation
import Observation

// Values shared with packages/core/src/types.ts. Dates on disk in the demo use Codable's Date.
enum Rating: Int, Codable, CaseIterable {
    case again = 1, hard, good, easy
}

struct AnswerInput: Codable {
    let itemId: Int
    let rating: Rating
    let takenMs: Int
    let deckId: Int?
}

struct Deck: Identifiable, Codable, Hashable {
    let id: Int
    var name: String
    let symbol: String
}

struct Card: Identifiable, Codable {
    enum State: String, Codable { case new, learning, review, relearning }
    let id: Int
    var deckId: Int
    var question: String
    var answer: String
    var note = ""
    var state: State = .new
    var due = Date.distantPast
    var suspended = false
}

struct QueueCounts {
    var new = 0
    var learning = 0
    var review = 0
    var total: Int { new + learning + review }
    var minutes: Int { max(1, Int((Double(new * 25 + learning * 10 + review * 9) / 60).rounded())) }

    init(_ cards: [Card]) {
        for card in cards {
            switch card.state {
            case .new: new += 1
            case .learning, .relearning: learning += 1
            case .review: review += 1
            }
        }
    }
}

enum StudyDay {
    static func start(_ date: Date, offset: Int = 0) -> Date {
        let calendar = Calendar.current
        let today = calendar.date(bySettingHour: 4, minute: 0, second: 0, of: date)!
        return calendar.date(byAdding: .day, value: offset - (date < today ? 1 : 0), to: today)!
    }
}

// Only used for the local examples. Never send these intervals to a real collection.
enum DemoInterval {
    case minutes(Int), days(Int)

    init(_ state: Card.State, _ rating: Rating) {
        switch rating {
        case .again: self = .minutes(1)
        case .hard: self = state == .review ? .days(2) : .minutes(6)
        case .good: self = state == .new ? .minutes(10) : .days(state == .review ? 5 : 1)
        case .easy: self = .days(state == .review ? 9 : 4)
        }
    }

    var label: String {
        switch self {
        case .minutes(let n): "\(n) 分钟"
        case .days(let n): "\(n) 天"
        }
    }

    func apply(to card: inout Card, now: Date) {
        switch self {
        case .minutes(let n):
            card.state = [.review, .relearning].contains(card.state) ? .relearning : .learning
            card.due = now.addingTimeInterval(Double(n * 60))
        case .days(let n):
            card.state = .review
            card.due = StudyDay.start(now, offset: n)
        }
    }
}

struct Review: Codable {
    let date: Date
    let input: AnswerInput
    let wasReview: Bool
}

struct Library: Codable {
    var decks: [Deck]
    var cards: [Card]
    var history: [Review]

    func cards(in deck: Int?) -> [Card] {
        cards.filter { deck == nil || $0.deckId == deck }
    }

    func queue(_ deck: Int? = nil, now: Date = .now) -> [Card] {
        cards(in: deck).filter { !$0.suspended && $0.due <= now }
    }

    // Start today's session with a new card if available, then keep the
    // original order. Single-deck sessions use the deck's own order.
    func studyQueue(_ deck: Int?, now: Date = .now) -> [Card] {
        var due = queue(deck, now: now)
        if deck == nil, let first = due.firstIndex(where: { $0.state == .new })
            ?? due.firstIndex(where: { $0.state == .learning || $0.state == .relearning }) {
            let lead = due.remove(at: first)
            due.insert(lead, at: 0)
        }
        return due
    }

    func nextLearning(in deck: Int?, now: Date) -> Date? {
        cards(in: deck).filter {
            !$0.suspended && [.learning, .relearning].contains($0.state) && $0.due > now
        }.map(\.due).min()
    }
}

@MainActor @Observable
final class LibraryStore {
    private(set) var library: Library
    var error: String?
    private let file: URL?
    private var loadFailed = false

    init(file: URL?, now: Date = .now) {
        self.file = file
        if let file, FileManager.default.fileExists(atPath: file.path) {
            do {
                library = try JSONDecoder().decode(Library.self, from: Data(contentsOf: file))
                return
            } catch {
                loadFailed = true
                self.error = "本机资料读取失败。已保护原文件，暂时显示只读示例。"
            }
        }
        library = .sample(now: now)
        if !loadFailed { save(library) }
    }

    @discardableResult
    private func save(_ next: Library) -> Bool {
        guard !loadFailed else {
            error = "本机资料读取失败，暂时无法保存。"
            return false
        }
        do {
            if let file {
                try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
                try JSONEncoder().encode(next).write(to: file, options: .atomic)
            }
            library = next
            return true
        } catch {
            self.error = "未能保存更改。\(error.localizedDescription)"
            return false
        }
    }

    func createDeck(_ name: String) -> Bool {
        var next = library
        next.decks.append(Deck(id: (next.decks.map(\.id).max() ?? 0) + 1, name: name, symbol: "bookmark"))
        return save(next)
    }

    func upsert(_ card: Card) -> Bool {
        var next = library
        if let index = next.cards.firstIndex(where: { $0.id == card.id }) {
            next.cards[index] = card
        } else {
            next.cards.append(card)
        }
        return save(next)
    }

    func answer(_ input: AnswerInput, now: Date = .now) -> Bool {
        var next = library
        guard let index = next.cards.firstIndex(where: { $0.id == input.itemId }),
              !next.cards[index].suspended, next.cards[index].due <= now,
              input.deckId == nil || next.cards[index].deckId == input.deckId else { return false }
        let state = next.cards[index].state
        DemoInterval(state, input.rating).apply(to: &next.cards[index], now: now)
        next.history.append(Review(date: now, input: input, wasReview: state == .review))
        return save(next)
    }

    func undoAnswer(previous: Card) -> Bool {
        var next = library
        guard let index = next.cards.firstIndex(where: { $0.id == previous.id }),
              next.history.last?.input.itemId == previous.id else { return false }
        next.cards[index] = previous
        next.history.removeLast()
        return save(next)
    }
}
