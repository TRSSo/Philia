import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import Path from "node:path"
import test from "node:test"
import {
  listPlugins,
  removePlugin,
  resolvePluginPath,
  scaffoldPlugin,
  validatePluginName,
} from "../../lib/bin/plugin.js"
import { normalizeBrowserUrl, parseWebUiArgs, resolveBrowserCommand } from "../../lib/bin/webui.js"
import { PermissionLevel } from "../../lib/plugin/type.js"
import MetricsManager from "../../lib/project/manager/metrics.js"
import { createTestHost } from "../../lib/testing/index.js"

test("createTestHost enforces PermissionLevel, enable/disable_groups, kv, onDispose, and policies persistence", async () => {
  const tmpDir = await fs.mkdtemp(Path.join(os.tmpdir(), "philia-runtime-test-"))
  let disposed = false
  let kvValue
  let ownerCalls = 0
  let userCalls = 0

  const host = await createTestHost(
    {
      name: "demo-policy",
      priority: 100,
      command: [
        {
          cmd: "#adminonly",
          permission: PermissionLevel.Admin,
          method: async ctx => {
            ownerCalls++
            await ctx.reply("admin-ok")
          },
        },
        {
          cmd: "#ping",
          permission: PermissionLevel.User,
          method: async ctx => {
            userCalls++
            await ctx.kv.set("hits", ((await ctx.kv.get("hits")) ?? 0) + 1)
            kvValue = await ctx.kv.get("hits")
            ctx.onDispose(() => {
              disposed = true
            })
            await ctx.reply("pong")
          },
        },
      ],
    },
    {
      dataDir: tmpDir,
      commandSplit: "",
      permission: {
        owners: ["999"],
        admins: ["888"],
        banned: ["777"],
      },
    },
  )

  try {
    // User cannot run Admin command
    await host.sendMessage({ text: "#adminonly", userId: "123", groupId: "g1" })
    assert.equal(ownerCalls, 0)

    // Admin can run Admin command
    await host.sendMessage({ text: "#adminonly", userId: "888", groupId: "g1" })
    assert.equal(ownerCalls, 1)

    // Banned user cannot run User command
    await host.sendMessage({ text: "#ping", userId: "777", groupId: "g1" })
    assert.equal(userCalls, 0)

    // Regular user can run User command and persist KV into single kv.sqlite
    await host.sendMessage({ text: "#ping", userId: "123", groupId: "g1" })
    assert.equal(userCalls, 1)
    assert.equal(kvValue, 1)
    await fs.access(Path.join(tmpDir, "kv.sqlite"))
    await assert.rejects(() => fs.access(Path.join(tmpDir, "plugins")))

    // Update policy: deny wins over allow
    await host.project.plugin.updateSubPluginPolicy(
      { id: "demo-policy" },
      { enable_groups: ["g1", "g2"], disable_groups: ["g1"] },
    )
    await host.sendMessage({ text: "#ping", userId: "123", groupId: "g1" })
    assert.equal(userCalls, 1)
    await host.sendMessage({ text: "#ping", userId: "123", groupId: "g2" })
    assert.equal(userCalls, 2)

    // Verify plugins.yml persisted
    const policyYaml = await fs.readFile(Path.join(tmpDir, "plugins.yml"), "utf8")
    assert.ok(policyYaml.includes("disable_groups"))

    // Verify last_seq_map resets when remote boot_id changes
    const c = host.project.ctx_map.keys().next().value
    host.project.setLastSeq(c, 50)
    assert.equal(host.project.getLastSeq(c), 50)
    c.meta.remote.boot_id = "new-boot-id"
    assert.equal(host.project.getLastSeq(c), 0)
  } finally {
    await host.cleanup()
    await fs.rm(tmpDir, { recursive: true, force: true })
  }

  assert.equal(disposed, true)
})

test("MetricsManager formats Prometheus output and saves atomic JSON snapshot", async () => {
  const mgr = new MetricsManager({
    project: {
      philia: {
        clients: [],
        metrics: { rxFrames: 3, txFrames: 2, inboundEvents: 5, apiCalls: 1 },
      },
    },
  })
  const prom = mgr.toPrometheus()
  assert.ok(prom.includes("philia_rx_frames_total 3"))
  assert.ok(prom.includes("philia_tx_frames_total 2"))
  assert.ok(prom.includes("philia_inbound_events_total 5"))

  const tmpDir = await fs.mkdtemp(Path.join(os.tmpdir(), "philia-metrics-"))
  const snapFile = Path.join(tmpDir, "metrics.json")
  await mgr.saveSnapshot(snapFile)
  const raw = JSON.parse(await fs.readFile(snapFile, "utf8"))
  assert.equal(raw.rxFrames, 3)
  assert.equal(raw.apiCalls, 1)
  await fs.rm(tmpDir, { recursive: true, force: true })
})

