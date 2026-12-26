import assert from "node:assert/strict"
import { test } from "node:test"
import Event from "../../../lib/protocol/milky/convert/event.js"
import { MilkyToPhilia } from "../../../lib/protocol/milky/convert/message.js"
import { PhiliaToMilky } from "../../../lib/protocol/milky/convert/message.js"
import { encodeMessageID } from "../../../lib/protocol/milky/convert/common.js"
import createAPI from "../../../lib/protocol/common/api.js"
import Client from "../../../lib/protocol/milky/impl.js"

test("Milky 1.3 Markdown segments become Philia text with markdown", async () => {
  const converter = new MilkyToPhilia(
    {},
    {
      message_scene: "friend",
      peer_id: 100,
      sender_id: 100,
      message_seq: 1,
      time: 1,
      segments: [{ type: "markdown", data: { content: "**hello**" } }],
      friend: {},
    },
  )
  await converter.convert()
  assert.deepEqual(converter.after, [{ type: "text", data: "**hello**", markdown: "**hello**" }])
})

test("Philia markdown text becomes a Milky 1.3 markdown segment", async () => {
  const converter = new PhiliaToMilky({}, "user", "100", [
    { type: "text", data: "hello", markdown: "**hello**" },
  ])
  await converter.convert()
  assert.deepEqual(converter.after, [{ type: "markdown", data: { content: "**hello**" } }])
})

test("Milky 1.3 group notifications retain request semantics", async () => {
  const impl = {
    handle: {
      getGroupInfo: async ({ id }) => ({ id, name: "group" }),
      getUserInfo: async ({ id }) => ({ id, name: "user" }),
    },
  }
  const event = await new Event(impl).convert({
    time: 10,
    self_id: 1,
    event_type: "group_notification",
    data: {
      type: "join_request",
      group_id: 200,
      notification_seq: 77,
      is_filtered: false,
      initiator_id: 300,
      state: "pending",
      comment: "please approve",
    },
  })
  assert.equal(event.scene, "group_add")
  assert.equal(event.id, "1|200:77")
  assert.equal(event.reason, "please approve")
})

test("Milky 1.3 added notice events are accepted", async () => {
  const converter = new Event({ handle: {} })
  const disband = await converter.convert({
    time: 10,
    self_id: 1,
    event_type: "group_disband",
    data: { group_id: 200, operator_id: 300 },
  })
  assert.equal(disband.scene, "group_disband")
})


const stubImpl = () => ({
  handle: new Proxy(
    {
      _convertUserInfo: async user => ({ id: String(user?.user_id ?? 1), name: "user" }),
      _convertGroupInfo: async group => ({ id: String(group?.group_id ?? 200), name: "group" }),
      getGroupMemberArray: async () => [{ id: "300", role: "owner", name: "owner" }],
      getMsg: async () => ({ id: "message", user: { id: "300", role: "member" } }),
    },
    {
      get(target, key) {
        if (key in target) return target[key]
        return async ({ id } = {}) => ({ id: String(id ?? 1), name: "stub", role: "member" })
      },
    },
  ),
})

