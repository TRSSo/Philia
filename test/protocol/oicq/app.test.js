import assert from "node:assert/strict"
import { test } from "node:test"
import * as Connect from "../../../lib/connect/index.js"
import { Client, createClient } from "../../../lib/protocol/oicq/app.js"
import { segment } from "../../../lib/protocol/oicq/message/elements.js"
import { facemap, pokemap } from "../../../lib/protocol/oicq/message/face.js"
import { GroupMessage, PrivateMessage } from "../../../lib/protocol/oicq/message/message.js"

const silentLogger = {
  mark() {},
  info() {},
  warn() {},
  error() {},
  debug() {},
  trace() {},
}

test("segment factory functions, CQ parsing, facemap and pokemap boundaries", () => {
  assert.deepEqual(segment.text("hi"), { type: "text", text: "hi", markdown: undefined })
  assert.deepEqual(segment.at("123", "Alice", false), {
    type: "at",
    qq: "123",
    text: "Alice",
    dummy: false,
  })
  assert.deepEqual(segment.face(14), { type: "face", id: 14, big: true })
  assert.deepEqual(segment.image("https://example.test/1.png"), {
    type: "image",
    file: "https://example.test/1.png",
    cache: undefined,
    timeout: undefined,
    headers: undefined,
  })
  assert.equal(segment.record("a.slk").type, "record")
  assert.equal(segment.video("a.mp4").type, "video")
  assert.equal(segment.file("a.txt", "a.txt", "/").type, "file")
  assert.deepEqual(segment.reply("m1", "hi"), { type: "reply", id: "m1", text: "hi" })
  assert.deepEqual(segment.json({ a: 1 }), { type: "json", data: { a: 1 } })
  assert.deepEqual(segment.xml("<xml/>", 1), { type: "xml", data: "<xml/>", id: 1 })
  assert.deepEqual(segment.poke(1), { type: "poke", id: 1 })
  assert.deepEqual(segment.share("https://a.test", "T"), {
    type: "share",
    url: "https://a.test",
    title: "T",
    image: undefined,
    content: undefined,
  })
  assert.deepEqual(segment.location(30, 120, "HZ"), {
    type: "location",
    lat: 30,
    lng: 120,
    address: "HZ",
    id: undefined,
  })
  assert.deepEqual(segment.fake("123", "hello", "Alice", 100), {
    type: "node",
    data: { user_id: "123", nickname: "Alice", message: "hello", time: 100 },
  })

  const elems = segment.fromCqcode("hi [CQ:at,qq=123] [CQ:face,id=14] &#91;ok&#93;")
  assert.equal(elems.length, 5)
  assert.equal(elems[0].text, "hi ")
  assert.equal(elems[1].type, "at")
  assert.equal(elems[1].qq, 123)
  assert.equal(elems[3].type, "face")
  assert.equal(elems[3].id, 14)
  assert.equal(elems[4].text, " [ok]")

  assert.equal(facemap[0].text, "/惊讶")
  assert.equal(facemap[395].text, "/略略略")
  assert.equal(pokemap[0], "回戳")
  assert.equal(pokemap[2011], "宝贝球")
})

