import type * as Philia from "#protocol/type"
import { modeMatch, toBase64Uri } from "#util"
import { parseCQCode } from "../cq.js"
import * as OBv11 from "../type/index.js"

/** 将应用端接收的 OneBot v11 消息段转换为 Philia 数据 */
export class OBv11toPhilia {
  /** 消息转换前的内容 */
  before: (string | OBv11.Message.MessageSegment)[]
  /** 转换后的消息 */
  after: Philia.Message.MessageSegment[] = []
  /** 消息摘要 */
  summary = ""

  constructor(message: OBv11.Message.Message) {
    this.before = Array.isArray(message) ? message : [message]
  }

  convert() {
    for (const segment of this.before) {
      if (typeof segment === "string") {
        for (const parsed of parseCQCode(segment)) this.processSegment(parsed)
      } else if (typeof segment !== "object" || segment === null) {
        this._text(segment)
      } else {
        this.processSegment(segment)
      }
    }
    return this
  }

  private processSegment(segment: OBv11.Message.MessageSegment) {
    const type = segment.type
    if (
      !Object.hasOwn(Object.prototype, type) &&
      typeof (this as Record<string, unknown>)[type] === "function"
    )
      (this as unknown as Record<string, (segment: never) => void>)[type](segment as never)
    else if (OBv11.Message.ExtendArray.includes(type as OBv11.Message.MessageExtend["type"]))
      this.extend(segment as OBv11.Message.MessageExtend)
    else this._text(segment)
  }

  extend(segment: OBv11.Message.MessageExtend) {
    this.after.push({ type: "extend", extend: `OneBotv11.${segment.type}`, data: segment })
    this.summary += `[${segment.type}: ${segment}]`
  }

  _text(text: unknown, markdown?: string) {
    const message: Philia.Message.Text = { type: "text", data: String(text) }
    if (!message.data.length) return
    if (markdown) message.markdown = markdown
    this.after.push(message)
    this.summary += message.data
  }

  text(segment: OBv11.Message.Text) {
    this._text(segment.data.text)
  }

  at(segment: OBv11.Message.At) {
    const { qq, name = "" } = segment.data
    if (qq === "all") {
      this.summary += "[提及全体成员]"
      this.after.push({ type: "mention", data: "all" })
    } else {
      this.summary += `[提及: ${name}(${qq})]`
      this.after.push({ type: "mention", data: "user", id: String(qq), name })
    }
  }

  reply(segment: OBv11.Message.Reply) {
    this.after.push({ type: "reply", data: segment.data.id, summary: segment.data.text })
    this.summary += segment.data.text
      ? `[回复: ${segment.data.text}(${segment.data.id})]`
      : `[回复: ${segment.data.id}]`
  }

