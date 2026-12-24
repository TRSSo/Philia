import assert from "node:assert/strict"
import crypto from "node:crypto"
import http from "node:http"
import { test } from "node:test"
import API from "../../../lib/protocol/milky/convert/api.js"
import {
  encodeFileID,
  encodeMessageID,
  encodeRequestID,
} from "../../../lib/protocol/milky/convert/common.js"
import EventConverter from "../../../lib/protocol/milky/convert/event.js"
import Client from "../../../lib/protocol/milky/impl.js"

const FileScene = { Resource: 0, Private: 1, Group: 2 }
const RequestScene = { Friend: 0, Group: 1, GroupInvitation: 2 }

const createStubImpl = () => {
  const calls = []
  const handle = new Proxy(
    {
      _convertUserInfo: user => ({
        id: String(user?.user_id ?? 1),
        name: user?.nickname ?? "user",
      }),
      _convertGroupMemberInfo: member => ({
        id: String(member?.user_id ?? 1),
        gid: String(member?.group_id ?? 200),
        name: member?.nickname ?? "member",
        role: member?.role ?? "member",
        card: member?.card ?? "",
      }),
      _convertGroupInfo: group => ({
        id: String(group?.group_id ?? 200),
        name: group?.group_name ?? group?.name ?? "group",
      }),
      getGroupMemberArray: async ({ id }) => [
        { id: "999", gid: id, name: "owner", role: "owner", card: "" },
      ],
      getMsg: async ({ id }) => ({
        id,
        user: { id: "300", role: "member", name: "sender" },
      }),
      getSelfInfo: async () => ({ id: "1", name: "bot" }),
    },
    {
      get(target, key) {
        if (key in target) return target[key]
        return async payload => {
          calls.push({ method: key, payload })
          if (key === "getGroupMemberInfo") {
            return { id: String(payload?.uid ?? 1), name: `member-${payload?.uid}`, role: "member" }
          }
          if (key === "getUserInfo") {
            return { id: String(payload?.id ?? 1), name: `user-${payload?.id}` }
          }
          if (key === "getGroupInfo") {
            return { id: String(payload?.id ?? 200), name: `group-${payload?.id}` }
          }
          return { id: String(payload?.id ?? 1), name: "stub" }
        }
      },
    },
  )
  return { handle, calls }
}

