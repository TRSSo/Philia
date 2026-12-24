import http from "node:http"
import https from "node:https"
import type { Logger } from "#logger"
import { getRequestInfo, getSocketAddress, promiseEvent } from "#util"
import type Client from "./client.js"
import { compress, encoder } from "./encoder.js"
import Handle from "./handle.js"
import * as type from "./type.js"

export interface Config {
  /** 监听地址 */
  host?: string
  /** 监听端口 */
  port?: number
  /** 基础路径前缀 */
  path?: string
  /** Bearer 鉴权密钥 */
  access_token?: string
  /** 服务器选项 */
  opts?: http.ServerOptions
  /** HTTPS 选项 */
  https?: https.ServerOptions
}

export interface Request extends Omit<type.Request, "id"> {
  req: http.IncomingMessage
  res: http.ServerResponse
  reply(code: number, data?: unknown): void
  async: boolean
  id: type.Request["id"] | null
}

const MSGPACK_TYPE = "application/vnd.msgpack"

function headerHasMsgPack(value: string | undefined) {
  if (!value) return false
  return value.split(",").some(part => part.split(";", 1)[0].trim().toLowerCase() === MSGPACK_TYPE)
}

function usesMsgPackBody(req: http.IncomingMessage) {
  return headerHasMsgPack(req.headers["content-type"])
}

function wantsMsgPackReply(req: http.IncomingMessage) {
  return usesMsgPackBody(req) || headerHasMsgPack(req.headers.accept)
}

function normalizePathPrefix(raw?: string) {
  if (!raw) return ""
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, "")
  return trimmed ? `/${trimmed}` : ""
}

function checkBearerToken(
  authHeader: string | undefined,
  queryToken: string | null,
  expected: string,
) {
  if (authHeader) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim())
    if (match !== null && match[1] === expected) return true
  }
  return queryToken === expected
}

type Pending = { waiters: Set<Request>; acknowledged: boolean }
type Result = { code: type.Response["code"] | type.Error["code"]; data?: unknown }

export default class HTTP {
  server: http.Server
  handle: Handle
  timeout_idle = 3e5
  private pending = new Map<string, Pending>()
  private results = new Map<string, Result>()
  private pathPrefix: string
  headers = {
    "Accept-Encoding": Array.from(compress.keys())
      .map(i => i.toLowerCase())
      .join(", "),
  }

  constructor(
    public config: Config = {},
    public logger: Logger,
    handle: type.HandleMap,
  ) {
    this.pathPrefix = normalizePathPrefix(config.path)
    this.handle = new Handle(handle, { logger } as Client)
    this.server = config.https
      ? https.createServer(config.https)
      : http.createServer(config.opts ?? {})
    this.server
      .on("listening", () =>
        this.logger.info(
          `HTTP 服务器已监听在 http${config.https ? "s" : ""}://${getSocketAddress(this.server)}`,
        ),
      )
      .on("request", this.request.bind(this))
      .on("error", err => this.logger.error(err))
      .on("close", () => {
        this.logger.info(`HTTP 服务器已关闭`)
      })
  }

  start() {
    this.server.listen(this.config.port, this.config.host)
    return promiseEvent(this.server, "listening", "error")
  }

  stop() {
    this.server.close()
    return promiseEvent(this.server, "close", "error")
  }

  readPostData(req: http.IncomingMessage) {
    const { promise, resolve, reject } = Promise.withResolvers()
    const chunks: Buffer[] = []
    const onData = (chunk: Buffer) => chunks.push(chunk)
    const onClose = () => reject(Error("请求被关闭"))
    const onEnd = () => {
      try {
        let buffer: Buffer = Buffer.concat(chunks)
        if (req.headers["content-encoding"]) {
          const decode = compress.get(req.headers["content-encoding"].trim().toUpperCase())?.decode
          if (!decode) throw Error("不支持的编码格式")
          buffer = decode(buffer)
        }

        if (!buffer.length) resolve(undefined)
        else if (usesMsgPackBody(req)) resolve(encoder.get("MsgPack")!.decode(buffer))
        else resolve(encoder.get("JSON")!.decode(buffer))
      } catch (err) {
        reject(err)
      }
    }
    req.on("data", onData)
    req.once("error", reject)
    req.once("close", onClose)
    req.once("end", onEnd)
    return promise.finally(() => {
      req.off("data", onData)
      req.off("error", reject)
      req.off("close", onClose)
      req.off("end", onEnd)
    })
  }

