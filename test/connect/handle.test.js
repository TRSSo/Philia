import assert from "node:assert/strict"
import { once } from "node:events"
import { request as httpRequest } from "node:http"
import { test } from "node:test"
import { gzipSync } from "node:zlib"
import Handle from "../../lib/connect/common/handle.js"
import HTTP from "../../lib/connect/common/http.js"
import { CError } from "../../lib/connect/common/type.js"
import * as Connect from "../../lib/connect/index.js"

const EStatus = { Request: 0, Response: 1, Async: 2, Error: 3 }

const createLogger = () => ({ trace() {}, debug() {}, info() {}, warn() {}, error() {} })

function createMockClient(timeout = { send: 500, wait: 1000, idle: 5000, retry: 1 }) {
  const sent = []
  return {
    sent,
    logger: createLogger(),
    timeout,
    open: true,
    cache: new Map(),
    send(msg) {
      sent.push(msg)
    },
    acknowledge() {},
  }
}

test("Handle: defaults, static values, setOnce, del, clear, and unknown methods", async () => {
  const client = createMockClient()
  const handle = new Handle(
    {
      echo: (data, c) => ({ data, sameClient: c === client }),
    },
    client,
  )
  handle.set("version", "1.0.0")

  const list = []
  await handle.request(
    { id: "list", code: EStatus.Request, name: "getHandleList" },
    (code, data) => {
      list.push({ code, data })
    },
  )
  assert.equal(list[0].code, EStatus.Response)
  assert.ok(list[0].data.includes("heartbeat"))
  assert.ok(list[0].data.includes("getHandleList"))
  assert.ok(list[0].data.includes("echo"))
  assert.ok(list[0].data.includes("version"))

  const staticReplies = []
  await handle.request({ id: "ver", code: EStatus.Request, name: "version" }, (code, data) => {
    staticReplies.push({ code, data })
  })
  assert.deepEqual(staticReplies, [{ code: EStatus.Response, data: "1.0.0" }])

  const echoReplies = []
  await handle.request(
    { id: "echo", code: EStatus.Request, name: "echo", data: { $id: "special", v: 1 } },
    (code, data) => echoReplies.push({ code, data }),
  )
  assert.deepEqual(echoReplies, [
    { code: EStatus.Response, data: { data: { $id: "special", v: 1 }, sameClient: true } },
  ])

  handle.setOnce("onceFn", data => data * 2)
  const firstOnce = []
  await handle.request(
    { id: "once1", code: EStatus.Request, name: "onceFn", data: 5 },
    (code, data) => firstOnce.push({ code, data }),
  )
  assert.deepEqual(firstOnce, [{ code: EStatus.Response, data: 10 }])

  const secondOnce = []
  await handle.request(
    { id: "once2", code: EStatus.Request, name: "onceFn", data: 5 },
    (code, data) => secondOnce.push({ code, data }),
  )
  assert.equal(secondOnce[0].code, EStatus.Error)
  assert.equal(secondOnce[0].data.name, "NotFoundError")

  handle.set("a", () => "a")
  handle.set("b", () => "b")
  assert.equal(handle.del("a"), true)
  assert.deepEqual(handle.del(["b", "missing"]), [true, false])
  handle.clear()
  assert.equal(handle.map.has("echo"), false)
  assert.equal(handle.map.has("heartbeat"), true)
})

