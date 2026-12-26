import fs from "node:fs/promises"
import path from "node:path"
import { ulid } from "ulid"
import type { Message } from "#protocol/type"
import { isJsonBuffer, modeMatch } from "#util"
import type Impl from "../impl.js"

const MESSAGE_TYPES = new Set([
  "text",
  "mention",
  "reply",
  "button",
  "extend",
  "platform",
  "file",
  "image",
  "audio",
  "voice",
  "video",
  "forward",
])

export default class PhiliaToTTY {
  message: (string | Message.MessageSegment)[]
  summary = ""

  constructor(
    public impl: Impl,
    message: Message.Message,
  ) {
    this.message = Array.isArray(message) ? message : [message]
  }

  async convert(message: Message.Message = this.message) {
    if (Array.isArray(message)) {
      for (const i of message) await this.convert(i)
    } else if (message === null || typeof message !== "object")
      this.text({ data: message } as Message.Text)
    else if (MESSAGE_TYPES.has((message as Message.MessageSegment).type))
      await this[(message as Message.MessageSegment).type](message as never)
    else this.text({ data: JSON.stringify(message) } as Message.Text)
    return this.summary
  }

  forward(ms: Message.ForwardSegment) {
    if (ms.data === "id") {
      this.summary += ms.summary ?? `[合并转发: ${ms.id}]`
      return
    }
    const label = ms.title ?? ms.summary ?? "合并转发"
    this.summary += `[${label}: ${ms.nodes.length} 条消息]`
  }

  text(ms: Message.Text) {
    this.summary += ms.data
  }

  mention(ms: Message.Mention) {
    switch (ms.data) {
      case "user":
        this.summary += `[提及: ${ms.name ? `${ms.name}(${ms.id})` : ms.id}]`
        break
      case "all":
        this.summary += `[提及全体成员]`
        break
    }
  }

  reply(ms: Message.Reply) {
    this.summary += `[回复: ${ms.summary ? `${ms.summary}(${ms.data})` : ms.data}]`
  }

  button(ms: Message.Button) {
    this.summary += `[按钮: ${JSON.stringify(ms.data)}]`
  }

  extend(ms: Message.Extend) {
    this.summary += `[扩展消息 ${ms.extend}: ${JSON.stringify(ms.data)}]`
  }

  async platform(ms: Message.Platform) {
    if (modeMatch(ms, "tty")) await this.convert(ms.data as Message.Message)
  }

  async file(ms: Message.AFile, name = "文件"): Promise<void> {
    if (!this.impl.path) {
      this.summary += ms.summary ?? `[${name}: ${ms.name}]`
      return
    }
    try {
      switch (ms.data) {
        case "id":
          return this.file(await this.impl.handle.getFile({ id: ms.id as string }), name)
        case "binary": {
          const dir = path.join(this.impl.path, "data")
          await fs.mkdir(dir, { recursive: true })
          const save_path = path.join(dir, `${ulid()}-${ms.name || "Buffer"}`)
          const rawBinary: unknown = ms.binary
          const binary =
            typeof rawBinary === "string"
              ? Buffer.from(rawBinary.replace("base64://", ""), "base64")
              : Buffer.isBuffer(rawBinary)
                ? rawBinary
                : rawBinary instanceof Uint8Array
                  ? Buffer.from(rawBinary)
                  : isJsonBuffer(rawBinary)
                    ? Buffer.from(rawBinary.data)
                    : Buffer.from(String(rawBinary ?? ""))
          await fs.writeFile(save_path, binary)
          this.summary += `[${name}: ${save_path}]`
          return
        }
        case "url":
          return this.file(
            {
              name: ms.name || path.basename(new URL(ms.url as string).pathname),
              data: "binary",
              binary: Buffer.from(await (await fetch(ms.url as string)).arrayBuffer()),
            } as unknown as Message.File,
            name,
          )
        case "path": {
          const dir = path.join(this.impl.path, "data")
          await fs.mkdir(dir, { recursive: true })
          const save_path = path.join(
            dir,
            `${ulid()}-${ms.name || path.basename(ms.path as string)}`,
          )
          await fs.copyFile(ms.path as string, save_path)
          this.summary += `[${name}: ${save_path}]`
          return
        }
      }
    } catch (err) {
      this.impl.logger.error(`${name}保存错误`, ms, err)
    }
  }

  image(ms: Message.Image) {
    return this.file(ms, "图片")
  }

  audio(ms: Message.Audio) {
    return this.file(ms, "音频")
  }

  voice(ms: Message.Voice) {
    return this.file(ms, "语音")
  }

  video(ms: Message.Video) {
    return this.file(ms, "视频")
  }
}
