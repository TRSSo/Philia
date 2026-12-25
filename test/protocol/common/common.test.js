import assert from "node:assert/strict"
import { test } from "node:test"
import util from "node:util"
import { createAPI, EventHandle } from "../../../lib/protocol/common/index.js"

function makeLogger() {
  const errors = []
  return {
    errors,
    info: () => {},
    warn: () => {},
    error: (...args) => errors.push(args),
  }
}

function makeClient(handler = async () => undefined) {
  const calls = []
  const logger = makeLogger()
  const client = {
    calls,
    logger,
    request(name, data) {
      calls.push({ name, data })
      return handler(name, data)
    },
  }
  return client
}

function makePhilia(clients = []) {
  return { clients: new Set(clients) }
}

function makeMessageEvent(overrides = {}) {
  return {
    id: "01TESTEVENT000000000000001",
    type: "message",
    scene: "user",
    time: 1755404533.604,
    user: { id: "u1", name: "Alice" },
    message: [{ type: "text", data: "你好" }],
    summary: "你好",
    ...overrides,
  }
}

test("createAPI dynamically maps API calls, forwards payloads, and caches functions", async () => {
  const client = makeClient(async (name, data) => ({ ok: true, name, data }))
  const api = createAPI(client)

  const res = await api.sendMsg({ scene: "user", id: "tty_user", data: "hello" })
  assert.deepEqual(res, {
    ok: true,
    name: "sendMsg",
    data: { scene: "user", id: "tty_user", data: "hello" },
  })
  assert.equal(api.sendMsg, api.sendMsg)
  assert.equal(client.calls.length, 1)

  const version = await api.getVersion()
  assert.deepEqual(version, { ok: true, name: "getVersion", data: undefined })
  assert.equal(client.calls.length, 2)
})

test("createAPI avoids Promise thenable trap and ignores symbol property accesses", async () => {
  const client = makeClient(async name => {
    throw new Error(`Unexpected RPC call: ${String(name)}`)
  })
  const api = createAPI(client)

  assert.equal(api.then, undefined)
  assert.equal(api[Symbol.toStringTag], undefined)
  assert.equal(api[Symbol.for("nodejs.util.inspect.custom")], undefined)

  const resolved = await Promise.resolve(api)
  assert.equal(resolved, api)

  async function returnAPI() {
    return api
  }
  assert.equal(await returnAPI(), api)

  assert.equal(typeof util.inspect(api), "string")
  assert.equal(client.calls.length, 0)
})

test("createAPI propagates remote rejections", async () => {
  const api = createAPI({
    request: async () => {
      throw new Error("boom")
    },
  })
  await assert.rejects(() => api.getSelfInfo(), /boom/)
})

test("EventHandle receives, deduplicates, and unreceives without mutating handle objects", async () => {
  const client = makeClient(async () => "ok")
  const bus = new EventHandle(makePhilia([client]))
  const sub = { type: "message", scene: "user", handle: "onUserMsg" }

  assert.deepEqual(bus.receive([], client), [])
  assert.deepEqual(bus.receive(sub, client), [sub])
  assert.equal(sub.type, "message")
  assert.equal(sub.scene, "user")

  assert.deepEqual(bus.receive(sub, client), [sub])
  assert.deepEqual(bus.receive([], client), [sub])
  assert.deepEqual(bus.unreceive([], client), [sub])
  assert.equal(bus.handles.get("message.user").length, 1)

  bus.handle(makeMessageEvent())
  await Promise.resolve()
  assert.equal(client.calls.length, 1)
  assert.equal(client.calls[0].name, "onUserMsg")

  assert.deepEqual(bus.unreceive(sub, client), [])
  assert.equal(sub.type, "message")
  assert.equal(sub.scene, "user")
  assert.equal(bus.handles.has("message.user"), false)

  assert.deepEqual(bus.unreceive(sub, client), [])
  assert.deepEqual(bus.unreceive([], client), [])
  assert.equal(bus.handles.size, 0)
})

