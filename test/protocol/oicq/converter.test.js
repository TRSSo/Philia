import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { OICQtoPhilia, PhiliaToOICQ } from "../../../lib/protocol/oicq/message/converter.js"
import { segment } from "../../../lib/protocol/oicq/message/elements.js"

function createContactableStub() {
  const gml = new Map([
    [
      "30001",
      new Map([
        ["20001", { user_id: "20001", nickname: "Alice", card: "AliceCard" }],
        ["20002", { user_id: "20002", nickname: "Bob", card: "" }],
      ]),
    ],
  ])
  const fl = new Map([["20003", { user_id: "20003", nickname: "Carol" }]])
  return {
    dm: false,
    target: "30001",
    client: { gml, fl },
    sendForwardMsg: async data => ({
      message_id: "fwd-sent",
      time: 1700000000,
      seq: 10,
      rand: 20,
      data,
    }),
  }
}

function createClientStub() {
  return {
    uin: "10000",
    api: {
      getMsg: async ({ id }) => {
        if (id === "missing") throw new Error("not found")
        return {
          id,
          user: { id: "20001", name: "Alice" },
          message: [{ type: "text", data: "quoted" }],
        }
      },
      getFile: async () => ({
        data: "url",
        url: "https://example.test/resolved.bin",
      }),
    },
  }
}

test("OICQtoPhilia converts text, mention, extend, platform, markdown, reply, and quote", async () => {
  const contactable = createContactableStub()
  const converter = new OICQtoPhilia(
    contactable,
    [
      "plain",
      segment.text(""),
      segment.text("md", "**md**"),
      segment.at("all"),
      segment.at("20001"),
      segment.at("20002"),
      segment.at("20003"),
      segment.at("20004", "Dave", true),
      segment.face(14),
      segment.sface(1, "s"),
      segment.bface("bf", "b"),
      segment.dice(3),
      segment.rps(2),
      segment.flash("https://example.test/f.png"),
      segment.location(30, 120, "HZ"),
      segment.music("1", "qq"),
      segment.share("https://example.test", "T"),
      segment.json({ a: 1 }),
      segment.xml("<x/>", 1),
      segment.poke(1),
      segment.mirai("m"),
      segment.long_msg("res-1"),
      segment.markdown("# title"),
      segment.reply("m-1", "orig"),
      segment.reply("m-2"),
      { type: "platform", mode: "include", list: "OICQ", data: "raw" },
      { type: "unknown", toString: () => "fallback" },
    ],
    {
      user_id: "20001",
      message_id: "q-1",
      time: 1,
      seq: 1,
      rand: 1,
      message: "quoted-text",
    },
  )

  const out = await converter.convert()
  assert.equal(out[0].type, "reply")
  assert.equal(out[0].data, "q-1")
  assert.equal(out[0].summary, "quoted-text")
  assert.ok(out.some(s => s.type === "text" && s.data === "plain"))
  assert.ok(out.some(s => s.type === "text" && s.data === "md" && s.markdown === "**md**"))
  assert.ok(out.some(s => s.type === "mention" && s.data === "all"))
  assert.ok(out.some(s => s.type === "mention" && s.id === "20001" && s.name === "AliceCard"))
  assert.ok(out.some(s => s.type === "mention" && s.id === "20002" && s.name === "Bob"))
  assert.ok(out.some(s => s.type === "mention" && s.id === "20003" && s.name === "Carol"))
  assert.ok(out.some(s => s.type === "text" && s.data === "@Dave"))
  assert.ok(out.some(s => s.type === "extend" && s.extend === "OICQ.face"))
  assert.ok(out.some(s => s.type === "extend" && s.extend === "OICQ.sface"))
  assert.ok(out.some(s => s.type === "extend" && s.extend === "OICQ.bface"))
  assert.ok(out.some(s => s.type === "extend" && s.extend === "OICQ.dice"))
  assert.ok(out.some(s => s.type === "extend" && s.extend === "OICQ.rps"))
  assert.ok(out.some(s => s.type === "extend" && s.extend === "OICQ.flash"))
  assert.ok(out.some(s => s.type === "extend" && s.extend === "OICQ.location"))
  assert.ok(out.some(s => s.type === "extend" && s.extend === "OICQ.music"))
  assert.ok(out.some(s => s.type === "extend" && s.extend === "OICQ.share"))
  assert.ok(out.some(s => s.type === "extend" && s.extend === "OICQ.json"))
  assert.ok(out.some(s => s.type === "extend" && s.extend === "OICQ.xml"))
  assert.ok(out.some(s => s.type === "extend" && s.extend === "OICQ.poke"))
  assert.ok(out.some(s => s.type === "extend" && s.extend === "OICQ.mirai"))
  assert.ok(out.some(s => s.type === "extend" && s.extend === "OICQ.long_msg"))
  assert.ok(out.some(s => s.type === "text" && s.markdown === "# title"))
  assert.ok(out.some(s => s.type === "reply" && s.data === "m-1" && s.summary === "orig"))
  assert.ok(out.some(s => s.type === "reply" && s.data === "m-2"))
  assert.ok(out.some(s => s.type === "platform" && s.list === "OICQ"))
  assert.ok(out.some(s => s.type === "text" && s.data === "fallback"))
})