  private file(
    segment: OBv11.Message.AFile,
    type: "file" | "image" | "voice" | "video",
  ): Philia.Message.File | Philia.Message.Image | Philia.Message.Voice | Philia.Message.Video {
    const file = segment.data.file
    if (typeof file !== "string") return { type, data: "binary", binary: file } as never
    if (file.startsWith("base64://"))
      return { type, data: "binary", binary: file.slice("base64://".length), name: file } as never
    if (/^https?:\/\//.test(file)) return { type, data: "url", url: file, name: file } as never
    if (/^(?:[a-zA-Z]:[\\/]|[\\/]{1,2}|file:\/\/)/.test(file))
      return { type, data: "path", path: file.replace(/^file:\/\//, ""), name: file } as never
    return { type, data: "id", id: file, name: file } as never
  }

  image(segment: OBv11.Message.Image) {
    this.after.push(this.file(segment, "image"))
    this.summary += "[图片]"
  }

  record(segment: OBv11.Message.Record) {
    this.after.push(this.file(segment, "voice"))
    this.summary += "[语音]"
  }

  video(segment: OBv11.Message.Video) {
    this.after.push(this.file(segment, "video"))
    this.summary += "[视频]"
  }

  forward(segment: OBv11.Message.Forward) {
    const id = String(segment.data?.id ?? "")
    if (!id) return
    this.after.push({ type: "forward", data: "id", id })
    this.summary += `[合并转发: ${id}]`
  }
}

/** Philia 消息转换为 OneBot v11 消息 */
export class PhiliaToOBv11 {
  /** 消息转换前的内容 */
  before: (string | Philia.Message.MessageSegment)[]
  /** 转换后的消息 */
  after: OBv11.Message.MessageSegment[] = []
  /** 消息摘要 */
  summary = ""

  constructor(message: Philia.Message.Message) {
    this.before = Array.isArray(message) ? message : [message]
  }

  convert() {
    for (const segment of this.before) {
      if (
        typeof segment === "object" &&
        segment !== null &&
        !Object.hasOwn(Object.prototype, segment.type) &&
        typeof (this as Record<string, unknown>)[segment.type] === "function"
      )
        (this as unknown as Record<string, (segment: never) => void>)[segment.type](
          segment as never,
        )
      else this._text(segment)
    }
    return this
  }

  _text(text: unknown) {
    const value = String(text)
    if (!value.length) return
    this.after.push({ type: "text", data: { text: value } })
    this.summary += text
  }

  text(segment: Philia.Message.Text) {
    this._text(segment.data)
  }

  mention(segment: Philia.Message.Mention) {
    if (segment.data === "user") {
      this.after.push({ type: "at", data: { qq: String(segment.id), name: segment.name } })
      this.summary += segment.name ? `@${segment.name}(${segment.id})` : `@${segment.id}`
    } else {
      this.after.push({ type: "at", data: { qq: "all" } })
      this.summary += "@全体成员"
    }
  }

  reply(segment: Philia.Message.Reply) {
    this.after.push({ type: "reply", data: { id: segment.data, text: segment.summary } })
    this.summary += segment.summary
      ? `[回复: ${segment.summary}(${segment.data})]`
      : `[回复: ${segment.data}]`
  }

  extend(segment: Philia.Message.Extend) {
    if (!segment.extend.startsWith("OneBotv11.")) return
    const type = segment.extend.replace("OneBotv11.", "") as OBv11.Message.MessageExtend["type"]
    if (OBv11.Message.ExtendArray.includes(type) || type === ("forward" as string)) {
      this.after.push(segment.data as OBv11.Message.MessageSegment)
      this.summary += `[${type}: ${segment.data}]`
    }
  }

  platform(segment: Philia.Message.Platform) {
    this.summary += `[${segment.list}(${segment.mode}) 平台消息: ${segment.data}]`
    if (!modeMatch(segment, "OneBotv11")) return
    if (Array.isArray(segment.data))
      this.after.push(...(segment.data as OBv11.Message.MessageSegment[]))
    else this.after.push(segment.data as OBv11.Message.MessageSegment)
  }

  _file(type: "file" | "image" | "record" | "video", segment: Philia.Message.AFile) {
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
        file = toBase64Uri(segment.binary)
        break
    }
    this.after.push({ type, data: { file } } as OBv11.Message.MessageSegment)
  }

  image(segment: Philia.Message.Image) {
    this._file("image", segment)
    this.summary += segment.summary || `[图片: ${segment.name}]`
  }

  voice(segment: Philia.Message.Voice) {
    this._file("record", segment)
    this.summary += segment.summary || `[语音: ${segment.name}]`
  }

  audio(segment: Philia.Message.Audio) {
    this._file("record", segment)
    this.summary += segment.summary || `[音频: ${segment.name}]`
  }

  video(segment: Philia.Message.Video) {
    this._file("video", segment)
    this.summary += segment.summary || `[视频: ${segment.name}]`
  }

  file(segment: Philia.Message.File) {
    this._file("file", segment)
    this.summary += segment.summary || `[文件: ${segment.name}]`
  }

  forward(segment: Philia.Message.ForwardSegment, depth = 0) {
    if (segment.data === "id") {
      this.after.push({ type: "forward", data: { id: segment.id } })
      this.summary += segment.summary ?? `[合并转发: ${segment.id}]`
      return
    }
    if (depth >= 4 || !Array.isArray(segment.nodes) || !segment.nodes.length) {
      this.summary += segment.summary ?? "[合并转发]"
      return
    }
    for (const node of segment.nodes) {
      const inner = new PhiliaToOBv11(node.message)
      for (const s of inner.before) {
        if (typeof s === "object" && s !== null && s.type === "forward") {
          inner.forward(s, depth + 1)
        } else if (
          typeof s === "object" &&
          s !== null &&
          !Object.hasOwn(Object.prototype, s.type) &&
          typeof (inner as unknown as Record<string, unknown>)[s.type] === "function"
        ) {
          ;(inner as unknown as Record<string, (seg: never) => void>)[s.type](s as never)
        } else {
          inner._text(s)
        }
      }
      this.after.push({
        type: "node",
        data: {
          user_id: String(Number(node.user?.id) || 8e7),
          nickname: node.user?.name || "匿名消息",
          time: node.time as number,
          content: inner.after,
        },
      } as unknown as OBv11.Message.MessageSegment)
    }
    this.summary += segment.summary ?? `[合并转发: ${segment.nodes.length}条消息]`
  }

  button() {}
}
