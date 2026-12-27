import XCTest
@testable import Wengu

final class LibraryTests: XCTestCase {
    @MainActor
    func testPersistAndUndo() async throws {
        let file = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let host = MobileEngine(file: file)
        let initial: Library = try await host.call(Command(op: "open"))
        XCTAssertEqual(initial.total, 0)
        let deck = try XCTUnwrap(initial.decks.first)
        let card = Card(id: 0, deckId: deck.id, question: "🌱 ' <b>\n水", answer: "H₂O")
        let saved: Library = try await host.call(Command(op: "save", card: card))
        XCTAssertEqual(saved.counts.new, 1)
        let first: Session = try await host.call(Command(op: "start"))
        XCTAssertEqual(first.card?.question, card.question)
        XCTAssertEqual(first.labels.prefix(3), ["1 分钟", "5.5 分钟", "10 分钟"])
        let answer = Command(op: "answer", token: first.token, rating: .good, takenMs: 2400)
        let next: Session = try await host.call(answer)
        XCTAssertEqual(next.remaining, 1)
        XCTAssertTrue(next.canUndo)
        do {
            _ = try await host.call(answer, as: Session.self)
            XCTFail("Duplicate rating accepted")
        } catch is EngineFailure {}
        let restored: Session = try await host.call(Command(op: "undo"))
        XCTAssertEqual(restored.card?.id, first.card?.id)
        let report: Report = try await host.call(Command(op: "stats"))
        XCTAssertEqual(report.today, 0)
        let end: Session = try await host.call(Command(op: "answer", token: restored.token, rating: .easy, takenMs: 50))
        XCTAssertNil(end.card)
        let reopened = MobileEngine(file: file)
        let home: Library = try await reopened.call(Command(op: "open"))
        XCTAssertEqual(home.counts.total, 0)
        XCTAssertEqual(home.total, 1)
        let stats: Report = try await reopened.call(Command(op: "stats"))
        XCTAssertEqual(stats.today, 1)
        XCTAssertEqual(stats.ratings, [0, 0, 0, 1])
        XCTAssertEqual(stats.history.count, 112)
    }

    @MainActor
    func testSuspendAndEdit() async throws {
        let host = MobileEngine(file: nil)
        let original: Library = try await host.call(Command(op: "open", testing: true))
        XCTAssertEqual(original.counts.new, 24)
        let target: Library = try await host.call(Command(op: "create", name: "收藏"))
        let page: Page = try await host.call(Command(op: "browse", query: "serendipity"))
        var card = try XCTUnwrap(page.cards.first)
        card.deckId = try XCTUnwrap(target.createdId)
        card.note = "新的备注"
        card.suspended = true
        let home: Library = try await host.call(Command(op: "save", card: card))
        XCTAssertEqual(home.counts.total, 23)
        let moved: Page = try await host.call(Command(op: "browse", deckId: card.deckId, query: card.note))
        XCTAssertEqual(moved.cards.first?.suspended, true)
        card.suspended = false
        let resumed: Library = try await host.call(Command(op: "save", card: card))
        XCTAssertEqual(resumed.counts.new, 24)
        let session: Session = try await host.call(Command(op: "start", deckId: card.deckId))
        XCTAssertEqual(session.card?.id, card.id)
    }

    @MainActor
    func testProtectUnreadableFile() async throws {
        let file = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let bytes = Data("invalid database".utf8)
        try bytes.write(to: file)
        let store = LibraryStore(file: file)
        await store.refresh()
        XCTAssertNotNil(store.error)
        XCTAssertEqual(store.revision, 0)
        XCTAssertEqual(try Data(contentsOf: file), bytes)
    }

    @MainActor
    func testAnkiRoundTripWithMedia() async throws {
        let host = MobileEngine(file: nil)
        let data = Data([0, 255, 4, 130, 7]).base64EncodedString()
        let media: ArchiveReply = try await host.call(Command(op: "media", name: "图.png", body: data))
        XCTAssertEqual(media.name, "图.png")
        var card = Card(id: 0, deckId: 0, question: "水<img src=\"图.png\">", answer: "Water")
        card.rich = true
        card.typeId = -2
        card.tags = "双语"
        let home: Library = try await host.call(Command(op: "save", card: card))
        XCTAssertEqual(home.total, 2)
        let package: ArchiveReply = try await host.call(Command(op: "export"))
        let target = MobileEngine(file: nil)
        let report: ArchiveReply = try await target.call(Command(op: "import", body: package.body))
        XCTAssertNotNil(report.message)
        let page: Page = try await target.call(Command(op: "browse", query: "Water"))
        let entry = try XCTUnwrap(page.cards.first)
        XCTAssertEqual(entry.tags, "双语")
        XCTAssertEqual(entry.items?.count, 2)
        struct Rendered: Decodable { let payload: String }
        let rendered: Rendered = try await target.call(Command(op: "render", id: entry.id))
        XCTAssertTrue(rendered.payload.contains(data))
    }