test("PrivateMessage and GroupMessage deserialize, atme/atall, toString, toCqcode", async () => {
  const sent = []
  const client = new Client("10000", { logger: silentLogger })
  client.api = {
    sendMsg: async params => {
      sent.push(params)
      return { id: "reply-1", time: 1700000100, raw: { seq: 10, rand: 20 } }
    },
    delMsg: async () => true,
    getMsg: async () => {
      throw new Error("deleted")
    },
  }

  const pm = await PrivateMessage.deserialize(client, {
    id: "pm-1",
    scene: "user",
    time: 1700000001,
    user: { id: "20001", name: "Alice" },
    message: [
      { type: "text", data: "hello " },
      { type: "reply", data: "missing-id", summary: "old" },
    ],
    summary: "",
  })
  assert.equal(pm.from_id, "20001")
  assert.equal(pm.to_id, "10000")
  assert.ok(pm.raw_message.includes("hello"))
  assert.ok(pm.toString().includes("hello"))
  assert.ok(pm.toCqcode().includes("hello "))
  assert.ok(pm.toCqcode().includes("[CQ:reply,"))
  assert.ok(pm.toCqcode().includes("id=missing-id"))

  await pm.reply("got it", true)
  assert.equal(sent[0].data[0].type, "reply")
  assert.equal(sent[0].data[0].data, "pm-1")

  const gm = await GroupMessage.deserialize(client, {
    id: "gm-1",
    scene: "group",
    time: 1700000002,
    user: { id: "20001", name: "Alice" },
    group: { id: "30001", name: "Group1" },
    message: [
      { type: "mention", data: "user", id: "10000", name: "Bot" },
      { type: "mention", data: "all" },
      { type: "text", data: " ping" },
    ],
    summary: "",
  })
  assert.equal(gm.atme, true)
  assert.equal(gm.atall, true)
  assert.equal(await gm.recall(), true)
  await gm.reply("pong", true)
  assert.equal(sent[1].data[0].type, "reply")
  assert.equal(sent[1].data[0].data, "gm-1")
})

test("Client connects via real local Philia Socket RPC, preloads fl/gl, bubbles events, replies & closes cleanly", async () => {
  const receivedSendMsgs = []
  const receivedRequests = []
  const server = new Connect.Socket.Server(silentLogger, {
    getSelfInfo: () => ({ id: "10000", name: "TestBot" }),
    getVersion: () => ({ proto: { id: "test", name: "TestProto", version: "1.0.0" } }),
    getUserArray: () => [{ id: "20001", name: "Alice" }],
    getGroupArray: () => [{ id: "30001", name: "TestGroup" }],
    getGroupMemberArray: () => [{ id: "20001", name: "Alice", card: "AliceC", role: "member" }],
    getSelfCookie: () => ({ "": "cookie" }),
    getSelfCSRFToken: () => 12345,
    receiveEvent: ({ event }) => (Array.isArray(event) ? event : [event]),
    sendMsg: params => {
      receivedSendMsgs.push(params)
      return { id: "sent-1", time: 1700000010, raw: { seq: 1, rand: 2 } }
    },
    setRequest: params => {
      receivedRequests.push(params)
      return true
    },
    getRoamingStamp: params => ({ refresh: params.refresh }),
  })

  await server.listen("tcp://127.0.0.1:0")
  const addr = server.socket.address()
  const url = `tcp://127.0.0.1:${addr.port}`

  const client = new Client("10000", { logger: silentLogger })
  try {
    await client.login(url)
    assert.equal(client.uin, "10000")
    assert.equal(client.nickname, "TestBot")
    assert.equal(client.fl.size, 1)
    assert.equal(client.gl.size, 1)
    assert.equal(client.gml.get("30001")?.size, 1)

    const stampNoCache = await client.getRoamingStamp(true)
    assert.equal(stampNoCache.refresh, true)

    const order = []
    const clientOps = []
    client.on("message.group.normal", e => {
      order.push(`message.group.normal:${e.self_id}`)
      clientOps.push(e.reply("hi back", true))
    })
    client.on("message.group", () => order.push("message.group"))
    client.on("message", () => order.push("message"))

    const reqOrder = []
    client.on("request.group.add", e => {
      reqOrder.push("request.group.add")
      clientOps.push(e.approve(true))
    })
    client.on("request.group", () => reqOrder.push("request.group"))
    client.on("request", () => reqOrder.push("request"))

    const [srvClient] = server.clients
    await srvClient.request("message.group", {
      id: "ev-gm-1",
      type: "message",
      scene: "group",
      time: 1700000009,
      user: { id: "20001", name: "Alice" },
      group: { id: "30001", name: "TestGroup" },
      message: [{ type: "text", data: "hello bot" }],
      summary: "hello bot",
    })
    await srvClient.request("request.group_add", {
      id: "ev-req-1",
      type: "request",
      scene: "group_add",
      time: 1700000010,
      user: { id: "20002", name: "Bob" },
      group: { id: "30001", name: "TestGroup" },
      reason: "let me in",
      state: "pending",
    })

    await Promise.all(clientOps)

    assert.deepEqual(order, ["message.group.normal:10000", "message.group", "message"])
    assert.deepEqual(reqOrder, ["request.group.add", "request.group", "request"])
    assert.equal(receivedSendMsgs[0].data[0].type, "reply")
    assert.equal(receivedSendMsgs[0].data[0].data, "ev-gm-1")
    assert.deepEqual(receivedRequests[0], { id: "ev-req-1", result: true })
  } finally {
    await client.logout()
    await server.close()
  }
})

