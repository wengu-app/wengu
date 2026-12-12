import Foundation
import Security

struct SyncHead: Codable, Equatable {
    let space: String
    let rev: Int
    let tip: String
}

enum ServerError: LocalizedError {
    case address, token, incompatible, changed, keychain
    case status(Int)

    var errorDescription: String? {
        switch self {
        case .address: "请填写 HTTPS 根地址，仅本机回环地址可使用 HTTP。"
        case .token: "请检查访问密钥。"
        case .incompatible: "未收到有效的温故资料库信息，请检查服务器地址和版本。"
        case .changed: "服务器资料库已更换、回退或分叉。请核对资料库后再重新连接。"
        case .keychain: "无法访问系统钥匙串，请稍后重试。"
        case .status(let code): "服务器返回 HTTP \(code)，请检查地址。"
        }
    }
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

// Mirrors apps/web/src/lib/syncTransport.ts. A probe never reads or writes a commit.
struct Server: Codable {
    let origin: URL
    let token: String

    init(address: String, token: String) throws {
        let address = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard var url = URLComponents(string: address),
              let host = url.host?.lowercased(), !host.isEmpty,
              let scheme = url.scheme?.lowercased(),
              scheme == "https" || (scheme == "http" && ["localhost", "127.0.0.1", "[::1]"].contains(host)),
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
              url.path.isEmpty || url.path == "/", (1...65535).contains(url.port ?? 443) else {
            throw ServerError.address
        }
        url.path = ""
        url.scheme = scheme
        url.host = host
        guard let origin = url.url else { throw ServerError.address }
        let key = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !key.isEmpty, key.utf8.allSatisfy({ (33...126).contains($0) }) else { throw ServerError.token }
        self.origin = origin
        self.token = key
    }

    func check(previous: SyncHead? = nil) async throws -> SyncHead {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForResource = 12
        let session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        var request = URLRequest(url: origin.appending(path: "api/v1/head"))
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        let (bytes, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse else { throw ServerError.incompatible }
        switch http.statusCode {
        case 200: break
        case 401, 403: throw ServerError.token
        default: throw ServerError.status(http.statusCode)
        }
        var data = Data()
        for try await byte in bytes {
            guard data.count < 4096 else { throw ServerError.incompatible }
            data.append(byte)
        }
        return try Self.decode(data, previous: previous)
    }

    static func decode(_ data: Data, previous: SyncHead?) throws -> SyncHead {
        guard let head = try? JSONDecoder().decode(SyncHead.self, from: data),
              !head.space.isEmpty, head.rev >= 0,
              head.rev == 0 ? head.tip.isEmpty : UUID(uuidString: head.tip) != nil else {
            throw ServerError.incompatible
        }
        if let previous {
            guard head.space == previous.space, head.rev >= previous.rev,
                  head.rev != previous.rev || head.tip == previous.tip else { throw ServerError.changed }
        }
        return head
    }
}

struct Connection: Codable {
    let server: Server
    let head: SyncHead

    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "dev.wengu.ios.sync",
         kSecAttrAccount as String: "server"]
    }

    static func load() throws -> Connection? {
        var query = query
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else { throw ServerError.keychain }
        return try JSONDecoder().decode(Connection.self, from: data)
    }

    func save() throws {
        let attributes = [kSecValueData as String: try JSONEncoder().encode(self) as Any,
                          kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly as Any]
        var status = SecItemUpdate(Self.query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            let item = Self.query.merging(attributes) { _, new in new }
            status = SecItemAdd(item as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw ServerError.keychain }
    }

    static func forget() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw ServerError.keychain }
    }
}
