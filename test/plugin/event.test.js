import assert from "node:assert/strict"
import { test } from "node:test"
import { Context } from "../../lib/plugin/context.js"
import { createPlugin, Plugin } from "../../lib/plugin/create.js"
import { EventHandle } from "../../lib/plugin/event.js"
import PluginManager from "../../lib/plugin/manager.js"

function makeNoopLogger() {
  const calls = []
  const logger = {
    trace: (...args) => calls.push(["trace", ...args]),
    debug: (...args) => calls.push(["debug", ...args]),
    info: (...args) => calls.push(["info", ...args]),
    warn: (...args) => calls.push(["warn", ...args]),
    error: (...args) => calls.push(["error", ...args]),
    fatal: (...args) => calls.push(["fatal", ...args]),
    mark: (...args) => calls.push(["mark", ...args]),
  }
  return { logger, calls }
}

function makeHarness({ prefix = "/", split = " " } = {}) {
  const { logger, calls: logCalls } = makeNoopLogger()
  const sent = []
  const api = {
    sendMsg: async params => {
      sent.push(params)
      return { id: "msg-1" }
    },
    setRequest: async params => ({ ok: true, params }),
  }
  const client = { id: "client-1" }
  const self = { id: "bot-1", name: "TestBot" }
  const project = {
    config: { command: { prefix, split } },
    logger,
    ctx_map: new Map(),
    event: null,
    plugin: null,
  }
  project.plugin = new PluginManager(project, [])
  project.event = new EventHandle(project)
  const baseCtx = { api, self, client, logger }
  project.ctx_map.set(client, baseCtx)

  function register(pluginObj) {
    const plugin = {
      ...pluginObj,
      logger: project.plugin.makeLogger(logger, pluginObj.name),
    }
    for (const k of ["command", "middleware", "event"]) {
      if (plugin[k]) {
        for (const item of plugin[k]) project.plugin[k].push({ ...item, plugin })
      }
    }
    return plugin
  }

  return { project, baseCtx, client, sent, logCalls, register }
}

function makeMessageEvent({
  id = "e1",
  scene = "user",
  text = "/echo hello",
  message,
  uid = "u1",
  gid = "g1",
} = {}) {
  const event = {
    id,
    type: "message",
    scene,
    time: 1755404533,
    user: { id: uid, name: "User" },
    message: message ?? [{ type: "text", data: text }],
    summary: text,
  }
  if (scene === "group") event.group = { id: gid, name: "Group" }
  return event
}

test("createPlugin builds functional plugin definitions with defaults and chaining", () => {
  const onCmd = () => {}
  const onMw = (_ctx, next) => next()
  const onEvt = () => {}
  const onSch = () => {}
  const onStart = () => {}
  const onStop = () => {}
  const onConnect = () => {}
  const onClose = () => {}

  const p = new createPlugin("demo", "demo desc")
    .command("ping", onCmd, { scene: "group" })
    .middleware(onMw)
    .event({ type: "notice", scene: "group" }, onEvt)
    .schedule("0 0 * * * *", onSch)
    .start(onStart)
    .stop(onStop)
    .connect(onConnect)
    .close(onClose)

  assert.equal(p.plugin.name, "demo")
  assert.equal(p.plugin.desc, "demo desc")
  assert.equal(p.plugin.priority, 0)
  assert.deepEqual(p.plugin.command, [{ scene: "group", cmd: "ping", method: onCmd }])
  assert.deepEqual(p.plugin.middleware, [{ type: "message", method: onMw }])
  assert.deepEqual(p.plugin.event, [{ type: "notice", scene: "group", method: onEvt }])
  assert.deepEqual(p.plugin.schedule, [{ spec: "0 0 * * * *", method: onSch }])
  assert.equal(p.plugin.start, onStart)
  assert.equal(p.plugin.stop, onStop)
  assert.equal(p.plugin.connect, onConnect)
  assert.equal(p.plugin.close, onClose)
})

