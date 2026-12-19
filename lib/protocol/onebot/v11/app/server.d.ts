import type { WebSocket } from "ws";
import type * as Philia from "#protocol/type";
import type Bridge from "./bridge.js";
/** Minimal JSON WebSocket transport for the OneBot application side. */
export default class Server {
	readonly bridge: Bridge;
	constructor(bridge: Bridge);
	attach(ws: WebSocket): WebSocket;
	message(ws: WebSocket, input: string): Promise<void>;
	publish(ws: WebSocket, event: Philia.Event.Event): Promise<void>;
}
