import { type ClientOptions, WebSocket } from "ws"
import type { Client as PhiliaClient } from "#connect/common"
import type { Logger } from "#logger"
import { createAPI } from "#protocol/common"
import type * as Philia from "#protocol/type"
import { promiseEvent } from "#util"
import * as Convert from "./index.js"
import Protocol from "./protocol.js"

export default class Client {
  readonly api: ReturnType<typeof createAPI<Philia.API.API>>
  readonly handle: Convert.APIConverter
  readonly event_handle: Convert.EventConverter
  readonly protocol: Protocol
  path?: string
  ws: WebSocket

  constructor(
    public logger: Logger,
    public philia: PhiliaClient,
    public self_id: string | number,
    ws: string | WebSocket,
    opts?: ClientOptions,
  ) {
    if (typeof ws === "string") {
      this.path = ws
      const headers = {
        "X-Self-Id": String(self_id),
        "X-Client-Role": "Universal",
        ...(opts?.headers ?? {}),
      }
      this.ws = new WebSocket(ws, { ...opts, headers })
    } else {
      this.ws = ws
    }
    this.api = createAPI<Philia.API.API>(this.philia)
    this.handle = new Convert.APIConverter(this)
    this.event_handle = new Convert.EventConverter(this.self_id)
    this.protocol = new Protocol(this)
    this.listener()
  }

  get open() {
    return this.ws?.readyState === WebSocket.OPEN || this.ws?.readyState === WebSocket.CLOSING
  }

  listener() {
    this.ws.on("error", error => this.logger.error("WebSocket 错误", error))
    this.ws.on("close", (code, reason) => this.logger.info(`WebSocket 已断开 ${reason}(${code})`))
    this.ws.on("message", data => this.message({ data } as WebSocket.MessageEvent))
    const sendConnect = () => {
      this.ws.send(
        JSON.stringify({
          meta_event_type: "lifecycle",
          post_type: "meta_event",
          sub_type: "connect",
          self_id: Number(this.self_id) || 0,
          time: Math.floor(Date.now() / 1000),
        }),
      )
    }
    if (this.ws.readyState === WebSocket.OPEN) sendConnect()
    else if (this.ws.readyState === WebSocket.CONNECTING) this.ws.once("open", sendConnect)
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
}
