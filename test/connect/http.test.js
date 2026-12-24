import assert from "node:assert/strict"
import { once } from "node:events"
import { request as httpRequest } from "node:http"
import { test } from "node:test"
import { gzipSync, gunzipSync, zstdCompressSync, zstdDecompressSync } from "node:zlib"
import { pack, unpack } from "msgpackr"
import HTTP from "../../lib/connect/common/http.js"

test("HTTP: wait for a shared result or poll without running the method again", async t => {
  const job = Promise.withResolvers()
  const failed = Promise.withResolvers()
  let calls = 0
  const logger = { trace() {}, debug() {}, info() {}, error() {} }
  const http = new HTTP({ host: "127.0.0.1", port: 0 }, logger, {
    async shared() {
      calls++
      return await job.promise
    },
    async failing() {
      const error = await failed.promise
      throw error
    },
    immediate: () => 42,
  })
  await http.start()
  t.after(async () => {
    job.resolve()
    failed.resolve(Error("test completed"))
    http.server.closeAllConnections()
    await http.stop()
  })

  const { port } = http.server.address()
  const request = path =>
    fetch(`http://127.0.0.1:${port}/${path}`, { signal: AbortSignal.timeout(3000) })

  const payload = { text: "你好，Philia" }
  assert.equal((await request("shared?id=example&async")).status, 202)
  assert.equal((await request("shared?id=example&async=1")).status, 202)
  const waitingArrived = once(http.server, "request", { signal: AbortSignal.timeout(3000) })
  const waiting = request("shared?id=example")
  await waitingArrived
  job.resolve(payload)
  const result = await waiting
  assert.equal(result.status, 200)
  assert.deepEqual(await result.json(), payload)
  assert.deepEqual(await (await request("shared?id=example&async")).json(), payload)
  assert.equal(calls, 1)

  assert.equal((await request("failing?id=failed&async")).status, 202)
  const errorArrived = once(http.server, "request", { signal: AbortSignal.timeout(3000) })
  const waitingForError = request("failing?id=failed")
  await errorArrived
  failed.resolve(Error("expected test error"))
  const error = await waitingForError
  assert.equal(error.status, 500)
  assert.match((await error.json()).message, /expected test error/)
  assert.equal((await request("failing?id=failed&async")).status, 500)

  const immediate = await request("immediate?async")
  assert.equal(immediate.status, 200)
  assert.equal(await immediate.json(), 42)
})

test("HTTP JSON: top-level strings round-trip and unsupported replies return an error", async t => {
  const logger = { trace() {}, debug() {}, info() {}, error() {} }
  const http = new HTTP({ host: "127.0.0.1", port: 0 }, logger, {
    echo: value => value,
    unsupported: () => ({ value: 1n }),
  })
  await http.start()
  t.after(async () => {
    http.server.closeAllConnections()
    await http.stop()
  })

  const url = `http://127.0.0.1:${http.server.address().port}`
  for (const value of ["你好，Philia", "", 0, false, null, ["字符串"]]) {
    const response = await fetch(`${url}/echo`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(value),
      signal: AbortSignal.timeout(2000),
    })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), value)
  }
  for (const path of ["unsupported?id=bad", "unsupported?id=bad&async"]) {
    const response = await fetch(`${url}/${path}`, { signal: AbortSignal.timeout(2000) })
    assert.equal(response.status, 500)
    assert.equal((await response.json()).name, "EncodeError")
  }
})

test("HTTP POST: reading the body preserves other request listeners", async t => {
  const logger = { trace() {}, debug() {}, info() {}, error() {} }
  const http = new HTTP({ host: "127.0.0.1", port: 0 }, logger, { echo: value => value })
  const observer = () => {}
  let request
  http.server.prependListener("request", req => {
    request = req
    for (const event of ["data", "end", "error", "close"]) req.on(event, observer)
  })
  await http.start()
  t.after(async () => {
    http.server.closeAllConnections()
    await http.stop()
  })

  const url = `http://127.0.0.1:${http.server.address().port}/echo`
  for (const [body, status] of [
    ['{"text":"你好"}', 200],
    ["{", 400],
  ]) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(2000),
    })
    assert.equal(response.status, status)
    if (status === 200) assert.deepEqual(await response.json(), { text: "你好" })
    else await response.text()
    for (const event of ["data", "end", "error", "close"])
      assert.ok(
        request.listeners(event).includes(observer),
        `missing ${event} observer after ${status}`,
      )
  }
})

