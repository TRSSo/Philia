import assert from "node:assert/strict"
import { test } from "node:test"
import { OBv11toPhilia } from "../../../lib/protocol/onebot/v11/app/message.js"

test("OneBot application message converter preserves supported segments", () => {
  const message = new OBv11toPhilia([
    "hello",
    { type: "at", data: { qq: "123", name: "Alice" } },
    { type: "reply", data: { id: "9", text: "quoted" } },
    { type: "image", data: { file: "https://example.test/a.png" } },
    { type: "face", data: { id: "1" } },
  ]).convert().after

  assert.deepEqual(message, [
    { type: "text", data: "hello" },
    { type: "mention", data: "user", id: "123", name: "Alice" },
    { type: "reply", data: "9", summary: "quoted" },
    { type: "image", data: "url", url: "https://example.test/a.png", name: "https://example.test/a.png" },
    {
      type: "extend",
      extend: "OneBotv11.face",
      data: { type: "face", data: { id: "1" } },
    },
  ])
})

test("OneBot application message converter does not silently drop unknown segments", () => {
  assert.deepEqual(new OBv11toPhilia({ type: "future", data: {} }).convert().after, [
    { type: "text", data: "[object Object]" },
  ])
})
