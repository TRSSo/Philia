import assert from "node:assert/strict"
import fss from "node:fs"
import fs from "node:fs/promises"
import { registerHooks } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import YAML from "yaml"

const prompts = {
  select: async () => undefined,
  confirm: async () => false,
  input: async () => "",
  number: async () => 2536,
  checkbox: async () => [],
}

globalThis.__philiaRustTuiPrompts = {
  select: (...a) => prompts.select(...a),
  confirm: (...a) => prompts.confirm(...a),
  input: (...a) => prompts.input(...a),
  number: (...a) => prompts.number(...a),
  checkbox: (...a) => prompts.checkbox(...a),
  Separator: class Separator {
    constructor(text) {
      this.separator = text
    }
  },
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@inquirer/prompts") {
      return {
        url: "data:text/javascript,export const select = (...a) => globalThis.__philiaRustTuiPrompts.select(...a); export const confirm = (...a) => globalThis.__philiaRustTuiPrompts.confirm(...a); export const input = (...a) => globalThis.__philiaRustTuiPrompts.input(...a); export const number = (...a) => globalThis.__philiaRustTuiPrompts.number(...a); export const checkbox = (...a) => globalThis.__philiaRustTuiPrompts.checkbox(...a); export const Separator = globalThis.__philiaRustTuiPrompts.Separator;",
        shortCircuit: true,
      }
    }
    return nextResolve(specifier, context)
  },
})

const { Client: SocketClient } = await import("../../lib/connect/socket/index.js")
const { getLogger } = await import("../../lib/logger/index.js")
const { default: Manager } = await import("../../lib/project/manager/manager.js")
const { default: ProjectManagerTui } = await import("../../lib/project/manager/tui.js")
const ManagerType = await import("../../lib/project/manager/type.js")
const ProjectRegistry = await import("../../lib/project/project/index.js")
const Philia = await import("../../lib/project/project/philia.js")
const { default: ProjectTui } = await import("../../lib/project/tui.js")
const { createAPI } = await import("../../lib/protocol/common/index.js")

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address()
      const port = typeof addr === "object" && addr ? addr.port : 0
      srv.close(err => (err ? reject(err) : resolve(port)))
    })
    srv.on("error", reject)
  })
}

test("parseCargoToml parses package, [[bin]], and [package.metadata.philia] sections cleanly", () => {
  const parsed = ProjectRegistry.parseCargoToml(`
# top comment
[package]
name = "my-rs-plugin" # inline comment
version = "0.2.0"
description = "Demo # not a comment inside quotes"

[[bin]]
name = "custom-bin"
path = "src/main.rs"

[package.metadata.philia]
runtime = "rust"
type = "both"
profile = "debug"
bin = "target/debug/custom-bin"
args = ["run", "{dir}", "--config", "{config}"]
desc = "Rust dual plugin"
`)

  assert.equal(parsed.packageName, "my-rs-plugin")
  assert.equal(parsed.version, "0.2.0")
  assert.equal(parsed.description, "Demo # not a comment inside quotes")
  assert.deepEqual(parsed.bins, [{ name: "custom-bin", path: "src/main.rs" }])
  assert.deepEqual(parsed.metadata, {
    runtime: "rust",
    type: "both",
    profile: "debug",
    bin: "target/debug/custom-bin",
    args: ["run", "{dir}", "--config", "{config}"],
    desc: "Rust dual plugin",
  })
})

