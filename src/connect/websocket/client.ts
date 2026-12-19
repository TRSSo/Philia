import { WebSocket } from "ws"
import type { Logger } from "#logger"
import { makeError, promiseEvent, StringOrBuffer } from "#util"
import { Encoder } from "../common/encoder.js"
import { Client as AClient, type type } from "../common/index.js"

export interface ClientOptions extends type.Options {
  ws?: WebSocket | ConstructorParameters<typeof WebSocket>[2]
}

export default class Client extends AClient {
  event!: WebSocket
  ws_opts?: ConstructorParameters<typeof WebSocket>[2]
  private handshakeListener?: (data: Buffer) => void
  private handshakeMessages: Buffer[] = []

  constructor(logger: Logger, handle: type.HandleMap, opts: ClientOptions = {}) {
    super(logger, handle, { compress: true, ...opts })
    if (opts.path) this.path = opts.path
    if (opts.ws instanceof WebSocket) this.event = opts.ws
    else this.ws_opts = opts.ws
    for (const i in this.listener) this.listener[i] = this.listener[i].bind(this)
  }

  connectOpen(path: string) {
    this.event = new WebSocket(path, this.ws_opts).on("open", this.onconnect.bind(this))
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
    return new Promise((resolve, reject) => {
      let received = false
      const listener = (buffer: Buffer) => {
        try {
          if (received) {
            this.handshakeMessages.push(buffer)
            return
          }
          received = true
          resolve(this.encoder.decode(buffer))
        } catch (err) {
          reject(
            makeError("解析元数据错误", {
              data: StringOrBuffer(buffer),
              cause: err,
            }),
          )
        }
        clearTimeout(timeout)
      }
      const timeout = setTimeout(() => {
        this.clearHandshake()
        reject(makeError("等待元数据超时", { timeout: this.timeout.send }))
      }, this.timeout.send)
      this.handshakeListener = listener
      this.event.on("message", listener)
      this.write(this.encoder.encode(this.meta.local))
    })
  }

  protected override clearHandshake() {
    if (this.handshakeListener) this.event.off("message", this.handshakeListener)
    this.handshakeListener = undefined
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
    this.event.terminate()
  }

  close() {
    this.prepareClose()
    this.event.close()
    const timeout = setTimeout(this.forceClose, this.timeout.wait)
    return promiseEvent<void>(this.event, "close", "error").finally(() => clearTimeout(timeout))
  }

  write(data: Buffer) {
    return this.event.send(data)
  }

  receive(data: Buffer) {
    try {
      this.handle.data(this.encoder.decode(data))
    } catch (err) {
      this.onerror(makeError("处理数据错误", { cause: err }))
    }
  }
}
