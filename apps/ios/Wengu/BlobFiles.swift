import Foundation
import CryptoKit

// One directory per local library. No caller can supply a relative path.
struct BlobFiles: Sendable {
    let root: URL
    let transfer = URL.temporaryDirectory.appending(path: UUID().uuidString)
    private let temporary: Bool

    init(database: URL?) {
        temporary = database == nil
        root = database?.appendingPathExtension("blobs") ?? URL.temporaryDirectory.appending(path: UUID().uuidString)
    }

    func clearTemporaryFiles() {
        _ = unlink(transfer.path)
        if temporary { try? FileManager.default.removeItem(at: root) }
    }

    func file(_ hash: String) throws -> URL {
        guard hash.wholeMatch(of: /[a-f0-9]{64}/) != nil else { throw ServerError.incompatible }
        return root.appending(path: String(hash.prefix(2))).appending(path: hash)
    }

    func verify(_ url: URL, _ hash: String) throws {
        let input = try FileHandle(forReadingFrom: url)
        defer { try? input.close() }
        var digest = SHA256()
        while let chunk = try input.read(upToCount: 65536), !chunk.isEmpty {
            digest.update(data: chunk)
        }
        guard digest.finalize().map({ String(format: "%02x", $0) }).joined() == hash else {
            throw EngineFailure(error: "附件校验失败")
        }
    }

    func install(_ url: URL, hash: String) throws {
        let target = try file(hash)
        try verify(url, hash)
        try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
        // A session download may be on a different volume. Stage beside the target.
        let stage = target.appendingPathExtension(UUID().uuidString)
        defer { _ = unlink(stage.path) }
        try FileManager.default.moveItem(at: url, to: stage)
        guard rename(stage.path, target.path) == 0 else { throw CocoaError(.fileWriteUnknown) }
    }
}

// Owned by the engine actor. A write only becomes visible after finish.
final class BlobBridge {
    private let files: BlobFiles
    private var digest = SHA256()
    private let stage = URL.temporaryDirectory.appending(path: UUID().uuidString)
    init(_ files: BlobFiles) { self.files = files }
    deinit { _ = unlink(stage.path) }

    private func length(_ url: URL) throws -> UInt64 {
        let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
        guard let size = attributes[.size] as? NSNumber else { throw ServerError.incompatible }
        return size.uint64Value
    }

    func respond(_ request: String) -> String {
        var operation = "decode"
        do {
            guard let args = try JSONSerialization.jsonObject(with: Data(request.utf8)) as? [Any], args.count == 4,
                  let op = args[0] as? String, let key = args[1] as? String, let offset = args[2] as? UInt64,
                  let text = args[3] as? String, let data = Data(base64Encoded: text), data.count <= 49152
            else { throw ServerError.incompatible }
            operation = op
            let value: String
            switch op {
            case "digestStart": digest = SHA256(); value = ""
            case "digestUpdate": digest.update(data: data); value = ""
            case "digestFinish": value = Data(digest.finalize()).base64EncodedString()
            default:
                let url = key == "transfer" ? files.transfer : try files.file(key)
                let output = key == "transfer" ? url : stage
                switch op {
                case "size":
                    if FileManager.default.fileExists(atPath: url.path) {
                        value = String(try length(url))
                    } else { value = "-1" }
                case "read":
                    let handle = try FileHandle(forReadingFrom: url)
                    defer { try? handle.close() }
                    try handle.seek(toOffset: offset)
                    value = try handle.read(upToCount: 49152)?.base64EncodedString() ?? ""
                case "start": try Data().write(to: output); value = ""
                case "append":
                    let handle = try FileHandle(forWritingTo: output)
                    defer { try? handle.close() }
                    guard try handle.seekToEnd() == offset else { throw ServerError.incompatible }
                    try handle.write(contentsOf: data)
                    value = ""
                case "finish":
                    guard try length(output) == offset else { throw EngineFailure(error: "附件长度不符") }
                    if key != "transfer" { try files.install(stage, hash: key) }
                    value = ""
                case "delete":
                    if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
                    value = ""
                default: throw ServerError.incompatible
                }
            }
            return String(decoding: try JSONEncoder().encode(["value":value]), as: UTF8.self)
        } catch {
            let message = "附件读写失败（\(operation)）\(error.localizedDescription)"
            return String(decoding: (try? JSONEncoder().encode(["error": message])) ?? Data(), as: UTF8.self)
        }
    }
}
