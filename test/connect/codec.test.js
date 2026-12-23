import assert from "node:assert/strict"
import { test } from "node:test"
import { compress, Encoder, encoder, verify } from "../../lib/connect/common/encoder.js"
import { parseTcpAddress } from "../../lib/connect/socket/address.js"

test("parseTcpAddress: valid IPv4, hostname, IPv6, and ephemeral ports", () => {
  assert.deepEqual(parseTcpAddress("tcp://127.0.0.1:8080"), { host: "127.0.0.1", port: 8080 })
  assert.deepEqual(parseTcpAddress("tcp://example.com:9000"), { host: "example.com", port: 9000 })
  assert.deepEqual(parseTcpAddress("tcp://127.0.0.1:0"), { host: "127.0.0.1", port: 0 })
  assert.deepEqual(parseTcpAddress("tcp://127.0.0.1:65535"), { host: "127.0.0.1", port: 65535 })
  assert.deepEqual(parseTcpAddress("tcp://:8080"), { host: "", port: 8080 })
  assert.deepEqual(parseTcpAddress("tcp://[::1]:8080"), { host: "::1", port: 8080 })
  assert.deepEqual(parseTcpAddress("tcp://[::]:0"), { host: "::", port: 0 })
  assert.deepEqual(parseTcpAddress("tcp://[fe80::1]:1234"), { host: "fe80::1", port: 1234 })
})

test("parseTcpAddress: rejects out-of-range ports and invalid addresses or protocols", () => {
  for (const invalidPort of ["tcp://127.0.0.1:65536", "tcp://[::1]:99999"]) {
    assert.throws(() => parseTcpAddress(invalidPort), RangeError, invalidPort)
  }

  for (const invalid of [
    "",
    "127.0.0.1:8080",
    "http://127.0.0.1:8080",
    "ws://127.0.0.1:8080",
    "tcp://127.0.0.1:-1",
    "tcp://127.0.0.1:abc",
    "tcp://127.0.0.1:",
    "tcp://[]:8080",
    "tcp://[::1:8080",
    "tcp://127.0.0.1:8080/extra",
    "tcp://127.0.0.1:8080?query=1",
    "tcp://127.0.0.1:8080#hash",
    "/tmp/philia.sock",
    "\\\\?\\pipe\\philia",
  ]) {
    assert.throws(() => parseTcpAddress(invalid), TypeError, invalid)
  }
})

test("encoder: JSON and MsgPack round-trip nested payloads and binary data", () => {
  const json = encoder.get("JSON")
  const nested = {
    text: "你好，Philia",
    count: 42,
    ok: true,
    empty: null,
    list: [1, { deep: ["a", "b"] }],
  }
  assert.deepEqual(json.decode(json.encode(nested)), nested)
  assert.throws(() => json.encode(undefined), TypeError)
  assert.throws(() => json.decode(Buffer.from("{broken")), SyntaxError)

  const msgpack = encoder.get("MsgPack")
  const withBinary = {
    ...nested,
    buf: Buffer.from([0x00, 0x7f, 0xff]),
    u8: new Uint8Array([1, 2, 3, 4]),
  }
  const unpacked = msgpack.decode(msgpack.encode(withBinary))
  assert.equal(unpacked.text, withBinary.text)
  assert.deepEqual(unpacked.list, withBinary.list)
  assert.deepEqual(Buffer.from(unpacked.buf), withBinary.buf)
  assert.deepEqual(Buffer.from(unpacked.u8), Buffer.from(withBinary.u8))
  assert.throws(() => msgpack.decode(Buffer.from([0x93, 0x01])))
})

