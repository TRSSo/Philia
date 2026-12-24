import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { Convert, Impl } from "../../../lib/protocol/tty/index.js"

function makeLogger() {
  const logs = { info: [], warn: [], error: [], debug: [], trace: [], fatal: [], mark: [] }
  return {
    logs,
    info: (...args) => logs.info.push(args),
    warn: (...args) => logs.warn.push(args),
    error: (...args) => logs.error.push(args),
    debug: (...args) => logs.debug.push(args),
    trace: (...args) => logs.trace.push(args),
    fatal: (...args) => logs.fatal.push(args),
    mark: (...args) => logs.mark.push(args),
  }
}

function makeMockImpl(basePath = "") {
  const logger = makeLogger()
  const impl = {
    logger,
    path: basePath,
    self: { id: "tty", name: "终端" },
    user: { id: "tty_user", name: "终端用户" },
    group: { id: "tty_group", name: "终端" },
    event_message_map: new Map(),
    event_request_map: new Map(),
    event_handle: {
      calls: [],
      receive(event, client) {
        this.calls.push({ op: "receive", event, client })
        return Array.isArray(event) ? event : [event]
      },
      unreceive(event, client) {
        this.calls.push({ op: "unreceive", event, client })
        return []
      },
    },
  }
  impl.handle = new Convert.API(impl)
  return impl
}

test("TTY Convert.Message formats text, mention, reply, button, extend, platform, and fallback segments", async () => {
  const impl = makeMockImpl("")

  assert.equal(await new Convert.Message(impl, "hello world").convert(), "hello world")
  assert.equal(
    await new Convert.Message(impl, { type: "text", data: "single" }).convert(),
    "single",
  )

  const summary = await new Convert.Message(impl, [
    "Hi ",
    { type: "mention", data: "user", id: "u1", name: "Alice" },
    " ",
    { type: "mention", data: "user", id: "u2" },
    " ",
    { type: "mention", data: "all" },
    " ",
    { type: "reply", data: "m1", summary: "orig" },
    " ",
    { type: "reply", data: "m2" },
    " ",
    { type: "button", data: [[{ text: "OK", callback: "ok" }]] },
    " ",
    { type: "extend", extend: "custom", data: { k: 1 } },
    " ",
    { type: "platform", mode: "include", list: ["tty"], data: "TTY_ONLY" },
    { type: "platform", mode: "include", list: ["onebot"], data: "SKIP_ME" },
    " ",
    { type: "unknown_seg", data: 42 },
  ]).convert()

  assert.equal(
    summary,
    'Hi [提及: Alice(u1)] [提及: u2] [提及全体成员] [回复: orig(m1)] [回复: m2] [按钮: [[{"text":"OK","callback":"ok"}]]] [扩展消息 custom: {"k":1}] TTY_ONLY {"type":"unknown_seg","data":42}',
  )
})

test("TTY Convert.Message handles null and prototype-named segment types safely", async () => {
  const impl = makeMockImpl("")
  assert.equal(await new Convert.Message(impl, null).convert(), "null")
  const protoSummary = await new Convert.Message(impl, { type: "toString", data: "x" }).convert()
  assert.equal(protoSummary, '{"type":"toString","data":"x"}')
})

test("TTY Convert.Message handles media files without path (summary fallback)", async () => {
  const impl = makeMockImpl("")
  const summary = await new Convert.Message(impl, [
    { type: "image", name: "a.png", data: "id", id: "1" },
    { type: "voice", name: "v.amr", data: "id", id: "2", summary: "[语音摘要]" },
    { type: "video", name: "m.mp4", data: "id", id: "3" },
    { type: "audio", name: "s.mp3", data: "id", id: "4" },
    { type: "file", name: "doc.txt", data: "id", id: "5" },
  ]).convert()

  assert.equal(summary, "[图片: a.png][语音摘要][视频: m.mp4][音频: s.mp3][文件: doc.txt]")
})

