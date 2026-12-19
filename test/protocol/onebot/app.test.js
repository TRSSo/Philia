import assert from "node:assert/strict"
import { test } from "node:test"
import { APIConverter } from "../../../lib/protocol/onebot/v11/app/api.js"

test("OneBot application bridge dispatches core actions to Philia API", async () => {
  const calls = []
  const api = {
    getSelfInfo: async () => ({ id: "1", name: "Bot" }),
    getUserInfo: async args => (calls.push(["getUserInfo", args]), { id: args.id, name: "Alice" }),
    sendMsg: async args => (calls.push(["sendMsg", args]), { id: "2", time: 3 }),
  }
  const client = { api: { get_login_info: async () => ({ user_id: 1, nickname: "Bot" }) } }
  const bridge = new APIConverter(api, client)
  assert.deepEqual(await bridge.dispatch("get_login_info"), { user_id: 1, nickname: "Bot" })
  await bridge.dispatch("get_stranger_info", { user_id: 123 })
  await bridge.dispatch("send_msg", { message_type: "private", user_id: 123, message: "hello" })
  assert.equal(calls[0][1].id, "123")
  assert.equal(calls[1][0], "sendMsg")
  assert.deepEqual(calls[1][1].data, [{ type: "text", data: "hello" }])
  await assert.rejects(bridge.dispatch("unknown_action"), /Unsupported OneBot application action/)
})
