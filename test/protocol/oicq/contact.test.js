import assert from "node:assert/strict"
import { test } from "node:test"
import { Client } from "../../../lib/protocol/oicq/app.js"

function createMockClient(overrides = {}) {
  const calls = []
  const record = (method, args) => {
    calls.push({ method, args })
  }
  const client = new Client("10000", {
    logger: {
      mark() {},
      info() {},
      warn() {},
      error() {},
      debug() {},
      trace() {},
    },
  })
  const defaultApi = {
    sendMsg: async params => {
      record("sendMsg", params)
      return { id: "msg-1", file_id: ["f-1"], time: 1700000000, raw: { seq: 42, rand: 99 } }
    },
    sendMultiMsg: async params => {
      record("sendMultiMsg", params)
      return [{ id: "fwd-1", file_id: undefined, time: 1700000001, raw: { seq: 43, rand: 100 } }]
    },
    delMsg: async params => {
      record("delMsg", params)
      return true
    },
    sendMsgForward: async params => {
      record("sendMsgForward", params)
      return { id: "fwd-msg-1" }
    },
    getFile: async params => {
      record("getFile", params)
      return { data: "url", url: "https://example.test/file.bin", name: "file.bin" }
    },
    getForwardMsg: async params => {
      record("getForwardMsg", params)
      return [
        {
          id: "inner-1",
          scene: "group",
          time: 1700000002,
          message: [{ type: "text", data: "nested" }],
          summary: "nested",
        },
      ]
    },
    uploadCacheFile: async params => {
      record("uploadCacheFile", params)
      return "cached-fid-1"
    },
    setInfo: async params => {
      record("setInfo", params)
      return true
    },
    sendUserLike: async params => {
      record("sendUserLike", params)
      return true
    },
    sendPoke: async params => {
      record("sendPoke", params)
      return true
    },
    setReaded: async params => {
      record("setReaded", params)
      return true
    },
    getChatHistory: async params => {
      record("getChatHistory", params)
      if (params.type === "user" || params.type === "group") {
        return [{ id: "head-1" }]
      }
      return [
        {
          id: "h-1",
          scene: params.id === "head-1" ? "group" : "user",
          time: 1000,
          user: { id: "20001", name: "Alice" },
          group: { id: "30001", name: "G1" },
          message: [{ type: "text", data: "hist" }],
          summary: "hist",
          raw: { seq: 5, rand: 1 },
        },
      ]
    },
    addUserBack: async params => {
      record("addUserBack", params)
      return true
    },
    getRequestArray: async () => {
      record("getRequestArray", undefined)
      return [
        { id: "req-f", user: { id: "20001" }, raw: { seq: 7 } },
        { id: "req-g", user: { id: "20001" }, group: { id: "30001" }, raw: { seq: 8 } },
      ]
    },
    setRequest: async params => {
      record("setRequest", params)
      return true
    },
    setUserClass: async params => {
      record("setUserClass", params)
      return true
    },
    delUser: async params => {
      record("delUser", params)
      return true
    },
    searchUserSameGroup: async params => {
      record("searchUserSameGroup", params)
      return [{ id: "30001", name: "G1" }]
    },
    getGroupInfo: async params => {
      record("getGroupInfo", params)
      return { id: params.id, name: "RefreshedGroup", update_time: Math.floor(Date.now() / 1000) }
    },
    getGroupMemberArray: async params => {
      record("getGroupMemberArray", params)
      return [
        {
          id: "20001",
          name: "Alice",
          card: "AliceCard",
          role: "admin",
          mute_time: Math.floor(Date.now() / 1000) + 600,
        },
        {
          id: "20002",
          name: "Bob",
          card: "",
          role: "member",
          mute_time: 0,
        },
      ]
    },
    getGroupMemberInfo: async params => {
      record("getGroupMemberInfo", params)
      return {
        id: params.uid,
        name: "AliceRenew",
        card: "NewCard",
        role: "owner",
        update_time: Math.floor(Date.now() / 1000),
      }
    },
    setGroupMemberInfo: async params => {
      record("setGroupMemberInfo", params)
      return true
    },
    delGroupMember: async params => {
      record("delGroupMember", params)
      return true
    },
    delGroup: async params => {
      record("delGroup", params)
      return true
    },
    sendGroupUserInvite: async params => {
      record("sendGroupUserInvite", params)
      return true
    },
    sendGroupSign: async params => {
      record("sendGroupSign", params)
      return true
    },
    sendGroupAnnounce: async params => {
      record("sendGroupAnnounce", params)
      return true
    },
    setMessageRate: async params => {
      record("setMessageRate", params)
      return true
    },
    setGroupJoinType: async params => {
      record("setGroupJoinType", params)
      return true
    },
    getGroupAtAllRemainder: async params => {
      record("getGroupAtAllRemainder", params)
      return 3
    },
    addGroupEssence: async params => {
      record("addGroupEssence", params)
      return true
    },
    delGroupEssence: async params => {
      record("delGroupEssence", params)
      return true
    },
    setReaction: async params => {
      record("setReaction", params)
      return true
    },
    delReaction: async params => {
      record("delReaction", params)
      return true
    },
    getGroupFSDf: async params => {
      record("getGroupFSDf", params)
      return { total: 1000, used: 200, free: 800, file_count: 5, max_file_count: 100 }
    },
    getGroupFSStat: async params => {
      record("getGroupFSStat", params)
      return { fid: params.fid, pid: "/", name: "doc.pdf", is_dir: false, size: 123 }
    },
    getGroupFSDir: async params => {
      record("getGroupFSDir", params)
      return [{ fid: "/sub", pid: params.pid, name: "sub", is_dir: true, file_count: 2 }]
    },
    addGroupFSDir: async params => {
      record("addGroupFSDir", params)
      return { fid: "/newdir", pid: "/", name: params.name, is_dir: true, file_count: 0 }
    },
    delGroupFSFile: async params => {
      record("delGroupFSFile", params)
      return true
    },
    renameGroupFSFile: async params => {
      record("renameGroupFSFile", params)
      return true
    },
    moveGroupFSFile: async params => {
      record("moveGroupFSFile", params)
      return true
    },
    uploadGroupFSFile: async params => {
      record("uploadGroupFSFile", params)
      return { fid: "fs-1", name: params.name || "buf.bin", pid: params.pid || "/" }
    },
    forwardGroupFSFile: async params => {
      record("forwardGroupFSFile", params)
      return { fid: "fs-fwd", pid: params.pid || "/", name: params.name || "doc.pdf" }
    },
    getGroupFSFile: async params => {
      record("getGroupFSFile", params)
      return { url: "https://example.test/gfs/doc.pdf", name: "doc.pdf" }
    },
    ...overrides,
  }
  client.api = defaultApi
  return { client, calls }
}

