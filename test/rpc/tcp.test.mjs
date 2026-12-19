import assert from "node:assert/strict"
import { once } from "node:events"
import { test } from "node:test"
import SocketClient from "../../lib/connect/socket/client.js"
import SocketServer from "../../lib/connect/socket/server.js"

test("TCP: listen and make an RPC call on an IPv6 loopback endpoint", { timeout: 5000 }, async t => {
  const logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }
  const server = new SocketServer(logger, { echo: data => data })
  const client = new SocketClient(logger, {})
  t.after(async () => {
    try {
      if (client.open) await client.close()
      else client.forceClose()
    } finally {
      if (server.socket.listening) await server.close()
    }
  })

  server.listen("tcp://[::1]:0")
  await once(server.socket, "listening")
  const { address, port } = server.socket.address()
  assert.equal(address, "::1")

  await client.connect(`tcp://[::1]:${port}`, 0)
  assert.deepEqual(await client.request("echo", ["IPv6", 42]), ["IPv6", 42])
})
