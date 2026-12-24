import { normalizeEvent } from "#protocol/common"
import type * as Philia from "#protocol/type"
import type * as OBv11 from "../type/index.js"
import * as Message from "./message.js"

/** 将应用端 Philia 事件转换为 OneBot v11 上报事件 */
export class EventConverter {
  constructor(readonly self_id: string | number) {}

  convert(event: Philia.Event.Event): OBv11.Event.Event {
    normalizeEvent(event)
    if (
      event &&
      !Object.hasOwn(Object.prototype, event.type) &&
      typeof this[event.type] === "function"
    )
      return (this[event.type] as (event: never) => OBv11.Event.Event)(event as never)
    throw new Error("不支持的 Philia 事件")
  }

  message(event: Philia.Event.Message): OBv11.Event.Message {
    const message = new Message.PhiliaToOBv11(event.message).convert()
    const base = {
      post_type: "message" as const,
      self_id: Number(this.self_id),
      message_id: Number(event.id) || 0,
      user_id: Number(event.user.id) || 0,
      message: message.after,
      raw_message: message.summary,
      time: Math.floor(event.time),
      font: 0,
    }
    if (event.scene === "group")
      return {
        ...base,
        message_type: "group",
        sub_type: "normal",
        group_id: Number(event.group.id) || 0,
        sender: {
          user_id: Number(event.user.id) || 0,
          nickname: event.user.name,
          card: event.user.card || event.user.name,
          area: "",
          level: "",
          role: event.user.role || "member",
          title: event.user.title || "",
          sex: "unknown",
          age: 0,
        },
      }
    return {
      ...base,
      message_type: "private",
      sub_type: "friend",
      target_id: Number(event.user.id) || 0,
      sender: {
        user_id: Number(event.user.id) || 0,
        nickname: event.user.name,
        sex: "unknown",
        age: 0,
      },
    }
  }

  notice(event: Philia.Event.Notice): OBv11.Event.Notice {
    const base = {
      post_type: "notice" as const,
      self_id: Number(this.self_id),
      time: Math.floor(event.time),
    }
    if (event.scene === "user_message_recall")
      return {
        ...base,
        notice_type: "friend_recall",
        user_id: Number(event.user.id) || 0,
        message_id: Number(event.message_id) || 0,
      }
    if (event.scene === "group_message_recall")
      return {
        ...base,
        notice_type: "group_recall",
        user_id: Number(event.target?.id || event.user.id) || 0,
        group_id: Number(event.group.id) || 0,
        operator_id: Number(event.user.id) || 0,
        message_id: Number(event.message_id) || 0,
      }
    throw new Error(`不支持的 Philia 通知事件：${event.scene}`)
  }

  request(event: Philia.Event.Request): OBv11.Event.Request {
    const base = {
      post_type: "request" as const,
      self_id: Number(this.self_id),
      user_id: Number(event.user.id) || 0,
      comment: event.reason || "",
      flag: event.id,
      time: Math.floor(event.time),
    }
    if (event.scene === "user_add") return { ...base, request_type: "friend" }
    return {
      ...base,
      request_type: "group",
      group_id: Number(event.group.id) || 0,
      sub_type: event.scene === "group_invite" ? "invite" : "add",
    }
  }
}
