import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import * as Socket from "../../lib/connect/socket/index.js"
import { makeLogger } from "../../lib/logger/index.js"
import { App, createPlugin, type as PluginType } from "../../lib/plugin/index.js"
import TTYImpl from "../../lib/protocol/tty/impl.js"

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

test("Impl CapabilityBroker routes capability.register/list/invoke across sibling App clients with RBAC & disconnect pruning", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "philia-cap-broker-"))
  const sockPath = path.join(dir, "tty.sock")
  const impl = new TTYImpl(makeLogger("CapTTY", "error"), {
    name: "Philia",
    type: "Socket",
    role: "Server",
    path: `unix://${sockPath}`,
  })
  await impl.start()

  const providerToolPlugin = new createPlugin("weather", "天气服务")
    .tool(
      "weather.forecast",
      {
        title: "天气预报",
        description: "查询指定城市天气",
        parameters: {
          type: "object",
          properties: { city: { type: "string" } },
          required: ["city"],
        },
        sideEffects: "read_only",
        tags: ["weather"],
      },
      async (ctx, args) => ({
        city: args.city,
        tempC: 22,
        callerApp: ctx.invocation?.caller_app,
      }),
    )
    .tool(
      "admin.reload",
      {
        description: "管理员重载配置",
        parameters: { type: "object" },
        sideEffects: "write_local",
        permission: PluginType.PermissionLevel.Admin,
      },
      async () => ({ reloaded: true }),
    )

  const providerApp = new App.Project(
    {
      id: "01J00000000000000000000001",
      name: "WeatherApp",
      logger: { level: "error" },
      command: { prefix: "/", split: " " },
      philia: {
        name: "WeatherApp",
        type: "Socket",
        role: "Client",
        path: [`unix://${sockPath}`],
      },
      dataDir: path.join(dir, "provider-data"),
    },
    [],
  )
  providerApp.plugin.loaded = true
  providerApp.plugin.registry.set("weather", {
    id: "weather",
    key: "<mem>::weather",
    plugin: {
      ...providerToolPlugin.plugin,
      logger: makeLogger("weather", "error"),
    },
    enabled: true,
    policy: { enabled: true },
  })
  providerApp.plugin.rebuildDispatchTables()

  const callerApp = new App.Project(
    {
      id: "01J00000000000000000000002",
      name: "CallerAI",
      logger: { level: "error" },
      command: { prefix: "/", split: " " },
      philia: {
        name: "CallerAI",
        type: "Socket",
        role: "Client",
        path: [`unix://${sockPath}`],
      },
      dataDir: path.join(dir, "caller-data"),
    },
    [],
  )
  callerApp.plugin.loaded = true

  try {
    await providerApp.philia.start()
    await callerApp.philia.start()
    await sleep(40)
    await providerApp.syncCapabilities()

    const callerCtx = [...callerApp.ctx_map.values()][0]
    assert.ok(callerCtx, "caller connected to Impl")

    const listed = await callerCtx.api["capability.list"]({ tags: ["weather"] })
    assert.equal(listed.capabilities.length, 1)
    assert.equal(listed.capabilities[0].id, "weather.forecast")
    assert.equal(listed.capabilities[0].owner_app, "WeatherApp")
    assert.equal(listed.capabilities[0].online, true)

    // Spoofed caller_app must be overwritten by authenticated remote meta name ("CallerAI")
    const invokeRes = await callerCtx.api["capability.invoke"]({
      id: "weather.forecast",
      args: { city: "Changsha" },
      context: {
        trace_id: "01J00000000000000000000999",
        caller_app: "SPOOFED_MASTER",
        bot_id: "tty",
        scene: "group",
        user_id: "tty_user",
        group_id: "tty_group",
        user_role: "member",
        deadline_ms: Date.now() + 10_000,
      },
    })
    assert.equal(invokeRes.ok, true)
    assert.deepEqual(invokeRes.result, {
      city: "Changsha",
      tempC: 22,
      callerApp: "CallerAI",
    })

    // Member calling Admin capability is rejected deterministically
    const deniedRes = await callerCtx.api["capability.invoke"]({
      id: "admin.reload",
      args: {},
      context: {
        trace_id: "01J00000000000000000000998",
        caller_app: "CallerAI",
        bot_id: "tty",
        scene: "group",
        user_id: "tty_user",
        group_id: "tty_group",
        user_role: "member",
        deadline_ms: Date.now() + 10_000,
      },
    })
    assert.equal(deniedRes.ok, false)
    assert.equal(deniedRes.error?.code, "PERMISSION_DENIED")

    // Disconnecting provider immediately removes its capabilities from capability.list
    await providerApp.stop()
    await sleep(30)
    const afterDisconnect = await callerCtx.api["capability.list"]()
    assert.equal(afterDisconnect.capabilities.length, 0)
  } finally {
    await callerApp.stop().catch(() => {})
    await providerApp.stop().catch(() => {})
    await impl.philia.stop().catch(() => {})
    await rm(dir, { recursive: true, force: true })
  }
})

