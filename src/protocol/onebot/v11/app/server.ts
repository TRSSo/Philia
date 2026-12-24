import type { IncomingMessage } from "node:http"
import { type WebSocket, WebSocketServer } from "ws"
import type { Client as PhiliaClient } from "#connect/common"
import type { Logger } from "#logger"
import type * as Philia from "#protocol/type"
import { promiseEvent } from "#util"
import Client from "./client.js"

function checkOneBotAuth(req: IncomingMessage, token?: string) {
  if (!token) return true
  const auth = req.headers.authorization
  if (auth) {
    const match = /^(?:Bearer|Token)\s+(.+)$/i.exec(auth.trim())
    if (match && match[1] === token) return true
  }
  const url = URL.parse(req.url ?? "/", "http://localhost")
  return url?.searchParams.get("access_token") === token
}

export default class Server {
  readonly wss: WebSocketServer
  readonly clients = new Set<Client>()

  constructor(
    public logger: Logger,
    public philia: PhiliaClient,
    public self_id: string | number,
    path: number,
    opts?: ConstructorParameters<typeof WebSocketServer>[0] & { access_token?: string },
  ) {
    const { access_token, ...wsOpts } = opts ?? {}
    this.wss = new WebSocketServer({
      ...wsOpts,
      port: path,
      ...(access_token
        ? {
            verifyClient: ({ req }, cb) => {
              const ok = checkOneBotAuth(req, access_token)
              if (!ok) cb(false, 401, "Unauthorized")
              else cb(true)
            },
          }
        : {}),
    })
      .on("listening", () => this.logger.info(`WebSocket 服务器已监听端口 ${path}`))
      .on("connection", this.connected.bind(this))
      .on("error", error => this.logger.error("WebSocket 服务器错误", error))
      .on("close", () => this.logger.info("WebSocket 服务器已关闭"))
  }

  connected(ws: WebSocket, _request: IncomingMessage) {
    this.logger.info("WebSocket 应用端已连接")
    const connected = new Client(this.logger, this.philia, this.self_id, ws)
    this.clients.add(connected)
    ws.once("close", () => this.clients.delete(connected))
    return connected
  }

  publish(event: Philia.Event.Event) {
    return Promise.all([...this.clients].map(client => client.protocol.publish(event)))
  }

  close() {
    for (const client of this.clients) client.ws.terminate()
    this.clients.clear()
    this.wss.close()
    return promiseEvent<void>(this.wss, "close", "error")
  }
}
