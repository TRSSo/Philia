import assert from "node:assert/strict"
import { once } from "node:events"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import WebSocket, { WebSocketServer } from "ws"
import { Project as AppOneBot } from "../../lib/project/project/app/OneBotv11.js"
import * as Common from "../../lib/project/project/common.js"
import { Project as ImplMilky } from "../../lib/project/project/impl/Milky.js"
import { Project as ImplOneBot } from "../../lib/project/project/impl/OneBotv11.js"
import * as Philia from "../../lib/project/project/philia.js"

const getFreePort = async () => {
  const wss = new WebSocketServer({ port: 0 })
  await once(wss, "listening")
  const addr = wss.address()
  await new Promise(resolve => wss.close(resolve))
  return addr.port
}

test("Common.Project validates config order, propagates logger, and initializes Manager", () => {
  const order = []
  class DummyProject extends Common.Project {
    verifyConfig() {
      order.push("verifyConfig")
    }
    async start() {}
    async stop() {}
  }

  const project = new DummyProject({
    id: "dummy-1",
    name: "Dummy",
    logger: { level: "WARN" },
    philia: {
      name: "Philia",
      type: "Socket",
      role: "Server",
      path: path.join(os.tmpdir(), "philia-dummy-test.sock"),
    },
    manager: {
      logger: { max_lines: 50 },
      philia: {
        name: "Philia",
        type: "Socket",
        role: "Server",
        path: path.join(os.tmpdir(), "philia-dummy-mgr.sock"),
      },
    },
  })

  assert.deepEqual(order, ["verifyConfig"])
  assert.equal(project.config.philia.logger?.level, "WARN")
  assert.ok(project.manager)
  assert.equal(project.manager.config.logger.max_lines, 50)
})

test("Philia.Project validates Socket and WebSocket config rigorously", () => {
  assert.throws(
    () => new Philia.Project({ name: "Philia", type: "Socket", role: "Invalid" }),
    TypeError,
  )
  assert.throws(
    () => new Philia.Project({ name: "Philia", type: "HTTP", role: "Server" }),
    TypeError,
  )
  assert.throws(
    () => new Philia.Project({ name: "Philia", type: "Socket", role: "Client", path: "not-array" }),
    TypeError,
  )
  assert.throws(
    () => new Philia.Project({ name: "Philia", type: "Socket", role: "Client", path: [123] }),
    TypeError,
  )
  assert.throws(
    () => new Philia.Project({ name: "Philia", type: "Socket", role: "Server", path: 123 }),
    TypeError,
  )
  assert.throws(
    () => new Philia.Project({ name: "Philia", type: "WebSocket", role: "Client", path: [true] }),
    TypeError,
  )
  for (const badPort of [0, 65536, -1, 3000.5, "3000", undefined]) {
    assert.throws(
      () =>
        new Philia.Project({ name: "Philia", type: "WebSocket", role: "Server", path: badPort }),
      TypeError,
    )
  }
})