test("Handle: sync throw, async reject, CError, primitive error, and reply cache", async () => {
  const client = createMockClient()
  const handle = new Handle(
    {
      syncErr() {
        throw Error("sync boom")
      },
      customErr() {
        throw new CError("CustomError", "custom boom", { detail: 7 })
      },
      primErr() {
        throw "raw string error"
      },
      async asyncOk(val) {
        return { ok: val }
      },
      async asyncErr() {
        throw Error("async boom")
      },
    },
    client,
  )

  const call = async (id, name, data) => {
    const out = []
    await handle.request({ id, code: EStatus.Request, name, data }, (code, body) =>
      out.push({ code, body }),
    )
    return out
  }

  const syncRes = await call("e1", "syncErr")
  assert.equal(syncRes[0].code, EStatus.Error)
  assert.match(syncRes[0].body.message, /sync boom/)
  assert.ok(syncRes[0].body.error)

  const customRes = await call("e2", "customErr")
  assert.deepEqual(customRes, [
    { code: EStatus.Error, body: { name: "CustomError", message: "custom boom", detail: 7 } },
  ])

  const primRes = await call("e3", "primErr")
  assert.equal(primRes[0].code, EStatus.Error)
  assert.match(primRes[0].body.message, /raw string error/)

  const asyncOkRes = await call("a1", "asyncOk", 9)
  assert.equal(asyncOkRes[0].code, EStatus.Async)
  assert.deepEqual(asyncOkRes[1], { code: EStatus.Response, body: { ok: 9 } })

  const asyncErrRes = await call("a2", "asyncErr")
  assert.equal(asyncErrRes[0].code, EStatus.Async)
  assert.equal(asyncErrRes[1].code, EStatus.Error)
  assert.match(asyncErrRes[1].body.message, /async boom/)

  await handle.data({ id: "dup", code: EStatus.Request, name: "asyncOk", data: 1 })
  const countAfterFirst = client.sent.length
  await handle.data({ id: "dup", code: EStatus.Request, name: "asyncOk", data: 2 })
  assert.equal(client.sent.length, countAfterFirst + 1)
  assert.deepEqual(client.sent.at(-1), { id: "dup", code: EStatus.Response, data: { ok: 1 } })

  handle.resetSession()
  await handle.data({ id: "dup", code: EStatus.Request, name: "asyncOk", data: 2 })
  assert.deepEqual(client.sent.at(-1), { id: "dup", code: EStatus.Response, data: { ok: 2 } })

  assert.throws(() => handle.data({ id: "bad", code: 99 }), TypeError)
})

test("HTTP: invalid compression headers, corrupted bodies, whitespace, and stop() log", async t => {
  const logs = []
  const logger = {
    trace() {},
    debug() {},
    info: (...args) => logs.push(args.join(" ")),
    error() {},
  }
  const http = new HTTP({ host: "127.0.0.1", port: 0 }, logger, {
    echo: value => value,
    boom() {
      throw Error("handler failed")
    },
  })
  await http.start()
  let stopped = false
  t.after(async () => {
    http.server.closeAllConnections()
    if (!stopped) await http.stop()
  })

  const { port } = http.server.address()
  const sendRaw = (path, headers, body) =>
    new Promise((resolve, reject) => {
      const req = httpRequest(
        `http://127.0.0.1:${port}${path}`,
        { method: "POST", headers, signal: AbortSignal.timeout(2000) },
        async res => {
          const chunks = []
          for await (const chunk of res) chunks.push(chunk)
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) })
        },
      )
      req.once("error", reject)
      req.end(body)
    })

  const badEncoding = await sendRaw(
    "/echo",
    { "content-type": "application/json", "content-encoding": "br-invalid" },
    Buffer.from('{"ok":true}'),
  )
  assert.equal(badEncoding.status, 400)

  const badGzip = await sendRaw(
    "/echo",
    { "content-type": "application/json", "content-encoding": "gzip" },
    Buffer.from("not-gzip"),
  )
  assert.equal(badGzip.status, 400)

  const badZstd = await sendRaw(
    "/echo",
    { "content-type": "application/json", "content-encoding": "zstd" },
    Buffer.from("not-zstd"),
  )
  assert.equal(badZstd.status, 400)

  const badMsgPack = await sendRaw(
    "/echo",
    { "content-type": "application/vnd.msgpack" },
    Buffer.from([0x93, 0x01]),
  )
  assert.equal(badMsgPack.status, 400)

  const paddedGzip = await sendRaw(
    "/echo",
    { "content-type": "application/json", "content-encoding": " gzip " },
    gzipSync(Buffer.from(JSON.stringify({ ok: true }))),
  )
  assert.equal(paddedGzip.status, 200)

  const errRes = await fetch(`http://127.0.0.1:${port}/boom`, {
    signal: AbortSignal.timeout(2000),
  })
  assert.equal(errRes.status, 500)
  assert.match((await errRes.json()).message, /handler failed/)

  const putRes = await fetch(`http://127.0.0.1:${port}/echo`, {
    method: "DELETE",
    signal: AbortSignal.timeout(2000),
  })
  assert.equal(putRes.status, 405)

  const notFoundRes = await fetch(`http://127.0.0.1:${port}/doesNotExist`, {
    signal: AbortSignal.timeout(2000),
  })
  assert.equal(notFoundRes.status, 404)

  http.server.closeAllConnections()
  await http.stop()
  stopped = true
  assert.ok(logs.some(line => line.includes("HTTP 服务器已关闭")))
})

