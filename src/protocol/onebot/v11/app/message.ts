import type * as Philia from "#protocol/type"
import type * as OBv11 from "../type/index.js"

/** Converts OneBot message segments received by an application into Philia data. */
export class MessageConverter {
  constructor(readonly message: OBv11.Message.Message) {}

  convert(): Philia.Message.Message {
    const input = Array.isArray(this.message) ? this.message : [this.message]
    return input.flatMap(segment => this.segment(segment))
  }

  private segment(segment: string | OBv11.Message.MessageSegment): Philia.Message.MessageSegment[] {
    if (typeof segment === "string") return [{ type: "text", data: segment }]
    switch (segment.type) {
      case "text":
        return [{ type: "text", data: segment.data.text }]
      case "at":
        return segment.data.qq === "all"
          ? [{ type: "mention", data: "all" }]
          : [{ type: "mention", data: "user", id: segment.data.qq, name: segment.data.name }]
      case "reply":
        return [{ type: "reply", data: segment.data.id, summary: segment.data.text }]
      case "image":
        return [this.file(segment, "image")]
      case "record":
        return [this.file(segment, "voice")]
      case "video":
        return [this.file(segment, "video")]
      case "face":
      case "poke":
      case "share":
      case "music":
      case "xml":
      case "json":
        return [{ type: "extend", extend: `OneBotv11.${segment.type}`, data: segment }]
      case "forward":
        return [{ type: "extend", extend: "OneBotv11.forward", data: segment }]
      default:
        return [{ type: "text", data: String(segment) }]
    }
  }

  private file(
    segment: OBv11.Message.AFile,
    type: "file" | "image" | "voice" | "video",
  ): Philia.Message.File | Philia.Message.Image | Philia.Message.Voice | Philia.Message.Video {
    const file = segment.data.file
    if (file.startsWith("base64://"))
      return { type, data: "binary", binary: file.slice("base64://".length), name: file } as never
    if (/^https?:\/\//.test(file)) return { type, data: "url", url: file, name: file } as never
    if (/^(?:[a-zA-Z]:[\\/]|[\\/]{1,2}|file:\/\/)/.test(file))
      return { type, data: "path", path: file.replace(/^file:\/\//, ""), name: file } as never
    return { type, data: "id", id: file, name: file } as never
  }
}
