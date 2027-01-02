import { Socket } from "node:net";
import type { Logger } from "#logger";
import { Client as AClient, type type } from "../common/index.js";
export declare const MAX_HANDSHAKE_FRAME_BYTES: number;
export declare const MAX_FRAME_BYTES: number;
export interface ClientOptions extends type.Options {
	socket?: Socket | ConstructorParameters<typeof Socket>[0];
	requireRemoteAuth?: boolean;
}
export default class Client extends AClient {
	event: Socket;
	private chunks;
	private chunkBytes;
	buffer_split?: Buffer;
	private lastDecodedBytes;
	private backpressured;
	private maxHandshakeBytes;
	private maxFrameBytes;
	private handshakeDone;
	constructor(logger: Logger, handle: type.HandleMap, opts?: ClientOptions);
	private currentMaxFrameBytes;
	private assertBufferedWithinLimit;
	private pushChunk;
	private peekHeader;
	private consumeBytes;
	connectOpen(path: string): void;
	onclose(info?: string): void;
	listener: {
		[key: string]: (...args: any[]) => void;
	};
	getMetaInfo(): Promise<type.MetaInfo>;
	protected drainHandshake(): void;
	forceClose: () => void;
	protected abortTransport(): void;
	close(): Promise<void>;
	decode_empty: symbol;
	decode(): typeof this.decode_empty | ReturnType<typeof this.encoder.decode>;
	write(data: Buffer): boolean;
	receive(buffer?: Buffer): void;
}
