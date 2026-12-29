import schedule from "node-schedule";
import { type Logger } from "#logger";
import type { SubPluginInfo } from "#project/manager/type.js";
import type { API } from "#protocol/type";
import type { Project } from "./app.js";
import type { BaseContext, GlobalContext, PluginKV } from "./context.js";
import { createSqliteKV, SqliteKVStore } from "./kv.js";
import * as type from "./type.js";
export { createSqliteKV, SqliteKVStore };
export type Plugin = type.Plugin & {
	logger: Logger;
};
export interface SubPluginPolicy {
	enabled?: boolean;
	enable_groups?: string[];
	disable_groups?: string[];
	config?: Record<string, unknown>;
}
export interface PluginRuntime {
	dataDir: string;
	pluginConfig: Record<string, unknown>;
	kv: PluginKV;
	controller: AbortController;
	signal: AbortSignal;
	disposers: Set<() => void | Promise<void>>;
	onDispose(fn: () => void | Promise<void>): void;
}
export interface RegisteredSubPlugin {
	id: string;
	key: string;
	plugin: Plugin;
	file?: string;
	enabled: boolean;
	policy: SubPluginPolicy;
}
/** 插件管理器 */
export default class PluginManager {
	project: Project;
	loaded: boolean;
	started: boolean;
	private stopped;
	path: string[];
	ctx: GlobalContext;
	registry: Map<string, RegisteredSubPlugin>;
	policies: Map<string, SubPluginPolicy>;
	private runtimes;
	private runtimeByKey;
	private kvStore?;
	private kvStorePath?;
	command: (type.Command & {
		plugin: Plugin;
	})[];
	middleware: (type.Middleware & {
		plugin: Plugin;
	})[];
	event: (type.Event & {
		plugin: Plugin;
	})[];
	tool: (type.Tool & {
		plugin: Plugin;
	})[];
	schedule: (type.Schedule & {
		job: schedule.Job;
	})[];
	start: (Plugin & {
		start: NonNullable<Plugin["start"]>;
	})[];
	stop: (Plugin & {
		stop: NonNullable<Plugin["stop"]>;
	})[];
	connect: (Plugin & {
		connect: NonNullable<Plugin["connect"]>;
	})[];
	close: (Plugin & {
		close: NonNullable<Plugin["close"]>;
	})[];
	constructor(project: Project, path: string | string[]);
	getDataDir(): string | undefined;
	getPolicyPath(): string | undefined;
	loadPolicies(): Promise<void>;
	savePolicies(): Promise<void>;
	private resolveBaseDir;
	private getKVStore;
	closeKV(): void;
	private createScopedKV;
	private buildGlobalContext;
	private getOrCreateRuntime;
	getPluginRuntime(plugin: type.Plugin): PluginRuntime | undefined;
	getSubPluginPolicy(plugin: type.Plugin): SubPluginPolicy | undefined;
	isPluginAllowedForGroup(plugin: type.Plugin, groupId?: string): boolean;
	private disposePlugin;
	private registerDiscovered;
	private rebuildDispatchTables;
	load(): Promise<void>;
	private readdirWithSource;
	readdir(path: string): Promise<Plugin[]>;
	import(file: string, cacheBustToken?: string): Promise<Plugin[]>;
	listCapabilities(filter?: void | API.CapabilityListReq): API.CapabilityDescriptor[];
	invokeCapability(req: API.CapabilityInvokeReq, botCtx?: BaseContext): Promise<API.CapabilityInvokeRes>;
	listSubPlugins(): SubPluginInfo[];
	setSubPluginEnabled(target: {
		id?: string;
		name?: string;
		enabled: boolean;
	}): Promise<SubPluginInfo[]>;
	updateSubPluginPolicy(target: {
		id?: string;
		name?: string;
	}, patch: SubPluginPolicy): Promise<SubPluginInfo[]>;
	reloadSubPlugins(): Promise<SubPluginInfo[]>;
	makeLogger(logger: Logger, name: string): Logger;
	execSchedule(plugin: Plugin, schedule: type.Schedule): Promise<void>;
	exec<T extends string, U extends Plugin & {
		[_ in T]: (...args: any[]) => unknown;
	}>(error_message: string, name: T, array: U[], ...args: Parameters<U[T]>): Promise<void[]>;
	cancelSchedule(): void;
	execStart(): Promise<void[]>;
	execStop(): Promise<void>;
	execConnect(...args: Parameters<(typeof this.connect)[0]["connect"]>): Promise<void[]>;
	execClose(...args: Parameters<(typeof this.close)[0]["close"]>): Promise<void[]>;
}
