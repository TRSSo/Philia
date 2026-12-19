import type * as Philia from "#protocol/type"
import { makeError } from "#util"
import type Client from "../impl/client.js"
import type * as OBv11 from "../type/index.js"
import * as Message from "./message.js"
import type { EventClientLike } from "./message.js"

/** 事件转换器 */
export class OBv11toPhilia {
  event_map = new Map<Philia.Event.Request["id"], Philia.Event.Request>()

  constructor(public client: Client) {}

  convert(event: OBv11.Event.Event) {
    if (typeof this[event.post_type] === "function")
      return this[event.post_type](event as never) as Promise<Philia.Event.Event>
    throw makeError(`未知事件: ${event.post_type}`, { event })
  }

  async message(data: OBv11.Event.Message) {
    const message = await new Message.OBv11toPhilia(this.client, data).convert()
    const event = {
      raw: data,
      id: String(data.message_id),
      time: data.time,
      type: "message",
      scene: "user",
      message: message.after,
      summary: message.summary,
    } as Philia.Event.Message

    if (data.message_type === "group") {
      event.scene = "group"
      event.user = this.client.handle._convertGroupMemberInfo(String(data.group_id), data.sender)
      event.group = await this.client.handle.getGroupInfo({
        id: String(data.group_id),
      })
    } else {
      event.user = this.client.handle._convertUserInfo(data.sender)
    }
    return event
  }

  message_sent(data: OBv11.Event.Message) {
    return this.message(data)
  }

  async notice(data: OBv11.Event.Notice) {
    const base = {
      raw: data,
      id: `notice:${data.notice_type}:${data.user_id}:${data.time}`,
      type: "notice" as const,
      time: data.time,
    }
    if (data.notice_type === "friend_recall") {
      const event: Philia.Event.UserMessageRecall = {
        ...base,
        scene: "user_message_recall",
        user: await this.client.handle.getUserInfo({ id: String(data.user_id) }),
        message_id: String(data.message_id),
      }
      if (data.user_id === data.self_id) event.is_self = true
      return event
    }
    if (data.notice_type === "group_recall") {
      const event: Philia.Event.GroupMessageRecall = {
        ...base,
        scene: "group_message_recall",
        user: await this.client.handle.getGroupMemberInfo({
          id: String(data.group_id),
          uid: String(data.operator_id),
        }),
        group: await this.client.handle.getGroupInfo({ id: String(data.group_id) }),
        message_id: String(data.message_id),
      }
      return event
    }
    throw makeError(`暂不支持的 OneBot notice: ${(data as { notice_type: string }).notice_type}`, {
      event: data,
    })
  }

  async request(data: OBv11.Event.Request) {
    const event = {
      raw: data,
      id: data.flag,
      type: "request",
      scene: "user_add",
      time: data.time,
      user: await this.client.handle.getUserInfo({ id: String(data.user_id) }),
      state: "pending",
      reason: data.comment,
    } as Philia.Event.Request
    if (data.request_type === "group") {
      event.scene = `group_${data.sub_type}`
      event.group = await this.client.handle.getGroupInfo({ id: String(data.group_id) })
    }
    this.event_map.set(event.id, event)
    return event
  }

  meta_event(data: OBv11.Event.Meta) {
    throw makeError(`暂不支持的 OneBot meta_event: ${data.meta_event_type}`, { event: data })
  }
}

/** Philia 事件转换为 OneBot v11 上报事件。 */
export class PhiliaToOBv11 {
  constructor(public client: EventClientLike) {}

  async convert(event: Philia.Event.Event) {
    if (typeof this[event.type] !== "function")
      throw makeError(`未知 Philia 事件: ${event.type}`, { event })
    return (this[event.type] as (event: never) => Promise<OBv11.Event.Event>)(event as never)
  }

  async message(event: Philia.Event.Message): Promise<OBv11.Event.Message> {
    const self = await this.client.api.get_login_info()
    const isGroup = event.scene === "group"
    const scene = isGroup ? "group" : "user"
    const message = await new Message.PhiliaToOBv11(
      this.client,
      scene,
      isGroup ? event.group.id : event.user.id,
      event.message,
    ).convert()
    const base = {
      post_type: "message" as const,
      self_id: Number(self.user_id),
      message_id: Number(event.id) || 0,
      user_id: Number(event.user.id) || 0,
      message: message.after,
      raw_message: message.summary,
      time: event.time,
      font: 0,
    }
    if (isGroup) {
      const groupEvent = event as Philia.Event.GroupMessage
      return {
        ...base,
        message_type: "group" as const,
        sub_type: "normal" as const,
        group_id: Number(groupEvent.group.id) || 0,
        sender: {
          user_id: Number(groupEvent.user.id) || 0,
          nickname: groupEvent.user.name,
          card: groupEvent.user.card || groupEvent.user.name,
          area: "",
          level: "",
          role: groupEvent.user.role || "member",
          title: groupEvent.user.title || "",
          sex: "unknown",
          age: 0,
        },
      }
    }
    return {
      ...base,
      message_type: "private" as const,
      sub_type: "friend" as const,
      target_id: Number(event.user.id) || 0,
      sender: {
        user_id: Number(event.user.id) || 0,
        nickname: event.user.name,
        sex: "unknown",
        age: 0,
      },
    }
  }

  message_sent(event: Philia.Event.Message) {
    return this.message(event)
  }

  async notice(event: Philia.Event.Notice): Promise<OBv11.Event.Notice> {
    const self = await this.client.api.get_login_info()
    if (event.scene === "user_message_recall")
      return {
        post_type: "notice",
        notice_type: "friend_recall",
        self_id: Number(self.user_id),
        user_id: Number(event.user.id) || 0,
        message_id: Number(event.message_id) || 0,
        time: event.time,
      }
    if (event.scene === "group_message_recall")
      return {
        post_type: "notice",
        notice_type: "group_recall",
        self_id: Number(self.user_id),
        user_id: Number(event.target?.id || event.user.id) || 0,
        group_id: Number(event.group.id) || 0,
        operator_id: Number(event.user.id) || 0,
        message_id: Number(event.message_id) || 0,
        time: event.time,
      }
    throw makeError(`暂不支持反向 OneBot notice: ${event.scene}`, { event })
  }

  async request(event: Philia.Event.Request): Promise<OBv11.Event.Request> {
    const self = await this.client.api.get_login_info()
    const base = {
      post_type: "request" as const,
      self_id: Number(self.user_id),
      user_id: Number(event.user.id) || 0,
      comment: event.reason || "",
      flag: event.id,
      time: event.time,
    }
    if (event.scene === "user_add") return { ...base, request_type: "friend" as const }
    return {
      ...base,
      request_type: "group" as const,
      group_id: Number(event.group.id) || 0,
      sub_type: event.scene === "group_invite" ? "invite" : "add",
    }
  }
}
