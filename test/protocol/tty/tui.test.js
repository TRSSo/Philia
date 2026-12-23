import assert from "node:assert/strict"
import fs from "node:fs/promises"
import { registerHooks } from "node:module"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import YAML from "yaml"

const prompts = {
  select: async () => "back",
  input: async () => "hello tty",
}

globalThis.__philiaTtyTui = {
  select: (...a) => prompts.select(...a),
  input: (...a) => prompts.input(...a),
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@inquirer/prompts") {
      return {
        url: "data:text/javascript,export const select = (...a) => globalThis.__philiaTtyTui.select(...a); export const input = (...a) => globalThis.__philiaTtyTui.input(...a);",
        shortCircuit: true,
      }
    }
    return nextResolve(specifier, context)
  },
})

const { Tui } = await import("../../../lib/protocol/tty/tui.js")

test("TTY Tui.sendMsg dispatches text message event and records it", async () => {
  const tui = new Tui({ name: "Philia", type: "Socket", role: "Server", path: "/tmp/unused" })
  const events = []
  tui.impl = {
    self: { id: "u1", name: "Tester" },
    event_message_map: new Map(),
    event_handle: {
      handle: event => events.push(event),
    },
  }
  prompts.input = async () => "ping"
  await tui.sendMsg()

  assert.equal(events.length, 1)
  assert.equal(events[0].summary, "ping")
  assert.deepEqual(events[0].message, [{ type: "text", data: "ping" }])
  assert.equal(tui.impl.event_message_map.get(events[0].id), events[0])
})

test("TTY Tui.setting saves, deletes, and exits back", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-tty-tui-"))
  const prev = process.cwd()
  t.after(async () => {
    process.chdir(prev)
    await fs.rm(dir, { recursive: true, force: true })
  })
  process.chdir(dir)

  const config = { name: "Philia", type: "WebSocket", role: "Server", path: 2536 }
  const tui = new Tui(config)
  const actions = ["save", "delete", "back"]
  prompts.select = async () => actions.shift()
  await tui.setting()

  assert.equal(await fs.stat("config.yml").catch(() => null), null)

  const saveActions = ["save", "back"]
  prompts.select = async () => saveActions.shift()
  await tui.setting()
  const parsed = YAML.parse(await fs.readFile("config.yml", "utf8"))
  assert.deepEqual(parsed, config)
})

test("TTY Tui.send routes sendMsg and exit actions", async () => {
  const tui = new Tui({ name: "Philia", type: "Socket", role: "Server", path: "/tmp/unused" })
  let sent = 0
  tui.sendMsg = async () => {
    sent++
  }
  prompts.select = async () => "sendMsg"
  await tui.send()
  assert.equal(sent, 1)

  const origExit = process.exit
  let exited = 0
  process.exit = () => {
    exited++
  }
  try {
    prompts.select = async () => "exit"
    await tui.send()
    assert.equal(exited, 1)
  } finally {
    process.exit = origExit
  }
})