test("OICQ Client delegates all convenience methods and handles empty connect path", async () => {
  const calls = []
  const client = createClient("10000", { logger: silentLogger })
  client.fl.set("20001", { user_id: "20001", nickname: "Alice" })
  client.gl.set("30001", {
    group_id: "30001",
    group_name: "G1",
    owner_id: "10000",
    update_time: Math.floor(Date.now() / 1000),
  })
  client.gml.set("30001", new Map([["20001", { user_id: "20001", nickname: "Alice", card: "A" }]]))
  client.cookies = { "": "c=1" }
  client.bkn = 777
  client.api = new Proxy(
    {},
    {
      get(_, name) {
        return async params => {
          calls.push({ name, params })
          if (name === "sendMsg") return { id: "m-1", time: 1, raw: { seq: 1, rand: 2 } }
          if (name === "getMsg") {
            return {
              id: "m-1",
              scene: "group",
              time: 1,
              user: { id: "20001", name: "Alice" },
              group: { id: "30001", name: "G1" },
              message: [{ type: "text", data: "hi" }],
              summary: "hi",
            }
          }
          if (name === "getForwardMsg") return []
          if (name === "getGroupInfo") return { id: "30001", name: "G1" }
          if (name === "getGroupMemberArray") return [{ id: "20001", name: "Alice" }]
          if (name === "getGroupMemberInfo") return { id: "20001", name: "Alice" }
          return true
        }
      },
    },
  )

  let loginErr
  client.on("system.login.error", err => (loginErr = err))
  client.connect("")
  assert.match(loginErr.message, /连接地址为空/)

  assert.equal(client.sex, undefined)
  assert.equal(client.age, undefined)
  assert.equal(client.online_status, 0)
  assert.ok(client.stat.start_time > 0)
  assert.equal(client.getCookies(), "c=1")
  assert.equal(client.getCsrfToken(), 777)
  assert.equal(client.getFriendList().size, 1)
  assert.equal(client.getGroupList().size, 1)
  assert.equal(client.getStrangerList().size, 0)
  assert.equal(client.reloadStrangerList().size, 0)
  assert.equal(client.reloadBlackList().size, 0)

  await client.writeUni("cmd")
  await client.sendOidb(1)
  await client.sendPacket("pkt")
  await client.sendUni("uni")
  await client.sendOidbSvcTrpcTcp("oidb")
  await client.setOnlineStatus()
  await client.setNickname("Bot")
  await client.setGender(1)
  await client.setBirthday("2000-01-02")
  await client.setDescription("desc")
  await client.setSignature("sig")
  await client.getProfile("20001")
  await client.setAvatar("https://example.test/a.png")
  await client.setPortrait("https://example.test/a.png")
  await client.deleteStamp("s1")
  await client.getSystemMsg()
  await client.addClass("Friends")
  await client.deleteClass(1)
  await client.renameClass(1, "NewFriends")
  await client.cleanCache()
  await client.getVideoUrl("fid-1")
  await client.getForwardMsg("res-1")
  assert.equal(client.makeForwardMsg([], true).type, "node")
  assert.equal(client.makeForwardMsg([], false).type, "node")
  await client.imageOcr("https://example.test/i.png")
  await client.setEssenceMessage("m-1")
  await client.removeEssenceMessage("m-1")
  assert.equal((await client.getStrangerInfo("20001")).nickname, "Alice")
  assert.equal((await client.getGroupInfo("30001")).group_id, "30001")
  assert.equal((await client.getGroupInfo("30001", true)).id, "30001")
  assert.equal((await client.getGroupMemberList("30001")).size, 1)
  assert.equal((await client.getGroupMemberInfo("30001", "20001")).nickname, "Alice")
  assert.equal((await client.getGroupMemberInfo("30001", "20001", true)).id, "20001")
  await client.sendPrivateMsg("20001", "hi")
  await client.sendGroupMsg("30001", "hi")
  await client.sendGroupSign("30001")
  await client.sendTempMsg("30001", "20001", "hi")
  await client.deleteMsg("m-1")
  await client.reportReaded("m-1")
  assert.equal((await client.getMsg("m-1")).group_id, "30001")
  await client.getChatHistory("m-1", 10)
  await client.setGroupWholeBan("30001", true)
  await client.setGroupMemberScreenMsg("30001", "20001", true)
  await client.setGroupName("30001", "G2")
  await client.sendGroupNotice("30001", "notice")
  await client.setGroupAdmin("30001", "20001", true)
  await client.setGroupSpecialTitle("30001", "20001", "VIP")
  await client.setGroupCard("30001", "20001", "Card")
  await client.setGroupKick("30001", "20001", true, "bye")
  await client.setGroupBan("30001", "20001", 60)
  await client.setGroupLeave("30001")
  await client.sendGroupPoke("30001", "20001")
  await client.deleteFriend("20001", false)
  await client.inviteFriend("30001", "20001")
  await client.sendLike("20001", 3)
  await client.setGroupPortrait("30001", "https://example.test/g.png")
  assert.equal(client.acquireGfs("30001").group_id, "30001")
  await client.setFriendAddRequest("r1", true, "ok", false)
  await client.setGroupAddRequest("r2", false, "no", true)

  assert.ok(calls.some(c => c.name === "writeUni"))
  assert.ok(calls.some(c => c.name === "setSelfInfo" && c.params.data.birthday === "20000102"))
  assert.ok(calls.some(c => c.name === "delGroup"))
  assert.ok(calls.some(c => c.name === "setRequest" && c.params.id === "r2"))
})