test("Milky message segments convert in both directions", async () => {
  const incoming = [
    { type: "text", data: { text: "text" } },
    { type: "mention", data: { user_id: 2, name: "user" } },
    { type: "mention_all", data: {} },
    { type: "face", data: { face_id: "1", is_large: false } },
    { type: "reply", data: { message_seq: 3 } },
    {
      type: "image",
      data: {
        resource_id: "image",
        temp_url: "https://example.test/image",
        width: 10,
        height: 20,
        summary: "image",
        sub_type: "normal",
      },
    },
    {
      type: "record",
      data: { resource_id: "record", temp_url: "https://example.test/record", duration: 1 },
    },
    {
      type: "file",
      data: { file_id: "file", file_name: "a.txt", file_size: 4, file_hash: "hash" },
    },
    {
      type: "video",
      data: {
        resource_id: "video",
        temp_url: "https://example.test/video",
        width: 10,
        height: 20,
        duration: 2,
      },
    },
    {
      type: "forward",
      data: { forward_id: "forward", title: "title", preview: ["preview"], summary: "summary" },
    },
    {
      type: "market_face",
      data: {
        emoji_package_id: 1,
        emoji_id: "2",
        key: "key",
        summary: "market",
        url: "https://example.test/market",
      },
    },
    { type: "light_app", data: { app_name: "app", json_payload: "{}" } },
    { type: "xml", data: { service_id: 1, xml_payload: "<xml />" } },
    { type: "markdown", data: { content: "**markdown**" } },
  ]
  const incomingConverter = new MilkyToPhilia(
    {},
    {
      message_scene: "friend",
      peer_id: 100,
      sender_id: 100,
      message_seq: 1,
      time: 1,
      segments: incoming,
      friend: {},
    },
  )
  await incomingConverter.convert()
  assert.deepEqual(
    incomingConverter.after.map(segment => segment.type),
    [
      "text",
      "mention",
      "mention",
      "extend",
      "reply",
      "image",
      "voice",
      "file",
      "video",
      "forward",
      "extend",
      "extend",
      "extend",
      "text",
    ],
  )
  assert.equal(incomingConverter.after.at(-1).markdown, "**markdown**")
  assert.equal(incomingConverter.after[7].id.includes("|file"), true)

  const fileImpl = {
    handle: {
      getFile: async () => ({ url: "https://example.test/file" }),
      _sendFile: async () => "uploaded-file",
    },
  }
  const outgoingConverter = new PhiliaToMilky(fileImpl, "user", "100", [
    { type: "text", data: "text" },
    { type: "text", data: "markdown", markdown: "**markdown**" },
    { type: "mention", data: "user", id: "2" },
    { type: "mention", data: "all" },
    { type: "reply", data: encodeMessageID("friend", 100, 1) },
    { type: "image", name: "image", data: "url", url: "https://example.test/image" },
    { type: "voice", name: "record", data: "url", url: "https://example.test/record" },
    { type: "video", name: "video", data: "url", url: "https://example.test/video" },
    {
      type: "platform",
      mode: "include",
      list: "Milky",
      data: {
        type: "forward",
        data: { messages: [{ user_id: 2, sender_name: "user", segments: [] }] },
      },
    },
    { type: "file", name: "file", data: "url", url: "https://example.test/file" },
  ])
  await outgoingConverter.convert()
  assert.deepEqual(
    outgoingConverter.after.map(segment => segment.type),
    ["text", "markdown", "mention", "mention_all", "reply", "image", "record", "video", "forward"],
  )
  assert.deepEqual(outgoingConverter.file_id, ["uploaded-file"])
})

test("all Milky event variants are accepted by the converter", async () => {
  const events = [
    { event_type: "bot_offline", data: { reason: "offline" } },
    {
      event_type: "message_receive",
      data: {
        message_scene: "friend",
        peer_id: 100,
        message_seq: 1,
        sender_id: 100,
        time: 1,
        segments: [{ type: "text", data: { text: "hello" } }],
        friend: { user_id: 100, nickname: "user", sex: "unknown" },
      },
    },
    {
      event_type: "message_recall",
      data: {
        message_scene: "friend",
        peer_id: 100,
        message_seq: 1,
        sender_id: 100,
        operator_id: 100,
      },
    },
    {
      event_type: "friend_request",
      data: {
        time: 1,
        initiator_id: 100,
        initiator_uid: "uid",
        target_user_id: 1,
        target_user_uid: "self",
        state: "pending",
        comment: "hello",
        via: "search",
        is_filtered: false,
      },
    },
    {
      event_type: "group_request",
      data: {
        request_id: "request",
        time: 1,
        is_filtered: false,
        initiator_id: 100,
        state: "pending",
        group_id: 200,
        request_type: "join",
        comment: "hello",
      },
    },
    {
      event_type: "group_invitation",
      data: {
        request_id: "invitation",
        time: 1,
        is_filtered: false,
        initiator_id: 100,
        state: "pending",
        group_id: 200,
      },
    },
    {
      event_type: "group_notification",
      data: {
        type: "admin_change",
        group_id: 200,
        notification_seq: 1,
        target_user_id: 100,
        is_set: true,
        operator_id: 300,
      },
    },
    { event_type: "group_disband", data: { group_id: 200, operator_id: 300 } },
    {
      event_type: "peer_pin_change",
      data: { message_scene: "group", peer_id: 200, is_pinned: true },
    },
    {
      event_type: "friend_nudge",
      data: { user_id: 100, is_self_send: false, is_self_receive: false },
    },
    {
      event_type: "friend_file_upload",
      data: { user_id: 100, file_id: "file", file_name: "a.txt", file_size: 4, is_self: false },
    },
    {
      event_type: "group_admin_change",
      data: { group_id: 200, user_id: 100, operator_id: 300, is_set: true },
    },
    {
      event_type: "group_essence_message_change",
      data: { group_id: 200, message_seq: 1, operator_id: 300, is_set: true },
    },
    {
      event_type: "group_member_increase",
      data: { group_id: 200, user_id: 100, operator_id: 300, invitor_id: 400 },
    },
    {
      event_type: "group_member_decrease",
      data: { group_id: 200, user_id: 100, operator_id: 300 },
    },
    {
      event_type: "group_name_change",
      data: { group_id: 200, new_group_name: "new", operator_id: 300 },
    },
    {
      event_type: "group_message_reaction",
      data: {
        group_id: 200,
        user_id: 100,
        message_seq: 1,
        face_id: "1",
        reaction_type: "face",
        is_add: true,
      },
    },
    { event_type: "group_mute", data: { group_id: 200, user_id: 100, operator_id: 300, duration: 60 } },
    { event_type: "group_whole_mute", data: { group_id: 200, operator_id: 300, is_mute: true } },
    { event_type: "group_nudge", data: { group_id: 200, sender_id: 100, receiver_id: 300 } },
    {
      event_type: "group_file_upload",
      data: { group_id: 200, user_id: 100, file_id: "file", file_name: "a.txt", file_size: 4 },
    },
  ]
  const converter = new Event(stubImpl())
  for (const input of events) {
    const event = { time: 1, self_id: 1, ...input }
    const output = await converter.convert(event)
    assert.ok(output.raw === event || output.raw === input || output.raw === input.data, input.event_type)
  }
})


