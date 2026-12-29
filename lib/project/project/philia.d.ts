import { type Client, type } from "#connect/common";
import type HTTPClient from "#connect/common/http.js";
import type { Config as HTTPConfig } from "#connect/common/http.js";
import * as Socket from "#connect/socket";
import * as WebSocket from "#connect/websocket";
import { type Logger } from "#logger";
import type { type as ManagerType } from "../manager/index.js";
import { type PhiliaOptionItem } from "../schema/index.js";
export interface IConfig {
	name: string;
	type: "Socket" | "WebSocket";
	role: "Server" | "Client";
	path?: string | string[] | number;
	opts?: type.Options;
	logger?: ManagerType.LoggerConfig;
	http?: HTTPConfig;
}
export declare class Project {
	config: IConfig;
	handles: type.HandleMap;
	logger: Logger;
	server?: Socket.Server | WebSocket.Server;
	clients: Set<Client>;
	http?: HTTPClient;
	metrics: {
		rxFrames: number;
		txFrames: number;
		inboundEvents: number;
		apiCalls: number;
	};
	packetObservers: Set<type.FrameObserver>;
	private startup?;
	private shutdown?;
	constructor(config: IConfig, handles?: type.HandleMap);
	static getClientProject(connect_type: "Impl" | "App"): Promise<[string, string][]>;
	/**
	 * 解析 Socket Client 目标地址，兼容：
	 * - `tcp://host:port`
	 * - `unix:///abs/or/rel/path`（显式文件系统 Unix Domain Socket）
	 * - `file:///abs/or/rel/path`（含 Windows `file:///C:/...`）
	 * - 显式 Windows 命名管道（`\\?\pipe\...`、`\\.\pipe\...`）与 Linux 抽象套接字（`\0...`）
	 * - 相对当前项目目录路径（`./...`、`../...`）或绝对路径
	 * - TUI 工作区项目简写（如 `Impl/NapCat`）
	 */
	static resolveSocketClientPath(rawPath: string): any;
	static getConfigSchema(connect_type?: "Impl" | "App", role?: IConfig["role"]): import("typebox").TObject<{
		name: import("typebox").TString;
		type: import("typebox").TUnion<[import("typebox").TLiteral<"Socket">, import("typebox").TLiteral<"WebSocket">]>;
		role: import("typebox").TUnion<[import("typebox").TLiteral<"Server">, import("typebox").TLiteral<"Client">]>;
		path: import("typebox").TOptional<import("typebox").TUnion<[import("typebox").TString, import("typebox").TInteger, import("typebox").TArray<import("typebox").TString>]>>;
		http: import("typebox").TOptional<import("typebox").TObject<{
			port: import("typebox").TInteger;
			path: import("typebox").TOptional<import("typebox").TString>;
			access_token: import("typebox").TOptional<import("typebox").TString>;
		}>>;
		opts: import("typebox").TOptional<import("typebox").TRecord<"^[\\s\\S]*$", import("typebox").TAny>>;
		logger: import("typebox").TOptional<import("typebox").TObject<{
			level: import("typebox").TOptional<import("typebox").TUnion<[import("typebox").TLiteral<"ALL">, import("typebox").TLiteral<"TRACE">, import("typebox").TLiteral<"DEBUG">, import("typebox").TLiteral<"INFO">, import("typebox").TLiteral<"WARN">, import("typebox").TLiteral<"ERROR">, import("typebox").TLiteral<"FATAL">, import("typebox").TLiteral<"MARK">, import("typebox").TLiteral<"OFF">]>>;
		}>>;
	}>;
	static resolveDynamicSource(sourceName: string): Promise<PhiliaOptionItem[]>;
	static createConfig(connect_type: "Impl" | "App", role?: IConfig["role"]): Promise<IConfig>;
	verifyConfig(): void;
	httpStart(): Promise<void>;
	start(): Promise<PromiseSettledResult<void>[] | Socket.Server | WebSocket.Server>;
	private startProject;
	private buildTransportOpts;
	private startTransport;
	stop(): Promise<unknown>;
	private stopProject;
	private closeTransports;
}
