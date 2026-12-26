import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import Path from "node:path"
import test from "node:test"
import { parseWebUiArgs } from "../../lib/bin/webui.js"
import {
  listPlugins,
  removePlugin,
  resolvePluginPath,
  scaffoldPlugin,
  validatePluginName,
} from "../../lib/bin/plugin.js"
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
            await ctx.kv.set("hits", (await ctx.kv.get("hits") ?? 0) + 1)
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

    // Regular user can run User command and persist KV
    await host.sendMessage({ text: "#ping", userId: "123", groupId: "g1" })
    assert.equal(userCalls, 1)
    assert.equal(kvValue, 1)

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
  const parsed = parseWebUiArgs(["--host", "0.0.0.0", "-p", "3000", "-c", "./Project/WebUI/config.yml", "--open"])
  assert.equal(parsed.host, "0.0.0.0")
  assert.equal(parsed.port, 3000)
  assert.equal(parsed.configPath, "./Project/WebUI/config.yml")
  assert.equal(parsed.open, true)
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
