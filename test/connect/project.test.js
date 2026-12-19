import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:net"
import { test } from "node:test"
import SocketServer from "../../lib/connect/socket/server.js"
import WebSocketServer from "../../lib/connect/websocket/server.js"
import { Project } from "../../lib/project/project/philia.js"

function makeProject(path, handles = { echo: () => "ready" }) {
  const project = new Project(
    {
      name: "Philia",
      type: "Socket",
      role: "Server",
      path,
      http: { host: "127.0.0.1", port: 0 },
    },
    handles,
  )
  project.logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }
  return project
}

async function cleanup(project) {
  project.http?.server.closeAllConnections()
  await project.stop()
}

test("Project start waits for TCP and HTTP listeners", { timeout: 3000 }, async t => {
  const project = makeProject("tcp://127.0.0.1:0")
  t.after(() => cleanup(project))
  await project.start()
  const ready = project.http?.server.address()
  assert.ok(project.server.socket.listening)
  assert.ok(ready, "HTTP should already be listening")
  const response = await fetch(`http://127.0.0.1:${ready.port}/echo`, {
    signal: AbortSignal.timeout(1500),
  })
  assert.equal(await response.json(), "ready")
})

test("Project start reports TCP bind failure and closes the HTTP listener", {
  timeout: 3000,
}, async t => {
  const occupied = createServer()
  occupied.listen(0, "127.0.0.1")
  await once(occupied, "listening")
  const { port } = occupied.address()
  const project = makeProject(`tcp://127.0.0.1:${port}`)
  t.after(async () => {
    await cleanup(project)
    await new Promise(resolve => occupied.close(resolve))
  })
  await assert.rejects(async () => project.start(), { code: "EADDRINUSE" })
  assert.equal(project.http?.server.listening ?? false, false)
  project.config.path = "tcp://127.0.0.1:0"
  await project.start()
  assert.ok(project.server.socket.listening)
  assert.ok(project.http.server.listening)
})

test("Project stop waits for an active HTTP reply", { timeout: 3000 }, async t => {
  const arrived = Promise.withResolvers()
  const answer = Promise.withResolvers()
  const project = makeProject("tcp://127.0.0.1:0", {
    echo() {
      arrived.resolve()
      return answer.promise
    },
  })
  await project.start()
  t.after(async () => {
    answer.resolve("done")
    await cleanup(project)
  })
  const { port } = project.http.server.address()
  const response = fetch(`http://127.0.0.1:${port}/echo`, { signal: AbortSignal.timeout(1500) })
  await arrived.promise
  let stopped = false
  const transportClosed = once(project.server.socket, "close")
  const stopping = project.stop().then(() => {
    stopped = true
  })
  await transportClosed
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(stopped, false)
  answer.resolve("done")
  const reply = await response
  assert.equal(reply.headers.get("connection"), "close")
  assert.equal(await reply.json(), "done")
  await stopping
  assert.equal(project.http.server.listening, false)
})

test("Project start reports HTTP bind failure without starting TCP", { timeout: 3000 }, async t => {
  const occupied = createServer()
  occupied.listen(0, "127.0.0.1")
  await once(occupied, "listening")
  t.after(() => new Promise(resolve => occupied.close(resolve)))
  const project = makeProject("tcp://127.0.0.1:0")
  t.after(() => cleanup(project))
  project.config.http.port = occupied.address().port
  await assert.rejects(project.start(), { code: "EADDRINUSE" })
  assert.equal(project.server, undefined)
  assert.equal(project.http, undefined)
})

test("Project rejects a second start without replacing live listeners", {
  timeout: 3000,
}, async t => {
  const project = makeProject("tcp://127.0.0.1:0")
  await project.start()
  const server = project.server
  const http = project.http
  t.after(async () => {
    if (server !== project.server) await server.close()
    if (http !== project.http) await http.stop()
    await cleanup(project)
  })

  await assert.rejects(project.start(), { message: "Philia 项目已启动或正在启动" })
  assert.equal(project.server, server)
  assert.equal(project.http, http)
  assert.ok(server.socket.listening)
  assert.ok(http.server.listening)

  await project.stop()
  assert.equal(server.socket.listening, false)
  assert.equal(http.server.listening, false)
  await project.start()
  assert.ok(project.server.socket.listening)
  assert.ok(project.http.server.listening)
})

test("Project rejects overlapping starts and waits for startup before stopping", {
  timeout: 3000,
}, async t => {
  const project = makeProject("tcp://127.0.0.1:0")
  const release = Promise.withResolvers()
  const httpStart = project.httpStart.bind(project)
  let attempts = 0
  project.httpStart = async () => {
    if (++attempts > 1) throw Error("a second HTTP listener was requested")
    await release.promise
    await httpStart()
  }
  const starting = project.start()
  let stopped = false
  const stopping = project.stop().then(() => {
    stopped = true
  })
  t.after(async () => {
    release.resolve()
    await Promise.allSettled([starting, stopping])
    await cleanup(project)
  })

  await assert.rejects(project.start(), { message: "Philia 项目已启动或正在启动" })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(stopped, false)
  const alsoStopping = project.stop()
  release.resolve()
  await Promise.all([starting, stopping, alsoStopping])
  assert.equal(attempts, 1)
  assert.equal(project.server.socket.listening, false)
  assert.equal(project.http.server.listening, false)
})

for (const type of ["Socket", "WebSocket"]) {
  test(`Project ${type} client startup rolls back earlier connections after a bad address`, {
    timeout: 3000,
  }, async t => {
    const logger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} }
    const isSocket = type === "Socket"
    const handles = { echo: () => "ready" }
    const server = isSocket
      ? new SocketServer(logger, handles)
      : new WebSocketServer(logger, handles, { ws: { host: "127.0.0.1", port: 0 } })
    await (isSocket ? server.listen("tcp://127.0.0.1:0") : server.listen())
    const { port } = (isSocket ? server.socket : server.ws).address()
    const url = `${isSocket ? "tcp" : "ws"}://127.0.0.1:${port}`
    const bad = isSocket ? "tcp://127.0.0.1" : "ws://["
    const connected = Promise.withResolvers()
    const project = new Project({
      name: "Philia",
      type,
      role: "Client",
      path: [url, bad],
      http: { host: "127.0.0.1", port: 0 },
      opts: { connected_fn: connected.resolve },
    })
    project.logger = logger
    const attempted = []
    const add = project.clients.add.bind(project.clients)
    t.mock.method(project.clients, "add", client => {
      attempted.push(client)
      return add(client)
    })
    t.after(async () => {
      for (const client of attempted) client.forceClose()
      await project.stop()
      await server.close()
    })

    await assert.rejects(project.start(), isSocket ? /无效的 TCP 地址/ : /Invalid URL/)
    assert.equal(project.http, undefined)
    assert.equal(project.clients.size, 0)
    assert.equal(attempted.length, 2)
    assert.ok(attempted.every(client => !client.reconnect_allow))

    project.config.path = [url]
    await project.start()
    const client = await connected.promise
    assert.equal(client, attempted[2])
    assert.equal(await client.request("echo"), "ready")
    assert.equal(server.clients.size, 1)
  })
}
