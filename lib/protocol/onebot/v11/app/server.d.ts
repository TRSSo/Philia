import type { IncomingMessage } from "node:http";
import { type WebSocket, WebSocketServer } from "ws";
import type { Client as PhiliaClient } from "#connect/common";
import type { Logger } from "#logger";
import type * as Philia from "#protocol/type";
import Client from "./client.js";
export default class Server {
	logger: Logger;
	philia: PhiliaClient;
	self_id: string | number;
	readonly wss: WebSocketServer;
	readonly clients: Set<Client>;
	constructor(logger: Logger, philia: PhiliaClient, self_id: string | number, path: number, opts?: ConstructorParameters<typeof WebSocketServer>[0] & {
		access_token?: string;
	});
	connected(ws: WebSocket, _request: IncomingMessage): Client;
	publish(event: Philia.Event.Event): Promise<import("../type/event.js").Event[]>;
	close(): Promise<void>;
}