test("webui CLI parses --config/-c and --open flags", () => {
  const parsed = parseWebUiArgs([
    "--host",
    "0.0.0.0",
    "-p",
    "3000",
    "-c",
    "./Project/WebUI/config.yml",
    "--open",
  ])
  assert.equal(parsed.host, "0.0.0.0")
  assert.equal(parsed.port, 3000)
  assert.equal(parsed.configPath, "./Project/WebUI/config.yml")
  assert.equal(parsed.open, true)
})

test("webui CLI resolveBrowserCommand uses rundll32 FileProtocolHandler on Windows and normalizes wildcard URLs", () => {
  const loginUrl = "http://127.0.0.1:2530/?token=abc_123-XYZ&mode=auto"
  assert.deepEqual(resolveBrowserCommand(loginUrl, "win32", { SystemRoot: "C:\\Windows\\" }), {
    cmd: "C:\\Windows\\System32\\rundll32.exe",
    args: ["url.dll,FileProtocolHandler", loginUrl],
  })
  assert.deepEqual(resolveBrowserCommand(loginUrl, "win32", { WINDIR: "D:\\Win" }), {
    cmd: "D:\\Win\\System32\\rundll32.exe",
    args: ["url.dll,FileProtocolHandler", loginUrl],
  })
  assert.deepEqual(resolveBrowserCommand(loginUrl, "win32", {}), {
    cmd: "rundll32.exe",
    args: ["url.dll,FileProtocolHandler", loginUrl],
  })
  assert.deepEqual(resolveBrowserCommand(loginUrl, "darwin", {}), {
    cmd: "open",
    args: [loginUrl],
  })
  assert.deepEqual(resolveBrowserCommand(loginUrl, "linux", {}), {
    cmd: "xdg-open",
    args: [loginUrl],
  })

  // Wildcard listen hosts (0.0.0.0 / [::]) rewrite to 127.0.0.1 for browser navigation
  assert.equal(
    normalizeBrowserUrl("http://0.0.0.0:2530/?token=t1"),
    "http://127.0.0.1:2530/?token=t1",
  )
  assert.equal(normalizeBrowserUrl("http://[::]:2530/?token=t1"), "http://127.0.0.1:2530/?token=t1")
  assert.equal(normalizeBrowserUrl("http://[::1]:2530/?token=t1"), "http://[::1]:2530/?token=t1")

  // Reject unsafe schemes, quotes, whitespace, and control chars
  assert.equal(resolveBrowserCommand("file:///C:/Windows/win.ini", "win32", {}), null)
  assert.equal(resolveBrowserCommand("javascript:alert(1)", "win32", {}), null)
  assert.equal(resolveBrowserCommand('http://127.0.0.1:2530/?a="1"', "win32", {}), null)
  assert.equal(resolveBrowserCommand("http://127.0.0.1:2530/?a=1 2", "win32", {}), null)
  assert.equal(resolveBrowserCommand("http://127.0.0.1:2530/?a=1\n2", "win32", {}), null)
})

