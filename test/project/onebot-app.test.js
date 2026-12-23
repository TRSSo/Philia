import assert from "node:assert/strict"
import { once } from "node:events"
import { test } from "node:test"
import WebSocket, { WebSocketServer } from "ws"
import { Project } from "../../lib/project/project/app/OneBotv11.js"
import * as Philia from "../../lib/project/project/philia.js"

test("OneBot application Project starts, connects, and stops cleanly", {
  timeout: 10000,
}, async () => {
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

test("OneBot application Project supports forward WebSocket mode", { timeout: 10000 }, async () => {
  const implementation = new Philia.Project(
    { name: "Philia", type: "WebSocket", role: "Server", path: 25362 },
    {
      getSelfInfo: async () => ({ id: "1", name: "Bot" }),
    },
  )
  const remote = new WebSocketServer({ port: 25363 })
  const application = new Project({
    id: "test-onebot-app-forward",
    name: "OneBotv11",
    server: { type: "ws", path: "ws://127.0.0.1:25363" },
    philia: {
      name: "Philia",
      type: "WebSocket",
      role: "Client",
      path: ["ws://127.0.0.1:25362"],
    },
  })

  const message = new Promise(resolve => {
    remote.once("connection", ws => {
      ws.on("message", data => {
        const payload = JSON.parse(data.toString())
        if (payload.echo === "forward") resolve(payload)
      })
      ws.send(JSON.stringify({ action: "get_login_info", echo: "forward" }))
    })
  })
  await implementation.start()
  try {
    await application.start()
    assert.deepEqual(await message, {
      status: "ok",
      retcode: 0,
      data: { user_id: 1, nickname: "Bot" },
      echo: "forward",
    })
  } finally {
    await application.stop()
    await implementation.stop()
    await new Promise(resolve => remote.close(resolve))
  }
})
