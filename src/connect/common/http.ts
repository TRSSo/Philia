import crypto from "node:crypto"
import http from "node:http"
import https from "node:https"
import zlib from "node:zlib"
import type { Logger } from "#logger"
import { getRequestInfo, getSocketAddress, promiseEvent } from "#util"
import type Client from "./client.js"
import { compress, encoder } from "./encoder.js"
import Handle from "./handle.js"
import * as type from "./type.js"

const DEFAULT_MAX_BODY_BYTES = 32 * 1024 * 1024
const DEFAULT_MAX_DECOMPRESSED_BYTES = 32 * 1024 * 1024
const DEFAULT_SSE_KEEPALIVE_MS = 15_000

export interface EventSourceBridge {
  subscribe(listener: (event: unknown) => void, resumeFromSeq?: number): () => void
}

export interface Config {
  /** 监听地址 */
  host?: string
  /** 监听端口 */
  port?: number
  /** 基础路径前缀 */
  path?: string
  /** Bearer 鉴权密钥 */
  access_token?: string
  /** 请求体最大字节数（默认 32 MiB） */
  maxBodyBytes?: number
  /** 解压后请求体最大字节数（默认 32 MiB） */
  maxDecompressedBytes?: number
  /** SSE 心跳间隔毫秒（默认 15000） */
  sseKeepaliveMs?: number
  /** SSE 事件源桥接 */
  event_source?: EventSourceBridge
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

export function timingSafeTokenEqual(actual: string, expected: string): boolean {
  const a = Buffer.from(actual)
  const b = Buffer.from(expected)
  if (a.length !== b.length) {
    crypto.timingSafeEqual(a, a)
    return false
  }
  return crypto.timingSafeEqual(a, b)
}

export function checkBearerToken(
  authHeader: string | undefined,
  queryToken: string | null,
  expected: string,
) {
  if (authHeader) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim())
    if (match !== null && timingSafeTokenEqual(match[1], expected)) return true
  }
  if (queryToken !== null && timingSafeTokenEqual(queryToken, expected)) return true
  return false
}

const REDACTED_HEADER_NAMES = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-auth-token",
  "x-philia-token",
  "x-access-token",
])

export function redactHeaders(
  headers: http.IncomingHttpHeaders | http.OutgoingHttpHeaders | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!headers) return out
  for (const [key, value] of Object.entries(headers)) {
    if (REDACTED_HEADER_NAMES.has(key.toLowerCase())) {
      out[key] = "[REDACTED]"
    } else {
      out[key] = value
    }
  }
  return out
}

export function redactUrlQuery(rawUrl: string): string {
  const qIndex = rawUrl.indexOf("?")
  if (qIndex === -1) return rawUrl
  const hashIndex = rawUrl.indexOf("#", qIndex)
  const path = rawUrl.slice(0, qIndex)
  const query = hashIndex === -1 ? rawUrl.slice(qIndex + 1) : rawUrl.slice(qIndex + 1, hashIndex)
  const hash = hashIndex === -1 ? "" : rawUrl.slice(hashIndex)
  const params = new URLSearchParams(query)
  let changed = false
  for (const key of ["token", "access_token"]) {
    if (params.has(key)) {
      params.set(key, "[REDACTED]")
      changed = true
    }
  }
  return changed ? `${path}?${params.toString()}${hash}` : rawUrl
}

class PayloadTooLargeError extends Error {
  readonly statusCode = 413
  constructor(message = "请求体超过大小限制") {
    super(message)
  }
}

function decompressWithLimit(buffer: Buffer, encoding: string, maxBytes: number): Buffer {
  const name = encoding.trim().toUpperCase()
  try {
    if (name === "GZIP") return zlib.gunzipSync(buffer, { maxOutputLength: maxBytes })
    if (name === "ZSTD") return zlib.zstdDecompressSync(buffer, { maxOutputLength: maxBytes })
  } catch (err: any) {
    if (err?.code === "ERR_BUFFER_TOO_LARGE") {
      throw new PayloadTooLargeError("解压后请求体超过大小限制")
    }
    throw err
  }
  const decode = compress.get(name)?.decode
  if (!decode) throw Error("不支持的编码格式")
  const out = decode(buffer)
  if (out.byteLength > maxBytes) throw new PayloadTooLargeError("解压后请求体超过大小限制")
  return out
}

