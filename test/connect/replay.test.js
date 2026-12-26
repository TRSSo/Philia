import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import * as Connect from "../../lib/connect/index.js"
import { App } from "../../lib/plugin/index.js"
import EventHandle from "../../lib/protocol/common/event.js"
import OICQ from "../../lib/protocol/oicq/index.js"

const silentLogger = {
  trace() {},
  debug() {},
  info() {},
  mark() {},
  warn() {},
  error() {},
  fatal() {},
}

function makeMessageEvent(id, text, time = 1000) {
  return {
    id,
    type: "message",
    scene: "user",
    time,
    user: { id: "u1", name: "Alice" },
    message: [{ type: "text", data: text }],
    summary: text,
  }
}

function createFakeImplServer(transport) {
  const clients = new Set()
  const philiaStub = { clients }
  const eventHandle = new EventHandle(philiaStub)
  const receivedCalls = []

  const handlers = {
    getSelfInfo: () => ({ id: "bot1", name: "BotOne" }),
    getVersion: () => ({
      impl: { id: "TEST", name: "TestImpl", version: "1.0.0" },
      proto: { id: "TEST", name: "TestProto", version: "1.0.0" },
    }),
    getUserArray: () => [{ id: "u1", name: "Alice" }],
    getGroupArray: () => [],
    getSelfCookie: () => ({}),
    getSelfCSRFToken: () => 0,
    receiveEvent(req, client) {
      receivedCalls.push({ req, client })
      return eventHandle.receive(req.event, client, req.resume_from_seq)
    },
    unreceiveEvent(req, client) {
      return eventHandle.unreceive(req.event, client)
    },
  }

  const opts =
    transport === "WebSocket"
      ? {
          ws: { host: "127.0.0.1", port: 0 },
          connected_fn: c => clients.add(c),
          closed_fn: c => clients.delete(c),
        }
      : {
          connected_fn: c => clients.add(c),
          closed_fn: c => clients.delete(c),
        }

  const server = new Connect[transport].Server(silentLogger, handlers, opts)
  return {
    server,
    clients,
    eventHandle,
    receivedCalls,
    async listen() {
      if (transport === "WebSocket") {
        await server.listen()
        const { port } = server.ws.address()
        return `ws://127.0.0.1:${port}`
      }
      await server.listen("tcp://127.0.0.1:0")
      const { port } = server.socket.address()
      return `tcp://127.0.0.1:${port}`
    },
    close() {
      return server.close()
    },
  }
}

test("EventHandle warns when resume_from_seq is older than the 256-entry ring buffer", () => {
  const warnings = []
  const client = {
    logger: {
      ...silentLogger,
      warn: (...args) => warnings.push(args.join(" ")),
    },
    request: async () => {},
  }
  const philiaStub = { clients: new Set([client]) }
  const handle = new EventHandle(philiaStub)

  for (let i = 1; i <= EventHandle.BUFFER_SIZE + 10; i++) {
    handle.handle(makeMessageEvent(`m-${i}`, `msg-${i}`, i))
  }

  handle.receive([{ type: "message", handle: "handle" }], client, 1)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /缺口|resume_from_seq=1/)
})

