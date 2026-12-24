import assert from "node:assert/strict"
import { test } from "node:test"
import { WebSocket } from "ws"
import { APIConverter } from "../../../lib/protocol/onebot/v11/impl/api.js"
import ImplClient from "../../../lib/protocol/onebot/v11/impl/client.js"
import { EventConverter } from "../../../lib/protocol/onebot/v11/impl/event.js"
import Protocol from "../../../lib/protocol/onebot/v11/impl/protocol.js"
import Server from "../../../lib/protocol/onebot/v11/impl/server.js"

const noopLogger = { info() {}, warn() {}, error() {}, trace() {} }

function createMockClient() {
  const calls = []
  const eventMap = new Map()
  const received = []
  const unreceived = []
  const handledEvents = []
  const api = {
    get_version_info: async () => ({
      app_name: "Lagrange",
      app_version: "1.2.3",
      app_full_name: "",
      protocol_version: "11",
    }),
    get_login_info: async () => ({ user_id: 10001, nickname: "Bot" }),
    set_qq_profile: async args => calls.push(["set_qq_profile", args]),
    set_qq_avatar: async args => calls.push(["set_qq_avatar", args]),
    get_stranger_info: async args => {
      calls.push(["get_stranger_info", args])
      return { user_id: args.user_id, nickname: `User${args.user_id}`, sex: "unknown", age: 0 }
    },
    get_group_info: async args => {
      calls.push(["get_group_info", args])
      return { group_id: args.group_id, group_name: `Group${args.group_id}`, group_memo: "memo" }
    },
    get_group_member_info: async args => {
      calls.push(["get_group_member_info", args])
      return {
        group_id: args.group_id,
        user_id: args.user_id,
        nickname: `Nick${args.user_id}`,
        card: `Card${args.user_id}`,
        role: "member",
      }
    },
    set_friend_remark: async args => calls.push(["set_friend_remark", args]),
    set_group_name: async args => calls.push(["set_group_name", args]),
    set_group_portrait: async args => calls.push(["set_group_portrait", args]),
    set_group_remark: async args => calls.push(["set_group_remark", args]),
    set_group_whole_ban: async args => calls.push(["set_group_whole_ban", args]),
    set_group_card: async args => calls.push(["set_group_card", args]),
    set_group_admin: async args => calls.push(["set_group_admin", args]),
    set_group_special_title: async args => calls.push(["set_group_special_title", args]),
    set_group_ban: async args => calls.push(["set_group_ban", args]),
    delete_friend: async args => calls.push(["delete_friend", args]),
    set_group_leave: async args => calls.push(["set_group_leave", args]),
    set_group_kick: async args => calls.push(["set_group_kick", args]),
    send_msg: async args => {
      calls.push(["send_msg", args])
      return { message_id: 901 }
    },
    send_group_forward_msg: async args => {
      calls.push(["send_group_forward_msg", args])
      return { message_id: 902, forward_id: 1 }
    },
    send_private_forward_msg: async args => {
      calls.push(["send_private_forward_msg", args])
      return { message_id: 903, forward_id: 2 }
    },
    upload_private_file: async args => calls.push(["upload_private_file", args]),
    upload_group_file: async args => calls.push(["upload_group_file", args]),
    get_msg: async args => {
      calls.push(["get_msg", args])
      if (args.message_id === 50) {
        return {
          post_type: "message",
          message_type: "private",
          sub_type: "friend",
          self_id: 10001,
          user_id: 200,
          message_id: 50,
          time: 10,
          font: 0,
          raw_message: "priv",
          message: [{ type: "text", data: { text: "priv" } }],
          sender: { user_id: 200, nickname: "Alice", sex: "unknown", age: 0 },
        }
      }
      return {
        post_type: "message",
        message_type: "group",
        sub_type: "normal",
        self_id: 10001,
        group_id: 300,
        user_id: 200,
        message_id: args.message_id,
        message_seq: 77,
        time: 11,
        font: 0,
        raw_message: "grp",
        message: [{ type: "text", data: { text: "grp" } }],
        sender: {
          user_id: 200,
          nickname: "Alice",
          card: "A",
          area: "",
          level: "",
          role: "member",
          title: "",
          sex: "unknown",
          age: 0,
        },
      }
    },
    delete_msg: async args => calls.push(["delete_msg", args]),
    get_file: async args => {
      calls.push(["get_file", args])
      return {}
    },
    get_forward_msg: async () => ({ message: [] }),
    get_friend_msg_history: async args => {
      calls.push(["get_friend_msg_history", args])
      return { messages: [] }
    },
    get_group_msg_history: async args => {
      calls.push(["get_group_msg_history", args])
      return { messages: [] }
    },
    get_friend_list: async () => [
      { user_id: 201, nickname: "F1", sex: "unknown", age: 0 },
      { user_id: 202, nickname: "F2", sex: "unknown", age: 0 },
    ],
    get_group_list: async () => [{ group_id: 301, group_name: "G1", group_memo: "" }],
    get_group_member_list: async args => {
      calls.push(["get_group_member_list", args])
      return [
        {
          group_id: args.group_id,
          user_id: 401,
          nickname: "M1",
          card: "MC1",
          role: "member",
        },
      ]
    },
    set_friend_add_request: async args => calls.push(["set_friend_add_request", args]),
    set_group_add_request: async args => calls.push(["set_group_add_request", args]),
    download_file: async args => {
      calls.push(["download_file", args])
      return { file: `/cache/${args.base64 ? "b64" : "url"}` }
    },
    clean_cache: async () => calls.push(["clean_cache"]),
  }

  const client = {
    calls,
    received,
    unreceived,
    handledEvents,
    logger: noopLogger,
    api,
    cache: new Map(),
    event_handle: {
      receive: (event, target) => {
        received.push([event, target])
        return Array.isArray(event) ? event : [event]
      },
      unreceive: (event, target) => {
        unreceived.push([event, target])
        return []
      },
      handle: event => handledEvents.push(event),
    },
  }
  client.handle = new APIConverter(client)
  client.protocol = new Protocol(client)
  client.protocol.event.event_map = eventMap
  return client
}