test("Philia.Project supports WebSocket and Socket start, double-start guard, stop, and restart", {
  timeout: 10000,
}, async t => {
  const port = await getFreePort()
  const server = new Philia.Project(
    { name: "Philia", type: "WebSocket", role: "Server", path: port },
    { ping: async () => "pong" },
  )
  const client = new Philia.Project({
    name: "Philia",
    type: "WebSocket",
    role: "Client",
    path: [`ws://127.0.0.1:${port}`],
  })

  await server.stop()
  await client.stop()

  t.after(async () => {
    await client.stop()
    await server.stop()
  })

  await server.start()
  await assert.rejects(() => server.start(), /已启动/)
  await client.start()
  assert.equal(client.clients.size, 1)

  const [conn] = client.clients
  assert.equal(await conn.request("ping"), "pong")

  await client.stop()
  await server.stop()
  assert.equal(server.server.wss.size, 0)
  assert.equal(server.clients.size, 0)

  await server.start()
  await client.start()
  await client.stop()
  await server.stop()

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-sock-"))
  const sockPath = path.join(tmpDir, "philia.sock")
  const sockServer = new Philia.Project(
    { name: "Philia", type: "Socket", role: "Server", path: sockPath },
    { echo: async data => data },
  )
  const sockClient = new Philia.Project({
    name: "Philia",
    type: "Socket",
    role: "Client",
    path: [`file://${sockPath}`],
  })
  t.after(async () => {
    await sockClient.stop()
    await sockServer.stop()
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  await sockServer.start()
  await sockClient.start()
  const [sconn] = sockClient.clients
  assert.deepEqual(await sconn.request("echo", { hello: "world" }), { hello: "world" })
  await sockClient.stop()
  await sockServer.stop()
})

test("OneBotv11 Impl Project validates config and supports ws / ws-reverse lifecycle and restart", {
  timeout: 10000,
}, async t => {
  const basePhilia = async () => ({
    name: "Philia",
    type: "WebSocket",
    role: "Server",
    path: await getFreePort(),
  })

  const philiaCfg = await basePhilia()
  for (const server of [
    undefined,
    { type: "http", path: "http://127.0.0.1:1" },
    { type: "ws", path: 12345 },
    { type: "ws", path: "   " },
    { type: "ws-reverse", path: "ws://127.0.0.1:1" },
    { type: "ws-reverse", path: 0 },
    { type: "ws-reverse", path: 70000 },
    { type: "ws-reverse", path: 1234.5 },
  ]) {
    assert.throws(
      () => new ImplOneBot({ id: "bad", name: "ImplBad", server, philia: philiaCfg }),
      TypeError,
    )
  }

  const revPort = await getFreePort()
  const implRev = new ImplOneBot({
    id: "impl-rev",
    name: "ImplRev",
    server: { type: "ws-reverse", path: revPort },
    philia: await basePhilia(),
  })
  t.after(() => implRev.stop())

  await implRev.stop()
  await implRev.start()
  await assert.rejects(() => implRev.start(), /已启动/)
  await implRev.stop()
  await implRev.stop()
  await implRev.start()
  await implRev.stop()

  const wsPort = await getFreePort()
  const remote = new WebSocketServer({ port: wsPort })
  await once(remote, "listening")
  t.after(() => new Promise(resolve => remote.close(resolve)))

  const implWs = new ImplOneBot({
    id: "impl-ws",
    name: "ImplWs",
    server: { type: "ws", path: `ws://127.0.0.1:${wsPort}` },
    philia: await basePhilia(),
  })
  t.after(() => implWs.stop())

  await implWs.start()
  await assert.rejects(() => implWs.start(), /已启动/)
  await implWs.stop()
  await implWs.start()
  await implWs.stop()

  const closedPort = await getFreePort()
  const implFail = new ImplOneBot({
    id: "impl-fail",
    name: "ImplFail",
    server: { type: "ws", path: `ws://127.0.0.1:${closedPort}` },
    philia: await basePhilia(),
  })
  await assert.rejects(() => implFail.start())
  assert.equal(implFail.client, undefined)
})

test("Milky Impl Project validates URL config, starts, handles idempotent start/stop, and restarts", {
  timeout: 10000,
}, async t => {
  const philiaPort = await getFreePort()
  assert.throws(
    () =>
      new ImplMilky({
        id: "milky-bad",
        name: "MilkyBad",
        server: "not-a-valid-url",
        philia: { name: "Philia", type: "WebSocket", role: "Server", path: philiaPort },
      }),
    TypeError,
  )

  const milkyPort = await getFreePort()
  const milkyWss = new WebSocketServer({ port: milkyPort })
  await once(milkyWss, "listening")
  t.after(() => new Promise(resolve => milkyWss.close(resolve)))

  const milky = new ImplMilky({
    id: "milky-ok",
    name: "MilkyOk",
    server: `ws://127.0.0.1:${milkyPort}/`,
    philia: { name: "Philia", type: "WebSocket", role: "Server", path: philiaPort },
  })
  t.after(() => milky.stop())

  assert.ok(milky.config.server instanceof URL)
  await milky.stop()
  await milky.start()
  await milky.start()
  await milky.stop()
  await milky.start()
  await milky.stop()
})

test("OneBotv11 App Project validates config, supports restart, and forwards events", {
  timeout: 10000,
}, async t => {
  const philiaPort = await getFreePort()
  const philiaClientCfg = {
    name: "Philia",
    type: "WebSocket",
    role: "Client",
    path: [`ws://127.0.0.1:${philiaPort}`],
  }

  for (const server of [
    undefined,
    { type: "http", path: 1234 },
    { type: "ws", path: 25361 },
    { type: "ws", path: "" },
    { type: "ws-reverse", path: "ws://127.0.0.1:25361" },
    { type: "ws-reverse", path: 0 },
    { type: "ws-reverse", path: 65536 },
    { type: "ws-reverse", path: 2536.5 },
  ]) {
    assert.throws(
      () => new AppOneBot({ id: "app-bad", name: "AppBad", server, philia: philiaClientCfg }),
      TypeError,
    )
  }

  const impl = new Philia.Project(
    { name: "Philia", type: "WebSocket", role: "Server", path: philiaPort },
    { getSelfInfo: async () => ({ id: "42", name: "Bot" }) },
  )
  const appPort = await getFreePort()
  const app = new AppOneBot({
    id: "app-restart",
    name: "AppRestart",
    server: { type: "ws-reverse", path: appPort },
    philia: philiaClientCfg,
  })
  t.after(async () => {
    await app.stop()
    await impl.stop()
  })

  await impl.start()
  await app.start()
  await assert.rejects(() => app.start(), /已启动/)

  await app.stop()
  await app.start()

  const ws = new WebSocket(`ws://127.0.0.1:${appPort}`)
  await once(ws, "open")
  try {
    const received = []
    ws.on("message", data => received.push(JSON.parse(data.toString())))

    const [conn] = impl.clients
    assert.ok(conn)
    await conn.request("event", {
      type: "message",
      sub_type: "private",
      time: Math.floor(Date.now() / 1000),
      self_id: "42",
      id: "msg-1",
      user: { id: "100", name: "User" },
      message: [{ type: "text", data: "meow" }],
    })

    await new Promise(resolve => setTimeout(resolve, 100))
    assert.ok(
      received.some(item => item.post_type === "message" && item.raw_message === "meow"),
      `Expected forwarded message event, got: ${JSON.stringify(received)}`,
    )
  } finally {
    const closed = once(ws, "close")
    ws.close()
    await closed
  }
})