test("OICQ common property helpers lock, unlock, hide, timestamp, and NOOP", async () => {
  const { hide, lock, NOOP, timestamp, unlock } = await import(
    "../../../lib/protocol/oicq/common.js"
  )
  assert.equal(NOOP(), undefined)
  assert.equal(typeof timestamp(), "number")
  const target = { secret: 1, mutable: 2 }
  hide(target, "secret")
  assert.deepEqual(Object.keys(target), ["mutable"])
  target.secret = 3
  assert.equal(target.secret, 3)
  lock(target, "mutable")
  assert.throws(() => {
    target.mutable = 9
  }, TypeError)
  const unlockedObj = { token: "a" }
  unlock(unlockedObj, "token")
  assert.deepEqual(Object.keys(unlockedObj), [])
  unlockedObj.token = "b"
  assert.equal(unlockedObj.token, "b")
})

test("OICQ Client throws UnsupportedError (code 1404) for raw packet methods on non-ICQQ backends", async () => {
  const { UnsupportedError } = await import("../../../lib/protocol/oicq/app.js")
  const client = createClient("10000", { logger: silentLogger })
  client.version_info = {
    impl: { id: "QQ", name: "Milky", version: "1.0.0" },
    proto: { id: "milky", name: "Milky", version: "1.0.0" },
  }
  client.api = {
    writeUni: async () => true,
    sendOidb: async () => true,
    sendPacket: async () => true,
    sendUni: async () => true,
    sendOidbSvcTrpcTcp: async () => true,
  }
  for (const method of ["writeUni", "sendOidb", "sendPacket", "sendUni", "sendOidbSvcTrpcTcp"]) {
    await assert.rejects(
      () => client[method]("arg"),
      err => err instanceof UnsupportedError && err.code === 1404,
    )
  }
})
