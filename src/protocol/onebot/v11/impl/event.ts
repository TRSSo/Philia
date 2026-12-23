import type * as Philia from "#protocol/type"
import { makeError, toJSON } from "#util"
import type * as OBv11 from "../type/index.js"
import type Client from "./client.js"
import * as Message from "./message.js"

/** 事件转换器 */
export class EventConverter {
  event_map = new Map<Philia.Event.Request["id"], Philia.Event.Request>()

  constructor(public client: Client) {}

  convert(event: OBv11.Event.Event) {
    if (
      event &&
      !Object.hasOwn(Object.prototype, event.post_type) &&
      typeof this[event.post_type] === "function"
    )
      return this[event.post_type](event as never) as Promise<Philia.Event.Event>
    throw makeError("未知事件", { event })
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
    switch (data.meta_event_type) {
      case "heartbeat":
        break
      case "lifecycle":
        if (data.sub_type === "disable")
          return {
            raw: data,
            id: `meta:${data.meta_event_type}:${data.self_id}:${data.time}`,
            time: data.time,
            type: "notice",
            scene: "bot_offline",
            reason: toJSON(data),
          }
        break
      default:
        throw makeError(
          `暂不支持的 OneBot meta_event: ${(data as { meta_event_type: string }).meta_event_type}`,
          { event: data },
        )
    }
  }
}
