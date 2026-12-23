import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { test } from "node:test"
import AppClient from "../../../lib/protocol/onebot/v11/app/client.js"
import { EventConverter as AppEventConverter } from "../../../lib/protocol/onebot/v11/app/event.js"
import { APIConverter as ImplAPIConverter } from "../../../lib/protocol/onebot/v11/impl/api.js"
import ImplClient from "../../../lib/protocol/onebot/v11/impl/client.js"
import { EventConverter as ImplEventConverter } from "../../../lib/protocol/onebot/v11/impl/event.js"

const noopLogger = { info() {}, warn() {}, error() {}, trace() {} }

function createMockWS(readyState = 1) {
  const emitter = new EventEmitter()
  const sent = []
  return {
    sent,
    readyState,
    on: (ev, fn) => emitter.on(ev, fn),
    once: (ev, fn) => emitter.once(ev, fn),
    off: (ev, fn) => emitter.off(ev, fn),
    emit: (ev, ...args) => emitter.emit(ev, ...args),
    send(data) {
      sent.push(JSON.parse(data))
    },
    close() {
      this.readyState = 3
      queueMicrotask(() => {
        this.onclose?.({ code: 1000, reason: "normal" })
        emitter.emit("close", 1000, "normal")
      })
    },
    terminate() {
      this.readyState = 3
      queueMicrotask(() => {
        this.onclose?.({ code: 1006, reason: "terminated" })
        emitter.emit("close", 1006, "terminated")
      })
    },
  }
}