test("Plugin.createPlugin builds class-based plugin and binds instance context", async () => {
  const calls = []
  class ClassDemo extends Plugin {
    static plugin = this.createPlugin({
      name: "class-demo",
      desc: "class plugin",
      priority: 5,
      type: "message",
      scene: "group",
      command: [{ cmd: "say", method: "say" }],
      middleware: { method: "mw" },
      event: { method: "evt" },
      schedule: { spec: "0 0 * * * *", method: "sch" },
      start: "onStart",
      stop: "onStop",
      connect: "onConnect",
      close: "onClose",
    })
    async say(args) {
      calls.push(["say", args, this.e.id])
      await this.reply([{ type: "text", data: `hi:${args}` }])
    }
    async mw(next) {
      calls.push(["mw", this.e.id])
      return next()
    }
    evt() {
      calls.push(["evt", this.e.id])
    }
    sch() {
      calls.push(["sch"])
    }
    onStart() {
      calls.push(["start"])
    }
    onStop() {
      calls.push(["stop"])
    }
    onConnect() {
      calls.push(["connect"])
    }
    onClose() {
      calls.push(["close"])
    }
  }

  assert.equal(ClassDemo.plugin.priority, 5)
  assert.equal(ClassDemo.plugin.command[0].scene, "group")
  assert.equal(ClassDemo.plugin.middleware[0].type, "message")
  assert.equal(ClassDemo.plugin.middleware[0].scene, "group")
  assert.equal(ClassDemo.plugin.event[0].type, "message")
  assert.equal(ClassDemo.plugin.event[0].scene, "group")

  const { project, baseCtx, sent } = makeHarness()
  const ctx = new Context(
    makeMessageEvent({ scene: "group", text: "/say hi" }),
    ClassDemo.plugin,
    project,
    baseCtx,
  )

  let nextCalled = false
  await ClassDemo.plugin.middleware[0].method(ctx, async () => {
    nextCalled = true
    return true
  })
  assert.equal(nextCalled, true)
  await ClassDemo.plugin.command[0].method(ctx, "world")
  await ClassDemo.plugin.event[0].method(ctx)
  await ClassDemo.plugin.schedule[0].method(project.plugin.ctx)
  await ClassDemo.plugin.start(project.plugin.ctx)
  await ClassDemo.plugin.stop(project.plugin.ctx)
  await ClassDemo.plugin.connect(baseCtx)
  await ClassDemo.plugin.close(baseCtx)

  assert.deepEqual(calls, [
    ["mw", "e1"],
    ["say", "world", "e1"],
    ["evt", "e1"],
    ["sch"],
    ["start"],
    ["stop"],
    ["connect"],
    ["close"],
  ])
  assert.deepEqual(sent, [{ scene: "group", id: "g1", data: [{ type: "text", data: "hi:world" }] }])
})

test("EventHandle warns when client context is missing", () => {
  const { project, logCalls } = makeHarness()
  project.event.handle(makeMessageEvent(), { id: "unknown" })
  assert.equal(
    logCalls.some(c => c[0] === "warn" && String(c[1]).includes("客户端上下文不存在")),
    true,
  )
})

test("EventHandle matches single, multi, and RegExp commands and concatenates only text segments", async () => {
  const { project, client } = makeHarness({ prefix: "/", split: " " })
  const hits = []

  const p = new createPlugin("cmds", "commands")
    .command("echo", (_ctx, args) => hits.push(["single", args]))
    .command(["ping", "pong"], (_ctx, cmd, args) => hits.push(["multi", cmd, args]))
    .command(/^calc\s+(\d+)\+(\d+)$/, (_ctx, match) => hits.push(["regex", match[1], match[2]]))
  project.plugin.command.push(
    ...p.plugin.command.map(i => ({ ...i, plugin: { ...p.plugin, logger: project.logger } })),
  )

  const handled1 = await project.event.handle(
    makeMessageEvent({
      message: [
        { type: "text", data: "/echo " },
        { type: "at", data: { id: "u2" } },
        { type: "text", data: "hello" },
      ],
    }),
    client,
  )
  assert.equal(handled1, true)

  const handled2 = await project.event.handle(makeMessageEvent({ text: "/pong now" }), client)
  assert.equal(handled2, true)

  const handled3 = await project.event.handle(makeMessageEvent({ text: "/calc 12+30" }), client)
  assert.equal(handled3, true)

  const handled4 = await project.event.handle(makeMessageEvent({ text: "echo hello" }), client)
  assert.equal(handled4, false)

  const handled5 = await project.event.handle(makeMessageEvent({ text: "/echo" }), client)
  assert.equal(handled5, false)

  assert.deepEqual(hits, [
    ["single", "hello"],
    ["multi", "pong", "now"],
    ["regex", "12", "30"],
  ])
})

