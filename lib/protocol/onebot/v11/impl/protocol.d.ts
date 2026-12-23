import type * as OBv11 from "../type/index.js";
import type Client from "./client.js";
import { EventConverter } from "./index.js";
export default class Protocol {
	client: Client;
	event: EventConverter;
	constructor(client: Client);
	handle(data: unknown): void | Promise<void>;
	echo(data: OBv11.API.Response): void;
	post(data: OBv11.Event.Event): Promise<void>;
}
