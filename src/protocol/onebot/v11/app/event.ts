import type * as Philia from "#protocol/type"
import type * as OBv11 from "../type/index.js"

type Segment = OBv11.Message.MessageSegment

/** Data-only Philia -> OneBot event conversion for application bridges. */
export default class EventConverter {
  constructor(readonly selfId: string | number) {}

  async convert(event: Philia.Event.Event): Promise<OBv11.Event.Event> {
    switch ((event as { type: string }).type) {
      case "message":
        return this.message(event as Philia.Event.Message)
      case "notice":
        return this.notice(event as Philia.Event.Notice)
      case "request":
        return this.request(event as Philia.Event.Request)
      default:
        throw new Error(`Unsupported Philia event: ${event.type}`)
    }
  }

  private message(event: Philia.Event.Message): OBv11.Event.Message {
    const group = event.scene === "group"
    const message = (Array.isArray(event.message) ? event.message : [event.message]).flatMap(i =>
      this.segment(i),
    )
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
    if (group) {
      const data = event as Philia.Event.GroupMessage
      return {
        ...base,
        message_type: "group",
        sub_type: "normal",
        group_id: Number(data.group.id) || 0,
        sender: {
          user_id: Number(data.user.id) || 0,
          nickname: data.user.name,
          card: data.user.card || data.user.name,
          area: "",
          level: "",
          role: data.user.role || "member",
          title: data.user.title || "",
          sex: "unknown",
          age: 0,
        },
      }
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

  private segment(segment: string | Philia.Message.MessageSegment): Segment[] {
    if (typeof segment === "string") return [{ type: "text", data: { text: segment } }]
    switch (segment.type) {
      case "text":
        return [{ type: "text", data: { text: segment.data } }]
      case "mention":
        return [
          {
            type: "at",
            data: { qq: segment.data === "all" ? "all" : String(segment.id), name: "name" in segment ? segment.name : undefined },
          },
        ]
      case "reply":
        return [{ type: "reply", data: { id: segment.data, text: segment.summary } }]
      case "image":
      case "voice":
      case "video":
      case "file":
      case "audio":
        return [this.file(segment, segment.type === "voice" || segment.type === "audio" ? "record" : segment.type)]
      case "extend":
        if (segment.extend.startsWith("OneBotv11.")) return [segment.data as Segment]
        return []
      case "platform": {
        const platform = segment as unknown as { list?: string; data: unknown }
        if (platform.list === "OneBotv11")
          return Array.isArray(platform.data) ? (platform.data as Segment[]) : [platform.data as Segment]
        return []
      }
      default:
        return []
    }
  }

  private file(segment: Philia.Message.AFile, type: string): Segment {
    let file: unknown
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
    return { type, data: { file } } as Segment
  }

  private notice(event: Philia.Event.Notice): OBv11.Event.Notice {
    const base = { post_type: "notice" as const, self_id: Number(this.selfId), time: event.time }
    if (event.scene === "user_message_recall")
      return { ...base, notice_type: "friend_recall", user_id: Number(event.user.id) || 0, message_id: Number(event.message_id) || 0 }
    if (event.scene === "group_message_recall")
      return { ...base, notice_type: "group_recall", user_id: Number(event.target?.id || event.user.id) || 0, group_id: Number(event.group.id) || 0, operator_id: Number(event.user.id) || 0, message_id: Number(event.message_id) || 0 }
    throw new Error(`Unsupported Philia notice: ${event.scene}`)
  }

  private request(event: Philia.Event.Request): OBv11.Event.Request {
    const base = { post_type: "request" as const, self_id: Number(this.selfId), user_id: Number(event.user.id) || 0, comment: event.reason || "", flag: event.id, time: event.time }
    if (event.scene === "user_add") return { ...base, request_type: "friend" }
    return { ...base, request_type: "group", group_id: Number(event.group.id) || 0, sub_type: event.scene === "group_invite" ? "invite" : "add" }
  }
}
