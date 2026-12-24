import { type ClientOptions, WebSocket } from "ws";
import type { Client as PhiliaClient } from "#connect/common";
import type { Logger } from "#logger";
import { createAPI } from "#protocol/common";
import type * as Philia from "#protocol/type";
import * as Convert from "./index.js";
import Protocol from "./protocol.js";
export default class Client {
	logger: Logger;
	philia: PhiliaClient;
	self_id: string | number;
	readonly api: ReturnType<typeof createAPI<Philia.API.API>>;
	readonly handle: Convert.APIConverter;
	readonly event_handle: Convert.EventConverter;
	readonly protocol: Protocol;
	path?: string;
	ws: WebSocket;
	constructor(logger: Logger, philia: PhiliaClient, self_id: string | number, ws: string | WebSocket, opts?: ClientOptions);
	get open(): boolean;
	listener(): void;
	close(): Promise<void>;
	message(event: WebSocket.MessageEvent): Promise<void>;
}
