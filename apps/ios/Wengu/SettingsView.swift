import SwiftUI

struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @AppStorage("appearance") private var appearance = "system"
    @Environment(LibraryStore.self) private var store
    @AppStorage("autoplay") private var autoplay = true
    @AppStorage("original") private var original = false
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
                    Toggle("自动播放音频", isOn: $autoplay)
                    Toggle("使用原版排版", isOn: $original)
                } header: { Text("复习") }
                .listRowBackground(Color.sheet)
                Section {
                    if let active = store.connection {
                        Text(active.email ?? active.server.origin.absoluteString)
                        if active.email != nil {
                            if let used = active.head.mediaBytes {
                                Text(String(format: "附件已用 %.1f / 100 MB", Double(used) / 1_000_000)).font(.footnote)
                            } else { Text("附件空间 100 MB").font(.footnote) }
                        }
                    } else { Text("仅在本机 · \(store.library.total) 张卡片").foregroundStyle(Color.muted) }
                    if store.connection == nil || store.connection?.email != nil {
                        NavigationLink { AccountSettings() } label: {
                            Label("温故账号", systemImage: "person.crop.circle")
                        }
                    }
                    if store.connection?.email == nil {
                        NavigationLink { ServerSettings() } label: {
                            Label("自部署服务器", systemImage: "server.rack")
                        }.accessibilityIdentifier("server")
                    }
                    NavigationLink { TransferView() } label: {
                        Label("导入与导出", systemImage: "arrow.up.arrow.down")
                    }
                } header: { Text("账号与同步") } footer: {
                    Text(store.syncStatus.isEmpty ? "卡片和复习进度保存在此设备上。评分间隔由 FSRS 计算。" : store.syncStatus)
                }
                .listRowBackground(Color.sheet)
                Section("笔记类型 · 制卡置顶与排版") {
                    ForEach(store.library.types) { type in
                        TemplateSetting(type: type, key: store.settingKey(type.id))
                    }
                }.listRowBackground(Color.sheet)
            }
            .scrollContentBackground(.hidden).background(Color.paper)
            .interactiveDismissDisabled(store.saving)
            .navigationTitle("设置")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() }.disabled(store.saving) }
            }
        }
    }
}

struct ServerSettings: View {
    var starting = false
    @Environment(LibraryStore.self) private var store
    @State private var address = ""
    @State private var token = ""
    private var connection: Connection? { store.connection }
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
                Text(starting ? "连接后自动同步卡组和复习进度。" : "首次同步时请确保一端为空。本机已有的卡组会上传至空服务器。")
            }
            .disabled(checking)
            .listRowBackground(Color.sheet)
            Section {
                Button {
                    task = Task { await verify() }
                } label: {
                    HStack {
                        Text(starting ? "连接并同步" : connection == nil ? "验证并保存" : "重新验证")
                        Spacer()
                        if checking { ProgressView() }
                    }
                }
                .accessibilityIdentifier("verify")
                .disabled(checking || store.saving || (connection == nil && (address.isEmpty || token.isEmpty)))
                if let issue {
                    Text(issue).foregroundStyle(Color.seal).accessibilityIdentifier("serverError")
                } else if verified {
                    Label("连接成功", systemImage: "checkmark.circle").foregroundStyle(Color.greenInk)
                        .accessibilityIdentifier("connected")
                }
            }.listRowBackground(Color.sheet)
            if connection != nil {
                Button(connection?.enabled == true ? "立即同步" : store.library.total > 0 ? "上传本机卡组并开启同步" : "开启自动同步") {
                    Task { await store.sync() }
                }.disabled(checking || store.saving)
                Text(store.syncStatus)
                Button("移除此设备上的连接", role: .destructive) {
                    Task {
                        do {
                            try await store.connect(nil)
                            address = ""
                            issue = nil
                            verified = false
                        } catch { issue = error.localizedDescription }
                    }
                }.disabled(checking || store.saving).listRowBackground(Color.sheet)
            }
        }
        .scrollContentBackground(.hidden).background(Color.paper)
        .navigationTitle("自部署服务器").navigationBarTitleDisplayMode(.inline)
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
            let saved = Connection(server: server, head: head, enabled: starting || connection?.enabled == true)
            try await store.connect(saved)
            token = ""
            verified = true
        } catch {
            if !Task.isCancelled { issue = error.localizedDescription }
        }
    }
}

private struct TemplateSetting: View {
    let type: Template
    @AppStorage private var pinned: Bool
    @AppStorage private var mode: String

    init(type: Template, key: String) {
        self.type = type
        _pinned = AppStorage(wrappedValue: false, key + ".pin")
        _mode = AppStorage(wrappedValue: "auto", key)
    }

    var body: some View {
        HStack {
            Button(pinned ? "取消置顶" : "置顶", systemImage: pinned ? "pin.fill" : "pin") { pinned.toggle() }
                .labelStyle(.iconOnly).buttonStyle(.borderless)
            if type.id > 0 {
                Picker(type.name, selection: $mode) {
                    Text("跟随默认").tag("auto")
                    Text("温故").tag("wengu")
                    Text("原版").tag("original")
                }
            } else { Text(type.name) }
        }
    }
}
