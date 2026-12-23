import assert from "node:assert/strict"
import { test } from "node:test"
import Client from "../../../lib/protocol/onebot/v11/app/client.js"

test("OneBot application client routes actions through Philia API", async () => {
  const sent = []
  const logger = { info() {}, warn() {}, error() {}, trace() {} }
  const ws = {
    readyState: 1,
    on() {},
    send(data) { sent.push(JSON.parse(data)) },
    close() {},
    terminate() {},
  }
  const client = new Client(
    logger,
    { request: async name => name === "getSelfInfo" ? { id: "1", name: "Bot" } : undefined },
    1,
    ws,
  )

  await client.protocol.action({ action: "get_login_info", echo: "request" })
  assert.deepEqual(sent.pop(), {
    status: "ok",
    retcode: 0,
    data: { user_id: 1, nickname: "Bot" },
    echo: "request",
  })

  client.protocol.publish({
    type: "notice",
    scene: "user_message_recall",
    time: 1,
    user: { id: "2", name: "Alice" },
    message_id: "3",
  })
  assert.deepEqual(sent.pop(), {
    post_type: "notice",
    self_id: 1,
    notice_type: "friend_recall",
    user_id: 2,
    message_id: 3,
    time: 1,
  })
})