test("discoverPlugins and refreshPlugins detect Cargo, prebuilt Rust binaries, manifests, and TS plugins across plugin/ and plugins/", async t => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "philia-discover-"))
  t.after(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true })
    await ProjectRegistry.refreshPlugins()
  })

  const dirSingular = path.join(tmpRoot, "plugin")
  const dirPlural = path.join(tmpRoot, "plugins")

  const rsCargoDir = path.join(dirSingular, "rs-cargo")
  await ProjectRegistry.scaffoldRustPlugin(rsCargoDir, { name: "rs-cargo" })

  const rsBinDir = path.join(dirPlural, "rs-prebuilt")
  await fs.mkdir(path.join(rsBinDir, "bin"), { recursive: true })
  const fakeBin = path.join(rsBinDir, "bin", "rs-prebuilt")
  await fs.writeFile(fakeBin, "#!/usr/bin/env sh\necho 'rs-prebuilt 0.1.0'\n", { mode: 0o755 })
  await ProjectRegistry.savePluginManifest(rsBinDir, {
    runtime: "rust",
    type: "both",
    desc: "Prebuilt dual-role Rust binary",
  })

  const tsDir = path.join(dirPlural, "ts-demo")
  await ProjectRegistry.scaffoldTsPlugin(tsDir, { name: "ts-demo" })

  const pluginDirs = ProjectRegistry.getDefaultPluginDirs(tmpRoot)
  const list = await ProjectRegistry.refreshPlugins(pluginDirs)
  assert.equal(list.length, 3)

  const cargoPlugin = ProjectRegistry.getPluginInfo("rs-cargo")
  assert.ok(cargoPlugin)
  assert.equal(cargoPlugin.runtime, "rust")
  assert.equal(cargoPlugin.hasCargo, true)
  assert.equal(cargoPlugin.built, false)
  assert.equal(cargoPlugin.sourceDir, "plugin")
  assert.deepEqual(cargoPlugin.kinds, ["app"])
  assert.ok("rs-cargo" in ProjectRegistry.app)

  const prebuiltPlugin = ProjectRegistry.getPluginInfo("rs-prebuilt")
  assert.ok(prebuiltPlugin)
  assert.equal(prebuiltPlugin.runtime, "rust")
  assert.equal(prebuiltPlugin.built, true)
  assert.equal(prebuiltPlugin.sourceDir, "plugins")
  assert.deepEqual(prebuiltPlugin.kinds, ["app", "impl"])
  assert.ok("rs-prebuilt" in ProjectRegistry.app)
  assert.ok("rs-prebuilt" in ProjectRegistry.impl)

  if (process.platform !== "win32") {
    const checkOk = await ProjectRegistry.checkPlugin(prebuiltPlugin)
    assert.equal(checkOk.ok, true)
    assert.match(checkOk.detail, /rs-prebuilt 0\.1\.0/)
  }

  const tsPlugin = ProjectRegistry.getPluginInfo("ts-demo")
  assert.ok(tsPlugin)
  assert.equal(tsPlugin.runtime, "typescript")
  assert.equal(tsPlugin.built, false)
  assert.deepEqual(tsPlugin.kinds, ["app"])
  const checkTs = await ProjectRegistry.checkPlugin(tsPlugin)
  assert.equal(checkTs.ok, false)
})