test("HTTP MsgPack: media type casing and parameters work in requests and replies", async t => {
  const logger = { trace() {}, debug() {}, info() {}, error() {} }
  const http = new HTTP({ host: "127.0.0.1", port: 0 }, logger, { echo: value => value })
  await http.start()
  t.after(async () => {
    http.server.closeAllConnections()
    await http.stop()
  })

  const url = `http://127.0.0.1:${http.server.address().port}/echo`
  const value = { text: "你好，Philia", bin: Buffer.from([0, 127, 255]) }
  for (const contentType of [
    "application/vnd.msgpack",
    "Application/Vnd.MsgPack",
    'application/vnd.msgpack ; profile="example;v1"',
  ]) {
    await t.test(contentType, async () => {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": contentType },
        body: pack(value),
        signal: AbortSignal.timeout(2000),
      })
      assert.equal(response.status, 200)
      assert.equal(response.headers.get("content-type"), "application/vnd.msgpack")
      assert.deepEqual(unpack(Buffer.from(await response.arrayBuffer())), value)
    })
  }

  await t.test("missing media type still defaults to JSON", async () => {
    const response = await fetch(url, {
      method: "POST",
      body: Buffer.from(JSON.stringify("你好")),
      signal: AbortSignal.timeout(2000),
    })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("content-type"), "application/json")
    assert.equal(await response.json(), "你好")
  })
})

test("HTTP: promise-like handlers acknowledge, then return their final value or error", async t => {
  const logger = { trace() {}, debug() {}, info() {}, error() {} }
  const cases = new Map([
    ["success", Promise.withResolvers()],
    ["failure", Promise.withResolvers()],
  ])
  let thenReads = 0
  const http = new HTTP({ host: "127.0.0.1", port: 0 }, logger, {
    deferred(id) {
      return {
        result: cases.get(id).promise,
        get then() {
          thenReads++
          return function (resolve, reject) {
            this.result.then(resolve, reject)
          }
        },
      }
    },
    immediate: () => ({ then: "ordinary data" }),
  })
  await http.start()
  t.after(async () => {
    for (const job of cases.values()) job.resolve()
    http.server.closeAllConnections()
    await http.stop()
  })

  const url = `http://127.0.0.1:${http.server.address().port}`
  const request = (path, options) =>
    fetch(`${url}/${path}`, { ...options, signal: AbortSignal.timeout(2000) })
  for (const [id, job] of cases) {
    await t.test(id, async () => {
      const response = await request(`deferred?id=${id}&async`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(id),
      })
      assert.equal(response.status, 202)
      const arrived = once(http.server, "request", { signal: AbortSignal.timeout(2000) })
      const waiting = request(`deferred?id=${id}`)
      await arrived
      if (id === "success") job.resolve("completed")
      else job.reject(Error("deferred failure"))
      const completed = await waiting
      if (id === "success") {
        assert.equal(completed.status, 200)
        assert.equal(await completed.json(), "completed")
      } else {
        assert.equal(completed.status, 500)
        assert.match((await completed.json()).message, /deferred failure/)
      }
    })
  }
  assert.equal(thenReads, cases.size)
  const immediate = await request("immediate?async")
  assert.equal(immediate.status, 200)
  assert.deepEqual(await immediate.json(), { then: "ordinary data" })
})

