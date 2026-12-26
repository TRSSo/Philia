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
		scene: "bot_offline";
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
		scene: "user_file_upload";
		handle: string;
	} | {
		type: "notice";
		scene: "group_file_upload";
		handle: string;
	} | {
		type: "notice";
		scene: "group_essence_message_add";
		handle: string;
	} | {
		type: "notice";
		scene: "group_essence_message_del";
		handle: string;
	} | {
		type: "notice";
		scene: "group_member_add";
		handle: string;
	} | {
		type: "notice";
		scene: "group_member_del";
		handle: string;
	} | {
		type: "notice";
		scene: "user_message_reaction_add";
		handle: string;
	} | {
		type: "notice";
		scene: "user_message_reaction_del";
		handle: string;
	} | {
		type: "notice";
		scene: "group_message_reaction_add";
		handle: string;
	} | {
		type: "notice";
		scene: "group_message_reaction_del";
		handle: string;
	} | {
		type: "notice";
		scene: "group_info";
		handle: string;
	} | {
		type: "notice";
		scene: "group_member_info";
		handle: string;
	})[];
	constructor(client: Client);
	private trackSeq;
	"message.user"(raw: Event.UserMessage): Promise<void>;
	"message.group"(raw: Event.GroupMessage): Promise<void>;
	"request.user_add"(raw: Event.UserRequest): Promise<void>;
	"request.group_add"(raw: Event.GroupRequest): Promise<void>;
	"request.group_invite"(raw: Event.GroupRequest): Promise<void>;
	"notice.bot_offline"(raw: Event.BotOffline): Promise<void>;
	"notice.user_message_recall"(raw: Event.UserMessageRecall): Promise<void>;
	"notice.group_message_recall"(raw: Event.GroupMessageRecall): Promise<void>;
	"notice.user_poke"(raw: Event.UserPoke): Promise<void>;
	"notice.group_poke"(raw: Event.GroupPoke): Promise<void>;
	"notice.user_file_upload"(raw: Event.UserFileUpload): Promise<void>;
	"notice.group_file_upload"(raw: Event.GroupFileUpload): Promise<void>;
	"notice.group_essence_message_add"(raw: Event.GroupEssenceMessage): Promise<void>;
	"notice.group_essence_message_del"(raw: Event.GroupEssenceMessage): Promise<void>;
	"notice.group_member_add"(raw: Event.GroupMember): Promise<void>;
	"notice.group_member_del"(raw: Event.GroupMember): Promise<void>;
	"notice.user_message_reaction_add"(raw: Event.UserMessageReaction): Promise<void>;
	"notice.user_message_reaction_del"(raw: Event.UserMessageReaction): Promise<void>;
	"notice.group_message_reaction_add"(raw: Event.GroupMessageReaction): Promise<void>;
	"notice.group_message_reaction_del"(raw: Event.GroupMessageReaction): Promise<void>;
	"notice.group_info"(raw: Event.GroupInfo): Promise<void>;
	"notice.group_member_info"(raw: Event.GroupMemberInfo): Promise<void>;
}
