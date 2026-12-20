import assert from "node:assert/strict"
import { test } from "node:test"
import { APIConverter } from "../../../lib/protocol/onebot/v11/app/api.js"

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
  }
  const bridge = new APIConverter(api, 1)
  assert.deepEqual(await bridge.get_login_info(), { user_id: 1, nickname: "Bot" })
  await bridge.get_stranger_info({ user_id: 123 })
  await bridge.send_msg({ user_id: 123, message: "hello" })
  assert.equal(calls[0][1].id, "123")
  assert.equal(calls[1][0], "sendMsg")
  assert.deepEqual(calls[1][1].data, [{ type: "text", data: "hello" }])
  assert.throws(\n    () => bridge.set_qq_profile({ nickname: "Bot" }),\n    /Unsupported OneBot application action/,\n  )
})
