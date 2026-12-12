import XCTest
@testable import Wengu

final class ReviewFanTests: XCTestCase {
    private func fan(_ new: Int, _ learning: Int, _ review: Int) -> ReviewFanLayout {
        var counts = QueueCounts([])
        counts.new = new
        counts.learning = learning
        counts.review = review
        return ReviewFanLayout(counts)
    }

    func testSampleAndEmptyQueues() {
        XCTAssertTrue(fan(0, 0, 0).sheets.isEmpty)
        XCTAssertEqual(fan(0, 1, 0).sheets, [.learning])
        let sample = fan(13, 2, 6).sheets
        XCTAssertEqual(sample.count, 21)
        XCTAssertEqual(sample.filter { $0 == .new }.count, 13)
        XCTAssertEqual(sample.filter { $0 == .learning }.count, 2)
        XCTAssertEqual(sample.filter { $0 == .review }.count, 6)
    }

    func testDailySessionPrefersNewCardsWithoutReorderingDecks() {
        let cards = [Card.State.review, .relearning, .new, .learning].enumerated().map {
            Card(id: $0.offset, deckId: 1, question: "Q", answer: "A", state: $0.element)
        }
        var library = Library(decks: [], cards: cards, history: [])
        XCTAssertEqual(library.studyQueue(nil).map(\.id), [2, 0, 1, 3])
        XCTAssertEqual(library.studyQueue(1).map(\.id), [0, 1, 2, 3])
        library.cards[2].suspended = true
        XCTAssertEqual(library.studyQueue(nil).map(\.id), [1, 0, 3])
        library.cards[1].due = .distantFuture
        library.cards[3].due = .distantFuture
        XCTAssertEqual(library.studyQueue(nil).map(\.id), [0])
    }

    func testLargeQueuesKeepSmallCategoriesAndGrowWithCount() {
        let large = fan(9_999, 1, 2)
        XCTAssertEqual(large.sheets.count, 40)
        XCTAssertTrue(large.sheets.contains(.learning))
        XCTAssertTrue(large.sheets.contains(.review))
        XCTAssertFalse(fan(0, 0, 80).sheets.contains(.new))
        let angles = [1, 3, 21, 40, 41, 80, 500, 10_000].map { fan($0, 0, 0).halfAngle }
        for (a, b) in zip(angles, angles.dropFirst()) { XCTAssertLessThan(a, b) }
        XCTAssertLessThan(large.halfAngle, 70)
    }
}
