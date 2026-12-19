import assert from "node:assert/strict"
import { once } from "node:events"
import { test } from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import SocketClient from "../../lib/connect/socket/client.js"
import SocketServer from "../../lib/connect/socket/server.js"
import WebSocketClient from "../../lib/connect/websocket/client.js"
import WebSocketServer from "../../lib/connect/websocket/server.js"

for (const transport of ["Socket", "WebSocket"]) {
  test(`${transport}: retrying an acknowledged call does not block later calls`, {
    timeout: 6000,
  }, async t => {
    const ready = Promise.withResolvers()
    const finish = Promise.withResolvers()
    const retried = Promise.withResolvers()
    const logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }
    const options = { timeout: { send: 2000, idle: 3000, wait: 100 }, connected_fn: ready.resolve }
    let executions = 0
    const handlers = {
      echo: value => value,
      async hold() {
        executions++
        return await finish.promise
      },
    }
    const isSocket = transport === "Socket"
    const server = isSocket
      ? new SocketServer(logger, handlers, options)
      : new WebSocketServer(logger, handlers, {
          ...options,
          ws: { host: "127.0.0.1", port: 0 },
        })
    if (isSocket) {
      const listening = once(server.socket, "listening")
      server.listen("tcp://127.0.0.1:0")
      await listening
    } else {
      await server.listen()
    }
    const client = new (isSocket ? SocketClient : WebSocketClient)(logger, {}, options)
    t.after(async () => {
      finish.resolve("done")
      try {
        if (client.open) await client.close()
        else client.forceClose()
      } finally {
        await server.close()
      }
    })
    const { port } = (isSocket ? server.socket : server.ws).address()
    await client.connect(`${isSocket ? "tcp" : "ws"}://127.0.0.1:${port}`, 0)
    await ready.promise

    let sends = 0
    const send = client.send.bind(client)
    client.send = message => {
      if (message.name === "hold" && ++sends === 2) {
        retried.resolve(client.request("echo", "not blocked"))
      }
      return send(message)
    }
    const held = client.request("hold")
    held.catch(() => {})
    const bounded = (promise, what) => {
      const ac = new AbortController()
      return Promise.race([
        promise,
        delay(1000, undefined, { signal: ac.signal }).then(() => assert.fail(what)),
      ]).finally(() => ac.abort())
    }
    assert.equal(await bounded(retried.promise, "later request blocked by retry"), "not blocked")
    finish.resolve("done")
    assert.equal(await held, "done")
    assert.equal(executions, 1)
  })
}