test("OICQtoPhilia converts files, media, buttons, and forward nodes", async t => {
  const tmpFile = path.join(os.tmpdir(), `philia-oicq-test-${Date.now()}.bin`)
  await fs.writeFile(tmpFile, Buffer.from("disk"))
  t.after(async () => {
    await fs.rm(tmpFile, { force: true })
  })

  const contactable = createContactableStub()
  const converter = new OICQtoPhilia(contactable, [
    { type: "file", fid: "file-id-1", file: "" },
    segment.image(Buffer.from("img")),
    segment.record(`base64://${Buffer.from("ptt").toString("base64")}`),
    segment.video("https://example.test/v.mp4"),
    segment.file(tmpFile),
    segment.file("/nonexistent/philia-missing-file.bin"),
    segment.button({
      appid: 1,
      rows: [
        {
          buttons: [
            {
              render_data: { label: "Link", visited_label: "Clicked", style: 0 },
              action: {
                type: 0,
                data: "https://example.test",
                permission: { type: 1 },
                unsupport_tips: "",
              },
            },
            {
              render_data: { label: "CB", visited_label: "", style: 0 },
              action: {
                type: 1,
                data: "cb-data",
                permission: { type: 0, specify_user_ids: ["20001"] },
                unsupport_tips: "",
              },
            },
            {
              render_data: { label: "Cmd", visited_label: "", style: 1 },
              action: {
                type: 2,
                data: "/ping",
                enter: true,
                permission: { type: 2 },
                unsupport_tips: "",
              },
            },
          ],
        },
      ],
    }),
    segment.button([[{ text: "Direct", link: "https://example.test" }]]),
    segment.fake("20001", "hello", "Alice", 1),
  ])

  const out = await converter.convert()
  assert.equal(out[0].data, "id")
  assert.equal(out[0].id, "file-id-1")
  assert.equal(out[1].type, "image")
  assert.equal(out[1].data, "binary")
  assert.equal(out[2].type, "voice")
  assert.equal(out[2].data, "binary")
  assert.equal(out[3].type, "video")
  assert.equal(out[3].data, "url")
  assert.equal(out[4].type, "file")
  assert.equal(out[4].data, "binary")
  assert.equal(out[4].binary.toString(), "disk")
  assert.equal(out[5].type, "file")
  assert.equal(out[5].data, "path")
  assert.equal(out[6].type, "button")
  assert.equal(out[6].data[0][0].link, "https://example.test")
  assert.equal(out[6].data[0][0].permission, "admin")
  assert.equal(out[6].data[0][1].callback, "cb-data")
  assert.deepEqual(out[6].data[0][1].permission, ["20001"])
  assert.equal(out[6].data[0][2].input, "/ping")
  assert.equal(out[6].data[0][2].send, true)
  assert.equal(out[7].type, "button")
  assert.equal(out[7].data[0][0].text, "Direct")
  assert.equal(out[8].type, "forward")
  assert.equal(out[8].data, "nodes")
  assert.equal(converter.response, undefined)
})

