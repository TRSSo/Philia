import fs from "node:fs/promises"
import type * as Philia from "#protocol/type"
import { modeMatch } from "#util"
import type { Client } from "../app.js"
import { lock } from "../common.js"
import type { Contactable } from "../contact/contactable.js"
import type { MemberInfo } from "../contact/types.js"
import type { MessageRet } from "../event/types.js"
import {
  type AtElem,
  type BaseMessageElem,
  type Button,
  type ButtonElem,
  ExtendArray,
  type ExtendMessageElem,
  type FileElem,
  type ForwardNode,
  type ImageElem,
  type MarkdownElem,
  type MessageElem,
  type PlatformElem,
  type PttElem,
  type Quotable,
  type ReplyElem,
  type Sendable,
  segment,
  type TextElem,
  type VideoElem,
} from "./elements.js"
import type { Message } from "./message.js"

/** 消息转换器 */
export class OICQtoPhilia {
  /** 转换前的消息 */
  before: (string | MessageElem)[]
  /** 转换后的消息 */
  after: Philia.Message.MessageSegment[] = []
  /** 长度(字符) */
  length = 0
  /** 预览文字 */
  brief = ""
  /** 是否已发出 */
  response?: MessageRet

  constructor(
    protected readonly c: Contactable,
    content: Sendable,
    source?: Quotable,
  ) {
    lock(this, "c")
    if (source) this.quote(source)
    this.before = Array.isArray(content) ? content : [content]
  }

  async convert() {
    for (const i of this.before) {
      if (typeof i !== "object") this._text(i)
      else if (typeof this[(i as BaseMessageElem).type] === "function")
        await this[(i as BaseMessageElem).type](i as never)
      else if (ExtendArray.includes((i as ExtendMessageElem).type))
        this.extend(i as ExtendMessageElem)
      else this._text(i)
    }
    return this.after
  }

  extend(data: ExtendMessageElem) {
    this.after.push({ type: "extend", extend: `OICQ.${data.type}`, data })
    this.brief += `[${data.type}: ${data}]`
  }

  platform(data: PlatformElem) {
    this.after.push(data)
    this.brief += `[${data.type}: ${data.list} ${data}]`
  }

  _text(text: any, markdown?: string) {
    const ms: Philia.Message.Text = { type: "text", data: String(text) }
    if (!ms.data.length) return
    if (markdown) ms.markdown = markdown
    this.after.push(ms)
    this.length += ms.data.length
    this.brief += ms.data
  }

  text(ms: TextElem) {
    this._text(ms.text, ms.markdown)
  }

  at(ms: AtElem) {
    const qq = String(ms.qq)
    let { text = "" } = ms
    if (qq === "all") {
      this.brief += `[提及全体成员]`
      this.after.push({ type: "mention", data: "all" })
      return
    }

    if (!text) {
      let info: MemberInfo | undefined
      if (!this.c.dm && this.c.target) info = this.c.client.gml.get(this.c.target)?.get(qq)
      info ??= this.c.client.fl.get(qq) as MemberInfo
      if (info) text = info.card || info.nickname
    }

    if (ms.dummy) return this._text(`@${text}`)
    this.brief += `[提及: ${text}(${qq})]`
    this.after.push({ type: "mention", data: "user", id: qq, name: text })
  }

  static readonly MAX_INLINE_FILE_BYTES = 16 * 1024 * 1024

