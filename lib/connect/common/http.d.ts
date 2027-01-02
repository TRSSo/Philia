import http from "node:http";
import https from "node:https";
import type { Logger } from "#logger";
import Handle from "./handle.js";
import * as type from "./type.js";
export interface EventSourceBridge {
	subscribe(listener: (event: unknown) => void, resumeFromSeq?: number): () => void;
}
export interface Config {
	/** 监听地址 */
	host?: string;
	/** 监听端口 */
	port?: number;
	/** 基础路径前缀 */
	path?: string;
	/** Bearer 鉴权密钥 */
	access_token?: string;
	/** 请求体最大字节数（默认 32 MiB） */
	maxBodyBytes?: number;
	/** 解压后请求体最大字节数（默认 32 MiB） */
	maxDecompressedBytes?: number;
	/** SSE 心跳间隔毫秒（默认 15000） */
	sseKeepaliveMs?: number;
	/** SSE 事件源桥接 */
	event_source?: EventSourceBridge;
	/** 服务器选项 */
	opts?: http.ServerOptions;
	/** HTTPS 选项 */
	https?: https.ServerOptions;
}
export interface Request extends Omit<type.Request, "id"> {
	req: http.IncomingMessage;
	res: http.ServerResponse;
	reply(code: number, data?: unknown): void;
	async: boolean;
	id: type.Request["id"] | null;
}
export declare function timingSafeTokenEqual(actual: string, expected: string): boolean;
export declare function checkBearerToken(authHeader: string | undefined, queryToken: string | null, expected: string): boolean;
export declare function redactHeaders(headers: http.IncomingHttpHeaders | http.OutgoingHttpHeaders | undefined): Record<string, unknown>;
export declare function redactUrlQuery(rawUrl: string): string;
export default class HTTP {
	config: Config;
	logger: Logger;
	server: http.Server;
	handle: Handle;
	timeout_idle: number;
	private pending;
	private results;
	private sseClients;
	private pathPrefix;
	private maxBodyBytes;
	private maxDecompressedBytes;
	private sseKeepaliveMs;
	private eventSource?;
	headers: {
		"Accept-Encoding": string;
	};
	constructor(config: Config | undefined, logger: Logger, handle: type.HandleMap);
	/** 绑定事件源（例如 EventHandle 提供的 replay 订阅函数） */
	setEventSource(source: EventSourceBridge): void;
	/** 向所有已连接的 SSE 客户端推送事件 */
	pushEvent(event: unknown, seq?: number | string): void;
	start(): Promise<unknown>;
	stop(): Promise<unknown>;
	readPostData(req: http.IncomingMessage): Promise<unknown>;
	private handleSse;
	request(req: http.IncomingMessage, res: http.ServerResponse): Promise<void | http.ServerResponse<http.IncomingMessage>>;
	private wait;
	reply(req: Request, code: type.Reply["code"], data?: unknown): void;
}
export interface HTTPClientOptions {
	url: string;
	access_token?: string;
	headers?: Record<string, string>;
	msgpack?: boolean;
	timeout?: number;
	ssePath?: string;
	fetch?: typeof globalThis.fetch;
}
/** HTTP + SSE RPC 客户端：POST 发送请求，GET /events 接收服务端推送 */
export declare class HTTPClient {
	private baseUrl;
	private accessToken?;
	private baseHeaders;
	private useMsgPack;
	private timeout;
	private ssePath;
	private fetchImpl;
	private sseAbort?;
	lastEventId?: string;
	constructor(opts: HTTPClientOptions);
	private buildHeaders;
	request<T = unknown>(name: string, data?: unknown, opts?: {
		id?: string;
		async?: boolean;
	}): Promise<T>;
	/** 订阅服务端 GET /events SSE 流，解析并回调 receiveEvent */
	subscribeEvents(onEvent: (event: unknown, meta: {
		id?: string;
		event?: string;
	}) => void, opts?: {
		resumeFromSeq?: number;
		signal?: AbortSignal;
	}): Promise<void>;
	close(): void;
}
