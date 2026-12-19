import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer as createHTTPServer } from "node:http"
import { createServer } from "node:net"
import { test } from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { WebSocketServer } from "ws"
import SocketClient from "../../lib/connect/socket/client.js"
import RPCSocketServer from "../../lib/connect/socket/server.js"
import WebSocketClient from "../../lib/connect/websocket/client.js"
import RPCWebSocketServer from "../../lib/connect/websocket/server.js"

for (const transport of ["Socket", "WebSocket"]) {
  test(`${transport}: peer closing during handshake rejects without waiting for metadata timeout`, {
    timeout: 5000,
  }, async t => {
    const isSocket = transport === "Socket"
    const server = isSocket
      ? createServer(socket => socket.once("data", () => socket.end()))
      : new WebSocketServer({ host: "127.0.0.1", port: 0 })
    if (isSocket) server.listen(0, "127.0.0.1")
    else server.on("connection", socket => socket.once("message", () => socket.close(1000)))
    await once(server, "listening")
    const logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }
    const client = new (isSocket ? SocketClient : WebSocketClient)(
      logger,
      {},
      {
        timeout: { send: 3000 },
      },
    )
    t.after(async () => {
      client.forceClose()
      await new Promise(resolve => server.close(resolve))
    })
    const path = `${isSocket ? "tcp" : "ws"}://127.0.0.1:${server.address().port}`
    const ready = client.connect(path, 0)
    const pending = client.request("echo")
    const ac = new AbortController()
    const timeout = delay(1200, undefined, { signal: ac.signal }).then(() =>
      assert.fail("metadata timeout should not gate disconnect"),
    )
    try {
      await Promise.race([
        Promise.all([
          assert.rejects(ready, { code: "RPC_DISCONNECTED" }),
          assert.rejects(pending, { code: "RPC_DISCONNECTED" }),
        ]),
        timeout,
      ])
      // A failed handshake releases the guard, so a new attempt reaches the peer.
      await Promise.race([
        assert.rejects(client.connect(path, 0), { code: "RPC_DISCONNECTED" }),
        timeout,
      ])
    } finally {
      ac.abort()
    }
  })
}

for (const transport of ["Socket", "WebSocket"]) {
  test(`${transport}: reject overlapping connect without interrupting the first RPC session`, {
    timeout: 5000,
  }, async t => {
    const isSocket = transport === "Socket"
    const logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }
    const handlers = { echo: data => data }
    const server = isSocket
      ? new RPCSocketServer(logger, handlers)
      : new RPCWebSocketServer(logger, handlers, { ws: { host: "127.0.0.1", port: 0 } })
    await (isSocket ? server.listen("tcp://127.0.0.1:0") : server.listen())
    const client = new (isSocket ? SocketClient : WebSocketClient)(logger, {})
    const sockets = new Set()
    t.after(async () => {
      for (const socket of sockets) {
        if (isSocket) socket.destroy()
        else socket.terminate()
      }
      await server.close()
    })

    const { port } = (isSocket ? server.socket : server.ws).address()
    const url = `${isSocket ? "tcp" : "ws"}://127.0.0.1:${port}`
    const open = () => {
      const ready = client.connect(url, 0)
      sockets.add(client.event)
      void ready.catch(() => {})
      return ready
    }
    const ready = open()
    const original = client.event
    assert.throws(() => {
      open()
    }, /连接正在建立/)
    assert.equal(client.event, original)
    await ready
    assert.equal(await client.request("echo", "first connection"), "first connection")

    await client.close()
    await open()
    assert.equal(await client.request("echo", "reconnected"), "reconnected")
    await client.close()
  })
}

for (const reconnect of [0, 1000]) {
  test(`WebSocket: closing an in-progress upgrade is intentional (reconnect=${reconnect})`, {
    timeout: 3000,
  }, async t => {
    const arrived = Promise.withResolvers()
    const server = createHTTPServer()
    let peer
    server.on("upgrade", (_req, socket) => {
      peer = socket
      arrived.resolve()
    })
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    const errors = []
    const logger = {
      trace() {},
      debug() {},
      info() {},
      warn() {},
      error: (...args) => errors.push(args),
    }
    const client = new WebSocketClient(logger, {})
    t.after(async () => {
      client.forceClose()
      peer?.destroy()
      await new Promise(resolve => server.close(resolve))
    })
    const ready = client.connect(`ws://127.0.0.1:${server.address().port}`, reconnect)
    const cancelled = ready && assert.rejects(ready, { code: "RPC_DISCONNECTED" })
    void cancelled?.catch(() => {})
    await arrived.promise

    await Promise.all([client.close(), client.close(), cancelled])
    assert.deepEqual(errors, [])
    assert.equal(client.reconnect_allow, false)
    assert.equal(client.reconnect_timeout, undefined)
    await assert.rejects(client.request("echo"), { code: "RPC_DISCONNECTED" })
  })
}

