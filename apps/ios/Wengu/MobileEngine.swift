import CryptoKit
import Foundation
import JavaScriptCore
import SQLite3

struct EngineFailure: LocalizedError, Decodable {
    let error: String
    var errorDescription: String? { error }
}

// One connection per JS context. All calls, including synchronous SQL callbacks,
// run inside MobileEngine's serial isolation domain.
private final class Database {
    private let handle: OpaquePointer

    init(file: URL?) throws {
        if let file {
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        }
        var db: OpaquePointer?
        guard sqlite3_open(file?.path ?? ":memory:", &db) == SQLITE_OK, let db else {
            sqlite3_close(db)
            throw EngineFailure(error: "无法打开本机资料库")
        }
        handle = db
        sqlite3_busy_timeout(db, 3000)
    }

    deinit { sqlite3_close(handle) }

    func respond(_ input: String) -> String {
        do {
            let data = try JSONSerialization.data(withJSONObject: query(input))
            return String(decoding: data, as: UTF8.self)
        } catch {
            let data = try? JSONEncoder().encode(["error": error.localizedDescription])
            return data.map { String(decoding: $0, as: UTF8.self) } ?? #"{"error":"SQLite error"}"#
        }
    }

    private func query(_ input: String) throws -> Any {
        guard let args = try JSONSerialization.jsonObject(with: Data(input.utf8)) as? [Any],
              args.count == 3, let op = args[0] as? String, let sql = args[1] as? String,
              let params = args[2] as? [Any] else { throw EngineFailure(error: "无效的数据库请求") }
        func failure() -> EngineFailure { EngineFailure(error: String(cString: sqlite3_errmsg(handle))) }
        var pointer: OpaquePointer?
        guard sqlite3_prepare_v2(handle, sql, -1, &pointer, nil) == SQLITE_OK else { throw failure() }
        guard let statement = pointer else { return [] as [Any] }
        defer { sqlite3_finalize(statement) }
        for (index, value) in params.enumerated() {
            let i = Int32(index + 1)
            let result: Int32
            switch value {
            case let text as String:
                result = sqlite3_bind_text(statement, i, text, -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self))
            case let n as NSNumber:
                result = n.doubleValue == Double(n.int64Value)
                    ? sqlite3_bind_int64(statement, i, n.int64Value) : sqlite3_bind_double(statement, i, n.doubleValue)
            case is NSNull: result = sqlite3_bind_null(statement, i)
            default: throw EngineFailure(error: "无效的查询参数")
            }
            guard result == SQLITE_OK else { throw failure() }
        }
        var rows: [Any] = []
        while true {
            let code = sqlite3_step(statement)
            if code == SQLITE_DONE { break }
            guard code == SQLITE_ROW else { throw failure() }
            var row: [String: Any] = [:]
            var values: [Any] = []
            for i in 0..<sqlite3_column_count(statement) {
                let value: Any
                switch sqlite3_column_type(statement, i) {
                case SQLITE_INTEGER: value = sqlite3_column_int64(statement, i)
                case SQLITE_FLOAT: value = sqlite3_column_double(statement, i)
                case SQLITE_TEXT: value = String(cString: sqlite3_column_text(statement, i))
                case SQLITE_BLOB:
                    let size = Int(sqlite3_column_bytes(statement, i))
                    let data = sqlite3_column_blob(statement, i).map { Data(bytes: $0, count: size) } ?? Data()
                    value = ["blob": data.base64EncodedString()]
                case SQLITE_NULL: value = NSNull()
                default: throw EngineFailure(error: "不支持的查询结果")
                }
                if op == "values" { values.append(value) }
                else { row[String(cString: sqlite3_column_name(statement, i))] = value }
            }
            if op == "values" { rows.append(values) } else { rows.append(row) }
        }
        if op == "run" { return ["changes": sqlite3_changes(handle)] }
        return rows
    }
}

private final class Archive {
    private let url = URL.temporaryDirectory.appending(path: UUID().uuidString)
    private var db: Database?

