import assert from "node:assert/strict"
import { test } from "node:test"
import {
  OBv11toPhilia as AppOBv11toPhilia,
  PhiliaToOBv11 as AppPhiliaToOBv11,
} from "../../../lib/protocol/onebot/v11/app/message.js"
import {
  escapeCQText,
  escapeCQValue,
  parseCQCode,
  unescapeCQ,
} from "../../../lib/protocol/onebot/v11/cq.js"
import { APIConverter as ImplAPIConverter } from "../../../lib/protocol/onebot/v11/impl/api.js"
import {
  OBv11toPhilia as ImplOBv11toPhilia,
  PhiliaToOBv11 as ImplPhiliaToOBv11,
} from "../../../lib/protocol/onebot/v11/impl/message.js"

function mockImplClient() {
  const calls = []
  return {
    calls,
    api: {
      send_group_forward_msg: async args => {
        calls.push(["send_group_forward_msg", args])
        return { message_id: 7001, forward_id: 9001 }
      },
      send_private_forward_msg: async args => {
        calls.push(["send_private_forward_msg", args])
        return { message_id: 7002, forward_id: 9002 }
      },
      get_forward_msg: async args => {
        calls.push(["get_forward_msg", args])
        return {
          message: [
            {
              post_type: "message",
              message_type: "group",
              sub_type: "normal",
              self_id: 1,
              group_id: 100,
              user_id: 200,
              message_id: 10,
              time: 1000,
              font: 0,
              raw_message: "node1",
              message: [{ type: "text", data: { text: "node1" } }],
              sender: {
                user_id: 200,
                nickname: "Alice",
                card: "AliceCard",
                area: "",
                level: "",
                role: "member",
                title: "",
                sex: "unknown",
                age: 0,
              },
            },
          ],
        }
      },
    },
    handle: {
      getGroupMemberInfo: async ({ uid }) => ({ id: uid, name: `User${uid}`, card: `Card${uid}` }),
      getUserInfo: async ({ id }) => ({ id, name: `User${id}` }),
      _convertGroupMemberInfo: (_gid, sender) => ({
        id: String(sender.user_id),
        name: sender.nickname,
        card: sender.card,
      }),
      getGroupInfo: async ({ id }) => ({ id, name: `Group${id}` }),
      getForwardMsg: async ({ id }) => [
        {
          id: "99",
          message: [{ type: "text", data: `forwarded:${id}` }],
        },
      ],
    },
    protocol: {
      event: {
        message: async data => ({
          id: String(data.message_id),
          type: "message",
          scene: data.message_type === "group" ? "group" : "user",
          time: data.time,
          user: { id: String(data.user_id), name: data.sender.nickname },
          message: [{ type: "text", data: data.raw_message }],
          summary: data.raw_message,
        }),
      },
    },
  }
}

test("CQ escape/unescape prevents double-unescape injection", () => {
  assert.equal(escapeCQText("a&b[c]d"), "a&amp;b&#91;c&#93;d")
  assert.equal(escapeCQValue("a&b[c]d,e"), "a&amp;b&#91;c&#93;d&#44;e")

  assert.equal(unescapeCQ("&amp;#91;CQ:at,qq=123&amp;#93;"), "&#91;CQ:at,qq=123&#93;")
  assert.equal(unescapeCQ("A&#44;B&amp;C", true), "A,B&C")
  assert.equal(unescapeCQ("A&#44;B", false), "A&#44;B")

  const injected = "&amp;#91;CQ:at,qq=999&amp;#93;"
  const parsed = parseCQCode(injected)
  assert.deepEqual(parsed, [{ type: "text", data: { text: "&#91;CQ:at,qq=999&#93;" } }])
})

test("parseCQCode parses mixed text, escaped params, face, and literal brackets", () => {
  const input = "你好[CQ:at,qq=123,name=A&#44;B][CQ:face,id=14]&#91;字面括号&#93;"
  const segments = parseCQCode(input)
  assert.deepEqual(segments, [
    { type: "text", data: { text: "你好" } },
    { type: "at", data: { qq: "123", name: "A,B" } },
    { type: "face", data: { id: "14" } },
    { type: "text", data: { text: "[字面括号]" } },
  ])
})

