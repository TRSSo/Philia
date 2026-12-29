import fss from "node:fs"
import Path from "node:path"
import { DatabaseSync, type StatementSync } from "node:sqlite"
import type { PluginKV } from "./context.js"

function assertKey(key: string): void {
  if (typeof key !== "string") {
    throw new TypeError("PluginKV key must be a string")
  }
}

/**
 * 基于 Node.js 内置 `node:sqlite` 的单库多命名空间 KV 存储宿主。
 * 采用 `WAL` 日志模式与 `WITHOUT ROWID` 复合主键表 `(plugin_id, key)`，
 * 支持按需延迟打开、子插件命名空间隔离与确定性同步关闭。
 */
export class SqliteKVStore {
  readonly dbPath: string
  private db?: DatabaseSync
  private stmtGet?: StatementSync
  private stmtSet?: StatementSync
  private stmtDelete?: StatementSync
  private stmtHas?: StatementSync
  private stmtKeys?: StatementSync
  private stmtClear?: StatementSync

  constructor(dbPathOrDir: string) {
    this.dbPath =
      dbPathOrDir.endsWith(".sqlite") || dbPathOrDir.endsWith(".db")
        ? Path.resolve(dbPathOrDir)
        : Path.resolve(dbPathOrDir, "kv.sqlite")
  }

  private ensureOpen(createIfMissing: boolean): DatabaseSync | undefined {
    if (this.db) return this.db
    if (!createIfMissing && !fss.existsSync(this.dbPath)) {
      return undefined
    }
    fss.mkdirSync(Path.dirname(this.dbPath), { recursive: true })
    const db = new DatabaseSync(this.dbPath)
    try {
      db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS kv (
          plugin_id TEXT NOT NULL,
          key TEXT NOT NULL,
          value TEXT NOT NULL,
          PRIMARY KEY (plugin_id, key)
        ) WITHOUT ROWID;
      `)
      this.stmtGet = db.prepare("SELECT value FROM kv WHERE plugin_id = ? AND key = ?")
      this.stmtSet = db.prepare(
        "INSERT INTO kv (plugin_id, key, value) VALUES (?, ?, ?) ON CONFLICT(plugin_id, key) DO UPDATE SET value = excluded.value",
      )
      this.stmtDelete = db.prepare("DELETE FROM kv WHERE plugin_id = ? AND key = ?")
      this.stmtHas = db.prepare("SELECT 1 AS ok FROM kv WHERE plugin_id = ? AND key = ? LIMIT 1")
      this.stmtKeys = db.prepare("SELECT key FROM kv WHERE plugin_id = ? ORDER BY key ASC")
      this.stmtClear = db.prepare("DELETE FROM kv WHERE plugin_id = ?")
      this.db = db
      return db
    } catch (err) {
      try {
        db.close()
      } catch {}
      throw err
    }
  }

  getSync<T = unknown>(pluginId: string, key: string): T | undefined {
    assertKey(key)
    if (!this.ensureOpen(false)) return undefined
    const row = this.stmtGet?.get(pluginId, key) as { value: string } | undefined
    if (!row) return undefined
    return JSON.parse(row.value) as T
  }

  setSync<T = unknown>(pluginId: string, key: string, value: T): void {
    assertKey(key)
    if (value === undefined) {
      this.deleteSync(pluginId, key)
      return
    }
    const encoded = JSON.stringify(value)
    if (encoded === undefined) {
      throw new TypeError("PluginKV value must be JSON-serializable")
    }
    this.ensureOpen(true)
    this.stmtSet?.run(pluginId, key, encoded)
  }

  deleteSync(pluginId: string, key: string): boolean {
    assertKey(key)
    if (!this.ensureOpen(false)) return false
    const res = this.stmtDelete?.run(pluginId, key)
    return Number(res?.changes ?? 0) > 0
  }

  hasSync(pluginId: string, key: string): boolean {
    assertKey(key)
    if (!this.ensureOpen(false)) return false
    return this.stmtHas?.get(pluginId, key) !== undefined
  }

  keysSync(pluginId: string): string[] {
    if (!this.ensureOpen(false)) return []
    const rows = (this.stmtKeys?.all(pluginId) ?? []) as { key: string }[]
    return rows.map(row => row.key)
  }

  clearSync(pluginId: string): void {
    if (!this.ensureOpen(false)) return
    this.stmtClear?.run(pluginId)
  }

  namespace(pluginId: string): PluginKV {
    return {
      get: async <T = unknown>(key: string) => this.getSync<T>(pluginId, key),
      set: async <T = unknown>(key: string, value: T) => this.setSync<T>(pluginId, key, value),
      delete: async (key: string) => this.deleteSync(pluginId, key),
      has: async (key: string) => this.hasSync(pluginId, key),
      keys: async () => this.keysSync(pluginId),
      clear: async () => this.clearSync(pluginId),
    }
  }

  close(): void {
    const db = this.db
    this.db = undefined
    this.stmtGet = undefined
    this.stmtSet = undefined
    this.stmtDelete = undefined
    this.stmtHas = undefined
    this.stmtKeys = undefined
    this.stmtClear = undefined
    if (db) {
      db.close()
    }
  }
}

export function createSqliteKV(
  dbPathOrDir: string,
  pluginId = "default",
): PluginKV & { close(): void } {
  const store = new SqliteKVStore(dbPathOrDir)
  const scoped = store.namespace(pluginId)
  return {
    ...scoped,
    close: () => store.close(),
  }
}
