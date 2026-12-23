import type * as Philia from "#protocol/type";
import type * as OBv11 from "../type/index.js";
import type Client from "./client.js";
interface Request {
	action: string;
	params?: Record<string, unknown>;
	echo?: unknown;
}
/** OneBot v11 应用端 WebSocket 协议 */
export default class Protocol {
	client: Client;
	constructor(client: Client);
	handle(data: unknown): Promise<void> | undefined;
	action(data: Request): Promise<void>;
	publish(event: Philia.Event.Event): OBv11.Event.Event;
	post(data: OBv11.Event.Event): void;
}
export {};