test("Event converter maps key Milky 1.3 fields accurately and rejects unknown events", async () => {
  const impl = createStubImpl()
  const converter = new EventConverter(impl)

  const groupMsg = await converter.convert({
    time: 1700000010,
    self_id: 1,
    event_type: "message_receive",
    data: {
      message_scene: "group",
      peer_id: 200,
      sender_id: 300,
      message_seq: 11,
      time: 1700000010,
      segments: [{ type: "text", data: { text: "group hi" } }],
      group: { group_id: 200, group_name: "TestGroup", member_count: 2, max_member_count: 500 },
      group_member: {
        group_id: 200,
        user_id: 300,
        nickname: "Carol",
        sex: "unknown",
        card: "CarolCard",
        title: "VIP",
        level: 3,
        role: "admin",
        join_time: 1,
        last_sent_time: 2,
        shut_up_end_time: 0,
      },
    },
  })
  assert.equal(groupMsg.scene, "group")
  assert.equal(groupMsg.user.role, "admin")
  assert.equal(groupMsg.user.card, "CarolCard")
  assert.equal(groupMsg.group.name, "TestGroup")
  assert.equal(groupMsg.time, 1700000010)

  const tempMsg = await converter.convert({
    time: 1700000011,
    self_id: 1,
    event_type: "message_receive",
    data: {
      message_scene: "temp",
      peer_id: 400,
      sender_id: 400,
      message_seq: 12,
      time: 1700000011,
      segments: [{ type: "text", data: { text: "temp" } }],
    },
  })
  assert.equal(tempMsg.scene, "user")
  assert.equal(tempMsg.user.id, "400")

  const recall = await converter.convert({
    time: 1700000012,
    self_id: 1,
    event_type: "message_recall",
    data: {
      message_scene: "group",
      peer_id: 200,
      message_seq: 11,
      sender_id: 300,
      operator_id: 500,
    },
  })
  assert.equal(recall.scene, "group_message_recall")
  assert.equal(recall.user.id, "500")
  assert.equal(recall.target.id, "300")

  const adminWithOp = await converter.convert({
    time: 1700000013,
    self_id: 1,
    event_type: "group_admin_change",
    data: { group_id: 200, user_id: 300, operator_id: 888, is_set: true },
  })
  assert.equal(adminWithOp.user.id, "888")
  assert.equal(adminWithOp.target.id, "300")
  assert.deepEqual(adminWithOp.change, { role: "admin" })

  const adminNoOp = await converter.convert({
    time: 1700000014,
    self_id: 1,
    event_type: "group_admin_change",
    data: { group_id: 200, user_id: 300, is_set: false },
  })
  assert.equal(adminNoOp.user.id, "999")
  assert.deepEqual(adminNoOp.change, { role: "member" })

  const invitedNotif = await converter.convert({
    time: 1700000015,
    self_id: 1,
    event_type: "group_notification",
    data: {
      type: "invited_join_request",
      group_id: 200,
      notification_seq: 99,
      initiator_id: 300,
      target_user_id: 400,
      state: "pending",
    },
  })
  assert.equal(invitedNotif.scene, "group_invite")
  assert.equal(invitedNotif.user.id, "300")
  assert.equal(invitedNotif.target.id, "400")
  assert.equal(invitedNotif.id, encodeRequestID(RequestScene.GroupInvitation, "200:99"))

  const fNudge = await converter.convert({
    time: 1700000016,
    self_id: 1,
    event_type: "friend_nudge",
    data: { user_id: 100, is_self_send: true, is_self_receive: false },
  })
  assert.equal(fNudge.scene, "user_poke")
  assert.equal(fNudge.is_self, true)
  assert.equal(fNudge.is_self_target, undefined)

  const gNudgeSelf = await converter.convert({
    time: 1700000017,
    self_id: 1,
    event_type: "group_nudge",
    data: { group_id: 200, sender_id: 300, receiver_id: 300 },
  })
  assert.equal(gNudgeSelf.target, undefined)

  const gMute = await converter.convert({
    time: 1700000018,
    self_id: 1,
    event_type: "group_mute",
    data: { group_id: 200, user_id: 300, operator_id: 500, duration: 120 },
  })
  assert.equal(gMute.user.id, "500")
  assert.equal(gMute.target.id, "300")
  assert.deepEqual(gMute.change, { mute_time: 120 })

  const gWholeMute = await converter.convert({
    time: 1700000019,
    self_id: 1,
    event_type: "group_whole_mute",
    data: { group_id: 200, operator_id: 500, is_mute: true },
  })
  assert.deepEqual(gWholeMute.change, { whole_mute: true })

  const gName = await converter.convert({
    time: 1700000020,
    self_id: 1,
    event_type: "group_name_change",
    data: { group_id: 200, new_group_name: "Renamed", operator_id: 500 },
  })
  assert.deepEqual(gName.change, { name: "Renamed" })

  const reactionDel = await converter.convert({
    time: 1700000021,
    self_id: 1,
    event_type: "group_message_reaction",
    data: {
      group_id: 200,
      user_id: 300,
      message_seq: 11,
      face_id: "76",
      reaction_type: "face",
      is_add: false,
    },
  })
  assert.equal(reactionDel.scene, "group_message_reaction_del")
  assert.deepEqual(reactionDel.data, { type: "face", id: "76" })

  assert.throws(
    () => converter.convert({ time: 1, self_id: 1, event_type: "no_such_event", data: {} }),
    /未知事件: no_such_event/,
  )
})