test("EventHandle filters commands and events by type and scene", async () => {
  const { project, client, register } = makeHarness()
  const hits = []

  register(
    new createPlugin("filters", "scene/type filters")
      .command("gonly", (_ctx, args) => hits.push(["group-cmd", args]), { scene: "group" })
      .command("uonly", (_ctx, args) => hits.push(["user-cmd", args]), { scene: "user" })
      .event({ type: "notice", scene: "group" }, ctx => hits.push(["group-notice", ctx.event.id]))
      .event({ type: "request" }, ctx => hits.push(["request", ctx.event.id])).plugin,
  )

  assert.equal(
    await project.event.handle(makeMessageEvent({ scene: "user", text: "/gonly hi" }), client),
    false,
  )
  assert.equal(
    await project.event.handle(makeMessageEvent({ scene: "group", text: "/gonly hi" }), client),
    true,
  )
  assert.equal(
    await project.event.handle(makeMessageEvent({ scene: "user", text: "/uonly hi" }), client),
    true,
  )

  const userNotice = { id: "n1", type: "notice", scene: "user", time: 1, user: { id: "u1" } }
  const groupNotice = {
    id: "n2",
    type: "notice",
    scene: "group",
    time: 1,
    user: { id: "u1" },
    group: { id: "g1" },
  }
  const requestEvt = { id: "r1", type: "request", scene: "user", time: 1, user: { id: "u1" } }

  assert.equal(await project.event.handle(userNotice, client), false)
  assert.equal(await project.event.handle(groupNotice, client), true)
  assert.equal(await project.event.handle(requestEvt, client), true)

  assert.deepEqual(hits, [
    ["group-cmd", "hi"],
    ["user-cmd", "hi"],
    ["group-notice", "n2"],
    ["request", "r1"],
  ])
})

test("EventHandle middleware supports ordering, short-circuit, duplicate next() guard, and error isolation", async () => {
  const { project, client, register, logCalls } = makeHarness()
  const order = []

  register(
    new createPlugin("mw1", "first")
      .middleware(async (ctx, next) => {
        order.push("mw1:before")
        if (ctx.event.summary === "stop") return true
        const res = await next()
        order.push(`mw1:after:${res}`)
        return res
      })
      .middleware(async (_ctx, next) => {
        order.push("mw2:before")
        const res = await next()
        order.push(`mw2:after:${res}`)
        return res
      })
      .event({ type: "message" }, () => {
        order.push("event")
      }).plugin,
  )

  assert.equal(await project.event.handle(makeMessageEvent({ text: "stop" }), client), true)
  assert.deepEqual(order, ["mw1:before"])

  order.length = 0
  assert.equal(await project.event.handle(makeMessageEvent({ text: "go" }), client), true)
  assert.deepEqual(order, ["mw1:before", "mw2:before", "event", "mw2:after:true", "mw1:after:true"])

  const dup = makeHarness()
  dup.register(
    new createPlugin("dup", "duplicate next").middleware(async (_ctx, next) => {
      await next()
      await next()
      return true
    }).plugin,
  )
  const dupRes = await dup.project.event.handle(makeMessageEvent({ text: "dup" }), dup.client)
  assert.equal(dupRes, true)
  assert.equal(
    dup.logCalls.some(c => c[0] === "error" && String(c[2]).includes("重复调用 next()")),
    true,
  )

  const errHarness = makeHarness()
  errHarness.register(
    new createPlugin("err", "error plugin")
      .command("boom", () => {
        throw new Error("boom!")
      })
      .command("ok", () => {}).plugin,
  )
  assert.equal(
    await errHarness.project.event.handle(
      makeMessageEvent({ text: "/boom now" }),
      errHarness.client,
    ),
    true,
  )
  assert.equal(
    errHarness.logCalls.some(c => c[0] === "error"),
    true,
  )
  assert.equal(
    await errHarness.project.event.handle(makeMessageEvent({ text: "/ok now" }), errHarness.client),
    true,
  )
  assert.equal(logCalls.length >= 0, true)
})

