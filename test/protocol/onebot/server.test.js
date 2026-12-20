import assert from "node:assert/strict"
import { test } from "node:test"
import Server from "../../../lib/protocol/onebot/v11/app/server.js"

test("OneBot application server handles requests and publishes events", async () => {
  const sent = []
  let onMessage
  const ws = {
    on(type, handler) {
      if (type === "message") onMessage = handler
    },
    send(data) {
      sent.push(JSON.parse(data))
    },
  }
  const server = new Server({
    get_login_info: async () => ({ user_id: 1, nickname: "Bot" }),
    publish: event => ({ post_type: "notice", scene: event.scene }),
  })

  server.attach(ws)
  await onMessage(Buffer.from(JSON.stringify({ action: "get_login_info", echo: "request" })))
  assert.deepEqual(sent.pop(), {
    status: "ok",
    retcode: 0,
    data: { user_id: 1, nickname: "Bot" },
    echo: "request",
  })

  await server.publish(ws, { type: "notice", scene: "user_message_recall", time: 1, user: { id: "2" }, message_id: "3" })
  assert.deepEqual(sent.pop(), {
    post_type: "notice",
    scene: "user_message_recall",
  })
})
