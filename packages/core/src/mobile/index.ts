import "./host.js";
import { Engine } from "../engine/engine.js";
import { MemoryMediaStore } from "../media/store.js";
import { mobileDatabase } from "./driver.js";
import { MobileCollection } from "./collection.js";

declare function nativeSql(request: string): string;
let collection: MobileCollection | undefined;

// The only entry point. No dynamic method or source evaluation.
export function dispatch(input: string): string {
  try {
    collection ??= new MobileCollection(Engine.open(mobileDatabase(nativeSql), new MemoryMediaStore()));
    return JSON.stringify(collection.dispatch(JSON.parse(input)));
  } catch (error) {
    return JSON.stringify({ error: error instanceof Error ? error.message : "无法操作本机资料库" });
  }
}
