import { mediaHashes, type SyncBatch, type SyncHead } from "../sync.js";
import type { Engine } from "../engine/engine.js";
import { decode, encode } from "./bytes.js";

interface Request {
  method: "GET" | "POST" | "HEAD" | "PUT";
  path: string;
  body?: string;
}

export interface Reply { status: number; body: string }

// Platform transports own TLS, cookies and keys. Yield only fixed relative API
// paths. Preserve the exact JSON of a pending batch across network retries.
async function* request(path: string, method: Request["method"] = "GET", body?: string):
  AsyncGenerator<Request, string | null, Reply> {
  const response = yield { method, path, body };
  const code = response.status;
  if (code === 409 && method === "POST" || code === 404 && method === "HEAD") return null;
  if (code === 401 || code === 403) throw Error("登录已过期或密钥无效，请重新连接");
  if (code === 413 || code === 507) throw Error("同步内容超出服务器限制，本机修改已保留");
  if (code < 200 || code >= 300) throw Error("同步失败，HTTP " + code);
  return response.body;
}

async function* transfer(e: Engine, batch: SyncBatch, upload: boolean): AsyncGenerator<Request, void, Reply> {
  for (const hash of mediaHashes(batch)) {
    const path = "blobs/" + hash;
    if (upload) {
      if ((yield* request(path, "HEAD")) !== null) continue;
      const data = await e.syncBlob(hash);
      if (!data) throw Error("找不到本机附件");
      yield* request(path, "PUT", encode(data));
    } else if (!(await e.media.has(hash))) {
      await e.syncBlob(hash, decode((yield* request(path))!));
    }
  }
}

export async function* exchange(e: Engine, space: string): AsyncGenerator<Request, SyncHead, Reply> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const head: SyncHead = JSON.parse((yield* request("head"))!);
    if (!space || space !== head.space) throw Error("服务器资料库已更换，请重新连接");
    const cursor = e.syncStart(head);
    for (let rev = cursor.rev + 1; rev <= head.rev; rev++) {
      const batch: SyncBatch = JSON.parse((yield* request("commits/" + rev))!);
      if (batch.base !== rev - 1 || rev === head.rev && batch.id !== head.tip) throw Error("资料库历史不一致");
      yield* transfer(e, batch, false);
      await e.syncApply(batch);
    }
    const outgoing = e.syncPrepare();
    if (!outgoing) return head;
    yield* transfer(e, outgoing, true);
    if ((yield* request("commits", "POST", JSON.stringify(outgoing))) === null) continue;
    await e.syncApply(outgoing);
    return { space, rev: head.rev + 1, tip: outgoing.id };
  }
  throw Error("其他设备正在写入，请稍后重试");
}
