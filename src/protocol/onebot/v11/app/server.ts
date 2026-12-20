import type { IncomingMessage } from "node:http"
import { type WebSocket, WebSocketServer } from "ws"
import type { Logger } from "#logger"
import type * as Philia from "#protocol/type"
import { promiseEvent } from "#util"
import Client from "./client.js"

type Bridge = ConstructorParameters<typeof Client>[1]

export default class Server {
  readonly wss: WebSocketServer
  readonly clients = new Set<Client>()

  constructor(
    public logger: Logger,
    public bridge: Bridge,
    path: number,
    opts?: ConstructorParameters<typeof WebSocketServer>[0],
  ) {
    this.wss = new WebSocketServer({ ...opts, port: path })
      .on("listening", () => this.logger.info(`WebSocket 服务器已监听端口 ${path}`))
      .on("connection", this.connected.bind(this))
      .on("error", error => this.logger.error("WebSocket 服务器错误", error))
      .on("close", () => this.logger.info("WebSocket 服务器已关闭"))
  }

  connected(ws: WebSocket, _request: IncomingMessage) {
    this.logger.info("WebSocket 应用端已连接")
    const client = new Client(this.logger, this.bridge, ws)
    this.clients.add(client)
    ws.once("close", () => this.clients.delete(client))
    return client
  }

  publish(event: Philia.Event.Event) {
    return Promise.all([...this.clients].map(client => client.publish(event)))
  }

  close() {
    for (const client of this.clients) client.close()
    this.clients.clear()
    this.wss.close()
    return promiseEvent<void>(this.wss, "close", "error")
  }
}
