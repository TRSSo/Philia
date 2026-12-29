import { Type } from "typebox";
import type { Client } from "#connect/common";
import * as Common from "#project/project/common.js";
import * as Philia from "#project/project/philia.js";
import type { BaseContext, PermissionConfig } from "./context.js";
import { EventHandle } from "./event.js";
import PluginManager from "./manager.js";
export interface IConfig extends Common.IConfig {
	/** 命令插件配置 */
	command: {
		/** 命令前缀 */
		prefix: string;
		/** 命令参数分隔符 */
		split: string;
	};
	/** 数据目录（用于 data/plugins.yml 和插件 KV 存储） */
	dataDir?: string;
	/** 权限等级配置 */
	permission?: PermissionConfig;
}
export declare class Project extends Common.Project {
	config: IConfig;
	philia: Philia.Project;
	plugin: PluginManager;
	event: EventHandle;
	ctx_map: Map<Client, BaseContext>;
	last_seq_map: Map<string, number>;
	private remote_boot_map;
	getPeerKey(client: Client): string;
	getLastSeq(client: Client): number;
	setLastSeq(client: Client, seq: number): void;
	/**
	 * 创建应用端插件项目
	 * @param config 项目配置
	 * @param path 插件文件夹
	 */
	constructor(config: IConfig, path: string | string[]);
	static getConfigSchema(name?: string): Type.TObject<{
		id: Type.TString;
		name: Type.TString;
		command: Type.TObject<{
			prefix: Type.TString;
			split: Type.TString;
		}>;
		philia: Type.TObject<{
			name: Type.TString;
			type: Type.TUnion<[Type.TLiteral<"Socket">, Type.TLiteral<"WebSocket">]>;
			role: Type.TUnion<[Type.TLiteral<"Server">, Type.TLiteral<"Client">]>;
			path: Type.TOptional<Type.TUnion<[Type.TString, Type.TInteger, Type.TArray<Type.TString>]>>;
			http: Type.TOptional<Type.TObject<{
				port: Type.TInteger;
				path: Type.TOptional<Type.TString>;
				access_token: Type.TOptional<Type.TString>;
			}>>;
			opts: Type.TOptional<Type.TRecord<"^[\\s\\S]*$", Type.TAny>>;
			logger: Type.TOptional<Type.TObject<{
				level: Type.TOptional<Type.TUnion<[Type.TLiteral<"ALL">, Type.TLiteral<"TRACE">, Type.TLiteral<"DEBUG">, Type.TLiteral<"INFO">, Type.TLiteral<"WARN">, Type.TLiteral<"ERROR">, Type.TLiteral<"FATAL">, Type.TLiteral<"MARK">, Type.TLiteral<"OFF">]>>;
			}>>;
		}>;
		logger: Type.TOptional<Type.TObject<{
			level: Type.TOptional<Type.TUnion<[Type.TLiteral<"ALL">, Type.TLiteral<"TRACE">, Type.TLiteral<"DEBUG">, Type.TLiteral<"INFO">, Type.TLiteral<"WARN">, Type.TLiteral<"ERROR">, Type.TLiteral<"FATAL">, Type.TLiteral<"MARK">, Type.TLiteral<"OFF">]>>;
		}>>;
	}>;
	static createConfig(name: IConfig["name"]): Promise<IConfig>;
	verifyConfig(): void;
	start(): Promise<void>;
	stop(): Promise<void>;
	syncCapabilities(targetClient?: Client): Promise<void>;
	connect(client: Client): Promise<void>;
	close(client: Client): void | Promise<void[]>;
}
