import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import fs from "node:fs/promises"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import {
  chalk,
  findArrays,
  getAllProps,
  getCircularReplacer,
  getCodeDir,
  getDate,
  getDateTime,
  getProjectDir,
  getRequestInfo,
  getRootDir,
  getSocketAddress,
  getSocketRemoteAddress,
  getTime,
  getTimeDiff,
  isEqualObj,
  isSubObj,
  Loging,
  makeError,
  modeMatch,
  promiseEvent,
  StringOrBuffer,
  StringOrNull,
  toBuffer,
  toJSON,
} from "../../lib/util/index.js"
import { selectArray } from "../../lib/util/tui.js"

test("chalk is exported and returns styled strings", () => {
  assert.equal(typeof chalk.blue, "function")
  assert.ok(chalk.blue("philia").includes("philia"))
})

test("makeError creates an Error with assigned properties", () => {
  const err = makeError("boom", { code: "E_BOOM", status: 500 }, { detail: "extra" })
  assert.ok(err instanceof Error)
  assert.equal(err.message, "boom")
  assert.equal(err.code, "E_BOOM")
  assert.equal(err.status, 500)
  assert.equal(err.detail, "extra")
})

test("findArrays returns first match in array1 order", () => {
  assert.equal(findArrays(["a", "b", "c"], ["c", "b"]), "b")
  assert.equal(findArrays(["a", "b"], ["x", "y"]), undefined)
  assert.equal(findArrays([], ["a"]), undefined)
})

test("StringOrNull handles null, null-prototype objects, and normal values", () => {
  assert.equal(StringOrNull(null), "null")
  assert.equal(StringOrNull(Object.create(null)), "[object null]")
  assert.equal(StringOrNull({ toString: () => "custom" }), "custom")
  assert.equal(StringOrNull(42), "42")
  assert.equal(StringOrNull("hello"), "hello")
})

test("StringOrBuffer decodes valid UTF-8 and preserves or encodes invalid UTF-8", () => {
  assert.equal(StringOrBuffer(Buffer.from("你好，Philia")), "你好，Philia")
  const invalid = Buffer.from([0xff, 0xfe, 0xfd])
  assert.equal(StringOrBuffer(invalid), invalid)
  assert.equal(StringOrBuffer(invalid, false), invalid)
  assert.equal(StringOrBuffer(invalid, true), `base64://${invalid.toString("base64")}`)
})

test("getCircularReplacer handles circular refs, Map, Set, Error, Buffer JSON, and functions", () => {
  const circular = { name: "root" }
  circular.self = circular
  const fn = function sample() {
    return 1
  }
  const data = {
    circular,
    map: new Map([["k", "v"]]),
    set: new Set([1, 2]),
    err: new Error("err-msg"),
    buf: Buffer.from("hello").toJSON(),
    fn,
    nil: null,
    num: 123,
  }
  const parsed = JSON.parse(JSON.stringify(data, getCircularReplacer()))
  assert.match(parsed.circular.self, /^\[Circular /)
  assert.deepEqual(parsed.map, [["k", "v"]])
  assert.deepEqual(parsed.set, [1, 2])
  assert.match(parsed.err, /err-msg/)
  assert.equal(parsed.buf, "hello")
  assert.match(parsed.fn, /function sample/)
  assert.equal(parsed.nil, null)
  assert.equal(parsed.num, 123)
})

test("toJSON handles strings, functions, errors, buffers, circular objects, and BigInt", () => {
  assert.equal(toJSON("plain"), "plain")
  assert.match(
    toJSON(() => 1),
    /=> 1/,
  )
  const err = new Error("json-err")
  assert.equal(toJSON(err), err.stack)
  assert.equal(toJSON(Buffer.from("abc")), "abc")
  const invalid = Buffer.from([0xff, 0xfe])
  assert.equal(toJSON(invalid), `base64://${invalid.toString("base64")}`)

  const circular = { a: 1 }
  circular.self = circular
  const out = toJSON(circular, 2)
  assert.ok(out.includes("\n"))
  assert.match(out, /\[Circular /)

  assert.equal(toJSON(undefined), "undefined")
  assert.equal(toJSON(1n), "1")
})

test("toBuffer converts Buffer, base64://, file paths, file:// URIs, and HTTP URLs", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-util-"))
  const filePath = path.join(dir, "sample.txt")
  await fs.writeFile(filePath, "hello file", "utf8")

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/plain" })
    res.end("hello http")
  })
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address()

  t.after(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await fs.rm(dir, { recursive: true, force: true })
  })

  const raw = Buffer.from("raw")
  assert.equal(await toBuffer(raw), raw)

  const b64 = Buffer.from("hello base64")
  assert.deepEqual(await toBuffer(`base64://${b64.toString("base64")}`), b64)

  assert.deepEqual(await toBuffer(filePath), Buffer.from("hello file"))
  assert.deepEqual(await toBuffer(`file://${filePath}`), Buffer.from("hello file"))
  assert.equal(await toBuffer(filePath, { path: true }), `file://${path.resolve(filePath)}`)

  const httpUrl = `http://127.0.0.1:${port}/data`
  assert.equal(await toBuffer(httpUrl, { http: true }), httpUrl)
  assert.deepEqual(await toBuffer(httpUrl), Buffer.from("hello http"))

  await assert.rejects(
    () => toBuffer(path.join(dir, "nonexistent.bin")),
    err => err.message === "数据转换失败",
  )
})

