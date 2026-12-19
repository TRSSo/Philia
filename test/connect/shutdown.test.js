import assert from "node:assert/strict"
import { once } from "node:events"
import { createConnection } from "node:net"
import { test } from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { WebSocket } from "ws"
import SocketClient from "../../lib/connect/socket/client.js"
import SocketServer from "../../lib/connect/socket/server.js"
import WebSocketClient from "../../lib/connect/websocket/client.js"
import WebSocketServer from "../../lib/connect/websocket/server.js"

for (const transport of ["Socket", "WebSocket"]) {
  test(`${transport}: server shutdown closes both ready and handshaking peers`, {
    timeout: 5000,
  }, async t => {
    const isSocket = transport === "Socket"
    const started = Promise.withResolvers()
    const finish = Promise.withResolvers()
    const logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }
    const handlers = {
      async hold() {
        started.resolve()
        await finish.promise
      },
    }
    const options = { timeout: { send: 3000 } }
    const server = isSocket
      ? new SocketServer(logger, handlers, options)
      : new WebSocketServer(logger, handlers, {
          ...options,
          ws: { host: "127.0.0.1", port: 0 },
        })
    if (isSocket) {
      const ready = once(server.socket, "listening")
      server.listen("tcp://127.0.0.1:0")
      await ready
    } else await server.listen()

    const listener = isSocket ? server.socket : server.ws
    const { port } = listener.address()
    const url = `${isSocket ? "tcp" : "ws"}://127.0.0.1:${port}`
    const peer = new (isSocket ? SocketClient : WebSocketClient)(logger, {}, options)
    const negotiating = isSocket
      ? createConnection({ host: "127.0.0.1", port })
      : new WebSocket(url)
    let stopping
    t.after(async () => {
      finish.resolve()
      if (isSocket) negotiating.destroy()
      else negotiating.terminate()
      peer.forceClose()
      await (stopping ?? server.close())
    })

    await Promise.all([
      peer.connect(url, 0),
      once(negotiating, isSocket ? "data" : "message", { signal: AbortSignal.timeout(2000) }),
    ])
    const result = assert.rejects(peer.request("hold"), { code: "RPC_DISCONNECTED" })
    await started.promise
    assert.equal(server.clients.size, 1)

    const disconnected = once(negotiating, "close", { signal: AbortSignal.timeout(2500) })
    const ac = new AbortController()
    const deadline = delay(1200, undefined, { signal: ac.signal }).then(() =>
      assert.fail("shutdown waited for the metadata timeout"),
    )
    try {
      stopping = server.close()
      await Promise.race([Promise.all([stopping, disconnected, result]), deadline])
      assert.equal(server.clients.size, 0)
    } finally {
      ac.abort()
    }
  })
}

async function closePromptly(client) {
  const ac = new AbortController()
  try {
    await Promise.race([
      client.close(),
      delay(500, undefined, { signal: ac.signal }).then(() =>
        assert.fail("close() is waiting for an event that will not fire"),
      ),
    ])
  } finally {
    ac.abort()
  }
}

for (const [Client, transport] of [
  [SocketClient, "Socket"],
  [WebSocketClient, "WebSocket"],
]) {
  test(`${transport}: a client may close before it connects`, { timeout: 3000 }, async () => {
    const client = new Client(
      { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      {},
      {
        timeout: { wait: 600 },
      },
    )
    await closePromptly(client)
    client.forceClose()
    await assert.rejects(client.request("echo"), { code: "RPC_DISCONNECTED" })
  })
}

for (const transport of ["Socket", "WebSocket"]) {
  test(`${transport}: close after disconnect cancels a pending automatic reconnect`, {
    timeout: 3000,
  }, async t => {
    const isSocket = transport === "Socket"
    const connected = Promise.withResolvers()
    const disconnected = Promise.withResolvers()
    const logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }
    const server = isSocket
      ? new SocketServer(logger)
      : new WebSocketServer(logger, {}, { ws: { host: "127.0.0.1", port: 0 } })
    await (isSocket ? server.listen("tcp://127.0.0.1:0") : server.listen())
    const client = new (isSocket ? SocketClient : WebSocketClient)(
      logger,
      {},
      {
        timeout: { send: 1000, wait: 600 },
        connected_fn: connected.resolve,
        closed_fn: disconnected.resolve,
      },
    )
    t.after(async () => {
      if (client.event) client.forceClose()
      await server.close()
    })

    const { port } = (isSocket ? server.socket : server.ws).address()
    client.connect(`${isSocket ? "tcp" : "ws"}://127.0.0.1:${port}`, 1000)
    await connected.promise
    assert.ok((await client.request("getHandleList")).includes("heartbeat"))
    const [peer] = server.clients
    peer.forceClose()
    await disconnected.promise

    assert.ok(client.reconnect_timeout)
    await closePromptly(client)
    await closePromptly(client)
    assert.equal(client.reconnect_allow, false)
    await assert.rejects(client.request("heartbeat"), { code: "RPC_DISCONNECTED" })
  })
}
