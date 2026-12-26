import fss from "node:fs"
import { type Socket, Server as SocketServer } from "node:net"
import Path from "node:path"
import { ulid } from "ulid"
import type { Logger } from "#logger"
import { getSocketAddress, getSocketRemoteAddress, promiseEvent } from "#util"
import type { type } from "../common/index.js"
import { parseTcpAddress, resolveLocalSocketEndpoint } from "./address.js"
import OClient from "./client.js"

export interface ServerOptions extends type.ServerOptions {
  socket?: SocketServer | ConstructorParameters<typeof SocketServer>[0]
}

export class Server {
  socket: SocketServer
  sockets = new Set<Socket>()
  clients = new Set<Client>()
  private handshaking = new Set<Socket>()
  meta = {
    id: ulid(),
    name: "Server",
  }
  path = ""
  limit?: number

  constructor(
    public logger: Logger,
    public handle: type.HandleMap = {},
    public opts: ServerOptions = {},
  ) {
    if (opts.limit) this.limit = opts.limit
    if (opts.path) this.path = opts.path

    if (opts.socket instanceof SocketServer) this.socket = opts.socket
    else this.socket = new SocketServer(opts.socket)

    this.socket
      .on("listening", () => {
        this.logger.info("Socket 服务器已监听在", getSocketAddress(this.socket))
      })
      .on("connection", socket => {
        if (this.limit && this.sockets.size >= this.limit) {
          this.logger.warn(`连接数已达上限，已断开1个连接，剩余${this.sockets.size}个连接`)
          return socket.destroy()
        }
        this.handshaking.add(socket)
        socket.once("close", () => this.handshaking.delete(socket))
        new Client(this, socket)
      })
      .on("error", err => this.logger.error(err))
      .on("close", () => {
        this.logger.info(`Socket 服务器已关闭`)
      })
  }

  listen(path = this.path, ...args: any[]) {
    if (path.startsWith("tcp://")) {
      const { host, port } = parseTcpAddress(path)
      this.socket.listen(port, host)
      return promiseEvent<this>(this.socket, "listening", "error")
    }

    const { target, cleanupFile } = resolveLocalSocketEndpoint(path)
    if (cleanupFile) {
      try {
        fss.mkdirSync(Path.dirname(cleanupFile), { recursive: true })
        if (fss.lstatSync(cleanupFile, { throwIfNoEntry: false })?.isSocket()) {
          fss.unlinkSync(cleanupFile)
        }
      } catch {}
    }
    this.socket.listen(target, ...args)
    return promiseEvent<this>(this.socket, "listening", "error")
  }

  add(client: Client) {
    this.handshaking.delete(client.event)
    this.sockets.add(client.event)
    this.clients.add(client)
  }

  del(client: Client) {
    this.sockets.delete(client.event)
    this.clients.delete(client)
  }

  listener: { [key: string]: (...args: any[]) => void } = {
    connected(this: Client) {
      this.server.add(this)
      this.onconnected(`共${this.server.sockets.size}个连接`)
    },

    close(this: Client) {
      this.server.del(this)
      this.onclose(`剩余${this.server.sockets.size}个连接`)
    },
  }

  async close() {
    const closed = promiseEvent<void>(this.socket, "close", "error")
    this.socket.close()
    const pending = Array.from(this.handshaking, peer => {
      const disconnected = promiseEvent<void>(peer, "close")
      peer.destroy()
      return disconnected
    })
    await Promise.all([
      closed,
      ...pending,
      Promise.allSettled([...this.clients].map(i => i.close())),
    ])
  }
}
export default Server

class Client extends OClient {
  constructor(
    public server: Server,
    socket: Socket,
  ) {
    const address = getSocketRemoteAddress(socket)
    super(server.logger, server.handle, {
      ...server.opts,
      socket,
      requireRemoteAuth: Boolean(server.opts.access_token),
    })
    this.logger = this.server.logger
    Object.assign(this.meta.local, server.meta)

    for (const i in server.listener) this.listener[i] = server.listener[i].bind(this)
    this.onconnect().catch(err => {
      this.logger.error(...address, "连接错误", err)
      this.forceClose()
    })
  }
}
