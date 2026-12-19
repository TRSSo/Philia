import assert from "node:assert/strict"
import { once } from "node:events"
import { test } from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import SocketClient from "../../lib/connect/socket/client.js"
import SocketServer from "../../lib/connect/socket/server.js"
import WebSocketClient from "../../lib/connect/websocket/client.js"
import WebSocketServer from "../../lib/connect/websocket/server.js"

for (const transport of ["Socket", "WebSocket"]) {
  for (const codec of ["default", "JSON"])
    test(`${transport} (${codec}): first request and bidirectional RPC`, {
      timeout: 10000,
    }, async t => {
      const retryWarnings = []
      const logger = {
        trace() {},
        debug() {},
        info() {},
        warn(...args) {
          if (String(args[0]).includes("超时")) retryWarnings.push(args)
        },
        error(...args) {
          t.diagnostic(args.map(String).join(" "))
        },
      }
      const options = {
        ...(codec === "JSON" ? { meta: { encode: ["JSON"] } } : {}),
        timeout: { send: 2000, idle: 500, wait: 1000 },
      }
      const handlers = {
        echo: data => data,
        unsupported: () => ({ value: 1n }),
        async delayed(data) {
          await delay(20)
          return data
        },
        async callback(data, peer) {
          return await peer.request("echo", data)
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
        const ready = once(server.socket, "listening")
        server.listen("tcp://127.0.0.1:0")
        await ready
      } else {
        await server.listen()
      }

      const client = new (isSocket ? SocketClient : WebSocketClient)(
        logger,
        { echo: data => data },
        options,
      )
      t.after(async () => {
        try {
          if (client.open) await client.close()
          else client.forceClose()
        } finally {
          await server.close()
        }
      })

      const { port } = (isSocket ? server.socket : server.ws).address()
      await client.connect(`${isSocket ? "tcp" : "ws"}://127.0.0.1:${port}`, 0)
      const payload = { text: "你好，Philia", number: 42 }
      assert.deepEqual(await client.request("echo", payload), payload)
      assert.deepEqual(await client.request("callback", payload), payload)
      assert.deepEqual(
        await Promise.all([
          client.request("delayed", "first"),
          client.request("echo", "second"),
          client.request("delayed", "third"),
        ]),
        ["first", "second", "third"],
      )
      await assert.rejects(client.request("missingMethod"), /不存在/)
      assert.deepEqual(await client.request("echo", payload), payload)
      if (codec === "JSON") {
        await assert.rejects(client.request("echo", { value: 1n }), { code: "RPC_ENCODE_ERROR" })
        await assert.rejects(client.request("unsupported"), { code: "RPC_ENCODE_ERROR" })
        assert.deepEqual(await client.request("echo", payload), payload)
      }
      assert.deepEqual(retryWarnings, [], "ordinary RPC should not require a retry")
    })
}