test("App APIConverter covers all core APIs and parameter coercions", async () => {
  const calls = []
  const api = {
    getVersion: async () => ({
      impl: { id: "QQ", name: "Test", version: "1" },
      proto: { id: "philia", name: "Philia", version: "2.0" },
    }),
    getSelfInfo: async () => ({ id: "10001", name: "Bot", avatar: "https://example.test/bot.png" }),
    getUserInfo: async args => {
      calls.push(["getUserInfo", args])
      return { id: args.id, name: "Alice", remark: "ally" }
    },
    getGroupInfo: async args => {
      calls.push(["getGroupInfo", args])
      return { id: args.id, name: "DevGroup", remark: "memo" }
    },
    getGroupMemberInfo: async args => {
      calls.push(["getGroupMemberInfo", args])
      return { id: args.uid, name: "Bob", card: "B", role: "admin", title: "mod", mute_time: 60 }
    },
    setInfo: async args => calls.push(["setInfo", args]),
    setGroupMemberInfo: async args => calls.push(["setGroupMemberInfo", args]),
    delUser: async args => calls.push(["delUser", args]),
    delGroup: async args => calls.push(["delGroup", args]),
    delGroupMember: async args => calls.push(["delGroupMember", args]),
    sendMsg: async args => {
      calls.push(["sendMsg", args])
      return { id: "555", time: 100 }
    },
    getMsg: async args => {
      calls.push(["getMsg", args])
      return {
        id: args.id,
        type: "message",
        scene: "group",
        time: 1,
        user: { id: "2", name: "U", card: "C", role: "member" },
        group: { id: "3", name: "G" },
        message: [{ type: "text", data: "hi" }],
        summary: "hi",
      }
    },
    delMsg: async args => calls.push(["delMsg", args]),
    getUserArray: async () => [{ id: "2", name: "Alice" }],
    getGroupArray: async () => [{ id: "3", name: "Group" }],
    getGroupMemberArray: async () => [{ id: "2", name: "Alice", card: "A", role: "member" }],
    setRequest: async args => calls.push(["setRequest", args]),
    getFile: async args => ({ id: args.id, name: "f.bin", size: 4, binary: Buffer.from("test") }),
    clearCache: async () => calls.push(["clearCache"]),
    getChatHistory: async args => {
      calls.push(["getChatHistory", args])
      return []
    },
    _sendFile: async args => calls.push(["_sendFile", args]),
  }

  const ws = createMockWS(1)
  const client = new AppClient(
    noopLogger,
    { request: async (name, args) => api[name]?.(args) },
    10001,
    ws,
  )
  const bridge = client.handle

  assert.equal(ws.sent[0].post_type, "meta_event")
  assert.equal(ws.sent[0].meta_event_type, "lifecycle")
  assert.equal(ws.sent[0].sub_type, "connect")
  assert.equal(ws.sent[0].self_id, 10001)

  const ver = await bridge.get_version_info()
  assert.equal(ver.protocol_version, "11")
  assert.equal(ver.app_name, "philia")

  await bridge.set_group_ban({ group_id: 10, user_id: 20, duration: 120 })
  await bridge.set_group_whole_ban({ group_id: 10, enable: false })
  await bridge.set_group_admin({ group_id: 10, user_id: 20, enable: true })
  await bridge.set_group_card({ group_id: 10, user_id: 20, card: "NewCard" })
  await bridge.set_group_name({ group_id: 10, group_name: "NewName" })
  await bridge.set_group_leave({ group_id: 10, is_dismiss: true })
  await bridge.set_group_kick({ group_id: 10, user_id: 20, reject_add_request: true })
  await bridge.set_group_special_title({ group_id: 10, user_id: 20, special_title: "VIP" })
  await bridge.delete_friend({ user_id: 20 })
  await bridge.set_friend_add_request({ flag: "f1", approve: true, remark: "hi" })
  await bridge.set_group_add_request({ flag: "g1", approve: false, reason: "no" })

  assert.deepEqual(await bridge.send_private_msg({ user_id: 20, message: "p" }), {
    message_id: 555,
  })
  assert.deepEqual(await bridge.send_group_msg({ group_id: 10, message: "g" }), { message_id: 555 })
  assert.deepEqual(
    await bridge.send_msg({
      message_type: "private",
      user_id: 20,
      group_id: 10,
      message: "forced-priv",
    }),
    { message_id: 555 },
  )
  assert.equal(calls.find(c => c[0] === "sendMsg" && c[1].id === "20")[1].scene, "user")

  const file = await bridge.get_file({ file_id: "fid" })
  assert.equal(file.base64, Buffer.from("test").toString("base64"))

  await bridge.get_friend_msg_history({ user_id: 20, message_seq: 99, count: 5 })
  assert.equal(calls.at(-1)[1].type, "message")
  assert.equal(calls.at(-1)[1].id, "99")
  assert.equal(calls.at(-1)[1].count, 5)

  await bridge.get_group_msg_history({ group_id: 10, count: 3 })
  assert.equal(calls.at(-1)[1].type, "group")
  assert.equal(calls.at(-1)[1].id, "10")

  await bridge.upload_private_file({
    user_id: 20,
    file: "https://example.test/a.txt",
    name: "a.txt",
  })
  await bridge.upload_group_file({ group_id: 10, file: "base64://YQ==", name: "b.txt" })
  await bridge.clean_cache()

  assert.equal((await bridge.get_friend_list()).length, 1)
  assert.equal((await bridge.get_group_list()).length, 1)
  assert.equal((await bridge.get_group_member_list({ group_id: 10 })).length, 1)
  assert.equal((await bridge.get_msg({ message_id: 42 })).message_type, "group")
  await bridge.delete_msg({ message_id: 42 })

  assert.throws(() => bridge.send_group_forward_msg({}), /不支持/)
  assert.throws(() => bridge.send_private_forward_msg({}), /不支持/)
  assert.throws(() => bridge.get_forward_msg({}), /不支持/)
  assert.throws(() => bridge.download_file({}), /不支持/)
})

test("App protocol returns retcode 1404 for unknown/prototype actions and ignores malformed JSON", async () => {
  const ws = createMockWS(1)
  const client = new AppClient(noopLogger, { request: async () => undefined }, 1, ws)
  ws.sent.length = 0

  await client.message({ data: "{bad json" })
  await client.message({ data: "null" })
  await client.message({ data: "[1,2,3]" })
  await client.message({ data: "42" })
  assert.equal(ws.sent.length, 0)

  await client.message({ data: JSON.stringify({ action: "does_not_exist", echo: "e1" }) })
  assert.deepEqual(ws.sent.pop(), {
    status: "failed",
    retcode: 1404,
    msg: "不支持的 OneBot 应用端动作：does_not_exist",
    wording: "不支持的 OneBot 应用端动作：does_not_exist",
    data: null,
    echo: "e1",
  })

  await client.message({ data: JSON.stringify({ action: "constructor", echo: "e2" }) })
  assert.equal(ws.sent.pop().retcode, 1404)
})

