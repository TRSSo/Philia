import type { type as SocketType } from "#connect/common";
import type { Event } from "#protocol/type";
import type { Client } from "../app.js";
export default class Handle implements SocketType.HandleMap {
	client: Client;
	[key: string]: SocketType.HandleMap[string];
	static event: ({
		type: "message";
		scene: "user";
		handle: string;
	} | {
		type: "message";
		scene: "group";
		handle: string;
	} | {
		type: "request";
		scene: "user_add";
		handle: string;
	} | {
		type: "request";
		scene: "group_add";
		handle: string;
	} | {
		type: "request";
		scene: "group_invite";
		handle: string;
	} | {
		type: "notice";
		scene: "user_message_recall";
		handle: string;
	} | {
		type: "notice";
		scene: "group_message_recall";
		handle: string;
	} | {
		type: "notice";
		scene: "user_poke";
		handle: string;
	} | {
		type: "notice";
		scene: "group_poke";
		handle: string;
	} | {
		type: "notice";
		scene: "group_member_add";
		handle: string;
	} | {
		type: "notice";
		scene: "group_member_del";
		handle: string;
	})[];
	constructor(client: Client);
	"message.user"(raw: Event.UserMessage): Promise<void>;
	"message.group"(raw: Event.GroupMessage): Promise<void>;
	"request.user_add"(raw: Event.UserRequest): Promise<void>;
	"request.group_add"(raw: Event.GroupRequest): Promise<void>;
	"request.group_invite"(raw: Event.GroupRequest): Promise<void>;
	"notice.user_message_recall"(raw: Event.UserMessageRecall): Promise<void>;
	"notice.group_message_recall"(raw: Event.GroupMessageRecall): Promise<void>;
	"notice.user_poke"(raw: Event.UserPoke): Promise<void>;
	"notice.group_poke"(raw: Event.GroupPoke): Promise<void>;
	"notice.group_member_add"(raw: Event.GroupMember): Promise<void>;
	"notice.group_member_del"(raw: Event.GroupMember): Promise<void>;
}
