import type * as Philia from "#protocol/type"
import { modeMatch } from "#util"
import * as OBv11 from "../type/index.js"

/** Converts OneBot message segments received by an application into Philia data. */
export class OBv11toPhilia {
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

/** Philia 消息转换为 OneBot v11 消息。 */
export class PhiliaToOBv11 {
  before: (string | Philia.Message.MessageSegment)[]
  after: OBv11.Message.MessageSegment[] = []
  summary = ""
  constructor(message: Philia.Message.Message) { this.before = Array.isArray(message) ? message : [message] }
  convert() {
    for (const segment of this.before) {
      if (typeof segment === "object" && typeof this[segment.type] === "function") this[segment.type](segment as never)
      else this.text(segment as never)
    }
    return this
  }
  text(segment: Philia.Message.Text) {
    const text = String(segment.data)
    if (!text.length) return
    this.after.push({ type: "text", data: { text } })
    this.summary += text
  }
  mention(segment: Philia.Message.Mention) {
    if (segment.data === "all") { this.after.push({ type: "at", data: { qq: "all" } }); this.summary += "@全体成员" }
    else { this.after.push({ type: "at", data: { qq: String(segment.id), name: segment.name } }); this.summary += segment.name ? "@" + segment.name + "(" + segment.id + ")" : "@" + segment.id }
  }
  reply(segment: Philia.Message.Reply) {
    this.after.push({ type: "reply", data: { id: segment.data, text: segment.summary } })
    this.summary += segment.summary ? "[回复: " + segment.summary + "(" + segment.data + ")]" : "[回复: " + segment.data + "]"
  }
  extend(segment: Philia.Message.Extend) {
    if (!segment.extend.startsWith("OneBotv11.")) return
    const type = segment.extend.replace("OneBotv11.", "") as OBv11.Message.MessageExtend["type"]
    if (OBv11.Message.ExtendArray.includes(type)) { this.after.push(segment.data as OBv11.Message.MessageSegment); this.summary += "[" + (segment.data as OBv11.Message.MessageSegment).type + ": " + segment.data + "]" }
  }
  platform(segment: Philia.Message.Platform) {
    this.summary += "[" + segment.list + "(" + segment.mode + ") 平台消息: " + segment.data + "]"
    if (!modeMatch(segment, "OneBotv11")) return
    if (Array.isArray(segment.data)) this.after.push(...(segment.data as OBv11.Message.MessageSegment[]))
    else this.after.push(segment.data as OBv11.Message.MessageSegment)
  }
  private _file(type: "image" | "record" | "video" | "file", segment: Philia.Message.AFile) {
    let file: string | Buffer | undefined
    switch (segment.data) { case "id": file = segment.id; break; case "path": file = segment.path; break; case "url": file = segment.url; break; case "binary": file = segment.binary; break }
    this.after.push({ type, data: { file } } as OBv11.Message.MessageSegment)
  }
  image(segment: Philia.Message.Image) { this._file("image", segment); this.summary += segment.summary || "[图片: " + segment.name + "]" }
  voice(segment: Philia.Message.Voice) { this._file("record", segment); this.summary += segment.summary || "[语音: " + segment.name + "]" }
  audio(segment: Philia.Message.Audio) { this._file("record", segment); this.summary += segment.summary || "[音频: " + segment.name + "]" }
  video(segment: Philia.Message.Video) { this._file("video", segment); this.summary += segment.summary || "[视频: " + segment.name + "]" }
  file(segment: Philia.Message.File) { this._file("file", segment); this.summary += segment.summary || "[文件: " + segment.name + "]" }
  button() {}
}