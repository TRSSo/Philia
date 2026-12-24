import { Socket } from "node:net"
import os from "node:os"
import Path from "node:path"
import type { Logger } from "#logger"
import { makeError, promiseEvent, StringOrBuffer } from "#util"
import { Encoder } from "../common/encoder.js"
import { Client as AClient, type type } from "../common/index.js"
import { parseTcpAddress } from "./address.js"

export interface ClientOptions extends type.Options {
  socket?: Socket | ConstructorParameters<typeof Socket>[0]
}

export default class Client extends AClient {
  event: Socket
  buffer!: Buffer
  buffer_split?: Buffer

  constructor(logger: Logger, handle: type.HandleMap, opts: ClientOptions = {}) {
    super(logger, handle, opts)
    if (opts.path) this.path = opts.path
    if (opts.socket instanceof Socket) this.event = opts.socket
    else this.event = new Socket(opts.socket).on("connect", this.onconnect.bind(this))
    this.event.setTimeout(this.timeout.idle)
    for (const i in this.listener) this.listener[i] = this.listener[i].bind(this)
  }

  connectOpen(path: string) {
    if (path.startsWith("tcp://")) {
      const { host, port } = parseTcpAddress(path)
      this.event.connect(port, host)
      return
    }

    const forceFilesystemUds = path.startsWith("unix://")
    if (forceFilesystemUds) path = path.slice(7)
    else if (path.startsWith("file://")) path = path.slice(7)

    path = Path.resolve(path)
    switch (os.type()) {
      case "Linux":
        if (!forceFilesystemUds) path = `\0${path}`
        break
      case "Windows_NT":
        path = `\\\\?\\pipe\\${path}`
        break
    }
    this.event.connect(path)
  }

  onclose(info?: string) {
    this.buffer = Buffer.alloc(0)
    this.buffer_split = undefined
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
    this.buffer = Buffer.alloc(0)
    let received = false
    return this.waitForMetaInfo(
      "data",
      buffer => {
        try {
          this.buffer = Buffer.concat([this.buffer, buffer])
          if (received) return
          const data = this.decode()
          if (data === this.decode_empty) return
          received = true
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
    if (this.buffer.length) this.receive()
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
    if (this.buffer.length < 4) return this.decode_empty
    const length = this.buffer.readUint32BE() + 4
    if (this.buffer.length < length) return this.decode_empty

    let data = this.buffer.subarray(4, length)
    if (this.buffer_split) {
      data = Buffer.concat([this.buffer_split, data])
      this.buffer_split = undefined
    }
    this.buffer = this.buffer.subarray(length)

    if (length === 4294967295 + 4) {
      this.buffer_split = data
      return this.decode()
    }
    return this.encoder.decode(data)
  }

  write(data: Buffer) {
    while (data.length >= 4294967295) {
      const length = Buffer.allocUnsafe(4)
      length.writeUint32BE(4294967295)
      this.event.write(Buffer.concat([length, data.subarray(0, 4294967295)]))
      data = data.subarray(4294967295)
    }

    const length = Buffer.allocUnsafe(4)
    length.writeUint32BE(data.length)
    return this.event.write(Buffer.concat([length, data]))
  }

  receive(buffer?: Buffer) {
    try {
      if (buffer) this.buffer = Buffer.concat([this.buffer, buffer])
      let data: ReturnType<typeof this.decode>
      while ((data = this.decode()) !== this.decode_empty) this.handle.data(data)
    } catch (err) {
      this.onerror(makeError("处理数据错误", { cause: err }))
    }
  }
}
