// The database worker: SQLite (WASM) on OPFS, owned by @wengu/core.
// Only the SAH pool is used. Don't launch the two unrelated OPFS proxy
// workers when a self-hosted server enables cross-origin isolation.
Object.assign(globalThis, { sqlite3ApiConfig: { disable: { vfs: { opfs: true, "opfs-wl": true } } } });
import "@wengu/core/worker";