test("encoder: V8Serializer round-trips structured values and falls back on non-cloneable", () => {
  const v8enc = encoder.get("V8Serializer")
  const payload = {
    name: "philia",
    bytes: Buffer.from([1, 2, 3]),
    map: new Map([["k", "v"]]),
  }
  const decoded = v8enc.decode(v8enc.encode(payload))
  assert.equal(decoded.name, "philia")
  assert.deepEqual(Buffer.from(decoded.bytes), payload.bytes)
  assert.deepEqual(decoded.map, payload.map)

  const withFn = { ok: true, fn: () => 1 }
  assert.deepEqual(v8enc.decode(v8enc.encode(withFn)), { ok: true, fn: "() => 1" })
  assert.throws(() => v8enc.decode(Buffer.from([0xff, 0x00, 0x01])))
})

test("verify and compress: integrity checks reject tampering and truncation", () => {
  const sample = Buffer.from("Philia verification payload 你好")

  const crc = verify.get("CRC32")
  const crcFramed = crc.encode(sample)
  assert.deepEqual(crc.decode(crcFramed), sample)
  const crcTampered = Buffer.from(crcFramed)
  crcTampered[crcTampered.length - 1] ^= 0xff
  assert.throws(() => crc.decode(crcTampered), /数据校验失败/)
  assert.throws(() => crc.decode(Buffer.from([1, 2])), RangeError)

  for (const name of ["MD5", "SHA256", "SHA3-512"]) {
    const impl = verify.get(name)
    const framed = impl.encode(sample)
    assert.deepEqual(impl.decode(framed), sample)
    const tampered = Buffer.from(framed)
    tampered[tampered.length - 1] ^= 0x01
    assert.throws(() => impl.decode(tampered), /数据校验失败/, name)
    assert.throws(() => impl.decode(Buffer.from([1, 2, 3])), /数据校验失败/, `${name} truncated`)
  }

  for (const name of ["GZIP", "ZSTD"]) {
    const impl = compress.get(name)
    const packed = impl.encode(sample)
    assert.deepEqual(impl.decode(packed), sample)
    assert.throws(() => impl.decode(Buffer.from([0xde, 0xad, 0xbe, 0xef])), name)
  }
})

test("Encoder: default framing, negotiation order, compression, and error boundaries", () => {
  const fallback = new Encoder()
  const data = { id: "1", code: 0, name: "ping", data: { n: 7 } }
  const framed = fallback.encode(data)
  assert.deepEqual(fallback.decode(framed), data)
  assert.deepEqual(JSON.parse(framed.subarray(4).toString()), data)

  const a = { encode: ["MsgPack", "JSON"], verify: ["None", "CRC32"] }
  const b = { encode: ["JSON", "MsgPack"], verify: ["CRC32", "None"] }
  const ab = new Encoder(a, b)
  const ba = new Encoder(b, a)
  assert.deepEqual(ba.decode(ab.encode(data)), data)
  assert.deepEqual(ab.decode(ba.encode(data)), data)

  const compressedA = { encode: ["JSON"], verify: ["GZIP"] }
  const compressedB = { encode: ["JSON"], verify: ["GZIP", "ZSTD"] }
  const compEnc = new Encoder(compressedA, compressedB)
  assert.deepEqual(compEnc.decode(compEnc.encode(data)), data)

  assert.throws(
    () =>
      new Encoder(
        { encode: ["MsgPack"], verify: ["None"] },
        { encode: ["msgpack"], verify: ["None"] },
      ),
    /协议编码不支持/,
  )
  assert.throws(
    () =>
      new Encoder(
        { encode: ["Unknown"], verify: ["None"] },
        { encode: ["Unknown"], verify: ["None"] },
      ),
    /协议编码不支持/,
  )
  assert.throws(
    () =>
      new Encoder({ encode: ["JSON"], verify: ["CRC32"] }, { encode: ["JSON"], verify: ["crc32"] }),
    /协议校验不支持/,
  )
  assert.throws(
    () =>
      new Encoder(
        { encode: ["JSON"], verify: ["Unknown"] },
        { encode: ["JSON"], verify: ["Unknown"] },
      ),
    /协议校验不支持/,
  )
})
