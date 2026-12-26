import crypto from "node:crypto"
import { ulid } from "ulid"
import type { Logger } from "#logger"
import { makeError } from "#util"
import { compress, Encoder, encoder, verify } from "./encoder.js"
import Handle from "./handle.js"
import * as type from "./type.js"

export const BOOT_ID = ulid()

function timingSafeEqualStr(actual: string, expected: string) {
  const a = Buffer.from(actual)
  const b = Buffer.from(expected)
  if (a.length !== b.length) {
    crypto.timingSafeEqual(a, a)
    return false
  }
  return crypto.timingSafeEqual(a, b)
}

export function createMetaAuth(token: string, localId: string): type.MetaAuth {
  const nonce = crypto.randomBytes(16).toString("hex")
  const proof = crypto.createHmac("sha256", token).update(`${nonce}:${localId}`).digest("hex")
  return { scheme: "hmac-sha256", nonce, proof }
}

export function verifyMetaAuth(token: string, remote: type.MetaInfo | undefined): boolean {
  const auth = remote?.auth
  if (!auth || !remote || typeof auth.proof !== "string") return false
  if (auth.scheme === "bearer") return timingSafeEqualStr(auth.proof, token)
  if (auth.scheme === "hmac-sha256" && typeof auth.nonce === "string" && auth.nonce.length > 0) {
    const expected = crypto
      .createHmac("sha256", token)
      .update(`${auth.nonce}:${remote.id}`)
      .digest("hex")
    return timingSafeEqualStr(auth.proof, expected)
  }
  return false
}

class RPCEncodeError extends Error {
  readonly code = "RPC_ENCODE_ERROR"

  constructor(cause: unknown) {
    super("无法编码 RPC 消息", { cause })
  }
}

export default abstract class Client {
  handle: Handle
  timeout = {
    send: 5e3,
    wait: 6e4,
    idle: 3e5,
    retry: 3,
  }
  meta: type.Meta = {
    local: {
      id: ulid(),
      name: "Client",
      version: 1,
      encode: Array.from(encoder.keys()),
      verify: Array.from(verify.keys()),
      boot_id: BOOT_ID,
    },
  }
  encoder!: Encoder
  cache = new Map<type.Cache["data"]["id"], type.Cache>()
  queue: type.Cache["data"]["id"][] = []
  private inFlight = new Set<type.Cache>()
  maxConcurrent = 32
  protected accessToken?: string
  protected requireRemoteAuth = false
  private defaultReconnect?: number
  open = false
  private connecting = false
  path = ""
  connected_fn?(client: this): void
  closed_fn?(client: this): void
  frame_observer?: type.FrameObserver

  constructor(
    public logger: Logger,
    handle: type.HandleMap,
    opts: type.Options & { requireRemoteAuth?: boolean } = {},
  ) {
    this.handle = new Handle(handle, this)
    if (opts.meta) Object.assign(this.meta.local, opts.meta)
    this.meta.local.boot_id ??= BOOT_ID
    if (opts.timeout) Object.assign(this.timeout, opts.timeout)
    if (opts.compress) {
      this.meta.local.compress = [...Array.from(compress.keys()), "None"]
      this.meta.local.verify.unshift(...Array.from(compress.keys()))
    } else {
      this.meta.local.compress = ["None", ...Array.from(compress.keys())]
      this.meta.local.verify.push(...Array.from(compress.keys()))
    }
    if (opts.access_token) this.accessToken = opts.access_token
    if (opts.requireRemoteAuth) this.requireRemoteAuth = true
    if (typeof opts.maxConcurrent === "number" && Number.isFinite(opts.maxConcurrent)) {
      this.maxConcurrent = Math.max(1, Math.floor(opts.maxConcurrent))
    }
    if (opts.reconnect === false) this.defaultReconnect = 0
    else if (typeof opts.reconnect === "number") this.defaultReconnect = opts.reconnect
    if (opts.connected_fn) this.connected_fn = opts.connected_fn
    if (opts.closed_fn) this.closed_fn = opts.closed_fn
    if (opts.frame_observer) this.frame_observer = opts.frame_observer
  }

  /** 连接事件监听器 */
  abstract listener: { [key: string]: (...args: any[]) => void }
  /** 连接对象 */
  abstract event: NodeJS.EventEmitter
  /** 最终发送的二进制数据 */
  abstract write(data: Buffer): void
  /** 获取元信息 */
  abstract getMetaInfo(): Promise<type.MetaInfo>
  /** 打开连接 */
  abstract connectOpen(path: string): void
  /** 关闭连接 */
  abstract close(): Promise<void>
  /** 强制关闭连接 */
  abstract forceClose(): void
  protected abstract abortTransport(): void

