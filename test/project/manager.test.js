import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { Client as SocketClient } from "../../lib/connect/socket/index.js"
import { Logger, type as ManagerType, Notice } from "../../lib/project/manager/index.js"
import * as Common from "../../lib/project/project/common.js"
import { createAPI } from "../../lib/protocol/common/index.js"

const createMockClient = () => {
  const requests = []
  const client = {
    event: new EventEmitter(),
    request: async (handle, payload) => {
      requests.push({ handle, payload })
    },
  }
  return { client, requests }
}

const createDummyProject = (sockPath, overrides = {}) => {
  class DummyProject extends Common.Project {
    started = false
    startCalls = 0
    stopCalls = 0
    verifyConfig() {}
    async start() {
      this.startCalls++
      if (overrides.failStart) throw Error("simulated project start failure")
      this.started = true
    }
    async stop() {
      this.stopCalls++
      this.started = false
    }
  }
  return new DummyProject({
    id: "mgr-test",
    name: "MgrTest",
    philia: {
      name: "Philia",
      type: "Socket",
      role: "Server",
      path: `${sockPath}.unused`,
    },
    manager: {
      logger: { max_lines: overrides.maxLines ?? 5 },
      philia: {
        name: "Philia",
        type: "Socket",
        role: "Server",
        path: sockPath,
      },
    },
  })
}

test("NoticeManager sets, lists, counts, broadcasts after insert, and handles notices", async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-notice-"))
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }))
  const project = createDummyProject(path.join(tmpDir, "mgr.sock"))
  const notice = new Notice(project.manager)

  const seenCountAtNotify = []
  const mockClient = {
    event: new EventEmitter(),
    request: async name => {
      if (name === "newNotice") seenCountAtNotify.push(notice.count())
    },
  }
  project.manager.philia.clients.add(mockClient)

  assert.equal(notice.count(), 0)
  assert.deepEqual(notice.list(), [])

  let handledData
  notice.set("Action", "Do something", () => "done", false)
  notice.set(
    "Input",
    "Provide code",
    data => {
      handledData = data
      return `ok:${data}`
    },
    true,
  )

  assert.deepEqual(seenCountAtNotify, [1, 2])
  assert.equal(notice.count(), 2)

  const list = notice.list()
  assert.equal(list.length, 2)
  assert.equal(list[0].name, "Action")
  assert.equal(list[0].input, false)
  assert.equal(list[1].name, "Input")
  assert.equal(list[1].input, true)

  assert.equal(notice.handle({ id: list[0].id }, mockClient), "done")
  assert.equal(notice.count(), 1)

  assert.equal(notice.handle({ id: list[1].id, data: "1234" }, mockClient), "ok:1234")
  assert.equal(handledData, "1234")
  assert.equal(notice.count(), 0)

  assert.throws(() => notice.handle({ id: "non-existent" }, mockClient), /通知不存在/)
})

test("LoggerManager buffers with max_lines eviction, filters get(), and manages follow/unfollow", async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-logger-"))
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }))
  const project = createDummyProject(path.join(tmpDir, "mgr.sock"), { maxLines: 3 })
  const fakeLog4js = { setHook() {} }
  const loggerMgr = new Logger(project.manager, fakeLog4js)

  const { client: c1, requests: r1 } = createMockClient()
  const { client: c2, requests: r2 } = createMockClient()

  loggerMgr.follow({ level: ManagerType.LoggerLevel.WARN, handle: "onLog" }, c1)
  loggerMgr.follow({ level: ManagerType.LoggerLevel.INFO, handle: "onLog" }, c2)

  const emit = (levelStr, msg) => loggerMgr.hook("Test", { levelStr }, [msg])
  emit("DEBUG", "m1")
  emit("INFO", "m2")
  emit("WARN", "m3")
  emit("ERROR", "m4")

  assert.deepEqual(
    loggerMgr.events.map(e => e.data[0]),
    ["m2", "m3", "m4"],
  )

  assert.deepEqual(
    r1.map(x => x.payload.data[0]),
    ["m3", "m4"],
  )
  assert.deepEqual(
    r2.map(x => x.payload.data[0]),
    ["m2", "m3", "m4"],
  )

  const onlyErr = loggerMgr.get({ level: ManagerType.LoggerLevel.ERROR })
  assert.deepEqual(
    onlyErr.map(e => e.data[0]),
    ["m4"],
  )

  const lastTwo = loggerMgr.get({
    level: ManagerType.LoggerLevel.INFO,
    time: -1,
    lines: 2,
  })
  assert.deepEqual(
    lastTwo.map(e => e.data[0]),
    ["m3", "m4"],
  )

  c1.event.emit("close")
  loggerMgr.unfollow(c2)
  emit("FATAL", "m5")
  assert.equal(r1.length, 2)
  assert.equal(r2.length, 3)
})

test("Manager RPC API manages notices and logs over Philia Socket IPC", {
  timeout: 10000,
}, async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-mgr-rpc-"))
  const sockPath = path.join(tmpDir, "Manager")
  const project = createDummyProject(sockPath, { maxLines: 10 })
  const client = new SocketClient(project.logger, {})
  const api = createAPI(client)

  t.after(async () => {
    await client.close().catch(() => {})
    await project.manager.stop().catch(() => {})
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  await project.manager.start()
  assert.equal(project.started, true)

  await client.connect(sockPath, 0)
  assert.equal(client.open, true)

  const liveLogs = []
  client.handle.set("liveLog", event => liveLogs.push(event))
  await api.followLog({ level: ManagerType.LoggerLevel.INFO, handle: "liveLog" })

  const noticesSeen = []
  client.handle.set("newNotice", () => noticesSeen.push(true))

  project.manager.notice.set("Login", "Scan QR", data => `scanned:${data}`, true)
  assert.equal(await api.countNotice(), 1)
  const items = await api.listNotice()
  assert.equal(items.length, 1)
  assert.equal(items[0].name, "Login")

  const result = await api.handleNotice({ id: items[0].id, data: "ok" })
  assert.equal(result, "scanned:ok")
  assert.equal(await api.countNotice(), 0)
  assert.equal(noticesSeen.length, 1)

  project.manager.logger_manager.hook("IPC", { levelStr: "INFO" }, ["hello-ipc"])
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.ok(liveLogs.some(e => e.data[0] === "hello-ipc"))

  const fetched = await api.getLog({ level: ManagerType.LoggerLevel.INFO, time: -1, lines: 5 })
  assert.ok(fetched.some(e => e.data[0] === "hello-ipc"))

  await api.unfollowLog()
  const countBefore = liveLogs.length
  project.manager.logger_manager.hook("IPC", { levelStr: "INFO" }, ["after-unfollow"])
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(liveLogs.length, countBefore)

  await client.close()
  await project.manager.stop()
  assert.equal(project.started, false)
  await project.manager.start()
  assert.equal(project.started, true)
  await project.manager.stop()
})

test("Manager.start rolls back Philia server if project.start fails", {
  timeout: 10000,
}, async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-mgr-fail-"))
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }))
  const project = createDummyProject(path.join(tmpDir, "Manager"), { failStart: true })

  await assert.rejects(() => project.manager.start(), /simulated project start failure/)
  assert.equal(project.manager.philia.server.socket.listening, false)
  assert.equal(project.stopCalls, 1)
})