test("pickFriend caching, strict mode, class_id=0 and Friend methods", async () => {
  const { client, calls } = createMockClient()
  client.classes.set(0, "我的好友")
  client.fl.set("20001", {
    user_id: "20001",
    nickname: "Alice",
    avatar: "",
    sex: "female",
    remark: "Ali",
    class_id: 0,
  })

  const f1 = client.pickFriend("20001")
  const f2 = client.pickFriend("20001")
  assert.equal(f1, f2)
  assert.equal(f1.user_id, "20001")
  assert.equal(f1.nickname, "Alice")
  assert.equal(f1.remark, "Ali")
  assert.equal(f1.class_id, 0)
  assert.equal(f1.class_name, "我的好友")
  assert.equal(f1.getAvatarUrl(100), "https://q.qlogo.cn/g?b=qq&s=100&nk=20001")
  assert.throws(() => client.pickFriend("99999", true), /不是你的好友/)

  const ret = await f1.sendMsg("hello")
  assert.deepEqual(ret, {
    message_id: "msg-1",
    file_id: ["f-1"],
    time: 1700000000,
    rand: 99,
    seq: 42,
  })

  await assert.rejects(() => f1.sendMsg(""), /空消息/)
  assert.equal(await f1.recallMsg("msg-1"), true)
  await f1.thumbUp(5)
  await f1.poke(false)
  await f1.poke(true)
  await f1.markRead(1234)
  await f1.addFriendBack(7, "note")
  await f1.setFriendReq(7, true, "Bestie", false)
  await f1.setGroupReq("30001", 8, false, "no", true)
  await f1.setGroupInvite("30001", 8, true, false)
  await assert.rejects(() => f1.setFriendReq(999, true), /请求不存在/)
  await f1.setClass(1)
  await f1.delete(false)
  const same = await f1.searchSameGroup()
  assert.equal(same[0].Group_Id, "30001")
  assert.equal(same[0].groupName, "G1")
  assert.equal(await f1.sendFile(Buffer.from("abc"), "abc.txt"), "f-1")
  assert.equal(await f1.getFileUrl("fid-1"), "https://example.test/file.bin")
  assert.equal(await f1.getVideoUrl("vid-1"), "https://example.test/file.bin")

  const callNames = calls.map(c => c.method)
  assert.ok(callNames.includes("sendUserLike"))
  assert.ok(callNames.includes("setInfo")) // awaited remark in setFriendReq
  assert.ok(callNames.includes("setRequest"))
})

