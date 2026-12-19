import assert from "node:assert/strict"
import { test } from "node:test"
import { PhiliaToOBv11 } from "../../../lib/protocol/onebot/v11/impl/convert/api.js"

function client(getFile) {
  return {
    api: {
      get_file: getFile,
      get_group_member_list: async () => [],
    },
  }
}

test("OneBot group member cache returns members from the requested group", async () => {
  const converter = new PhiliaToOBv11(client(async () => ({})))
  converter.group_cache.set("other-group", { id: "other-group" })
  converter.group_member_cache.set(
    "target-group",
    new Map([
      ["100", { id: "100", name: "Alice" }],
      ["200", { id: "200", name: "Bob" }],
    ]),
  )
  assert.deepEqual(await converter.getGroupMemberList({ id: "target-group" }), ["100", "200"])
})

test("OneBot getFile converts URL and base64 responses", async () => {
  let response = { url: "https://example.test/file", file_name: "a.txt", file_size: "12" }
  const converter = new PhiliaToOBv11(client(async () => response))
  assert.deepEqual(await converter.getFile({ id: "file-1" }), {
    type: "file",
    name: "a.txt",
    data: "url",
    url: "https://example.test/file",
    size: 12,
  })

  response = { base64: "base64://ZGF0YQ==", file_name: "b.txt" }
  assert.deepEqual(await converter.getFile({ id: "file-2" }), {
    type: "file",
    name: "b.txt",
    data: "binary",
    binary: "base64://ZGF0YQ==",
    size: undefined,
  })
})