  async _prepareFile<T extends Philia.Message.AFile>(ms: {
    type: string
    file: string | Buffer
    fid?: string
  }) {
    const data = { raw: { ...ms }, type: ms.type, data: "binary" } as T

    if (ms.fid) {
      data.data = "id"
      data.id = ms.fid
    } else if (Buffer.isBuffer(ms.file)) {
      data.binary = ms.file
      delete data.raw.file
    } else if (ms.file.startsWith("base64://")) {
      data.binary = Buffer.from(ms.file.replace("base64://", ""), "base64")
      delete data.raw.file
    } else if (ms.file.match(/^https?:\/\//)) {
      data.data = "url"
      data.url = ms.file
    } else {
      const file = ms.file.replace(/^file:\/\//, "")
      const stat = await fs.stat(file).catch(() => undefined)
      if (stat?.isFile()) {
        if (stat.size > OICQtoPhilia.MAX_INLINE_FILE_BYTES) {
          data.data = "path"
          data.path = file
          data.size = stat.size
        } else {
          data.binary = await fs.readFile(file)
          data.size = stat.size
        }
      } else {
        data.data = "path"
        data.path = file
      }
    }
    return data
  }

  async file(ms: FileElem) {
    this.after.push(await this._prepareFile<Philia.Message.File>(ms))
    this.brief += "[文件]"
  }

  async image(ms: ImageElem) {
    this.after.push(await this._prepareFile<Philia.Message.Image>(ms))
    this.brief += "[图片]"
  }

  async record(ms: PttElem) {
    this.after.push(await this._prepareFile<Philia.Message.Voice>({ ...ms, type: "voice" }))
    this.brief += "[语音]"
  }

  async video(ms: VideoElem) {
    this.after.push(await this._prepareFile<Philia.Message.Video>(ms))
    this.brief += "[视频]"
  }

  async node(ms: ForwardNode, depth = 0) {
    if (depth >= 4) {
      this.brief += "[合并转发]"
      return
    }
    const items = Array.isArray(ms.data) ? ms.data : [ms.data]
    const nodes: Philia.Message.Forward[] = []
    for (const item of items) {
      if (!item) continue
      const inner = new OICQtoPhilia(this.c, item.message)
      for (const seg of inner.before) {
        if (typeof seg !== "object") inner._text(seg)
        else if ((seg as BaseMessageElem).type === "node")
          await inner.node(seg as ForwardNode, depth + 1)
        else if (typeof inner[(seg as BaseMessageElem).type] === "function")
          await inner[(seg as BaseMessageElem).type](seg as never)
        else if (ExtendArray.includes((seg as ExtendMessageElem).type))
          inner.extend(seg as ExtendMessageElem)
        else inner._text(seg)
      }
      if (!inner.after.length) continue
      nodes.push({
        message: inner.after,
        time: item.time,
        user: { id: item.user_id, name: item.nickname as string },
      })
    }
    if (nodes.length) {
      this.after.push({
        type: "forward",
        data: "nodes",
        nodes,
        summary: `查看${nodes.length}条转发消息`,
      })
      this.brief += `[合并转发: ${nodes.length}条消息]`
    }
  }

  markdown(ms: MarkdownElem) {
    this.after.push({
      type: "text",
      data: ms.content,
      markdown: ms.content,
    })
    this.brief += "[Markdown]"
  }

  _button(ms: Button) {
    const button = {
      QQBot: ms,
      text: ms.render_data.label,
      clicked_text: ms.render_data.visited_label,
    } as unknown as Philia.Message.ButtonType

    switch (ms.action.type) {
      case 0:
        button.link = ms.action.data
        break
      case 1:
        button.callback = ms.action.data
        break
      case 2:
        button.input = ms.action.data
        button.send = ms.action.enter
        break
    }

    if (ms.action.permission) {
      if (ms.action.permission.type === 1) button.permission = "admin"
      else button.permission = ms.action.permission.specify_user_ids
    }

    return button
  }

  button(ms: ButtonElem) {
    const data =
      ms.data || ms.content?.rows.map(row => row.buttons.map(this._button.bind(this))) || []
    this.after.push({ type: "button", data })
    this.brief += "[按钮]"
  }

  reply(ms: ReplyElem) {
    this.after.push({ type: "reply", data: ms.id, summary: ms.text })
    this.brief += `[提及: ${ms.text ? `${ms.text}(${ms.id})` : ms.id}]`
  }

  quote(ms: Quotable) {
    if (ms.message_id)
      this.reply({
        id: ms.message_id,
        text:
          (ms as Message).raw_message || (typeof ms.message === "string" ? ms.message : undefined),
      } as ReplyElem)
  }
}

export class PhiliaToOICQ {
  before: (string | Philia.Message.MessageSegment)[]
  after: MessageElem[] = []
  brief = ""
  content = ""
  /** 引用回复 */
  source?: Quotable
  atme = false
  atall = false

  constructor(
    protected readonly c: Client,
    message: Philia.Message.Message,
  ) {
    lock(this, "c")
    this.before = Array.isArray(message) ? message : [message]
  }

  async convert() {
    for (const i of this.before) {
      if (typeof i === "object" && typeof this[i.type] === "function")
        await this[i.type](i as never)
      else this.after.push(segment.text(i))
    }
  }

  text(ms: Philia.Message.Text) {
    this.after.push(segment.text(ms.data, ms.markdown))
    this.brief += ms.data
  }

  mention(ms: Philia.Message.Mention) {
    if (ms.data === "all") {
      this.after.push(segment.at("all"))
      this.brief += "@全体成员"
      this.atall = true
      return
    }
    this.after.push(segment.at(ms.id as string, ms.name))
    this.brief += ms.name ? `@${ms.name}(${ms.id})` : `@${ms.id}`
    if (ms.id === this.c.uin) this.atme = true
  }

  async reply(ms: Philia.Message.Reply) {
    this.after.push(segment.reply(ms.data, ms.summary))
    this.brief += ms.summary ? `[回复: ${ms.summary}(${ms.data})]` : `[回复: ${ms.data}]`
    const source = await this.c.api.getMsg({ id: ms.data }).catch(() => undefined)
    if (source?.user)
      this.source = {
        ...source,
        user_id: source.user.id,
        message_id: source.id,
      } as unknown as Quotable
  }

  _button(button: Philia.Message.ButtonType) {
    if (button.QQBot) return button.QQBot

    const msg: any = {
      id: button.id,
      render_data: {
        label: button.text,
        visited_label: button.clicked_text || "",
      },
    }

    if (button.input)
      msg.action = {
        type: 2,
        permission: { type: 2 },
        data: button.input,
        enter: button.send,
      }
    else if (button.callback)
      msg.action = {
        type: 1,
        permission: { type: 2 },
        data: button.callback,
      }
    else if (button.link)
      msg.action = {
        type: 0,
        permission: { type: 2 },
        data: button.link,
      }
    else return false

    if (button.permission) {
      if (button.permission === "admin") {
        msg.action.permission.type = 1
      } else {
        msg.action.permission.type = 0
        msg.action.permission.specify_user_ids = Array.isArray(button.permission)
          ? button.permission
          : [button.permission]
      }
    }
    return msg
  }

  button(ms: Philia.Message.Button) {
    this.after.push(
      Object.assign(ms, segment.button(ms.data.map(i => i.map(this._button.bind(this))))),
    )
    this.brief += "[按钮]"
  }

  extend(ms: Philia.Message.Extend) {
    if (ms.extend.startsWith("OICQ.")) {
      this.after.push(ms.data as MessageElem)
      this.brief += `[${(ms.data as MessageElem).type}: ${ms.data}]`
    } else {
      this.after.push(ms)
      this.brief += `[${ms.extend} 扩展消息: ${ms.data}]`
    }
  }

  platform(ms: Philia.Message.Platform) {
    this.brief += `[${ms.list}(${ms.mode}) 平台消息: ${ms.data}]`
    if (modeMatch(ms, "OICQ"))
      if (Array.isArray(ms.data)) this.after.push(...(ms.data as MessageElem[]))
      else this.after.push(ms.data as MessageElem)
    else this.after.push(ms)
  }

  markdown(ms: { content?: string; data?: string; params?: unknown }) {
    const content = typeof ms.content === "string" ? ms.content : String(ms.data ?? "")
    this.after.push(segment.markdown(content, ms.params as never))
    this.brief += content || "[Markdown]"
  }

  async _file(
    type: BaseMessageElem["type"],
    ms: Philia.Message.AFile & { fid?: string },
    depth = 0,
    maxDepth = 1,
  ): Promise<void> {
    const meta: Record<string, unknown> = {}
    if (ms.name !== undefined) meta.name = ms.name
    if (ms.url !== undefined) meta.url = ms.url
    if (ms.id !== undefined || ms.fid !== undefined) meta.fid = ms.fid ?? ms.id
    if (ms.size !== undefined) meta.size = ms.size

    switch (ms.data) {
      case "id": {
        if (depth >= maxDepth) {
          this.after.push({ type, file: ms.id ?? "", ...meta } as BaseMessageElem)
          return
        }
        const resolved = (await this.c.api.getFile({ id: ms.id as string })) as {
          data?: string
          id?: string
          name?: string
          url?: string
          size?: number
        } | null
        if (!resolved || (resolved.data === "id" && resolved.id === ms.id)) {
          this.after.push({ type, file: ms.id ?? "", ...meta } as BaseMessageElem)
          return
        }
        const merged = {
          ...ms,
          ...resolved,
          name: resolved.name || ms.name,
          url: resolved.url ?? ms.url,
          size: resolved.size ?? ms.size,
          fid: ms.fid ?? ms.id,
        } as Philia.Message.AFile & { fid?: string }
        return this._file(type, merged, depth + 1, maxDepth)
      }
      case "path":
        this.after.push({ type, file: ms.path, ...meta } as BaseMessageElem)
        return
      case "binary":
        this.after.push({ type, file: ms.binary, ...meta } as BaseMessageElem)
        return
      case "url":
        this.after.push({ type, file: ms.url, ...meta } as BaseMessageElem)
        return
    }
  }

  file(ms: Philia.Message.File) {
    this.brief += ms.summary ?? `[文件: ${ms.name}]`
    return this._file("file", ms)
  }

  image(ms: Philia.Message.Image) {
    this.brief += ms.summary ?? `[图片: ${ms.name}]`
    return this._file("image", ms)
  }

  voice(ms: Philia.Message.Voice) {
    this.brief += ms.summary ?? `[语音: ${ms.name}]`
    return this._file("record", ms)
  }

  audio(ms: Philia.Message.Audio) {
    this.brief += ms.summary ?? `[音频: ${ms.name}]`
    return this._file("file", ms)
  }

  video(ms: Philia.Message.File) {
    this.brief += ms.summary ?? `[视频: ${ms.name}]`
    return this._file("video", ms)
  }

  forward(ms: Philia.Message.ForwardSegment) {
    if (ms.data === "id") {
      this.after.push({ type: "forward", id: ms.id } as unknown as MessageElem)
      this.brief += ms.summary ?? `[合并转发: ${ms.id}]`
      return
    }
    this.after.push({ type: "node", data: ms.nodes } as unknown as MessageElem)
    this.brief += ms.summary ?? `[合并转发: ${ms.nodes.length}条消息]`
  }
}
