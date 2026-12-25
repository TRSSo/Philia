import assert from "node:assert/strict"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import Path from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import * as Socket from "../../lib/connect/socket/index.js"
import { makeLogger } from "../../lib/logger/index.js"
import { Project as AppProject } from "../../lib/plugin/app.js"
import { SECRET_MASK } from "../../lib/project/schema/index.js"
import { createAPI } from "../../lib/protocol/common/index.js"
import TTYImpl from "../../lib/protocol/tty/impl.js"

const PLUGIN_INDEX_URL = pathToFileURL(Path.resolve("lib/plugin/index.js")).href

async function makeTempDir(t) {
  const dir = await mkdtemp(Path.join(tmpdir(), "philia-obs-test-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test(
  "Manager observability: getMetrics, followPackets/unfollowPackets with secret redaction & latency, and sub-plugin toggle + hot-reload",
  { timeout: 20000 },
  async t => {
    const dir = await makeTempDir(t)
    const pluginDir = Path.join(dir, "plugins")
    await rm(pluginDir, { recursive: true, force: true })
    const { mkdir } = await import("node:fs/promises")
    await mkdir(pluginDir, { recursive: true })

    const pluginFile = Path.join(pluginDir, "greet.js")
    await writeFile(
      pluginFile,
      `
import { createPlugin } from ${JSON.stringify(PLUGIN_INDEX_URL)}
export const greet = new createPlugin("greet", "Greeting command v1", 5)
  .command("hi", async (ctx, text) => {
    ctx.hook.set(async () => false)
    await ctx.reply([{ type: "text", data: "v1:" + text }])
  })
  .schedule("0 0 0 1 1 *", () => {})
`,
    )

    const ttySock = Path.join(dir, "tty-data.sock")
    const ttyMgrSock = Path.join(dir, "tty-mgr.sock")
    const appMgrSock = Path.join(dir, "app-mgr.sock")

    const tty = new TTYImpl(makeLogger("TTY"), {
      name: "Philia",
      type: "Socket",
      role: "Server",
      path: ttySock,
    })
    tty.path = dir
    const sendTtyGroupMsg = text => {
      const event = {
        id: `m-${Date.now()}-${Math.random()}`,
        type: "message",
        time: Date.now() / 1000,
        scene: "group",
        user: tty.user,
        group: tty.group,
        message: [{ type: "text", data: text }],
        summary: text,
      }
      tty.event_message_map.set(event.id, event)
      return tty.event_handle.handle(event)
    }

    const app = new AppProject(
      {
        id: "app-obs-1",
        name: "ObsApp",
        command: { prefix: "/", split: " " },
        philia: {
          name: "Philia",
          type: "Socket",
          role: "Client",
          path: [ttySock],
          opts: { reconnect: false },
        },
        manager: {
          logger: { max_lines: 200 },
          philia: {
            name: "Manager",
            type: "Socket",
            role: "Server",
            path: appMgrSock,
          },
        },
      },
      pluginDir,
    )

    const capturedPackets = []
    const mgrClient = new Socket.Client(makeLogger("ObsClient"), {
      receivePacket(pkt) {
        capturedPackets.push(pkt)
      },
    })

    try {
      await tty.start()
      await app.manager.start()
      await mgrClient.connect(appMgrSock, 0)
      const mgrApi = createAPI(mgrClient)

      // Wait briefly for App <-> TTY handshake and receiveEvent subscription
      for (let i = 0; i < 40 && app.ctx_map.size === 0; i++) {
        await new Promise(r => setTimeout(r, 25))
      }
      assert.equal(app.ctx_map.size, 1)

      // 1. Verify sub-plugin introspection
      const initialList = await mgrApi.listSubPlugins()
      assert.equal(initialList.length, 1)
      assert.equal(initialList[0].name, "greet")
      assert.equal(initialList[0].desc, "Greeting command v1")
      assert.equal(initialList[0].enabled, true)
      assert.deepEqual(initialList[0].commands, ["hi"])
      assert.equal(initialList[0].hotReloadable, true)

      // 2. Enable packet sniffer on App data-plane
      assert.equal(app.philia.packetObservers.size, 0)
      await mgrApi.followPackets({ handle: "receivePacket" })
      assert.equal(app.philia.packetObservers.size, 1)

      // Trigger a message from TTY to App (including a fake token field in raw to verify redaction)
      await sendTtyGroupMsg("/hi world")
      for (let i = 0; i < 40 && capturedPackets.length < 4; i++) {
        await new Promise(r => setTimeout(r, 25))
      }

      // Verify rx event request + tx sendMsg request + rx sendMsg response with durationMs
      const sendReq = capturedPackets.find(p => p.direction === "tx" && p.method === "sendMsg")
      const sendRes = capturedPackets.find(
        p => p.direction === "rx" && p.kind === "response" && p.method === "sendMsg",
      )
      assert.ok(sendReq, "Expected tx sendMsg packet")
      assert.ok(sendRes, "Expected rx sendMsg response packet")
      assert.equal(typeof sendRes.durationMs, "number")
      assert.ok(sendReq.previewJson.includes("v1:world"))

      // Test secret redaction & binary summary via direct call with sensitive fields
      const botCtx = [...app.ctx_map.values()][0]
      await botCtx.client
        .request("setSelfInfo", {
          data: {
            name: "Bot",
            access_token: "super-secret-value",
            avatar_bin: Buffer.alloc(64, 1),
          },
        })
        .catch(() => {})
      await new Promise(r => setTimeout(r, 30))
      const secretPkt = capturedPackets.find(
        p => p.direction === "tx" && p.method === "setSelfInfo",
      )
      assert.ok(secretPkt)
      assert.ok(!secretPkt.previewJson.includes("super-secret-value"))
      assert.ok(secretPkt.previewJson.includes(SECRET_MASK))
      assert.ok(secretPkt.previewJson.includes("[Binary 64 bytes]"))

      // Verify TTY sendPoke works cleanly
      await assert.doesNotReject(() =>
        botCtx.api.sendPoke({ scene: "group", id: tty.group.id, tid: tty.user.id }),
      )

      // 3. Verify getMetrics counters
      const metrics = await mgrApi.getMetrics()
      assert.equal(metrics.pid, process.pid)
      assert.ok(metrics.uptimeMs >= 0)
      assert.ok(metrics.rssBytes > 0)
      assert.ok(metrics.rxFrames >= 2)
      assert.ok(metrics.txFrames >= 2)
      assert.ok(metrics.inboundEvents >= 1)
      assert.ok(metrics.apiCalls >= 2)

      // 4. Disable sub-plugin dynamically and confirm command no longer fires & hooks pruned
      assert.equal(app.event.hooks.size, 1)
      const disabledList = await mgrApi.setSubPluginEnabled({ name: "greet", enabled: false })
      assert.equal(disabledList[0].enabled, false)
      assert.equal(app.plugin.command.length, 0)
      assert.equal(app.event.hooks.size, 0)

      const msgCountBefore = tty.event_message_map.size
      await sendTtyGroupMsg("/hi ignored")
      await new Promise(r => setTimeout(r, 40))
      // Only the user message itself was added, no bot reply
      assert.equal(tty.event_message_map.size, msgCountBefore + 1)

      // Re-enable and hot-reload updated code from disk
      await mgrApi.setSubPluginEnabled({ name: "greet", enabled: true })
      await writeFile(
        pluginFile,
        `
import { createPlugin } from ${JSON.stringify(PLUGIN_INDEX_URL)}
export const greet = new createPlugin("greet", "Greeting command v2", 5)
  .command("hi", async (ctx, text) => {
    await ctx.reply([{ type: "text", data: "v2:" + text }])
  })
`,
      )
      const reloaded = await mgrApi.reloadSubPlugins()
      assert.equal(reloaded.length, 1)
      assert.equal(reloaded[0].desc, "Greeting command v2")
      assert.equal(reloaded[0].enabled, true)

      await sendTtyGroupMsg("/hi hot")
      let foundV2 = false
      for (let i = 0; i < 40; i++) {
        const all = [...tty.event_message_map.values()]
        if (all.some(m => m.summary === "v2:hot")) {
          foundV2 = true
          break
        }
        await new Promise(r => setTimeout(r, 25))
      }
      assert.equal(foundV2, true, "Expected hot-reloaded v2 command response")

      // 5. Unfollow packets removes observer immediately
      await mgrApi.unfollowPackets()
      assert.equal(app.philia.packetObservers.size, 0)
    } finally {
      await mgrClient.close().catch(() => {})
      await app.manager.stop().catch(() => {})
      await tty.philia.stop().catch(() => {})
    }
  },
)