test("HTTP: concurrent identical IDs execute once and share the result", {
  timeout: 3000,
}, async t => {
  let calls = 0
  const gate = Promise.withResolvers()
  const http = new HTTP({ host: "127.0.0.1", port: 0 }, createLogger(), {
    async slow(input) {
      calls++
      await gate.promise
      return { input, calls }
    },
  })
  await http.start()
  t.after(async () => {
    gate.resolve()
    http.server.closeAllConnections()
    await http.stop()
  })

  const url = `http://127.0.0.1:${http.server.address().port}/slow?id=concurrent-1`
  const makeReq = () =>
    fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify("hello"),
      signal: AbortSignal.timeout(2000),
    })

  const arrived1 = once(http.server, "request")
  const r1 = makeReq()
  await arrived1
  const arrived2 = once(http.server, "request")
  const r2 = makeReq()
  await arrived2
  gate.resolve()

  const [res1, res2] = await Promise.all([r1, r2])
  assert.equal(res1.status, 200)
  assert.equal(res2.status, 200)
  assert.deepEqual(await res1.json(), { input: "hello", calls: 1 })
  assert.deepEqual(await res2.json(), { input: "hello", calls: 1 })
  assert.equal(calls, 1)
})

test("connect/index: unified exports create working Socket and WebSocket pairs", {
  timeout: 4000,
}, async t => {
  assert.equal(typeof Connect.Common.Client, "function")
  assert.equal(typeof Connect.Common.Handle, "function")
  assert.equal(typeof Connect.Socket.Server, "function")
  assert.equal(typeof Connect.Socket.Client, "function")
  assert.equal(typeof Connect.WebSocket.Server, "function")
  assert.equal(typeof Connect.WebSocket.Client, "function")

  const logger = createLogger()
  const sockServer = new Connect.Socket.Server(logger, { ping: x => `sock:${x}` })
  const sockClient = new Connect.Socket.Client(logger, {})
  const wsServer = new Connect.WebSocket.Server(logger, { ping: x => `ws:${x}` })
  const wsClient = new Connect.WebSocket.Client(logger, {})

  t.after(async () => {
    sockClient.forceClose()
    wsClient.forceClose()
    if (sockServer.socket.listening) await sockServer.close()
    if (wsServer.ws) await wsServer.close()
  })

  await sockServer.listen("tcp://127.0.0.1:0")
  await sockClient.connect(`tcp://127.0.0.1:${sockServer.socket.address().port}`, 0)
  assert.equal(await sockClient.request("ping", "ok"), "sock:ok")

  await wsServer.listen(0)
  await wsClient.connect(`ws://127.0.0.1:${wsServer.ws.address().port}`, 0)
  assert.equal(await wsClient.request("ping", "ok"), "ws:ok")
})
