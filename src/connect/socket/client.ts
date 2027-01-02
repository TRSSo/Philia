import { Socket } from "node:net"
import type { Logger } from "#logger"
import { makeError, promiseEvent, StringOrBuffer } from "#util"
import { createMetaAuth } from "../common/client.js"
import { Encoder } from "../common/encoder.js"
import { Client as AClient, type type } from "../common/index.js"
import { parseTcpAddress, resolveLocalSocketEndpoint } from "./address.js"

export const MAX_HANDSHAKE_FRAME_BYTES = 64 * 1024
export const MAX_FRAME_BYTES = 32 * 1024 * 1024

export interface ClientOptions extends type.Options {
  socket?: Socket | ConstructorParameters<typeof Socket>[0]
  requireRemoteAuth?: boolean
}

export default class Client extends AClient {
  event: Socket
  private chunks: Buffer[] = []
  private chunkBytes = 0
  buffer_split?: Buffer
  private lastDecodedBytes = 0
  private backpressured = false
  private maxHandshakeBytes: number
  private maxFrameBytes: number
  private handshakeDone = false

  constructor(logger: Logger, handle: type.HandleMap, opts: ClientOptions = {}) {
    super(logger, handle, opts)
    this.maxHandshakeBytes =
      typeof opts.maxHandshakeBytes === "number" &&
      Number.isFinite(opts.maxHandshakeBytes) &&
      opts.maxHandshakeBytes > 0
        ? Math.floor(opts.maxHandshakeBytes)
        : MAX_HANDSHAKE_FRAME_BYTES
    this.maxFrameBytes =
      typeof opts.maxFrameBytes === "number" &&
      Number.isFinite(opts.maxFrameBytes) &&
      opts.maxFrameBytes > 0
        ? Math.floor(opts.maxFrameBytes)
        : MAX_FRAME_BYTES
    if (opts.path) this.path = opts.path
    if (opts.socket instanceof Socket) this.event = opts.socket
    else this.event = new Socket(opts.socket).on("connect", this.onconnect.bind(this))
    this.event.setTimeout(this.timeout.idle)
    this.event.on("drain", () => {
      this.backpressured = false
      this.sender()
    })
    for (const i in this.listener) this.listener[i] = this.listener[i].bind(this)
  }

  private currentMaxFrameBytes(): number {
    return this.handshakeDone ? this.maxFrameBytes : this.maxHandshakeBytes
  }

  private assertBufferedWithinLimit() {
    const limit = this.currentMaxFrameBytes()
    const buffered = this.chunkBytes + (this.buffer_split?.length ?? 0)
    if (buffered > limit + 4) {
      throw makeError("帧大小超过限制", {
        code: "RPC_FRAME_TOO_LARGE",
        limit,
        bytes: buffered,
      })
    }
  }

  private pushChunk(buf: Buffer) {
    if (!buf.length) return
    const hardCeiling = this.maxFrameBytes * 2 + 65536
    const nextBuffered = this.chunkBytes + (this.buffer_split?.length ?? 0) + buf.length
    if (nextBuffered > hardCeiling) {
      throw makeError("帧大小超过限制", {
        code: "RPC_FRAME_TOO_LARGE",
        limit: this.currentMaxFrameBytes(),
        bytes: nextBuffered,
      })
    }
    this.chunks.push(buf)
    this.chunkBytes += buf.length
  }

  private peekHeader(): number | undefined {
    if (this.chunkBytes < 4) return undefined
    const first = this.chunks[0]
    if (first.length >= 4) return first.readUint32BE(0)
    const header = Buffer.allocUnsafe(4)
    let copied = 0
    for (const chunk of this.chunks) {
      const take = Math.min(4 - copied, chunk.length)
      chunk.copy(header, copied, 0, take)
      copied += take
      if (copied === 4) break
    }
    return header.readUint32BE(0)
  }

  private consumeBytes(count: number): Buffer {
    if (count === 0) return Buffer.alloc(0)
    const first = this.chunks[0]
    if (first.length >= count) {
      const out = first.subarray(0, count)
      if (first.length === count) this.chunks.shift()
      else this.chunks[0] = first.subarray(count)
      this.chunkBytes -= count
      return out
    }
    const out = Buffer.allocUnsafe(count)
    let copied = 0
    while (copied < count) {
      const chunk = this.chunks[0]
      const take = Math.min(count - copied, chunk.length)
      chunk.copy(out, copied, 0, take)
      copied += take
      if (take === chunk.length) this.chunks.shift()
      else this.chunks[0] = chunk.subarray(take)
    }
    this.chunkBytes -= count
    return out
  }

  connectOpen(path: string) {
    if (path.startsWith("tcp://")) {
      const { host, port } = parseTcpAddress(path)
      this.event.connect(port, host)
      return
    }

    const { target } = resolveLocalSocketEndpoint(path)
    this.event.connect(target)
  }