test("WebSocket: a rejected upgrade still reports the server error", { timeout: 3000 }, async t => {
  const server = createHTTPServer((_req, res) => res.writeHead(503).end())
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => new Promise(resolve => server.close(resolve)))
  const logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }
  const client = new WebSocketClient(logger, {})
  await assert.rejects(client.connect(`ws://127.0.0.1:${server.address().port}`, 0), /503/)
})

for (const transport of ["Socket", "WebSocket"]) {
  test(`${transport}: a synchronous connect error rejects queued requests without replay`, {
    timeout: 3000,
  }, async t => {
    const isSocket = transport === "Socket"
    const logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }
    const seen = []
    const handlers = {
      echo(data) {
        seen.push(data)
        return data
      },
    }
    const server = isSocket
      ? new RPCSocketServer(logger, handlers)
      : new RPCWebSocketServer(logger, handlers, { ws: { host: "127.0.0.1", port: 0 } })
    await (isSocket ? server.listen("tcp://127.0.0.1:0") : server.listen())
    const client = new (isSocket ? SocketClient : WebSocketClient)(logger, {})
    t.after(async () => {
      client.forceClose()
      await server.close()
    })

    const old = client.request("echo", "old request")
    void old.catch(() => {})
    assert.throws(
      () => client.connect(isSocket ? "tcp://127.0.0.1" : "ws://["),
      isSocket ? /无效的 TCP 地址/ : /Invalid URL/,
    )
    assert.equal(client.reconnect_allow, false)
    await assert.rejects(old, { code: "RPC_DISCONNECTED" })
    await assert.rejects(client.request("echo", "after failure"), { code: "RPC_DISCONNECTED" })

    const { port } = (isSocket ? server.socket : server.ws).address()
    await client.connect(`${isSocket ? "tcp" : "ws"}://127.0.0.1:${port}`, 0)
    assert.equal(await client.request("echo", "fresh request"), "fresh request")
    assert.deepEqual(seen, ["fresh request"])
    await client.close()
  })
}

test("A connect attempt without an address rejects pre-connect requests", {
  timeout: 3000,
}, async t => {
  const logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }
  const client = new SocketClient(logger, {})
  t.after(() => client.forceClose())
  const pending = client.request("echo")
  void pending.catch(() => {})
  assert.throws(() => client.connect(), /连接地址为空/)
  assert.equal(client.cache.size, 0)
  await assert.rejects(pending, { code: "RPC_DISCONNECTED" })
})

for (const transport of ["Socket", "WebSocket"]) {
  test(`${transport}: a protocol version mismatch does not open a session`, {
    timeout: 4000,
  }, async t => {
    const isSocket = transport === "Socket"
    const logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }
    const server = isSocket
      ? new RPCSocketServer(logger, { echo: data => data })
      : new RPCWebSocketServer(
          logger,
          { echo: data => data },
          { ws: { host: "127.0.0.1", port: 0 } },
        )
    await (isSocket ? server.listen("tcp://127.0.0.1:0") : server.listen())
    const { port } = (isSocket ? server.socket : server.ws).address()
    const url = `${isSocket ? "tcp" : "ws"}://127.0.0.1:${port}`
    const client = new (isSocket ? SocketClient : WebSocketClient)(
      logger,
      {},
      { meta: { version: 2 } },
    )
    t.after(async () => {
      client.forceClose()
      await server.close()
    })
    const failed = client.connect(url, 0)
    const closed = once(client.event, "close", { signal: AbortSignal.timeout(1500) })
    await Promise.all([assert.rejects(failed, /协议版本不支持|连接断开/), closed])
    assert.equal(client.open, false)
    assert.equal(server.clients.size, 0)

    client.meta.local.version = 1
    await client.connect(url, 0)
    assert.equal(await client.request("echo", "compatible"), "compatible")
  })
}