test("TTY Convert.Message saves binary, base64, path, id, and url media segments into data/", async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-tty-msg-"))
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }))

  const srcFile = path.join(tmpDir, "source.txt")
  await fs.writeFile(srcFile, "from-path")

  const impl = makeMockImpl(tmpDir)
  const cacheId = await impl.handle.uploadCacheFile({ file: Buffer.from("cached-bytes") })

  const originalFetch = globalThis.fetch
  globalThis.fetch = async url => {
    assert.equal(url, "https://example.test/remote.bin")
    return new Response(Buffer.from("remote-bytes"))
  }
  t.after(() => {
    globalThis.fetch = originalFetch
  })

  const base64Seg = {
    type: "image",
    name: "b64.bin",
    data: "binary",
    binary: `base64://${Buffer.from("b64-bytes").toString("base64")}`,
  }
  const summary = await new Convert.Message(impl, [
    { type: "file", name: "raw.bin", data: "binary", binary: Buffer.from("raw-bytes") },
    base64Seg,
    { type: "file", name: "copied.txt", data: "path", path: srcFile },
    { type: "image", name: "from-id.png", data: "id", id: cacheId },
    { type: "video", name: "remote.bin", data: "url", url: "https://example.test/remote.bin" },
  ]).convert()

  assert.equal(typeof base64Seg.binary, "string")

  assert.match(summary, /\[文件: .*raw\.bin\]/)
  assert.match(summary, /\[图片: .*b64\.bin\]/)
  assert.match(summary, /\[文件: .*copied\.txt\]/)
  assert.match(summary, /\[图片: .*-/)
  assert.match(summary, /\[视频: .*remote\.bin\]/)

  const savedFiles = await fs.readdir(path.join(tmpDir, "data"))
  assert.equal(savedFiles.length, 5)
})

test("TTY Convert.API covers version, contact, send/get/del/forward/history, cache, and requests", async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-tty-api-"))
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }))

  const impl = makeMockImpl(tmpDir)
  const api = impl.handle

  const version = api.getVersion()
  assert.deepEqual(version.impl, { id: "TTY", name: "终端", version: "1" })
  assert.equal(typeof version.proto.id, "string")
  assert.equal(typeof version.proto.name, "string")
  assert.equal(typeof version.proto.version, "string")

  assert.equal(api.getSelfInfo().id, "tty")
  api.setSelfInfo({ data: { name: "新终端" } })
  assert.equal(api.getSelfInfo().name, "新终端")

  assert.deepEqual(api.getUserList(), ["tty_user", "tty"])
  assert.deepEqual(api.getGroupList(), ["tty_group"])
  assert.deepEqual(api.getGroupMemberList({ id: "tty_group" }), ["tty_user", "tty"])
  assert.equal(api.getUserInfo({ id: "tty_user" }).name, "终端用户")
  assert.equal(api.getGroupInfo({ id: "tty_group" }).name, "终端")
  assert.equal(api.getGroupMemberInfo({ id: "tty_group", uid: "tty_user" }).id, "tty_user")

  assert.throws(() => api.getUserInfo({ id: "missing" }), /未找到用户/)
  assert.throws(() => api.getGroupInfo({ id: "missing" }), /未找到群/)
  assert.throws(() => api.getGroupMemberInfo({ id: "tty_group", uid: "missing" }), /未找到群成员/)

  api.setInfo({ scene: "user", id: "tty_user", data: { remark: "备注" } })
  assert.equal(api.getUserInfo({ id: "tty_user" }).remark, "备注")
  api.setInfo({ scene: "group", id: "tty_group", data: { remark: "群备注" } })
  assert.equal(api.getGroupInfo({ id: "tty_group" }).remark, "群备注")
  api.setGroupMemberInfo({ id: "tty_group", uid: "tty_user", data: { card: "名片" } })
  assert.equal(api.getGroupMemberInfo({ id: "tty_group", uid: "tty_user" }).card, "名片")

  assert.throws(() => api.delUser({ id: "tty_user" }), /无法删除用户/)
  assert.throws(() => api.delGroup({ id: "tty_group" }), /无法删除群/)
  assert.throws(() => api.delGroupMember({ id: "tty_group", uid: "tty_user" }), /无法删除群成员/)

  const m1 = await api.sendMsg({
    scene: "user",
    id: "tty_user",
    data: [{ type: "text", data: "first" }],
  })
  const m2 = await api.sendMsg({
    scene: "group",
    id: "tty_group",
    data: [{ type: "text", data: "group-first" }],
  })
  const multi = await api.sendMultiMsg({
    scene: "user",
    id: "tty_user",
    data: [{ message: "multi-1" }, { message: "multi-2", user: { id: "tty" } }],
  })
  assert.equal(multi.length, 2)
  assert.equal(api.getMsg({ id: m1.id }).summary, "first")
  assert.equal(api.getMsg({ id: m2.id }).scene, "group")

  const fwd = await api.sendMsgForward({ scene: "group", id: "tty_group", mid: m1.id })
  assert.equal(api.getMsg({ id: fwd.id }).summary, "first")

  const userHistory = api.getChatHistory({ type: "user", id: "tty_user", count: 10 })
  assert.equal(userHistory.length, 2)
  const groupHistory = api.getChatHistory({ type: "group", id: "tty_group", count: 1 })
  assert.equal(groupHistory.length, 1)
  const msgHistory = api.getChatHistory({ type: "message", id: m1.id, newer: true })
  assert.ok(msgHistory.length >= 1)

  api.delMsg({ id: m1.id })
  assert.throws(() => api.getMsg({ id: m1.id }), /未找到消息/)
  assert.throws(() => api.delMsg({ id: m1.id }), /未找到消息/)

  const fid = await api.uploadCacheFile({ file: Buffer.from("cache-payload") })
  const fileRes = await api.getFile({ id: fid })
  assert.equal(fileRes.data, "binary")
  assert.deepEqual(fileRes.binary, Buffer.from("cache-payload"))
  await api.clearCache()
  await assert.rejects(() => api.getFile({ id: fid }))

  impl.event_request_map.set("r1", {
    id: "r1",
    type: "request",
    scene: "user_add",
    state: "pending",
  })
  impl.event_request_map.set("r2", {
    id: "r2",
    type: "request",
    scene: "group_add",
    state: "pending",
  })
  assert.equal(api.getRequestArray({ scene: "user_add" }).length, 1)
  assert.equal(api.getRequestArray({ count: 1 }).length, 1)
  await api.setRequest({ id: "r1", result: true })
  assert.equal(impl.event_request_map.get("r1").state, "accepted")
  await api.setRequest({ id: "r2", result: false })
  assert.equal(impl.event_request_map.get("r2").state, "rejected")
  await assert.rejects(() => api.setRequest({ id: "missing", result: true }), /未找到请求/)

  const sub = { type: "message", scene: "user", handle: "onMsg" }
  assert.deepEqual(api.receiveEvent({ event: sub }, "mockClient"), [sub])
  assert.deepEqual(api.receiveEvent({ event: [] }, "mockClient"), [])
  assert.deepEqual(api.unreceiveEvent({ event: sub }, "mockClient"), [])
  assert.equal(impl.event_handle.calls.length, 3)
})

