import fss from "node:fs"
import net, { type Socket, Server as SocketServer } from "node:net"
import Path from "node:path"
import { ulid } from "ulid"
import type { Logger } from "#logger"
import { getSocketAddress, getSocketRemoteAddress, promiseEvent } from "#util"
import type { type } from "../common/index.js"
import { parseTcpAddress, resolveLocalSocketEndpoint } from "./address.js"
import OClient from "./client.js"

export const DEFAULT_MAX_HANDSHAKING = 64

export interface ServerOptions extends type.ServerOptions {
  socket?: SocketServer | ConstructorParameters<typeof SocketServer>[0]
}

interface BoundUnixSocket {
  path: string
  dev: number
  ino: number
}

function makeAddrInUseError(socketPath: string): NodeJS.ErrnoException {
  const err = new Error(`Unix socket already in use: ${socketPath}`) as NodeJS.ErrnoException
  err.code = "EADDRINUSE"
  return err
}

function probeUnixSocketLive(socketPath: string, timeoutMs = 150): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let settled = false
    const client = net.createConnection({ path: socketPath })
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      client.destroy()
      resolve(true)
    }, timeoutMs)
    timer.unref?.()

    client.once("connect", () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      client.destroy()
      resolve(true)
    })

    client.once("error", (err: NodeJS.ErrnoException) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      client.destroy()
      if (err.code === "ECONNREFUSED" || err.code === "ENOENT") {
        resolve(false)
      } else {
        reject(err)
      }
    })
  })
}

export class Server {
  socket: SocketServer
  sockets = new Set<Socket>()
  clients = new Set<Client>()
  private handshaking = new Set<Socket>()
  private boundUnixSocket?: BoundUnixSocket
  meta = {
    id: ulid(),
    name: "Server",
  }
  path = ""
  limit?: number
  maxHandshaking: number

  constructor(
    public logger: Logger,
    public handle: type.HandleMap = {},
    public opts: ServerOptions = {},
  ) {
    if (opts.limit) this.limit = opts.limit
    this.maxHandshaking =
      typeof opts.maxHandshaking === "number" &&
      Number.isFinite(opts.maxHandshaking) &&
      opts.maxHandshaking > 0
        ? Math.floor(opts.maxHandshaking)
        : DEFAULT_MAX_HANDSHAKING
    if (opts.path) this.path = opts.path

    if (opts.socket instanceof SocketServer) this.socket = opts.socket
    else this.socket = new SocketServer(opts.socket)

    this.socket
      .on("listening", () => {
        this.logger.info("Socket 服务器已监听在", getSocketAddress(this.socket))
      })
      .on("connection", socket => {
        if (this.handshaking.size >= this.maxHandshaking) {
          this.logger.warn(`握手并发数已达上限(${this.maxHandshaking})，已断开1个连接`)
          return socket.destroy()
        }
        if (this.limit && this.sockets.size + this.handshaking.size >= this.limit) {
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

  async listen(path = this.path, ...args: any[]): Promise<this> {
    if (path.startsWith("tcp://")) {
      const { host, port } = parseTcpAddress(path)
      this.socket.listen(port, host)
      return promiseEvent<this>(this.socket, "listening", "error")
    }

    const { target, cleanupFile } = resolveLocalSocketEndpoint(path)
    if (cleanupFile) {
      fss.mkdirSync(Path.dirname(cleanupFile), { recursive: true })
      const existing = fss.lstatSync(cleanupFile, { throwIfNoEntry: false })
      if (existing) {
        if (!existing.isSocket()) {
          throw new Error(`拒绝清理非 Unix socket 文件: ${cleanupFile}`)
        }
        const live = await probeUnixSocketLive(cleanupFile)
        if (live) {
          throw makeAddrInUseError(cleanupFile)
        }
        fss.rmSync(cleanupFile, { force: true })
      }
    }
    this.socket.listen(target, ...args)
    await promiseEvent<this>(this.socket, "listening", "error")
    if (cleanupFile) {
      const stat = fss.lstatSync(cleanupFile, { throwIfNoEntry: false })
      if (stat?.isSocket()) {
        this.boundUnixSocket = { path: cleanupFile, dev: stat.dev, ino: stat.ino }
      }
    }
    return this
  }

  add(client: Client) {
    this.handshaking.delete(client.event)
    this.sockets.add(client.event)
    this.clients.add(client)
  }

  del(client: Client) {
    this.handshaking.delete(client.event)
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
    const bound = this.boundUnixSocket
    this.boundUnixSocket = undefined
    let restorePath: string | undefined
    if (bound) {
      const current = fss.lstatSync(bound.path, { throwIfNoEntry: false })
      if (
        current &&
        (!current.isSocket() || current.dev !== bound.dev || current.ino !== bound.ino)
      ) {
        // Node.js libuv uv_pipe_close() unlinks the bound path from C memory unconditionally.
        // Preserve the replacement entry via a sibling hardlink and restore it synchronously.
        ;(this.socket as unknown as { _pipeName?: string | null })._pipeName = null
        const backup = `${bound.path}.preserve-${process.pid}-${Date.now()}`
        try {
          fss.linkSync(bound.path, backup)
          restorePath = backup
        } catch {
          restorePath = undefined
        }
      }
    }
    const closed = promiseEvent<void>(this.socket, "close", "error")
    this.socket.close()
    if (bound && restorePath) {
      try {
        if (!fss.lstatSync(bound.path, { throwIfNoEntry: false })) {
          fss.renameSync(restorePath, bound.path)
        } else {
          fss.rmSync(restorePath, { force: true })
        }
      } catch {
        fss.rmSync(restorePath, { force: true })
      }
    }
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
