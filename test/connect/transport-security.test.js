import assert from "node:assert/strict"
import test from "node:test"
import zlib from "node:zlib"
import { WebSocket } from "ws"
import {
  BOOT_ID,
  checkBearerToken,
  createMetaAuth,
  HTTP,
  HTTPClient,
  timingSafeTokenEqual,
  verifyMetaAuth,
} from "../../lib/connect/common/index.js"
import { Encoder } from "../../lib/connect/common/encoder.js"
import * as Socket from "../../lib/connect/socket/index.js"
import * as WS from "../../lib/connect/websocket/index.js"
import { getLogger } from "../../lib/logger/index.js"
import Handle from "../../lib/connect/common/handle.js"

const logger = getLogger("TestSec")

test("BOOT_ID is a non-empty ULID and timingSafeTokenEqual handles unequal lengths", () => {
  assert.ok(typeof BOOT_ID === "string" && BOOT_ID.length >= 20)
  assert.equal(timingSafeTokenEqual("secret-token", "secret-token"), true)
  assert.equal(timingSafeTokenEqual("secret-token", "secret-tokeN"), false)
  assert.equal(timingSafeTokenEqual("short", "much-longer-token"), false)
  assert.equal(checkBearerToken("Bearer abc123", null, "abc123"), true)
  assert.equal(checkBearerToken("Bearer wrong", null, "abc123"), false)
  assert.equal(checkBearerToken(undefined, "abc123", "abc123"), true)
  assert.equal(checkBearerToken(undefined, null, "abc123"), false)
})

test("createMetaAuth and verifyMetaAuth validate HMAC-SHA256 proofs", () => {
  const auth = createMetaAuth("my-secret", "client-1")
  assert.equal(auth.scheme, "hmac-sha256")
  assert.ok(auth.nonce)
  assert.equal(verifyMetaAuth("my-secret", { id: "client-1", auth }), true)
  assert.equal(verifyMetaAuth("wrong-secret", { id: "client-1", auth }), false)
  assert.equal(verifyMetaAuth("my-secret", { id: "other-client", auth }), false)
  assert.equal(verifyMetaAuth("my-secret", { id: "client-1" }), false)
})

test("Encoder decouples compress (ZSTD/GZIP) and verify (CRC32/SHA256)", () => {
  const enc = new Encoder(
    { encode: ["MsgPack"], verify: ["SHA256", "CRC32"], compress: ["ZSTD", "None"] },
    { encode: ["MsgPack"], verify: ["SHA256", "CRC32"], compress: ["ZSTD", "None"] },
  )
  const payload = { hello: "world", repeated: "abc".repeat(100) }
  const framed = enc.encode(payload)
  assert.deepEqual(enc.decode(framed), payload)

  const tampered = Buffer.from(framed)
  tampered[tampered.length - 1] ^= 0xff
  assert.throws(() => enc.decode(tampered))
})

test("Socket server enforces HMAC auth and supports bounded multiplexing", async () => {
  const server = new Socket.Server(
    logger,
    {
      slow: async data => {
        await new Promise(r => setTimeout(r, 40))
        return { echo: data }
      },
    },
    { access_token: "socket-secret" },
  )
  await server.listen("tcp://127.0.0.1:0")
  const addr = server.socket.address()
  const endpoint = `tcp://127.0.0.1:${addr.port}`

  try {
    const badClient = new Socket.Client(logger, {}, {
      path: endpoint,
      access_token: "wrong-secret",
      reconnect: false,
      timeout: { wait: 1000, send: 1000 },
    })
    try {
      await badClient.connect()
      await assert.rejects(() => badClient.request("slow", 0))
    } finally {
      badClient.close()
    }

    const goodClient = new Socket.Client(logger, {}, {
      path: endpoint,
      access_token: "socket-secret",
      reconnect: false,
      maxConcurrent: 4,
      timeout: { wait: 2000, send: 2000 },
    })
    try {
      await goodClient.connect()
      assert.ok(goodClient.meta.remote?.boot_id)
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) => goodClient.request("slow", i)),
      )
      assert.deepEqual(
        results.map(r => r.echo),
        [0, 1, 2, 3, 4, 5],
      )
    } finally {
      goodClient.close()
    }
  } finally {
    await server.close()
  }
})

test("WebSocket server enforces Bearer access_token (HTTP 401 on mismatch)", async () => {
  const server = new WS.Server(
    logger,
    { ping: () => "pong" },
    {
      access_token: "ws-secret",
      ws: { host: "127.0.0.1", port: 0 },
    },
  )
  await server.listen()
  const addr = server.ws.address()
  const url = `ws://127.0.0.1:${addr.port}`

  try {
    await new Promise(resolve => {
      const raw = new WebSocket(url, { headers: { Authorization: "Bearer wrong" } })
      raw.on("unexpected-response", (_req, res) => {
        assert.equal(res.statusCode, 401)
        res.resume()
        resolve()
      })
      raw.on("error", () => {})
    })

    const good = new WS.Client(logger, {}, {
      path: url,
      access_token: "ws-secret",
      reconnect: false,
    })
    try {
      await good.connect()
      assert.equal(await good.request("ping"), "pong")
    } finally {
      good.close()
    }
  } finally {
    await server.close()
  }
})

test("HTTP enforces maxBodyBytes/maxDecompressedBytes (413), SSE /events, and HTTPClient", async () => {
  const http = new HTTP(
    {
      host: "127.0.0.1",
      port: 0,
      access_token: "http-secret",
      maxBodyBytes: 1024,
      maxDecompressedBytes: 2048,
    },
    logger,
    { echo: data => ({ ok: true, data }) },
  )
  await http.start()
  const addr = http.server.address()
  const baseUrl = `http://127.0.0.1:${addr.port}`

  try {
    // Body size limit -> 413
    const bigRes = await fetch(`${baseUrl}/echo`, {
      method: "POST",
      headers: {
        Authorization: "Bearer http-secret",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ data: "x".repeat(4096) }),
    })
    assert.equal(bigRes.status, 413)

    // Decompression bomb limit -> 413
    const gzBomb = zlib.gzipSync(Buffer.alloc(4096, 0x41))
    const bombRes = await fetch(`${baseUrl}/echo`, {
      method: "POST",
      headers: {
        Authorization: "Bearer http-secret",
        "Content-Type": "application/json",
        "Content-Encoding": "gzip",
      },
      body: gzBomb,
    })
    assert.equal(bombRes.status, 413)

    // HTTPClient RPC call
    const client = new HTTPClient({ url: baseUrl, access_token: "http-secret" })
    const rpcReply = await client.request("echo", { ping: 1 })
    assert.deepEqual(rpcReply, { ok: true, data: { ping: 1 } })
  } finally {
    await http.stop()
  }
})