test("Contactable forward messages and upload helpers", async () => {
  const { client, calls } = createMockClient()
  const g = client.pickGroup("30001")

  const node = g.makeForwardMsg([{ user_id: "20001", nickname: "Alice", message: "hi" }])
  assert.equal(node.type, "node")
  const ret = await g.sendMsg(node)
  assert.equal(ret.message_id, "fwd-1")
  assert.equal(ret.seq, 43)

  await assert.rejects(
    () => g.sendForwardMsg([{ user_id: "20001", message: "" }]),
    /空合并转发消息/,
  )

  const parsed = await g.getForwardMsg("fwd-1")
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].message[0].text, "nested")

  assert.deepEqual(await g.uploadImage({ type: "image", file: Buffer.from("img") }), {
    type: "image",
    fid: "cached-fid-1",
  })
  assert.deepEqual(await g.uploadImage({ type: "image", file: "x", fid: "existing" }), {
    type: "image",
    file: "x",
    fid: "existing",
  })
  assert.deepEqual(await g.uploadVideo({ type: "video", file: Buffer.from("vid") }), {
    type: "video",
    fid: "cached-fid-1",
  })
  assert.deepEqual(await g.uploadPtt({ type: "record", file: Buffer.from("ptt") }, false, "hi"), {
    type: "record",
    fid: "cached-fid-1",
    transcoding: false,
    brief: "hi",
  })
  assert.ok(calls.some(c => c.method === "sendMultiMsg"))
  assert.ok(calls.some(c => c.method === "uploadCacheFile"))
})

