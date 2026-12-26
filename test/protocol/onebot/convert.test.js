import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { WebSocket } from "ws"
import AppClient from "../../../lib/protocol/onebot/v11/app/client.js"
import { EventConverter as AppEventConverter } from "../../../lib/protocol/onebot/v11/app/event.js"
import {
  OBv11toPhilia as AppOBv11toPhilia,
  PhiliaToOBv11 as AppPhiliaToOBv11,
} from "../../../lib/protocol/onebot/v11/app/message.js"
import AppServer from "../../../lib/protocol/onebot/v11/app/server.js"
import {
  OBv11toPhilia as ImplOBv11toPhilia,
  PhiliaToOBv11 as ImplPhiliaToOBv11,
} from "../../../lib/protocol/onebot/v11/impl/message.js"

const noopLogger = { info() {}, warn() {}, error() {}, trace() {} }

function createMockImplClient() {
  const sentFiles = []
  return {
    sentFiles,
    handle: {
      getGroupMemberInfo: async ({ uid }) => ({ id: uid, name: `U${uid}`, card: `C${uid}` }),
      getUserInfo: async ({ id }) => ({ id, name: `User${id}` }),
      getForwardMsg: async ({ id }) => [
        { id: "1", message: [{ type: "text", data: `fwd:${id}` }] },
      ],
      _sendFile: async args => sentFiles.push(args),
    },
  }
}

test("impl OBv11toPhilia converts all segment types and file sources", async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-ob11-"))
  const localFile = path.join(tmpDir, "sample.bin")
  await fs.writeFile(localFile, Buffer.from("local-data"))
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }))

  const client = createMockImplClient()
  const privConv = await new ImplOBv11toPhilia(client, {
    post_type: "message",
    message_type: "private",
    sub_type: "friend",
    self_id: 1,
    user_id: 2,
    message_id: 1,
    time: 1,
    font: 0,
    raw_message: "",
    message: [
      null,
      123,
      { type: "constructor", data: {} },
      { type: "text", data: { text: "" } },
      { type: "text", data: { text: "ok" } },
      { type: "at", data: { qq: "55" } },
      { type: "at", data: { qq: "all" } },
      { type: "image", data: { file: "a.png", url: "https://example.test/a.png" } },
      { type: "image", data: { file: Buffer.from("raw-img") } },
      { type: "record", data: { file: `base64://${Buffer.from("rec").toString("base64")}` } },
      { type: "video", data: { file: "https://example.test/v.mp4" } },
      { type: "image", data: { file: `file://${localFile}` } },
      { type: "image", data: { file: path.join(tmpDir, "missing.png") } },
      { type: "forward", data: { id: "f1" } },
      { type: "reply", data: { id: "9", text: "quoted" } },
      { type: "reply", data: { id: "10" } },
      { type: "face", data: { id: "14" } },
      { type: "poke", data: { qq: "55" } },
      { type: "share", data: { url: "https://example.test", title: "t" } },
      { type: "music", data: { type: "163", id: "123" } },
      { type: "xml", data: { data: "<x/>" } },
      { type: "json", data: { data: "{}" } },
      { type: "unknown_seg", data: {} },
    ],
    sender: { user_id: 2, nickname: "A", sex: "unknown", age: 0 },
  }).convert()

  assert.equal(
    privConv.after.some(s => s.type === "mention" && s.name === "User55"),
    true,
  )
  assert.equal(
    privConv.after.some(s => s.type === "image" && s.data === "url"),
    true,
  )
  assert.equal(
    privConv.after.some(
      s => s.type === "image" && s.data === "binary" && Buffer.isBuffer(s.binary),
    ),
    true,
  )
  assert.equal(
    privConv.after.some(s => s.type === "voice" && s.data === "binary"),
    true,
  )
  assert.equal(
    privConv.after.some(s => s.type === "video" && s.data === "url"),
    true,
  )
  assert.equal(
    privConv.after.some(s => s.type === "image" && s.data === "path"),
    true,
  )
  assert.equal(
    privConv.after.some(
      s => s.type === "forward" && s.data === "nodes" && JSON.stringify(s.nodes).includes("fwd:f1"),
    ),
    true,
  )
  assert.equal(privConv.summary.includes("[回复: quoted(9)]"), true)
  assert.equal(privConv.summary.includes("[回复: 10]"), true)
  assert.equal(
    privConv.after.some(s => s.type === "extend" && s.extend === "OneBotv11.face"),
    true,
  )
  assert.equal(
    privConv.after.some(s => s.type === "extend" && s.extend === "OneBotv11.music"),
    true,
  )
})

