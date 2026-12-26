import { Project } from "../plugin/app.js";
import type { PermissionConfig } from "../plugin/context.js";
import type { Plugin as PluginDef } from "../plugin/type.js";
import type { Message } from "../protocol/type/index.js";
export interface RecordedMessage {
	target: unknown;
	message: Message.Message;
	raw: Record<string, unknown>;
}
export interface RecordedApiCall {
	type: string;
	params: Record<string, unknown>;
}
export interface TestHostOptions {
	selfId?: string;
	selfName?: string;
	dataDir?: string;
	commandPrefix?: string;
	commandSplit?: string;
	permission?: PermissionConfig;
	apiHandler?: (type: string, params: Record<string, unknown>) => Promise<unknown> | unknown;
}
export interface TestHost {
	project: Project;
	dataDir: string;
	sentMessages: RecordedMessage[];
	apiCalls: RecordedApiCall[];
	sendMessage(input: {
		text?: string;
		message?: Message.MessageSegment[];
		userId?: string;
		userName?: string;
		groupId?: string;
		groupName?: string;
		role?: "owner" | "admin" | "member";
		messageId?: string;
	}): Promise<unknown>;
	sendNotice(notice: Record<string, unknown>): Promise<unknown>;
	sendRequest(request: Record<string, unknown>): Promise<unknown>;
	waitForHook(timeoutMs?: number): Promise<void>;
	cleanup(): Promise<void>;
	[Symbol.asyncDispose](): Promise<void>;
}
export declare function createTestHost(plugins: PluginDef | PluginDef[], opts?: TestHostOptions): Promise<TestHost>;
