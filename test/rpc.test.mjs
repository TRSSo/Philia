import assert from "node:assert/strict"
import { EventEmitter, once } from "node:events"
import { test } from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import HTTP from "../lib/connect/common/http.js"
import SocketClient from "../lib/connect/socket/client.js"
import SocketServer from "../lib/connect/socket/server.js"
import WebSocketClient from "../lib/connect/websocket/client.js"
import WebSocketServer from "../lib/connect/websocket/server.js"

for (const transport of ["Socket", "WebSocket"]) {
  test(`${transport}: first request and bidirectional RPC`, { timeout: 10000 }, async t => {
    const retryWarnings = []
    const logger = {
      trace() {},
      debug() {},
      info() {},
      warn(...args) {
        if (String(args[0]).includes("超时")) retryWarnings.push(args)
      },
      error(...args) {
        t.diagnostic(args.map(String).join(" "))
      },
    }
    const options = { timeout: { send: 2000, idle: 500, wait: 1000 } }
    const handlers = {
      echo: data => data,
      async delayed(data) {
        await delay(20)
        return data
      },
      async callback(data, peer) {
        return await peer.request("echo", data)
      },
    }
    const isSocket = transport === "Socket"
    const server = isSocket
      ? new SocketServer(logger, handlers, options)
      : new WebSocketServer(logger, handlers, {
          ...options,
          ws: { host: "127.0.0.1", port: 0 },
        })
    if (isSocket) {
      const ready = once(server.socket, "listening")
      server.listen("tcp://127.0.0.1:0")
      await ready
    } else {
      await server.listen()
    }

    const client = new (isSocket ? SocketClient : WebSocketClient)(
      logger,
      { echo: data => data },
      options,
    )
    t.after(async () => {
      try {
        if (client.open) await client.close()
        else client.forceClose()
      } finally {
        await server.close()
      }
    })

    const { port } = (isSocket ? server.socket : server.ws).address()
    await client.connect(`${isSocket ? "tcp" : "ws"}://127.0.0.1:${port}`, 0)
    const payload = { text: "你好，Philia", number: 42 }
    assert.deepEqual(await client.request("echo", payload), payload)
    assert.deepEqual(await client.request("callback", payload), payload)
    assert.deepEqual(
      await Promise.all([
        client.request("delayed", "first"),
        client.request("echo", "second"),
        client.request("delayed", "third"),
      ]),
      ["first", "second", "third"],
    )
    await assert.rejects(client.request("missingMethod"), /不存在/)
    assert.deepEqual(await client.request("echo", payload), payload)
    assert.deepEqual(retryWarnings, [], "ordinary RPC should not require a retry")
  })
}

test("HTTP: wait for a shared result or poll without running the method again", async t => {
  const job = Promise.withResolvers()
  const failed = Promise.withResolvers()
  let calls = 0
  const logger = { trace() {}, debug() {}, info() {}, error() {} }
  const http = new HTTP({ host: "127.0.0.1", port: 0 }, logger, {
    async shared() {
      calls++
      return await job.promise
    },
    async failing() {
      const error = await failed.promise
      throw error
    },
    immediate: () => 42,
  })
  await http.start()
  t.after(async () => {
    job.resolve()
    failed.resolve(Error("test completed"))
    http.server.closeAllConnections()
    await http.stop()
  })

  const { port } = http.server.address()
  const request = path =>
    fetch(`http://127.0.0.1:${port}/${path}`, { signal: AbortSignal.timeout(3000) })

  const payload = { text: "你好，Philia" }
  assert.equal((await request("shared?id=example&async")).status, 202)
  assert.equal((await request("shared?id=example&async=1")).status, 202)
  const waitingArrived = once(http.server, "request", { signal: AbortSignal.timeout(3000) })
  const waiting = request("shared?id=example")
  await waitingArrived
  job.resolve(payload)
  const result = await waiting
  assert.equal(result.status, 200)
  assert.deepEqual(await result.json(), payload)
  assert.deepEqual(await (await request("shared?id=example&async")).json(), payload)
  assert.equal(calls, 1)

  assert.equal((await request("failing?id=failed&async")).status, 202)
  const errorArrived = once(http.server, "request", { signal: AbortSignal.timeout(3000) })
  const waitingForError = request("failing?id=failed")
  await errorArrived
  failed.resolve(Error("expected test error"))
  const error = await waitingForError
  assert.equal(error.status, 500)
  assert.match((await error.json()).message, /expected test error/)
  assert.equal((await request("failing?id=failed&async")).status, 500)

  const immediate = await request("immediate?async")
  assert.equal(immediate.status, 200)
  assert.equal(await immediate.json(), 42)
})

