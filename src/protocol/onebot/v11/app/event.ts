import type * as Philia from "#protocol/type"
import type * as OBv11 from "../type/index.js"

/** Converts application-side Philia events into OneBot v11 report events. */
export class EventConverter {
  constructor(readonly selfId: string | number) {}

  convert(event: Philia.Event.Event): OBv11.Event.Event {
    switch (event.type) {
      case "message":
        return this.message(event)
      case "notice":
        return this.notice(event)
      case "request":
        return this.request(event)
      default:
        throw new Error(`Unsupported Philia event: ${event.type}`)
    }
  }

  private message(event: Philia.Event.Message): OBv11.Event.Message {
    const message = event.message.flatMap(segment => this.segment(segment))
    const base = {
      post_type: "message" as const,
      self_id: Number(this.selfId),
      message_id: Number(event.id) || 0,
      user_id: Number(event.user.id) || 0,
      message,
      raw_message: event.summary,
      time: event.time,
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

  private segment(segment: Philia.Message.MessageSegment): OBv11.Message.MessageSegment[] {
    switch (segment.type) {
      case "text":
        return [{ type: "text", data: { text: segment.data } }]
      case "mention":
        return [
          {
            type: "at",
            data: {
              qq: segment.data === "all" ? "all" : String(segment.id),
              name: segment.data === "user" ? segment.name : undefined,
            },
          },
        ]
      case "reply":
        return [{ type: "reply", data: { id: segment.data, text: segment.summary } }]
      case "image":
        return [this.file(segment, "image")]
      case "voice":
      case "audio":
        return [this.file(segment, "record")]
      case "video":
        return [this.file(segment, "video")]
      case "file":
        return [this.file(segment, "file")]
      case "extend":
        return segment.extend.startsWith("OneBotv11.")
          ? [segment.data as OBv11.Message.MessageSegment]
          : []
      case "platform":
        return segment.list === "OneBotv11"
          ? Array.isArray(segment.data)
            ? (segment.data as OBv11.Message.MessageSegment[])
            : [segment.data as OBv11.Message.MessageSegment]
          : []
      case "button":
        return []
    }
  }

  private file(segment: Philia.Message.AFile, type: "file" | "image" | "record" | "video") {
    let file: string | Buffer | undefined
    switch (segment.data) {
      case "id":
        file = segment.id
        break
      case "path":
        file = segment.path
        break
      case "url":
        file = segment.url
        break
      case "binary":
        file = segment.binary
        break
    }
    return { type, data: { file } } as OBv11.Message.MessageSegment
  }

  private notice(event: Philia.Event.Notice): OBv11.Event.Notice {
    const base = { post_type: "notice" as const, self_id: Number(this.selfId), time: event.time }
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
    throw new Error(`Unsupported Philia notice: ${event.scene}`)
  }

  private request(event: Philia.Event.Request): OBv11.Event.Request {
    const base = {
      post_type: "request" as const,
      self_id: Number(this.selfId),
      user_id: Number(event.user.id) || 0,
      comment: event.reason || "",
      flag: event.id,
      time: event.time,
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
