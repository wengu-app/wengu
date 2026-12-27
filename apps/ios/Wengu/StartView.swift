import SwiftUI
import UniformTypeIdentifiers

struct StartView: View {
    @Environment(LibraryStore.self) private var store
    @State private var editor = false
    @State private var importing = false
    @State private var settings = false
    @State private var confirmCopy = false

    private var title: String {
        if store.restoring { return store.saving ? "正在同步你的卡组" : "同步尚未完成" }
        return store.firstRun ? "欢迎使用温故" : "开始你的第一组卡片"
    }

    private var subtitle: String {
        if store.restoring { return store.saving ? "正在获取卡片和复习进度…" : store.syncStatus }
        if store.firstRun { return "记下今天学到的，在合适的时候复习。" }
        return store.connection?.enabled == true ? "新建的卡片会自动同步到其他设备。" : "仅保存在本机，以后可以在设置里开启同步。"
    }

    var body: some View {
        NavigationStack {
            GeometryReader { proxy in
                ScrollView {
                    VStack(spacing: 14) {
                        Image("WelcomeCards").resizable().scaledToFit().frame(maxWidth: 194)
                            .accessibilityHidden(true).padding(.bottom, 6)
                        Text(title).font(.title.bold()).foregroundStyle(Color.ink)
                        Text(subtitle).font(.subheadline).foregroundStyle(Color.muted)
                            .multilineTextAlignment(.center).padding(.bottom, 16)
                        actions
                    }
                    .frame(maxWidth: 406).padding(22)
                    .frame(maxWidth: .infinity, minHeight: proxy.size.height)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
            .background(Color.paper)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    HStack(spacing: 7) {
                        Image("Mark").resizable().scaledToFit().foregroundStyle(Color.seal).frame(width: 27, height: 21)
                        Text("温故").font(.title3.bold()).foregroundStyle(Color.ink)
                    }.fixedSize()
                }.sharedBackgroundVisibility(.hidden)
                if !store.firstRun {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("设置", systemImage: "gearshape") { settings = true }
                            .accessibilityIdentifier("settings").disabled(store.saving)
                    }
                }
            }
            .sheet(isPresented: $editor) { CardEditor(card: .blank(in: store.library, deck: nil)) }
            .sheet(isPresented: $settings) { SettingsView() }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.data]) { selection in
                guard case let .success(url) = selection else { return }
                Task {
                    do {
                        let result = try await store.importPackage(readPickedFile(url), format: url.pathExtension.lowercased())
                        if let issues = result.warnings, !issues.isEmpty { store.error = issues.joined(separator: "\n") }
                    } catch { store.error = error.localizedDescription }
                }
            }
            .alert("复制本机卡组？", isPresented: $confirmCopy) {
                Button("复制并同步") { Task { await store.copyLocal() } }
                Button("取消", role: .cancel) {}
            } message: { Text("将以温故格式复制卡片、复习记录和附件到当前账号并上传。原来的本机资料会保留。") }
            .task(id: store.connection?.head.space) {
                // An empty account still receives decks created on another device.
                guard let connection = store.connection, connection.enabled else { return }
                while !Task.isCancelled {
                    do {
                        try await connection.observe { revision in
                            if store.connection?.head.rev != revision && !editor && !settings && !importing { await store.sync() }
                        }
                    } catch { }
                    do { try await Task.sleep(for: .seconds(15)) } catch { return }
                    if !editor && !settings && !importing { await store.sync() }
                }
            }
        }
    }

    @ViewBuilder private var actions: some View {
        if store.restoring {
            if store.saving { ProgressView() }
            else { Button("重试") { Task { await store.sync() } }.buttonStyle(.borderedProminent) }
        } else if store.firstRun {
            NavigationLink { AccountSettings(starting: true) } label: {
                StartRow("登录或注册", "同步卡组和复习进度，换台设备接着学。", "cloud", primary: true)
            }.buttonStyle(.plain)
            Button { store.useLocal() } label: {
                StartRow("仅在本机使用", "卡片只存在这台设备上，以后也能同步。", "iphone")
            }.buttonStyle(.plain)
            NavigationLink("连接自部署服务器") { ServerSettings(starting: true) }
                .font(.subheadline).frame(minHeight: 44)
        } else {
            if store.canCopy {
                Button("复制本机的 \(store.localCount) 张卡片到账号") { confirmCopy = true }.disabled(store.saving)
            }
            Button { editor = true } label: {
                StartRow("制作第一张卡", "写下一个问题和答案，温故会安排复习。", "plus.rectangle", primary: true)
            }.buttonStyle(.plain).accessibilityIdentifier("firstCard")
            Button { importing = true } label: {
                StartRow("导入温故或 Anki 卡组", "带上原来的图片、音频和复习记录。", "square.and.arrow.down")
            }.buttonStyle(.plain)
            if store.connection == nil {
                NavigationLink("已有温故卡组？去同步") { AccountSettings(starting: true) }
                    .font(.subheadline).frame(minHeight: 44)
            }
        }
    }
}

private struct StartRow: View {
    let title: String
    let hint: String
    let icon: String
    let primary: Bool

    init(_ title: String, _ hint: String, _ icon: String, primary: Bool = false) {
        self.title = title
        self.hint = hint
        self.icon = icon
        self.primary = primary
    }

    var body: some View {
        HStack(spacing: 13) {
            Image(systemName: icon).font(.title3).frame(width: 25)
            VStack(alignment: .leading, spacing: 5) {
                Text(title).font(.headline)
                Text(hint).font(.footnote).foregroundStyle(primary ? .white.opacity(0.9) : Color.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.footnote.weight(.medium))
        }
        .padding(.horizontal, 16).padding(.vertical, 18)
        .foregroundStyle(primary ? .white : Color.ink)
        .background(primary ? Color(red: 0.69, green: 0.25, blue: 0.14) : Color.sheet, in: .rect(cornerRadius: 14))
        .overlay { if !primary { RoundedRectangle(cornerRadius: 14).strokeBorder(Color.rule) } }
        .accessibilityElement(children: .ignore).accessibilityLabel(title).accessibilityHint(hint)
    }
}
