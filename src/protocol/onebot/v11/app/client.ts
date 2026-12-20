import { WebSocket } from "ws"
import type { Logger } from "#logger"
import type * as Philia from "#protocol/type"
import { promiseEvent } from "#util"
import type { APIConverter } from "./api.js"
import Protocol from "./protocol.js"

type Bridge = APIConverter | (() => APIConverter)

export default class Client {
  readonly protocol: Protocol

  constructor(
    public logger: Logger,
    public bridge: Bridge,
    public ws: WebSocket,
  ) {
    this.protocol = new Protocol(this)
    this.listener()
  }

  get open() {
    return this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CLOSING
  }

  getBridge() {
    return typeof this.bridge === "function" ? this.bridge() : this.bridge
  }

  listener() {
    this.ws.onerror = error => this.logger.error("WebSocket 错误", error)
    this.ws.onclose = event => this.logger.info(`WebSocket 已断开 ${event.reason}(${event.code})`)
    this.ws.onmessage = this.message.bind(this)
  }

  close() {
    this.ws.close()
    return promiseEvent<void>(this.ws, "close", "error")
  }

  async message(event: WebSocket.MessageEvent) {
    try {
      const data = JSON.parse(event.data.toString())
      this.logger.trace("WebSocket 消息", data)
      await this.protocol.handle(data)
    } catch (error) {
      this.logger.error("WebSocket 消息解析错误", event.data, error)
    }
  }

  publish(event: Philia.Event.Event) {
    return this.protocol.publish(event)
  }
}