  async request(req: http.IncomingMessage, res: http.ServerResponse) {
    const [sid, rid] = getRequestInfo(req)
    const reply = (code: number, data?: unknown) => {
      try {
        if (res.closed || res.writableEnded) return
        if (!this.server.listening) res.setHeader("Connection", "close")

        let buffer: Buffer | undefined
        if (data !== undefined) {
          if (wantsMsgPackReply(req)) {
            buffer = encoder.get("MsgPack")!.encode(data)
            res.setHeader("Content-Type", MSGPACK_TYPE)
          } else {
            buffer = encoder.get("JSON")!.encode(data)
            res.setHeader("Content-Type", "application/json")
          }

          const encoding: string[] = []
          if (req.headers["content-encoding"]) encoding.push(req.headers["content-encoding"])
          if (req.headers["accept-encoding"])
            encoding.push(...req.headers["accept-encoding"].split(","))
          for (const i of encoding.map(i => i.trim())) {
            const encode = compress.get(i.toUpperCase())?.encode
            if (!encode) continue
            buffer = encode(buffer)
            res.setHeader("Content-Encoding", i)
            break
          }
          res.setHeader("Content-Length", buffer.length)
        }

        res.writeHead(code, this.headers)
        if (buffer) res.write(buffer)
        this.logger.trace("HTTP", req.method, "回复", rid, code, res.getHeaders(), data ?? "")
      } catch (err) {
        this.logger.error("HTTP", req.method, "回复", rid, code, res.getHeaders(), data ?? "", err)
        if (res.headersSent) return res.destroy()
        res.removeHeader("Content-Encoding")
        res.removeHeader("Content-Length")
        res.writeHead(500, { ...this.headers, "Content-Type": "application/json" })
        return res.end('{"name":"EncodeError","message":"无法编码 RPC 回复"}')
      }
      res.end()
    }

    const url = URL.parse(req.url as string, "http://localhost")
    if (!url) return reply(400)

    if (
      this.config.access_token &&
      !checkBearerToken(
        req.headers.authorization,
        url.searchParams.get("access_token"),
        this.config.access_token,
      )
    ) {
      return reply(401)
    }

    let methodPath = url.pathname
    if (this.pathPrefix) {
      if (!methodPath.startsWith(`${this.pathPrefix}/`)) return reply(404)
      methodPath = methodPath.slice(this.pathPrefix.length)
    }

    const data: Request = {
      req,
      res,
      reply,
      async: url.searchParams.has("async"),
      id: url.searchParams.get("id"),
      name: methodPath.slice(1),
      code: type.EStatus.Request,
    }

    if (req.method === "POST")
      try {
        data.data = await this.readPostData(req)
        this.logger.trace("HTTP", req.method, "请求", rid, sid, req.headers, data.data)
      } catch (err) {
        this.logger.error("HTTP", req.method, "请求", rid, sid, req.headers, err)
        return reply(400)
      }
    else {
      this.logger.trace("HTTP", req.method, "请求", rid, sid, req.headers)
      if (req.method !== "GET") return reply(405)
    }

    const id = data.id
    const dispatch = (reply: (code: type.Reply["code"], body?: unknown) => void) =>
      this.handle.request(data as type.Request, reply)

    if (!id) return dispatch((code, body) => this.reply(data, code, body))

    const cached = this.results.get(id)
    if (cached) return this.reply(data, cached.code, cached.data)

    const pending = this.pending.get(id)
    if (pending) {
      if (data.async && pending.acknowledged) return this.reply(data, type.EStatus.Async)
      this.wait(pending, data)
      return
    }

    const call: Pending = { waiters: new Set(), acknowledged: false }
    this.pending.set(id, call)
    this.wait(call, data)
    return dispatch((code, body) => {
      if (code === type.EStatus.Async) {
        call.acknowledged = true
        for (const waiter of call.waiters) {
          if (!waiter.async) continue
          call.waiters.delete(waiter)
          this.reply(waiter, code)
        }
        return
      }
      this.pending.delete(id)
      this.results.set(id, { code, data: body })
      setTimeout(() => this.results.delete(id), this.timeout_idle).unref()
      for (const waiter of call.waiters) this.reply(waiter, code, body)
      call.waiters.clear()
    })
  }

  private wait(call: Pending, req: Request) {
    call.waiters.add(req)
    req.res.once("close", () => call.waiters.delete(req))
  }

  reply(req: Request, code: type.Reply["code"], data?: unknown) {
    switch (code) {
      case type.EStatus.Response:
        req.reply(200, data)
        break
      case type.EStatus.Async:
        if (req.async) req.reply(202)
        break
      default:
        if ((data as type.Error["data"]).name === "NotFoundError") req.reply(404)
        else req.reply(500, data)
    }
  }
}