    func testNativePackageAndShardedFiles() async throws {
        let host = MobileEngine(file: nil)
        let data = Data(repeating: 17, count: 600_000)
        let _ = try await host.load(data, command: Command(op: "media", name: "large.png"))
        var card = Card(id: 0, deckId: 0, question: "A<img src='large.png'>", answer: "B")
        card.rich = true
        let _: Library = try await host.call(Command(op: "save", card: card))
        let (file, _) = try await host.export(Command(op: "export", format: "wgpkg", staged: true))
        let target = MobileEngine(file: nil)
        _ = try await target.load(file, command: Command(op: "import", format: "wgpkg"))
        let session: Session = try await target.call(Command(op: "start"))
        let rendered: Rendered = try await target.call(Command(op: "render", id: try XCTUnwrap(session.card).id))
        let hash = try XCTUnwrap(rendered.allowed.first)
        XCTAssertLessThan(rendered.payload.count, 32000)
        XCTAssertEqual(try Data(contentsOf: target.files.file(hash)), data)
        XCTAssertThrowsError(try target.files.file("../invalid"))
        XCTAssertThrowsError(try target.files.verify(target.files.file(hash), String(repeating: "0", count: 64)))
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

    @MainActor
    func testServerHead() async throws {
        let engine = MobileEngine(file: nil)
        let head = SyncHead(space: "demo", rev: 2, tip: UUID().uuidString)
        let body = String(decoding: try JSONEncoder().encode(head), as: UTF8.self)
        let checked: SyncHead = try await engine.call(Command(op: "head", body: body, previous: head))
        XCTAssertEqual(checked, head)
        for prior in [SyncHead(space: "other", rev: 0, tip: ""), SyncHead(space: "demo", rev: 3, tip: head.tip),
                      SyncHead(space: "demo", rev: 2, tip: UUID().uuidString)] {
            do {
                _ = try await engine.call(Command(op: "head", body: body, previous: prior), as: SyncHead.self)
                XCTFail("Unexpected change of remote library")
            } catch is EngineFailure {}
        }
        do {
            _ = try await engine.call(Command(op: "head", body: "{}"), as: SyncHead.self)
            XCTFail("Malformed response")
        } catch is EngineFailure {}
    }

    @MainActor
    func testDraftAndSiblingActions() async throws {
        let engine = MobileEngine(file: nil)
        var card = Card(id: 0, deckId: 0, question: "甲", answer: "A")
        card.typeId = -2
        let draft: Draft = try await engine.call(Command(op: "draft", card: card))
        XCTAssertEqual(draft.count, 2)
        let home: Library = try await engine.call(Command(op: "save", card: card))
        XCTAssertEqual(home.total, 2)
        let page: Page = try await engine.call(Command(op: "browse"))
        let reverse = try XCTUnwrap(page.cards.first?.items?.last)
        let _: Library = try await engine.call(Command(op: "item", id: reverse.id, action: "suspend"))
        let filtered: Page = try await engine.call(Command(op: "browse", filter: SearchFilter(state: "suspended")))
        XCTAssertEqual(filtered.cards.first?.id, reverse.id)
        let restored: Library = try await engine.call(Command(op: "restore"))
        XCTAssertEqual(restored.counts.new, 2)
    }

    @MainActor
    func testMobileSyncRejectsUntrustedHistoryAndKeepsPendingChanges() async throws {
        let host = MobileEngine(file: nil)
        let card = Card(id: 0, deckId: 0, question: "Hello", answer: "你好")
        let _: Library = try await host.call(Command(op: "save", card: card))
        let head = SyncHead(space: UUID().uuidString.lowercased(), rev: 0, tip: "")
        let response = HTTPReply(status: 200, body: String(decoding: try JSONEncoder().encode(head), as: UTF8.self))
        let start = Command(op: "sync", space: head.space)
        let request: SyncStep = try await host.call(start)
        XCTAssertEqual(request.request?.path, "head")
        let first: SyncStep = try await host.call(Command(op: "resume", response: response))
        XCTAssertEqual(first.request?.path, "commits")
        XCTAssertEqual(first.request?.method, "POST")
        do {
            let _: SyncStep = try await host.call(Command(op: "resume", response: HTTPReply(status: 401, body: "")))
            XCTFail("A rejected commit cannot advance the local cursor")
        } catch is EngineFailure {}
        let _: SyncStep = try await host.call(Command(op: "sync", space: UUID().uuidString.lowercased()))
        do {
            let _: SyncStep = try await host.call(Command(op: "resume", response: response))
            XCTFail("A different space must be refused")
        } catch is EngineFailure {}
        let _: SyncStep = try await host.call(start)
        let retry: SyncStep = try await host.call(Command(op: "resume", response: response))
        XCTAssertEqual(first.request?.body, retry.request?.body)
        let sent: SyncStep = try await host.call(Command(op: "resume", response: HTTPReply(status: 201, body: "")))
        XCTAssertEqual(sent.head?.rev, 1)
    }
}
