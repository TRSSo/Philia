import type { Client } from "#connect/common"
import type * as Philia from "#project/project/philia.js"
import type { Event } from "#protocol/type"
import { isEqualObj, modeMatch } from "#util"

type HandleMap = Omit<Event.Handle, "type" | "scene"> & { client: Client }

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
