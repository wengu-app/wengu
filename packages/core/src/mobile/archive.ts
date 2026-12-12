import { encode, decode } from "./bytes.js";
import { statements } from "./driver.js";

// The APKG codec expects the same small sql.js interface as the Web worker.
// Its private connection is never the live collection. All SQL is generated
// by the codec, and bound input never becomes part of the SQL string.
declare function nativeArchive(request: string): string;
function call(op: string, sql = "", params: unknown[] = []) {
  const value = JSON.parse(nativeArchive(JSON.stringify([op, sql, params])));
  if (value.error) throw Error(value.error);
  return value;
}
class Database {
  constructor(bytes?: Uint8Array) { call("open", bytes ? encode(bytes) : ""); }
  exec(script: string) {
    return statements(script).map(sql => {
      const rows = call("values", sql) as unknown[][];
      return { values: rows.map(row => row.map(v =>
        v && typeof v === "object" && "blob" in v ? decode(String(v.blob)) : v)) };
    });
  }
  run(sql: string, params: unknown[] = []) { call("run", sql, params); return this; }
  prepare(sql: string) {
    return { run: (params: unknown[]): Database => this.run(sql, params), free: () => true };
  }
  export() { return decode(call("bytes").data); }
  close() { call("close"); }
}
export default async function nativeSQLite() { return { Database }; }