test("impl APIConverter covers version, profile, caches, and contact setters", async () => {
  const client = createMockClient()
  const api = client.handle

  const version = await api.getVersion()
  assert.deepEqual(version, {
    impl: { id: "QQ", name: "OneBotv11", version: "11" },
    proto: { id: "Lagrange", name: "Lagrange-1.2.3", version: "1.2.3" },
  })

  const sub = { type: "message", handle: "handle" }
  assert.deepEqual(api.receiveEvent({ event: [] }, "c1"), [])
  assert.deepEqual(api.receiveEvent({ event: sub }, "c1"), [sub])
  assert.deepEqual(api.unreceiveEvent({ event: sub }, "c1"), [])
  assert.deepEqual(client.received, [
    [[], "c1"],
    [sub, "c1"],
  ])
  assert.deepEqual(client.unreceived, [[sub, "c1"]])

  const self1 = await api.getSelfInfo()
  const self2 = await api.getSelfInfo()
  assert.equal(self1.id, "10001")
  assert.equal(self1, self2)
  const self3 = await api.getSelfInfo({ refresh: true })
  assert.notEqual(self1, self3)

  await api.setSelfInfo({ data: { name: "Bot2", personal_note: "bio", avatar: "https://a/b.png" } })
  assert.deepEqual(client.calls[0], ["set_qq_profile", { nickname: "Bot2", personal_note: "bio" }])
  assert.deepEqual(client.calls[1], ["set_qq_avatar", { file: "https://a/b.png" }])

  const u1 = await api.getUserInfo({ id: "200" })
  assert.equal(u1.name, "User200")
  assert.equal(await api.getUserInfo({ id: "200" }), u1)
  await api.getUserInfo({ id: "200", refresh: true })

  const g1 = await api.getGroupInfo({ id: "300" })
  assert.equal(g1.name, "Group300")
  assert.equal(await api.getGroupInfo({ id: "300" }), g1)
  await api.getGroupInfo({ id: "300", refresh: true })

  const m1 = await api.getGroupMemberInfo({ id: "300", uid: "400" })
  assert.equal(m1.card, "Card400")
  assert.equal(await api.getGroupMemberInfo({ id: "300", uid: "400" }), m1)
  await api.getGroupMemberInfo({ id: "300", uid: "400", refresh: true })

  await api.setInfo({ scene: "user", id: "200", data: { remark: "friend-r" } })
  await api.setInfo({
    scene: "group",
    id: "300",
    data: { name: "NewG", avatar: "https://g/a.png", remark: "group-r", whole_mute: true },
  })
  await api.setGroupMemberInfo({
    id: "300",
    uid: "400",
    data: { card: "NewC", role: "admin", title: "VIP", mute_time: 120 },
  })
  await api.delUser({ id: "200" })
  await api.delGroup({ id: "300", dismiss: false })
  await api.delGroupMember({ id: "300", uid: "400", block: true })

  assert.equal(
    client.calls.some(c => c[0] === "set_friend_remark"),
    true,
  )
  assert.equal(
    client.calls.some(c => c[0] === "set_group_name"),
    true,
  )
  assert.equal(
    client.calls.some(c => c[0] === "set_group_portrait"),
    true,
  )
  assert.equal(
    client.calls.some(c => c[0] === "set_group_remark"),
    true,
  )
  assert.equal(
    client.calls.some(c => c[0] === "set_group_whole_ban"),
    true,
  )
  assert.equal(
    client.calls.some(c => c[0] === "set_group_card"),
    true,
  )
  assert.equal(
    client.calls.some(c => c[0] === "set_group_admin"),
    true,
  )
  assert.equal(
    client.calls.some(c => c[0] === "set_group_special_title"),
    true,
  )
  assert.equal(
    client.calls.some(c => c[0] === "set_group_ban"),
    true,
  )
  assert.equal(
    client.calls.some(c => c[0] === "delete_friend"),
    true,
  )
  assert.equal(
    client.calls.some(c => c[0] === "set_group_leave"),
    true,
  )
  assert.equal(
    client.calls.some(c => c[0] === "set_group_kick"),
    true,
  )
})