test("PhiliaToOICQ converts all Philia segments without mutating button permission", async () => {
  const client = createClientStub()
  const singlePermBtn = {
    text: "SinglePerm",
    callback: "cb",
    permission: "20001",
  }
  const passthroughBtn = { QQBot: { id: "raw-btn" } }
  const converter = new PhiliaToOICQ(client, [
    "raw-string",
    { type: "text", data: "hi", markdown: "**hi**" },
    { type: "mention", data: "all" },
    { type: "mention", data: "user", id: "10000", name: "Bot" },
    { type: "mention", data: "user", id: "20001" },
    { type: "reply", data: "m-1", summary: "orig" },
    { type: "reply", data: "missing" },
    {
      type: "button",
      data: [
        [
          passthroughBtn,
          { text: "In", input: "/cmd", send: true, permission: "admin" },
          singlePermBtn,
          { text: "Url", link: "https://example.test", permission: ["20002"] },
          { text: "Empty" },
        ],
      ],
    },
    { type: "extend", extend: "OICQ.poke", data: { type: "poke", id: 1 } },
    { type: "extend", extend: "Other.custom", data: { ok: true } },
    { type: "platform", mode: "include", list: "OICQ", data: [segment.text("a")] },
    { type: "platform", mode: "include", list: "OICQ", data: segment.text("b") },
    { type: "platform", mode: "include", list: "Milky", data: segment.text("c") },
    { type: "file", name: "a.bin", data: "id", id: "f-1" },
    { type: "image", name: "b.png", data: "path", path: "/tmp/b.png" },
    { type: "voice", name: "c.silk", data: "binary", binary: Buffer.from("v") },
    { type: "audio", name: "d.mp3", data: "url", url: "https://example.test/d.mp3" },
    { type: "video", name: "e.mp4", data: "url", url: "https://example.test/e.mp4" },
  ])

  await converter.convert()
  assert.equal(converter.atall, true)
  assert.equal(converter.atme, true)
  assert.equal(converter.source.message_id, "m-1")
  assert.equal(singlePermBtn.permission, "20001")
  assert.ok(
    converter.after.some(e => e.type === "file" && e.file === "https://example.test/resolved.bin"),
  )
  assert.ok(converter.after.some(e => e.type === "image" && e.file === "/tmp/b.png"))
  assert.ok(converter.after.some(e => e.type === "record" && Buffer.isBuffer(e.file)))
  assert.ok(converter.after.some(e => e.type === "file" && e.file === "https://example.test/d.mp3"))
  assert.ok(
    converter.after.some(e => e.type === "video" && e.file === "https://example.test/e.mp4"),
  )
  assert.ok(converter.after.some(e => e.type === "poke" && e.id === 1))
  assert.ok(converter.after.some(e => e.type === "extend" && e.extend === "Other.custom"))
})

test("segment helpers cover markdown, button, and CQ escape sequences", () => {
  assert.equal(segment.markdown("# h", { time: 1, token: "t" }).type, "markdown")
  assert.equal(segment.button([[{ text: "ok" }]]).data.length, 1)
  assert.equal(segment.button({ appid: 1, rows: [] }).content.appid, 1)
  const cq = segment.fromCqcode("[CQ:text,text=a&#44;b&#91;c&#93;&amp;d]&#91;x&#93;&amp;")
  assert.equal(cq[0].text, "a,b[c]&d")
  assert.equal(cq[1].text, "[x]&")
})

test("PhiliaToOICQ guards cyclic _file getFile recursion, preserves metadata, and maps markdown", async () => {
  let getFileCalls = 0
  const client = {
    uin: "10000",
    api: {
      getMsg: async () => undefined,
      getFile: async ({ id }) => {
        getFileCalls++
        if (id === "cyclic") return { type: "file", name: "loop.bin", data: "id", id: "cyclic", size: 42 }
        if (id === "chain-1") return { type: "file", name: "chain.bin", data: "id", id: "chain-2", size: 99 }
        return { type: "file", name: "ok.bin", data: "url", url: "https://example.test/ok.bin", size: 123 }
      },
    },
  }
  const converter = new PhiliaToOICQ(client, [
    { type: "file", name: "loop.bin", data: "id", id: "cyclic", size: 42 },
    { type: "file", name: "chain.bin", data: "id", id: "chain-1", size: 99 },
    { type: "file", name: "ok.bin", data: "id", id: "ok-1", size: 123 },
    { type: "markdown", content: "# Hello MD" },
  ])
  await converter.convert()
  assert.equal(getFileCalls, 3)
  assert.equal(converter.after[0].type, "file")
  assert.equal(converter.after[0].fid, "cyclic")
  assert.equal(converter.after[0].name, "loop.bin")
  assert.equal(converter.after[0].size, 42)
  assert.equal(converter.after[1].fid, "chain-1")
  assert.equal(converter.after[2].url, "https://example.test/ok.bin")
  assert.equal(converter.after[2].fid, "ok-1")
  assert.equal(converter.after[2].name, "ok.bin")
  assert.equal(converter.after[2].size, 123)
  assert.equal(converter.after[3].type, "markdown")
  assert.equal(converter.after[3].content, "# Hello MD")
})

test("OICQtoPhilia avoids buffering local files larger than 16 MiB", async t => {
  const largeFile = path.join(os.tmpdir(), `philia-large-${Date.now()}.bin`)
  const handle = await fs.open(largeFile, "w")
  await handle.truncate(OICQtoPhilia.MAX_INLINE_FILE_BYTES + 1)
  await handle.close()
  t.after(() => fs.rm(largeFile, { force: true }))

  const converter = new OICQtoPhilia(createContactableStub(), [segment.file(largeFile)])
  const out = await converter.convert()
  assert.equal(out[0].type, "file")
  assert.equal(out[0].data, "path")
  assert.equal(out[0].path, largeFile)
  assert.equal(out[0].binary, undefined)
  assert.equal(out[0].size, OICQtoPhilia.MAX_INLINE_FILE_BYTES + 1)
})