  onclose(info?: string) {
    this.chunks = []
    this.chunkBytes = 0
    this.buffer_split = undefined
    this.backpressured = false
    this.handshakeDone = false
    super.onclose(info)
  }

  listener: { [key: string]: (...args: any[]) => void } = {
    data: this.receive,
    connected(this: Client) {
      this.onconnected()
    },
    end(this: Client) {
      this.logger.debug(`${this.meta.remote?.id} 请求关闭`)
    },
    close(this: Client) {
      this.onclose()
    },
    timeout(this: Client) {
      this.request("heartbeat").catch(err => this.onerror(err))
    },
    error: this.onerror,
  }

  getMetaInfo(): Promise<type.MetaInfo> {
    this.encoder = new Encoder()
    this.chunks = []
    this.chunkBytes = 0
    this.buffer_split = undefined
    this.handshakeDone = false
    if (this.accessToken) {
      this.meta.local.auth = createMetaAuth(this.accessToken, this.meta.local.id)
    }
    let received = false
    return this.waitForMetaInfo(
      "data",
      buffer => {
        try {
          this.pushChunk(buffer)
          if (received) {
            this.assertBufferedWithinLimit()
            return
          }
          const data = this.decode()
          if (data === this.decode_empty) {
            this.assertBufferedWithinLimit()
            return
          }
          received = true
          this.handshakeDone = true
          this.assertBufferedWithinLimit()
          return data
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
    // Metadata and the first RPC frame may arrive in the same read.
    if (this.chunkBytes > 0) this.receive()
  }

  forceClose = () => {
    this.prepareClose()
    this.abortTransport()
  }

  protected abortTransport() {
    this.event.destroy()
  }

  close() {
    this.prepareClose()
    const socket = this.event
    if (socket.closed) return Promise.resolve()

    const closed = promiseEvent<void>(socket, "close", "error")
    if (socket.destroyed) return closed
    if (socket.pending) {
      socket.destroy()
      return closed
    }
    socket.end()
    const timeout = setTimeout(() => socket.destroy(), this.timeout.wait)
    return closed.finally(() => clearTimeout(timeout))
  }

  decode_empty = Symbol("decode_empty")
  decode(): typeof this.decode_empty | ReturnType<typeof this.encoder.decode> {
    const payloadLen = this.peekHeader()
    if (payloadLen === undefined) return this.decode_empty
    const limit = this.currentMaxFrameBytes()
    const existingSplit = this.buffer_split?.length ?? 0
    if (payloadLen === 4294967295) {
      if (!this.handshakeDone) {
        throw makeError("握手阶段禁止分片续传帧", { code: "RPC_FRAME_TOO_LARGE", limit })
      }
      if (existingSplit + payloadLen > limit) {
        throw makeError("帧大小超过限制", {
          code: "RPC_FRAME_TOO_LARGE",
          limit,
          payloadLen: existingSplit + payloadLen,
        })
      }
    } else if (existingSplit + payloadLen > limit) {
      throw makeError("帧大小超过限制", {
        code: "RPC_FRAME_TOO_LARGE",
        limit,
        payloadLen: existingSplit + payloadLen,
      })
    }
    const frameLen = payloadLen + 4
    if (this.chunkBytes < frameLen) return this.decode_empty

    this.consumeBytes(4)
    let data = this.consumeBytes(payloadLen)
    if (this.buffer_split) {
      data = Buffer.concat([this.buffer_split, data])
      this.buffer_split = undefined
    }

    if (payloadLen === 4294967295) {
      this.buffer_split = data
      return this.decode()
    }
    this.lastDecodedBytes = data.byteLength
    return this.encoder.decode(data)
  }

  write(data: Buffer) {
    let ok = true
    while (data.length >= 4294967295) {
      const length = Buffer.allocUnsafe(4)
      length.writeUint32BE(4294967295)
      ok = this.event.write(Buffer.concat([length, data.subarray(0, 4294967295)])) && ok
      data = data.subarray(4294967295)
    }

    const length = Buffer.allocUnsafe(4)
    length.writeUint32BE(data.length)
    ok = this.event.write(Buffer.concat([length, data])) && ok
    if (!ok) this.backpressured = true
    return ok
  }

  receive(buffer?: Buffer) {
    try {
      if (buffer) this.pushChunk(buffer)
      let data: ReturnType<typeof this.decode>
      while ((data = this.decode()) !== this.decode_empty)
        this.handle.data(data, this.lastDecodedBytes)
      this.assertBufferedWithinLimit()
    } catch (err) {
      this.onerror(makeError("处理数据错误", { cause: err }))
    }
  }
}
