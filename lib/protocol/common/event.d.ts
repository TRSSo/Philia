import type { Client } from "#connect/common";
import type * as Philia from "#project/project/philia.js";
import type { Event } from "#protocol/type";
import CapabilityBroker from "./capability.js";
type HandleMap = Omit<Event.Handle, "type" | "scene"> & {
	client: Client;
};
/**
 * 兼容跨语言（如 philia-rs）事件载荷差异：
 * - 群事件 `member` 字段合并至 `user`，并确保群事件 `user.card` 始终为字符串
 * - 字符串型时间戳规范化为数值秒
 * - 消息事件缺失可选 `summary` 时从 `text` 消息段合成摘要
 * - 消息回应通知 `reaction` 映射至 `data`、`mid` 映射至 `message_id`，并补齐默认 `type: "face"`
 * - 文件上传通知 `file` 补齐 `type: "file"`
 */
export declare function normalizeEvent<T extends Event.Event>(event: T): T;
export default class EventHandle {
	static readonly BUFFER_SIZE = 256;
	philia: Philia.Project;
	handles: Map<string, HandleMap[]>;
	seq: number;
	buffer: Event.Event[];
	capability: CapabilityBroker;
	constructor(philia: Philia.Project);
	private normalizeValue;
	getList(client: Client): Event.Handle[];
	private dispatchToHandle;
	/**
	 * 点对点分发合成沙盒事件（不递增 seq、不写入回放缓冲区、不广播给其他客户端）
	 */
	dispatchSynthetic(targetClient: Client, event: Event.Message): number;
	private replayFromSeq;
	receive(event: Event.Handle | Event.Handle[], client: Client, resumeFromSeq?: number): Event.Handle[];
	unreceive(event: Event.Handle | Event.Handle[], client: Client): Event.Handle[];
	handle(event: Event.Event): void;
}
export {};
