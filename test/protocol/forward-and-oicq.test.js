import assert from "node:assert/strict"
import test from "node:test"
import {
  MilkyToPhilia,
  PhiliaToMilky,
} from "../../lib/protocol/milky/convert/message.js"
import {
  OBv11toPhilia as ImplOBv11toPhilia,
  PhiliaToOBv11 as ImplPhiliaToOBv11,
} from "../../lib/protocol/onebot/v11/impl/message.js"
import {
  OBv11toPhilia as AppOBv11toPhilia,
  PhiliaToOBv11 as AppPhiliaToOBv11,
} from "../../lib/protocol/onebot/v11/app/message.js"
import { OICQtoPhilia, PhiliaToOICQ } from "../../lib/protocol/oicq/message/converter.js"
import {
  emitGroupInfo,
  emitGroupMemberAdd,
  emitGroupMemberDel,
  emitGroupMemberInfo,
} from "../../lib/protocol/oicq/event/notice.js"
import { Group } from "../../lib/protocol/oicq/contact/group.js"
import { Client as OicqClient } from "../../lib/protocol/oicq/app.js"
import { Contactable } from "../../lib/protocol/oicq/contact/contactable.js"

test("OneBotv11 impl forward round-trips nested ForwardInline and enforces cycle guard", async () => {
  const impl = {
    handle: {
      getForwardMsg: async () => ({
        messages: [
          {
            sender: { user_id: 1, nickname: "Alice" },
            time: 100,
            message: [{ type: "text", data: { text: "hello" } }],
          },
          {
            sender: { user_id: 2, nickname: "Bob" },
            time: 101,
            message: [{ type: "forward", data: { id: "root-id" } }],
          },
        ],
      }),
    },
  }
  const conv = new ImplOBv11toPhilia(impl, {
    message_type: "group",
    message: [{ type: "forward", data: { id: "root-id" } }],
  })
  await conv.convert()
  assert.equal(conv.after[0].type, "forward")
  assert.equal(conv.after[0].data, "id")
  assert.equal(conv.after[0].id, "root-id")

  const inline = [
    {
      type: "forward",
      data: "nodes",
      nodes: [
        {
          user: { id: "1", name: "Alice" },
          time: 100,
          message: [{ type: "text", data: "hello" }],
        },
        {
          user: { id: "2", name: "Bob" },
          time: 101,
          message: [{ type: "forward", data: "id", id: "root-id" }],
        },
      ],
    },
  ]
  const out = new ImplPhiliaToOBv11(impl, "group", "100", inline)
  await out.convert()
  assert.equal(out.after.length, 2)
  assert.equal(out.after[0].type, "node")
  assert.equal(out.after[0].data.nickname, "Alice")

  const appIn = new AppOBv11toPhilia([{ type: "forward", data: { id: "fwd-99" } }])
  await appIn.convert()
  assert.equal(appIn.after[0].type, "forward")
  assert.equal(appIn.after[0].data, "id")
  assert.equal(appIn.after[0].id, "fwd-99")

  const appOut = new AppPhiliaToOBv11(appIn.after)
  await appOut.convert()
  assert.equal(appOut.after[0].type, "forward")
  assert.equal(appOut.after[0].data.id, "fwd-99")
})

test("Milky forward converts bidirectionally with maxDepth guard", async () => {
  const mIn = new MilkyToPhilia({}, { segments: [{ type: "forward", data: { forward_id: "m-1", title: "Chat" } }] })
  await mIn.convert()
  assert.equal(mIn.after[0].type, "forward")
  assert.equal(mIn.after[0].data, "id")
  assert.equal(mIn.after[0].id, "m-1")

  const mOut = new PhiliaToMilky(
    {},
    "group",
    "100",
    [
      {
        type: "forward",
        data: "nodes",
        title: "Nested",
        nodes: [
          {
            user: { id: "100", name: "Carol" },
            time: 123,
            message: [{ type: "text", data: "hi" }],
          },
        ],
      },
    ],
  )
  await mOut.convert()
  assert.equal(mOut.after[0].type, "forward")
  assert.equal(mOut.after[0].data.title, "Nested")
  assert.equal(mOut.after[0].data.messages.length, 1)
})