test("Milky API proxy forwards 1.3 requests with exact fields", async () => {
  const calls = []
  const api = createAPI({
    request: async (name, data) => {
      calls.push({ name, data })
      return {}
    },
  })
  await api.get_group_notifications({ start_notification_seq: 9, is_filtered: true, limit: 3 })
  await api.accept_group_request({
    notification_seq: 10,
    notification_type: "join_request",
    group_id: 200,
    is_filtered: false,
  })
  await api.set_peer_pin({ message_scene: "group", peer_id: 200, is_pinned: true })
  await api.mark_message_as_read({ message_scene: "group", peer_id: 200, message_seq: 11 })
  await api.persist_group_file({ group_id: 200, file_id: "file" })
  await api.get_private_file_download_url({
    user_id: 100,
    file_id: "file",
    is_self_send: true,
  })
  assert.deepEqual(calls, [
    {
      name: "get_group_notifications",
      data: { start_notification_seq: 9, is_filtered: true, limit: 3 },
    },
    {
      name: "accept_group_request",
      data: {
        notification_seq: 10,
        notification_type: "join_request",
        group_id: 200,
        is_filtered: false,
      },
    },
    {
      name: "set_peer_pin",
      data: { message_scene: "group", peer_id: 200, is_pinned: true },
    },
    {
      name: "mark_message_as_read",
      data: { message_scene: "group", peer_id: 200, message_seq: 11 },
    },
    { name: "persist_group_file", data: { group_id: 200, file_id: "file" } },
    {
      name: "get_private_file_download_url",
      data: { user_id: 100, file_id: "file", is_self_send: true },
    },
  ])
})

test("Milky HTTP API request serializes JSON and parses success/error responses", async () => {
  const originalFetch = globalThis.fetch
  const calls = []
  try {
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init })
      return { json: async () => ({ status: "ok", retcode: 0, data: { next_notification_seq: 8 } }) }
    }
    const client = {
      url: new URL("http://127.0.0.1:18080/"),
      logger: { trace() {} },
      timeout: 1000,
    }
    const result = await Client.prototype.request.call(client, "get_group_notifications", {
      limit: 2,
    })
    assert.deepEqual(result, { next_notification_seq: 8 })
    assert.equal(calls[0].url, "http://127.0.0.1:18080/api/get_group_notifications")
    assert.equal(calls[0].init.method, "POST")
    assert.deepEqual(JSON.parse(calls[0].init.body), { limit: 2 })

    globalThis.fetch = async () => ({
      json: async () => ({ status: "failed", retcode: 1001, message: "unsupported" }),
    })
    await assert.rejects(
      Client.prototype.request.call(client, "persist_group_file", { group_id: 200, file_id: "file" }),
      /unsupported/,
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})
