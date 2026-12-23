import assert from "node:assert/strict"
import { test } from "node:test"
import { Context } from "../../lib/plugin/context.js"
import { createPlugin } from "../../lib/plugin/create.js"
import { EventHandle } from "../../lib/plugin/event.js"
import PluginManager from "../../lib/plugin/manager.js"

function makeSetup() {
  const apiCalls = []
  const logs = []
  const logger = {
    trace: (...args) => logs.push(["trace", ...args]),
    debug: (...args) => logs.push(["debug", ...args]),
    info: (...args) => logs.push(["info", ...args]),
    warn: (...args) => logs.push(["warn", ...args]),
    error: (...args) => logs.push(["error", ...args]),
    fatal: (...args) => logs.push(["fatal", ...args]),
    mark: (...args) => logs.push(["mark", ...args]),
  }
  const api = {
    sendMsg: async params => {
      apiCalls.push(["sendMsg", params])
      return { id: "sent-1" }
    },
    setRequest: async params => {
      apiCalls.push(["setRequest", params])
      return { ok: true }
    },
    getSelfInfo: async () => {
      apiCalls.push(["getSelfInfo"])
      return { id: "bot-1", name: "Bot" }
    },
  }
  const self = { id: "bot-1", name: "Bot" }
  const client = { id: "cli-1" }
  const project = {
    config: { command: { prefix: "/", split: " " } },
    logger,
    ctx_map: new Map(),
    event: null,
    plugin: null,
  }
  project.plugin = new PluginManager(project, [])
  project.event = new EventHandle(project)
  const baseCtx = { api, self, client, logger }
  project.ctx_map.set(client, baseCtx)
  const plugin = new createPlugin("ctx-plugin", "context test").plugin
  return { apiCalls, logs, api, self, client, project, baseCtx, plugin }
}

test("Context exposes event, plugin, project, api, self, client, and prefixed logger", () => {
  const { project, baseCtx, plugin, api, self, client, logs } = makeSetup()
  const event = {
    id: "m1",
    type: "message",
    scene: "user",
    time: 1,
    user: { id: "u1", name: "Alice" },
    message: [{ type: "text", data: "hi" }],
    summary: "hi",
  }
  const ctx = new Context(event, plugin, project, baseCtx)

  assert.equal(ctx.event, event)
  assert.equal(ctx.plugin, plugin)
  assert.equal(ctx.project, project)
  assert.equal(ctx.api, api)
  assert.equal(ctx.self, self)
  assert.equal(ctx.client, client)

  ctx.logger.info("hello")
  assert.equal(logs.length, 1)
  assert.equal(logs[0][0], "info")
  assert.match(String(logs[0][1]), /\[ctx-plugin\]/)
  assert.equal(logs[0][2], "hello")
})

test("Context.reply routes user messages, group messages, and group_invite events properly", async () => {
  const { project, baseCtx, plugin, apiCalls } = makeSetup()
  const data = [{ type: "text", data: "reply body" }]

  const userCtx = new Context(
    {
      id: "m1",
      type: "message",
      scene: "user",
      time: 1,
      user: { id: "u100" },
      message: [],
      summary: "",
    },
    plugin,
    project,
    baseCtx,
  )
  await userCtx.reply(data)

  const groupCtx = new Context(
    {
      id: "m2",
      type: "message",
      scene: "group",
      time: 1,
      user: { id: "u100" },
      group: { id: "g200" },
      message: [],
      summary: "",
    },
    plugin,
    project,
    baseCtx,
  )
  await groupCtx.reply(data)

  const inviteCtx = new Context(
    {
      id: "r1",
      type: "request",
      scene: "group_invite",
      time: 1,
      user: { id: "u300" },
      group: { id: "g400" },
    },
    plugin,
    project,
    baseCtx,
  )
  await inviteCtx.reply(data)

  const noGroupIdCtx = new Context(
    {
      id: "m3",
      type: "message",
      scene: "group",
      time: 1,
      user: { id: "u500" },
      group: {},
      message: [],
      summary: "",
    },
    plugin,
    project,
    baseCtx,
  )
  await noGroupIdCtx.reply(data)

  assert.deepEqual(apiCalls, [
    ["sendMsg", { scene: "user", id: "u100", data }],
    ["sendMsg", { scene: "group", id: "g200", data }],
    ["sendMsg", { scene: "user", id: "u300", data }],
    ["sendMsg", { scene: "user", id: "u500", data }],
  ])
})

