import { describe, expect, it } from "vitest";

import { engineAt } from "./helpers.js";

describe("SqliteWasmDatabase.transaction", () => {
  it("reports the error that failed a transaction SQLite has already rolled back", async () => {
    const { engine } = await engineAt();
    const db = engine.db;
    expect(() =>
      db.transaction(() => {
        db.exec("ROLLBACK");
        throw new Error("original failure");
      }),
    ).toThrow("original failure");
    expect(db.transaction(() => db.value("SELECT 1"))).toBe(1);
  });
});
