import type { IncomingMessage } from "node:http"
import { type WebSocket, WebSocketServer } from "ws"
import type { Client as PhiliaClient } from "#connect/common"
import type { Logger } from "#logger"
import type * as Philia from "#protocol/type"
import Client from "./client.js"

interface Provider {
  (): { client: PhiliaClient; selfId: string | number }
}

export default class Server {
  readonly wss: WebSocketServer
  readonly clients = new Set<Client>()

  constructor(
    public logger: Logger,
    public provider: Provider,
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
    const { client, selfId } = this.provider()
    const connected = new Client(this.logger, client, selfId, ws)
    this.clients.add(connected)
    ws.once("close", () => this.clients.delete(connected))
    return connected
  }

  publish(event: Philia.Event.Event) {
    return Promise.all([...this.clients].map(client => client.publish(event)))
  }

  async close() {
    await Promise.allSettled([...this.clients].map(client => client.close()))
    this.clients.clear()
    await new Promise<void>((resolve, reject) => {
      this.wss.close(error => (error ? reject(error) : resolve()))
    })
  }
}
