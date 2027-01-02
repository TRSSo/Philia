import assert from "node:assert/strict"
import fss from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { WebSocket } from "ws"
import HTTP, { redactHeaders, redactUrlQuery } from "../../lib/connect/common/http.js"
import * as Socket from "../../lib/connect/socket/index.js"
import * as WS from "../../lib/connect/websocket/index.js"
import { getLogger } from "../../lib/logger/index.js"

const logger = getLogger("TestHardening")

test("socket client rejects oversized header and chunk continuation during handshake", async () => {
  const server = new Socket.Server(logger, { ping: () => "pong", echo: d => d })
  await server.listen("tcp://127.0.0.1:0")
  const port = server.socket.address().port
  try {
    // 1. Payload length > 64 KiB rejected immediately
    await new Promise(resolve => {
      const sock = net.createConnection(port, "127.0.0.1")
      const hdr = Buffer.alloc(4)
      hdr.writeUInt32BE(64 * 1024 + 1, 0)
      sock.resume()
      sock.once("connect", () => sock.write(hdr))
      sock.once("close", resolve)
      sock.on("error", () => {})
    })

    // 2. 0xFFFF_FFFF chunk continuation rejected immediately during handshake
    await new Promise(resolve => {
      const sock = net.createConnection(port, "127.0.0.1")
      const hdr = Buffer.alloc(4)
      hdr.writeUInt32BE(0xffffffff, 0)
      sock.resume()
      sock.once("connect", () => sock.write(hdr))
      sock.once("close", resolve)
      sock.on("error", () => {})
    })

    // Server remains healthy for a valid client (including >64KiB post-handshake frames)
    const client = new Socket.Client(
      logger,
      {},
      { path: `tcp://127.0.0.1:${port}`, reconnect: false },
    )
    try {
      await client.connect()
      assert.equal(await client.request("ping"), "pong")
      const bigPayload = "x".repeat(80 * 1024)
      assert.equal(await client.request("echo", bigPayload), bigPayload)
    } finally {
      await client.close()
    }
  } finally {
    await server.close()
  }
})

test("socket client rejects oversized post-handshake frame", async () => {
  const server = new Socket.Server(logger, { ping: () => "pong" }, { maxFrameBytes: 4096 })
  await server.listen("tcp://127.0.0.1:0")
  const port = server.socket.address().port
  try {
    const client = new Socket.Client(
      logger,
      {},
      { path: `tcp://127.0.0.1:${port}`, reconnect: false, maxFrameBytes: 4096 },
    )
    await client.connect()
    assert.equal(await client.request("ping"), "pong")

    const oversized = Buffer.alloc(4)
    oversized.writeUInt32BE(4097, 0)
    const closed = new Promise(resolve => client.event.once("close", resolve))
    client.write(Buffer.alloc(4097, 0x41))
    await closed
    assert.equal(client.open, false)
  } finally {
    await server.close()
  }
})

test("socket server enforces maxHandshaking concurrency budget", async () => {
  const server = new Socket.Server(
    logger,
    { ping: () => "pong" },
    { maxHandshaking: 3, timeout: { send: 300, wait: 1000 } },
  )
  await server.listen("tcp://127.0.0.1:0")
  const port = server.socket.address().port
  const rawSockets = []
  try {
    let closedCount = 0
    for (let i = 0; i < 12; i++) {
      const s = net.createConnection(port, "127.0.0.1")
      s.on("error", () => {})
      s.once("close", () => {
        closedCount++
      })
      rawSockets.push(s)
    }
    await new Promise(r => setTimeout(r, 120))
    assert.ok(closedCount >= 9, `expected at least 9 excess sockets closed, got ${closedCount}`)

    // Clean up held idle sockets and verify a valid client connects
    for (const s of rawSockets) s.destroy()
    await new Promise(r => setTimeout(r, 100))

    const client = new Socket.Client(
      logger,
      {},
      { path: `tcp://127.0.0.1:${port}`, reconnect: false },
    )
    try {
      await client.connect()
      assert.equal(await client.request("ping"), "pong")
    } finally {
      await client.close()
    }
  } finally {
    for (const s of rawSockets) s.destroy()
    await server.close()
  }
})

