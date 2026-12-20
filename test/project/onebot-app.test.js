import assert from "node:assert/strict"
import { once } from "node:events"
import { test } from "node:test"
import WebSocket from "ws"
import { Project } from "../../lib/project/project/app/OneBotv11.js"
import * as Philia from "../../lib/project/project/philia.js"

test("OneBot application Project starts, connects, and stops cleanly", { timeout: 10000 }, async () => {
  const implementation = new Philia.Project(
    { name: "Philia", type: "WebSocket", role: "Server", path: 25360 },
    {
      getSelfInfo: async () => ({ id: "1", name: "Bot" }),
    },
  )
  const application = new Project({
    id: "test-onebot-app",
    name: "OneBotv11",
    server: { type: "ws-reverse", path: 25361 },
    philia: {
      name: "Philia",
      type: "WebSocket",
      role: "Client",
      path: ["ws://127.0.0.1:25360"],
    },
  })

  await implementation.start()
  try {
    await application.start()
    await new Promise(resolve => setTimeout(resolve, 50))

    const ws = new WebSocket("ws://127.0.0.1:25361")
    await once(ws, "open")
    ws.send(JSON.stringify({ action: "get_login_info", echo: "project" }))
    const [data] = await once(ws, "message")
    assert.deepEqual(JSON.parse(data.toString()), {
      status: "ok",
      retcode: 0,
      data: { user_id: 1, nickname: "Bot" },
      echo: "project",
    })
    const closed = once(ws, "close")
    ws.close()
    await closed
  } finally {
    await application.stop()
    await implementation.stop()
  }
})