test("Convert.API covers caching bugs, file URI conversion, requests, and group/file APIs", async () => {
  const apiCalls = []
  const mockImpl = {
    api: new Proxy(
      {},
      {
        get(_, name) {
          return async data => {
            apiCalls.push({ name, data })
            switch (name) {
              case "get_impl_info":
                return {
                  impl_name: "TestImpl",
                  impl_version: "1.0.0",
                  qq_protocol_type: "linux",
                  qq_protocol_version: "9.9",
                  milky_version: "1.3",
                }
              case "get_login_info":
                return { uin: 12345, nickname: "Bot" }
              case "get_group_list":
                return {
                  groups: [
                    { group_id: 200, group_name: "G200", member_count: 2, max_member_count: 100 },
                  ],
                }
              case "get_group_member_list":
                return {
                  members: [
                    {
                      group_id: 200,
                      user_id: 300,
                      nickname: "U300",
                      sex: "unknown",
                      card: "",
                      title: "",
                      level: 1,
                      role: "member",
                      join_time: 1,
                      last_sent_time: 2,
                      shut_up_end_time: 0,
                    },
                  ],
                }
              case "send_group_message":
              case "send_private_message":
                return { message_seq: 55, time: 1700000100 }
              case "upload_private_file":
              case "upload_group_file":
                return { file_id: "uploaded-id" }
              case "get_resource_temp_url":
                return { url: "https://temp.test/res" }
              case "get_private_file_download_url":
                return { download_url: "https://temp.test/priv" }
              case "get_group_file_download_url":
                return { download_url: "https://temp.test/grp" }
              case "get_group_announcement_list":
                return {
                  announcements: [
                    {
                      group_id: 200,
                      announcement_id: "ann-1",
                      user_id: 300,
                      time: 1700000200,
                      content: "hi",
                      image_url: "https://img.test/a.png",
                    },
                  ],
                }
              default:
                return {}
            }
          }
        },
      },
    ),
  }
  const handle = new API(mockImpl)
  mockImpl.handle = handle
  mockImpl.event = new EventConverter(mockImpl)

  const ver = await handle.getVersion()
  assert.equal(ver.impl.name, "Milky")
  assert.equal(ver.impl.version, "1.3")

  const self = await handle.getSelfInfo()
  assert.equal(self.id, "12345")
  assert.equal((await handle.getSelfInfo()).id, "12345")

  await handle.getGroupArray({ refresh: true })
  await handle.getGroupMemberArray({ id: "200", refresh: true })
  const memberIds = await handle.getGroupMemberList({ id: "200" })
  assert.deepEqual(memberIds, ["300"])

  assert.equal(
    await handle._getFileUri({ data: "binary", binary: Buffer.from("abc") }),
    `base64://${Buffer.from("abc").toString("base64")}`,
  )
  assert.equal(await handle._getFileUri({ data: "path", path: "/tmp/a.bin" }), "file:///tmp/a.bin")
  assert.equal(
    await handle._getFileUri({ data: "path", path: "file:///tmp/a.bin" }),
    "file:///tmp/a.bin",
  )
  assert.equal(
    await handle._getFileUri({ data: "url", url: "https://example.test/a.bin" }),
    "https://example.test/a.bin",
  )

  assert.equal(
    (await handle.getFile({ id: encodeFileID(FileScene.Resource, "r1") })).url,
    "https://temp.test/res",
  )
  assert.equal(
    (await handle.getFile({ id: encodeFileID(FileScene.Private, "p1", 10) })).url,
    "https://temp.test/priv",
  )
  assert.equal(
    (await handle.getFile({ id: encodeFileID(FileScene.Group, "g1", 20) })).url,
    "https://temp.test/grp",
  )

  await assert.rejects(handle.sendMsg({ scene: "user", id: "100", data: [] }), /空消息/)

  await handle.sendMultiMsg({
    scene: "group",
    id: "200",
    data: [{ user: { id: "300", name: "Alice" }, message: "hello forward" }],
  })
  const fwdCall = apiCalls.findLast(c => c.name === "send_group_message")
  assert.equal(fwdCall.data.message[0].type, "forward")
  assert.equal(fwdCall.data.message[0].data.messages[0].sender_name, "Alice")
  assert.equal(fwdCall.data.message[0].data.messages[0].name, "Alice")

  await handle.setRequest({
    id: encodeRequestID(RequestScene.Friend, "friend-req-1"),
    result: true,
  })
  assert.deepEqual(apiCalls.at(-1), {
    name: "accept_friend_request",
    data: { request_id: "friend-req-1" },
  })
  await handle.setRequest({
    id: encodeRequestID(RequestScene.Group, "200:77"),
    result: false,
    reason: "nope",
  })
  assert.deepEqual(apiCalls.at(-1), {
    name: "reject_group_request",
    data: {
      notification_seq: 77,
      notification_type: "join_request",
      group_id: 200,
      reason: "nope",
    },
  })
  await handle.setRequest({
    id: encodeRequestID(RequestScene.GroupInvitation, "200:88"),
    result: true,
  })
  assert.deepEqual(apiCalls.at(-1), {
    name: "accept_group_invitation",
    data: { group_id: 200, invitation_seq: 88 },
  })

  await handle.delMsg({ id: encodeMessageID("group", 200, 10) })
  assert.deepEqual(apiCalls.at(-1), {
    name: "recall_group_message",
    data: { group_id: 200, message_seq: 10 },
  })
  await handle.delMsg({ id: encodeMessageID("friend", 100, 11) })
  assert.deepEqual(apiCalls.at(-1), {
    name: "recall_private_message",
    data: { user_id: 100, message_seq: 11 },
  })

  const anns = await handle.getGroupAnnounceList({ id: "200" })
  assert.equal(anns[0].id, "ann-1")
  await handle.sendGroupAnnounce({ id: "200", content: "notice" })
  assert.equal(apiCalls.at(-1).name, "send_group_announcement")
  await handle.delGroupAnnounce({ id: "ann-1", gid: "200" })
  assert.deepEqual(apiCalls.at(-1), {
    name: "delete_group_announcement",
    data: { group_id: 200, announcement_id: "ann-1" },
  })
})