test("Group and Member APIs, cache refresh, getChatHistory(0), mute_left NaN safety", async () => {
  const { client, calls } = createMockClient()
  const now = Math.floor(Date.now() / 1000)
  client.gl.set("30001", {
    group_id: "30001",
    group_name: "TestGroup",
    owner_id: "10000",
    admin_flag: true,
    shutup_time_whole: now + 60,
    update_time: now,
  })

  const g1 = client.pickGroup("30001")
  const g2 = client.pickGroup("30001")
  assert.equal(g1, g2)
  assert.equal(g1.name, "TestGroup")
  assert.equal(g1.is_owner, true)
  assert.equal(g1.is_admin, true)
  assert.equal(g1.all_muted, true)
  assert.equal(g1.mute_left, 0) // shutup_time_me undefined must not produce NaN
  assert.equal(g1.getAvatarUrl(140, 1), "https://p.qlogo.cn/gh/30001/30001_1/140")
  assert.throws(() => client.pickGroup("99999", true), /尚未加入群/)

  const renewed = await g1.renew()
  assert.equal(renewed.group_name, "RefreshedGroup")
  assert.equal(client.gl.get("30001").group_name, "RefreshedGroup")

  const mlist = await g1.getMemberMap()
  assert.equal(mlist.size, 2)
  assert.equal(client.gml.get("30001").size, 2)
  const cached = g1.getMemberMap()
  assert.equal(cached, mlist)

  const m = g1.pickMember("20001", true)
  assert.equal(m.card, "AliceCard")
  assert.equal(m.is_admin, true)
  assert.equal(m.mute_left, 0) // shutup_time undefined must not produce NaN
  assert.throws(() => g1.pickMember("99999", true), /找不到群员/)

  const mRenew = await m.renew()
  assert.equal(mRenew.nickname, "AliceRenew")
  assert.equal(mRenew.card, "NewCard")
  assert.equal(m.is_owner, true)

  const hist = await g1.getChatHistory()
  assert.equal(hist.length, 1)
  assert.equal(hist[0].seq, 5)

  await g1.muteAll(true)
  await g1.muteMember("20001", 300)
  await g1.kickMember("20001", "bye", true)
  await g1.setAdmin("20001", true)
  await g1.setCard("20001", "NewCard")
  await g1.setTitle("20001", "VIP", -1)
  await g1.setName("RenamedGroup")
  await g1.setRemark("MyRemark")
  await g1.pokeMember("20001")
  await g1.announce("notice")
  await g1.setMessageRateLimit(5)
  await g1.setGroupJoinType("AnyOne")
  assert.equal(await g1.getAtAllRemainder(), 3)
  await g1.invite("20002")
  await g1.sign()
  await g1.addEssence(5, 1)
  await g1.removeEssence(5, 1)
  await g1.setReaction(5, "128077", 1)
  await g1.delReaction(5, "128077", 1)
  const muted = await g1.getMuteMemberList()
  assert.equal(muted.length, 1)
  assert.equal(muted[0].uin, "20001")
  await g1.quit()

  const methods = calls.map(c => c.method)
  assert.ok(methods.includes("delGroup"))
  assert.ok(methods.includes("delGroupMember"))
  assert.ok(methods.includes("sendPoke"))
})

test("Gfs group file system operations and upload fallback", async () => {
  const { client, calls } = createMockClient()
  const fs = client.acquireGfs("30001")
  assert.equal(fs.group_id, "30001")
  assert.equal(fs.client, client)
  assert.equal(fs.group.gid, "30001")

  const df = await fs.df()
  assert.equal(df.total, 1000)
  assert.equal(df.free, 800)

  const st = await fs.stat("/file-1")
  assert.equal(st.fid, "/file-1")

  const rootList = await fs.dir()
  assert.equal(rootList[0].pid, "/")
  const lsList = await fs.ls("/sub", 0, 50)
  assert.equal(lsList[0].pid, "/sub")

  const dir = await fs.mkdir("docs")
  assert.equal(dir.name, "docs")
  await fs.rm("/file-1")
  await fs.rename("/file-1", "doc2.pdf")
  await fs.mv("/file-1", "/newdir")

  const uploaded = await fs.upload(Buffer.from("hello"), "/", "hello.txt")
  assert.equal(uploaded.fid, "fs-1")
  assert.equal(uploaded.name, "hello.txt")

  const fwd = await fs.forward(st, "/", "copy.pdf")
  assert.equal(fwd.fid, "fs-fwd")
  const fwdOff = await fs.forwardOfflineFile("off-1", "off.pdf")
  assert.equal(fwdOff.name, "off.pdf")

  const dl = await fs.download("fs-1")
  assert.equal(dl.url, "https://example.test/gfs/doc.pdf")

  client.api.uploadGroupFSFile = async () => {
    throw new Error("unsupported")
  }
  const fallback = await fs.upload(Buffer.from("fallback"), "/", "fb.txt")
  assert.equal(fallback.fid, "f-1")
  assert.ok(calls.some(c => c.method === "getGroupFSDir"))
})