test("websocket server enforces maxHandshaking and pre-handshake message limit", async () => {
  const server = new WS.Server(
    logger,
    { ping: () => "pong" },
    { maxHandshaking: 2, ws: { host: "127.0.0.1", port: 0 } },
  )
  await server.listen()
  const port = server.ws.address().port
  const url = `ws://127.0.0.1:${port}`
  const idle = []
  try {
    // 1. Oversized pre-handshake message rejected
    await new Promise(resolve => {
      const raw = new WebSocket(url)
      raw.once("open", () => raw.send(Buffer.alloc(64 * 1024 + 1, 0x42)))
      raw.once("close", resolve)
      raw.on("error", () => {})
    })

    // 2. Handshaking concurrency cap
    let terminated = 0
    for (let i = 0; i < 6; i++) {
      const raw = new WebSocket(url)
      raw.on("error", () => {})
      raw.once("close", () => {
        terminated++
      })
      idle.push(raw)
    }
    await new Promise(r => setTimeout(r, 200))
    assert.ok(terminated >= 4, `expected at least 4 excess WS connections terminated, got ${terminated}`)

    for (const ws of idle) ws.terminate()
    await new Promise(r => setTimeout(r, 100))

    const good = new WS.Client(logger, {}, { path: url, reconnect: false })
    try {
      await good.connect()
      assert.equal(await good.request("ping"), "pong")
    } finally {
      await good.close()
    }
  } finally {
    for (const ws of idle) ws.terminate()
    await server.close()
  }
})

test("unix socket startup liveness probe and close (dev, ino) ownership guard", async () => {
  if (process.platform === "win32") return
  const dir = fss.mkdtempSync(path.join(os.tmpdir(), "philia-uds-guard-"))
  const sockPath = path.join(dir, "test.sock")
  const uri = `unix://${sockPath}`

  const serverA = new Socket.Server(logger, { who: () => "A" })
  let serverB
  try {
    await serverA.listen(uri)

    // Starting another server on the live socket must fail with EADDRINUSE without unlinking A
    const duplicate = new Socket.Server(logger, { who: () => "DUP" })
    await assert.rejects(
      () => duplicate.listen(uri),
      err => err && err.code === "EADDRINUSE",
    )
    const clientA = new Socket.Client(logger, {}, { path: uri, reconnect: false })
    try {
      await clientA.connect()
      assert.equal(await clientA.request("who"), "A")
    } finally {
      await clientA.close()
    }

    // Simulate path replacement by Server B (new inode) while Server A is still open
    fss.unlinkSync(sockPath)
    serverB = new Socket.Server(logger, { who: () => "B" })
    await serverB.listen(uri)
    const statB = fss.lstatSync(sockPath)

    // Closing Server A MUST NOT unlink Server B's socket inode
    await serverA.close()
    assert.ok(fss.existsSync(sockPath), "Server B socket file must remain after Server A closes")
    const statAfter = fss.lstatSync(sockPath)
    assert.equal(statAfter.dev, statB.dev)
    assert.equal(statAfter.ino, statB.ino)

    const clientB = new Socket.Client(logger, {}, { path: uri, reconnect: false })
    try {
      await clientB.connect()
      assert.equal(await clientB.request("who"), "B")
    } finally {
      await clientB.close()
    }

    // Closing Server B cleanly removes its own socket; verify stale socket cleanup works
    await serverB.close()
    serverB = undefined

    // Create a genuinely stale socket file (listen then close raw server while keeping the inode)
    const staleSock = path.join(dir, "stale.sock")
    const staleKeep = path.join(dir, "stale.sock.keep")
    const staleUri = `unix://${staleSock}`
    await new Promise(resolve => {
      const s = net.createServer()
      s.listen(staleSock, () => {
        fss.linkSync(staleSock, staleKeep)
        s.close(resolve)
        fss.renameSync(staleKeep, staleSock)
      })
    })
    assert.ok(fss.lstatSync(staleSock).isSocket())

    const serverC = new Socket.Server(logger, { who: () => "C" })
    try {
      await serverC.listen(staleUri)
      const clientC = new Socket.Client(logger, {}, { path: staleUri, reconnect: false })
      try {
        await clientC.connect()
        assert.equal(await clientC.request("who"), "C")
      } finally {
        await clientC.close()
      }
    } finally {
      await serverC.close()
    }
  } finally {
    await serverA.close().catch(() => {})
    if (serverB) await serverB.close().catch(() => {})
    fss.rmSync(dir, { recursive: true, force: true })
  }
})