test("TTY Impl starts cleanly, dispatches events to connected client, receives reply, and closes", async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-tty-impl-"))
  const logger = makeLogger()
  const impl = new Impl(logger, {
    role: "Server",
    type: "Socket",
    path: "tcp://127.0.0.1:0",
  })
  impl.path = tmpDir

  t.after(async () => {
    await impl.philia.stop()
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  await impl.start()

  const received = []
  const fakeClient = {
    open: true,
    logger,
    close: async () => {},
    async request(handle, event) {
      received.push({ handle, event })
      return impl.handle.sendMsg({
        scene: event.scene,
        id: impl.user.id,
        data: [{ type: "text", data: `reply:${event.summary}` }],
      })
    },
  }
  impl.philia.clients.add(fakeClient)
  const ttySub = { type: "message", scene: "user", handle: "onMsg" }
  assert.deepEqual(impl.handle.receiveEvent({ event: ttySub }, fakeClient), [ttySub])
  assert.deepEqual(impl.handle.receiveEvent({ event: [] }, fakeClient), [ttySub])
  assert.deepEqual(impl.handle.unreceiveEvent({ event: [] }, fakeClient), [ttySub])

  const incoming = {
    id: "01TTYINCOMING0000000000001",
    type: "message",
    scene: "user",
    time: Date.now() / 1e3,
    user: impl.self,
    message: [{ type: "text", data: "ping" }],
    summary: "ping",
  }
  impl.event_message_map.set(incoming.id, incoming)
  impl.event_handle.handle(incoming)

  await new Promise(resolve => setImmediate(resolve))
  await new Promise(resolve => setImmediate(resolve))

  assert.equal(received.length, 1)
  assert.equal(received[0].handle, "onMsg")
  assert.equal(received[0].event.summary, "ping")
  assert.ok(logger.logs.info.some(args => String(args[0]).includes("reply:ping")))
})
