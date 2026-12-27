import SwiftUI
import WebKit

struct Rendered: Decodable { let payload: String; let allowed: [String] }

struct ArtifactResult: Codable {
    let workId: String
    let bundleId: String
    let seed: String
    let outcome: String
    var score: Double?
    var detail: String?
    var autoRate: Bool
}

struct RichCard: View {
    @Environment(LibraryStore.self) private var store
    @AppStorage("autoplay") private var autoplay = true
    @AppStorage("original") private var original = false
    let id: Int
    let type: Int
    let revealed: Bool
    let reveal: () -> Void
    let result: (ArtifactResult) -> Void
    @State private var allowed: Set<String> = []
    @State private var document: String?
    @State private var failure: String?

    static func html(_ data: String, autoplay: Bool, mode: String) async throws -> String {
        try await Task.detached(priority: .userInitiated) {
            guard let url = Bundle.main.url(forResource: "viewer", withExtension: "html") else {
                throw CocoaError(.fileNoSuchFile)
            }
            return try String(contentsOf: url, encoding: .utf8)
                .replacingOccurrences(of: "__MODE__", with: mode)
                .replacingOccurrences(of: "__AUDIO__", with: autoplay ? "yes" : "no")
                .replacingOccurrences(of: "__WENGU_DATA__", with: Data(data.utf8).base64EncodedString())
        }.value
    }

    var body: some View {
        Group {
            if let document { CardDocument(html: document, revealed: revealed, reveal: reveal, files: store.engine.files, allowed: allowed, result: result) }
            else if let failure { ContentUnavailableView(failure, systemImage: "exclamationmark.triangle") }
            else { ProgressView() }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task(id: id) {
            do {
                let data: Rendered = try await store.engine.call(Command(op: "render", id: id))
                let pref = UserDefaults.standard.string(forKey: store.settingKey(type))
                let mode = pref == "wengu" || pref == "original" ? pref! : (original ? "original" : "auto")
                allowed = Set(data.allowed)
                document = try await Self.html(data.payload, autoplay: autoplay, mode: mode)
            } catch { failure = error.localizedDescription }
        }
    }
}

// No account cookies, file access, or bridge into the privileged JS context.
struct CardDocument: UIViewRepresentable {
    let html: String
    let revealed: Bool
    let reveal: () -> Void

    let files: BlobFiles
    let allowed: Set<String>
    let result: (ArtifactResult) -> Void
    @Environment(\.colorScheme) private var scheme

    @MainActor final class Reader: NSObject, WKNavigationDelegate, WKURLSchemeHandler, WKScriptMessageHandler {
        var result: (ArtifactResult) -> Void = { _ in }
        var dark = false
        let files: BlobFiles
        let allowed: Set<String>
        init(files: BlobFiles, allowed: Set<String>) {
            self.files = files
            self.allowed = allowed
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, !answer, let text = message.body as? String, text.utf8.count < 100000,
                  let event = try? JSONDecoder().decode(ArtifactResult.self, from: Data(text.utf8)),
                  ["correct","incorrect","completed"].contains(event.outcome) else { return }
            result(event)
        }

        func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
            do {
                guard let url = task.request.url, url.host == "card", allowed.contains(url.lastPathComponent),
                      let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: [
                        "Content-Type":"application/octet-stream","Access-Control-Allow-Origin":"*", "Cache-Control":"no-store"
                      ]) else { throw ServerError.incompatible }
                let data = try Data(contentsOf: files.file(url.lastPathComponent), options: .mappedIfSafe)
                task.didReceive(response)
                task.didReceive(data)
                task.didFinish()
            } catch { task.didFailWithError(error) }
        }
        func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}

        var observation: NSKeyValueObservation?
        var answer = false
        var reveal: () -> Void = {}

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
            let url = action.request.url?.absoluteString
            decisionHandler(url == "about:blank" || url == "about:srcdoc" || (action.targetFrame?.isMainFrame == false && url?.hasPrefix("blob:") == true) ? .allow : .cancel)
        }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            webView.evaluateJavaScript("window.setNight?.(\(dark))")
            if answer { webView.evaluateJavaScript("window.reveal?.()") }
        }
    }

    func makeCoordinator() -> Reader { Reader(files: files, allowed: allowed) }
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(context.coordinator, forURLScheme: "wengu-blob")
        config.userContentController.add(context.coordinator, name: "artifact")
        config.websiteDataStore = .nonPersistent()
        config.mediaTypesRequiringUserActionForPlayback = []
        let view = WKWebView(frame: .zero, configuration: config)
        view.isOpaque = false
        let reader = context.coordinator
        view.navigationDelegate = reader
        reader.observation = view.observe(\.title, options: [.new]) { [weak reader] _, change in
            if change.newValue == "wengu-reveal" { Task { @MainActor in reader?.reveal() } }
        }
        view.loadHTMLString(html, baseURL: nil)
        return view
    }
    func updateUIView(_ view: WKWebView, context: Context) {
        let reader = context.coordinator
        reader.reveal = reveal
        reader.result = result
        if reader.dark != (scheme == .dark) {
            reader.dark = scheme == .dark
            view.evaluateJavaScript("window.setNight?.(\(reader.dark))")
        }
        if revealed && !reader.answer { view.evaluateJavaScript("window.reveal?.()") }
        reader.answer = revealed
    }
}
