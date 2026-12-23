import assert from "node:assert/strict"
import { test } from "node:test"
import Handle from "../../../lib/protocol/oicq/event/handle.js"

function setup() {
  const emitted = []
  const requests = []
  const client = {
    api: { setRequest: async value => requests.push(value) },
    pickFriend: id => ({ id, kind: "friend" }),
    pickGroup: id => ({ id, kind: "group" }),
    em: (name, data) => emitted.push({ name, data }),
  }
  return { handle: new Handle(client), emitted, requests }
}

test("OICQ subscribes to existing Philia request and notice scenes", () => {
  const handles = Handle.event.map(event => event.handle)
  assert.deepEqual(handles, [
    "message.user",
    "message.group",
    "request.user_add",
    "request.group_add",
    "request.group_invite",
    "notice.user_message_recall",
    "notice.group_message_recall",
    "notice.user_poke",
    "notice.group_poke",
    "notice.group_member_add",
    "notice.group_member_del",
  ])
})

test("OICQ converts a Philia friend request and preserves approval", async () => {
  const { handle, emitted, requests } = setup()
  await handle["request.user_add"]({
    id: "request-1",
    type: "request",
    scene: "user_add",
    time: 10,
    user: { id: "123", name: "Alice" },
    state: "pending",
    reason: "hello",
    raw: { seq: 7 },
  })
  assert.equal(emitted[0].name, "request.friend.add")
  assert.equal(emitted[0].data.user_id, "123")
  assert.equal(emitted[0].data.comment, "hello")
  await emitted[0].data.approve()
  assert.deepEqual(requests, [{ id: "request-1", result: true }])
})

test("OICQ converts existing Philia recall scenes", async () => {
  const { handle, emitted } = setup()
  await handle["notice.user_message_recall"]({
    id: "notice-1",
    type: "notice",
    scene: "user_message_recall",
    time: 11,
    user: { id: "123", name: "Alice" },
    message_id: "message-1",
    raw: { seq: 8, rand: 9 },
  })
  await handle["notice.group_message_recall"]({
    id: "notice-2",
    type: "notice",
    scene: "group_message_recall",
    time: 12,
    user: { id: "456", name: "Bob" },
    group: { id: "789", name: "Group" },
    message_id: "message-2",
    target: { id: "123", name: "Alice" },
    raw: { seq: 10, rand: 11 },
  })
  assert.equal(emitted[0].name, "notice.friend.recall")
  assert.equal(emitted[0].data.message_id, "message-1")
  assert.equal(emitted[1].name, "notice.group.recall")
  assert.equal(emitted[1].data.group_id, "789")
  assert.equal(emitted[1].data.user_id, "123")
})

test("OICQ converts Philia poke and group member notices", async () => {
  const { handle, emitted } = setup()
  await handle["notice.user_poke"]({
    id: "notice-3",
    type: "notice",
    scene: "user_poke",
    time: 13,
    user: { id: "123", name: "Alice" },
    raw: { action: "poke" },
  })
  await handle["notice.group_member_del"]({
    id: "notice-4",
    type: "notice",
    scene: "group_member_del",
    time: 14,
    user: { id: "123", name: "Alice", card: "Alice" },
    group: { id: "789", name: "Group" },
    operator: { id: "456", name: "Bob", card: "Bob" },
  })
  assert.equal(emitted[0].name, "notice.friend.poke")
  assert.equal(emitted[0].data.action, "poke")
  assert.equal(emitted[1].name, "notice.group.decrease")
  assert.equal(emitted[1].data.operator_id, "456")
})

test("OICQ converts group requests, invites, group poke, member add, and private messages", async () => {
  const { handle, emitted, requests } = setup()
  handle.client.uin = "10000"
  handle.client.logger = { info() {} }

  await handle["message.user"]({
    id: "pm-1",
    type: "message",
    scene: "user",
    time: 1,
    user: { id: "123", name: "Alice" },
    message: [{ type: "text", data: "hi" }],
    summary: "hi",
  })
  assert.equal(emitted.at(-1).name, "message.private.friend")

  await handle["request.group_add"]({
    id: "req-add",
    type: "request",
    scene: "group_add",
    time: 2,
    user: { id: "123", name: "Alice" },
    group: { id: "789", name: "Group" },
    state: "pending",
    reason: "join",
    raw: { seq: 5 },
  })
  assert.equal(emitted.at(-1).name, "request.group.add")
  await emitted.at(-1).data.approve(false)

  await handle["request.group_invite"]({
    id: "req-inv",
    type: "request",
    scene: "group_invite",
    time: 3,
    user: { id: "123", name: "Alice" },
    group: { id: "789", name: "Group" },
    state: "pending",
    raw: { seq: 6 },
  })
  assert.equal(emitted.at(-1).name, "request.group.invite")
  await emitted.at(-1).data.approve(true)
  assert.deepEqual(requests, [
    { id: "req-add", result: false },
    { id: "req-inv", result: true },
  ])

  await handle["notice.group_poke"]({
    id: "np-1",
    type: "notice",
    scene: "group_poke",
    time: 4,
    user: { id: "123", name: "Alice", card: "Alice" },
    target: { id: "456", name: "Bob", card: "Bob" },
    group: { id: "789", name: "Group" },
    raw: { action: "poke", suffix: "!" },
  })
  assert.equal(emitted.at(-1).name, "notice.group.poke")
  assert.equal(emitted.at(-1).data.target_id, "456")

  await handle["notice.group_member_add"]({
    id: "nma-1",
    type: "notice",
    scene: "group_member_add",
    time: 5,
    user: { id: "123", name: "Alice", card: "Alice" },
    group: { id: "789", name: "Group" },
  })
  assert.equal(emitted.at(-1).name, "notice.group.increase")
  assert.equal(emitted.at(-1).data.nickname, "Alice")
})
