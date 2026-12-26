import { ulid } from "ulid"
import type * as Philia from "#protocol/type"
import { modeMatch, toBase64Uri } from "#util"
import type Impl from "../impl.js"
import * as Milky from "../type/index.js"
import * as Common from "./common.js"

/** 消息转换器 */
export class MilkyToPhilia {
  /** 转换前的消息 */
  before: (string | Milky.Message.IncomingSegment)[]
  /** 转换后的消息 */
  after: Philia.Message.MessageSegment[] = []
  /** 消息摘要 */
  summary = ""

  /**
   * @param client 客户端
   * @param event 消息事件
   */
  constructor(
    public impl: Impl,
    public event: Milky.Struct.IncomingMessage,
  ) {
    this.before = Array.isArray(event.segments) ? event.segments : [event.segments]
  }

  async convert() {
    for (const i of this.before) {
      if (i === null || i === undefined) continue
      if (typeof i !== "object") this._text(i)
      else if (typeof this[(i as Milky.Message.IncomingMessageBase).type] === "function")
        await this[(i as Milky.Message.IncomingMessageBase).type](i as never)
      else if (
        Milky.Message.IncomingExtendArray.includes((i as Milky.Message.IncomingMessageExtend).type)
      )
        this.extend(i as Milky.Message.IncomingMessageExtend)
      else this._text(i)
    }
    return this
  }

  extend(data: Milky.Message.IncomingMessageExtend) {
    this.after.push({ type: "extend", extend: `Milky.${data.type}`, data })
    this.summary += `[${data.type}: ${data}]`
  }

  _text(text: any, markdown?: string) {
    const ms: Philia.Message.Text = { type: "text", data: String(text) }
    if (!ms.data.length) return
    if (markdown) ms.markdown = markdown
    this.after.push(ms)
    this.summary += ms.data
  }

  text(ms: Milky.Message.Text) {
    this._text(ms.data.text)
  }

  markdown(ms: Milky.Message.Markdown) {
    this._text(ms.data.content, ms.data.content)
  }

  mention(ms: Milky.Message.Mention) {
    this.after.push({
      type: "mention",
      data: "user",
      id: String(ms.data.user_id),
    })
    this.summary += `@${ms.data.user_id}`
  }

  mention_all() {
    this.after.push({ type: "mention", data: "all" })
    this.summary += `@全体成员`
  }

  reply(ms: Milky.Message.Reply) {
    this.after.push({
      type: "reply",
      data: Common.encodeMessageID(
        this.event.message_scene,
        this.event.peer_id,
        ms.data.message_seq,
      ),
    })
  }

  image(ms: Milky.Message.IncomingImage) {
    this.after.push({
      type: "image",
      name: ulid(),
      data: ms.data.temp_url ? "url" : "id",
      url: ms.data.temp_url,
      id: Common.encodeFileID(Common.FileScene.Resource, ms.data.resource_id),
      summary: ms.data.summary,
      raw: ms.data,
    })
  }

  record(ms: Milky.Message.IncomingRecord) {
    this.after.push({
      type: "voice",
      name: ulid(),
      data: ms.data.temp_url ? "url" : "id",
      url: ms.data.temp_url,
      id: Common.encodeFileID(Common.FileScene.Resource, ms.data.resource_id),
      raw: ms.data,
    })
  }

  video(ms: Milky.Message.IncomingVideo) {
    this.after.push({
      type: "video",
      name: ulid(),
      data: ms.data.temp_url ? "url" : "id",
      url: ms.data.temp_url,
      id: Common.encodeFileID(Common.FileScene.Resource, ms.data.resource_id),
    })
  }

  file(ms: Milky.Message.IncomingFile) {
    const scene =
      this.event.message_scene === "friend"
        ? Common.FileScene.Private
        : this.event.message_scene === "group"
          ? Common.FileScene.Group
          : Common.FileScene.Resource
    this.after.push({
      type: "file",
      name: ms.data.file_name,
      size: ms.data.file_size,
      data: "id",
      id: Common.encodeFileID(scene, ms.data.file_id, this.event.peer_id),
      raw: ms.data,
    })
  }

  forward(ms: Milky.Message.IncomingForward) {
    const id = String(ms.data?.forward_id ?? "")
    if (!id) return
    const seg: Philia.Message.ForwardRef = {
      type: "forward",
      data: "id",
      id,
      ...(ms.data.title !== undefined ? { title: ms.data.title } : {}),
      ...(ms.data.summary !== undefined ? { summary: ms.data.summary } : {}),
      ...(ms.data.preview !== undefined ? { preview: ms.data.preview } : {}),
    }
    this.after.push(seg)
    this.summary += ms.data.summary ?? `[合并转发: ${id}]`
  }
}

export class PhiliaToMilky {
  before: (string | Philia.Message.MessageSegment)[]
  after: Milky.Message.OutgoingSegment[] = []
  summary = ""
  file_id?: string[]

  constructor(
    public impl: Impl,
    public scene: Philia.Event.Message["scene"],
    public id: (Philia.Contact.User | Philia.Contact.Group)["id"],
    message: Philia.Message.Message,
  ) {
    this.before = Array.isArray(message) ? message : [message]
  }

  async convert() {
    for (const i of this.before) {
      if (i === null || i === undefined) continue
      if (typeof i === "object" && typeof this[i.type] === "function")
        await this[i.type](i as never)
      else this._text(i)
    }
    return this
  }

  _text(text: any) {
    text = String(text)
    if (!text.length) return
    this.after.push({ type: "text", data: { text } })
    this.summary += text
  }

  text(ms: Philia.Message.Text) {
    if (ms.markdown) {
      this.after.push({ type: "markdown", data: { content: ms.markdown } })
      this.summary += ms.data
    } else this._text(ms.data)
  }

