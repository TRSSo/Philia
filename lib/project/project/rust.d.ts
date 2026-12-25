import child_process from "node:child_process";
import type { Logger } from "#logger";
import { type PhiliaJsonSchema, type TSchema } from "../schema/index.js";
import * as Common from "./common.js";
import * as Philia from "./philia.js";
export type PluginKind = "app" | "impl";
export type PluginRuntime = "typescript" | "rust";
export type CargoProfile = "release" | "debug";
export type TemplateMirror = "github" | "gitee" | "gitlab" | "gitcode";
export declare const TEMPLATE_MIRRORS: Record<TemplateMirror, string>;
export interface PluginManifest {
	name?: string;
	display_name?: string;
	desc?: string;
	description?: string;
	runtime?: "typescript" | "ts" | "node" | "javascript" | "rust" | "rs" | "binary";
	type?: string;
	role?: string;
	kind?: string;
	bin?: string;
	args?: string[];
	profile?: CargoProfile;
	build?: string;
	/** 可选：内联 JSON Schema Draft 2020-12 对象或相对于插件目录的 schema 文件路径（如 schema.json） */
	schema?: PhiliaJsonSchema | string;
}
export interface CargoTomlInfo {
	packageName?: string;
	version?: string;
	description?: string;
	defaultRun?: string;
	bins: {
		name: string;
		path?: string;
	}[];
	metadata: PluginManifest;
}
export interface DiscoveredPlugin {
	name: string;
	dir: string;
	sourceDir: string;
	runtime: PluginRuntime;
	kinds: PluginKind[];
	built: boolean;
	hasCargo: boolean;
	packageName?: string;
	description?: string;
	binaryPath?: string;
	expectedBinName?: string;
	entryFiles?: Partial<Record<PluginKind, string>>;
	sourceFiles?: Partial<Record<PluginKind, string>>;
	manifest?: PluginManifest;
}
export interface RustProjectConfig extends Common.IConfig {
	plugin?: string;
	command?: {
		prefix: string;
		split: string;
	};
}
/** 按空白与引号拆分命令字符串（保留 Windows 路径中的反斜杠） */
export declare function splitCommandArgs(raw: string): string[];
/** 在 Windows 上将常见包管理器/编辑器无后缀命令解析为 `.cmd` 包装脚本 */
export declare function resolvePlatformCommand(cmd: string, platform?: NodeJS.Platform): string;
/** 解析 Cargo.toml 中的 `[package]`、`[[bin]]` 与 `[package.metadata.philia]` */
export declare function parseCargoToml(content: string): CargoTomlInfo;
export declare function normalizeKinds(raw?: string): PluginKind[];
/** 读取插件目录下的清单配置（支持 `philia.yml` / `philia.yaml` / `philia.json` / `package.json#philia`） */
export declare function loadPluginManifest(pluginDir: string): Promise<PluginManifest | undefined>;
/** 保存插件清单到 `philia.yml` */
export declare function savePluginManifest(pluginDir: string, manifest: PluginManifest): Promise<void>;
/** 解析 Rust 插件可执行文件路径 */
export declare function resolveRustBinary(pluginDir: string, pluginName: string, cargo?: CargoTomlInfo, manifest?: PluginManifest): Promise<{
	binaryPath?: string;
	expectedBinName: string;
}>;
/** 获取默认插件扫描目录列表（同时支持 `plugin/` 与 `plugins/`） */
export declare function getDefaultPluginDirs(rootDir?: string): string[];
/** 扫描指定目录列表下的全部 TypeScript 与 Rust 二进制插件项目 */
export declare function discoverPlugins(pluginDirs?: string[]): Promise<DiscoveredPlugin[]>;
/** 构建 TypeScript 或 Rust 插件项目 */
export declare function buildPlugin(plugin: DiscoveredPlugin, logger?: Logger, opts?: {
	profile?: CargoProfile;
}): Promise<DiscoveredPlugin>;
/** 校验 TypeScript 或 Rust 插件项目可用性 */
export declare function checkPlugin(plugin: DiscoveredPlugin, logger?: Logger): Promise<{
	ok: boolean;
	detail: string;
}>;
/** 从官方模板仓库克隆 TypeScript 或 Rust 插件项目 */
export declare function clonePluginTemplate(targetDir: string, opts: {
	runtime: PluginRuntime;
	mirror?: TemplateMirror;
	branch?: string;
	logger?: Logger;
}): Promise<void>;
/** 在本地初始化一个与 `philia-rs` 兼容的 Rust 二进制插件脚手架工程 */
export declare function scaffoldRustPlugin(targetDir: string, opts?: {
	name?: string;
	philiaRsPath?: string;
	philiaRsGit?: string;
}): Promise<void>;
/** 在本地初始化一个 TypeScript 插件脚手架工程 */
export declare function scaffoldTsPlugin(targetDir: string, opts?: {
	name?: string;
}): Promise<void>;
/**
 * 将 TUI 生成的 Socket Client 工作区项目简写（如 `Impl/NapCat`）转换为跨 TS/RS 兼容的路径
 */
export declare function normalizeSocketClientPaths(philiaCfg: Philia.IConfig, projectDir?: string): Philia.IConfig;
export declare function buildRustPluginConfigSchema(name: string, kind: PluginKind, plugin?: DiscoveredPlugin): TSchema;
/** 托管运行于 `plugin/` 或 `plugins/` 目录下的 Rust 二进制插件项目 */
export declare class RustBinaryProject extends Common.Project {
	static pluginInfo: DiscoveredPlugin;
	static pluginKind: PluginKind;
	static readonly isRustBinary = true;
	config: RustProjectConfig;
	plugin: DiscoveredPlugin;
	kind: PluginKind;
	child?: child_process.ChildProcess;
	autoExitOnChildStop: boolean;
	startupCheckMs: number;
	stopTimeoutMs: number;
	stopping: boolean;
	constructor(config: RustProjectConfig, plugin?: DiscoveredPlugin, kind?: PluginKind);
	static getConfigSchema(name?: string): TSchema;
	static createClass(plugin: DiscoveredPlugin, kind: PluginKind): {
		new (config: RustProjectConfig, plugin?: DiscoveredPlugin, kind?: PluginKind): {
			config: RustProjectConfig;
			plugin: DiscoveredPlugin;
			kind: PluginKind;
			child?: child_process.ChildProcess;
			autoExitOnChildStop: boolean;
			startupCheckMs: number;
			stopTimeoutMs: number;
			stopping: boolean;
			verifyConfig(): void;
			ensureBinary(): Promise<string>;
			resolveArgs(projectDir: string, configPath: string): string[];
			start(): Promise<void>;
			stop(): Promise<void>;
			logger: Logger;
			manager: import("../manager/manager.js").default;
			verifyPhiliaConfig(): void;
		};
		configSchema?: TSchema;
		requiresPhilia: boolean;
		readonly isRustBinary: true;
		createClass(plugin: DiscoveredPlugin, kind: PluginKind): /*elided*/ any;
		pluginInfo: DiscoveredPlugin;
		pluginKind: PluginKind;
		getConfigSchema(name?: string): TSchema;
		createConfig(name: Common.IConfig["name"]): Promise<RustProjectConfig>;
	};
	static createConfig(name: Common.IConfig["name"]): Promise<RustProjectConfig>;
	verifyConfig(): void;
	ensureBinary(): Promise<string>;
	resolveArgs(projectDir: string, configPath: string): string[];
	start(): Promise<void>;
	stop(): Promise<void>;
}
