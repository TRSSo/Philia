import type { Client, type } from "#connect/common";
import type Manager from "./manager.js";
import type { NoticeItem, NoticeKind, NoticePayload, NoticePriority } from "./type.js";
type HandleFn<T> = type.Handle<T, void | string>;
export interface PublishNoticeOptions {
	id?: string;
	name: string;
	desc: string;
	input?: boolean;
	kind?: NoticeKind;
	payload?: NoticePayload;
	priority?: NoticePriority;
	expiresAt?: number;
	maxAttempts?: number;
	retryOnError?: boolean;
	sensitive?: boolean;
	dismissible?: boolean;
	handle?: HandleFn<any>;
}
interface InternalNoticeRecord extends Omit<NoticeItem, "id"> {
	retryOnError?: boolean;
	handle?: HandleFn<any>;
	expiryTimer?: NodeJS.Timeout;
}
export default class NoticeManager {
	manager: Manager;
	notice_map: Map<string, InternalNoticeRecord>;
	constructor(manager: Manager);
	private broadcast;
	private toPublicItem;
	/**
	 * 发布标准通知（100% 兼容旧版签名与返回值）
	 */
	set(name: string, desc: string, handle?: HandleFn<void>, input?: false): typeof this.notice_map;
	set(name: string, desc: string, handle: HandleFn<string>, input: true): typeof this.notice_map;
	/**
	 * 发布富交互通知（Notice v2：支持二维码、滑块验证码、下拉选项、Schema 表单、重试次数与过期时间），返回通知 ID
	 */
	publish(opts: PublishNoticeOptions): string;
	/** 更新已有通知（如二维码状态变化） */
	update(id: string, patch: Partial<Pick<NoticeItem, "desc" | "payload" | "expiresAt" | "priority">>): boolean;
	/** 主动取消/关闭一条通知 */
	cancel(id: string, message?: string): boolean;
	/** 查询待处理通知数量 */
	count(): number;
	/** 列出所有待处理通知 */
	list(): NoticeItem[];
	/** 处理通知（支持乐观并发 revision、取消操作、以及校验失败保留重试） */
	handle({ id, data, revision, action, }: {
		id: string;
		data?: string;
		revision?: number;
		action?: "submit" | "cancel";
	}, client: Client): void | string | Promise<void | string>;
}
export {};