  /**
   * 连接到服务端
   * @param path 连接地址，为空则从构造函数读取
   * @param reconnect 自动重连毫秒，为0则不重连
   * @returns 开启自动重连返回 void，否则 Promise
   */
  connect(path: string | undefined, reconnect: 0): Promise<this>
  connect(path?: string, reconnect?: number): void
  connect(path?: string, reconnect = this.defaultReconnect) {
    if (this.open) throw Error("连接已打开")
    if (this.connecting) throw Error("连接正在建立")
    this.connecting = true
    try {
      path ||= this.path
      if (!path) throw Error("连接地址为空")
      this.path = path
      this.stopped = false
      this.reconnect_allow = reconnect !== 0
      clearTimeout(this.reconnect_timeout)
      this.connectOpen(path)
      return this.onconnectError(reconnect)
    } catch (err) {
      // No transport event will settle queued requests if opening threw synchronously.
      this.connecting = false
      this.prepareClose()
      throw err
    }
  }

  /** 发送数据 */
  send(data: type.Status) {
    if ("data" in data && data.data === undefined) delete data.data
    this.logger.trace("发送", data)
    let encoded: Buffer
    try {
      encoded = this.encoder.encode(data)
    } catch (err) {
      throw new RPCEncodeError(err)
    }
    this.frame_observer?.({
      client: this,
      direction: "tx",
      frame: data,
      sizeBytes: encoded.byteLength,
    })
    return this.write(encoded)
  }

  private handshakeCleanup?: () => void

  protected waitForMetaInfo(
    eventName: string,
    receive: (data: Buffer) => type.MetaInfo | undefined,
    send: () => void,
  ) {
    const event = this.event
    const ready = Promise.withResolvers<type.MetaInfo>()
    const closed = () => ready.reject(this.disconnectedError())
    const listener = (data: Buffer) => {
      try {
        const meta = receive(data)
        if (meta !== undefined) ready.resolve(meta)
      } catch (err) {
        ready.reject(err)
      }
    }
    const timer = setTimeout(() => {
      ready.reject(makeError("等待元数据超时", { timeout: this.timeout.send }))
    }, this.timeout.send)
    event.on(eventName, listener)
    event.once("close", closed)
    event.once("error", ready.reject)
    this.handshakeCleanup = () => {
      event.off(eventName, listener)
      event.off("close", closed)
      event.off("error", ready.reject)
      clearTimeout(timer)
    }
    try {
      send()
    } catch (err) {
      ready.reject(err)
    }
    return ready.promise
  }

  protected clearHandshake() {
    this.handshakeCleanup?.()
    this.handshakeCleanup = undefined
  }
  protected drainHandshake() {}

  /** 处理开启连接 */
  async onconnect() {
    try {
      this.meta.remote = await this.getMetaInfo()
      if (this.meta.local.version !== this.meta.remote.version)
        throw makeError("协议版本不支持", this.meta)
      if (
        this.requireRemoteAuth &&
        this.accessToken &&
        !verifyMetaAuth(this.accessToken, this.meta.remote)
      ) {
        throw makeError("鉴权失败", { code: "RPC_UNAUTHORIZED" })
      }
      this.encoder = new Encoder(this.meta.local, this.meta.remote)
      this.clearHandshake()
      for (const i in this.listener) this.event.on(i, this.listener[i])
      this.event.emit("connected", this)
      this.drainHandshake()
    } catch (err) {
      this.clearHandshake()
      if (this.path) this.event.emit("handshakeError", err)
      else throw err
    }
  }

  /** 处理连接成功 */
  onconnected(info = "") {
    this.open = true
    this.sender()
    this.connected_fn?.(this)
    info &&= `，${info}`
    if (this.path) this.logger.debug(`${this.meta.remote?.id} 已连接`, this.meta.remote)
    else {
      this.logger.info(`${this.meta.remote?.id} 已连接${info}`)
      this.logger.debug(this.meta.remote)
    }
  }

