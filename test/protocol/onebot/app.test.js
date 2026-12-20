import assert from "node:assert/strict"
import { test } from "node:test"
import Client from "../../../lib/protocol/onebot/v11/app/client.js"

test("OneBot application converter calls core Philia API methods directly", async () => {
  const calls = []
  const api = {
    getSelfInfo: async () => ({ id: "1", name: "Bot" }),
    getUserInfo: async args => {
      calls.push(["getUserInfo", args])
      return { id: args.id, name: "Alice" }
    },
    sendMsg: async args => {
      calls.push(["sendMsg", args])
      return { id: "2", time: 3 }
    },
    setSelfInfo: async args => {
      calls.push(["setSelfInfo", args])
    },
  }
  const ws = { readyState: 1, on() {}, send() {}, close() {} }
  const bridge = new Client(
    { info() {}, warn() {}, error() {}, trace() {} },
    { request: async (name, args) => api[name]?.(args) },
    1,
    ws,
  ).handle
  assert.deepEqual(await bridge.get_login_info(), { user_id: 1, nickname: "Bot" })
  await bridge.get_stranger_info({ user_id: 123 })
  await bridge.send_msg({ user_id: 123, message: "hello" })
  assert.equal(calls[0][1].id, "123")
  assert.equal(calls[1][0], "sendMsg")
  assert.deepEqual(calls[1][1].data, [{ type: "text", data: "hello" }])
  await bridge.set_qq_profile({ nickname: "New Bot", personal_note: "note" })
  await bridge.set_qq_avatar({ file: "https://example.test/avatar.png" })
  assert.deepEqual(calls[2], ["setSelfInfo", { data: { name: "New Bot", personal_note: "note" } }])
  assert.deepEqual(calls[3], ["setSelfInfo", { data: { avatar: "https://example.test/avatar.png" } }])
  
    () => bridge.set_qq_profile({ nickname: "Bot" }),
    /Unsupported OneBot application action/,
  )
})
