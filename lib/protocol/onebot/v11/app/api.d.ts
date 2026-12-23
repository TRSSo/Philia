import type * as OBv11 from "../type/index.js";
import type Client from "./client.js";
type IAPI = OBv11.API.IAPI;
/** 将应用端 OneBot 动作转换为实现端 Philia API 调用 */
export declare class APIConverter implements OBv11.API.API {
	readonly client: Client;
	constructor(client: Client);
	private unsupported;
	get_version_info(): Promise<{
		app_name: string;
		app_version: string;
		app_full_name: string;
		protocol_version: string;
	}>;
	get_login_info(): Promise<{
		user_id: number;
		nickname: string;
		avatar?: string | undefined;
	}>;
	set_qq_profile({ nickname, personal_note }: IAPI["set_qq_profile"]["request"]): Promise<void>;
	set_qq_avatar({ file }: IAPI["set_qq_avatar"]["request"]): Promise<void>;
	get_stranger_info({ user_id, no_cache }: IAPI["get_stranger_info"]["request"]): Promise<{
		user_id: number;
		nickname: string;
		avatar?: string;
		remark?: string;
		sex: "male" | "female" | "unknown";
		age: number;
		qid: string;
		level: number;
		login_days: number;
	}>;
	get_group_info({ group_id, no_cache }: IAPI["get_group_info"]["request"]): Promise<{
		group_id: number;
		group_name: string;
		avatar?: string;
		group_memo: string;
		group_create_time: number;
		group_level: number;
		member_count: number;
		max_member_count: number;
	}>;
	get_group_member_info({ group_id, user_id, no_cache, }: IAPI["get_group_member_info"]["request"]): Promise<{
		user_id: number;
		nickname: string;
		avatar?: string;
		card: string;
		sex: "male" | "female" | "unknown";
		age: number;
		join_time: number;
		last_sent_time: number;
		level: number;
		role: "owner" | "admin" | "member";
		unfriendly: boolean;
		title: string;
		title_expire_time: number;
		card_changeable: boolean;
		shut_up_timestamp: number;
		group_id: number;
	}>;
	set_friend_remark({ user_id, remark }: IAPI["set_friend_remark"]["request"]): Promise<void>;
	set_group_name({ group_id, group_name }: IAPI["set_group_name"]["request"]): Promise<void>;
	set_group_portrait({ group_id, file }: IAPI["set_group_portrait"]["request"]): Promise<void>;
	set_group_remark({ group_id, remark }: IAPI["set_group_remark"]["request"]): Promise<void>;
	set_group_whole_ban({ group_id, enable }: IAPI["set_group_whole_ban"]["request"]): Promise<void>;
	set_group_card({ group_id, user_id, card }: IAPI["set_group_card"]["request"]): Promise<void>;
	set_group_admin({ group_id, user_id, enable }: IAPI["set_group_admin"]["request"]): Promise<void>;
	set_group_special_title({ group_id, user_id, special_title, }: IAPI["set_group_special_title"]["request"]): Promise<void>;
	set_group_ban({ group_id, user_id, duration }: IAPI["set_group_ban"]["request"]): Promise<void>;
	delete_friend({ user_id }: IAPI["delete_friend"]["request"]): Promise<void>;
	set_group_leave({ group_id, is_dismiss }: IAPI["set_group_leave"]["request"]): Promise<void>;
	set_group_kick({ group_id, user_id, reject_add_request, }: IAPI["set_group_kick"]["request"]): Promise<void>;
	send_private_msg({ user_id, message, }: {
		user_id: number;
		message: OBv11.Message.Message;
	}): Promise<{
		message_id: number;
	}>;
	send_group_msg({ group_id, message, }: {
		group_id: number;
		message: OBv11.Message.Message;
	}): Promise<{
		message_id: number;
	}>;
	send_msg({ message_type, group_id, user_id, message, }: Omit<IAPI["send_msg"]["request"], "message"> & {
		message: OBv11.Message.Message;
		message_type?: "private" | "group";
	}): Promise<{
		message_id: number;
	}>;
	send_group_forward_msg(_data: IAPI["send_group_forward_msg"]["request"]): never;
	send_private_forward_msg(_data: IAPI["send_private_forward_msg"]["request"]): never;
	get_msg({ message_id }: IAPI["get_msg"]["request"]): Promise<OBv11.Event.Message>;
	delete_msg({ message_id }: IAPI["delete_msg"]["request"]): Promise<void>;
	get_forward_msg(_data: IAPI["get_forward_msg"]["request"]): never;
	get_friend_list(): Promise<{
		user_id: number;
		nickname: string;
		avatar?: string;
		remark?: string;
		sex: "male" | "female" | "unknown";
		age: number;
		qid: string;
		level: number;
		login_days: number;
	}[]>;
	get_group_list(): Promise<{
		group_id: number;
		group_name: string;
		avatar?: string;
		group_memo: string;
		group_create_time: number;
		group_level: number;
		member_count: number;
		max_member_count: number;
	}[]>;
	get_group_member_list({ group_id }: IAPI["get_group_member_list"]["request"]): Promise<{
		user_id: number;
		nickname: string;
		avatar?: string;
		card: string;
		sex: "male" | "female" | "unknown";
		age: number;
		join_time: number;
		last_sent_time: number;
		level: number;
		role: "owner" | "admin" | "member";
		unfriendly: boolean;
		title: string;
		title_expire_time: number;
		card_changeable: boolean;
		shut_up_timestamp: number;
		group_id: number;
	}[]>;
	set_friend_add_request({ flag, approve, remark, }: IAPI["set_friend_add_request"]["request"]): Promise<void>;
	set_group_add_request({ flag, approve, reason }: IAPI["set_group_add_request"]["request"]): Promise<void>;
	download_file(_data: IAPI["download_file"]["request"]): never;
	get_file({ file, file_id }: IAPI["get_file"]["request"]): Promise<{
		file?: string | undefined;
		url?: string | undefined;
		file_size?: number | undefined;
		file_name?: string | undefined;
		base64?: string | undefined;
	}>;
	clean_cache(): Promise<void>;
	get_friend_msg_history({ user_id, message_seq, count, }: IAPI["get_friend_msg_history"]["request"]): Promise<{
		messages: OBv11.Event.Message[];
	}>;
	get_group_msg_history({ group_id, message_seq, count, }: IAPI["get_group_msg_history"]["request"]): Promise<{
		messages: OBv11.Event.Message[];
	}>;
	private uploadFile;
	upload_private_file({ user_id, file, name }: IAPI["upload_private_file"]["request"]): Promise<void>;
	upload_group_file({ group_id, file, name }: IAPI["upload_group_file"]["request"]): Promise<void>;
	private user;
	private group;
	private member;
}
export {};