test("App.Project replays missed events on Socket disconnect/reconnect without duplicates", {
  timeout: 10000,
}, async t => {
  const pluginDir = await mkdtemp(join(tmpdir(), "philia-replay-app-"))
  t.after(() => rm(pluginDir, { recursive: true, force: true }))

  const impl = createFakeImplServer("Socket")
  t.after(() => impl.close())
  const url = await impl.listen()

  const received = []
  const app = new App.Project(
    {
      id: "replay-app",
      name: "ReplayApp",
      command: { prefix: "/", split: " " },
      philia: {
        name: "ReplayApp",
        type: "Socket",
        role: "Client",
        path: [url],
        opts: { timeout: { send: 100, wait: 1500, idle: 20000 }, reconnect: 100 },
      },
      logger: { level: "OFF" },
    },
    pluginDir,
  )
  t.after(() => app.stop())

  await app.start()
  app.plugin.event.push({
    plugin: { name: "collector" },
    type: "message",
    scene: "user",
    method: ctx => received.push({ id: ctx.event.id, seq: ctx.event.seq, text: ctx.event.summary }),
  })
  // Wait for initial receiveEvent subscription
  for (let i = 0; i < 100 && impl.receivedCalls.length < 1; i++) {
    await new Promise(r => setTimeout(r, 10))
  }
  assert.equal(impl.receivedCalls.length, 1)
  assert.equal(impl.receivedCalls[0].req.resume_from_seq, undefined)

  // Publish event #1 while connected
  impl.eventHandle.handle(makeMessageEvent("e1", "first", 1))
  for (let i = 0; i < 100 && received.length < 1; i++) {
    await new Promise(r => setTimeout(r, 10))
  }
  assert.deepEqual(
    received.map(e => e.id),
    ["e1"],
  )

  // Drop the server-side peer to simulate transient disconnect
  const [firstPeer] = impl.server.clients
  firstPeer.forceClose()
  await new Promise(r => setTimeout(r, 50))

  // Publish events #2 and #3 while disconnected
  impl.eventHandle.handle(makeMessageEvent("e2", "second", 2))
  impl.eventHandle.handle(makeMessageEvent("e3", "third", 3))

  // Wait for automatic reconnect and replay
  for (let i = 0; i < 200 && received.length < 3; i++) {
    await new Promise(r => setTimeout(r, 25))
  }

  assert.ok(impl.receivedCalls.length >= 2)
  assert.equal(impl.receivedCalls[1].req.resume_from_seq, 1)
  assert.deepEqual(
    received.map(e => e.id),
    ["e1", "e2", "e3"],
  )
})

test("OICQ Client replays missed events on WebSocket disconnect/reconnect without duplicates", {
  timeout: 10000,
}, async t => {
  const impl = createFakeImplServer("WebSocket")
  t.after(() => impl.close())
  const url = await impl.listen()

  const client = OICQ.createClient("bot1", { logger: silentLogger })
  t.after(() => client.logout())

  const received = []
  client.on("message.private.friend", e => received.push({ id: e.message_id, text: e.raw_message }))

  await client.login(url)
  client.client.timeout.send = 100
  assert.equal(impl.receivedCalls.length, 1)
  assert.equal(impl.receivedCalls[0].req.resume_from_seq, undefined)

  // Publish event #1 while connected
  impl.eventHandle.handle(makeMessageEvent("w1", "alpha", 1))
  for (let i = 0; i < 100 && received.length < 1; i++) {
    await new Promise(r => setTimeout(r, 10))
  }
  assert.deepEqual(
    received.map(e => e.text),
    ["alpha"],
  )
  assert.equal(client.lastSeq, 1)

  // Drop the server-side peer and wait for automatic reconnect
  const reconnected = once(client, "system.online", { signal: AbortSignal.timeout(5000) })
  const [firstPeer] = impl.server.clients
  firstPeer.forceClose()

  // Publish events #2 and #3 while disconnected
  impl.eventHandle.handle(makeMessageEvent("w2", "beta", 2))
  impl.eventHandle.handle(makeMessageEvent("w3", "gamma", 3))

  await reconnected
  for (let i = 0; i < 100 && received.length < 3; i++) {
    await new Promise(r => setTimeout(r, 15))
  }

  assert.ok(impl.receivedCalls.length >= 2)
  assert.equal(impl.receivedCalls[1].req.resume_from_seq, 1)
  assert.deepEqual(
    received.map(e => e.text),
    ["alpha", "beta", "gamma"],
  )

  // Verify duplicate event with seq <= lastSeq is ignored
  await client.handle["message.user"]({
    ...makeMessageEvent("w2-dup", "beta-dup", 2),
    seq: 2,
  })
  assert.deepEqual(
    received.map(e => e.text),
    ["alpha", "beta", "gamma"],
  )
})
