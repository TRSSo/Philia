import type * as Philia from "#protocol/type";
import type * as OBv11 from "../type/index.js";
/** 将应用端 Philia 事件转换为 OneBot v11 上报事件 */
export declare class EventConverter {
	readonly self_id: string | number;
	constructor(self_id: string | number);
	convert(event: Philia.Event.Event): OBv11.Event.Event;
	message(event: Philia.Event.Message): OBv11.Event.Message;
	notice(event: Philia.Event.Notice): OBv11.Event.Notice;
	request(event: Philia.Event.Request): OBv11.Event.Request;
}
