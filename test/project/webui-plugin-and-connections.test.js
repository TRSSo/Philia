import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import Path from "node:path"
import test from "node:test"
import { computeOverlongUdsPath, resolveLocalSocketEndpoint } from "../../lib/connect/socket/address.js"
import * as Socket from "../../lib/connect/socket/index.js"
import { getLogger } from "../../lib/logger/index.js"
import { Manager } from "../../lib/project/manager/index.js"
import * as Common from "../../lib/project/project/common.js"
import * as ProjectRegistry from "../../lib/project/project/index.js"
import * as Philia from "../../lib/project/project/philia.js"
import { normalizeConfigWithSchema } from "../../lib/project/schema/index.js"

test("TUI source removes main-screen WebUI launch prompt while keeping CLI webui helper", async () => {
  const tuiSrc = await fs.readFile(new URL("../../src/project/tui.ts", import.meta.url), "utf8")
  assert.ok(!tuiSrc.includes("启动 WebUI 控制台"), "TUI main screen should not contain WebUI prompt")
  assert.ok(!tuiSrc.includes('Symbol("webui")'), "TUI main screen should not register webui symbol")
})

test("Service Project with requiresPhilia=false and standalone schema-only plugin lifecycle work without dummy philia block", async () => {
  class ControlPlaneService extends Common.Project {
    static requiresPhilia = false
    started = false
    verifyConfig() {
      if (!this.config.name) throw TypeError("missing name")
    }
    async start() {
      this.started = true
    }
    async stop() {
      this.started = false
    }
  }

  const tmpDir = await fs.mkdtemp(Path.join(os.tmpdir(), "philia-svc-test-"))
  const prevCwd = process.cwd()
  try {
    process.chdir(tmpDir)
    const svc = new ControlPlaneService({ id: "01J00000000000000000000000", name: "Philia-WebUI" })
    await svc.manager.start()
    assert.equal(svc.started, true)

    const logger = getLogger("TEST-MGR")
    const cli = new Socket.Client(logger, {}, { reconnect: false })
    await cli.connect(Path.join(tmpDir, "Manager"), 0)
    const connSnap = await cli.request("listConnections")
    assert.equal(connSnap.hasDataPlane, false)
    assert.equal(connSnap.activeCount, 0)
    assert.deepEqual(connSnap.peers, [])
    await cli.close()
    await svc.manager.stop()
    assert.equal(svc.started, false)
  } finally {
    process.chdir(prevCwd)
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})

test("Manager listConnections and getMetrics report live connected peers accurately", async () => {
  const tmpDir = await fs.mkdtemp(Path.join(os.tmpdir(), "philia-conn-rpc-"))
  const sockPath = Path.join(tmpDir, "DataPlane")
  const mgrPath = Path.join(tmpDir, "Manager")

  class DataPlaneHost extends Common.Project {
    philia = new Philia.Project(this.config.philia)
    verifyConfig() {}
    async start() {
      await this.philia.start()
    }
    async stop() {
      await this.philia.stop()
    }
  }

  const host = new DataPlaneHost({
    id: "01J00000000000000000000001",
    name: "HostServer",
    philia: { name: "Philia", type: "Socket", role: "Server", path: sockPath },
    manager: {
      logger: { max_lines: 100 },
      philia: { name: "Philia", type: "Socket", role: "Server", path: mgrPath },
    },
  })

  await host.manager.start()
  const logger = getLogger("TEST-PEER")
  const peerCli = new Socket.Client(
    logger,
    {},
    { reconnect: false, meta: { id: "peer-yunzai-01", name: "Yunzai-Bot" } },
  )
  const mgrCli = new Socket.Client(logger, {}, { reconnect: false })

  try {
    await peerCli.connect(sockPath, 0)
    await mgrCli.connect(mgrPath, 0)

    const snap = await mgrCli.request("listConnections")
    assert.equal(snap.hasDataPlane, true)
    assert.equal(snap.type, "Socket")
    assert.equal(snap.role, "Server")
    assert.equal(snap.activeCount, 1)
    assert.equal(snap.peers.length, 1)
    assert.equal(snap.peers[0].id, "peer-yunzai-01")
    assert.equal(snap.peers[0].name, "Yunzai-Bot")
    assert.equal(snap.peers[0].open, true)

    const metrics = await mgrCli.request("getMetrics")
    assert.equal(metrics.activeConnections, 1)
    assert.equal(metrics.peers[0].name, "Yunzai-Bot")
  } finally {
    await peerCli.close().catch(() => {})
    await mgrCli.close().catch(() => {})
    await host.manager.stop()
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})

test("resolveLocalSocketEndpoint deterministically hashes overlong Unix socket paths (>107 Linux / >103 Darwin)", () => {
  const longDir = `/tmp/${"deep_philia_workspace_segment_".repeat(5)}`
  const longSock = `${longDir}/Project/App/my-instance/Philia`
  assert.ok(Buffer.byteLength(longSock, "utf8") > 120)

  const linuxEp = resolveLocalSocketEndpoint(longSock, "Linux", Path.posix)
  const darwinEp = resolveLocalSocketEndpoint(longSock, "Darwin", Path.posix)
  const expected = computeOverlongUdsPath(longSock, Path.posix)

  assert.equal(linuxEp.target, expected)
  assert.equal(linuxEp.cleanupFile, expected)
  assert.equal(darwinEp.target, expected)
  assert.match(expected, /^\/.*philia-ipc-[0-9a-f]{24}\.sock$/)
  assert.ok(Buffer.byteLength(expected, "utf8") <= 64)
})

test("discoverPlugins discovers standalone schema-only TS plugin (Philia-WebUI style) and extracts defaults", async () => {
  const wsDir = await fs.mkdtemp(Path.join(os.tmpdir(), "philia-webui-disc-"))
  const pluginDir = Path.join(wsDir, "plugin", "Philia-WebUI")
  await fs.mkdir(Path.join(pluginDir, "lib"), { recursive: true })
  await fs.writeFile(
    Path.join(pluginDir, "package.json"),
    JSON.stringify({ name: "philia-webui", type: "module", exports: { "./app": "./lib/app.js" } }),
  )
  await fs.writeFile(
    Path.join(pluginDir, "lib", "app.js"),
    `export class Project {
      static requiresPhilia = false
      constructor(config) { this.config = config }
      static getConfigSchema(name = "Philia-WebUI") {
        return {
          $schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          required: ["id", "name", "host", "port"],
          properties: {
            id: { type: "string", "x-philia": { autoGenerate: "ulid" } },
            name: { type: "string", default: name },
            host: { type: "string", default: "127.0.0.1" },
            port: { type: "integer", default: 2530 }
          }
        }
      }
      verifyConfig() {}
      async start() {}
      async stop() {}
    }\n`,
  )

  try {
    const list = await ProjectRegistry.refreshPlugins([Path.join(wsDir, "plugin")])
    const found = list.find(p => p.name === "Philia-WebUI")
    assert.ok(found, "Philia-WebUI plugin should be discovered")
    assert.equal(found.built, true)
    assert.deepEqual(found.kinds, ["app"])

    const mod = await ProjectRegistry.app["Philia-WebUI"]()
    const schema = mod.Project.getConfigSchema("Philia-WebUI")
    const defaults = normalizeConfigWithSchema(schema, {}, { isCreate: true, applyDefaults: true })
    assert.equal(defaults.host, "127.0.0.1")
    assert.equal(defaults.port, 2530)
    assert.ok(typeof defaults.id === "string" && defaults.id.length > 10)
    const mgr = new Manager(new mod.Project(defaults))
    assert.ok(mgr)
  } finally {
    await fs.rm(wsDir, { recursive: true, force: true })
  }
})
