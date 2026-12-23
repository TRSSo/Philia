import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { Client as SocketClient } from "../../lib/connect/socket/index.js"
import createManagerAPI from "../../lib/project/manager/api.js"
import * as Common from "../../lib/project/project/common.js"
import * as ProjectRegistry from "../../lib/project/project/index.js"
import { createAPI } from "../../lib/protocol/common/index.js"

const createDummyProject = sockPath => {
  class DummyProject extends Common.Project {
    verifyConfig() {}
    async start() {}
    async stop() {}
  }
  return new DummyProject({
    id: "api-test",
    name: "ApiTest",
    philia: {
      name: "Philia",
      type: "Socket",
      role: "Server",
      path: `${sockPath}.unused`,
    },
    manager: {
      logger: { max_lines: 10 },
      philia: {
        name: "Philia",
        type: "Socket",
        role: "Server",
        path: sockPath,
      },
    },
  })
}

test("ManagerAPI exposes log and notice operations over Unix socket RPC", async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-mgr-api-"))
  const sockPath = path.join(tmpDir, "mgr.sock")
  const project = createDummyProject(sockPath)
  await project.manager.start()

  const received = []
  const client = new SocketClient(project.logger, {
    receiveLog: event => {
      received.push(event)
    },
  })
  t.after(async () => {
    await client.close().catch(() => {})
    await project.manager.stop().catch(() => {})
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  await client.connect(sockPath, 0)
  const api = createAPI(client)

  project.manager.notice.set("Test", "desc", data => `handled:${data}`, true)
  assert.equal(await api.countNotice(), 1)
  const notices = await api.listNotice()
  assert.equal(notices.length, 1)
  assert.equal(await api.handleNotice({ id: notices[0].id, data: "42" }), "handled:42")
  assert.equal(await api.countNotice(), 0)

  await api.followLog({ level: 0, handle: "receiveLog" })
  project.manager.logger_manager.events.length = 0
  project.manager.logger_manager.events.push({
    name: "ApiTest",
    time: 100,
    level: 20000,
    data: ["seeded"],
  })
  const logs = await api.getLog({ level: 0 })
  assert.ok(logs.some(e => e.data[0] === "seeded"))
  project.manager.logger_manager.hook("ApiTest", { levelStr: "INFO" }, ["live"])
  await new Promise(resolve => setTimeout(resolve, 25))
  assert.ok(received.some(e => e.data[0] === "live"))
  await api.unfollowLog()
  assert.equal(project.manager.logger_manager.follows.length, 0)
})

test("ManagerAPI.stop triggers manager stop and process exit", async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-mgr-stop-"))
  const sockPath = path.join(tmpDir, "mgr.sock")
  const project = createDummyProject(sockPath)
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }))

  let stopped = 0
  project.manager.stop = async () => {
    stopped++
  }
  const origExit = process.exit
  const origSetTimeout = globalThis.setTimeout
  const timers = []
  globalThis.setTimeout = (fn, ms, ...args) => {
    const id = origSetTimeout(fn, ms, ...args)
    id.unref?.()
    timers.push(id)
    return id
  }
  const exited = Promise.withResolvers()
  process.exit = () => {
    exited.resolve()
  }
  try {
    const handlers = createManagerAPI(project.manager)
    handlers.stop()
    await exited.promise
    assert.equal(stopped, 1)
  } finally {
    process.exit = origExit
    globalThis.setTimeout = origSetTimeout
    for (const id of timers) clearTimeout(id)
  }
})

test("ManagerAPI.closeConsole destroys stdin and ends stdout/stderr", () => {
  const origStdin = process.stdin.destroy
  const origStdout = process.stdout.end
  const origStderr = process.stderr.end
  const calls = []
  process.stdin.destroy = () => calls.push("stdin")
  process.stdout.end = () => calls.push("stdout")
  process.stderr.end = () => calls.push("stderr")
  try {
    const emitter = new EventEmitter()
    const fakeManager = {
      logger_manager: { get: () => [], follow: () => {}, unfollow: () => {} },
      notice: { count: () => 0, list: () => [], handle: () => {} },
      project: { config: { name: "x" } },
      logger: emitter,
    }
    const handlers = createManagerAPI(fakeManager)
    handlers.closeConsole()
    assert.deepEqual(calls, ["stdin", "stdout", "stderr"])
  } finally {
    process.stdin.destroy = origStdin
    process.stdout.end = origStdout
    process.stderr.end = origStderr
  }
})

test("project registry exports built-in impl and app loaders", async () => {
  assert.equal(typeof ProjectRegistry.impl.Milky, "function")
  assert.equal(typeof ProjectRegistry.impl.OneBotv11, "function")
  assert.equal(typeof ProjectRegistry.app.OneBotv11, "function")

  const milky = await ProjectRegistry.impl.Milky()
  const obImpl = await ProjectRegistry.impl.OneBotv11()
  const obApp = await ProjectRegistry.app.OneBotv11()
  assert.equal(typeof milky.Project, "function")
  assert.equal(typeof obImpl.Project, "function")
  assert.equal(typeof obApp.Project, "function")
})