test("impl APIConverter covers messaging, files, history, lists, requests, and cache", async () => {
  const client = createMockClient()
  const api = client.handle

  await assert.rejects(api.sendMsg({ scene: "user", id: "200", data: "" }), /空消息/)
  const fileOnly = await api.sendMsg({
    scene: "group",
    id: "300",
    data: { type: "file", data: "path", id: "stale-id", path: "/tmp/doc.pdf", name: "doc.pdf" },
  })
  assert.equal(fileOnly.id, "")
  assert.deepEqual(client.calls.at(-1), [
    "upload_group_file",
    { group_id: 300, file: "/tmp/doc.pdf", name: "doc.pdf" },
  ])

  const sent = await api.sendMsg({ scene: "user", id: "200", data: "hello" })
  assert.equal(sent.id, "901")

  await api._sendFile({
    scene: "user",
    id: "200",
    data: { type: "file", data: "id", id: "file-id", name: "f.bin" },
  })
  assert.deepEqual(client.calls.at(-1), [
    "upload_private_file",
    { user_id: 200, file: "file-id", name: "f.bin" },
  ])

  await api._sendFile({
    scene: "user",
    id: "200",
    data: {
      type: "file",
      data: "binary",
      id: "stale-id",
      binary: Buffer.from("abc"),
      name: "b.bin",
    },
  })
  assert.deepEqual(client.calls.at(-1), [
    "upload_private_file",
    { user_id: 200, file: "/cache/b64", name: "b.bin" },
  ])

  await api._sendFile({
    scene: "group",
    id: "300",
    data: { type: "file", data: "url", id: "stale-id", url: "https://example.test/x", name: "x" },
  })
  assert.deepEqual(client.calls.at(-1), [
    "upload_group_file",
    { group_id: 300, file: "/cache/url", name: "x" },
  ])

  const msg = await api.getMsg({ id: "50" })
  assert.equal(msg.scene, "user")
  await api.delMsg({ id: "50" })
  const fwd = await api.sendMsgForward({ scene: "group", id: "300", mid: "50" })
  assert.equal(fwd.id, "901")

  await assert.rejects(api.getFile({ id: "missing" }), /未返回可用 URL\/base64/)

  await assert.rejects(api.getChatHistory({ type: "user", id: "200", newer: true }), /暂不支持/)
  await api.getChatHistory({ type: "message", id: "50", count: 5 })
  assert.deepEqual(client.calls.at(-1), [
    "get_friend_msg_history",
    { user_id: 200, message_seq: 50, count: 5 },
  ])
  await api.getChatHistory({ type: "message", id: "60", count: 5 })
  assert.deepEqual(client.calls.at(-1), [
    "get_group_msg_history",
    { group_id: 300, message_seq: 77, count: 5 },
  ])

  assert.deepEqual(await api.getUserList({ refresh: true }), ["201", "202"])
  const userArr = await api.getUserArray({ refresh: true })
  assert.equal(userArr.length, 2)
  assert.deepEqual(await api.getUserList(), ["200", "201", "202"])
  assert.equal((await api.getUserArray()).length, 3)

  assert.deepEqual(await api.getGroupList({ refresh: true }), ["301"])
  assert.equal((await api.getGroupArray({ refresh: true })).length, 1)
  assert.deepEqual(await api.getGroupList(), ["301"])
  assert.equal((await api.getGroupArray()).length, 1)

  assert.deepEqual(await api.getGroupMemberList({ id: "301", refresh: true }), ["401"])
  assert.equal((await api.getGroupMemberArray({ id: "301", refresh: true })).length, 1)
  assert.equal((await api.getGroupMemberArray({ id: "301" })).length, 1)

  client.protocol.event.event_map.set("r1", { id: "r1", scene: "user_add", state: "pending" })
  client.protocol.event.event_map.set("r2", { id: "r2", scene: "group_add", state: "pending" })
  assert.equal(api.getRequestArray().length, 2)
  assert.equal(api.getRequestArray({ scene: "group_add" }).length, 1)
  assert.equal(api.getRequestArray({ count: 1 }).length, 1)

  await assert.rejects(api.setRequest({ id: "unknown", result: true }), /未找到请求/)
  await api.setRequest({ id: "r1", result: true })
  assert.equal(client.protocol.event.event_map.get("r1").state, "accepted")
  assert.equal("remark" in client.calls.at(-1)[1], false)

  assert.equal(await api.uploadCacheFile({ file: "base64://YQ==" }), "/cache/b64")
  assert.equal(await api.uploadCacheFile({ file: "https://example.test/f" }), "/cache/url")
  await api.clearCache()
  assert.equal(client.calls.at(-1)[0], "clean_cache")
})

