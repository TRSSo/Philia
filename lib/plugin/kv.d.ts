import type { PluginKV } from "./context.js";
/**
 * 基于 Node.js 内置 `node:sqlite` 的单库多命名空间 KV 存储宿主。
 * 采用 `WAL` 日志模式与 `WITHOUT ROWID` 复合主键表 `(plugin_id, key)`，
 * 支持按需延迟打开、子插件命名空间隔离与确定性同步关闭。
 */
export declare class SqliteKVStore {
	readonly dbPath: string;
	private db?;
	private stmtGet?;
	private stmtSet?;
	private stmtDelete?;
	private stmtHas?;
	private stmtKeys?;
	private stmtClear?;
	constructor(dbPathOrDir: string);
	private ensureOpen;
	getSync<T = unknown>(pluginId: string, key: string): T | undefined;
	setSync<T = unknown>(pluginId: string, key: string, value: T): void;
	deleteSync(pluginId: string, key: string): boolean;
	hasSync(pluginId: string, key: string): boolean;
	keysSync(pluginId: string): string[];
	clearSync(pluginId: string): void;
	namespace(pluginId: string): PluginKV;
	close(): void;
}
export declare function createSqliteKV(dbPathOrDir: string, pluginId?: string): PluginKV & {
	close(): void;
};
