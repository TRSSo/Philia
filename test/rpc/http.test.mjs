import assert from "node:assert/strict"
import { once } from "node:events"
import { test } from "node:test"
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
