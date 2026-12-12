import "./host.js";
import { readAnkiPackage } from "@wengu/anki";
import { Engine } from "../engine/engine.js";
import { DeviceMedia } from "./bytes.js";
import { mobileDatabase } from "./driver.js";
import { MobileCollection } from "./collection.js";

declare function nativeSql(request: string): string;
let collection: MobileCollection | undefined;

export async function dispatch(input: string): Promise<string> {
  try {
    if (!collection) {
      const db = mobileDatabase(nativeSql);
      collection = new MobileCollection(Engine.open(db, new DeviceMedia(db), { readPackage: readAnkiPackage }));
    }
    return JSON.stringify(await collection.dispatch(JSON.parse(input)));
  } catch (error) {
    let message = error instanceof Error ? error.message : "无法操作本机资料库";
    if (message.includes("Both collections")) message = "本机和服务器都有内容。请先导出备份，再在主设备导入。";
    return JSON.stringify({ error: message });
  }
}

// JavaScriptCore drains the Promise queue on return to the host. Only one
// command runs at a time and all external I/O is yielded to the native caller.
let result: string | undefined;
export function begin(input: string) {
  result = undefined;
  void dispatch(input).then(value => { result = value; });
}
export function finish() {
  const response = result;
  result = undefined;
  return response;
}
