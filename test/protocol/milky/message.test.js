import assert from "node:assert/strict"
import { test } from "node:test"
import {
  decodeFileID,
  decodeMessageID,
  decodeRequestID,
  encodeFileID,
  encodeMessageID,
  encodeRequestID,
} from "../../../lib/protocol/milky/convert/common.js"
import EventConverter from "../../../lib/protocol/milky/convert/event.js"
import { MilkyToPhilia, PhiliaToMilky } from "../../../lib/protocol/milky/convert/message.js"

const FileScene = { Resource: 0, Private: 1, Group: 2 }
const RequestScene = { Friend: 0, Group: 1, GroupInvitation: 2 }

const baseIncoming = (segments, overrides = {}) => ({
  message_scene: "friend",
  peer_id: 10001,
  sender_id: 10001,
  message_seq: 42,
  time: 1700000000,
  segments,
  friend: { user_id: 10001, nickname: "Alice", sex: "unknown", remark: "" },
  ...overrides,
})

test("common ID codecs round-trip message, file, and request IDs", () => {
  for (const scene of ["friend", "group", "temp"]) {
    const encoded = encodeMessageID(scene, 123456789, 987654)
    assert.deepEqual(decodeMessageID(encoded), {
      message_scene: scene,
      peer_id: 123456789,
      message_seq: 987654,
    })
  }

  const resFile = encodeFileID(FileScene.Resource, "res-abc")
  assert.deepEqual(decodeFileID(resFile), {
    scene: FileScene.Resource,
    id: "res-abc",
    peer_id: undefined,
  })
  const privFile = encodeFileID(FileScene.Private, "priv-123", 4242)
  assert.deepEqual(decodeFileID(privFile), {
    scene: FileScene.Private,
    id: "priv-123",
    peer_id: 4242,
  })
  const groupFile = encodeFileID(FileScene.Group, "grp-999", 8888)
  assert.deepEqual(decodeFileID(groupFile), {
    scene: FileScene.Group,
    id: "grp-999",
    peer_id: 8888,
  })
  assert.deepEqual(decodeFileID("raw-resource-id"), {
    scene: FileScene.Resource,
    id: "raw-resource-id",
  })

  for (const scene of [RequestScene.Friend, RequestScene.Group, RequestScene.GroupInvitation]) {
    const reqId = encodeRequestID(scene, "200:77")
    assert.deepEqual(decodeRequestID(reqId), { scene, id: "200:77" })
  }
  assert.throws(() => decodeRequestID("invalid-request-id"), /无法解析的请求ID/)
})

