import assert from "node:assert/strict"
import { once } from "node:events"
import { test } from "node:test"
import WebSocket, { WebSocketServer } from "ws"
import { Project } from "../../lib/project/project/app/OneBotv11.js"
import * as Philia from "../../lib/project/project/philia.js"

test(
  "OneBot application Project forward WebSocket (ws) acts as OneBotv11 server listening on port",
  {
    timeout: 10000,
  },
  async () => {
    const implementation = new Philia.Project(
      { name: "Philia", type: "WebSocket", role: "Server", path: 25360 },
      {
        getSelfInfo: async () => ({ id: "1", name: "Bot" }),
      },
    )
    const application = new Project({
      id: "test-onebot-app-ws",
      name: "OneBotv11",
      server: { type: "ws", path: 25361 },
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
      ws.send(JSON.stringify({ action: "get_login_info", echo: "project-ws" }))
      const [data] = await once(ws, "message")
      assert.deepEqual(JSON.parse(data.toString()), {
        status: "ok",
        retcode: 0,
        data: { user_id: 1, nickname: "Bot" },
        echo: "project-ws",
      })
      const closed = once(ws, "close")
      ws.close()
      await closed
    } finally {
      await application.stop()
      await implementation.stop()
    }
  },
)

test(
  "OneBot application Project reverse WebSocket (ws-reverse) connects as WS client with X-Self-Id and X-Client-Role headers",
  { timeout: 10000 },
  async () => {
    const implementation = new Philia.Project(
      { name: "Philia", type: "WebSocket", role: "Server", path: 25362 },
      {
        getSelfInfo: async () => ({ id: "10086", name: "Bot" }),
      },
    )
    const remoteAppServer = new WebSocketServer({ port: 25363 })
    const application = new Project({
      id: "test-onebot-app-ws-reverse",
      name: "OneBotv11",
      server: { type: "ws-reverse", path: "ws://127.0.0.1:25363" },
      philia: {
        name: "Philia",
        type: "WebSocket",
        role: "Client",
        path: ["ws://127.0.0.1:25362"],
      },
    })

    let receivedHeaders = {}
    const message = new Promise(resolve => {
      remoteAppServer.once("connection", (ws, req) => {
        receivedHeaders = req.headers
        ws.on("message", data => {
          const payload = JSON.parse(data.toString())
          if (payload.echo === "reverse") resolve(payload)
        })
        ws.send(JSON.stringify({ action: "get_login_info", echo: "reverse" }))
      })
    })
    await implementation.start()
    try {
      await application.start()
      assert.deepEqual(await message, {
        status: "ok",
        retcode: 0,
        data: { user_id: 10086, nickname: "Bot" },
        echo: "reverse",
      })
      assert.equal(receivedHeaders["x-self-id"], "10086")
      assert.equal(receivedHeaders["x-client-role"], "Universal")
    } finally {
      await application.stop()
      await implementation.stop()
      await new Promise(resolve => remoteAppServer.close(resolve))
    }
  },
)
