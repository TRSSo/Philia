import type * as Philia from "#protocol/type";
import { PhiliaToOBv11 } from "../convert/event.js";
import type * as OBv11 from "../type/index.js";
type API = Philia.API.API;
/** Core bridge used by a OneBot application transport.
 *
 * The transport is deliberately kept outside this class: a WebSocket or HTTP
 * adapter can dispatch actions here and publish converted Philia events back
 * to the application without reusing the implementation-side action channel.
 */
export default class Bridge {
	readonly api: API;
	private readonly client;
	readonly events: PhiliaToOBv11;
	constructor(api: API, client: ConstructorParameters<typeof PhiliaToOBv11>[0]);
	dispatch(action: string, params?: Record<string, unknown>): Promise<void | Philia.Contact.Group[] | Philia.Contact.User[] | Philia.Message.RSendMsg | Philia.Contact.Self | Philia.Event.Message>;
	publish(event: Philia.Event.Event): Promise<OBv11.Event.Event>;
}
export {};