for (const phase of ["pending", "finished"]) {
  test(`HTTP: retry the same ID after disconnect (${phase})`, { timeout: 3000 }, async t => {
    const job = Promise.withResolvers()
    let executions = 0
    const logger = { trace() {}, debug() {}, info() {}, error() {} }
    const http = new HTTP({ host: "127.0.0.1", port: 0 }, logger, {
      shared() {
        executions++
        return job.promise
      },
    })
    await http.start()
    t.after(async () => {
      job.resolve()
      http.server.closeAllConnections()
      await http.stop()
    })

    const url = `http://127.0.0.1:${http.server.address().port}/shared?id=retry-after-close`
    const observed = () => once(http.server, "request", { signal: AbortSignal.timeout(1500) })
    const originalArrived = observed()
    const cancel = new AbortController()
    const aborted = assert.rejects(fetch(url, { signal: cancel.signal }), { name: "AbortError" })
    void aborted.catch(() => {})
    const [, originalResponse] = await originalArrived
    const originalClosed = once(originalResponse, "close", { signal: AbortSignal.timeout(1500) })
    const reply = t.mock.method(http, "reply")
    cancel.abort()
    await Promise.all([aborted, originalClosed])

    const value = { ready: true, text: "重试" }
    if (phase === "finished") {
      job.resolve(value)
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(reply.mock.callCount(), 0, "the abandoned response was removed")
    }

    const retryArrived = observed()
    const retry = fetch(url, {
      headers: { "content-type": "application/vnd.msgpack" },
      signal: AbortSignal.timeout(1500),
    })
    void retry.catch(() => {})
    await retryArrived
    if (phase === "pending") job.resolve(value)
    const result = await retry
    assert.equal(result.status, 200)
    assert.equal(result.headers.get("content-type"), "application/vnd.msgpack")
    assert.deepEqual(unpack(Buffer.from(await result.arrayBuffer())), value)
    assert.equal(reply.mock.callCount(), 1, "only the retry receives the result")

    const cached = await fetch(`${url}&async`, { signal: AbortSignal.timeout(1500) })
    assert.equal(cached.status, 200)
    assert.deepEqual(await cached.json(), value)
    assert.equal(executions, 1)
  })
}

for (const [coding, encode, decode, contentType] of [
  ["gzip", gzipSync, gunzipSync, "application/json"],
  ["zstd", zstdCompressSync, zstdDecompressSync, "application/vnd.msgpack"],
]) {
  test(`HTTP: round-trip encoded POST bodies (${coding})`, { timeout: 3000 }, async t => {
    const logger = { trace() {}, debug() {}, info() {}, error() {} }
    const http = new HTTP({ host: "127.0.0.1", port: 0 }, logger, { echo: value => value })
    await http.start()
    t.after(async () => {
      http.server.closeAllConnections()
      await http.stop()
    })
    const value = { text: "你好，Philia", count: 42 }
    const useMsgPack = contentType === "application/vnd.msgpack"
    const body = encode(useMsgPack ? pack(value) : Buffer.from(JSON.stringify(value)))
    const { port } = http.server.address()
    const response = await new Promise((resolve, reject) => {
      const req = httpRequest(
        `http://127.0.0.1:${port}/echo`,
        {
          method: "POST",
          signal: AbortSignal.timeout(1500),
          headers: {
            "content-encoding": coding,
            "content-length": body.length,
            "content-type": contentType,
          },
        },
        resolve,
      )
      req.once("error", reject)
      req.end(body)
    })
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers["content-encoding"], coding)
    assert.equal(response.headers["content-type"], contentType)
    const chunks = []
    for await (const chunk of response) chunks.push(chunk)
    const result = decode(Buffer.concat(chunks))
    assert.deepEqual(useMsgPack ? unpack(result) : JSON.parse(result), value)
  })
}

test("HTTP: distinguish missing RPC methods from unsupported HTTP methods", {
  timeout: 3000,
}, async t => {
  const logger = { trace() {}, debug() {}, info() {}, error() {} }
  const http = new HTTP({ host: "127.0.0.1", port: 0 }, logger, { echo: () => "ready" })
  await http.start()
  t.after(async () => {
    http.server.closeAllConnections()
    await http.stop()
  })
  const base = `http://127.0.0.1:${http.server.address().port}`
  const signal = AbortSignal.timeout(1500)
  const missing = await fetch(`${base}/missing`, { signal })
  assert.equal(missing.status, 404)
  assert.equal(await missing.text(), "")
  const unsupported = await fetch(`${base}/echo`, { method: "PUT", signal })
  assert.equal(unsupported.status, 405)
  assert.equal(await unsupported.text(), "")
  const valid = await fetch(`${base}/echo`, { signal })
  assert.equal(valid.status, 200)
  assert.equal(await valid.json(), "ready")
})

