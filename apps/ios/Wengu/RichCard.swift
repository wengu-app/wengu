import SwiftUI
import WebKit

struct Rendered: Decodable { let payload: String }

struct RichCard: View {
    @Environment(LibraryStore.self) private var store
    @AppStorage("autoplay") private var autoplay = true
    @AppStorage("original") private var original = false
    let id: Int
    let type: Int
    let revealed: Bool
    let reveal: () -> Void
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
            if let document { CardDocument(html: document, revealed: revealed, reveal: reveal) }
            else if let failure { ContentUnavailableView(failure, systemImage: "exclamationmark.triangle") }
            else { ProgressView() }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task(id: id) {
            do {
                let data: Rendered = try await store.engine.call(Command(op: "render", id: id))
                let pref = UserDefaults.standard.string(forKey: store.settingKey(type))
                let mode = pref == "wengu" || pref == "original" ? pref! : (original ? "original" : "auto")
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

    final class Reader: NSObject, WKNavigationDelegate {
        var observation: NSKeyValueObservation?
        var answer = false
        var reveal: () -> Void = {}

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
            let url = action.request.url?.absoluteString
            decisionHandler(url == "about:blank" || url == "about:srcdoc" ? .allow : .cancel)
        }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            if answer { webView.evaluateJavaScript("window.reveal?.()") }
        }
    }

    func makeCoordinator() -> Reader { Reader() }
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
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
        if revealed && !reader.answer { view.evaluateJavaScript("window.reveal?.()") }
        reader.answer = revealed
    }
}