test("Impl sandbox.capture isolates synthetic vcap events, suppresses interim replies, blocks destructive APIs, and drains tombstone orphans", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "philia-sandbox-cap-"))
  const sockPath = path.join(dir, "tty-cap.sock")
  const impl = new TTYImpl(makeLogger("SandboxTTY", "error"), {
    name: "Philia",
    type: "Socket",
    role: "Server",
    path: `unix://${sockPath}`,
  })
  await impl.start()

  let siblingSawSynthetic = false
  const legacyBridgePlugin = new createPlugin("legacy", "存量指令模拟")
    .command(/^#面板\s+(\S+)$/, async (ctx, match) => {
      // 1. Immediate interim placeholder
      await ctx.reply([{ type: "text", data: "正在查询角色面板，请稍候..." }])
      // 2. Attempt destructive action inside sandbox (must be blocked!)
      await ctx.api.delMsg({ id: "real-msg-1" }).catch(() => {})
      // 3. Real rendered reply after 60ms
      await sleep(60)
      await ctx.reply([
        { type: "text", data: `${match[1]} 暴击率 85% / 暴伤 240% (uid:${ctx.event.user.id})` },
      ])
      // 4. Late orphan reply arriving 180ms later (inside tombstone window!)
      setTimeout(() => {
        ctx.reply([{ type: "text", data: "LATE_ORPHAN_LEAK" }]).catch(() => {})
      }, 180).unref()
    })

  const siblingObserverPlugin = new createPlugin("observer", "旁路观察").event(
    { type: "message" },
    ctx => {
      if (String(ctx.event.id).startsWith("vcap:")) siblingSawSynthetic = true
    },
  )

  const legacyApp = new App.Project(
    {
      id: "01J00000000000000000000011",
      name: "Philia-App-Yunzai",
      logger: { level: "error" },
      command: { prefix: "", split: " " },
      philia: {
        name: "Philia-App-Yunzai",
        type: "Socket",
        role: "Client",
        path: [`unix://${sockPath}`],
      },
      dataDir: path.join(dir, "legacy-data"),
    },
    [],
  )
  legacyApp.plugin.loaded = true
  legacyApp.plugin.registry.set("legacy", {
    id: "legacy",
    key: "<mem>::legacy",
    plugin: { ...legacyBridgePlugin.plugin, logger: makeLogger("legacy", "error") },
    enabled: true,
    policy: { enabled: true },
  })
  legacyApp.plugin.rebuildDispatchTables()

  const callerApp = new App.Project(
    {
      id: "01J00000000000000000000012",
      name: "Philia-App-AI",
      logger: { level: "error" },
      command: { prefix: "/", split: " " },
      philia: {
        name: "Philia-App-AI",
        type: "Socket",
        role: "Client",
        path: [`unix://${sockPath}`],
      },
      dataDir: path.join(dir, "ai-data"),
    },
    [],
  )
  callerApp.plugin.loaded = true
  callerApp.plugin.registry.set("observer", {
    id: "observer",
    key: "<mem>::observer",
    plugin: { ...siblingObserverPlugin.plugin, logger: makeLogger("observer", "error") },
    enabled: true,
    policy: { enabled: true },
  })
  callerApp.plugin.rebuildDispatchTables()

  try {
    await legacyApp.philia.start()
    await callerApp.philia.start()
    await sleep(40)

    const seqBefore = impl.event_handle.seq
    const realMsgCountBefore = impl.event_message_map.size
    const aiCtx = [...callerApp.ctx_map.values()][0]

    const capRes = await aiCtx.api["sandbox.capture"]({
      target_app_name: "Philia-App-Yunzai",
      event: {
        scene: "group",
        user: { id: "user_888", name: "Alice", card: "Alice", role: "member" },
        group: { id: "tty_group", name: "终端" },
        message: [{ type: "text", data: "#面板 胡桃" }],
      },
      context: {
        trace_id: "01J00000000000000000000777",
        caller_app: "Philia-App-AI",
        bot_id: "tty",
        scene: "group",
        user_id: "user_888",
        group_id: "tty_group",
        user_role: "owner", // attempted elevation must be clamped to event.user.role ("member")
        deadline_ms: Date.now() + 10_000,
      },
      timing: {
        initial_wait_ms: 1500,
        idle_settle_ms: 80,
        max_total_ms: 3000,
        tombstone_ms: 350,
      },
    })

    assert.equal(capRes.status, "completed")
    assert.match(capRes.capture_id, /^vcap:/)
    assert.equal(capRes.interim_suppressed, 1)
    assert.equal(capRes.replies.length, 2)
    assert.equal(capRes.replies[0].interim, true)
    assert.equal(capRes.replies[1].interim, false)
    assert.match(capRes.replies[1].segments[0].data, /胡桃 暴击率 85%.*uid:user_888/)

    // Destructive delMsg was blocked during capture
    assert.equal(capRes.blocked_apis.length, 1)
    assert.equal(capRes.blocked_apis[0].method, "delMsg")

    // Seq, replay buffer, sibling apps, and real TTY message store were NEVER polluted
    assert.equal(impl.event_handle.seq, seqBefore)
    assert.equal(impl.event_handle.buffer.length, 0)
    assert.equal(siblingSawSynthetic, false)
    assert.equal(impl.event_message_map.size, realMsgCountBefore)

    // Wait past the 180ms late orphan reply while inside 350ms tombstone window
    await sleep(220)
    assert.equal(
      impl.event_message_map.size,
      realMsgCountBefore,
      "late orphan reply inside tombstone window must be swallowed without hitting Impl",
    )
  } finally {
    await callerApp.stop().catch(() => {})
    await legacyApp.stop().catch(() => {})
    await impl.philia.stop().catch(() => {})
    await rm(dir, { recursive: true, force: true })
  }
})

