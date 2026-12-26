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
    trackEventSeq: () => true,
  }
  return { handle: new Handle(client), emitted, requests }
}

test("OICQ subscribes to all Philia request and notice scenes", () => {
  const handles = Handle.event.map(event => event.handle)
  assert.deepEqual(handles, [
    "message.user",
    "message.group",
    "request.user_add",
    "request.group_add",
    "request.group_invite",
    "notice.bot_offline",
    "notice.user_message_recall",
    "notice.group_message_recall",
    "notice.user_poke",
    "notice.group_poke",
    "notice.user_file_upload",
    "notice.group_file_upload",
    "notice.group_essence_message_add",
    "notice.group_essence_message_del",
    "notice.group_member_add",
    "notice.group_member_del",
    "notice.user_message_reaction_add",
    "notice.user_message_reaction_del",
    "notice.group_message_reaction_add",
    "notice.group_message_reaction_del",
    "notice.group_info",
    "notice.group_member_info",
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

test("OICQ converts bot_offline, file uploads, essence, reactions, group_info, and group_member_info notices", async () => {
  const { handle, emitted } = setup()
  handle.client.uin = "10000"

  await handle["notice.bot_offline"]({
    id: "off-1",
    type: "notice",
    scene: "bot_offline",
    time: 10,
    user: { id: "10000", name: "Bot" },
    reason: "kicked",
  })
  assert.equal(emitted.at(-1).name, "system.offline.kickoff")
  assert.equal(emitted.at(-1).data.sub_type, "kickoff")
  assert.equal(emitted.at(-1).data.reason, "kicked")

  await handle["notice.bot_offline"]({
    id: "off-2",
    type: "notice",
    scene: "bot_offline",
    time: 10,
    user: { id: "10000", name: "Bot" },
    reason: "socket hang up",
  })
  assert.equal(emitted.at(-1).name, "system.offline.network")
  assert.equal(emitted.at(-1).data.sub_type, "network")
  assert.equal(emitted.at(-1).data.reason, "socket hang up")

  await handle["notice.user_file_upload"]({
    id: "uf-1",
    type: "notice",
    scene: "user_file_upload",
    time: 11,
    user: { id: "123", name: "Alice" },
    file: { type: "file", data: "id", id: "fid-u1", name: "doc.pdf", size: 1200 },
  })
  assert.equal(emitted.at(-1).name, "notice.friend.file_upload")
  assert.equal(emitted.at(-1).data.file.fid, "fid-u1")
  assert.equal(emitted.at(-1).data.file.name, "doc.pdf")

  await handle["notice.group_file_upload"]({
    id: "gf-1",
    type: "notice",
    scene: "group_file_upload",
    time: 12,
    user: { id: "123", name: "Alice", card: "Alice" },
    group: { id: "789", name: "Group" },
    file: { type: "file", data: "id", id: "fid-g1", name: "zip.zip", size: 2048 },
  })
  assert.equal(emitted.at(-1).name, "notice.group.file_upload")
  assert.equal(emitted.at(-1).data.file.fid, "fid-g1")

  await handle["notice.group_essence_message_add"]({
    id: "ess-1",
    type: "notice",
    scene: "group_essence_message_add",
    time: 13,
    user: { id: "456", name: "Admin", card: "Admin" },
    group: { id: "789", name: "Group" },
    message_id: "m-ess",
  })
  assert.equal(emitted.at(-1).name, "notice.group.essence.add")
  assert.equal(emitted.at(-1).data.message_id, "m-ess")

  await handle["notice.group_essence_message_del"]({
    id: "ess-2",
    type: "notice",
    scene: "group_essence_message_del",
    time: 14,
    user: { id: "456", name: "Admin", card: "Admin" },
    group: { id: "789", name: "Group" },
    message_id: "m-ess",
  })
  assert.equal(emitted.at(-1).name, "notice.group.essence.delete")

  await handle["notice.user_message_reaction_add"]({
    id: "ur-1",
    type: "notice",
    scene: "user_message_reaction_add",
    time: 15,
    user: { id: "123", name: "Alice" },
    message_id: "pm-1",
    data: { type: "face", id: "14" },
  })
  assert.equal(emitted.at(-1).name, "notice.friend.reaction.add")
  assert.equal(emitted.at(-1).data.set, true)
  assert.equal(emitted.at(-1).data.id, "14")

  await handle["notice.user_message_reaction_del"]({
    id: "ur-2",
    type: "notice",
    scene: "user_message_reaction_del",
    time: 16,
    user: { id: "123", name: "Alice" },
    message_id: "pm-1",
    data: { type: "face", id: "14" },
  })
  assert.equal(emitted.at(-1).name, "notice.friend.reaction.del")
  assert.equal(emitted.at(-1).data.set, false)

  await handle["notice.group_message_reaction_add"]({
    id: "gr-1",
    type: "notice",
    scene: "group_message_reaction_add",
    time: 17,
    user: { id: "123", name: "Alice", card: "Alice" },
    group: { id: "789", name: "Group" },
    message_id: "gm-1",
    data: { type: "face", id: "76" },
  })
  assert.equal(emitted.at(-1).name, "notice.group.reaction.add")
  assert.equal(emitted.at(-1).data.set, true)

  await handle["notice.group_message_reaction_del"]({
    id: "gr-2",
    type: "notice",
    scene: "group_message_reaction_del",
    time: 18,
    user: { id: "123", name: "Alice", card: "Alice" },
    group: { id: "789", name: "Group" },
    message_id: "gm-1",
    data: { type: "face", id: "76" },
  })
  assert.equal(emitted.at(-1).name, "notice.group.reaction.del")
  assert.equal(emitted.at(-1).data.set, false)

  await handle["notice.group_info"]({
    id: "gi-1",
    type: "notice",
    scene: "group_info",
    time: 19,
    user: { id: "456", name: "Admin", card: "Admin" },
    group: { id: "789", name: "Group" },
    change: { whole_mute: true },
  })
  assert.equal(emitted.at(-1).name, "notice.group.ban")
  assert.equal(emitted.at(-1).data.duration, -1)

  await handle["notice.group_info"]({
    id: "gi-2",
    type: "notice",
    scene: "group_info",
    time: 20,
    user: { id: "456", name: "Admin", card: "Admin" },
    group: { id: "789", name: "Group" },
    change: { name: "NewName" },
  })
  assert.equal(emitted.at(-1).name, "notice.group.info")
  assert.equal(emitted.at(-1).data.change.name, "NewName")

  await handle["notice.group_member_info"]({
    id: "gmi-1",
    type: "notice",
    scene: "group_member_info",
    time: 21,
    user: { id: "456", name: "Owner", card: "Owner" },
    target: { id: "123", name: "Alice", card: "Alice" },
    group: { id: "789", name: "Group" },
    change: { role: "admin" },
  })
  assert.equal(emitted.at(-1).name, "notice.group.admin")
  assert.equal(emitted.at(-1).data.set, true)

  await handle["notice.group_member_info"]({
    id: "gmi-2",
    type: "notice",
    scene: "group_member_info",
    time: 22,
    user: { id: "456", name: "Owner", card: "Owner" },
    target: { id: "123", name: "Alice", card: "Alice" },
    group: { id: "789", name: "Group" },
    change: { role: "owner" },
  })
  assert.equal(emitted.at(-1).name, "notice.group.transfer")

  await handle["notice.group_member_info"]({
    id: "gmi-3",
    type: "notice",
    scene: "group_member_info",
    time: 23,
    user: { id: "456", name: "Admin", card: "Admin" },
    target: { id: "123", name: "Alice", card: "Alice" },
    group: { id: "789", name: "Group" },
    change: { mute_time: 600 },
  })
  assert.equal(emitted.at(-1).name, "notice.group.ban")
  assert.equal(emitted.at(-1).data.duration, 600)

  await handle["notice.group_member_info"]({
    id: "gmi-4",
    type: "notice",
    scene: "group_member_info",
    time: 24,
    user: { id: "123", name: "Alice", card: "Alice" },
    target: { id: "123", name: "Alice", card: "Alice" },
    group: { id: "789", name: "Group" },
    change: { card: "NewCard" },
  })
  assert.equal(emitted.at(-1).name, "notice.group.member_info")
  assert.equal(emitted.at(-1).data.change.card, "NewCard")
})
