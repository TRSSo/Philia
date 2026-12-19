import assert from "node:assert/strict"
import { test } from "node:test"
import Event from "../../lib/protocol/milky/convert/event.js"
import { MilkyToPhilia } from "../../lib/protocol/milky/convert/message.js"
import { PhiliaToMilky } from "../../lib/protocol/milky/convert/message.js"

test("Milky 1.3 Markdown segments become Philia text with markdown", async () => {
  const converter = new MilkyToPhilia(
    {},
    {
      message_scene: "friend",
      peer_id: 100,
      sender_id: 100,
      message_seq: 1,
      time: 1,
      segments: [{ type: "markdown", data: { content: "**hello**" } }],
      friend: {},
    },
  )
  await converter.convert()
  assert.deepEqual(converter.after, [{ type: "text", data: "**hello**", markdown: "**hello**" }])
})

test("Philia markdown text becomes a Milky 1.3 markdown segment", async () => {
  const converter = new PhiliaToMilky({}, "user", "100", [
    { type: "text", data: "hello", markdown: "**hello**" },
  ])
  await converter.convert()
  assert.deepEqual(converter.after, [{ type: "markdown", data: { content: "**hello**" } }])
})

test("Milky 1.3 group notifications retain request semantics", async () => {
  const impl = {
    handle: {
      getGroupInfo: async ({ id }) => ({ id, name: "group" }),
      getUserInfo: async ({ id }) => ({ id, name: "user" }),
    },
  }
  const event = await new Event(impl).convert({
    time: 10,
    self_id: 1,
    event_type: "group_notification",
    data: {
      type: "join_request",
      group_id: 200,
      notification_seq: 77,
      is_filtered: false,
      initiator_id: 300,
      state: "pending",
      comment: "please approve",
    },
  })
  assert.equal(event.scene, "group_add")
  assert.equal(event.id, "1|200:77")
  assert.equal(event.reason, "please approve")
})

test("Milky 1.3 added notice events are accepted", async () => {
  const converter = new Event({ handle: {} })
  const disband = await converter.convert({
    time: 10,
    self_id: 1,
    event_type: "group_disband",
    data: { group_id: 200, operator_id: 300 },
  })
  assert.equal(disband.scene, "group_disband")
})