test("MilkyToPhilia converts all Milky 1.3 segments and preserves summaries", async () => {
  const converter = new MilkyToPhilia(
    {},
    baseIncoming([
      { type: "text", data: { text: "hi " } },
      { type: "mention", data: { user_id: 20002, name: "Bob" } },
      { type: "mention_all", data: {} },
      { type: "face", data: { face_id: "14", is_large: true } },
      { type: "reply", data: { message_seq: 9 } },
      {
        type: "image",
        data: {
          resource_id: "img-1",
          temp_url: "https://example.test/img.png",
          width: 100,
          height: 200,
          summary: "[图片]",
          sub_type: "sticker",
        },
      },
      {
        type: "record",
        data: { resource_id: "rec-1", temp_url: "", duration: 5 },
      },
      {
        type: "video",
        data: { resource_id: "vid-1", temp_url: "", width: 320, height: 240, duration: 10 },
      },
      {
        type: "file",
        data: { file_id: "f-1", file_name: "notes.txt", file_size: 128, file_hash: "abc" },
      },
      {
        type: "forward",
        data: { forward_id: "fwd-1", title: "聊天记录", preview: ["a: b"], summary: "查看1条" },
      },
      {
        type: "market_face",
        data: {
          emoji_package_id: 1,
          emoji_id: "e1",
          key: "k1",
          summary: "[表情]",
          url: "https://example.test/e1.png",
        },
      },
      { type: "light_app", data: { app_name: "demo", json_payload: '{"a":1}' } },
      { type: "xml", data: { service_id: 35, xml_payload: "<msg/>" } },
      { type: "markdown", data: { content: "**bold**" } },
    ]),
  )
  await converter.convert()
  assert.equal(converter.after.length, 14)
  assert.deepEqual(converter.after[0], { type: "text", data: "hi " })
  assert.deepEqual(converter.after[1], { type: "mention", data: "user", id: "20002" })
  assert.deepEqual(converter.after[2], { type: "mention", data: "all" })
  assert.equal(converter.after[3].type, "extend")
  assert.equal(converter.after[3].extend, "Milky.face")
  assert.deepEqual(decodeMessageID(converter.after[4].data), {
    message_scene: "friend",
    peer_id: 10001,
    message_seq: 9,
  })
  assert.equal(converter.after[5].data, "url")
  assert.equal(converter.after[5].url, "https://example.test/img.png")
  assert.equal(converter.after[5].summary, "[图片]")
  assert.equal(converter.after[6].type, "voice")
  assert.equal(converter.after[6].data, "id")
  assert.deepEqual(decodeFileID(converter.after[6].id), {
    scene: FileScene.Resource,
    id: "rec-1",
    peer_id: undefined,
  })
  assert.equal(converter.after[7].type, "video")
  assert.equal(converter.after[7].data, "id")
  assert.equal(converter.after[8].type, "file")
  assert.equal(converter.after[8].name, "notes.txt")
  assert.equal(converter.after[8].size, 128)
  assert.deepEqual(decodeFileID(converter.after[8].id), {
    scene: FileScene.Private,
    id: "f-1",
    peer_id: 10001,
  })
  assert.equal(converter.after[9].type, "forward")
  assert.equal(converter.after[9].data, "id")
  assert.equal(converter.after[10].extend, "Milky.market_face")
  assert.equal(converter.after[11].extend, "Milky.light_app")
  assert.equal(converter.after[12].extend, "Milky.xml")
  assert.deepEqual(converter.after[13], {
    type: "text",
    data: "**bold**",
    markdown: "**bold**",
  })
  assert.ok(converter.summary.includes("hi "))
  assert.ok(converter.summary.includes("@20002"))
  assert.ok(converter.summary.includes("@全体成员"))
  assert.ok(converter.summary.includes("**bold**"))
})

test("MilkyToPhilia encodes file scene properly for group and temp messages", async () => {
  const fileSeg = {
    type: "file",
    data: { file_id: "doc-1", file_name: "doc.pdf", file_size: 4096 },
  }
  const groupConv = new MilkyToPhilia(
    {},
    baseIncoming([fileSeg], { message_scene: "group", peer_id: 555 }),
  )
  await groupConv.convert()
  assert.deepEqual(decodeFileID(groupConv.after[0].id), {
    scene: FileScene.Group,
    id: "doc-1",
    peer_id: 555,
  })

  const tempConv = new MilkyToPhilia(
    {},
    baseIncoming([fileSeg], { message_scene: "temp", peer_id: 777 }),
  )
  await tempConv.convert()
  assert.deepEqual(decodeFileID(tempConv.after[0].id), {
    scene: FileScene.Resource,
    id: "doc-1",
    peer_id: undefined,
  })
})