test("impl Protocol and EventConverter handle echo, post, lifecycle, and guards", async () => {
  const client = createMockClient()
  const protocol = client.protocol

  protocol.handle(null)
  protocol.handle([1, 2])
  protocol.handle({ unknown: true })

  let resolved
  let rejected
  client.cache.set("ok", {
    resolve: value => {
      resolved = value
    },
    reject: err => {
      rejected = err
    },
  })
  client.cache.set("fail", {
    resolve: () => {},
    reject: err => {
      rejected = err
    },
  })
  protocol.handle({ echo: "missing", retcode: 0, data: null })
  protocol.handle({ echo: "ok", retcode: 1, data: { x: 1 } })
  assert.deepEqual(resolved, { x: 1 })
  protocol.handle({ echo: "fail", retcode: 1400, msg: "err", wording: "err" })
  assert.equal(rejected.retcode, 1400)

  await protocol.handle({
    post_type: "meta_event",
    meta_event_type: "lifecycle",
    sub_type: "enable",
    self_id: 1,
    time: 10,
  })
  assert.equal(client.handledEvents.length, 0)

  await protocol.handle({
    post_type: "meta_event",
    meta_event_type: "lifecycle",
    sub_type: "disable",
    self_id: 1,
    time: 20,
  })
  assert.equal(client.handledEvents.length, 1)
  assert.equal(client.handledEvents[0].scene, "bot_offline")
  assert.equal(client.handledEvents[0].time, 20)

  const conv = new EventConverter(client)
  assert.throws(() => conv.convert(null), /未知事件/)
  assert.throws(() => conv.convert({ post_type: "constructor" }), /未知事件/)

  const sentEvt = await conv.convert({
    post_type: "message_sent",
    message_type: "private",
    sub_type: "friend",
    self_id: 1,
    user_id: 2,
    message_id: 9,
    time: 30,
    font: 0,
    raw_message: "hi",
    message: [{ type: "text", data: { text: "hi" } }],
    sender: { user_id: 2, nickname: "A", sex: "unknown", age: 0 },
  })
  assert.equal(sentEvt.scene, "user")

  const selfRecall = await conv.notice({
    post_type: "notice",
    notice_type: "friend_recall",
    self_id: 2,
    user_id: 2,
    message_id: 9,
    time: 31,
  })
  assert.equal(selfRecall.is_self, true)
})

test("impl Server and Client handle WebSocket connection, queueing, and shutdown", async t => {
  const philiaConfig = { name: "Philia", type: "Socket", role: "Client", path: [] }
  const server = new Server(noopLogger, philiaConfig, 0)
  await new Promise(resolve => server.wss.once("listening", resolve))
  const { port } = server.wss.address()
  t.after(async () => {
    await server.close().catch(() => {})
  })

  const noHeader = new WebSocket(`ws://127.0.0.1:${port}`)
  await new Promise(resolve => noHeader.once("close", resolve))

  const ws1 = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { "x-self-id": "1001" } })
  await new Promise(resolve => ws1.once("open", resolve))
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(server.clients.has("1001"), true)

  const dup = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { "x-self-id": "1001" } })
  await new Promise(resolve => dup.once("close", resolve))

  const client = new ImplClient(noopLogger, philiaConfig, `ws://127.0.0.1:${port}`, {
    headers: { "x-self-id": "2002" },
  })
  client.timeout = 200
  const req = client.request("get_login_info", {})
  assert.equal(client.queue.length, 1)
  if (client.ws.readyState === WebSocket.CONNECTING) {
    await new Promise(resolve => client.ws.once("open", resolve))
  }
  client.ws.emit("error", new Error("ws error"))
  const reqAssertion = assert.rejects(req, /WebSocket/)
  await client.close()
  await reqAssertion
  ws1.terminate()
  await server.close()
})
