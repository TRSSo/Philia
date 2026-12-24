import type { Client } from "#connect/common"
import type * as Philia from "#project/project/philia.js"
import type { Contact, Event, Message } from "#protocol/type"
import { isEqualObj, modeMatch } from "#util"

type HandleMap = Omit<Event.Handle, "type" | "scene"> & { client: Client }

type CrossLangEvent = Event.Event & {
  member?: Partial<Contact.GroupMember>
  reaction?: Event.MessageReactionType
  file?: Partial<Message.File>
  data?: unknown
  mid?: string
  message_id?: string
  message?: Message.MessageSegment[]
  summary?: string
}

/**
 * 兼容跨语言（如 philia-rs）事件载荷差异：
 * - 群事件 `member` 字段合并至 `user`，并确保群事件 `user.card` 始终为字符串
 * - 字符串型时间戳规范化为数值秒
 * - 消息事件缺失可选 `summary` 时从 `text` 消息段合成摘要
 * - 消息回应通知 `reaction` 映射至 `data`、`mid` 映射至 `message_id`，并补齐默认 `type: "face"`
 * - 文件上传通知 `file` 补齐 `type: "file"`
 */
export function normalizeEvent<T extends Event.Event>(event: T): T {
  if (!event || typeof event !== "object") return event
  const raw = event as unknown as CrossLangEvent
  const rec = event as unknown as Record<string, unknown>

  if (typeof rec.time === "string") {
    const parsedTime = Number(rec.time.trim())
    if (Number.isFinite(parsedTime)) raw.time = parsedTime
  }

  if (raw.group && raw.user && typeof raw.user === "object") {
    const user = raw.user as unknown as Record<string, unknown>
    if (raw.member && typeof raw.member === "object") {
      for (const key of ["card", "role", "title", "mute_time"] as const) {
        const memberVal = raw.member[key]
        if (memberVal === undefined || memberVal === null) continue
        if (
          user[key] === undefined ||
          user[key] === null ||
          (key === "card" && user.card === "" && typeof memberVal === "string" && memberVal !== "")
        ) {
          user[key] = memberVal
        }
      }
    }
    if (typeof user.card !== "string") user.card = ""
  }

  if (raw.type === "message") {
    if (!Array.isArray(raw.message)) raw.message = []
    if (typeof raw.summary !== "string") {
      raw.summary = raw.message.reduce(
        (acc, cur) =>
          cur && cur.type === "text" && typeof cur.data === "string" ? acc + cur.data : acc,
        "",
      )
    }
  } else if (raw.type === "notice") {
    if (raw.data === undefined && raw.reaction !== undefined) raw.data = raw.reaction
    if (raw.data && typeof raw.data === "object") {
      const dataObj = raw.data as Record<string, unknown>
      if ("id" in dataObj && !dataObj.type) dataObj.type = "face"
    }
    if (raw.message_id === undefined && typeof raw.mid === "string") {
      raw.message_id = raw.mid
    }
    if (raw.file && typeof raw.file === "object" && !raw.file.type) {
      raw.file = { type: "file", ...raw.file }
    }
  }

  return event
}

export default class EventHandle {
  philia: Philia.Project
  handles = new Map<string, HandleMap[]>()
  constructor(philia: Philia.Project) {
    this.philia = philia
  }

  private normalizeValue(client: Client, rest: Omit<Event.Handle, "type" | "scene">): HandleMap {
    const value: Record<string, unknown> = { client }
    for (const [k, v] of Object.entries(rest)) {
      if (v !== undefined) {
        value[k] =
          (k === "uid" || k === "gid") && typeof v === "object" && v !== null
            ? structuredClone(v)
            : v
      }
    }
    return value as HandleMap
  }

  getList(client: Client): Event.Handle[] {
    const list: Event.Handle[] = []
    for (const [key, values] of this.handles) {
      const dot = key.indexOf(".")
      const type = (dot === -1 ? key : key.slice(0, dot)) as Event.Handle["type"]
      const scene = (dot === -1 ? "" : key.slice(dot + 1)) as Event.Handle["scene"]
      for (const { client: itemClient, ...rest } of values) {
        if (itemClient !== client) continue
        const entry: Event.Handle = scene ? { type, scene, ...rest } : { type, ...rest }
        if (entry.uid) entry.uid = structuredClone(entry.uid)
        if (entry.gid) entry.gid = structuredClone(entry.gid)
        list.push(entry)
      }
    }
    return list
  }

  receive(event: Event.Handle | Event.Handle[], client: Client): Event.Handle[] {
    for (const i of event ? (Array.isArray(event) ? event : [event]) : []) {
      const { type, scene, ...rest } = i
      const key = `${type}.${scene || ""}`
      const value = this.normalizeValue(client, rest)
      const values = this.handles.get(key)

      if (values) {
        if (!values.some(j => isEqualObj(value, j, 3))) values.push(value)
      } else {
        this.handles.set(key, [value])
      }
    }
    return this.getList(client)
  }

  unreceive(event: Event.Handle | Event.Handle[], client: Client): Event.Handle[] {
    for (const i of event ? (Array.isArray(event) ? event : [event]) : []) {
      const { type, scene, ...rest } = i
      const key = `${type}.${scene || ""}`
      const values = this.handles.get(key)

      if (!values) continue
      const value = this.normalizeValue(client, rest)
      const index = values.findIndex(j => isEqualObj(value, j, 3))
      if (index === -1) continue
      values.splice(index, 1)
      if (!values.length) this.handles.delete(key)
    }
    return this.getList(client)
  }

  handle(event: Event.Event) {
    for (const [key, handles] of [
      [`${event.type}.`, this.handles.get(`${event.type}.`)],
      [`${event.type}.${event.scene}`, this.handles.get(`${event.type}.${event.scene}`)],
    ] as const) {
      if (!handles) continue
      for (let index = 0; index < handles.length; ) {
        const i = handles[index]
        if (!this.philia.clients.has(i.client)) {
          handles.splice(index, 1)
          continue
        }
        index++
        if (i.uid && !(event.user?.id && modeMatch(i.uid, event.user.id))) continue
        if (i.gid && !(event.group?.id && modeMatch(i.gid, event.group.id))) continue
        try {
          Promise.resolve(i.client.request(i.handle, event)).catch(err =>
            i.client.logger.error("处理事件错误", err),
          )
        } catch (err) {
          i.client.logger.error("处理事件错误", err)
        }
      }
      if (!handles.length) this.handles.delete(key)
    }
  }
}
