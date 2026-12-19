import type * as Philia from "#protocol/type"
import type * as OBv11 from "../type/index.js"
import EventConverter from "./event.js"
import MessageConverter from "./message.js"

type API = Philia.API.API

/** Converts application-side OneBot actions to the implementation-side Philia API. */
export default class APIConverter {
  readonly events: EventConverter

  constructor(
    readonly api: API,
    readonly selfId: string | number,
  ) {
    this.events = new EventConverter(selfId)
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
