import assert from "node:assert/strict"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import Path from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import { makeLogger } from "../../lib/logger/index.js"
import { Project as AppProject } from "../../lib/plugin/app.js"
import PluginManager from "../../lib/plugin/manager.js"
import { Project as PhiliaProject } from "../../lib/project/project/philia.js"
import { createAPI } from "../../lib/protocol/common/index.js"

const PLUGIN_INDEX_URL = pathToFileURL(Path.resolve("lib/plugin/index.js")).href

async function makeTempDir(t) {
  const dir = await mkdtemp(Path.join(tmpdir(), "philia-plugin-test-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test("PluginManager dynamically loads plugins by priority, ignores non-js & null exports, and isolates errors", async t => {
  const dir = await makeTempDir(t)
  const missingDir = Path.join(dir, "does-not-exist")

  await writeFile(Path.join(dir, "ignored.txt"), "not a js file")
  await writeFile(Path.join(dir, "broken.js"), "throw new Error('broken module load')")
  await writeFile(
    Path.join(dir, "plugins.js"),
    `
import { createPlugin } from ${JSON.stringify(PLUGIN_INDEX_URL)}
export const nullExport = { plugin: null }
export const lowPriority = new createPlugin("low", "runs second", 10)
  .start(ctx => { globalThis.__philiaTestLog.push("start:low"); throw new Error("low boom") })
  .stop(() => { globalThis.__philiaTestLog.push("stop:low") })
  .connect(() => { globalThis.__philiaTestLog.push("connect:low") })
  .close(() => { globalThis.__philiaTestLog.push("close:low") })
  .schedule("0 0 0 1 1 *", () => { globalThis.__philiaTestLog.push("schedule:low") })

export const highPriority = new createPlugin("high", "runs first", -5)
  .start(() => { globalThis.__philiaTestLog.push("start:high") })
  .stop(() => { globalThis.__philiaTestLog.push("stop:high") })
  .connect(() => { globalThis.__philiaTestLog.push("connect:high") })
  .close(() => { globalThis.__philiaTestLog.push("close:high") })
  .event({ type: "message" }, () => {})
`,
  )

  globalThis.__philiaTestLog = []
  t.after(() => {
    delete globalThis.__philiaTestLog
  })

  const project = { ctx_map: new Map() }
  const manager = new PluginManager(project, [dir, missingDir])
  t.after(() => manager.cancelSchedule())

  await manager.load()
  assert.equal(manager.loaded, true)
  await assert.rejects(() => manager.load(), /插件加载已完成/)

  assert.deepEqual(
    manager.start.map(p => p.name),
    ["high", "low"],
  )
  assert.equal(manager.schedule.length, 1)
  assert.ok(manager.schedule[0].job.nextInvocation())

  await manager.execStart()
  await manager.execConnect({
    api: {},
    self: { id: "s1", name: "Self" },
    client: {},
    logger: makeLogger("test"),
  })
  await manager.execSchedule(manager.start[1], manager.schedule[0])
  await manager.execClose({
    api: {},
    self: { id: "s1", name: "Self" },
    client: {},
    logger: makeLogger("test"),
  })
  await manager.execStop()

  assert.equal(manager.schedule[0].job.nextInvocation(), null)
  assert.deepEqual(globalThis.__philiaTestLog, [
    "start:high",
    "start:low",
    "connect:high",
    "connect:low",
    "schedule:low",
    "close:high",
    "close:low",
    "stop:high",
    "stop:low",
  ])
})

test("AppProject.verifyConfig validates command prefix and split types", () => {
  const basePhilia = {
    name: "Philia",
    type: "WebSocket",
    role: "Client",
    path: ["ws://127.0.0.1:25999"],
  }

  assert.throws(
    () =>
      new AppProject(
        { id: "bad1", name: "Bad", command: { prefix: 123, split: " " }, philia: basePhilia },
        [],
      ),
    /命令插件配置必须为字符串/,
  )
  assert.throws(
    () =>
      new AppProject(
        { id: "bad2", name: "Bad", command: { prefix: "/", split: null }, philia: basePhilia },
        [],
      ),
    /命令插件配置必须为字符串/,
  )
})

test("AppProject.close ignores unknown client safely", () => {
  const app = new AppProject(
    {
      id: "safe-close",
      name: "SafeClose",
      command: { prefix: "/", split: " " },
      philia: { name: "Philia", type: "WebSocket", role: "Client", path: ["ws://127.0.0.1:25998"] },
    },
    [],
  )
  assert.doesNotThrow(() => app.close({ id: "nonexistent" }))
})

test("AppProject end-to-end RPC loop receives message/notice/request events and calls sendMsg/setRequest", {
  timeout: 15000,
}, async t => {
  const dir = await makeTempDir(t)
  await writeFile(
    Path.join(dir, "e2e-plugin.js"),
    `
import { createPlugin } from ${JSON.stringify(PLUGIN_INDEX_URL)}
export const e2e = new createPlugin("e2e", "e2e plugin")
  .command("echo", async (ctx, args) => {
    await ctx.reply([{ type: "text", data: "echo:" + args }])
  })
  .event({ type: "notice" }, ctx => {
    globalThis.__philiaE2ELog.push(["notice", ctx.event.id])
  })
  .event({ type: "request" }, async ctx => {
    globalThis.__philiaE2ELog.push(["request", ctx.event.id])
    await ctx.request(true, "welcome", false)
  })
  .schedule("0 0 0 1 1 *", () => {})
  .start(() => globalThis.__philiaE2ELog.push(["start"]))
  .stop(() => globalThis.__philiaE2ELog.push(["stop"]))
  .connect(ctx => globalThis.__philiaE2ELog.push(["connect", ctx.self.id]))
  .close(ctx => globalThis.__philiaE2ELog.push(["close", ctx.self.id]))
`,
  )

  globalThis.__philiaE2ELog = []
  t.after(() => {
    delete globalThis.__philiaE2ELog
  })

  const received = []
  const port = 25450
  let eventHandleName = null
  let connectedClient = null
  const { promise: readyPromise, resolve: markReady } = Promise.withResolvers()
  const { promise: replyPromise, resolve: markReply } = Promise.withResolvers()
  const { promise: reqPromise, resolve: markReq } = Promise.withResolvers()

  const impl = new PhiliaProject(
    {
      name: "Philia",
      type: "WebSocket",
      role: "Server",
      path: port,
      opts: {
        connected_fn: client => {
          connectedClient = client
        },
      },
    },
    {
      getSelfInfo: () => ({ id: "mock-bot-1", name: "MockBot" }),
      receiveEvent: ({ event }) => {
        eventHandleName = event[0].handle
        markReady()
        return Array.isArray(event) ? event : [event]
      },
      sendMsg: params => {
        received.push(["sendMsg", params])
        markReply(params)
        return { id: "m-reply" }
      },
      setRequest: params => {
        received.push(["setRequest", params])
        markReq(params)
        return { ok: true }
      },
    },
  )

  const app = new AppProject(
    {
      id: "e2e-plugin-app",
      name: "E2EPluginApp",
      command: { prefix: "/", split: " " },
      philia: {
        name: "Philia",
        type: "WebSocket",
        role: "Client",
        path: [`ws://127.0.0.1:${port}`],
        opts: { reconnect: false },
      },
    },
    dir,
  )

  try {
    await impl.start()
    await app.start()
    await readyPromise

    assert.equal(eventHandleName, "handle")
    assert.ok(connectedClient)
    const implApi = createAPI(connectedClient)

    await implApi[eventHandleName]({
      id: "evt-msg-1",
      type: "message",
      scene: "group",
      time: 1755404533,
      user: { id: "u1", name: "Alice" },
      group: { id: "g1", name: "TestGroup" },
      message: [{ type: "text", data: "/echo hello" }],
      summary: "/echo hello",
    })
    const sentMsg = await replyPromise
    assert.deepEqual(sentMsg, {
      scene: "group",
      id: "g1",
      data: [{ type: "text", data: "echo:hello" }],
    })

    await implApi[eventHandleName]({
      id: "evt-notice-1",
      type: "notice",
      scene: "group",
      time: 1755404534,
      user: { id: "u1", name: "Alice" },
      group: { id: "g1", name: "TestGroup" },
    })

    await implApi[eventHandleName]({
      id: "evt-req-1",
      type: "request",
      scene: "user",
      time: 1755404535,
      user: { id: "u2", name: "Bob" },
    })
    const setReq = await reqPromise
    assert.deepEqual(setReq, {
      id: "evt-req-1",
      result: true,
      reason: "welcome",
      block: false,
    })
  } finally {
    await app.stop()
    await impl.stop()
  }

  assert.equal(app.plugin.schedule[0].job.nextInvocation(), null)
  assert.ok(globalThis.__philiaE2ELog.some(e => e[0] === "start"))
  assert.ok(globalThis.__philiaE2ELog.some(e => e[0] === "connect" && e[1] === "mock-bot-1"))
  assert.ok(globalThis.__philiaE2ELog.some(e => e[0] === "notice" && e[1] === "evt-notice-1"))
  assert.ok(globalThis.__philiaE2ELog.some(e => e[0] === "request" && e[1] === "evt-req-1"))
  assert.ok(globalThis.__philiaE2ELog.some(e => e[0] === "stop"))
})
