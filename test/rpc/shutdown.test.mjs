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
