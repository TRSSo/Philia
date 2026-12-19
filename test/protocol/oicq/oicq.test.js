import assert from "node:assert/strict"
import { test } from "node:test"
import { OICQtoPhilia, PhiliaToOICQ } from "../../../lib/protocol/oicq/message/converter.js"

function contact() {
  return {
    dm: false,
    target: "200",
    client: {
      gml: new Map([["200", new Map([["123", { card: "Alice", nickname: "Alice" }]])]]),
      fl: new Map(),
    },
  }
}

test("OICQ numeric user mentions map to Philia user mentions", async () => {
  const result = await new OICQtoPhilia(contact(), {
    type: "at",
    qq: 123,
  }).convert()
  assert.deepEqual(result, [{ type: "mention", data: "user", id: "123", name: "Alice" }])
})

test("Philia file data variants remain sendable OICQ file elements", async () => {
  const client = {
    uin: "1",
    api: {
      getFile: async () => ({ data: "url", url: "https://example.test/file" }),
      getMsg: async () => ({}),
    },
  }
  const converter = new PhiliaToOICQ(client, [
    { type: "file", data: "binary", binary: Buffer.from("data"), name: "a.txt" },
    { type: "file", data: "path", path: "/tmp/a.txt", name: "b.txt" },
    { type: "file", data: "url", url: "https://example.test/a", name: "c.txt" },
    { type: "file", data: "id", id: "file-id", name: "d.txt" },
  ])
  await converter.convert()
  const result = converter.after
  assert.deepEqual(result.map(i => i.type), ["file", "file", "file", "file"])
  assert.ok(Buffer.isBuffer(result[0].file))
  assert.equal(result[0].file.toString(), "data")
  assert.equal(result[1].file, "/tmp/a.txt")
  assert.equal(result[2].file, "https://example.test/a")
  assert.equal(result[3].file, "https://example.test/file")
})


test("Philia button callbacks keep their command data", async () => {
  const converter = new PhiliaToOICQ(
    { uin: "1", api: { getMsg: async () => ({}) } },
    [{ type: "button", data: [[{ text: "Run", callback: "command" }]] }],
  )
  await converter.convert()
  assert.equal(converter.after[0].data[0][0].action.data, "command")
})
