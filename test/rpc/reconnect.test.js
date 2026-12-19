import assert from "node:assert/strict"
import { EventEmitter, once } from "node:events"
import { test } from "node:test"
import SocketClient from "../../lib/connect/socket/client.js"
import SocketServer from "../../lib/connect/socket/server.js"
import WebSocketClient from "../../lib/connect/websocket/client.js"
import WebSocketServer from "../../lib/connect/websocket/server.js"

for (const transport of ["Socket", "WebSocket"]) {
  test(`${transport}: reconnect does not replay unfinished calls`, { timeout: 7000 }, async t => {
    const connections = new EventEmitter()
    const options = { timeout: { send: 1000, idle: 1500, wait: 2500 } }
    const serverOptions = { ...options, connected_fn: () => connections.emit("server-ready") }
    const logger = {
      trace() {},
      debug() {},
      info() {},
      warn() {},
      error(...args) {
        t.diagnostic(args.map(String).join(" "))
      },
    }
    const started = [Promise.withResolvers(), Promise.withResolvers()]
    const finish = Promise.withResolvers()
    const calls = [0, 0]
    const handlers = index => ({
      echo: data => data,
      async hold(data) {
        calls[index]++
        started[index].resolve()
        await finish.promise
        return data
      },
    })
    const isSocket = transport === "Socket"
    const server = isSocket
      ? new SocketServer(logger, handlers(0), serverOptions)
      : new WebSocketServer(logger, handlers(0), {
          ...serverOptions,
          ws: { host: "127.0.0.1", port: 0 },
        })
    if (isSocket) {
      const ready = once(server.socket, "listening")
      server.listen("tcp://127.0.0.1:0")
      await ready
    } else {
      await server.listen()
    }

    const client = new (isSocket ? SocketClient : WebSocketClient)(logger, handlers(1), {
      ...options,
      connected_fn: () => connections.emit("client-ready"),
    })
    t.after(async () => {
      finish.resolve()
      try {
        if (client.open) await client.close()
        else client.forceClose()
      } finally {
        await server.close()
      }
    })

    const { port } = (isSocket ? server.socket : server.ws).address()
    const waitReady = () =>
      Promise.all(
        ["server-ready", "client-ready"].map(event =>
          once(connections, event, { signal: AbortSignal.timeout(4500) }),
        ),
      )
    const ready = waitReady()
    client.connect(`${isSocket ? "tcp" : "ws"}://127.0.0.1:${port}`)
    await ready

    const [oldPeer] = server.clients
    const pending = Promise.all([
      assert.rejects(client.request("hold", "client call"), { code: "RPC_DISCONNECTED" }),
      assert.rejects(oldPeer.request("hold", "server call"), { code: "RPC_DISCONNECTED" }),
    ])
    await Promise.all(started.map(item => item.promise))
    const reconnected = waitReady()
    await oldPeer.close()
    await pending
    await reconnected

    const [newPeer] = server.clients
    assert.notEqual(newPeer, oldPeer)
    finish.resolve()
    assert.equal(await client.request("echo", "fresh client call"), "fresh client call")
    assert.equal(await newPeer.request("echo", "fresh server call"), "fresh server call")
    assert.deepEqual(calls, [1, 1])
    await client.close()
    await assert.rejects(client.request("echo", "after close"), { code: "RPC_DISCONNECTED" })
  })
}
