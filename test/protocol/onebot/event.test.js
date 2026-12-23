import assert from "node:assert/strict"
import { test } from "node:test"
import { EventConverter } from "../../../lib/protocol/onebot/v11/app/event.js"
import { EventConverter as ImplEventConverter } from "../../../lib/protocol/onebot/v11/impl/event.js"

function converter() {
  return new ImplEventConverter({
    handle: {
      getUserInfo: async ({ id }) => ({ id, name: "Alice" }),
      getGroupInfo: async ({ id }) => ({ id, name: "Group" }),
      getGroupMemberInfo: async ({ uid }) => ({ id: uid, name: "Member", card: "Member" }),
      _convertUserInfo: value => value,
      _convertGroupMemberInfo: (_id, value) => value,
    },
  })
}

test("OneBot friend and group recall notices become Philia events", async () => {
  const convert = converter()
  const friend = await convert.notice({
    post_type: "notice",
    notice_type: "friend_recall",
    self_id: 1,
    user_id: 2,
    message_id: 3,
    time: 4,
  })
  assert.equal(friend.scene, "user_message_recall")
  assert.equal(friend.user.id, "2")
  assert.equal(friend.message_id, "3")

  const group = await convert.notice({
    post_type: "notice",
    notice_type: "group_recall",
    self_id: 1,
    user_id: 2,
    group_id: 10,
    operator_id: 11,
    message_id: 12,
    time: 13,
  })
  assert.equal(group.scene, "group_message_recall")
  assert.equal(group.group.id, "10")
  assert.equal(group.user.id, "11")
})

test("Unsupported OneBot notice and meta events fail explicitly", async () => {
  const convert = converter()
  await assert.rejects(
    convert.notice({
      post_type: "notice",
      notice_type: "group_poke",
      self_id: 1,
      user_id: 2,
      time: 3,
    }),
    /暂不支持的 OneBot notice: group_poke/,
  )
  assert.equal(
    convert.meta_event({
      post_type: "meta_event",
      meta_event_type: "heartbeat",
      self_id: 1,
      status: { online: true, good: true },
      interval: 1000,
      time: 3,
    }),
    undefined,
  )
  assert.deepEqual(
    convert.meta_event({
      post_type: "meta_event",
      meta_event_type: "lifecycle",
      sub_type: "disable",
      self_id: 1,
      time: 4,
    }).scene,
    "bot_offline",
  )
  assert.throws(
    () =>
      convert.meta_event({
        post_type: "meta_event",
        meta_event_type: "unknown_meta",
        self_id: 1,
        time: 3,
      }),
    /暂不支持的 OneBot meta_event: unknown_meta/,
  )
})

test("Philia messages and requests convert back to OneBot events", async () => {
  const convert = new EventConverter(1)
  const message = convert.convert({
    id: "12",
    type: "message",
    scene: "user",
    time: 13,
    user: { id: "123", name: "Alice" },
    message: [{ type: "text", data: "hello" }],
    summary: "hello",
  })
  assert.equal(message.post_type, "message")
  assert.equal(message.message_type, "private")
  assert.equal(message.sender.user_id, 123)
  assert.deepEqual(message.message, [{ type: "text", data: { text: "hello" } }])

  const request = convert.convert({
    id: "request-1",
    type: "request",
    scene: "user_add",
    time: 14,
    user: { id: "123", name: "Alice" },
    state: "pending",
    reason: "hello",
  })
  assert.equal(request.post_type, "request")
  assert.equal(request.request_type, "friend")
  assert.equal(request.flag, "request-1")
})
