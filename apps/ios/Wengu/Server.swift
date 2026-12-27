import Foundation
import Security

struct SyncHead: Codable, Equatable {
    let space: String
    let rev: Int
    let tip: String
    var mediaBytes: Int? = nil
    var capabilities: [String]? = nil
}

enum ServerError: LocalizedError {
    case address, token, incompatible, keychain
    case status(Int)

    var errorDescription: String? {
        switch self {
        case .address: "请填写 HTTPS 根地址，仅本机回环地址可使用 HTTP。"
        case .token: "请检查访问密钥。"
        case .incompatible: "未收到有效的温故资料库信息，请检查服务器地址和版本。"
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

// A probe never reads or writes a commit.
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

    func check(engine: MobileEngine, previous: SyncHead? = nil) async throws -> SyncHead {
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
        guard let body = String(data: data, encoding: .utf8) else { throw ServerError.incompatible }
        return try await engine.call(Command(op: "head", body: body, previous: previous))
    }
}

struct Connection: Codable {
    let server: Server
    var head: SyncHead
    var email: String? = nil
    var enabled = false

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

struct SyncStep: Decodable {
    struct Request: Decodable {
        let method: String
        let path: String
        var body: String?
    }
    var request: Request?
    var head: SyncHead?
}

extension Connection {
    private static let official = "https://app.wengu.dev"

    private static func makeRequest(_ step: SyncStep.Request, using account: Connection?) throws -> URLRequest {
        let origin = account?.server.origin ?? URL(string: official)!
        let blob = step.path.wholeMatch(of: /blobs\/[a-f0-9]{64}/) != nil
        let auth = ["auth/login", "auth/logout", "auth/register"].contains(step.path)
        guard blob || auth || ["head", "commits", "events", "blobs/batch"].contains(step.path) ||
                step.path.wholeMatch(of: /commits\/[1-9][0-9]*/) != nil else { throw ServerError.address }
        var request = URLRequest(url: origin.appending(path: "api/v1/" + step.path))
        request.httpMethod = step.method
        request.setValue(blob ? "application/octet-stream" : "application/json", forHTTPHeaderField: "Content-Type")
        if auth || account?.email != nil {
            guard origin.absoluteString == official else { throw ServerError.address }
            request.setValue(official, forHTTPHeaderField: "Origin")
            if let account {
                request.setValue("__Host-wengu=" + account.server.token, forHTTPHeaderField: "Cookie")
                request.setValue(account.head.space, forHTTPHeaderField: "X-Wengu-Space")
            }
        } else if let account {
            request.setValue("Bearer " + account.server.token, forHTTPHeaderField: "Authorization")
        }
        if let body = step.body {
            request.httpBody = Data(body.utf8)
            guard request.httpBody != nil else { throw ServerError.incompatible }
        }
        return request
    }

    private static func transport() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForResource = 120
        return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    }

    private static func send(_ step: SyncStep.Request, using account: Connection?, files: BlobFiles? = nil) async throws -> (HTTPReply, String?) {
        let request = try makeRequest(step, using: account)
        let blob = step.path.wholeMatch(of: /blobs\/[a-f0-9]{64}/) != nil
        let session = transport()
        defer { session.invalidateAndCancel() }
        let data: Data
        let raw: URLResponse
        if blob, let files, step.method == "GET" {
            let (url, response) = try await session.download(for: request)
            defer { try? FileManager.default.removeItem(at: url) }
            if (response as? HTTPURLResponse)?.statusCode == 200 {
                try files.install(url, hash: String(step.path.dropFirst(6)))
            }
            data = Data()
            raw = response
        } else if blob, let files, step.method == "PUT" {
            let hash = String(step.path.dropFirst(6))
            let url = try files.file(hash)
            try files.verify(url, hash)
            (data, raw) = try await session.upload(for: request, fromFile: url)
        } else {
            (data, raw) = try await session.data(for: request)
        }
        guard let http = raw as? HTTPURLResponse else { throw ServerError.incompatible }
        let value = String(data: data, encoding: .utf8)
        return (HTTPReply(status: http.statusCode, body: value ?? ""), http.value(forHTTPHeaderField: "Set-Cookie"))
    }

    static func login(email: String, password: String, register: Bool) async throws -> Connection {
        let data = try JSONEncoder().encode(["email": email.trimmingCharacters(in: .whitespacesAndNewlines), "password": password])
        let (reply, cookie) = try await send(.init(method: "POST", path: register ? "auth/register" : "auth/login",
                                                 body: String(decoding: data, as: UTF8.self)), using: nil)
        guard reply.status == 200 else { throw ServerError.status(reply.status) }
        struct Profile: Decodable { let space: String; let email: String }
        let profile = try JSONDecoder().decode(Profile.self, from: Data(reply.body.utf8))
        guard let value = cookie?.split(separator: ";").first,
              value.hasPrefix("__Host-wengu=" + profile.space + "."),
              profile.space.wholeMatch(of: /[a-f0-9]{32}/) != nil else { throw ServerError.incompatible }
        let server = try Server(address: official, token: String(value.dropFirst("__Host-wengu=".count)))
        return Connection(server: server, head: SyncHead(space: profile.space, rev: 0, tip: ""), email: profile.email, enabled: true)
    }

    func logout() async throws {
        guard email != nil else { return }
        let (response, _) = try await Self.send(.init(method: "POST", path: "auth/logout", body: "{}"), using: self)
        guard [204, 401].contains(response.status) else { throw ServerError.status(response.status) }
    }

    func observe(_ changed: @MainActor @Sendable (Int) async -> Void) async throws {
        let session = Self.transport()
        defer { session.invalidateAndCancel() }
        var request = try Self.makeRequest(.init(method: "GET", path: "events"), using: self)
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        let (bytes, reply) = try await session.bytes(for: request)
        guard (reply as? HTTPURLResponse)?.statusCode == 200 else { throw ServerError.incompatible }
        for try await line in bytes.lines {
            try Task.checkCancellation()
            if line.hasPrefix("data: "), let rev = Int(line.dropFirst(6)) { await changed(rev) }
        }
    }

    func hydrate(engine: MobileEngine) async throws {
        var step: SyncStep = try await engine.call(Command(op: "hydrate", batch: head.capabilities?.contains("blobs-batch") == true))
        while let request = step.request {
            try Task.checkCancellation()
            let (response, _) = try await Self.send(request, using: self, files: engine.files)
            try Task.checkCancellation()
            step = try await engine.call(Command(op: "resumeHydration", response: response))
        }
    }

    func synchronize(engine: MobileEngine) async throws -> Connection {
        var step: SyncStep = try await engine.call(Command(op: "sync", space: head.space))
        while let request = step.request {
            try Task.checkCancellation()
            let (response, _) = try await Self.send(request, using: self, files: engine.files)
            step = try await engine.call(Command(op: "resume", response: response))
        }
        guard let result = step.head, result.space == head.space else { throw ServerError.incompatible }
        return Connection(server: server, head: result, email: email, enabled: true)
    }
}
