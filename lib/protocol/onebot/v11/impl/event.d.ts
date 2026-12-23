import type * as Philia from "#protocol/type";
import type * as OBv11 from "../type/index.js";
import type Client from "./client.js";
/** 事件转换器 */
export declare class EventConverter {
	client: Client;
	event_map: Map<string, Philia.Event.Request>;
	constructor(client: Client);
	convert(event: OBv11.Event.Event): Promise<Philia.Event.Event>;
	message(data: OBv11.Event.Message): Promise<Philia.Event.Message>;
	message_sent(data: OBv11.Event.Message): Promise<Philia.Event.Message>;
	notice(data: OBv11.Event.Notice): Promise<Philia.Event.GroupMessageRecall | Philia.Event.UserMessageRecall>;
	request(data: OBv11.Event.Request): Promise<Philia.Event.Request>;
	meta_event(data: OBv11.Event.Meta): {
		raw: OBv11.Event.LifecycleMeta;
		id: string;
		time: number;
		type: string;
		scene: string;
		reason: string;
	} | undefined;
}