test("MilkyToPhilia and PhiliaToMilky safely handle empty, null, and unknown segments", async () => {
  const incoming = new MilkyToPhilia(
    {},
    baseIncoming([
      null,
      undefined,
      { type: "text", data: { text: "" } },
      "raw string",
      { type: "unknown_future_seg", data: { x: 1 } },
    ]),
  )
  await incoming.convert()
  assert.equal(incoming.after.length, 2)
  assert.deepEqual(incoming.after[0], { type: "text", data: "raw string" })
  assert.equal(incoming.after[1].type, "text")

  const emptyIncoming = new MilkyToPhilia({}, baseIncoming([]))
  await emptyIncoming.convert()
  assert.deepEqual(emptyIncoming.after, [])

  const outgoing = new PhiliaToMilky({}, "user", "100", [
    null,
    undefined,
    "",
    { type: "text", data: "" },
    { type: "button", data: [] },
    { type: "extend", extend: "Other.custom", data: { foo: 1 } },
    { type: "extend", extend: "Milky.unknown", data: { type: "unknown" } },
    {
      type: "platform",
      mode: "exclude",
      list: "Milky",
      data: { type: "text", data: { text: "no" } },
    },
    { type: "text", data: "kept" },
  ])
  await outgoing.convert()
  assert.deepEqual(outgoing.after, [{ type: "text", data: { text: "kept" } }])
})

test("PhiliaToMilky handles Buffer, base64://, path, file://, url, id, and audio->file", async () => {
  const uploaded = []
  const impl = {
    handle: {
      getFile: async ({ id }) => ({ url: `https://resolved.test/${id}` }),
      _sendFile: async payload => {
        uploaded.push(payload)
        return `uploaded-${uploaded.length}`
      },
    },
  }
  const buf = Buffer.from("hello-image")
  const converter = new PhiliaToMilky(impl, "group", "200", [
    { type: "image", name: "a.png", data: "binary", binary: buf, summary: "img" },
    { type: "image", name: "b.png", data: "binary", binary: "base64://AQID" },
    { type: "voice", name: "v.amr", data: "path", path: "/tmp/v.amr" },
    { type: "voice", name: "v2.amr", data: "path", path: "file:///tmp/v2.amr" },
    { type: "video", name: "m.mp4", data: "id", id: "res-id" },
    { type: "image", name: "u.png", data: "url", url: "https://example.test/u.png" },
    { type: "audio", name: "song.mp3", data: "url", url: "https://example.test/song.mp3" },
    { type: "extend", extend: "Milky.face", data: { type: "face", data: { face_id: "7" } } },
    {
      type: "platform",
      mode: "regexp",
      list: "^Mil",
      data: [{ type: "text", data: { text: "matched" } }],
    },
  ])
  await converter.convert()
  assert.deepEqual(converter.after, [
    {
      type: "image",
      data: {
        uri: `base64://${buf.toString("base64")}`,
        summary: "img",
        sub_type: "normal",
      },
    },
    { type: "image", data: { uri: "base64://AQID", sub_type: "normal" } },
    { type: "record", data: { uri: "file:///tmp/v.amr" } },
    { type: "record", data: { uri: "file:///tmp/v2.amr" } },
    { type: "video", data: { uri: "https://resolved.test/res-id" } },
    { type: "image", data: { uri: "https://example.test/u.png", sub_type: "normal" } },
    { type: "face", data: { face_id: "7" } },
    { type: "text", data: { text: "matched" } },
  ])
  assert.deepEqual(converter.file_id, ["uploaded-1"])
  assert.equal(uploaded[0].data.summary, "[音频: song.mp3]")
})

test("IncomingForwardedMessage prefers sender_name and falls back to legacy name", async () => {
  const converter = new EventConverter({})
  const modern = await converter.IncomingForwardedMessage({
    sender_name: "ModernUser",
    avatar_url: "https://example.test/a.png",
    time: 1700000001,
    segments: [{ type: "text", data: { text: "nested hello" } }],
  })
  assert.deepEqual(modern.user, {
    name: "ModernUser",
    avatar: "https://example.test/a.png",
  })
  assert.equal(modern.time, 1700000001)
  assert.deepEqual(modern.message, [{ type: "text", data: "nested hello" }])

  const legacy = await converter.IncomingForwardedMessage({
    name: "LegacyUser",
    avatar_url: "https://example.test/b.png",
    time: 1700000002,
    segments: [],
  })
  assert.equal(legacy.user.name, "LegacyUser")
  assert.deepEqual(legacy.message, [])
})
