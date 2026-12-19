import assert from "node:assert/strict"
import { once } from "node:events"
import { test } from "node:test"
import SocketClient from "../../lib/connect/socket/client.js"
import SocketServer from "../../lib/connect/socket/server.js"

test("TCP: listen and make an RPC call on an IPv6 loopback endpoint", {
  timeout: 5000,
}, async t => {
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

test("TCP: reassemble a split header and payload, then accept joined frames", {
  timeout: 4000,
}, async t => {
  const logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }
  const serverReady = Promise.withResolvers()
  const server = new SocketServer(logger, {}, { connected_fn: serverReady.resolve })
  const received = []
  const complete = Promise.withResolvers()
  const client = new SocketClient(logger, {
    record(value) {
      received.push(value)
      if (received.length === 3) complete.resolve()
    },
  })
  await server.listen("tcp://127.0.0.1:0")
  t.after(async () => {
    client.forceClose()
    await server.close()
  })
  await client.connect(`tcp://127.0.0.1:${server.socket.address().port}`, 0)
  const peer = await serverReady.promise
  const frame = (id, data) => {
    const body = peer.encoder.encode({ id, code: 0, name: "record", data })
    const header = Buffer.alloc(4)
    header.writeUInt32BE(body.length)
    return Buffer.concat([header, body])
  }
  const sendAndRead = async bytes => {
    const read = once(client.event, "data", { signal: AbortSignal.timeout(1500) })
    peer.event.write(bytes)
    await read
  }
  const first = frame("split", "你好")
  await sendAndRead(first.subarray(0, 2))
  assert.deepEqual(received, [])
  await sendAndRead(first.subarray(2, 6))
  assert.deepEqual(received, [])
  peer.event.write(
    Buffer.concat([first.subarray(6), frame("joined-1", "second"), frame("joined-2", "third")]),
  )
  await complete.promise
  assert.deepEqual(received, ["你好", "second", "third"])
})