function sendWsTextFrame(socket, payload) {
  const data = Buffer.from(payload)
  let header
  if (data.length < 126) {
    header = Buffer.from([0x81, data.length])
  } else {
    header = Buffer.alloc(4)
    header[0] = 0x81
    header[1] = 126
    header.writeUInt16BE(data.length, 2)
  }
  socket.write(Buffer.concat([header, data]))
}

test("Milky Client HTTP+WS lifecycle: trailing slash, Bearer auth, HTTP error, event, clean close", async t => {
  const requests = []
  const sockets = new Set()
  let wsUpgradeUrl = ""

  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString()
    requests.push({
      method: req.method,
      url: req.url,
      authorization: req.headers.authorization,
      contentType: req.headers["content-type"],
      body: body ? JSON.parse(body) : undefined,
    })

    if (req.url === "/milky/api/fail_http") {
      res.writeHead(500, "Internal Server Error", { "Content-Type": "text/plain" })
      res.end("boom")
      return
    }
    if (req.url === "/milky/api/fail_retcode") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ status: "failed", retcode: 4001, message: "bad param" }))
      return
    }
    res.writeHead(200, { "Content-Type": "application/json" })
    res.end(JSON.stringify({ status: "ok", retcode: 0, data: { uin: 123, nickname: "MockBot" } }))
  })

  server.on("upgrade", (req, socket) => {
    wsUpgradeUrl = req.url ?? ""
    sockets.add(socket)
    socket.on("close", () => sockets.delete(socket))
    const key = req.headers["sec-websocket-key"]
    const accept = crypto
      .createHash("sha1")
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64")
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "\r\n",
      ].join("\r\n"),
    )
    socket.on("data", buf => {
      if ((buf[0] & 0x0f) === 0x08) {
        socket.write(Buffer.from([0x88, 0x00]))
        socket.end()
      }
    })
    setTimeout(() => {
      if (!socket.destroyed) {
        sendWsTextFrame(
          socket,
          JSON.stringify({
            time: 1700000999,
            self_id: 123,
            event_type: "group_disband",
            data: { group_id: 200, operator_id: 300 },
          }),
        )
      }
    }, 10)
  })

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address()

  let client
  t.after(async () => {
    if (client) await client.close()
    for (const s of sockets) s.destroy()
    server.closeAllConnections?.()
    await new Promise(resolve => server.close(resolve))
  })

  const noopLogger = { info() {}, error() {}, trace() {}, debug() {}, warn() {} }
  client = new Client(
    noopLogger,
    { name: "test-milky", role: "Client", type: "Socket", path: [] },
    `http://127.0.0.1:${port}/milky`,
    "secret-token",
  )
  client.philia.start = async () => {}
  client.philia.stop = async () => {}

  const received = Promise.withResolvers()
  client.event_handle.handle = ev => received.resolve(ev)

  const info = await client.request("get_login_info", { ping: true })
  assert.deepEqual(info, { uin: 123, nickname: "MockBot" })
  assert.equal(requests[0].url, "/milky/api/get_login_info")
  assert.equal(requests[0].authorization, "Bearer secret-token")
  assert.equal(requests[0].contentType, "application/json")
  assert.deepEqual(requests[0].body, { ping: true })

  await assert.rejects(client.request("fail_http", {}), /HTTP 500/)

  await assert.rejects(client.request("fail_retcode", {}), /bad param/)

  await client.start()
  assert.equal(wsUpgradeUrl, "/milky/event?access_token=secret-token")
  const ev = await received.promise
  assert.equal(ev.scene, "group_disband")
  assert.equal(ev.time, 1700000999)

  await client.close()
  assert.equal(client.open, false)
  assert.equal(client.reconnect_timeout, undefined)
  assert.equal(client.reconnect_delay, 0)
})

