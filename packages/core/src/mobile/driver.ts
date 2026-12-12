import type { SqlDatabase, SqlParams, SqlValue } from "../db/driver.js";

// The same synchronous SQL contract used by Engine in the browser worker.
// Only trusted, parameter-free migration scripts go through the statement splitter.
// User text always travels separately as bound values.
export function statements(script: string): string[] {
  const result: string[] = [];
  let start = 0;
  for (const m of script.matchAll(/--[^\n]*|'(?:''|[^'])*'|"(?:""|[^"])*"|;/g)) {
    if (m[0] !== ";") continue;
    const part = script.slice(start, m.index + 1);
    const sql = part.replace(/^\s*(?:--[^\n]*\s*)*/, "");
    if (/^CREATE\s+TRIGGER\b/i.test(sql) && !/\bEND\s*;$/i.test(sql)) continue;
    result.push(part);
    start = m.index + 1;
  }
  if (script.slice(start).trim()) result.push(script.slice(start));
  return result;
}

export function mobileDatabase(bridge: (request: string) => string): SqlDatabase {
  let depth = 0;
  let deadline = Infinity;
  function call<T>(op: string, sql: string, args: SqlParams = []): T {
    if (Date.now() > deadline && op !== "exec") throw new Error("QueryTimeout");
    if (args.some(x => typeof x === "bigint" || x instanceof Uint8Array)) throw new Error("Unsupported SQL parameter");
    const result = JSON.parse(bridge(JSON.stringify([op, sql, args])));
    if (result.error) throw new Error(result.error);
    return result;
  }
  return {
    exec(sql) { for (const s of statements(sql)) call("exec", s); },
    run(sql, p) { return call("run", sql, p); },
    all<T>(sql: string, p?: SqlParams) { return call<T[]>("all", sql, p); },
    get<T>(sql: string, p?: SqlParams) { return call<T[]>("all", sql, p)[0]; },
    values(sql, p) { return call<SqlValue[][]>("values", sql, p); },
    value(sql, p) { return this.values(sql, p)[0]?.[0]; },
    transaction(fn) {
      const key = "wg" + depth++;
      try {
        this.exec("SAVEPOINT " + key);
        try {
          const result = fn();
          this.exec("RELEASE " + key);
          return result;
        } catch (error) {
          this.exec("ROLLBACK TO " + key);
          this.exec("RELEASE " + key);
          throw error;
        }
      } finally { depth--; }
    },
    withTimeLimit(ms, fn) {
      const previous = deadline;
      deadline = Math.min(deadline, Date.now() + ms);
      try { return fn(); } finally { deadline = previous; }
    },
    close() { /* Owned by the native host. */ },
    exportBytes() { throw new Error("Use the native file API for backups"); },
  };
}