  mention(ms: Philia.Message.Mention) {
    switch (ms.data) {
      case "user":
        this.after.push({ type: "mention", data: { user_id: +ms.id } })
        this.summary += `[提及: ${ms.id}]`
        break
      case "all":
        this.after.push({ type: "mention_all", data: {} })
        this.summary += `[提及全体成员]`
        break
    }
  }

  reply(ms: Philia.Message.Reply) {
    const { message_seq } = Common.decodeMessageID(ms.data)
    this.after.push({ type: "reply", data: { message_seq } })
    this.summary += ms.summary ? `[回复: ${ms.summary}(${ms.data})]` : `[回复: ${ms.data}]`
  }

  extend(ms: Philia.Message.Extend) {
    if (!ms.extend.startsWith("Milky.")) return
    const extend = ms.extend.replace("Milky.", "") as Milky.Message.OutgoingMessageExtend["type"]
    if (Milky.Message.OutgoingExtendArray.includes(extend)) {
      this.after.push(ms.data as Milky.Message.OutgoingSegment)
      this.summary += `[${(ms.data as Milky.Message.OutgoingSegment).type}: ${ms.data}]`
    }
  }

  platform(ms: Philia.Message.Platform) {
    this.summary += `[${ms.list}(${ms.mode}) 平台消息: ${ms.data}]`
    if (modeMatch(ms, "Milky"))
      if (Array.isArray(ms.data)) this.after.push(...(ms.data as Milky.Message.OutgoingSegment[]))
      else this.after.push(ms.data as Milky.Message.OutgoingSegment)
  }

  async _file<T extends Milky.Message.OutgoingMessageBase>(
    type: T["type"],
    ms: Philia.Message.AFile,
  ) {
    let ret: T
    switch (ms.data) {
      case "id":
        ret = {
          type,
          data: {
            uri: (await this.impl.handle.getFile({ id: ms.id as string })).url,
          },
        } as T
        break
      case "path":
        ret = {
          type,
          data: { uri: ms.path?.startsWith("file://") ? ms.path : `file://${ms.path}` },
        } as T
        break
      case "binary":
        ret = {
          type,
          data: {
            uri: toBase64Uri(ms.binary),
          },
        } as T
        break
      case "url":
        ret = { type, data: { uri: ms.url } } as T
        break
    }
    this.after.push(ret)
    return ret
  }

  async file(ms: Philia.Message.File | Philia.Message.Audio) {
    const ret = await this.impl.handle._sendFile({ scene: this.scene, id: this.id, data: ms })
    this.file_id ??= []
    this.file_id.push(ret)
    this.summary += ms.summary ?? `[文件: ${ms.name}]`
  }

  async image(ms: Philia.Message.Image) {
    const ret = await this._file<Milky.Message.OutgoingImage>("image", ms)
    if (ms.summary) ret.data.summary = ms.summary
    ret.data.sub_type = "normal"
    this.summary += ms.summary ?? `[图片: ${ms.name}]`
  }

  async voice(ms: Philia.Message.Voice) {
    await this._file<Milky.Message.OutgoingRecord>("record", ms)
    this.summary += ms.summary ?? `[语音: ${ms.name}]`
  }

  audio(ms: Philia.Message.Audio) {
    return this.file({ ...ms, summary: ms.summary ?? `[音频: ${ms.name}]` })
  }

  async video(ms: Philia.Message.File) {
    await this._file<Milky.Message.OutgoingVideo>("video", ms)
    this.summary += ms.summary ?? `[视频: ${ms.name}]`
  }

  async forward(ms: Philia.Message.ForwardSegment, depth = 0) {
    if (ms.data === "id") {
      this.after.push({
        type: "forward",
        data: {
          messages: [],
          ...(ms.title !== undefined ? { title: ms.title } : {}),
          ...(ms.summary !== undefined ? { summary: ms.summary } : {}),
          ...(ms.preview !== undefined ? { preview: ms.preview } : {}),
        },
      } as Milky.Message.OutgoingSegment)
      this.summary += ms.summary ?? `[合并转发: ${ms.id}]`
      return
    }
    if (depth >= 4 || !Array.isArray(ms.nodes) || !ms.nodes.length) {
      this.summary += ms.summary ?? "[合并转发]"
      return
    }
    const messages: Milky.Struct.OutgoingForwardedMessage[] = []
    for (const node of ms.nodes) {
      const inner = new PhiliaToMilky(this.impl, this.scene, this.id, node.message)
      for (const s of inner.before) {
        if (s === null || s === undefined) continue
        if (typeof s === "object" && s.type === "forward") {
          await inner.forward(s, depth + 1)
        } else if (typeof s === "object" && typeof inner[s.type] === "function") {
          await inner[s.type](s as never)
        } else {
          inner._text(s)
        }
      }
      if (!inner.after.length) continue
      messages.push({
        user_id: Number(node.user?.id) || 8e7,
        sender_name: node.user?.name || "匿名消息",
        name: node.user?.name || "匿名消息",
        segments: inner.after,
      })
    }
    this.after.push({
      type: "forward",
      data: {
        messages,
        ...(ms.title !== undefined ? { title: ms.title } : {}),
        ...(ms.summary !== undefined ? { summary: ms.summary } : {}),
        ...(ms.preview !== undefined ? { preview: ms.preview } : {}),
        ...(ms.prompt !== undefined ? { prompt: ms.prompt } : {}),
      },
    } as Milky.Message.OutgoingSegment)
    this.summary += ms.summary ?? `[合并转发: ${messages.length}条消息]`
  }

  button() {}
}
