import SwiftUI
import UniformTypeIdentifiers

struct AccountSettings: View {
    var starting = false
    @Environment(LibraryStore.self) private var store
    @State private var email = ""
    @State private var password = ""
    @State private var register = false
    @State private var busy = false
    @State private var issue = ""

    var body: some View {
        Form {
            if let config = store.connection {
                Section {
                    Text(config.email ?? config.server.origin.absoluteString)
                    Text(store.syncStatus).font(.footnote)
                    Button("立即同步") { Task { await store.sync() } }
                    Button(config.email == nil ? "断开自部署连接" : "退出登录", role: .destructive) {
                        Task { await change(false) }
                    }
                } footer: { Text("退出登录后，此账号的离线资料仍保存在本机。") }
            } else {
                Section {
                    TextField("邮箱", text: $email).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .textContentType(.username).keyboardType(.emailAddress)
                    SecureField("密码（至少 10 个字符）", text: $password)
                        .textContentType(register ? .newPassword : .password)
                    Button(register ? "注册并同步" : "登录并同步") { Task { await change(true) } }
                        .disabled(email.isEmpty || password.isEmpty)
                    Button(register ? "已有账号，登录" : "注册账号") { register.toggle(); issue = "" }
                } footer: {
                    Text(store.library.total > 0 ? "登录会切换到账号资料库。本机卡片会保留，不会自动上传。若两边已有卡组，请先导出再手动导入。" : "登录后自动同步卡组和复习进度，每个账号有 100 MB 免费附件空间。")
                }
                if starting {
                    NavigationLink("连接自部署服务器") { ServerSettings(starting: true) }
                }
            }
            if busy || store.saving { ProgressView() }
            if !issue.isEmpty { Text(issue).foregroundStyle(Color.seal) }
        }
        .disabled(busy || store.saving)
        .scrollContentBackground(.hidden).background(Color.paper)
        .navigationTitle("温故账号").navigationBarTitleDisplayMode(.inline)
    }

    private func change(_ login: Bool) async {
        busy = true
        issue = ""
        defer { busy = false }
        do {
            let next = login ? try await Connection.login(email: email, password: password, register: register) : nil
            password = ""
            try await store.connect(next)
        } catch ServerError.status(409) { issue = "邮箱已注册" }
        catch ServerError.status(429) { issue = "请求过于频繁，请稍后再试" }
        catch ServerError.status(401), ServerError.status(400) { issue = "请检查邮箱和密码，密码至少 10 个字符" }
        catch { issue = error.localizedDescription }
    }
}

struct AnkiDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.data] }
    var data: Data
    init(data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws {
        guard let data = configuration.file.regularFileContents else { throw CocoaError(.fileReadCorruptFile) }
        self.data = data
    }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}

func readPickedFile(_ url: URL) async throws -> Data {
    try await Task.detached(priority: .userInitiated) {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        return try Data(contentsOf: url, options: .mappedIfSafe)
    }.value
}

struct TransferView: View {
    @Environment(LibraryStore.self) private var store
    @State private var importing = false
    @State private var exporting = false
    @State private var document: AnkiDocument?
    @State private var deckID: Int?
    @State private var format = "apkg"
    @State private var media = true
    @State private var scheduling = true
    @State private var result = ""
    @State private var busy = false

    var body: some View {
        Form {
            Section {
                Button("导入卡组文件") { importing = true }
            } footer: { Text("从文件或云盘选择 .wgpkg、.apkg 或 .colpkg 文件，合并到当前资料库。") }
            Section("导出") {
                Picker("范围", selection: $deckID) {
                    Text("全部卡组").tag(Int?.none)
                    ForEach(store.library.decks) { deck in Text(deck.name).tag(Optional(deck.id)) }
                }
                Picker("格式", selection: $format) {
                    Text("温故 .wgpkg").tag("wgpkg")
                    Text("Anki .apkg").tag("apkg")
                }
                Text(format == "wgpkg" ? "保留互动作品、素材和卡片绑定。" : "适用于 Anki。互动卡片导出为文字和可用的预览图。")
                    .font(.footnote).foregroundStyle(Color.muted)
                if format == "apkg" { Toggle("包含媒体", isOn: $media) }
                Toggle("包含学习进度", isOn: $scheduling)
                Button("导出 ." + format) { Task { await prepare() } }.disabled(store.library.total == 0)
            }
            if busy || store.saving { ProgressView() }
            if !result.isEmpty { Text(result) }
        }
        .disabled(busy || store.saving)
        .scrollContentBackground(.hidden).background(Color.paper)
        .navigationTitle("导入与导出").navigationBarTitleDisplayMode(.inline)
        .fileImporter(isPresented: $importing, allowedContentTypes: [.data]) { selection in
            Task {
                busy = true
                defer { busy = false }
                do {
                    let bytes = try await readPickedFile(selection.get())
                    let reply = try await store.importPackage(bytes, format: try selection.get().pathExtension.lowercased())
                    result = ([reply.message ?? "导入成功"] + (reply.warnings ?? [])).joined(separator: "\n")
                } catch { result = error.localizedDescription }
            }
        }
        .fileExporter(isPresented: $exporting, document: document, contentType: .data, defaultFilename: "Wengu." + format) { saved in
            defer { document = nil }
            do { _ = try saved.get(); result = "已导出卡组\n" + result }
            catch { result = error.localizedDescription }
        }
    }

    private func prepare() async {
        busy = true
        defer { busy = false }
        do {
            let (data, warnings) = try await store.engine.export(Command(op: "export", deckId: deckID,
                media: format == "wgpkg" || media, scheduling: scheduling, format: format, staged: true))
            document = AnkiDocument(data: data)
            result = warnings.joined(separator: "\n")
            exporting = true
        } catch { result = error.localizedDescription }
    }
}
