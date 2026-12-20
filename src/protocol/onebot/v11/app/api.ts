import type * as Philia from "#protocol/type"
import type * as OBv11 from "../type/index.js"
import { EventConverter } from "./event.js"
import { MessageConverter } from "./message.js"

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

  private unsupported(action: string): never {
    throw new Error(`Unsupported OneBot application action: ${action}`)
  }

  async get_version_info(): Promise<OBv11.API.IAPI["get_version_info"]["response"]> {
    const version = await this.api.getVersion()
    return {
      app_name: version.proto.id,
      app_version: version.proto.version,
      app_full_name: version.proto.name,
      protocol_version: "11",
    }
  }

  async get_login_info(): Promise<OBv11.API.IAPI["get_login_info"]["response"]> {
    const self = await this.api.getSelfInfo()
    return {
      user_id: Number(self.id) || 0,
      nickname: self.name,
      ...(typeof self.avatar === "string" ? { avatar: self.avatar } : {}),
    }
  }

  set_qq_profile(_data: OBv11.API.IAPI["set_qq_profile"]["request"]) {
    return this.unsupported("set_qq_profile")
  }
  set_qq_avatar(_data: OBv11.API.IAPI["set_qq_avatar"]["request"]) {
    return this.unsupported("set_qq_avatar")
  }

  async get_stranger_info(
    data: OBv11.API.IAPI["get_stranger_info"]["request"],
  ): Promise<OBv11.API.IAPI["get_stranger_info"]["response"]> {
    return this.user(
      await this.api.getUserInfo({ id: String(data.user_id), refresh: data.no_cache }),
    )
  }

  async get_group_info(
    data: OBv11.API.IAPI["get_group_info"]["request"],
  ): Promise<OBv11.API.IAPI["get_group_info"]["response"]> {
    return this.group(
      await this.api.getGroupInfo({ id: String(data.group_id), refresh: data.no_cache }),
    )
  }

  async get_group_member_info(
    data: OBv11.API.IAPI["get_group_member_info"]["request"],
  ): Promise<OBv11.API.IAPI["get_group_member_info"]["response"]> {
    const member = await this.api.getGroupMemberInfo({
      id: String(data.group_id),
      uid: String(data.user_id),
      refresh: data.no_cache,
    })
    return { ...this.member(member), group_id: data.group_id }
  }

  async set_friend_remark(data: OBv11.API.IAPI["set_friend_remark"]["request"]) {
    await this.api.setInfo({
      scene: "user",
      id: String(data.user_id),
      data: { remark: data.remark },
    })
  }

  async set_group_name(data: OBv11.API.IAPI["set_group_name"]["request"]) {
    await this.api.setInfo({
      scene: "group",
      id: String(data.group_id),
      data: { name: data.group_name },
    })
  }

  set_group_portrait(_data: OBv11.API.IAPI["set_group_portrait"]["request"]) {
    return this.unsupported("set_group_portrait")
  }
  set_group_remark(_data: OBv11.API.IAPI["set_group_remark"]["request"]) {
    return this.unsupported("set_group_remark")
  }
  set_group_whole_ban(_data: OBv11.API.IAPI["set_group_whole_ban"]["request"]) {
    return this.unsupported("set_group_whole_ban")
  }
  set_group_card(_data: OBv11.API.IAPI["set_group_card"]["request"]) {
    return this.unsupported("set_group_card")
  }
  set_group_admin(_data: OBv11.API.IAPI["set_group_admin"]["request"]) {
    return this.unsupported("set_group_admin")
  }
  set_group_special_title(_data: OBv11.API.IAPI["set_group_special_title"]["request"]) {
    return this.unsupported("set_group_special_title")
  }
  set_group_ban(_data: OBv11.API.IAPI["set_group_ban"]["request"]) {
    return this.unsupported("set_group_ban")
  }

  async delete_friend(data: OBv11.API.IAPI["delete_friend"]["request"]) {
    await this.api.delUser({ id: String(data.user_id) })
  }

  async set_group_leave(data: OBv11.API.IAPI["set_group_leave"]["request"]) {
    await this.api.delGroup({ id: String(data.group_id), dismiss: data.is_dismiss })
  }

  async set_group_kick(data: OBv11.API.IAPI["set_group_kick"]["request"]) {
    await this.api.delGroupMember({
      id: String(data.group_id),
      uid: String(data.user_id),
      block: data.reject_add_request,
    })
  }

  async send_msg(
    data: OBv11.API.IAPI["send_msg"]["request"],
  ): Promise<OBv11.API.IAPI["send_msg"]["response"]> {
    const scene = data.group_id === undefined ? "user" : "group"
    const id = scene === "group" ? data.group_id : data.user_id
    if (id === undefined) throw new Error("send_msg requires user_id or group_id")
    const result = await this.api.sendMsg({
      scene,
      id: String(id),
      data: new MessageConverter(data.message).convert(),
    })
    return { message_id: Number(result.id) || 0 }
  }

  send_group_forward_msg(_data: OBv11.API.IAPI["send_group_forward_msg"]["request"]) {
    return this.unsupported("send_group_forward_msg")
  }
  send_private_forward_msg(_data: OBv11.API.IAPI["send_private_forward_msg"]["request"]) {
    return this.unsupported("send_private_forward_msg")
  }

  async get_msg(
    data: OBv11.API.IAPI["get_msg"]["request"],
  ): Promise<OBv11.API.IAPI["get_msg"]["response"]> {
    return this.events.convert(
      await this.api.getMsg({ id: String(data.message_id) }),
    ) as OBv11.API.IAPI["get_msg"]["response"]
  }

  async delete_msg(data: OBv11.API.IAPI["delete_msg"]["request"]) {
    await this.api.delMsg({ id: String(data.message_id) })
  }

  get_forward_msg(_data: OBv11.API.IAPI["get_forward_msg"]["request"]) {
    return this.unsupported("get_forward_msg")
  }

  async get_friend_list(): Promise<OBv11.API.IAPI["get_friend_list"]["response"]> {
    return Promise.all((await this.api.getUserArray()).map(user => this.user(user)))
  }

  async get_group_list(): Promise<OBv11.API.IAPI["get_group_list"]["response"]> {
    return Promise.all((await this.api.getGroupArray()).map(group => this.group(group)))
  }

  async get_group_member_list(
    data: OBv11.API.IAPI["get_group_member_list"]["request"],
  ): Promise<OBv11.API.IAPI["get_group_member_list"]["response"]> {
    return Promise.all(
      (await this.api.getGroupMemberArray({ id: String(data.group_id) })).map(member => ({
        ...this.member(member),
        group_id: data.group_id,
      })),
    )
  }

  async set_friend_add_request(data: OBv11.API.IAPI["set_friend_add_request"]["request"]) {
    await this.api.setRequest({
      id: data.flag,
      result: data.approve !== false,
      reason: data.remark,
    })
  }

  async set_group_add_request(data: OBv11.API.IAPI["set_group_add_request"]["request"]) {
    await this.api.setRequest({
      id: data.flag,
      result: data.approve !== false,
      reason: data.reason,
    })
  }

  download_file(_data: OBv11.API.IAPI["download_file"]["request"]) {
    return this.unsupported("download_file")
  }
  get_file(_data: OBv11.API.IAPI["get_file"]["request"]) {
    return this.unsupported("get_file")
  }
  clean_cache(_data: OBv11.API.IAPI["clean_cache"]["request"]) {
    return this.unsupported("clean_cache")
  }
  get_friend_msg_history(_data: OBv11.API.IAPI["get_friend_msg_history"]["request"]) {
    return this.unsupported("get_friend_msg_history")
  }
  get_group_msg_history(_data: OBv11.API.IAPI["get_group_msg_history"]["request"]) {
    return this.unsupported("get_group_msg_history")
  }
  upload_private_file(_data: OBv11.API.IAPI["upload_private_file"]["request"]) {
    return this.unsupported("upload_private_file")
  }
  upload_group_file(_data: OBv11.API.IAPI["upload_group_file"]["request"]) {
    return this.unsupported("upload_group_file")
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