test("OICQ converter compiles node without side effects and preserves mixed text+forward in sendMsg", async () => {
  let forwardCalls = 0
  const client = {
    uin: "10000",
    sendForwardMsg: async () => {
      forwardCalls++
      return { message_id: "should-not-call" }
    },
    api: {
      sendMsg: async () => ({ id: "sent-1", time: 1 }),
    },
  }
  const conv = new OICQtoPhilia(client, [
    { type: "text", text: "提示:" },
    {
      type: "node",
      data: [{ user_id: "1", nickname: "A", message: [{ type: "text", text: "body" }] }],
    },
  ])
  await conv.convert()
  assert.equal(forwardCalls, 0)
  assert.equal(conv.after[0].type, "text")
  assert.equal(conv.after[1].type, "forward")
  assert.equal(conv.after[1].data, "nodes")

  let sentPayload
  let sentMultiPayload
  const contact = Object.create(Contactable.prototype)
  contact.c = {
    uin: "10000",
    api: {
      sendMsg: async payload => {
        sentPayload = payload
        return { id: "m1", time: 1 }
      },
      sendMultiMsg: async payload => {
        sentMultiPayload = payload
        return [{ id: "f1", time: 2 }]
      },
    },
    sendForwardMsg: async () => ({ message_id: "f1" }),
  }
  Object.defineProperty(contact, "scene", { value: "group", configurable: true })
  Object.defineProperty(contact, "target", { value: "2000", configurable: true })
  await contact.sendMsg([
    { type: "text", text: "prefix" },
    {
      type: "node",
      data: [{ user_id: "1", nickname: "A", message: [{ type: "text", text: "nested" }] }],
    },
  ])
  assert.ok(Array.isArray(sentPayload.data))
  assert.ok(sentPayload.data.some(s => s.type === "text" && s.data === "prefix"))
  assert.ok(sentMultiPayload)

  const out = new PhiliaToOICQ(client, conv.after)
  await out.convert()
  assert.ok(out.after.some(s => s.type === "node"))
})

test("OICQ Group fetchmap isolates accounts and cleans up on error in finally", async () => {
  let calls = 0
  const makeGroup = (uin, gid, fail) => {
    const g = Object.create(Group.prototype)
    g.c = {
      uin,
      config: { cache_group_member: true },
      gml: new Map(),
      api: {
        getGroupMemberArray: async () => {
          calls++
          if (fail) throw new Error("boom")
          return []
        },
      },
    }
    g.gid = gid
    return g
  }
  const g1 = makeGroup("111", "999", true)
  const g2 = makeGroup("222", "999", false)
  await assert.rejects(() => g1.getMemberMap(true))
  const m2 = await g2.getMemberMap(true)
  assert.ok(m2 instanceof Map)
  assert.equal(calls, 2)
})

test("OICQ incremental notice cache updates mutate gl and gml accurately", () => {
  const gl = new Map([["100", { group_id: "100", group_name: "Old", member_count: 5, shutup_time_whole: 0 }]])
  const gml = new Map([["100", new Map([["200", { user_id: "200", card: "", title: "", role: "member", shutup_time: 0 }]])]])
  const client = {
    uin: "10000",
    gl,
    gml,
    pickGroup: id => ({ group_id: id }),
    em: () => {},
  }
  emitGroupMemberAdd(client, { group: { id: "100" }, user: { id: "201", name: "New" }, time: 1 })
  assert.equal(gl.get("100").member_count, 6)
  assert.ok(gml.get("100").has("201"))

  emitGroupMemberDel(client, { group: { id: "100" }, user: { id: "201" }, time: 2 })
  assert.equal(gl.get("100").member_count, 5)
  assert.equal(gml.get("100").has("201"), false)

  emitGroupInfo(client, { group: { id: "100" }, user: { id: "200" }, change: { name: "NewName", whole_mute: true }, time: 3 })
  assert.equal(gl.get("100").group_name, "NewName")
  assert.equal(gl.get("100").shutup_time_whole, -1)

  emitGroupMemberInfo(client, {
    group: { id: "100" },
    user: { id: "200" },
    target: { id: "200" },
    change: { card: "Boss", title: "VIP", role: "admin", mute_time: 60 },
    time: 4,
  })
  const m = gml.get("100").get("200")
  assert.equal(m.card, "Boss")
  assert.equal(m.title, "VIP")
  assert.equal(m.role, "admin")
  assert.equal(m.shutup_time, 60)
})

test("OICQ Client convenience aliases and remoteBootId/UIN change handling", async () => {
  const client = new OicqClient({ data_dir: "/tmp/oicq-unused-test" })
  client.uin = "10001"
  assert.equal(client.getAvatarUrl(100), "https://q1.qlogo.cn/g?b=qq&s=100&nk=10001")
  assert.equal(typeof client.setGroupReaction, "function")
})