test("plugin CLI validates names, scaffolds, lists, and removes plugins safely", async () => {
  const tmpDir = await fs.mkdtemp(Path.join(os.tmpdir(), "philia-cli-plugin-"))
  try {
    assert.throws(() => validatePluginName("../escape"))
    assert.throws(() => validatePluginName("a/b"))
    assert.throws(() => resolvePluginPath(tmpDir, ".."))

    const created = await scaffoldPlugin(tmpDir, "SampleBot", "app")
    assert.ok(created.endsWith("SampleBot"))
    const listed = await listPlugins(tmpDir)
    assert.equal(listed.length, 1)
    assert.equal(listed[0].name, "SampleBot")
    assert.equal(listed[0].role, "app")
    assert.equal(listed[0].hasManifest, true)

    await removePlugin(tmpDir, "SampleBot")
    const after = await listPlugins(tmpDir)
    assert.equal(after.length, 0)
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})

test("SqliteKVStore isolates sub-plugin namespaces, supports get/set/delete/has/keys/clear, and persists across hot-reload & restart", async () => {
  const tmpDir = await fs.mkdtemp(Path.join(os.tmpdir(), "philia-sqlite-kv-"))
  const pluginDir = Path.join(tmpDir, "subplugins")
  await fs.mkdir(pluginDir, { recursive: true })
  const pluginFile = Path.join(pluginDir, "kv_hot.js")

  const writePluginVersion = async tag => {
    await fs.writeFile(
      pluginFile,
      `export const hot = {
  plugin: {
    name: "kv-hot",
    priority: 10,
    async start(ctx) {
      await ctx.kv.set("bootTag", ${JSON.stringify(tag)})
    },
    command: [
      {
        cmd: "#kvcheck",
        async method(ctx) {
          await ctx.kv.set("b_key", { ok: true, list: [1, 2] })
          await ctx.kv.set("a_key", null)
          const hasA = await ctx.kv.has("a_key")
          const keys = await ctx.kv.keys()
          await ctx.reply(JSON.stringify({
            bootTag: await ctx.kv.get("bootTag"),
            hasA,
            aVal: await ctx.kv.get("a_key"),
            bVal: await ctx.kv.get("b_key"),
            keys,
          }))
        },
      },
    ],
    tool: [
      {
        id: "kv.inspect",
        description: "inspect kv",
        parameters: { type: "object" },
        async method(ctx) {
          return {
            keys: await ctx.kv.keys(),
            bootTag: await ctx.kv.get("bootTag"),
          }
        },
      },
    ],
  },
}
`,
      "utf8",
    )
  }

  await writePluginVersion("v1")

  const siblingObserved = {}
  const host = await createTestHost(
    [
      {
        name: "sibling",
        priority: 20,
        command: [
          {
            cmd: "#sibwrite",
            async method(ctx) {
              await ctx.kv.set("a_key", "sibling-only")
              await ctx.kv.set("temp", 123)
              await ctx.kv.set("temp", undefined)
              siblingObserved.hasTemp = await ctx.kv.has("temp")
              siblingObserved.keysBefore = await ctx.kv.keys()
            },
          },
          {
            cmd: "#sibclear",
            async method(ctx) {
              await ctx.kv.clear()
              siblingObserved.keysAfter = await ctx.kv.keys()
            },
          },
        ],
      },
    ],
    { dataDir: tmpDir, commandSplit: "" },
  )

  try {
    host.project.plugin.path = [pluginDir]
    await host.project.plugin.reloadSubPlugins()

    await host.sendMessage({ text: "#sibwrite", userId: "100" })
    assert.equal(siblingObserved.hasTemp, false)
    assert.deepEqual(siblingObserved.keysBefore, ["a_key"])

    await host.sendMessage({ text: "#kvcheck", userId: "100" })
    const payload1 = JSON.parse(host.sentMessages.at(-1).raw.data)
    assert.equal(payload1.bootTag, "v1")
    assert.equal(payload1.hasA, true)
    assert.equal(payload1.aVal, null)
    assert.deepEqual(payload1.bVal, { ok: true, list: [1, 2] })
    assert.deepEqual(payload1.keys, ["a_key", "b_key", "bootTag"])

    // Clearing sibling plugin namespace must NEVER touch kv-hot's keys
    await host.sendMessage({ text: "#sibclear", userId: "100" })
    assert.deepEqual(siblingObserved.keysAfter, [])

    const toolRes = await host.project.plugin.invokeCapability({
      id: "kv.inspect",
      args: {},
      context: {
        trace_id: "01J00000000000000000000123",
        caller_app: "test",
        bot_id: "10000",
        scene: "user",
        user_id: "100",
        user_role: "member",
        deadline_ms: Date.now() + 5000,
      },
    })
    assert.equal(toolRes.ok, true)
    assert.deepEqual(toolRes.result, {
      keys: ["a_key", "b_key", "bootTag"],
      bootTag: "v1",
    })

    // Hot-reload updates bootTag to v2 while preserving previously persisted b_key
    await writePluginVersion("v2")
    await host.project.plugin.reloadSubPlugins()
    const toolRes2 = await host.project.plugin.invokeCapability({
      id: "kv.inspect",
      args: {},
      context: {
        trace_id: "01J00000000000000000000124",
        caller_app: "test",
        bot_id: "10000",
        scene: "user",
        user_id: "100",
        user_role: "member",
        deadline_ms: Date.now() + 5000,
      },
    })
    assert.equal(toolRes2.ok, true)
    assert.deepEqual(toolRes2.result, {
      keys: ["a_key", "b_key", "bootTag"],
      bootTag: "v2",
    })
  } finally {
    await host.cleanup()
  }

  // Re-opening a fresh host on the same dataDir reads persisted SQLite state cleanly
  let persistedB
  let deletedB
  let hasBAfterDelete
  const host2 = await createTestHost(
    {
      name: "kv-hot",
      priority: 10,
      command: [
        {
          cmd: "#read",
          async method(ctx) {
            persistedB = await ctx.kv.get("b_key")
            deletedB = await ctx.kv.delete("b_key")
            hasBAfterDelete = await ctx.kv.has("b_key")
          },
        },
      ],
    },
    { dataDir: tmpDir, commandSplit: "" },
  )
  try {
    await host2.sendMessage({ text: "#read", userId: "100" })
    assert.deepEqual(persistedB, { ok: true, list: [1, 2] })
    assert.equal(deletedB, true)
    assert.equal(hasBAfterDelete, false)
  } finally {
    await host2.cleanup()
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})