type Pending = { waiters: Set<Request>; acknowledged: boolean }
type Result = { code: type.Response["code"] | type.Error["code"]; data?: unknown }

export default class HTTP {
  server: http.Server
  handle: Handle
  timeout_idle = 3e5
  private pending = new Map<string, Pending>()
  private results = new Map<string, Result>()
  private sseClients = new Set<http.ServerResponse>()
  private pathPrefix: string
  private maxBodyBytes: number
  private maxDecompressedBytes: number
  private sseKeepaliveMs: number
  private eventSource?: EventSourceBridge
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
    this.maxBodyBytes = config.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES
    this.maxDecompressedBytes = config.maxDecompressedBytes ?? DEFAULT_MAX_DECOMPRESSED_BYTES
    this.sseKeepaliveMs = config.sseKeepaliveMs ?? DEFAULT_SSE_KEEPALIVE_MS
    this.eventSource = config.event_source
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
        for (const res of this.sseClients) res.end()
        this.sseClients.clear()
        this.logger.info(`HTTP 服务器已关闭`)
      })
  }

  /** 绑定事件源（例如 EventHandle 提供的 replay 订阅函数） */
  setEventSource(source: EventSourceBridge) {
    this.eventSource = source
  }

  /** 向所有已连接的 SSE 客户端推送事件 */
  pushEvent(event: unknown, seq?: number | string) {
    if (!this.sseClients.size) return
    const id = seq ?? (event as { seq?: number | string } | undefined)?.seq
    const payload = `${id !== undefined ? `id: ${id}\n` : ""}event: message\ndata: ${JSON.stringify(event)}\n\n`
    for (const res of this.sseClients) {
      if (res.closed || res.writableEnded) {
        this.sseClients.delete(res)
        continue
      }
      res.write(payload)
    }
  }

  start() {
    this.server.listen(this.config.port, this.config.host)
    return promiseEvent(this.server, "listening", "error")
  }

  stop() {
    for (const res of this.sseClients) res.end()
    this.sseClients.clear()
    this.server.close()
    return promiseEvent(this.server, "close", "error")
  }

  readPostData(req: http.IncomingMessage) {
    const { promise, resolve, reject } = Promise.withResolvers()
    const chunks: Buffer[] = []
    let receivedBytes = 0
    let failed = false
    const onData = (chunk: Buffer) => {
      if (failed) return
      receivedBytes += chunk.byteLength
      if (receivedBytes > this.maxBodyBytes) {
        failed = true
        reject(new PayloadTooLargeError("请求体超过大小限制"))
        return
      }
      chunks.push(chunk)
    }
    const onClose = () => {
      if (!failed) reject(Error("请求被关闭"))
    }
    const onEnd = () => {
      if (failed) return
      try {
        let buffer: Buffer = Buffer.concat(chunks)
        if (req.headers["content-encoding"]) {
          buffer = decompressWithLimit(
            buffer,
            req.headers["content-encoding"],
            this.maxDecompressedBytes,
          )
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

  private handleSse(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    })
    res.write(": connected\n\n")
    this.sseClients.add(res)

    const rawSeq = req.headers["last-event-id"] ?? url.searchParams.get("resume_from_seq")
    const parsedSeq =
      typeof rawSeq === "string" && /^\d+$/.test(rawSeq.trim())
        ? Number.parseInt(rawSeq.trim(), 10)
        : undefined

    const writeEvent = (event: unknown) => {
      if (res.closed || res.writableEnded) return
      const id = (event as { seq?: number | string } | undefined)?.seq
      const payload =
        (id !== undefined ? `id: ${id}\n` : "") +
        `event: message\ndata: ${JSON.stringify(event)}\n\n`
      res.write(payload)
    }

    const unsubscribe = this.eventSource?.subscribe(writeEvent, parsedSeq)
    const keepalive = setInterval(() => {
      if (res.closed || res.writableEnded) return
      res.write(": keepalive\n\n")
    }, this.sseKeepaliveMs)
    keepalive.unref()

    const cleanup = () => {
      clearInterval(keepalive)
      unsubscribe?.()
      this.sseClients.delete(res)
    }
    req.once("close", cleanup)
    res.once("close", cleanup)
  }

  async request(req: http.IncomingMessage, res: http.ServerResponse) {
    const [sid, rid] = getRequestInfo(req)
    const reply = (code: number, data?: unknown) => {
      let buffer: Buffer | undefined
      try {
        if (res.closed || res.writableEnded) return
        if (!this.server.listening) res.setHeader("Connection", "close")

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
        this.logger.trace(
          "HTTP",
          req.method,
          "回复",
          rid,
          code,
          redactHeaders(res.getHeaders()),
          data ?? "",
        )
      } catch (err) {
        this.logger.error(
          "HTTP",
          req.method,
          "回复",
          rid,
          code,
          redactHeaders(res.getHeaders()),
          data === undefined ? "" : { type: typeof data, bytes: buffer?.byteLength ?? 0 },
          err,
        )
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

    if (req.method === "GET" && methodPath === "/events") {
      return this.handleSse(req, res, url)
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
        this.logger.trace(
          "HTTP",
          req.method,
          "请求",
          rid,
          sid,
          redactHeaders(req.headers),
          data.data,
        )
      } catch (err) {
        this.logger.error("HTTP", req.method, "请求", rid, sid, redactHeaders(req.headers), err)
        if (err instanceof PayloadTooLargeError)
          return reply(413, { name: "PayloadTooLarge", message: err.message })
        return reply(400)
      }
    else {
      this.logger.trace("HTTP", req.method, "请求", rid, sid, redactHeaders(req.headers))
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

export interface HTTPClientOptions {
  url: string
  access_token?: string
  headers?: Record<string, string>
  msgpack?: boolean
  timeout?: number
  ssePath?: string
  fetch?: typeof globalThis.fetch
}

/** HTTP + SSE RPC 客户端：POST 发送请求，GET /events 接收服务端推送 */
export class HTTPClient {
  private baseUrl: string
  private accessToken?: string
  private baseHeaders: Record<string, string>
  private useMsgPack: boolean
  private timeout: number
  private ssePath: string
  private fetchImpl: typeof globalThis.fetch
  private sseAbort?: AbortController
  lastEventId?: string

  constructor(opts: HTTPClientOptions) {
    this.baseUrl = opts.url.replace(/\/+$/, "")
    this.accessToken = opts.access_token
    this.baseHeaders = { ...opts.headers }
    this.useMsgPack = Boolean(opts.msgpack)
    this.timeout = opts.timeout ?? 30_000
    this.ssePath = opts.ssePath ?? "/events"
    this.fetchImpl = opts.fetch ?? globalThis.fetch
  }

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = { ...this.baseHeaders, ...extra }
    if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`
    return headers
  }

  async request<T = unknown>(
    name: string,
    data?: unknown,
    opts: { id?: string; async?: boolean } = {},
  ): Promise<T> {
    const method = name.replace(/^\/+/, "")
    const params = new URLSearchParams()
    if (opts.id) params.set("id", opts.id)
    if (opts.async) params.set("async", "1")
    const qs = params.toString()
    const url = `${this.baseUrl}/${method}${qs ? `?${qs}` : ""}`

    const headers = this.buildHeaders(
      this.useMsgPack
        ? { "Content-Type": MSGPACK_TYPE, Accept: MSGPACK_TYPE }
        : { "Content-Type": "application/json", Accept: "application/json" },
    )
    const body =
      data === undefined
        ? undefined
        : this.useMsgPack
          ? new Uint8Array(encoder.get("MsgPack")!.encode(data))
          : encoder.get("JSON")!.encode(data).toString("utf8")

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeout)
    timer.unref?.()
    try {
      const res = await this.fetchImpl(url, {
        method: "POST",
        headers,
        body,
        signal: controller.signal,
      })
      if (res.status === 202) return undefined as T
      if (!res.ok) {
        const text = await res.text().catch(() => "")
        throw new Error(`HTTP RPC ${method} 失败: ${res.status} ${text}`)
      }
      const contentType = res.headers.get("content-type") ?? ""
      if (headerHasMsgPack(contentType)) {
        const buf = Buffer.from(await res.arrayBuffer())
        return encoder.get("MsgPack")!.decode(buf) as T
      }
      const text = await res.text()
      if (!text) return undefined as T
      return JSON.parse(text) as T
    } finally {
      clearTimeout(timer)
    }
  }

  /** 订阅服务端 GET /events SSE 流，解析并回调 receiveEvent */
  async subscribeEvents(
    onEvent: (event: unknown, meta: { id?: string; event?: string }) => void,
    opts: { resumeFromSeq?: number; signal?: AbortSignal } = {},
  ): Promise<void> {
    this.sseAbort?.abort()
    const controller = new AbortController()
    this.sseAbort = controller
    if (opts.signal) {
      if (opts.signal.aborted) controller.abort(opts.signal.reason)
      else
        opts.signal.addEventListener("abort", () => controller.abort(opts.signal!.reason), {
          once: true,
        })
    }

    const params = new URLSearchParams()
    if (opts.resumeFromSeq !== undefined) params.set("resume_from_seq", String(opts.resumeFromSeq))
    const qs = params.toString()
    const path = this.ssePath.startsWith("/") ? this.ssePath : `/${this.ssePath}`
    const url = `${this.baseUrl}${path}${qs ? `?${qs}` : ""}`

    const headers = this.buildHeaders({ Accept: "text/event-stream" })
    if (this.lastEventId) headers["Last-Event-ID"] = this.lastEventId

    const res = await this.fetchImpl(url, {
      method: "GET",
      headers,
      signal: controller.signal,
    })
    if (!res.ok || !res.body) {
      throw new Error(`HTTP SSE 连接失败: ${res.status}`)
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let pending = ""
    let eventId: string | undefined
    let eventName: string | undefined
    let dataLines: string[] = []

    const flush = () => {
      if (!dataLines.length) {
        eventId = undefined
        eventName = undefined
        return
      }
      const raw = dataLines.join("\n")
      if (eventId !== undefined) this.lastEventId = eventId
      let parsed: unknown = raw
      try {
        parsed = JSON.parse(raw)
      } catch {}
      onEvent(parsed, { id: eventId, event: eventName })
      eventId = undefined
      eventName = undefined
      dataLines = []
    }

    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        pending += decoder.decode(value, { stream: true })
        const lines = pending.split(/\r?\n/)
        pending = lines.pop() ?? ""
        for (const line of lines) {
          if (line === "") {
            flush()
            continue
          }
          if (line.startsWith(":")) continue
          const colon = line.indexOf(":")
          const field = colon === -1 ? line : line.slice(0, colon)
          let val = colon === -1 ? "" : line.slice(colon + 1)
          if (val.startsWith(" ")) val = val.slice(1)
          if (field === "id") eventId = val
          else if (field === "event") eventName = val
          else if (field === "data") dataLines.push(val)
        }
      }
    } catch (err: any) {
      if (controller.signal.aborted && err?.name === "AbortError") return
      throw err
    } finally {
      reader.releaseLock()
    }
  }

  close() {
    this.sseAbort?.abort()
    this.sseAbort = undefined
  }
}
