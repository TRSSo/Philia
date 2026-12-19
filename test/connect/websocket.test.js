import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import { test } from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { WebSocketServer as NativeWebSocketServer } from "ws"
import Client from "../../lib/connect/websocket/client.js"
import Server from "../../lib/connect/websocket/server.js"

const logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }

async function expectReady(server) {
  const timer = new AbortController()
  try {
    await Promise.race([
      server.listen(),
      delay(1000, undefined, { signal: timer.signal }).then(() =>
        assert.fail("RPC startup waited for a listening event that will not fire"),
      ),
    ])
  } finally {
    timer.abort()
  }
}

for (const mode of ["existing WebSocket server", "listening HTTP server", "manual upgrade"]) {
  test(`WebSocket: complete an RPC call in ${mode} mode`, { timeout: 5000 }, async t => {
    const http = mode === "existing WebSocket server" ? undefined : createServer()
    const native = http ? undefined : new NativeWebSocketServer({ host: "127.0.0.1", port: 0 })
    const listener = http ?? native
    const ready = once(listener, "listening")
    http?.listen(0, "127.0.0.1")
    await ready

    const ws = native ?? (mode === "manual upgrade" ? { noServer: true } : { server: http })
    const server = new Server(logger, { echo: data => data }, { ws })
    const client = new Client(logger, {})
    t.after(async () => {
      try {
        if (client.open) await client.close()
        else client.forceClose()
      } finally {
        try {
          await server.close()
        } finally {
          if (http)
            await new Promise((resolve, reject) =>
              http.close(err => (err ? reject(err) : resolve())),
            )
        }
      }
    })

    await expectReady(server)
    if (mode === "manual upgrade") {
      http.on("upgrade", (req, socket, head) => {
        server.ws.handleUpgrade(req, socket, head, peer => server.ws.emit("connection", peer, req))
      })
    }

    const { port } = listener.address()
    await client.connect(`ws://127.0.0.1:${port}`, 0)
    assert.deepEqual(await client.request("echo", [mode, 42]), [mode, 42])
  })
}

test("WebSocket: startup rejects when its listener cannot bind", { timeout: 5000 }, async t => {
  const occupied = createServer()
  const ready = once(occupied, "listening")
  occupied.listen(0, "127.0.0.1")
  await ready
  t.after(() => new Promise(resolve => occupied.close(resolve)))

  const { port } = occupied.address()
  const server = new Server(logger, {}, { ws: { host: "127.0.0.1", port } })
  await assert.rejects(server.listen(), { code: "EADDRINUSE" })
})

test("WebSocket: closing RPC leaves an attached HTTP server usable", { timeout: 4000 }, async t => {
  const http = createServer((_req, res) => res.end("HTTP still running"))
  http.listen(0, "127.0.0.1")
  await once(http, "listening")
  const server = new Server(logger, { echo: data => data }, { ws: { server: http } })
  const client = new Client(logger, {})
  let stopping
  t.after(async () => {
    client.forceClose()
    try {
      await (stopping ?? server.close())
    } finally {
      http.closeAllConnections()
      await new Promise(resolve => http.close(resolve))
    }
  })

  const { port } = http.address()
  await server.listen()
  await client.connect(`ws://127.0.0.1:${port}`, 0)
  assert.equal(await client.request("echo", "ready"), "ready")
  const disconnected = once(client.event, "close", { signal: AbortSignal.timeout(1500) })
  stopping = server.close()
  await Promise.all([stopping, disconnected])
  assert.ok(http.listening)
  const response = await fetch(`http://127.0.0.1:${port}/health`, {
    signal: AbortSignal.timeout(1500),
  })
  assert.equal(response.status, 200)
  assert.equal(await response.text(), "HTTP still running")
})