test("Loging formats objects, passes raw strings when opts.string=true, and truncates long output", () => {
  assert.equal(Loging("raw", { string: true }), "raw")
  assert.ok(Loging({ a: 1 }, { colors: false }).includes("a: 1"))
  const truncated = Loging("x".repeat(50), { string: true, length: 10 })
  assert.ok(truncated.startsWith("xxxxxxxxxx"))
  assert.ok(truncated.includes("40 more characters"))
})

test("getAllProps collects own and inherited property names", () => {
  class Parent {
    parentMethod() {}
  }
  class Child extends Parent {
    childMethod() {}
  }
  const props = getAllProps(new Child())
  assert.ok(props.has("childMethod"))
  assert.ok(props.has("parentMethod"))
  assert.equal(getAllProps(null).size, 0)
  assert.equal(getAllProps(undefined).size, 0)
})

test("promiseEvent resolves, rejects, times out, and always cleans up both listeners", async () => {
  const emitter = new EventEmitter()

  const p1 = promiseEvent(emitter, "done", "err", 5000)
  assert.equal(emitter.listenerCount("done"), 1)
  assert.equal(emitter.listenerCount("err"), 1)
  emitter.emit("done", "ok")
  assert.equal(await p1, "ok")
  assert.equal(emitter.listenerCount("done"), 0)
  assert.equal(emitter.listenerCount("err"), 0)

  const p2 = promiseEvent(emitter, "done", "err", 5000)
  assert.equal(emitter.listenerCount("done"), 1)
  assert.equal(emitter.listenerCount("err"), 1)
  const expected = new Error("failed")
  emitter.emit("err", expected)
  await assert.rejects(() => p2, expected)
  assert.equal(emitter.listenerCount("done"), 0)
  assert.equal(emitter.listenerCount("err"), 0)

  const p3 = promiseEvent(emitter, "done", "err", 20)
  await assert.rejects(
    () => p3,
    err => err.message === "等待事件超时" && err.timeout === 20,
  )
  assert.equal(emitter.listenerCount("done"), 0)
  assert.equal(emitter.listenerCount("err"), 0)

  const p4 = promiseEvent(emitter, "ping")
  emitter.emit("ping", 7)
  assert.equal(await p4, 7)
  assert.equal(emitter.listenerCount("ping"), 0)
})

test("isSubObj and isEqualObj compare shallow and nested objects", () => {
  assert.equal(isSubObj({ a: 1, b: undefined }, { a: 1, b: 2, c: 3 }), true)
  assert.equal(isSubObj({ a: 2 }, { a: 1 }), false)
  assert.equal(isSubObj({ a: { b: 1 } }, { a: { b: 1 }, c: 2 }, 1), false)
  assert.equal(isSubObj({ a: { b: 1 } }, { a: { b: 1 }, c: 2 }, 2), true)

  assert.equal(isEqualObj({ a: 1, b: 2 }, { a: 1, b: 2 }), true)
  assert.equal(isEqualObj({ a: 1 }, { a: 1, b: 2 }), false)
  assert.equal(isEqualObj({ a: { b: 1 } }, { a: { b: 1 } }, 2), true)
  assert.equal(isEqualObj({ a: { b: 1 } }, { a: { b: 2 } }, 2), false)
})

