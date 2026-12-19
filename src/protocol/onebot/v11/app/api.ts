import type * as Philia from "#protocol/type"
import type * as OBv11 from "../type/index.js"
import EventConverter from "./event.js"
import MessageConverter from "./message.js"

type API = Philia.API.API

/** Converts application-side OneBot actions to the implementation-side Philia API. */
export class APIConverter implements OBv11.API.API {
  readonly events: EventConverter

  constructor(
    readonly api: API,
    readonly selfId: string | number,
  ) {
    this.events = new EventConverter(selfId)
  }

  private call<K extends keyof OBv11.API.IAPI>(
    action: K,
    data: OBv11.API.IAPI[K]["request"],
  ): Promise<OBv11.API.IAPI[K]["response"]> {
    return this.dispatch(action, (data || {}) as Record<string, unknown>) as Promise<
      OBv11.API.IAPI[K]["response"]
    >
  }

  get_version_info(
    data: OBv11.API.IAPI["get_version_info"]["request"],
  ): Promise<OBv11.API.IAPI["get_version_info"]["response"]> {
    return this.call("get_version_info", data)
  }
  get_login_info(
    data: OBv11.API.IAPI["get_login_info"]["request"],
  ): Promise<OBv11.API.IAPI["get_login_info"]["response"]> {
    return this.call("get_login_info", data)
  }
  set_qq_profile(
    data: OBv11.API.IAPI["set_qq_profile"]["request"],
  ): Promise<OBv11.API.IAPI["set_qq_profile"]["response"]> {
    return this.call("set_qq_profile", data)
  }
  set_qq_avatar(
    data: OBv11.API.IAPI["set_qq_avatar"]["request"],
  ): Promise<OBv11.API.IAPI["set_qq_avatar"]["response"]> {
    return this.call("set_qq_avatar", data)
  }
  get_stranger_info(
    data: OBv11.API.IAPI["get_stranger_info"]["request"],
  ): Promise<OBv11.API.IAPI["get_stranger_info"]["response"]> {
    return this.call("get_stranger_info", data)
  }
  get_group_info(
    data: OBv11.API.IAPI["get_group_info"]["request"],
  ): Promise<OBv11.API.IAPI["get_group_info"]["response"]> {
    return this.call("get_group_info", data)
  }
  get_group_member_info(
    data: OBv11.API.IAPI["get_group_member_info"]["request"],
  ): Promise<OBv11.API.IAPI["get_group_member_info"]["response"]> {
    return this.call("get_group_member_info", data)
  }
  set_friend_remark(
    data: OBv11.API.IAPI["set_friend_remark"]["request"],
  ): Promise<OBv11.API.IAPI["set_friend_remark"]["response"]> {
    return this.call("set_friend_remark", data)
  }
  set_group_name(
    data: OBv11.API.IAPI["set_group_name"]["request"],
  ): Promise<OBv11.API.IAPI["set_group_name"]["response"]> {
    return this.call("set_group_name", data)
  }
  set_group_portrait(
    data: OBv11.API.IAPI["set_group_portrait"]["request"],
  ): Promise<OBv11.API.IAPI["set_group_portrait"]["response"]> {
    return this.call("set_group_portrait", data)
  }
  set_group_remark(
    data: OBv11.API.IAPI["set_group_remark"]["request"],
  ): Promise<OBv11.API.IAPI["set_group_remark"]["response"]> {
    return this.call("set_group_remark", data)
  }
  set_group_whole_ban(
    data: OBv11.API.IAPI["set_group_whole_ban"]["request"],
  ): Promise<OBv11.API.IAPI["set_group_whole_ban"]["response"]> {
    return this.call("set_group_whole_ban", data)
  }
  set_group_card(
    data: OBv11.API.IAPI["set_group_card"]["request"],
  ): Promise<OBv11.API.IAPI["set_group_card"]["response"]> {
    return this.call("set_group_card", data)
  }
  set_group_admin(
    data: OBv11.API.IAPI["set_group_admin"]["request"],
  ): Promise<OBv11.API.IAPI["set_group_admin"]["response"]> {
    return this.call("set_group_admin", data)
  }
  set_group_special_title(
    data: OBv11.API.IAPI["set_group_special_title"]["request"],
  ): Promise<OBv11.API.IAPI["set_group_special_title"]["response"]> {
    return this.call("set_group_special_title", data)
  }
  set_group_ban(
    data: OBv11.API.IAPI["set_group_ban"]["request"],
  ): Promise<OBv11.API.IAPI["set_group_ban"]["response"]> {
    return this.call("set_group_ban", data)
  }
  delete_friend(
    data: OBv11.API.IAPI["delete_friend"]["request"],
  ): Promise<OBv11.API.IAPI["delete_friend"]["response"]> {
    return this.call("delete_friend", data)
  }
  set_group_leave(
    data: OBv11.API.IAPI["set_group_leave"]["request"],
  ): Promise<OBv11.API.IAPI["set_group_leave"]["response"]> {
    return this.call("set_group_leave", data)
  }
  set_group_kick(
    data: OBv11.API.IAPI["set_group_kick"]["request"],
  ): Promise<OBv11.API.IAPI["set_group_kick"]["response"]> {
    return this.call("set_group_kick", data)
  }
  send_msg(
    data: OBv11.API.IAPI["send_msg"]["request"],
  ): Promise<OBv11.API.IAPI["send_msg"]["response"]> {
    return this.call("send_msg", data)
  }
  send_group_forward_msg(
    data: OBv11.API.IAPI["send_group_forward_msg"]["request"],
  ): Promise<OBv11.API.IAPI["send_group_forward_msg"]["response"]> {
    return this.call("send_group_forward_msg", data)
  }
  send_private_forward_msg(
    data: OBv11.API.IAPI["send_private_forward_msg"]["request"],
  ): Promise<OBv11.API.IAPI["send_private_forward_msg"]["response"]> {
    return this.call("send_private_forward_msg", data)
  }
  get_msg(
    data: OBv11.API.IAPI["get_msg"]["request"],
  ): Promise<OBv11.API.IAPI["get_msg"]["response"]> {
    return this.call("get_msg", data)
  }
  delete_msg(
    data: OBv11.API.IAPI["delete_msg"]["request"],
  ): Promise<OBv11.API.IAPI["delete_msg"]["response"]> {
    return this.call("delete_msg", data)
  }
  get_forward_msg(
    data: OBv11.API.IAPI["get_forward_msg"]["request"],
  ): Promise<OBv11.API.IAPI["get_forward_msg"]["response"]> {
    return this.call("get_forward_msg", data)
  }
  get_friend_list(
    data: OBv11.API.IAPI["get_friend_list"]["request"],
  ): Promise<OBv11.API.IAPI["get_friend_list"]["response"]> {
    return this.call("get_friend_list", data)
  }
  get_group_list(
    data: OBv11.API.IAPI["get_group_list"]["request"],
  ): Promise<OBv11.API.IAPI["get_group_list"]["response"]> {
    return this.call("get_group_list", data)
  }
  get_group_member_list(
    data: OBv11.API.IAPI["get_group_member_list"]["request"],
  ): Promise<OBv11.API.IAPI["get_group_member_list"]["response"]> {
    return this.call("get_group_member_list", data)
  }
  set_friend_add_request(
    data: OBv11.API.IAPI["set_friend_add_request"]["request"],
  ): Promise<OBv11.API.IAPI["set_friend_add_request"]["response"]> {
    return this.call("set_friend_add_request", data)
  }
  set_group_add_request(
    data: OBv11.API.IAPI["set_group_add_request"]["request"],
  ): Promise<OBv11.API.IAPI["set_group_add_request"]["response"]> {
    return this.call("set_group_add_request", data)
  }
  download_file(
    data: OBv11.API.IAPI["download_file"]["request"],
  ): Promise<OBv11.API.IAPI["download_file"]["response"]> {
    return this.call("download_file", data)
  }
  get_file(
    data: OBv11.API.IAPI["get_file"]["request"],
  ): Promise<OBv11.API.IAPI["get_file"]["response"]> {
    return this.call("get_file", data)
  }
  clean_cache(
    data: OBv11.API.IAPI["clean_cache"]["request"],
  ): Promise<OBv11.API.IAPI["clean_cache"]["response"]> {
    return this.call("clean_cache", data)
  }
  get_friend_msg_history(
    data: OBv11.API.IAPI["get_friend_msg_history"]["request"],
  ): Promise<OBv11.API.IAPI["get_friend_msg_history"]["response"]> {
    return this.call("get_friend_msg_history", data)
  }
  get_group_msg_history(
    data: OBv11.API.IAPI["get_group_msg_history"]["request"],
  ): Promise<OBv11.API.IAPI["get_group_msg_history"]["response"]> {
    return this.call("get_group_msg_history", data)
  }
  upload_private_file(
    data: OBv11.API.IAPI["upload_private_file"]["request"],
  ): Promise<OBv11.API.IAPI["upload_private_file"]["response"]> {
    return this.call("upload_private_file", data)
  }
  upload_group_file(
    data: OBv11.API.IAPI["upload_group_file"]["request"],
  ): Promise<OBv11.API.IAPI["upload_group_file"]["response"]> {
    return this.call("upload_group_file", data)
  }
  async dispatch(action: string, params: Record<string, unknown> = {}) {
    const id = (value: unknown) => String(value ?? "")
    switch (action) {
      case "get_login_info": {
        const self = await this.api.getSelfInfo()
        return {
          user_id: Number(self.id) || 0,
          nickname: self.name,
          ...(typeof self.avatar === "string" ? { avatar: self.avatar } : {}),
        }
      }
      case "get_stranger_info":
        return this.user(
          await this.api.getUserInfo({ id: id(params.user_id), refresh: Boolean(params.no_cache) }),
        )
      case "get_group_info":
        return this.group(
          await this.api.getGroupInfo({
            id: id(params.group_id),
            refresh: Boolean(params.no_cache),
          }),
        )
      case "get_group_member_info":
        return this.member(
          await this.api.getGroupMemberInfo({
            id: id(params.group_id),
            uid: id(params.user_id),
            refresh: Boolean(params.no_cache),
          }),
        )
      case "get_friend_list":
        return Promise.all((await this.api.getUserArray()).map(user => this.user(user)))
      case "get_group_list":
        return Promise.all((await this.api.getGroupArray()).map(group => this.group(group)))
      case "get_group_member_list":
        return Promise.all(
          (await this.api.getGroupMemberArray({ id: id(params.group_id) })).map(member =>
            this.member(member),
          ),
        )
      case "send_msg": {
        const scene = params.message_type === "group" ? "group" : "user"
        const result = await this.api.sendMsg({
          scene,
          id: id(params[scene === "group" ? "group_id" : "user_id"]),
          data: new MessageConverter(params.message as never).convert(),
        })
        return { message_id: Number(result.id) || 0 }
      }
      case "delete_msg":
        await this.api.delMsg({ id: id(params.message_id) })
        return {}
      case "get_msg":
        return this.events.convert(await this.api.getMsg({ id: id(params.message_id) }))
      case "set_friend_add_request":
      case "set_group_add_request":
        await this.api.setRequest({
          id: id(params.flag),
          result: params.approve !== false,
          reason: typeof params.reason === "string" ? params.reason : undefined,
        })
        return {}
      default:
        throw new Error(`Unsupported OneBot application action: ${action}`)
    }
  }

