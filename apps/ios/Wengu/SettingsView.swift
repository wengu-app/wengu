import SwiftUI

struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @AppStorage("appearance") private var appearance = "system"
    @AppStorage("intervals") private var intervals = true

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("外观", selection: $appearance) {
                        Text("跟随系统").tag("system")
                        Text("暖纸").tag("light")
                        Text("炭灰").tag("dark")
                    }
                    Toggle("显示评分间隔", isOn: $intervals)
                } header: { Text("复习") }
                .listRowBackground(Color.sheet)
                Section {
                    NavigationLink {
                        ServerSettings()
                    } label: {
                        Label("自部署服务器", systemImage: "server.rack")
                    }.accessibilityIdentifier("server")
                } header: { Text("资料库") } footer: {
                    Text("卡片和复习进度保存在此设备上。评分间隔由 FSRS 计算。")
                }
                .listRowBackground(Color.sheet)
            }
            .scrollContentBackground(.hidden).background(Color.paper)
            .navigationTitle("设置")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } }
            }
        }
    }
}

struct ServerSettings: View {
    @Environment(LibraryStore.self) private var store
    @State private var address = ""
    @State private var token = ""
    @State private var connection: Connection?
    @State private var issue: String?
    @State private var checking = false
    @State private var verified = false
    @State private var task: Task<Void, Never>?

    var body: some View {
        Form {
            Section {
                if let connection {
                    LabeledContent("地址", value: connection.server.origin.absoluteString)
                    LabeledContent("资料库版本", value: "\(connection.head.rev)")
                } else {
                    TextField("https://", text: $address).keyboardType(.URL)
                        .textContentType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityIdentifier("address")
                    SecureField("访问密钥", text: $token).textInputAutocapitalization(.never)
                        .autocorrectionDisabled().accessibilityIdentifier("key")
                }
            } header: { Text(connection == nil ? "服务器地址与密钥" : "已保存的服务器") } footer: {
                Text("仅检查连接并读取资料库版本。密钥存入此设备的钥匙串，本机卡片不会上传。")
            }
            .disabled(checking)
            .listRowBackground(Color.sheet)
            Section {
                Button {
                    task = Task { await verify() }
                } label: {
                    HStack {
                        Text(connection == nil ? "验证并保存" : "重新验证")
                        Spacer()
                        if checking { ProgressView() }
                    }
                }
                .accessibilityIdentifier("verify")
                .disabled(checking || (connection == nil && (address.isEmpty || token.isEmpty)))
                if let issue {
                    Text(issue).foregroundStyle(Color.seal).accessibilityIdentifier("serverError")
                } else if verified {
                    Label("连接成功", systemImage: "checkmark.circle").foregroundStyle(Color.greenInk)
                        .accessibilityIdentifier("connected")
                }
            }.listRowBackground(Color.sheet)
            if connection != nil {
                Button("移除此设备上的连接", role: .destructive) {
                    do {
                        try Connection.forget()
                        connection = nil
                        address = ""
                        issue = nil
                        verified = false
                    } catch { issue = error.localizedDescription }
                }.disabled(checking).listRowBackground(Color.sheet)
            }
        }
        .scrollContentBackground(.hidden).background(Color.paper)
        .navigationTitle("自部署服务器").navigationBarTitleDisplayMode(.inline)
        .onAppear {
            do { connection = try Connection.load() }
            catch { issue = error.localizedDescription }
        }
        .onDisappear { task?.cancel() }
    }

    private func verify() async {
        checking = true
        issue = nil
        verified = false
        defer { checking = false }
        do {
            let server = try connection?.server ?? Server(address: address, token: token)
            let head = try await server.check(engine: store.engine, previous: connection?.head)
            try Task.checkCancellation()
            let saved = Connection(server: server, head: head)
            try saved.save()
            connection = saved
            token = ""
            verified = true
        } catch {
            if !Task.isCancelled { issue = error.localizedDescription }
        }
    }
}