test("EventHandle isolates per-client subscription lists and supports empty-array query and deep filter unreceive", () => {
  const clientA = makeClient(async () => "ok")
  const clientB = makeClient(async () => "ok")
  const bus = new EventHandle(makePhilia([clientA, clientB]))

  const subA1 = { type: "message", handle: "onAllMsg" }
  const subA2 = {
    type: "notice",
    scene: "group_increase",
    handle: "onIncrease",
    uid: { mode: "include", list: ["10001", "10002"] },
    gid: { mode: "exclude", list: ["90001"] },
  }
  const subB1 = { type: "request", handle: "onReq" }

  assert.deepEqual(bus.receive([subA1, subA2], clientA), [subA1, subA2])
  assert.deepEqual(bus.receive(subB1, clientB), [subB1])

  // Empty array queries current client's registered events without modifying state
  const queriedA = bus.receive([], clientA)
  assert.deepEqual(queriedA, [subA1, subA2])
  queriedA[1].uid.list.push("mutated")
  assert.deepEqual(bus.unreceive([], clientA), [subA1, subA2])
  assert.deepEqual(bus.receive([], clientB), [subB1])

  // Unreceive with fresh deep object removes subA2 and returns remaining list for clientA
  const remainingA = bus.unreceive(
    {
      type: "notice",
      scene: "group_increase",
      handle: "onIncrease",
      uid: { mode: "include", list: ["10001", "10002"] },
      gid: { mode: "exclude", list: ["90001"] },
    },
    clientA,
  )
  assert.deepEqual(remainingA, [subA1])
  assert.deepEqual(bus.receive([], clientB), [subB1])
})

test("EventHandle matches hierarchical keys (wildcard and specific scene) and uid/gid filters", async () => {
  const client = makeClient(async () => "ok")
  const bus = new EventHandle(makePhilia([client]))

  bus.receive(
    [
      { type: "message", handle: "onAnyMessage" },
      { type: "message", scene: "group", handle: "onGroupMessage" },
      {
        type: "message",
        scene: "group",
        handle: "onFilteredUser",
        uid: { mode: "include", list: ["u2"] },
      },
      {
        type: "message",
        scene: "group",
        handle: "onFilteredGroup",
        gid: { mode: "regexp", list: "^g-9" },
      },
      {
        type: "message",
        scene: "group",
        handle: "onExcludedUser",
        uid: { mode: "exclude", list: ["u1"] },
      },
    ],
    client,
  )

  bus.handle(
    makeMessageEvent({
      scene: "group",
      user: { id: "u1", name: "Alice", card: "A" },
      group: { id: "g-99", name: "TestGroup" },
    }),
  )
  await Promise.resolve()

  const invoked = client.calls.map(c => c.name)
  assert.deepEqual(invoked, ["onAnyMessage", "onGroupMessage", "onFilteredGroup"])
})

test("EventHandle prunes disconnected clients without skipping subsequent listeners", async () => {
  const deadClient = makeClient(async () => "dead")
  const liveClient = makeClient(async () => "live")
  const bus = new EventHandle(makePhilia([liveClient]))

  bus.receive({ type: "message", scene: "user", handle: "deadHandler" }, deadClient)
  bus.receive({ type: "message", scene: "user", handle: "liveHandler" }, liveClient)

  bus.handle(makeMessageEvent())
  await Promise.resolve()

  assert.equal(deadClient.calls.length, 0)
  assert.equal(liveClient.calls.length, 1)
  assert.equal(liveClient.calls[0].name, "liveHandler")
  assert.equal(bus.handles.get("message.user").length, 1)

  bus.philia.clients.delete(liveClient)
  bus.handle(makeMessageEvent())
  assert.equal(bus.handles.has("message.user"), false)
})

test("EventHandle catches async rejections and sync throws without breaking sibling listeners", async () => {
  const asyncFailClient = makeClient(async () => {
    throw new Error("async failure")
  })
  const syncFailClient = {
    logger: makeLogger(),
    request() {
      throw new Error("sync failure")
    },
  }
  const okClient = makeClient(async () => "ok")
  const bus = new EventHandle(makePhilia([asyncFailClient, syncFailClient, okClient]))

  bus.receive({ type: "message", scene: "user", handle: "asyncFail" }, asyncFailClient)
  bus.receive({ type: "message", scene: "user", handle: "syncFail" }, syncFailClient)
  bus.receive({ type: "message", scene: "user", handle: "okHandler" }, okClient)

  bus.handle(makeMessageEvent())
  await new Promise(resolve => setImmediate(resolve))

  assert.equal(asyncFailClient.logger.errors.length, 1)
  assert.equal(syncFailClient.logger.errors.length, 1)
  assert.equal(okClient.calls.length, 1)
  assert.equal(okClient.calls[0].name, "okHandler")
})

test("EventHandle assigns monotonic seq, caps ring buffer at 256, and replays via resume_from_seq", async () => {
  const client = makeClient(async () => "ok")
  const bus = new EventHandle(makePhilia([client]))

  for (let i = 1; i <= 260; i++) {
    bus.handle(makeMessageEvent({ id: `ev-${i}`, summary: `m-${i}` }))
  }
  assert.equal(bus.seq, 260)
  assert.equal(bus.buffer.length, 256)
  assert.equal(bus.buffer[0].seq, 5)
  assert.equal(bus.buffer.at(-1).seq, 260)

  bus.receive({ type: "message", scene: "user", handle: "onReplay" }, client, 257)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(
    client.calls.map(c => c.data.seq),
    [258, 259, 260],
  )
})
