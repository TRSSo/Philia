import { WebSocket } from "ws"
import type { HandleMap } from "#connect/common/type.js"
import type { Logger } from "#logger"
import * as Philia from "#project/project/philia.js"
import { createAPI, EventHandle } from "#protocol/common"
import { makeError } from "#util"
import * as Convert from "./convert/index.js"
import type { API } from "./type/index.js"

export default class Client {
  philia: Philia.Project

  url: URL
  ws!: WebSocket
  timeout = 6e4
  open = false

  api = createAPI<API.API>(this)
  handle = new Convert.API(this)
  event = new Convert.Event(this)
  event_handle: EventHandle

  constructor(
    public logger: Logger,
    philia: Philia.IConfig,
    url: string | URL,
    public access_token?: string,
  ) {
    this.philia = new Philia.Project(philia, this.handle as unknown as HandleMap)
    this.event_handle = new EventHandle(this.philia)
    this.url = url instanceof URL ? url : new URL(url)
  }

  event_promise?: ReturnType<typeof Promise.withResolvers<WebSocket.Event>>
  promiseEvent() {
    if (this.event_promise) return this.event_promise.promise
    this.event_promise = Promise.withResolvers()
    return this.event_promise.promise.finally(() => (this.event_promise = undefined))
  }

  _buildUrl(path: string) {
    const url = new URL(this.url)
    if (!url.pathname.endsWith("/")) url.pathname += "/"
    url.pathname += path
    return url
  }

  start() {
    if (this.open === true) return Promise.resolve()
    clearTimeout(this.reconnect_timeout)
    this.reconnect_timeout = undefined
    this.reconnect_delay ||= 5e3
    const url = this._buildUrl("event")
    if (this.access_token) url.searchParams.set("access_token", this.access_token)
    this.ws = new WebSocket(
      url,
      this.access_token ? { headers: { Authorization: `Bearer ${this.access_token}` } } : undefined,
    )
    this.logger.info(`WebSocket 正在连接 ${this.ws.url}`)
    this.ws.onopen = event => {
      this.open = true
      this.reconnect_delay = 5e3
      this.event_promise?.resolve(event)
      this.logger.info(`WebSocket 已连接 ${this.ws.url}`)
      this.philia.start().catch(err => this.logger.error(err))
    }
    this.ws.onerror = err => {
      this.logger.error("WebSocket 错误", err)
    }
    this.ws.onclose = event => {
      this.open = false
      this.logger.info(`WebSocket 已断开 ${event.reason}(${event.code})`)
      this.philia.stop().catch(err => this.logger.error(err))
      this.reconnect()
    }
    this.ws.onmessage = this.message.bind(this)
    return this.promiseEvent()
  }

  reconnect_delay = 5e3
  reconnect_timeout?: NodeJS.Timeout
  reconnect() {
    if (!this.reconnect_delay) {
      this.event_promise?.reject(new Error("WebSocket 已关闭"))
      return
    }
    this.logger.info(`WebSocket ${this.reconnect_delay / 1e3} 秒后重连`)
    clearTimeout(this.reconnect_timeout)
    this.reconnect_timeout = setTimeout(this.start.bind(this), this.reconnect_delay)
    this.reconnect_delay += 5e3
  }

  close() {
    clearTimeout(this.reconnect_timeout)
    this.reconnect_timeout = undefined
    this.reconnect_delay = 0
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
      this.open = false
      this.event_promise?.reject(new Error("WebSocket 已关闭"))
      return Promise.resolve()
    }
    if (!this.open && this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close()
      return this.promiseEvent().catch(() => {})
    }
    this.ws.close()
    return this.promiseEvent().catch(() => {})
  }

  async message(event: WebSocket.MessageEvent) {
    try {
      const data = JSON.parse(event.data.toString())
      this.logger.trace("WebSocket 消息", data)
      this.event_handle.handle(await this.event.convert(data))
    } catch (err) {
      this.logger.error("WebSocket 消息解析错误", event, err)
    }
  }

  async request<T extends keyof API.IAPI>(name: T, data: API.Request<T> = {}) {
    const url = new URL(this.url)
    if (!url.pathname.endsWith("/")) url.pathname += "/"
    url.pathname += `api/${name}`
    const headers: Record<string, string> = { "Content-Type": "application/json" }
    if (this.access_token) headers.Authorization = `Bearer ${this.access_token}`
    this.logger.trace("HTTP 请求", name, data)
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(this.timeout),
    })
    if (response.ok === false) {
      let bodyText = ""
      try {
        bodyText = await response.text()
      } catch {}
      throw makeError(`HTTP ${response.status} ${response.statusText || ""}`.trim(), {
        request: { name, data },
        response: { status: response.status, body: bodyText },
      })
    }
    const res: API.Response<T> = await response.json()
    this.logger.trace("HTTP 返回", name, res)
    if (res.retcode !== 0) {
      throw makeError((res as API.ResponseFailed).message, {
        request: { name, data },
        response: res,
      })
    }
    return (res as API.ResponseOK<T>).data
  }
}
