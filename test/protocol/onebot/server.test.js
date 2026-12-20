import assert from "node:assert/strict"
import { once } from "node:events"
import { test } from "node:test"
import WebSocket from "ws"
import Server from "../../../lib/protocol/onebot/v11/app/server.js"

test("OneBot application server handles requests and publishes events", { timeout: 10000 }, async () => {
  const logger = { info() {}, warn() {}, error() {}, trace() {} }
  const server = new Server(logger, () => ({
    client: {
      request: async name => name === "getSelfInfo" ? { id: "1", name: "Bot" } : undefined,
    },
    selfId: 1,
  }), 0)
  await once(server.wss, "listening")
  const address = server.wss.address()
  const port = typeof address === "object" && address ? address.port : 0
  const ws = new WebSocket(`ws://127.0.0.1:${port}`)
  await once(ws, "open")

  ws.send(JSON.stringify({ action: "get_login_info", echo: "request" }))
  const [data] = await once(ws, "message")
  assert.deepEqual(JSON.parse(data.toString()), {
    status: "ok",
    retcode: 0,
    data: { user_id: 1, nickname: "Bot" },
    echo: "request",
  })

  await server.publish({ type: "notice", scene: "user_message_recall", time: 1, user: { id: "2" }, message_id: "3" })
  const [event] = await once(ws, "message")
  assert.deepEqual(JSON.parse(event.toString()), {
    post_type: "notice",
    scene: "user_message_recall",
  })

  const closed = once(ws, "close")
  ws.close()
  await closed
  await server.close()
})
