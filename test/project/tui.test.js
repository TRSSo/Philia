import assert from "node:assert/strict"
import fs from "node:fs/promises"
import { registerHooks } from "node:module"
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

globalThis.__philiaProjectTui = {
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
        url: "data:text/javascript,export const select = (...a) => globalThis.__philiaProjectTui.select(...a); export const confirm = (...a) => globalThis.__philiaProjectTui.confirm(...a); export const input = (...a) => globalThis.__philiaProjectTui.input(...a); export const number = (...a) => globalThis.__philiaProjectTui.number(...a); export const checkbox = (...a) => globalThis.__philiaProjectTui.checkbox(...a); export const Separator = globalThis.__philiaProjectTui.Separator;",
        shortCircuit: true,
      }
    }
    return nextResolve(specifier, context)
  },
})

const { getLogger } = await import("../../lib/logger/index.js")
const { Project: AppPluginProject } = await import("../../lib/plugin/app.js")
const { default: ProjectManagerTui } = await import("../../lib/project/manager/tui.js")
const ManagerType = await import("../../lib/project/manager/type.js")
const { Project: OneBotAppProject } = await import("../../lib/project/project/app/OneBotv11.js")
const { Project: MilkyImplProject } = await import("../../lib/project/project/impl/Milky.js")
const { Project: OneBotImplProject } = await import("../../lib/project/project/impl/OneBotv11.js")
const Philia = await import("../../lib/project/project/philia.js")
const { default: ProjectTui } = await import("../../lib/project/tui.js")

const { getProjectDir } = await import("../../lib/util/index.js")

test("Philia.Project.getClientProject ignores configs missing philia section", async t => {
  const implDir = getProjectDir("Impl")
  const tag = `scan-${process.pid}-${Date.now()}`
  const validName = `${tag}-valid`
  const emptyName = `${tag}-empty`
  const wsName = `${tag}-ws`
  await fs.mkdir(path.join(implDir, validName), { recursive: true })
  await fs.mkdir(path.join(implDir, emptyName), { recursive: true })
  await fs.mkdir(path.join(implDir, wsName), { recursive: true })
  t.after(async () => {
    await fs.rm(path.join(implDir, validName), { recursive: true, force: true })
    await fs.rm(path.join(implDir, emptyName), { recursive: true, force: true })
    await fs.rm(path.join(implDir, wsName), { recursive: true, force: true })
  })
  await fs.writeFile(
    path.join(implDir, validName, "config.yml"),
    YAML.stringify({ philia: { name: "Philia", type: "Socket", role: "Server" } }),
  )
  await fs.writeFile(
    path.join(implDir, emptyName, "config.yml"),
    YAML.stringify({ name: "NoPhilia" }),
  )
  await fs.writeFile(
    path.join(implDir, wsName, "config.yml"),
    YAML.stringify({ philia: { name: "Philia", type: "WebSocket", role: "Server", path: 3000 } }),
  )

  const list = await Philia.Project.getClientProject("Impl")
  assert.ok(list.some(([p, n]) => p === path.join("Impl", validName) && n === validName))
  assert.ok(!list.some(([, n]) => n === emptyName || n === wsName))
})

test("Philia createConfig trims custom Socket and WebSocket addresses and passes verifyConfig", async () => {
  prompts.select = async opts => {
    if (opts.message.includes("协议类型")) return "Socket"
    return "Client"
  }
  prompts.checkbox = async opts => [opts.choices[opts.choices.length - 1].value]
  prompts.input = async () => " tcp://127.0.0.1:2536 , /tmp/test.sock , "
  const socketCfg = await Philia.Project.createConfig("App")
  assert.deepEqual(socketCfg.path, ["tcp://127.0.0.1:2536", "file:///tmp/test.sock"])
  assert.doesNotThrow(() => new Philia.Project(socketCfg))

  prompts.select = async opts => {
    if (opts.message.includes("协议类型")) return "WebSocket"
    return "Client"
  }
  prompts.input = async () => " ws://127.0.0.1:2536 , ws://127.0.0.1:2537 , "
  const wsClientCfg = await Philia.Project.createConfig("Impl")
  assert.deepEqual(wsClientCfg.path, ["ws://127.0.0.1:2536", "ws://127.0.0.1:2537"])
  assert.doesNotThrow(() => new Philia.Project(wsClientCfg))

  prompts.select = async opts => {
    if (opts.message.includes("协议类型")) return "WebSocket"
    return "Server"
  }
  prompts.number = async () => 2538
  const wsServerCfg = await Philia.Project.createConfig("Impl")
  assert.equal(wsServerCfg.path, 2538)
  assert.doesNotThrow(() => new Philia.Project(wsServerCfg))
})