test("EventHandle isolates throwing command matchers and continues to subsequent commands", async () => {
  const { project, client, register, logCalls } = makeHarness()
  const hits = []

  register(
    new createPlugin("bad-matcher", "bad matcher")
      .command(
        {
          get [Symbol.match]() {
            throw new Error("matcher failed")
          },
        },
        () => hits.push("never"),
      )
      .command("good", (_ctx, args) => hits.push(args)).plugin,
  )
  const badRegex = /good/
  badRegex.exec = () => {
    throw new Error("regex boom")
  }
  project.plugin.command[0].cmd = badRegex

  const res = await project.event.handle(makeMessageEvent({ text: "/good day" }), client)
  assert.equal(res, true)
  assert.deepEqual(hits, ["day"])
  assert.equal(
    logCalls.some(c => c[0] === "error"),
    true,
  )
})

test("EventHandle hooks support set/cancel, once, promise, return false pass-through, and filtering", async () => {
  const { project, baseCtx, client, register } = makeHarness()
  const plugin = register(
    new createPlugin("hooks", "hook plugin").event({ type: "message" }, () => {}).plugin,
  )
  const originCtx = new Context(
    makeMessageEvent({ scene: "group", uid: "u1", gid: "g1" }),
    plugin,
    project,
    baseCtx,
  )

  const hits = []
  let cancelFn
  originCtx.hook.set((ctx, cancel) => {
    hits.push(`set:${ctx.event.summary}`)
    cancelFn = cancel
    if (ctx.event.summary === "pass") return false
    return true
  })

  await project.event.handle(
    makeMessageEvent({ scene: "group", uid: "u2", gid: "g1", text: "other" }),
    client,
  )
  assert.deepEqual(hits, [])

  await project.event.handle(
    makeMessageEvent({ scene: "group", uid: "u1", gid: "g1", text: "pass" }),
    client,
  )
  assert.deepEqual(hits, ["set:pass"])

  await project.event.handle(
    makeMessageEvent({ scene: "group", uid: "u1", gid: "g1", text: "hit" }),
    client,
  )
  assert.deepEqual(hits, ["set:pass", "set:hit"])

  cancelFn()
  assert.equal(project.event.hooks.size, 0)

  let onceCount = 0
  originCtx.hook.once(() => {
    onceCount++
  })
  await project.event.handle(
    makeMessageEvent({ scene: "group", uid: "u1", gid: "g1", text: "a" }),
    client,
  )
  await project.event.handle(
    makeMessageEvent({ scene: "group", uid: "u1", gid: "g1", text: "b" }),
    client,
  )
  assert.equal(onceCount, 1)
  assert.equal(project.event.hooks.size, 0)

  const pending = originCtx.hook.promise()
  await project.event.handle(
    makeMessageEvent({ scene: "group", uid: "u1", gid: "g1", text: "resolved" }),
    client,
  )
  const resolvedCtx = await pending
  assert.equal(resolvedCtx.event.summary, "resolved")
  assert.equal(project.event.hooks.size, 0)
})

test("PluginManager cancels node-schedule jobs on execStop to prevent handle leaks", async t => {
  const { project } = makeHarness()
  const { scheduleJob } = await import("node-schedule")
  const job = scheduleJob("0 0 0 1 1 *", () => {})
  t.after(() => job?.cancel())

  assert.ok(job)
  assert.ok(job.nextInvocation())
  project.plugin.schedule.push({ spec: "0 0 0 1 1 *", method: () => {}, job })

  await project.plugin.execStop()
  assert.equal(job.nextInvocation(), null)
})