    private func close() {
        db = nil
        for suffix in ["", "-journal", "-wal", "-shm"] {
            try? FileManager.default.removeItem(atPath: url.path + suffix)
        }
    }

    deinit { close() }

    func respond(_ input: String) -> String {
        do {
            guard let args = try JSONSerialization.jsonObject(with: Data(input.utf8)) as? [Any],
                  let op = args.first as? String else { throw ServerError.incompatible }
            switch op {
            case "open":
                close()
                guard let content = args[1] as? String, let data = Data(base64Encoded: content) else { throw ServerError.incompatible }
                try data.write(to: url, options: .atomic)
                db = try Database(file: url)
                return "[]"
            case "close": close(); return "[]"
            case "bytes":
                let data = try Data(contentsOf: url).base64EncodedString()
                return #"{"data":"\#(data)"}"#
            default:
                guard let db else { throw ServerError.incompatible }
                return db.respond(input)
            }
        } catch {
            close()
            return #"{"error":"无法读写 Anki 临时文件"}"#
        }
    }
}

actor MobileEngine {
    private var context: JSContext?
    private let file: URL?

    nonisolated let files: BlobFiles
    init(file: URL?) {
        self.file = file
        self.files = BlobFiles(database: file)
    }
    deinit { files.clearTemporaryFiles() }

    func load(_ data: Data, command: Command) throws -> ArchiveReply {
        try data.write(to: files.transfer, options: .atomic)
        defer { _ = unlink(files.transfer.path) }
        return try call(command)
    }

    func export(_ command: Command) throws -> (Data, [String]) {
        var request = command
        request.staged = true
        let result: ArchiveReply = try call(request)
        guard FileManager.default.fileExists(atPath: files.transfer.path) else {
            throw EngineFailure(error: "导出文件未生成")
        }
        let archive = try Data(contentsOf: files.transfer, options: .mappedIfSafe)
        _ = unlink(files.transfer.path)
        return (archive, result.warnings ?? [])
    }

    private func runtime() throws -> JSContext {
        if let context { return context }
        guard let js = JSContext(), let url = Bundle.main.url(forResource: "wengu", withExtension: "js") else {
            throw EngineFailure(error: "无法加载温故引擎")
        }
        let db = try Database(file: file)
        let archive = Archive()
        let fileSQL: @convention(block) (String) -> String = { archive.respond($0) }
        js.setObject(fileSQL, forKeyedSubscript: "nativeArchive" as NSString)
        let sql: @convention(block) (String) -> String = { db.respond($0) }
        let random: @convention(block) (Int) -> String = { size in
            "[" + (0..<size).map { _ in String(UInt8.random(in: .min ... .max)) }.joined(separator: ",") + "]"
        }
        let bridge = BlobBridge(files)
        let blob: @convention(block) (String) -> String = { bridge.respond($0) }
        js.setObject(blob, forKeyedSubscript: "nativeBlob" as NSString)
        js.setObject(sql, forKeyedSubscript: "nativeSql" as NSString)
        js.setObject(random, forKeyedSubscript: "nativeRandom" as NSString)
        js.evaluateScript(try String(contentsOf: url, encoding: .utf8))
        if let exception = js.exception { throw EngineFailure(error: exception.toString()) }
        context = js
        return js
    }

    func call<T: Decodable & Sendable>(_ command: Command, as: T.Type = T.self) throws -> T {
        let js = try runtime()
        let request = String(decoding: try JSONEncoder().encode(command), as: UTF8.self)
        let api = js.objectForKeyedSubscript("Wengu")
        api?.invokeMethod("begin", withArguments: [request])
        let result = api?.invokeMethod("finish", withArguments: [])
        guard js.exception == nil, result?.isString == true, let response = result?.toString() else {
            throw EngineFailure(error: js.exception?.toString() ?? "资料库未响应")
        }
        let data = Data(response.utf8)
        if let failure = try? JSONDecoder().decode(EngineFailure.self, from: data) { throw failure }
        return try JSONDecoder().decode(T.self, from: data)
    }
}
