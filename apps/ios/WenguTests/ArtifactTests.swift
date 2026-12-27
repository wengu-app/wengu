import CryptoKit
import SQLite3
import WebKit
import XCTest
@testable import Wengu

@MainActor
final class ArtifactTests: XCTestCase {
    func testLegacyDatabaseMigration() async throws {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let file = root.appending(path: "test.sqlite")
        var db: OpaquePointer?
        XCTAssertEqual(sqlite3_open(file.path, &db), SQLITE_OK)
        defer { sqlite3_close(db) }
        let bytes = Data(repeating: 5, count: 96000)
        let hash = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
        let sql = "CREATE TABLE device_blobs(hash TEXT PRIMARY KEY,content TEXT); INSERT INTO device_blobs VALUES('\(hash)','\(bytes.base64EncodedString())')"
        XCTAssertEqual(sqlite3_exec(db, sql, nil, nil, nil), SQLITE_OK)
        let engine = MobileEngine(file: file)
        let _: Library = try await engine.call(Command(op: "open"))
        XCTAssertEqual(try Data(contentsOf: engine.files.file(hash)), bytes)
        XCTAssertEqual(sqlite3_exec(db, "SELECT * FROM device_blobs", nil, nil, nil), SQLITE_ERROR)
    }

    func testArtifactDocumentUsesLocalFilesAndRevealsInPlace() async throws {
        let engine = MobileEngine(file: nil)
        let card = Card(id: 0, deckId: 0, question: "A", answer: "B")
        let _: Library = try await engine.call(Command(op: "save", card: card))
        let session: Session = try await engine.call(Command(op: "start"))
        let rendered: Rendered = try await engine.call(Command(op: "render", id: try XCTUnwrap(session.card).id))
        var payload = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(rendered.payload.utf8)) as? [String: Any])
        let html = Data("""
        <button>Answer</button><script>
        wengu.onPhaseChange(p=>document.querySelector("button").textContent=p);
        setTimeout(()=>wengu.reportInteraction({outcome:"correct",autoRate:true}),600);
        </script>
        """.utf8)
        let hash = SHA256.hash(data: html).map { String(format: "%02x", $0) }.joined()
        _ = try await engine.load(html, command: Command(op: "media", name: "sample.html"))
        payload["visual"] = ["workId":"example", "bundleId":"test", "entryHash":hash, "props":[:],
                             "libraries":[], "assets":[:], "capabilities":["autoRate":true]] as [String: Any]
        let json = try JSONSerialization.data(withJSONObject: payload)
        let document = try await RichCard.html(String(decoding: json, as: UTF8.self), autoplay: false, mode: "auto")
        let reader = CardDocument.Reader(files: engine.files, allowed: [hash])
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(reader, forURLScheme: "wengu-blob")
        config.userContentController.add(reader, name: "artifact")
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 360, height: 620), configuration: config)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIViewController()
        window.rootViewController?.view.addSubview(web)
        window.isHidden = false
        defer { web.removeFromSuperview(); window.isHidden = true }
        web.navigationDelegate = reader
        var result: ArtifactResult?
        reader.result = { result = $0 }
        web.loadHTMLString(document, baseURL: nil)
        for _ in 0..<100 where result == nil { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertEqual(result?.outcome, "correct")
        XCTAssertEqual(result?.autoRate, false)
        let mounted = try await web.evaluateJavaScript("window.frameBefore=document.querySelector('iframe');document.querySelector('button').textContent")
        XCTAssertEqual(mounted as? String, "切换到文字")
        _ = try await web.evaluateJavaScript("window.setNight(true);window.reveal()")
        for _ in 0..<30 where web.title != "wengu-answer" { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertEqual(web.title, "wengu-answer")
        let same = try await web.evaluateJavaScript("window.frameBefore === document.querySelector('iframe')")
        XCTAssertEqual(same as? Bool, true)
    }
}
