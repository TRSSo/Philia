import type * as Philia from "#protocol/type";
import type Client from "../impl/client.js";
import type * as OBv11 from "../type/index.js";
/** 事件转换器 */
export declare class OBv11toPhilia {
	client: Client;
	event_map: Map<string, Philia.Event.Request>;
	constructor(client: Client);
	convert(event: OBv11.Event.Event): Promise<Philia.Event.Event>;
	message(data: OBv11.Event.Message): Promise<Philia.Event.Message>;
	message_sent(data: OBv11.Event.Message): Promise<Philia.Event.Message>;
	notice(data: OBv11.Event.Notice): Promise<Philia.Event.GroupMessageRecall | Philia.Event.UserMessageRecall>;
	request(data: OBv11.Event.Request): Promise<Philia.Event.Request>;
	meta_event(data: OBv11.Event.Meta): void;
}
/** Philia 事件转换为 OneBot v11 上报事件。 */
export declare class PhiliaToOBv11 {
	client: Client;
	constructor(client: Client);
	convert(event: Philia.Event.Event): Promise<OBv11.Event.Event>;
	message(event: Philia.Event.Message): Promise<OBv11.Event.Message>;
	message_sent(event: Philia.Event.Message): Promise<OBv11.Event.Message>;
	notice(event: Philia.Event.Notice): Promise<OBv11.Event.Notice>;
	request(event: Philia.Event.Request): Promise<OBv11.Event.Request>;
}
