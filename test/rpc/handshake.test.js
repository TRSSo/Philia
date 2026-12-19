import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:net"
import { test } from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { WebSocketServer } from "ws"
import SocketClient from "../../lib/connect/socket/client.js"
import WebSocketClient from "../../lib/connect/websocket/client.js"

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
    } finally {
      ac.abort()
    }
  })
}