for (const transport of ["Socket", "WebSocket"]) {
  test(`${transport}: reconnect does not replay unfinished calls`, { timeout: 7000 }, async t => {
    const connections = new EventEmitter()
    const options = { timeout: { send: 1000, idle: 1500, wait: 2500 } }
    const serverOptions = { ...options, connected_fn: () => connections.emit("server-ready") }
    const logger = {
      trace() {},
      debug() {},
      info() {},
      warn() {},
      error(...args) {
        t.diagnostic(args.map(String).join(" "))
      },
    }
    const started = [Promise.withResolvers(), Promise.withResolvers()]
    const finish = Promise.withResolvers()
    const calls = [0, 0]
    const handlers = index => ({
      echo: data => data,
      async hold(data) {
        calls[index]++
        started[index].resolve()
        await finish.promise
        return data
      },
    })
    const isSocket = transport === "Socket"
    const server = isSocket
      ? new SocketServer(logger, handlers(0), serverOptions)
      : new WebSocketServer(logger, handlers(0), {
          ...serverOptions,
          ws: { host: "127.0.0.1", port: 0 },
        })
    if (isSocket) {
      const ready = once(server.socket, "listening")
      server.listen("tcp://127.0.0.1:0")
      await ready
    } else {
      await server.listen()
    }

    const client = new (isSocket ? SocketClient : WebSocketClient)(logger, handlers(1), {
      ...options,
      connected_fn: () => connections.emit("client-ready"),
    })
    t.after(async () => {
      finish.resolve()
      try {
        if (client.open) await client.close()
        else client.forceClose()
      } finally {
        await server.close()
      }
    })

    const { port } = (isSocket ? server.socket : server.ws).address()
    const waitReady = () =>
      Promise.all(
        ["server-ready", "client-ready"].map(event =>
          once(connections, event, { signal: AbortSignal.timeout(4500) }),
        ),
      )
    const ready = waitReady()
    client.connect(`${isSocket ? "tcp" : "ws"}://127.0.0.1:${port}`)
    await ready

    const [oldPeer] = server.clients
    const pending = Promise.all([
      assert.rejects(client.request("hold", "client call"), { code: "RPC_DISCONNECTED" }),
      assert.rejects(oldPeer.request("hold", "server call"), { code: "RPC_DISCONNECTED" }),
    ])
    await Promise.all(started.map(item => item.promise))
    const reconnected = waitReady()
    await oldPeer.close()
    await pending
    await reconnected

    const [newPeer] = server.clients
    assert.notEqual(newPeer, oldPeer)
    finish.resolve()
    assert.equal(await client.request("echo", "fresh client call"), "fresh client call")
    assert.equal(await newPeer.request("echo", "fresh server call"), "fresh server call")
    assert.deepEqual(calls, [1, 1])
    await client.close()
    await assert.rejects(client.request("echo", "after close"), { code: "RPC_DISCONNECTED" })
  })
}

for (const transport of ["Socket", "WebSocket"]) {
  test(`${transport}: retrying an acknowledged call does not block later calls`, {
    timeout: 6000,
  }, async t => {
    const ready = Promise.withResolvers()
    const finish = Promise.withResolvers()
    const retried = Promise.withResolvers()
    const logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }
    const options = { timeout: { send: 2000, idle: 3000, wait: 100 }, connected_fn: ready.resolve }
    let executions = 0
    const handlers = {
      echo: value => value,
      async hold() {
        executions++
        return await finish.promise
      },
    }
    const isSocket = transport === "Socket"
    const server = isSocket
      ? new SocketServer(logger, handlers, options)
      : new WebSocketServer(logger, handlers, {
          ...options,
          ws: { host: "127.0.0.1", port: 0 },
        })
    if (isSocket) {
      const listening = once(server.socket, "listening")
      server.listen("tcp://127.0.0.1:0")
      await listening
    } else {
      await server.listen()
    }
    const client = new (isSocket ? SocketClient : WebSocketClient)(logger, {}, options)
    t.after(async () => {
      finish.resolve("done")
      try {
        if (client.open) await client.close()
        else client.forceClose()
      } finally {
        await server.close()
      }
    })
    const { port } = (isSocket ? server.socket : server.ws).address()
    await client.connect(`${isSocket ? "tcp" : "ws"}://127.0.0.1:${port}`, 0)
    await ready.promise

    let sends = 0
    const send = client.send.bind(client)
    client.send = message => {
      if (message.name === "hold" && ++sends === 2) {
        retried.resolve(client.request("echo", "not blocked"))
      }
      return send(message)
    }
    const held = client.request("hold")
    held.catch(() => {})
    const bounded = (promise, what) => {
      const ac = new AbortController()
      return Promise.race([
        promise,
        delay(1000, undefined, { signal: ac.signal }).then(() => assert.fail(what)),
      ]).finally(() => ac.abort())
    }
    assert.equal(await bounded(retried.promise, "later request blocked by retry"), "not blocked")
    finish.resolve("done")
    assert.equal(await held, "done")
    assert.equal(executions, 1)
  })
}
