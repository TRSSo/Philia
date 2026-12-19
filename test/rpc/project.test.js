import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:net"
import { test } from "node:test"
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