test(
  "RustBinaryProject manages child process lifecycle, forwards tracing logs to Manager, and handles startup failures",
  { skip: process.platform === "win32", timeout: 10000 },
  async t => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "philia-rust-proc-"))
    t.after(async () => {
      await fs.rm(tmpRoot, { recursive: true, force: true })
      await ProjectRegistry.refreshPlugins()
    })

    const pluginDir = path.join(tmpRoot, "plugins", "mock-rs")
    const projectDir = path.join(tmpRoot, "Project", "App", "MockRsInst")
    await fs.mkdir(pluginDir, { recursive: true })
    await fs.mkdir(projectDir, { recursive: true })

    const scriptPath = path.join(pluginDir, "mock-rs")
    await fs.writeFile(
      scriptPath,
      `#!/usr/bin/env node
const args = process.argv.slice(2)
if (args[0] === "--version") {
  console.log("mock-rs 1.0.0")
  process.exit(0)
}
if (process.env.MOCK_FAIL === "1") {
  console.error("error: simulated invalid config")
  process.exit(2)
}
console.log("\\x1b[32m2026-12-24T00:00:00Z  INFO\\x1b[0m mock_rs: connected dir=" + args[1])
console.log("2026-12-24T00:00:01Z  WARN mock_rs: sample warning")
process.on("SIGINT", () => process.exit(0))
process.on("SIGTERM", () => process.exit(0))
setInterval(() => {}, 1000)
`,
      { mode: 0o755 },
    )
    await ProjectRegistry.savePluginManifest(pluginDir, {
      runtime: "rust",
      type: "app",
      bin: "./mock-rs",
      args: ["run", "{dir}", "{config}"],
    })

    const [discovered] = await ProjectRegistry.refreshPlugins([path.join(tmpRoot, "plugins")])
    assert.ok(discovered)

    const BoundClass = ProjectRegistry.RustBinaryProject.createClass(discovered, "app")
    const cfg = {
      id: "01JSRP00000000000000000099",
      name: "mock-rs",
      command: { prefix: "/", split: " " },
      philia: {
        name: "Philia",
        type: "Socket",
        role: "Client",
        path: ["Impl/NapCat"],
      },
      manager: {
        philia: {
          name: "Manager",
          type: "Socket",
          role: "Server",
          path: path.join(projectDir, "Manager"),
        },
      },
    }
    await fs.writeFile(path.join(projectDir, "config.yml"), YAML.stringify(cfg), "utf8")

    const cwd = process.cwd()
    process.chdir(projectDir)
    t.after(() => process.chdir(cwd))

    const instance = new BoundClass(structuredClone(cfg))
    instance.startupCheckMs = 80
    const manager = new Manager(instance, cfg.manager)

    await manager.start()
    try {
      assert.ok(instance.child)
      await assert.rejects(() => instance.start(), /Rust 插件项目已启动/)

      const savedCfg = YAML.parse(await fs.readFile(path.join(projectDir, "config.yml"), "utf8"))
      assert.match(savedCfg.philia.path[0], /(\.\.\/|file:\/\/)/)

      const mgrClient = new SocketClient(getLogger("TestMgrCli"), {})
      await mgrClient.connect(path.join(projectDir, "Manager"), 0)
      try {
        const mgrApi = createAPI(mgrClient)
        await new Promise(r => setTimeout(r, 80))
        const logs = await mgrApi.getLog({ level: ManagerType.LoggerLevel.INFO })
        const joined = logs.map(l => l.data.join(" ")).join("\n")
        assert.match(joined, /connected dir=/)
        assert.match(joined, /sample warning/)
      } finally {
        await mgrClient.close()
      }
    } finally {
      await manager.stop()
    }
    assert.equal(instance.child, undefined)

    const prevFail = process.env.MOCK_FAIL
    process.env.MOCK_FAIL = "1"
    try {
      const failInst = new BoundClass(structuredClone(cfg))
      failInst.startupCheckMs = 500
      await assert.rejects(() => failInst.start(), /simulated invalid config/)
      assert.equal(failInst.child, undefined)
    } finally {
      if (prevFail === undefined) delete process.env.MOCK_FAIL
      else process.env.MOCK_FAIL = prevFail
    }
  },
)

test("ProjectTui and ProjectManagerTui create, configure, list, validate, and delete Rust plugins and instances", async t => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "philia-tui-rust-"))
  t.after(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true })
    await ProjectRegistry.refreshPlugins()
  })

  const tui = new ProjectTui(getLogger("TUI-RUST"))
  tui.impl_path = path.join(tmpRoot, "Project", "Impl")
  tui.app_path = path.join(tmpRoot, "Project", "App")
  tui.plugin_paths = [path.join(tmpRoot, "plugin"), path.join(tmpRoot, "plugins")]

  await fs.mkdir(path.join(tui.impl_path, "NapCat"), { recursive: true })
  await fs.writeFile(
    path.join(tui.impl_path, "NapCat", "config.yml"),
    YAML.stringify({
      id: "impl-napcat",
      name: "Milky",
      philia: { name: "Philia", type: "Socket", role: "Server", path: "Philia" },
    }),
  )

  const selectQueue = ["rust-scaffold"]
  const inputQueue = ["my-rust-bot"]
  prompts.select = async () => selectQueue.shift()
  prompts.input = async () => inputQueue.shift()
  prompts.confirm = async () => false

  await tui.installOrCreatePlugin()
  const createdPlugin = ProjectRegistry.getPluginInfo("my-rust-bot")
  assert.ok(createdPlugin)
  assert.equal(createdPlugin.runtime, "rust")
  assert.equal(createdPlugin.hasCargo, true)

  selectQueue.push("app", "debug")
  inputQueue.push("", "run {dir} --dry-run", "Configured Rust App")
  await tui.configurePluginManifest(createdPlugin)

  const updatedManifest = await ProjectRegistry.loadPluginManifest(createdPlugin.dir)
  assert.equal(updatedManifest.profile, "debug")
  assert.deepEqual(updatedManifest.args, ["run", "{dir}", "--dry-run"])
  assert.equal(updatedManifest.desc, "Configured Rust App")

  prompts.confirm = async () => false
  selectQueue.push("WebSocket", "Client", "back")
  inputQueue.push("!", " ", "ws://127.0.0.1:25300", "RustBot1")
  await tui.create({ type: "app", name: "my-rust-bot" })

  const instDir = path.join(tui.app_path, "RustBot1")
  const instCfg = YAML.parse(await fs.readFile(path.join(instDir, "config.yml"), "utf8"))
  assert.equal(instCfg.name, "my-rust-bot")
  assert.deepEqual(instCfg.command, { prefix: "!", split: " " })
  assert.deepEqual(instCfg.philia.path, ["ws://127.0.0.1:25300"])

  const listed = await tui.list()
  const named = listed.filter(i => "value" in i)
  assert.deepEqual(
    named.map(i => i.name),
    ["1. NapCat", "2. RustBot1"],
  )
  assert.match(named[0].description, /内置协议: Milky/)
  assert.match(named[1].description, /Rust 插件: my-rust-bot/)

  const mgrTui = new ProjectManagerTui(getLogger("MGR-RUST"), instDir, tui.plugin_paths)
  selectQueue.push("command", "logger", "DEBUG", "back")
  inputQueue.push("#", "|")
  await mgrTui.setting()

  const editedCfg = YAML.parse(await fs.readFile(path.join(instDir, "config.yml"), "utf8"))
  assert.deepEqual(editedCfg.command, { prefix: "#", split: "|" })
  assert.equal(editedCfg.logger.level, "DEBUG")

  prompts.confirm = async () => true
  assert.equal(await tui.deletePlugin(ProjectRegistry.getPluginInfo("my-rust-bot")), true)
  assert.equal(ProjectRegistry.getPluginInfo("my-rust-bot"), undefined)
})