test("app OBv11toPhilia converts CQ string message accurately", () => {
  const input = "你好[CQ:at,qq=123,name=A&#44;B][CQ:at,qq=all][CQ:face,id=14]&#91;字面括号&#93;"
  const conv = new AppOBv11toPhilia(input).convert()
  assert.deepEqual(conv.after, [
    { type: "text", data: "你好" },
    { type: "mention", data: "user", id: "123", name: "A,B" },
    { type: "mention", data: "all" },
    { type: "extend", extend: "OneBotv11.face", data: { type: "face", data: { id: "14" } } },
    { type: "text", data: "[字面括号]" },
  ])
})

test("impl OBv11toPhilia fixes at(qq) default branch and parses CQ strings", async () => {
  const client = mockImplClient()
  const conv = await new ImplOBv11toPhilia(client, {
    post_type: "message",
    message_type: "group",
    sub_type: "normal",
    self_id: 1,
    group_id: 100,
    user_id: 200,
    message_id: 1,
    time: 10,
    font: 0,
    raw_message: "",
    message: "hi[CQ:at,qq=456][CQ:at,qq=all]",
    sender: {
      user_id: 200,
      nickname: "Alice",
      card: "Alice",
      area: "",
      level: "",
      role: "member",
      title: "",
      sex: "unknown",
      age: 0,
    },
  }).convert()

  assert.deepEqual(conv.after, [
    { type: "text", data: "hi" },
    { type: "mention", data: "user", id: "456", name: "Card456" },
    { type: "mention", data: "all" },
  ])
})

test("Buffer binary encodes as base64:// and forward extend round-trips", async () => {
  const buf = Buffer.from("hello-img")
  const appOut = new AppPhiliaToOBv11([
    { type: "image", data: "binary", binary: buf, name: "a.png" },
    {
      type: "extend",
      extend: "OneBotv11.forward",
      data: { type: "forward", data: { id: "fwd-1" } },
    },
  ]).convert()
  assert.deepEqual(appOut.after, [
    { type: "image", data: { file: `base64://${buf.toString("base64")}` } },
    { type: "forward", data: { id: "fwd-1" } },
  ])

  const client = mockImplClient()
  const implOut = await new ImplPhiliaToOBv11(client, "group", "100", [
    { type: "image", data: "binary", binary: buf, name: "a.png" },
    {
      type: "extend",
      extend: "OneBotv11.forward",
      data: { type: "forward", data: { id: "fwd-2" } },
    },
  ]).convert()
  assert.deepEqual(implOut.after, [
    { type: "image", data: { file: `base64://${buf.toString("base64")}` } },
    { type: "forward", data: { id: "fwd-2" } },
  ])
})

test("impl sendMultiMsg and getForwardMsg convert forward nodes properly", async () => {
  const client = mockImplClient()
  const api = new ImplAPIConverter(client)

  const groupRes = await api.sendMultiMsg({
    scene: "group",
    id: "100",
    data: [{ user: { id: "200", name: "Alice" }, time: 123, message: "hello group" }],
  })
  assert.equal(groupRes[0].id, "7001")
  assert.equal(client.calls[0][0], "send_group_forward_msg")
  assert.equal(client.calls[0][1].group_id, 100)
  assert.equal(client.calls[0][1].messages[0].type, "node")
  assert.equal(client.calls[0][1].messages[0].data.user_id, "200")
  assert.equal(client.calls[0][1].messages[0].data.nickname, "Alice")

  const privRes = await api.sendMultiMsg({
    scene: "user",
    id: "200",
    data: [{ message: "anon msg" }],
  })
  assert.equal(privRes[0].id, "7002")
  assert.equal(client.calls[1][0], "send_private_forward_msg")
  assert.equal(client.calls[1][1].messages[0].data.user_id, "80000000")
  assert.equal(client.calls[1][1].messages[0].data.nickname, "匿名消息")

  const emptyRes = await api.sendMultiMsg({ scene: "group", id: "100", data: [] })
  assert.equal(emptyRes[0].id, "")

  const fwd = await api.getForwardMsg({ id: "9001" })
  assert.equal(fwd.length, 1)
  assert.equal(fwd[0].id, "10")
  assert.equal(fwd[0].summary, "node1")
})