test("modeMatch supports include, exclude, and regexp modes", () => {
  assert.equal(modeMatch({ mode: "include", list: ["a", "b"] }, "a"), true)
  assert.equal(modeMatch({ mode: "include", list: "a" }, "b"), false)
  assert.equal(modeMatch({ mode: "exclude", list: ["a", "b"] }, "c"), true)
  assert.equal(modeMatch({ mode: "exclude", list: ["a", "b"] }, "a"), false)
  assert.equal(modeMatch({ mode: "regexp", list: ["^foo", "bar$"] }, "foobar"), true)
  assert.equal(modeMatch({ mode: "regexp", list: "^foo" }, "baz"), false)
})

test("date/time formatting and directory helpers return expected formats", () => {
  const d = new Date(2026, 0, 5, 9, 7, 3, 42)
  assert.equal(getDate(d), "2026-01-05")
  assert.equal(getTime(d), "09:07:03.042")
  assert.equal(getDateTime(d), "2026-01-05 09:07:03.042")

  assert.equal(getTimeDiff(1000, 1000), "0秒")
  assert.equal(getTimeDiff(0, 90061005), "1天1时1分1秒5")
  assert.equal(getTimeDiff(0, 500), "500")

  assert.equal(getCodeDir(), "lib")
  assert.equal(getRootDir(), "")
  assert.equal(getProjectDir("App", "Demo"), path.join("Project", "App", "Demo"))
})

test("getSocketAddress, getSocketRemoteAddress, and getRequestInfo format addresses safely", () => {
  assert.equal(
    getSocketAddress({ address: () => ({ address: "127.0.0.1", family: "IPv4", port: 8080 }) }),
    "127.0.0.1:8080",
  )
  assert.equal(
    getSocketAddress({ address: () => ({ address: "::1", family: "IPv6", port: 8080 }) }),
    "[::1]:8080",
  )
  assert.equal(getSocketAddress({ address: () => "/tmp/test.sock" }), "/tmp/test.sock")
  assert.equal(getSocketAddress({ address: () => null }), null)

  assert.deepEqual(
    getSocketRemoteAddress({ remoteFamily: "IPv4", remoteAddress: "10.0.0.1", remotePort: 1234 }),
    ["10.0.0.1:1234"],
  )
  assert.deepEqual(
    getSocketRemoteAddress({ remoteFamily: "IPv6", remoteAddress: "::1", remotePort: 1234 }),
    ["[::1]:1234"],
  )
  assert.deepEqual(getSocketRemoteAddress({}), [])

  assert.deepEqual(
    getRequestInfo({
      headers: { "x-forwarded-host": "proxy.example", host: "inner" },
      url: "/api",
      socket: {
        address: () => ({ address: "127.0.0.1", family: "IPv4", port: 80 }),
        remoteFamily: "IPv4",
        remoteAddress: "1.2.3.4",
        remotePort: 5678,
      },
    }),
    ["http://proxy.example/api", "1.2.3.4:5678"],
  )
  assert.deepEqual(
    getRequestInfo({
      headers: {},
      url: "/health",
      socket: { address: () => ({ address: "127.0.0.1", family: "IPv4", port: 3000 }) },
    }),
    ["http://127.0.0.1:3000/health"],
  )
})

test("selectArray formats numbered choices with optional descriptions", () => {
  assert.deepEqual(selectArray(["a", "b"]), [
    { name: "1. a", value: "a" },
    { name: "2. b", value: "b" },
  ])
  assert.deepEqual(
    selectArray(
      [
        ["v1", "First"],
        ["v2", "Second"],
      ],
      ["desc1", "desc2"],
    ),
    [
      { name: "1. First", value: "v1", description: "desc1" },
      { name: "2. Second", value: "v2", description: "desc2" },
    ],
  )
})