const RS_TEMPLATE_BIN = process.env.PHILIA_RS_TEMPLATE_BIN
const HAS_RS_TEMPLATE_BIN = Boolean(RS_TEMPLATE_BIN && fss.existsSync(RS_TEMPLATE_BIN))

test(
  "Cross-TS/RS E2E: RustBinaryProject runs compiled philia-rs-app-template binary against TypeScript Philia Impl Server (WebSocket, TCP Socket & unix:// UDS)",
  { skip: !HAS_RS_TEMPLATE_BIN, timeout: 25000 },
  async t => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "philia-cross-rs-e2e-"))
    t.after(async () => {
      await fs.rm(tmpRoot, { recursive: true, force: true })
      await ProjectRegistry.refreshPlugins()
    })

    const pluginDir = path.join(tmpRoot, "plugins", "rs-template")
    await fs.mkdir(path.join(pluginDir, "bin"), { recursive: true })
    const targetBin = path.join(pluginDir, "bin", "philia-rs-app-template")
    await fs.copyFile(RS_TEMPLATE_BIN, targetBin)
    await fs.chmod(targetBin, 0o755)

    const [discovered] = await ProjectRegistry.refreshPlugins([path.join(tmpRoot, "plugins")])
    assert.ok(discovered)
    assert.equal(discovered.runtime, "rust")
    assert.equal(discovered.built, true)

    const modes =
      process.platform === "win32" ? ["ws", "tcp"] : ["ws", "tcp", "unix"]

    for (const mode of modes) {
      const rpcPort = mode === "unix" ? 0 : await getFreePort()
      const sockFile = path.join(tmpRoot, "impl-fs.sock")
      let connectedClient = null
      const { promise: subscribed, resolve: markSubscribed } = Promise.withResolvers()
      let replyWaiter = null

      const rpcType = mode === "ws" ? "WebSocket" : "Socket"
      const serverPath =
        mode === "ws"
          ? rpcPort
          : mode === "tcp"
            ? `tcp://127.0.0.1:${rpcPort}`
            : `unix://${sockFile}`
      const clientPath =
        mode === "ws"
          ? `ws://127.0.0.1:${rpcPort}`
          : mode === "tcp"
            ? `tcp://127.0.0.1:${rpcPort}`
            : `file://${sockFile}`

      const impl = new Philia.Project(
        {
          name: "Philia",
          type: rpcType,
          role: "Server",
          path: serverPath,
          opts: {
            connected_fn: cli => {
              connectedClient = cli
            },
          },
        },
        {
          getSelfInfo: () => ({ id: "bot-ts-host", name: "TsHostBot" }),
          receiveEvent: ({ event }) => {
            const list = Array.isArray(event) ? event : [event]
            markSubscribed(list)
            return list
          },
          sendMsg: params => {
            if (replyWaiter) {
              const fn = replyWaiter
              replyWaiter = null
              fn(params)
            }
            return { id: "msg-1", time: 1755404533 }
          },
        },
      )

      const projectDir = path.join(tmpRoot, "Project", "App", `RsE2E_${mode}`)
      await fs.mkdir(projectDir, { recursive: true })
      const appCfg = {
        id: "01JSRP00000000000000000888",
        name: "rs-template",
        command: { prefix: "/", split: " " },
        philia: {
          name: "Philia",
          type: rpcType,
          role: "Client",
          path: [clientPath],
        },
        manager: {
          philia: {
            name: "Manager",
            type: "Socket",
            role: "Server",
            path: path.join(projectDir, "Manager"),
          },
        },
      }
      await fs.writeFile(path.join(projectDir, "config.yml"), YAML.stringify(appCfg), "utf8")

      const BoundRustClass = (await ProjectRegistry.app["rs-template"]()).Project
      const cwd = process.cwd()
      process.chdir(projectDir)

      const rsApp = new BoundRustClass(appCfg)
      const manager = new Manager(rsApp, appCfg.manager)

      try {
        await impl.start()
        try {
          await manager.start()
          try {
            const subs = await subscribed
            assert.equal(subs.length, 3)
            assert.ok(connectedClient)

            const implApi = createAPI(connectedClient)
            const p1 = new Promise(resolve => {
              replyWaiter = resolve
            })
            await implApi.handle({
              id: `ev-${mode}`,
              type: "message",
              scene: "group",
              time: 1755404533,
              user: { id: "u100", name: "Alice", card: "AliceCard" },
              group: { id: "g200", name: "CrossLangGroup" },
              message: [{ type: "text", data: `/复读 ${mode}跨语言协议测试通过` }],
              summary: `/复读 ${mode}跨语言协议测试通过`,
            })
            const r1 = await p1
            assert.equal(r1.scene, "group")
            assert.equal(r1.id, "g200")
            assert.deepEqual(r1.data, [{ type: "text", data: `${mode}跨语言协议测试通过` }])
          } finally {
            await manager.stop()
          }
        } finally {
          await impl.stop()
        }
      } finally {
        process.chdir(cwd)
      }
    }
  },
)

