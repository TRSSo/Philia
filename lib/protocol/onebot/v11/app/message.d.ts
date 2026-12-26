import type * as Philia from "#protocol/type";
import * as OBv11 from "../type/index.js";
/** 将应用端接收的 OneBot v11 消息段转换为 Philia 数据 */
export declare class OBv11toPhilia {
	/** 消息转换前的内容 */
	before: (string | OBv11.Message.MessageSegment)[];
	/** 转换后的消息 */
	after: Philia.Message.MessageSegment[];
	/** 消息摘要 */
	summary: string;
	constructor(message: OBv11.Message.Message);
	convert(): this;
	private processSegment;
	extend(segment: OBv11.Message.MessageExtend): void;
	_text(text: unknown, markdown?: string): void;
	text(segment: OBv11.Message.Text): void;
	at(segment: OBv11.Message.At): void;
	reply(segment: OBv11.Message.Reply): void;
	private file;
	image(segment: OBv11.Message.Image): void;
	record(segment: OBv11.Message.Record): void;
	video(segment: OBv11.Message.Video): void;
	forward(segment: OBv11.Message.Forward): void;
}
/** Philia 消息转换为 OneBot v11 消息 */
export declare class PhiliaToOBv11 {
	/** 消息转换前的内容 */
	before: (string | Philia.Message.MessageSegment)[];
	/** 转换后的消息 */
	after: OBv11.Message.MessageSegment[];
	/** 消息摘要 */
	summary: string;
	constructor(message: Philia.Message.Message);
	convert(): this;
	_text(text: unknown): void;
	text(segment: Philia.Message.Text): void;
	mention(segment: Philia.Message.Mention): void;
	reply(segment: Philia.Message.Reply): void;
	extend(segment: Philia.Message.Extend): void;
	platform(segment: Philia.Message.Platform): void;
	_file(type: "file" | "image" | "record" | "video", segment: Philia.Message.AFile): void;
	image(segment: Philia.Message.Image): void;
	voice(segment: Philia.Message.Voice): void;
	audio(segment: Philia.Message.Audio): void;
	video(segment: Philia.Message.Video): void;
	file(segment: Philia.Message.File): void;
	forward(segment: Philia.Message.ForwardSegment, depth?: number): void;
	button(): void;
}