test("HTTP: a cached ID can execute again only after the idle interval", {
  timeout: 3000,
}, async t => {
  let executions = 0
  const logger = { trace() {}, debug() {}, info() {}, error() {} }
  const http = new HTTP({ host: "127.0.0.1", port: 0 }, logger, { count: () => ++executions })
  http.timeout_idle = 1000
  await http.start()
  t.after(async () => {
    t.mock.timers.reset()
    http.server.closeAllConnections()
    await http.stop()
  })
  t.mock.timers.enable({ apis: ["setTimeout"] })

  const url = `http://127.0.0.1:${http.server.address().port}/count?id=cache-lifetime`
  const count = async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) })
    assert.equal(response.status, 200)
    return response.json()
  }
  assert.equal(await count(), 1)
  t.mock.timers.tick(999)
  assert.equal(await count(), 1)
  t.mock.timers.tick(1)
  assert.equal(await count(), 2)
})

test("HTTP: enforces optional access_token Bearer auth and path prefix routing", {
  timeout: 3000,
}, async t => {
  const logger = { trace() {}, debug() {}, info() {}, error() {} }
  const http = new HTTP(
    { host: "127.0.0.1", port: 0, access_token: "philia-secret", path: "/rpc/v1/" },
    logger,
    { ping: (body = "pong") => ({ ok: true, body }) },
  )
  await http.start()
  t.after(async () => {
    http.server.closeAllConnections()
    await http.stop()
  })

  const base = `http://127.0.0.1:${http.server.address().port}`
  const signal = AbortSignal.timeout(1500)

  const noAuth = await fetch(`${base}/rpc/v1/ping`, { signal })
  assert.equal(noAuth.status, 401)

  const wrongAuth = await fetch(`${base}/rpc/v1/ping`, {
    headers: { Authorization: "Bearer wrong-token" },
    signal,
  })
  assert.equal(wrongAuth.status, 401)

  const outsidePrefix = await fetch(`${base}/ping`, {
    headers: { Authorization: "Bearer philia-secret" },
    signal,
  })
  assert.equal(outsidePrefix.status, 404)

  const boundaryMismatch = await fetch(`${base}/rpc/v10/ping`, {
    headers: { Authorization: "Bearer philia-secret" },
    signal,
  })
  assert.equal(boundaryMismatch.status, 404)

  const valid = await fetch(`${base}/rpc/v1/ping`, {
    method: "POST",
    headers: {
      Authorization: "Bearer philia-secret",
      "Content-Type": "application/json",
    },
    body: JSON.stringify("hello"),
    signal,
  })
  assert.equal(valid.status, 200)
  assert.deepEqual(await valid.json(), { ok: true, body: "hello" })
})

test("HTTP: supports GET Accept msgpack negotiation, empty POST body, and access_token query fallback", {
  timeout: 3000,
}, async t => {
  const logger = { trace() {}, debug() {}, info() {}, error() {} }
  const http = new HTTP(
    { host: "127.0.0.1", port: 0, access_token: "query-secret", path: "/api" },
    logger,
    {
      getInfo: () => ({ name: "Philia", ok: true }),
      emptyPost: body => ({ receivedUndefined: body === undefined }),
    },
  )
  await http.start()
  t.after(async () => {
    http.server.closeAllConnections()
    await http.stop()
  })

  const base = `http://127.0.0.1:${http.server.address().port}`
  const signal = AbortSignal.timeout(1500)

  const getMsgPack = await fetch(`${base}/api/getInfo?access_token=query-secret`, {
    headers: { Accept: "application/vnd.msgpack" },
    signal,
  })
  assert.equal(getMsgPack.status, 200)
  assert.equal(getMsgPack.headers.get("content-type"), "application/vnd.msgpack")
  assert.deepEqual(unpack(Buffer.from(await getMsgPack.arrayBuffer())), {
    name: "Philia",
    ok: true,
  })

  const wrongQuery = await fetch(`${base}/api/getInfo?access_token=wrong`, { signal })
  assert.equal(wrongQuery.status, 401)

  const emptyJsonPost = await fetch(`${base}/api/emptyPost?access_token=query-secret`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "",
    signal,
  })
  assert.equal(emptyJsonPost.status, 200)
  assert.deepEqual(await emptyJsonPost.json(), { receivedUndefined: true })

  const emptyMsgpackPost = await fetch(`${base}/api/emptyPost`, {
    method: "POST",
    headers: {
      Authorization: "Bearer query-secret",
      "Content-Type": "application/vnd.msgpack",
    },
    body: new Uint8Array(0),
    signal,
  })
  assert.equal(emptyMsgpackPost.status, 200)
  assert.deepEqual(unpack(Buffer.from(await emptyMsgpackPost.arrayBuffer())), {
    receivedUndefined: true,
  })
})
