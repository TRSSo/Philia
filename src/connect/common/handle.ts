import { isPromise } from "node:util/types"
import { getAllProps, Loging, makeError, toJSON } from "#util"
import type Client from "./client.js"
import * as type from "./type.js"

function getAsyncResult(value: unknown): PromiseLike<unknown> | undefined {
  if (isPromise(value)) return value
  if (value === null || (typeof value !== "object" && typeof value !== "function")) return

  const then = (value as PromiseLike<unknown>).then
  if (typeof then !== "function") return

  // Preserve the receiver and let await assimilate the captured method without reading it twice.
  // biome-ignore lint/suspicious/noThenProperty: This internal wrapper is intentionally awaited.
  return { then: (...args) => Reflect.apply(then, value, args) }
}

export default class Handle {
  default_handle: [keyof type.HandleMap, type.HandleMap[keyof type.HandleMap]][] = [
    ["heartbeat", () => {}],
    ["getHandleList", () => Array.from(this.map.keys())],
    [
      "default",
      (name: string) => {
        throw new type.CError("NotFoundError", `处理器 ${name} 不存在`)
      },
    ],
  ]
  map = new Map(this.default_handle)
  private replyCache = new Map<string, type.Reply>()
  private replyExpiry = new Map<string, NodeJS.Timeout>()
  private session = 0

  constructor(
    handle: type.HandleMap,
    public client: Client,
  ) {
    this.setMap(handle)
  }

  /**
   * 设置处理器
   * @param name 名称
   * @param handle 函数
   */
  set(...args: Parameters<typeof this.map.set>) {
    return this.map.set(...args)
  }

  /**
   * 设置处理器对象
   * @param handle \{ 名称: 函数 }
   */
  setMap(handle: type.HandleMap) {
    for (const i of getAllProps(handle))
      if (typeof handle[i] === "function") this.set(i, handle[i].bind(handle))
  }

  /**
   * 设置单次处理器
   * @param name 名称
   * @param handle 函数
   */
  setOnce(name: Parameters<typeof this.map.set>[0], handle: Parameters<typeof this.map.set>[1]) {
    return this.map.set(name, (...args) => {
      this.map.delete(name)
      return typeof handle === "function" ? handle(...args) : handle
    })
  }

  /**
   * 删除处理器
   * @param name 名称或名称数组
   */
  del(name: Parameters<typeof this.map.delete>[0] | Parameters<typeof this.map.delete>[0][]) {
    if (Array.isArray(name)) return name.map(this.map.delete.bind(this.map))
    return this.map.delete(name)
  }

  /** 清空处理器 */
  clear() {
    this.map = new Map(this.default_handle)
  }

  resetSession() {
    this.session++
    for (const timer of this.replyExpiry.values()) clearTimeout(timer)
    this.replyCache.clear()
    this.replyExpiry.clear()
  }

  data(req: type.Status, sizeBytes = 0) {
    this.client.logger.trace("接收", req)
    this.client.frame_observer?.({ client: this.client, direction: "rx", frame: req, sizeBytes })
    switch (req.code) {
      case type.EStatus.Request: {
        const cached = this.replyCache.get(req.id)
        if (cached) return this.client.send(cached)
        const session = this.session
        return this.request(req, (code, data) => {
          // A handler may finish after its connection was replaced.
          if (session === this.session && this.client.open) this.reply(req, code, data)
        })
      }
      case type.EStatus.Response:
        return this.response(req)
      case type.EStatus.Async:
        return this.async(req)
      case type.EStatus.Error:
        return this.error(req)
      default:
        throw TypeError("不支持的数据类型")
    }
  }

  reply(req: type.Request, code: type.Reply["code"], data?: type.Response["data"]) {
    const reply = { id: req.id, code, data } as type.Reply
    this.client.send(reply)
    this.replyCache.set(req.id, reply)
    if (code !== type.EStatus.Async) {
      this.replyExpiry.set(
        req.id,
        setTimeout(() => {
          this.replyCache.delete(req.id)
          this.replyExpiry.delete(req.id)
        }, this.client.timeout.idle).unref(),
      )
    }
  }

  async request(
    req: type.Request,
    reply: (code: type.Reply["code"], data?: type.Response["data"]) => void,
  ) {
    try {
      const handle = this.map.get(req.name)
      let res: type.Response["data"]
      if (handle !== undefined) {
        if (typeof handle === "function") {
          this.client.logger.debug(
            `执行处理器 ${req.name}(${req.data === undefined ? "" : Loging(req.data)})`,
          )
          res = handle(req.data, this.client)
        } else {
          this.client.logger.debug(`得到值 ${req.name} => ${Loging(handle)}`)
          res = handle
        }
      } else {
        this.client.logger.debug(
          `执行默认处理器 (${Loging(req.name)}${req.data === undefined ? "" : `, ${Loging(req.data)}`})`,
        )
        res = (this.map.get("default") as type.HandleDefault)(req.name, req.data, this.client)
      }

      const pending = getAsyncResult(res)
      if (pending) {
        reply(type.EStatus.Async)
        res = await pending
      }
      return reply(type.EStatus.Response, res)
    } catch (err) {
      let error: type.Error["data"] = {
        name: "HandleError",
        message: `处理器 ${req.name} 错误: ${err}`,
      }
      if (err instanceof Error) {
        Object.assign(error, err)
        error.error = err.stack
      } else if (err instanceof type.CError) {
        error = err.data
      } else {
        error.error = toJSON(err)
      }
      return reply(type.EStatus.Error, error)
    }
  }

  getCache(req: type.Base<type.EStatus>) {
    const cache = this.client.cache.get(req.id)
    return cache
  }

  response(req: type.Response) {
    const cache = this.getCache(req)
    if (!cache) return
    clearTimeout(cache.timeout)
    cache.resolve(req.data)
  }

  async(req: type.Async) {
    const cache = this.getCache(req)
    if (cache) this.client.acknowledge(cache, req.time ? req.time * 1e3 : this.client.timeout.wait)
  }

  error(req: type.Error) {
    const cache = this.getCache(req)
    if (!cache) return
    clearTimeout(cache.timeout)
    cache.reject(makeError(req.data.message, { ...req.data, request: cache.data }))
  }
}
