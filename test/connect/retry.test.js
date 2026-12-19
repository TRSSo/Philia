import assert from "node:assert/strict"
import { test } from "node:test"
import SocketClient from "../../lib/connect/socket/client.js"
import SocketServer from "../../lib/connect/socket/server.js"
import WebSocketClient from "../../lib/connect/websocket/client.js"
import WebSocketServer from "../../lib/connect/websocket/server.js"

async function connect(t, transport, handlers, retries) {
  const logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }
  const connected = Promise.withResolvers()
  const opts = { connected_fn: connected.resolve }
  const isSocket = transport === "TCP"
  const server = isSocket
    ? new SocketServer(logger, handlers, opts)
    : new WebSocketServer(logger, handlers, {
        ...opts,
        ws: { host: "127.0.0.1", port: 0 },
      })
  await (isSocket ? server.listen("tcp://127.0.0.1:0") : server.listen())
  const client = new (isSocket ? SocketClient : WebSocketClient)(
    logger,
    {},
    {
      timeout: { send: 1000, retry: retries },
    },
  )
  t.after(async () => {
    client.forceClose()
    await server.close()
  })
  const { port } = (isSocket ? server.socket : server.ws).address()
  await client.connect(`${isSocket ? "tcp" : "ws"}://127.0.0.1:${port}`, 0)
  const peer = await connected.promise
  client.timeout.send = 100
  return { client, peer }
}

for (const transport of ["TCP", "WebSocket"]) {
  test(`${transport}: a lost reply retries with the same ID and reuses the cached result`, {
    timeout: 3000,
  }, async t => {
    let executions = 0
    const { client, peer } = await connect(
      t,
      transport,
      {
        onceOnly(value) {
          executions++
          return value
        },
      },
      2,
    )
    const replies = []
    const send = peer.send.bind(peer)
    peer.send = message => {
      replies.push(message.id)
      if (replies.length > 1) return send(message)
    }

    assert.equal(await client.request("onceOnly", "cached result"), "cached result")
    assert.equal(executions, 1)
    assert.equal(replies.length, 2)
    assert.equal(replies[0], replies[1])
    assert.equal(client.cache.size, 0)
  })

  for (const retries of [0, 2]) {
    test(`${transport}: exhausted retries (${retries}) release the next queued call`, {
      timeout: 3000,
    }, async t => {
      let executions = 0
      const { client, peer } = await connect(
        t,
        transport,
        {
          drop() {
            executions++
            return "discard"
          },
          echo: value => value,
        },
        retries,
      )
      const dropped = []
      const send = peer.send.bind(peer)
      peer.send = message => {
        if (message.data === "discard") {
          dropped.push(message.id)
          return
        }
        return send(message)
      }

      const expired = assert.rejects(client.request("drop"), /等待消息超时/)
      const next = client.request("echo", "next")
      const [, echoed] = await Promise.all([expired, next])
      assert.equal(echoed, "next")
      assert.equal(executions, 1)
      assert.equal(dropped.length, retries + 1)
      assert.equal(new Set(dropped).size, 1)
      assert.equal(client.cache.size, 0)
    })
  }
}