test("Impl APIConverter forwards remark, sub_type, and count properly", async () => {
  const calls = []
  const fakeClient = {
    api: {
      set_friend_add_request: async args => calls.push(["set_friend_add_request", args]),
      set_group_add_request: async args => calls.push(["set_group_add_request", args]),
      get_friend_msg_history: async args => {
        calls.push(["get_friend_msg_history", args])
        return { messages: [] }
      },
      get_group_msg_history: async args => {
        calls.push(["get_group_msg_history", args])
        return { messages: [] }
      },
    },
    protocol: {
      event: {
        event_map: new Map([
          ["req-f", { id: "req-f", scene: "user_add", state: "pending" }],
          ["req-g", { id: "req-g", scene: "group_invite", state: "pending" }],
        ]),
        message: async m => m,
      },
    },
  }
  const api = new ImplAPIConverter(fakeClient)

  await api.setRequest({ id: "req-f", result: true, reason: "best friend" })
  assert.deepEqual(calls[0], [
    "set_friend_add_request",
    { flag: "req-f", approve: true, remark: "best friend" },
  ])

  await api.setRequest({ id: "req-g", result: false, reason: "busy" })
  assert.deepEqual(calls[1], [
    "set_group_add_request",
    { flag: "req-g", sub_type: "invite", approve: false, reason: "busy" },
  ])

  await api.getChatHistory({ type: "user", id: "20", count: 7 })
  assert.deepEqual(calls[2], ["get_friend_msg_history", { user_id: 20, count: 7 }])

  await api.getChatHistory({ type: "group", id: "10", count: 8 })
  assert.deepEqual(calls[3], ["get_group_msg_history", { group_id: 10, count: 8 }])
})

test("Bidirectional event conversion covers group_recall, add, and invite requests", async () => {
  const implConv = new ImplEventConverter({
    handle: {
      getUserInfo: async ({ id }) => ({ id, name: "U" }),
      getGroupInfo: async ({ id }) => ({ id, name: "G" }),
      getGroupMemberInfo: async ({ uid }) => ({ id: uid, name: "M", card: "M" }),
    },
  })

  const invite = await implConv.request({
    post_type: "request",
    request_type: "group",
    sub_type: "invite",
    self_id: 1,
    user_id: 2,
    group_id: 10,
    comment: "join us",
    flag: "inv-1",
    time: 50,
  })
  assert.equal(invite.scene, "group_invite")
  assert.equal(invite.group.id, "10")

  const appConv = new AppEventConverter(1)
  const backInvite = appConv.convert(invite)
  assert.equal(backInvite.request_type, "group")
  assert.equal(backInvite.sub_type, "invite")
  assert.equal(backInvite.group_id, 10)

  const backRecall = appConv.convert({
    type: "notice",
    scene: "group_message_recall",
    time: 60,
    user: { id: "99", name: "Admin" },
    target: { id: "22", name: "Member" },
    group: { id: "10", name: "G" },
    message_id: "333",
  })
  assert.equal(backRecall.notice_type, "group_recall")
  assert.equal(backRecall.operator_id, 99)
  assert.equal(backRecall.user_id, 22)
  assert.equal(backRecall.message_id, 333)
})

test("ImplClient rejects pending requests and clears timers on WebSocket close", async () => {
  const ws = createMockWS(1)
  const client = Object.create(ImplClient.prototype)
  client.logger = noopLogger
  client.ws = ws
  client.philia = { start: async () => {}, stop: async () => {} }
  client.cache = new Map()
  client.queue = []
  client.timeout = 60_000
  client.protocol = {
    handle(data) {
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        noopLogger.warn("未知消息", data)
        return
      }
      if ("echo" in data) {
        const entry = client.cache.get(data.echo)
        if (entry) entry.resolve(data.data)
      }
    },
  }
  client.listener()

  await client.message({ data: "null" })
  await client.message({ data: "[1,2]" })
  await client.message({ data: "{bad" })

  const pending = client.request("get_login_info", {})
  assert.equal(client.cache.size, 1)

  const assertion = assert.rejects(pending, /WebSocket 已断开/)
  await client.close()
  await assertion
  assert.equal(client.cache.size, 0)
  assert.equal(client.queue.length, 0)
})