test("HTTP redactHeaders, redactUrlQuery, and error log redaction", async () => {
  const redacted = redactHeaders({
    Authorization: "Bearer super-secret",
    "Proxy-Authorization": "Basic abc",
    Cookie: "session=xyz",
    "Set-Cookie": ["a=b"],
    "X-API-Key": "k1",
    "X-Auth-Token": "k2",
    "X-Philia-Token": "k3",
    "X-Access-Token": "k4",
    "Content-Type": "application/json",
  })
  assert.equal(redacted.Authorization, "[REDACTED]")
  assert.equal(redacted["Proxy-Authorization"], "[REDACTED]")
  assert.equal(redacted.Cookie, "[REDACTED]")
  assert.equal(redacted["Set-Cookie"], "[REDACTED]")
  assert.equal(redacted["X-API-Key"], "[REDACTED]")
  assert.equal(redacted["X-Auth-Token"], "[REDACTED]")
  assert.equal(redacted["X-Philia-Token"], "[REDACTED]")
  assert.equal(redacted["X-Access-Token"], "[REDACTED]")
  assert.equal(redacted["Content-Type"], "application/json")

  assert.equal(
    redactUrlQuery("/events?access_token=topsecret&resume_from_seq=5"),
    "/events?access_token=%5BREDACTED%5D&resume_from_seq=5",
  )

  const logs = []
  const fakeLogger = {
    info: (...args) => logs.push(["info", ...args]),
    warn: (...args) => logs.push(["warn", ...args]),
    error: (...args) => logs.push(["error", ...args]),
    debug: (...args) => logs.push(["debug", ...args]),
    trace: () => {},
  }
  const server = new HTTP(
    { host: "127.0.0.1", port: 0 },
    fakeLogger,
    {
      bad_reply: () => {
        const x = { secret: "NEVER_LOG_RAW_RESPONSE" }
        x.self = x
        return x
      },
    },
  )
  await server.start()
  const baseUrl = `http://127.0.0.1:${server.server.address().port}`
  try {
    const badBodyRes = await fetch(`${baseUrl}/bad_reply`, {
      method: "POST",
      headers: {
        Authorization: "Bearer LEAK_AUTH_TOKEN",
        Cookie: "LEAK_COOKIE=1",
        "X-Api-Key": "LEAK_API_KEY",
        "Content-Type": "application/json",
      },
      body: "{not-json",
    })
    assert.equal(badBodyRes.status, 400)

    const encErrRes = await fetch(`${baseUrl}/bad_reply`, {
      method: "POST",
      headers: {
        Authorization: "Bearer LEAK_AUTH_TOKEN_2",
        "Content-Type": "application/json",
      },
      body: "{}",
    })
    assert.equal(encErrRes.status, 500)

    const serialized = JSON.stringify(logs, (_k, v) => (v instanceof Error ? v.message : v))
    assert.ok(!serialized.includes("LEAK_AUTH_TOKEN"))
    assert.ok(!serialized.includes("LEAK_COOKIE"))
    assert.ok(!serialized.includes("LEAK_API_KEY"))
    assert.ok(!serialized.includes("LEAK_AUTH_TOKEN_2"))
    assert.ok(!serialized.includes("NEVER_LOG_RAW_RESPONSE"))
    assert.ok(serialized.includes("[REDACTED]"))
  } finally {
    await server.stop()
  }
})