  /** 处理连接时错误 */
  onconnectError(reconnect?: number) {
    const event = this.event
    const signal = Promise.withResolvers<this>()
    const closed = () => signal.reject(this.disconnectedError())
    event.once("connected", signal.resolve)
    event.once("error", signal.reject)
    event.once("handshakeError", signal.reject)
    event.once("close", closed)
    const ready = signal.promise.finally(() => {
      this.connecting = false
      event.off("connected", signal.resolve)
      event.off("error", signal.reject)
      event.off("handshakeError", signal.reject)
      event.off("close", closed)
    })
    if (reconnect === 0)
      return ready.catch(err => {
        if (this.stopped) throw this.disconnectedError()
        this.stopped = true
        this.rejectPending()
        this.abortTransport()
        throw err
      })
    ready.catch(err => {
      if (this.stopped) return
      this.logger.error("连接错误", err)
      this.rejectPending()
      this.abortTransport()
      this.reconnect(reconnect)
    })
  }

  reconnect_allow = false
  private stopped = false
  reconnect_timeout?: NodeJS.Timeout
  /** 处理重连 */
  reconnect(delay = this.timeout.send) {
    if (!this.reconnect_allow) return
    clearTimeout(this.reconnect_timeout)
    this.logger.info(delay / 1e3, "秒后重连")
    this.reconnect_timeout = setTimeout(
      this.connect.bind(this, undefined, delay + this.timeout.send),
      delay,
    )
  }

  private disconnectedError(message = "连接断开，请求未完成") {
    return makeError(message, { code: "RPC_DISCONNECTED" })
  }

  private rejectPending() {
    this.queue.length = 0
    this.inFlight.clear()
    for (const cache of this.cache.values()) {
      clearTimeout(cache.timeout)
      cache.reject(this.disconnectedError())
    }
    this.cache.clear()
  }

  /** 准备关闭连接 */
  prepareClose() {
    this.stopped = true
    this.reconnect_allow = false
    clearTimeout(this.reconnect_timeout)
    this.rejectPending()
  }

  /** 处理连接关闭 */
  onclose(info = "") {
    this.open = false
    for (const i in this.listener) this.event.off(i, this.listener[i])
    this.rejectPending()
    this.handle.resetSession()
    this.stopped = !this.path || !this.reconnect_allow
    this.closed_fn?.(this)

    info = `${this.meta.remote?.id} 已断开连接${info && `，${info}`}`
    if (this.path && this.reconnect_allow) {
      this.logger.warn(info)
      this.reconnect()
    } else this.logger.debug(info)
  }

  /** 处理连接错误 */
  onerror(error: Error) {
    this.logger.error("错误", error)
    this.abortTransport()
  }

  /** 设置请求超时 */
  setTimeout(cache: type.Cache, timeout?: number) {
    const fn = () => {
      if (cache.retry >= this.timeout.retry)
        return cache.reject(makeError("等待消息超时", { timeout }))
      cache.retry++
      this.logger.warn(`发送 ${cache.data.id} 超时，重试${cache.retry}次`)
      if (this.inFlight.delete(cache)) {
        this.queue.unshift(cache.data.id)
      } else {
        this.queue.push(cache.data.id)
      }
      this.sender()
    }
    cache.timeout = setTimeout(fn, timeout ?? this.timeout.send)
  }

  /** 启动发送数据队列 */
  sender() {
    if (!this.open) return
    while (this.inFlight.size < this.maxConcurrent && this.queue.length > 0) {
      const id = this.queue.shift()
      if (!id) break
      const cache = this.cache.get(id)
      if (!cache) continue
      this.inFlight.add(cache)
      this.setTimeout(cache)
      try {
        this.send(cache.data)
      } catch (err) {
        if (err instanceof RPCEncodeError) cache.reject(err)
        else this.onerror(makeError("发送请求失败", { cause: err }))
      }
    }
  }

  acknowledge(cache: type.Cache, wait: number) {
    // An acknowledgment only releases the slot held by its own send attempt.
    if (!this.inFlight.delete(cache)) return
    clearTimeout(cache.timeout)
    this.setTimeout(cache, wait)
    this.sender()
  }

  /** 发送请求 */
  request(name: type.Request["name"], data?: type.Request["data"]) {
    if (this.stopped) return Promise.reject(this.disconnectedError("连接已关闭"))
    const id = ulid()
    const cache: type.Cache = {
      data: { id, code: type.EStatus.Request as const, name, data },
      retry: 0,
      ...Promise.withResolvers(),
    }

    this.cache.set(id, cache)
    this.queue.push(id)
    this.sender()
    return cache.promise.finally(() => {
      if (this.cache.get(id) !== cache) return
      clearTimeout(cache.timeout)
      this.cache.delete(id)
      if (this.inFlight.delete(cache)) {
        this.sender()
      }
    })
  }
}
