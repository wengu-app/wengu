import XCTest
@testable import Wengu

final class LibraryTests: XCTestCase {
    @MainActor
    func testPersistAndUndo() throws {
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let now = Date.now
        let store = LibraryStore(file: file, now: now)
        let queue = store.library.queue(now: now)
        XCTAssertEqual(queue.count, 21)
        let card = try XCTUnwrap(queue.first)
        let input = AnswerInput(itemId: card.id, rating: .again, takenMs: 2000, deckId: nil)
        XCTAssertTrue(store.answer(input, now: now))
        XCTAssertFalse(store.answer(input, now: now))
        let restored = LibraryStore(file: file)
        XCTAssertEqual(restored.library.queue(now: now).count, 20)
        XCTAssertEqual(restored.library.queue(now: now.addingTimeInterval(60)).count, 21)
        XCTAssertEqual(restored.library.history.last?.input.rating, .again)
        XCTAssertTrue(restored.undoAnswer(previous: card))
        XCTAssertEqual(LibraryStore(file: file).library.queue(now: now).count, 21)
    }

    @MainActor
    func testSuspendAndEdit() throws {
        let store = LibraryStore(file: nil)
        XCTAssertTrue(store.createDeck("新卡组"))
        let deck = try XCTUnwrap(store.library.decks.last)
        var card = Card.blank(in: store.library, deck: deck)
        card.question = "问"
        card.answer = "答"
        XCTAssertTrue(store.upsert(card))
        XCTAssertEqual(store.library.queue(deck.id).count, 1)
        card.suspended = true
        card.answer = "新答案"
        XCTAssertTrue(store.upsert(card))
        XCTAssertTrue(store.library.queue(deck.id).isEmpty)
        XCTAssertEqual(store.library.cards(in: deck.id).first?.answer, "新答案")
    }

    @MainActor
    func testProtectUnreadableFile() throws {
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let bytes = Data([0x30, 0x31])
        try bytes.write(to: file)
        let store = LibraryStore(file: file)
        XCTAssertNotNil(store.error)
        XCTAssertFalse(store.createDeck("新卡组"))
        XCTAssertEqual(try Data(contentsOf: file), bytes)
    }

    func testStudyDay() throws {
        let calendar = Calendar.current
        let early = try XCTUnwrap(calendar.date(bySettingHour: 3, minute: 59, second: 59, of: .now))
        XCTAssertEqual(StudyDay.start(early, offset: 1), early.addingTimeInterval(1))
        XCTAssertEqual(StudyDay.start(early.addingTimeInterval(1)), early.addingTimeInterval(1))
    }

    func testServerOrigin() throws {
        for address in ["http://example.org", "https://example.org/other", "https://example.org?x",
                        "https://user@example.org", "https://example.org/#x", "http://127.0.0.1.example.org"] {
            XCTAssertThrowsError(try Server(address: address, token: "test"))
        }
        XCTAssertThrowsError(try Server(address: "https://example.org", token: "x\ny"))
        let example = try Server(address: "https://example.org/", token: "test")
        XCTAssertEqual(example.origin.absoluteString, "https://example.org")
        _ = try Server(address: "http://127.0.0.1:8080", token: "test")
    }

    func testServerHead() throws {
        let head = SyncHead(space: "demo", rev: 2, tip: UUID().uuidString)
        let bytes = try JSONEncoder().encode(head)
        XCTAssertEqual(try Server.decode(bytes, previous: head), head)
        for prior in [SyncHead(space: "other", rev: 0, tip: ""), SyncHead(space: "demo", rev: 3, tip: head.tip),
                      SyncHead(space: "demo", rev: 2, tip: UUID().uuidString)] {
            XCTAssertThrowsError(try Server.decode(bytes, previous: prior))
        }
        XCTAssertThrowsError(try Server.decode(Data("{}".utf8), previous: nil))
    }
}