test("impl PhiliaToOBv11 converts all segment types and guards null/prototype", async () => {
  const client = createMockImplClient()
  const conv = await new ImplPhiliaToOBv11(client, "group", "100", [
    null,
    { type: "constructor", data: {} },
    { type: "text", data: "" },
    { type: "text", data: "hi" },
    { type: "mention", data: "user", id: "5", name: "Bob" },
    { type: "mention", data: "user", id: "6", name: "" },
    { type: "mention", data: "all" },
    { type: "reply", data: "9", summary: "sum" },
    { type: "reply", data: "10" },
    { type: "extend", extend: "Other.x", data: {} },
    { type: "extend", extend: "OneBotv11.invalid", data: {} },
    { type: "extend", extend: "OneBotv11.face", data: { type: "face", data: { id: "1" } } },
    {
      type: "platform",
      mode: "include",
      list: "OneBotv11",
      data: [{ type: "text", data: { text: "p1" } }],
    },
    {
      type: "platform",
      mode: "include",
      list: "OneBotv11",
      data: { type: "text", data: { text: "p2" } },
    },
    { type: "image", data: "id", id: "img-id", name: "i.png" },
    { type: "image", data: "path", id: "stale-id", path: "/tmp/i.png", name: "i.png" },
    { type: "image", data: "binary", binary: "base64://YQ==", name: "b.png" },
    { type: "image", data: "url", url: "https://example.test/i.png", name: "u.png" },
    { type: "voice", data: "url", url: "https://example.test/v.amr", name: "v.amr" },
    { type: "video", data: "url", url: "https://example.test/v.mp4", name: "v.mp4" },
    { type: "audio", data: "url", url: "https://example.test/a.mp3", name: "a.mp3" },
    { type: "file", data: "id", id: "f-id", name: "f.bin" },
    { type: "button", data: [] },
  ]).convert()

  assert.equal(
    conv.after.some(s => s.type === "image" && s.data.file === "/tmp/i.png"),
    true,
  )
  assert.equal(
    conv.after.some(s => s.type === "image" && s.data.file === "img-id"),
    true,
  )
  assert.equal(
    conv.after.some(s => s.type === "record" && s.data.file === "https://example.test/v.amr"),
    true,
  )
  assert.equal(
    conv.after.some(s => s.type === "video" && s.data.file === "https://example.test/v.mp4"),
    true,
  )
  assert.equal(client.sentFiles.length, 2)
  assert.equal(conv.summary.includes("[回复: sum(9)]"), true)
  assert.equal(conv.summary.includes("[回复: 10]"), true)
})