test("Cargo.toml takes precedence over lib/app.js bridge shim, supports role/default-run, and passes PHILIA_MANAGER_HOSTED & PHILIA_CONFIG", async t => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "philia-rs-parity-"))
  t.after(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true })
    await ProjectRegistry.refreshPlugins()
  })

  const pluginDir = path.join(tmpRoot, "plugins", "shim-rs-plugin")
  await fs.mkdir(path.join(pluginDir, "lib"), { recursive: true })
  await fs.mkdir(path.join(pluginDir, "target", "release"), { recursive: true })

  await fs.writeFile(path.join(pluginDir, "lib", "app.js"), "export class Project {}\n", "utf8")
  await fs.writeFile(
    path.join(pluginDir, "Cargo.toml"),
    `[package]
name = "shim-rs-crate"
version = "0.1.0"
default-run = "shim_rs_bin"

[package.metadata.philia]
role = "both"
description = "Rust plugin with JS bridge shim"
`,
    "utf8",
  )

  const binFile = path.join(
    pluginDir,
    "target",
    "release",
    process.platform === "win32" ? "shim_rs_bin.cmd" : "shim_rs_bin",
  )
  if (process.platform === "win32") {
    await fs.writeFile(binFile, "@echo off\r\necho shim_rs_bin 0.1.0\r\n", "utf8")
  } else {
    await fs.writeFile(
      binFile,
      `#!/usr/bin/env node
const fs = require("node:fs")
const path = require("node:path")
const args = process.argv.slice(2)
if (args[0] === "--version") {
  console.log("shim_rs_bin 0.1.0")
  process.exit(0)
}
fs.writeFileSync(
  path.join(process.cwd(), "spawn-probe.json"),
  JSON.stringify({
    args,
    hosted: process.env.PHILIA_MANAGER_HOSTED,
    config: process.env.PHILIA_CONFIG,
  }),
)
process.on("SIGINT", () => process.exit(0))
process.on("SIGTERM", () => process.exit(0))
setInterval(() => {}, 1000)
`,
      { mode: 0o755 },
    )
  }

  const list = await ProjectRegistry.refreshPlugins([path.join(tmpRoot, "plugins")])
  assert.equal(list.length, 1)
  const info = ProjectRegistry.getPluginInfo("shim-rs-plugin")
  assert.ok(info)
  assert.equal(info.runtime, "rust")
  assert.equal(info.built, true)
  assert.deepEqual(info.kinds, ["app", "impl"])
  assert.equal(info.description, "Rust plugin with JS bridge shim")
  assert.equal(ProjectRegistry.getPluginInfo("shim-rs-crate")?.name, "shim-rs-plugin")
  assert.equal(ProjectRegistry.getPluginInfo("shim_rs_bin")?.name, "shim-rs-plugin")

  assert.equal(
    ProjectRegistry.resolveProjectKey({ name: "MyBotInstance", plugin: "shim-rs-plugin" }),
    "shim-rs-plugin",
  )
  assert.equal(ProjectRegistry.resolveProjectKey({ name: "Milky" }), "Milky")

  assert.deepEqual(
    ProjectRegistry.splitCommandArgs('cargo build --features "a b" \'C:\\Program Files\\tool\''),
    ["cargo", "build", "--features", "a b", "C:\\Program Files\\tool"],
  )
  assert.equal(ProjectRegistry.resolvePlatformCommand("pnpm", "win32"), "pnpm.cmd")
  assert.equal(ProjectRegistry.resolvePlatformCommand("code", "win32"), "code.cmd")
  assert.equal(ProjectRegistry.resolvePlatformCommand("cargo", "win32"), "cargo")
  assert.equal(ProjectRegistry.resolvePlatformCommand("pnpm", "linux"), "pnpm")

  const normUnix = ProjectRegistry.normalizeSocketClientPaths({
    type: "Socket",
    role: "Client",
    path: ["unix:///tmp/philia.sock", "\\\\?\\pipe\\WinPipe", "C:\\Bot\\Philia"],
  })
  assert.deepEqual(normUnix.path, [
    "unix:///tmp/philia.sock",
    "\\\\?\\pipe\\WinPipe",
    "C:\\Bot\\Philia",
  ])

  if (process.platform !== "win32") {
    const projectDir = path.join(tmpRoot, "Project", "App", "RsHostedInst")
    await fs.mkdir(projectDir, { recursive: true })
    const cfgPath = path.join(projectDir, "config.yml")
    const cfg = {
      id: "01JSRP00000000000000000123",
      name: "RsHostedInst",
      plugin: "shim-rs-plugin",
      command: { prefix: "/", split: " " },
      philia: { type: "WebSocket", role: "Client", path: ["ws://127.0.0.1:25399"] },
    }
    await fs.writeFile(cfgPath, YAML.stringify(cfg), "utf8")

    const tui = new ProjectTui(getLogger("TUI-PLUGIN-KEY"))
    tui.impl_path = path.join(tmpRoot, "Project", "Impl")
    tui.app_path = path.join(tmpRoot, "Project", "App")
    tui.plugin_paths = [path.join(tmpRoot, "plugins")]
    const items = (await tui.list()).filter(i => "value" in i)
    assert.equal(items.length, 1)
    assert.match(items[0].description, /Rust 插件: shim-rs-plugin/)

    const BoundClass = (await ProjectRegistry.app["shim-rs-plugin"]()).Project
    const cwd = process.cwd()
    process.chdir(projectDir)
    t.after(() => process.chdir(cwd))

    const proj = new BoundClass(structuredClone(cfg))
    proj.startupCheckMs = 80
    await proj.start()
    try {
      const probe = JSON.parse(await fs.readFile(path.join(projectDir, "spawn-probe.json"), "utf8"))
      assert.deepEqual(probe.args, ["run"])
      assert.equal(probe.hosted, "1")
      assert.equal(probe.config, cfgPath)
    } finally {
      await proj.stop()
    }
  }
})