test("Milky and OneBotv11 createConfig outputs pass verifyConfig", async () => {
  prompts.select = async opts => {
    if (opts.message.includes("OneBotv11")) return "ws-reverse"
    if (opts.message.includes("协议类型")) return "WebSocket"
    return "Server"
  }
  prompts.input = async () => "http://127.0.0.1:3000"
  prompts.number = async () => 3001

  const milkyCfg = await MilkyImplProject.createConfig("Milky")
  assert.doesNotThrow(() => {
    const p = new MilkyImplProject(milkyCfg)
    p.verifyConfig()
    p.verifyPhiliaConfig()
  })

  const onebotAppRevCfg = await OneBotAppProject.createConfig("OneBotv11")
  assert.equal(onebotAppRevCfg.server.type, "ws-reverse")
  assert.equal(typeof onebotAppRevCfg.server.path, "string")
  assert.doesNotThrow(() => {
    const p = new OneBotAppProject(onebotAppRevCfg)
    p.verifyConfig()
    p.verifyPhiliaConfig()
  })

  prompts.select = async opts => {
    if (opts.message.includes("OneBotv11")) return "ws"
    if (opts.message.includes("协议类型")) return "WebSocket"
    return "Server"
  }
  prompts.input = async () => "ws://127.0.0.1:3002"
  prompts.number = async () => 2536
  const onebotAppWsCfg = await OneBotAppProject.createConfig("OneBotv11")
  assert.equal(onebotAppWsCfg.server.type, "ws")
  assert.equal(onebotAppWsCfg.server.path, 2536)
  assert.doesNotThrow(() => {
    const p = new OneBotAppProject(onebotAppWsCfg)
    p.verifyConfig()
    p.verifyPhiliaConfig()
  })

  const onebotImplCfg = await OneBotImplProject.createConfig("OneBotv11")
  assert.doesNotThrow(() => {
    const p = new OneBotImplProject(onebotImplCfg)
    p.verifyConfig()
    p.verifyPhiliaConfig()
  })
})

test("AppPluginProject.verifyConfig reports error when command config is missing", () => {
  assert.throws(
    () =>
      new AppPluginProject(
        {
          id: "p1",
          name: "P1",
          philia: { name: "Philia", type: "Socket", role: "Server", path: "/tmp/unused.sock" },
        },
        [],
      ),
    /命令插件配置必须为字符串/,
  )
})

test("OneBotv11 app project handles getSelfInfo failure in connected callback", async () => {
  const project = new OneBotAppProject({
    id: "ob-err",
    name: "OBErr",
    server: { type: "ws", path: 3005 },
    philia: { name: "Philia", type: "Socket", role: "Server", path: "/tmp/ob-err.sock" },
  })
  const ready = Promise.withResolvers()
  project.ready = ready
  const failingClient = {
    request: async () => {
      throw Error("self info failed")
    },
  }
  await project.connected(failingClient)
  await assert.rejects(ready.promise, /self info failed/)
  assert.equal(project.active, undefined)
})

test("ProjectTui.list numbers impl and app entries sequentially without counting separators", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-tui-list-"))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const tui = new ProjectTui(getLogger("TUI"))
  tui.impl_path = path.join(dir, "Impl")
  tui.app_path = path.join(dir, "App")
  await fs.mkdir(path.join(tui.impl_path, "implA"), { recursive: true })
  await fs.mkdir(path.join(tui.app_path, "appA"), { recursive: true })

  const items = await tui.list()
  const named = items.filter(i => "value" in i).map(i => i.name)
  assert.deepEqual(named, ["1. implA", "2. appA"])
})

test("ProjectManagerTui formats logs, handles notices, and cleans up followLog listeners", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-mgr-tui-"))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const tui = new ProjectManagerTui(getLogger("MGR-TUI"), dir)

  const printed = []
  const origWrite = process.stdout.write
  process.stdout.write = chunk => {
    printed.push(String(chunk))
    return true
  }
  t.after(() => {
    process.stdout.write = origWrite
  })

  const line = tui.printLog({
    name: "Test",
    time: Date.UTC(2026, 0, 1, 12, 0, 0),
    level: ManagerType.LoggerLevel.INFO,
    data: ["hello", "world"],
  })
  assert.ok(line.includes("INFO"))
  assert.ok(line.includes("Test hello world"))

  let unfollowCalls = 0
  let followCalls = 0
  tui.api = {
    countNotice: async () => 1,
    listNotice: async () => [{ id: "n1", name: "Code", desc: "Enter code", input: true }],
    handleNotice: async ({ id, data }) => `${id}:${data}`,
    getLog: async () => [
      {
        name: "Test",
        time: 1000,
        level: ManagerType.LoggerLevel.INFO,
        data: ["entry"],
      },
    ],
    followLog: async () => {
      followCalls++
    },
    unfollowLog: async () => {
      unfollowCalls++
      throw Error("already closed")
    },
  }

  const notice = await tui.checkNotice()
  assert.equal(notice.id, "n1")

  prompts.select = async () => "back"
  assert.equal(await tui.handleNotice(notice), false)

  const last = await tui.getLog({ level: ManagerType.LoggerLevel.INFO })
  assert.equal(last.time, 1000)

  prompts.select = async () => "back"
  prompts.confirm = async () => true
  tui.api.countNotice = async () => 0
  tui.api.listNotice = async () => []
  await tui.followLog(ManagerType.LoggerLevel.INFO)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(followCalls, 1)
  assert.equal(unfollowCalls, 1)
  assert.equal(tui.client.handle.map.has("newNotice"), false)
  assert.equal(tui.client.handle.map.has("receiveLog"), false)
  assert.equal(tui.back(), false)
})

test("ProjectManagerTui.delete removes project directory only when confirmed", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-mgr-del-"))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const tui = new ProjectManagerTui(getLogger("MGR-DEL"), dir)

  prompts.confirm = async () => false
  assert.equal(await tui.delete(), undefined)
  assert.ok(await fs.stat(dir))

  prompts.confirm = async () => true
  assert.equal(await tui.delete(), false)
  assert.equal(await fs.stat(dir).catch(() => null), null)
})