  private user(user: Philia.Contact.User): OBv11.API.IAPI["get_stranger_info"]["response"] {
    return {
      user_id: Number(user.id) || 0,
      nickname: user.name,
      ...(typeof user.avatar === "string" ? { avatar: user.avatar } : {}),
      ...(user.remark === undefined ? {} : { remark: user.remark }),
      sex: "unknown",
      age: 0,
      qid: "",
      level: 0,
      login_days: 0,
    }
  }

  private group(group: Philia.Contact.Group): OBv11.API.IAPI["get_group_info"]["response"] {
    return {
      group_id: Number(group.id) || 0,
      group_name: group.name,
      avatar: group.avatar,
      group_memo: group.remark || "",
      group_create_time: 0,
      group_level: 0,
      member_count: 0,
      max_member_count: 0,
    }
  }

  private member(
    member: Philia.Contact.GroupMember,
  ): OBv11.API.IAPI["get_group_member_info"]["response"] {
    return {
      group_id: 0,
      user_id: Number(member.id) || 0,
      nickname: member.name,
      ...(typeof member.avatar === "string" ? { avatar: member.avatar } : {}),
      card: member.card,
      sex: "unknown",
      age: 0,
      join_time: 0,
      last_sent_time: 0,
      level: 0,
      role: member.role || "member",
      unfriendly: false,
      title: member.title || "",
      title_expire_time: 0,
      card_changeable: true,
      shut_up_timestamp: member.mute_time || 0,
    }
  }

  publish(event: Philia.Event.Event): OBv11.Event.Event {
    return this.events.convert(event)
  }
}