test("Convert.API covers all remaining Philia-to-Milky methods and fallbacks", async () => {
  const apiCalls = []
  let failNotifications = false
  const received = []
  const unreceived = []
  const mockImpl = {
    event_handle: {
      receive: async (event, client) => {
        received.push({ event, client })
        return Array.isArray(event) ? event : [event]
      },
      unreceive: async (event, client) => {
        unreceived.push({ event, client })
        return []
      },
    },
    api: new Proxy(
      {},
      {
        get(_, name) {
          return async data => {
            apiCalls.push({ name, data })
            switch (name) {
              case "get_login_info":
                return { uin: 12345, nickname: "Bot" }
              case "get_friend_info":
                return { friend: { user_id: data.user_id, nickname: "FriendU" } }
              case "get_friend_list":
                return { friends: [{ user_id: 100, nickname: "F100" }] }
              case "get_group_info":
                return { group: { group_id: data.group_id, group_name: "GroupInfo" } }
              case "get_group_list":
                return { groups: [{ group_id: 200, group_name: "G200" }] }
              case "get_group_member_info":
                return {
                  member: {
                    group_id: data.group_id,
                    user_id: data.user_id,
                    nickname: "Mem",
                    role: data.user_id === 12345 ? "owner" : "member",
                  },
                }
              case "get_group_member_list":
                return {
                  members: [
                    { group_id: data.group_id, user_id: 300, nickname: "M300", role: "member" },
                  ],
                }
              case "send_private_message":
              case "send_group_message":
                return { message_seq: 66, time: 1700000500 }
              case "upload_private_file":
              case "upload_group_file":
                return { file_id: "f-up" }
              case "get_resource_temp_url":
                return { url: "https://temp.test/r" }
              case "get_message":
                return {
                  message: {
                    message_scene: "group",
                    peer_id: 200,
                    sender_id: 300,
                    message_seq: 66,
                    time: 1700000500,
                    segments: [{ type: "text", data: { text: "msg" } }],
                    group: { group_id: 200, group_name: "G200" },
                    group_member: { group_id: 200, user_id: 300, nickname: "M300", role: "member" },
                  },
                }
              case "get_forwarded_messages":
                return {
                  messages: [
                    {
                      sender_name: "Alice",
                      avatar_url: "https://example.test/a.png",
                      time: 1700000501,
                      segments: [{ type: "text", data: { text: "fwd" } }],
                    },
                  ],
                }
              case "get_history_messages":
                return {
                  messages: [
                    {
                      message_scene: "friend",
                      peer_id: 100,
                      sender_id: 100,
                      message_seq: 1,
                      time: 1700000502,
                      segments: [{ type: "text", data: { text: "hist" } }],
                      friend: { user_id: 100, nickname: "F100" },
                    },
                  ],
                }
              case "get_friend_requests":
                return {
                  requests: [
                    {
                      request_id: "fr-1",
                      initiator_id: 100,
                      time: 100,
                      state: "pending",
                      comment: "hi",
                    },
                  ],
                }
              case "get_group_notifications":
                if (failNotifications) throw new Error("not supported")
                return {
                  notifications: [
                    {
                      type: "join_request",
                      group_id: 200,
                      notification_seq: 1,
                      initiator_id: 100,
                      state: "pending",
                      comment: "join",
                    },
                    {
                      type: "invited_join_request",
                      group_id: 200,
                      notification_seq: 2,
                      initiator_id: 100,
                      target_user_id: 300,
                      state: "pending",
                    },
                  ],
                }
              case "get_group_requests":
                return {
                  requests: [
                    {
                      request_id: "gr-1",
                      group_id: 200,
                      initiator_id: 100,
                      request_type: "join",
                      time: 101,
                      state: "pending",
                      comment: "legacy join",
                    },
                  ],
                }
              case "get_group_invitations":
                return {
                  invitations: [
                    {
                      request_id: "gi-1",
                      group_id: 200,
                      initiator_id: 100,
                      time: 102,
                      state: "pending",
                    },
                  ],
                }
              case "get_group_announcement_list":
                return {
                  announcements: [
                    {
                      group_id: 200,
                      announcement_id: "ann-no-img",
                      user_id: 300,
                      time: 103,
                      content: "plain",
                    },
                  ],
                }
              default:
                return {}
            }
          }
        },
      },
    ),
  }
  const handle = new API(mockImpl)
  mockImpl.handle = handle
  mockImpl.event = new EventConverter(mockImpl)

  assert.deepEqual(await handle.receiveEvent({ event: [] }, {}), [])
  assert.deepEqual(await handle.unreceiveEvent({ event: [] }, {}), [])
  await handle.setSelfInfo()
  handle.delUser()
  handle.clearCache()
  assert.throws(() => handle.uploadCacheFile(), /暂不支持/)

  assert.equal((await handle.getUserInfo({ id: "100", refresh: true })).id, "100")
  assert.equal((await handle.getUserInfo({ id: "100" })).id, "100")
  assert.equal((await handle.getGroupInfo({ id: "200", refresh: true })).id, "200")
  assert.equal((await handle.getGroupInfo({ id: "200" })).id, "200")
  assert.equal(
    (await handle.getGroupMemberInfo({ id: "200", uid: "300", refresh: true })).id,
    "300",
  )
  assert.equal((await handle.getGroupMemberInfo({ id: "200", uid: "300" })).id, "300")

  assert.deepEqual(await handle.getUserList({ refresh: true }), ["100"])
  assert.deepEqual(await handle.getUserList(), ["100"])
  assert.equal((await handle.getUserArray({ refresh: true }))[0].id, "100")
  assert.equal((await handle.getUserArray())[0].id, "100")

  assert.deepEqual(await handle.getGroupList({ refresh: true }), ["200"])
  assert.deepEqual(await handle.getGroupList(), ["200"])
  assert.equal((await handle.getGroupArray())[0].id, "200")

  assert.deepEqual(await handle.getGroupMemberList({ id: "200", refresh: true }), ["300"])
  assert.equal((await handle.getGroupMemberArray({ id: "200" }))[0].id, "300")

  await handle.setInfo({ scene: "user", id: "100", data: { name: "ignored" } })
  await handle.setInfo({
    scene: "group",
    id: "200",
    data: { name: "NewG", avatar: "https://example.test/g.png", whole_mute: true },
  })
  await handle.setGroupMemberInfo({
    id: "200",
    uid: "300",
    data: { card: "C", title: "T", role: "admin", mute_time: 60 },
  })
  await handle.delGroup({ id: "200", dismiss: true })
  await handle.delGroupMember({ id: "200", uid: "300", block: true })

  handle.group_member_cache.set(
    "201",
    new Map([["12345", { id: "12345", name: "Bot", role: "owner" }]]),
  )
  await handle.getSelfInfo({ refresh: true })
  const callsBeforeOwner = apiCalls.length
  await handle.delGroup({ id: "201", dismiss: false })
  assert.equal(
    apiCalls.slice(callsBeforeOwner).some(c => c.name === "quit_group"),
    false,
  )

  const privMsg = await handle.sendMsg({ scene: "user", id: "100", data: "hi" })
  assert.ok(privMsg.id)
  const fileOnlyMsg = await handle.sendMsg({
    scene: "user",
    id: "100",
    data: { type: "file", name: "only.bin", data: "url", url: "https://example.test/only.bin" },
  })
  assert.equal(fileOnlyMsg.id, "")
  const emptyMulti = await handle.sendMultiMsg({ scene: "user", id: "100", data: [] })
  assert.equal(emptyMulti[0].id, "")

  assert.equal(
    await handle._getFileUri({ data: "id", id: encodeFileID(FileScene.Resource, "r1") }),
    "https://temp.test/r",
  )
  assert.ok(
    (
      await handle._sendFile({
        scene: "user",
        id: "100",
        data: { data: "url", url: "https://example.test/a", name: "a" },
      })
    ).includes("|f-up"),
  )
  assert.ok(
    (
      await handle._sendFile({
        scene: "group",
        id: "200",
        data: { data: "url", url: "https://example.test/b", name: "b" },
      })
    ).includes("|f-up"),
  )

  const msg = await handle.getMsg({ id: encodeMessageID("group", 200, 66) })
  assert.equal(msg.scene, "group")
  const fwdSent = await handle.sendMsgForward({
    scene: "user",
    id: "100",
    mid: encodeMessageID("group", 200, 66),
  })
  assert.ok(fwdSent.id)
  const fwdList = await handle.getForwardMsg({ id: "fwd-1" })
  assert.equal(fwdList[0].user.name, "Alice")

  const histByMsg = await handle.getChatHistory({
    type: "message",
    id: encodeMessageID("friend", 100, 1),
    count: 5,
    newer: true,
  })
  assert.equal(histByMsg.length, 1)
  const histByUser = await handle.getChatHistory({ type: "user", id: "100", count: 5 })
  assert.equal(histByUser.length, 1)

  const allReqs = await handle.getRequestArray({ count: 10 })
  assert.equal(allReqs.length, 3)

  failNotifications = true
  const legacyGroupAdd = await handle.getRequestArray({ scene: "group_add", count: 5 })
  assert.equal(legacyGroupAdd[0].reason, "legacy join")
  const legacyGroupInv = await handle.getRequestArray({ scene: "group_invite", count: 5 })
  assert.equal(legacyGroupInv[0].scene, "group_invite")

  await handle.setRequest({
    id: encodeRequestID(RequestScene.Friend, "fr-1"),
    result: false,
    reason: "no",
  })
  assert.equal(apiCalls.at(-1).name, "reject_friend_request")
  await handle.setRequest({
    id: encodeRequestID(RequestScene.Group, "200:5"),
    result: true,
  })
  assert.equal(apiCalls.at(-1).data.notification_seq, 5)
  await handle.setRequest({
    id: encodeRequestID(RequestScene.Group, "200:"),
    result: false,
    reason: "bad",
  })
  assert.deepEqual(apiCalls.at(-1), {
    name: "reject_group_request",
    data: { request_id: "200:", reason: "bad" },
  })
  await handle.setRequest({
    id: encodeRequestID(RequestScene.GroupInvitation, "legacy-inv"),
    result: false,
  })
  assert.deepEqual(apiCalls.at(-1), {
    name: "reject_group_invitation",
    data: { request_id: "legacy-inv" },
  })

  await handle.sendPoke({ scene: "user", id: "100", tid: "12345" })
  assert.equal(apiCalls.at(-1).data.is_self, true)
  await handle.sendPoke({ scene: "group", id: "200", tid: "300" })
  assert.equal(apiCalls.at(-1).name, "send_group_nudge")

  const annsNoImg = await handle.getGroupAnnounceList({ id: "200" })
  assert.equal("image" in annsNoImg[0], false)
  await handle.sendGroupAnnounce({
    id: "200",
    content: "with image",
    image: { data: "url", url: "https://example.test/i.png" },
  })
  assert.equal(apiCalls.at(-1).data.image_uri, "https://example.test/i.png")
})

test("Milky Client handles already-open start, invalid JSON event, and reconnect guards", async () => {
  const errors = []
  const noopLogger = {
    info() {},
    error: (...args) => errors.push(args),
    trace() {},
    debug() {},
    warn() {},
  }
  const client = new Client(
    noopLogger,
    { name: "test-milky", role: "Client", type: "Socket", path: [] },
    "http://127.0.0.1:18080/milky",
  )
  client.open = true
  await client.start()
  await client.message({ data: "{not-json" })
  assert.ok(errors.length > 0)

  client.reconnect_delay = 0
  client.reconnect()
  await client.close()
})
