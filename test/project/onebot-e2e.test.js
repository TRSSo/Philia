import assert from "node:assert/strict"
import { once } from "node:events"
import { test } from "node:test"
import WebSocket, { WebSocketServer } from "ws"
import { Project as ImplProject } from "../../lib/project/project/impl/OneBotv11.js"
import { Project as AppProject } from "../../lib/project/project/app/OneBotv11.js"

test("OneBot v11 implementation and application Projects interoperate end to end", { timeout: 15000 }, async () => {
  const onebotImplementation = new WebSocketServer({ port: 25400 })
  onebotImplementation.on("connection", ws => {
    ws.on("message", data => {
      const request = JSON.parse(data.toString())
      if (request.action === "get_login_info")
        ws.send(JSON.stringify({
          status: "ok",
          retcode: 0,
          data: { user_id: 10001, nickname: "E2E Bot", avatar: "https://q.qlogo.cn/g?b=qq&s=0&nk=10001" },
          echo: request.echo,
        }))
    })
  })

  const implementation = new ImplProject({
    id: "e2e-impl",
    name: "OneBotv11 Impl",
    server: { type: "ws", path: "ws://127.0.0.1:25400" },
    philia: {
      name: "Philia",
      type: "WebSocket",
      role: "Server",
      path: 25401,
    },
  })
  const application = new AppProject({
    id: "e2e-app",
    name: "OneBotv11 App",
    server: { type: "ws-reverse", path: 25402 },
    philia: {
      name: "Philia",
      type: "WebSocket",
      role: "Client",
      path: ["ws://127.0.0.1:25401"],
    },
  })

  await once(onebotImplementation, "listening")
  let applicationClient
  try {
    await implementation.start()
    await application.start()
    applicationClient = new WebSocket("ws://127.0.0.1:25402")
    await once(applicationClient, "open")
    applicationClient.send(JSON.stringify({ action: "get_login_info", echo: "e2e" }))
    const [data] = await once(applicationClient, "message")
    assert.deepEqual(JSON.parse(data.toString()), {
      status: "ok",
      retcode: 0,
      data: { user_id: 10001, nickname: "E2E Bot" },
      echo: "e2e",
    })
  } finally {
    applicationClient?.close()
    if (applicationClient) await once(applicationClient, "close").catch(() => {})
    await application.stop()
    await implementation.stop()
    await new Promise(resolve => onebotImplementation.close(resolve))
  }
})