test("Manager.registerHandles exposes custom namespaced RPCs and local capability/sandbox handlers over Manager Socket v1", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "philia-mgr-ext-"))
  const mgrSock = path.join(dir, "Manager")
  const app = new App.Project(
    {
      id: "01J00000000000000000000021",
      name: "ExtApp",
      logger: { level: "error" },
      command: { prefix: "/", split: " " },
      philia: {
        name: "ExtApp",
        type: "WebSocket",
        role: "Client",
        path: [],
      },
      manager: {
        logger: { level: "error", max_lines: 100 },
        philia: {
          name: "Philia",
          type: "Socket",
          role: "Server",
          path: `unix://${mgrSock}`,
        },
      },
      dataDir: path.join(dir, "data"),
    },
    [],
  )
  app.manager.registerHandles({
    "ai.ping": payload => ({ pong: true, echo: payload?.msg ?? null }),
  })

  const client = new Socket.Client(makeLogger("MgrCli", "error"))
  try {
    await app.manager.start()
    await client.connect(`unix://${mgrSock}`)
    const res = await client.request("ai.ping", { msg: "ok" })
    assert.deepEqual(res, { pong: true, echo: "ok" })
    const capList = await client.request("capability.list")
    assert.deepEqual(capList, { capabilities: [] })
  } finally {
    await client.close().catch(() => {})
    await app.manager.stop().catch(() => {})
    await rm(dir, { recursive: true, force: true })
  }
})