test("app message converters handle all segment types and guards", () => {
  const incoming = new AppOBv11toPhilia([
    null,
    42,
    { type: "constructor", data: {} },
    { type: "text", data: { text: "" } },
    { type: "reply", data: { id: "1", text: "q" } },
    { type: "reply", data: { id: "2" } },
    { type: "image", data: { file: Buffer.from("img") } },
    { type: "image", data: { file: "base64://YQ==" } },
    { type: "record", data: { file: "file:///tmp/a.amr" } },
    { type: "video", data: { file: "vid-id" } },
    { type: "forward", data: { id: "fwd-1" } },
  ]).convert()

  assert.equal(incoming.summary.includes("[回复: q(1)]"), true)
  assert.equal(incoming.summary.includes("[回复: 2]"), true)
  assert.equal(
    incoming.after.some(s => s.type === "voice" && s.data === "path" && s.path === "/tmp/a.amr"),
    true,
  )
  assert.equal(
    incoming.after.some(s => s.type === "video" && s.data === "id" && s.id === "vid-id"),
    true,
  )
  assert.equal(
    incoming.after.some(s => s.type === "forward" && s.data === "id"),
    true,
  )

  const outgoing = new AppPhiliaToOBv11([
    null,
    { type: "constructor", data: {} },
    { type: "text", data: "" },
    { type: "mention", data: "user", id: "1", name: "A" },
    { type: "mention", data: "user", id: "2", name: "" },
    { type: "mention", data: "all" },
    { type: "reply", data: "1", summary: "s" },
    { type: "reply", data: "2" },
    { type: "extend", extend: "Other.x", data: {} },
    { type: "extend", extend: "OneBotv11.invalid", data: {} },
    { type: "platform", mode: "include", list: "Other", data: {} },
    {
      type: "platform",
      mode: "include",
      list: "OneBotv11",
      data: [{ type: "text", data: { text: "p1" } }],
    },
    {
      type: "platform",
      mode: "include",
      list: "OneBotv11",
      data: { type: "text", data: { text: "p2" } },
    },
    { type: "image", data: "id", id: "img-1", name: "i.png" },
    { type: "voice", data: "path", path: "/tmp/v.amr", name: "v.amr" },
    { type: "audio", data: "url", url: "https://example.test/a.mp3", name: "a.mp3" },
    { type: "video", data: "binary", binary: "base64://YQ==", name: "v.mp4" },
    { type: "file", data: "url", url: "https://example.test/f.bin", name: "f.bin" },
    { type: "button", data: [] },
  ]).convert()

  assert.equal(
    outgoing.after.some(s => s.type === "image" && s.data.file === "img-1"),
    true,
  )
  assert.equal(
    outgoing.after.some(s => s.type === "record" && s.data.file === "/tmp/v.amr"),
    true,
  )
  assert.equal(
    outgoing.after.some(s => s.type === "record" && s.data.file === "https://example.test/a.mp3"),
    true,
  )
  assert.equal(
    outgoing.after.some(s => s.type === "video" && s.data.file === "base64://YQ=="),
    true,
  )
  assert.equal(
    outgoing.after.some(s => s.type === "file" && s.data.file === "https://example.test/f.bin"),
    true,
  )
})

test("app APIConverter, EventConverter, Protocol, and Server edge cases", async t => {
  const calls = []
  const appApi = {
    setInfo: async args => calls.push(["setInfo", args]),
    getChatHistory: async args => {
      calls.push(["getChatHistory", args])
      return []
    },
    _sendFile: async args => calls.push(["_sendFile", args]),
    getGroupInfo: async () => {
      throw new Error("boom")
    },
  }
  const ws = {
    readyState: 1,
    on() {},
    send(data) {
      calls.push(["send", JSON.parse(data)])
    },
    close() {},
  }
  const client = new AppClient(
    noopLogger,
    { request: async (name, args) => appApi[name]?.(args) },
    10001,
    ws,
  )

  await client.handle.set_friend_remark({ user_id: 2, remark: "r" })
  await client.handle.set_group_portrait({ group_id: 3, file: "https://a/g.png" })
  await client.handle.set_group_remark({ group_id: 3, remark: "gr" })
  await assert.rejects(client.handle.send_msg({ message: "hi" }), /需要 user_id 或 group_id/)
  await client.handle.get_friend_msg_history({ user_id: 2, count: 3 })
  await client.handle.upload_private_file({ user_id: 2, file: "file:///tmp/x", name: "x" })
  await client.handle.upload_private_file({ user_id: 2, file: "fid", name: "x" })

  await client.protocol.action({ action: "get_group_info", params: { group_id: 1 }, echo: "e-err" })
  assert.equal(calls.at(-1)[1].retcode, 1400)
  client.protocol.post({ post_type: "meta_event" })

  const evConv = new AppEventConverter(1)
  assert.throws(() => evConv.convert(null), /不支持/)
  assert.throws(() => evConv.convert({ type: "constructor" }), /不支持/)
  assert.throws(
    () => evConv.notice({ type: "notice", scene: "unknown_notice", time: 1 }),
    /不支持的 Philia 通知事件/,
  )

  const server = new AppServer(noopLogger, { request: async () => undefined }, 1, 0)
  await new Promise(resolve => server.wss.once("listening", resolve))
  const { port } = server.wss.address()
  t.after(async () => {
    await server.close().catch(() => {})
  })

  const conn = new WebSocket(`ws://127.0.0.1:${port}`)
  await new Promise(resolve => conn.once("open", resolve))
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(server.clients.size, 1)
  await server.publish({
    type: "notice",
    scene: "user_message_recall",
    time: 1,
    user: { id: "2", name: "Alice" },
    message_id: "3",
  })
  await new Promise(resolve => setTimeout(resolve, 20))
  await server.close()
})