test("Context.request delegates for request events and throws for non-request events", async () => {
  const { project, baseCtx, plugin, apiCalls } = makeSetup()

  const reqCtx = new Context(
    { id: "req-42", type: "request", scene: "user", time: 1, user: { id: "u1" } },
    plugin,
    project,
    baseCtx,
  )
  await reqCtx.request(true, "approved", false)
  await reqCtx.request(false)

  assert.deepEqual(apiCalls, [
    ["setRequest", { id: "req-42", result: true, reason: "approved", block: false }],
    ["setRequest", { id: "req-42", result: false, reason: undefined, block: undefined }],
  ])

  const msgCtx = new Context(
    {
      id: "m1",
      type: "message",
      scene: "user",
      time: 1,
      user: { id: "u1" },
      message: [],
      summary: "",
    },
    plugin,
    project,
    baseCtx,
  )
  assert.throws(() => msgCtx.request(true), /无法处理非请求事件/)

  const noticeCtx = new Context(
    { id: "n1", type: "notice", scene: "user", time: 1, user: { id: "u1" } },
    plugin,
    project,
    baseCtx,
  )
  assert.throws(() => noticeCtx.request(false), /无法处理非请求事件/)
})

test("Context.api passes through arbitrary API calls", async () => {
  const { project, baseCtx, plugin, apiCalls } = makeSetup()
  const ctx = new Context(
    {
      id: "m1",
      type: "message",
      scene: "user",
      time: 1,
      user: { id: "u1" },
      message: [],
      summary: "",
    },
    plugin,
    project,
    baseCtx,
  )
  const info = await ctx.api.getSelfInfo()
  assert.deepEqual(info, { id: "bot-1", name: "Bot" })
  assert.deepEqual(apiCalls, [["getSelfInfo"]])
})

test("Context.hook uses default opts (with optional gid) and allows explicit opts override", async () => {
  const { project, baseCtx, plugin, client } = makeSetup()
  const userCtx = new Context(
    {
      id: "m1",
      type: "message",
      scene: "user",
      time: 1,
      user: { id: "u1" },
      message: [],
      summary: "",
    },
    plugin,
    project,
    baseCtx,
  )

  const p1 = userCtx.hook.promise()
  const registered1 = [...project.event.hooks][0]
  assert.equal(registered1.type, "message")
  assert.equal(registered1.scene, "user")
  assert.equal(registered1.uid, "u1")
  assert.equal("gid" in registered1, false)
  await project.event.handle(
    {
      id: "m2",
      type: "message",
      scene: "user",
      time: 2,
      user: { id: "u1" },
      message: [],
      summary: "next",
    },
    client,
  )
  assert.equal((await p1).event.id, "m2")
  assert.equal(project.event.hooks.size, 0)

  const groupCtx = new Context(
    {
      id: "m3",
      type: "message",
      scene: "group",
      time: 3,
      user: { id: "u9" },
      group: { id: "g9" },
      message: [],
      summary: "",
    },
    plugin,
    project,
    baseCtx,
  )
  const p2 = groupCtx.hook.promise({ type: "notice", scene: "group", gid: "g9" })
  const registered2 = [...project.event.hooks][0]
  assert.equal(registered2.type, "notice")
  assert.equal(registered2.uid, undefined)
  assert.equal(registered2.gid, "g9")
  await project.event.handle(
    {
      id: "n9",
      type: "notice",
      scene: "group",
      time: 4,
      user: { id: "other" },
      group: { id: "g9" },
    },
    client,
  )
  assert.equal((await p2).event.id, "n9")
  assert.equal(project.event.hooks.size, 0)
})
