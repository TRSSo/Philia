import { WebSocket } from "ws"
import type { Logger } from "#logger"
import { makeError, promiseEvent, StringOrBuffer } from "#util"
import { Encoder } from "../common/encoder.js"
import { Client as AClient, type type } from "../common/index.js"

export const MAX_HANDSHAKE_FRAME_BYTES = 64 * 1024

export interface ClientOptions extends type.Options {
  ws?: WebSocket | ConstructorParameters<typeof WebSocket>[2]
}

export default class Client extends AClient {
  event!: WebSocket
  ws_opts?: ConstructorParameters<typeof WebSocket>[2]
  private handshakeMessages: Buffer[] = []
  private closing?: { socket: WebSocket; done: Promise<void> }
  private maxHandshakeBytes: number

  constructor(logger: Logger, handle: type.HandleMap, opts: ClientOptions = {}) {
    super(logger, handle, { compress: true, ...opts })
    this.maxHandshakeBytes =
      typeof opts.maxHandshakeBytes === "number" &&
      Number.isFinite(opts.maxHandshakeBytes) &&
      opts.maxHandshakeBytes > 0
        ? Math.floor(opts.maxHandshakeBytes)
        : MAX_HANDSHAKE_FRAME_BYTES
    if (opts.path) this.path = opts.path
    if (opts.ws instanceof WebSocket) this.event = opts.ws
    else this.ws_opts = opts.ws
    for (const i in this.listener) this.listener[i] = this.listener[i].bind(this)
  }

  connectOpen(path: string) {
    let opts = this.ws_opts
    if (this.accessToken) {
      opts = {
        ...opts,
        headers: {
          ...(opts?.headers as Record<string, string> | undefined),
          Authorization: `Bearer ${this.accessToken}`,
        },
      }
    }
    this.event = new WebSocket(path, opts).on("open", this.onconnect.bind(this))
  }

  heartbeat_timeout?: NodeJS.Timeout
  heartbeat = () => {
    this.heartbeat_timeout = setTimeout(
      () =>
        this.request("heartbeat")
          .then(this.heartbeat)
          .catch(err => this.onerror(err)),
      this.timeout.idle,
    )
  }

  onclose(info?: string) {
    clearTimeout(this.heartbeat_timeout)
    super.onclose(info)
  }

  listener: { [key: string]: (...args: any[]) => void } = {
    message: this.receive,
    connected(this: Client) {
      this.onconnected()
      this.heartbeat()
    },
    close(this: Client) {
      this.onclose()
    },
    error: this.onerror,
  }

  getMetaInfo(): Promise<type.MetaInfo> {
    this.encoder = new Encoder()
    this.handshakeMessages = []
    let received = false
    let bufferedBytes = 0
    return this.waitForMetaInfo(
      "message",
      buffer => {
        try {
          if (buffer.byteLength > this.maxHandshakeBytes) {
            throw makeError("握手消息超过大小限制", {
              code: "RPC_FRAME_TOO_LARGE",
              limit: this.maxHandshakeBytes,
              bytes: buffer.byteLength,
            })
          }
          if (received) {
            bufferedBytes += buffer.byteLength
            if (bufferedBytes > this.maxHandshakeBytes) {
              throw makeError("握手缓冲消息超过大小限制", {
                code: "RPC_FRAME_TOO_LARGE",
                limit: this.maxHandshakeBytes,
                bytes: bufferedBytes,
              })
            }
            this.handshakeMessages.push(buffer)
            return
          }
          received = true
          return this.encoder.decode(buffer)
        } catch (err) {
          throw makeError("解析元数据错误", {
            data: StringOrBuffer(buffer),
            cause: err,
          })
        }
      },
      () => this.write(this.encoder.encode(this.meta.local)),
    )
  }

  protected override drainHandshake() {
    const messages = this.handshakeMessages
    this.handshakeMessages = []
    for (const message of messages) {
      if (this.event.readyState !== WebSocket.OPEN) break
      this.receive(message)
    }
  }

  forceClose = () => {
    this.prepareClose()
    this.abortTransport()
  }

  protected abortTransport() {
    this.event?.terminate()
  }

  close() {
    this.prepareClose()
    const socket = this.event
    if (!socket || socket.readyState === WebSocket.CLOSED) return Promise.resolve()

    if (this.closing?.socket === socket) return this.closing.done

    // ws reports aborting an unfinished HTTP upgrade through an error before close.
    const upgrading = socket.readyState === WebSocket.CONNECTING
    const ignoreUpgradeAbort = () => {}
    if (upgrading) socket.once("error", ignoreUpgradeAbort)
    const closed = promiseEvent<void>(socket, "close", upgrading ? undefined : "error")
    const timeout = setTimeout(() => socket.terminate(), this.timeout.wait)
    const done = closed.finally(() => {
      clearTimeout(timeout)
      socket.off("error", ignoreUpgradeAbort)
      if (this.closing?.socket === socket) this.closing = undefined
    })
    this.closing = { socket, done }
    socket.close()
    return done
  }

  write(data: Buffer) {
    return this.event.send(data)
  }

  receive(data: Buffer) {
    try {
      this.handle.data(this.encoder.decode(data), data.byteLength)
    } catch (err) {
      this.onerror(makeError("处理数据错误", { cause: err }))
    }
  }
}
