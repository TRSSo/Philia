import assert from "node:assert/strict"
import child_process from "node:child_process"
import { EventEmitter } from "node:events"
import fs from "node:fs/promises"
import { registerHooks } from "node:module"
import os from "node:os"
import path from "node:path"
import { PassThrough } from "node:stream"
import { test } from "node:test"
import zlib from "node:zlib"

const queue = []
globalThis.__philiaTuiTest = {
  select: async () => queue.shift(),
  confirm: async () => queue.shift(),
  input: async () => queue.shift(),
  number: async () => queue.shift(),
  checkbox: async () => queue.shift(),
  Separator: class Separator {
    constructor(text) {
      this.separator = text
    }
  },
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@inquirer/prompts") {
      return {
        url: "data:text/javascript,export const select = (...a) => globalThis.__philiaTuiTest.select(...a); export const confirm = (...a) => globalThis.__philiaTuiTest.confirm(...a); export const input = (...a) => globalThis.__philiaTuiTest.input(...a); export const number = (...a) => globalThis.__philiaTuiTest.number(...a); export const checkbox = (...a) => globalThis.__philiaTuiTest.checkbox(...a); export const Separator = globalThis.__philiaTuiTest.Separator;",
        shortCircuit: true,
      }
    }
    return nextResolve(specifier, context)
  },
})

const { clearLine, less, lessZstd, readLine, selectArray, sendEnter, sendInfo } = await import(
  "../../lib/util/tui.js"
)

test("clearLine writes ANSI clear sequence", () => {
  const chunks = []
  const orig = process.stdout.write.bind(process.stdout)
  process.stdout.write = chunk => {
    chunks.push(String(chunk))
    return true
  }
  try {
    clearLine()
  } finally {
    process.stdout.write = orig
  }
  assert.deepEqual(chunks, ["\x1b[1A\r\x1b[2K"])
})

test("readLine resolves on stdin data", async () => {
  const origResume = process.stdin.resume
  process.stdin.resume = () => process.stdin
  try {
    const p = readLine()
    process.stdin.emit("data", Buffer.from("ok\n"))
    const res = await p
    assert.equal(res.toString(), "ok\n")
  } finally {
    process.stdin.resume = origResume
  }
})

test("sendEnter and sendInfo exit only when declined or exit selected", async () => {
  const origExit = process.exit
  const exits = []
  process.exit = code => {
    exits.push(code)
  }
  try {
    queue.push(true, false, "back", "exit")
    await sendEnter("continue")
    assert.equal(exits.length, 0)
    await sendEnter("continue")
    assert.equal(exits.length, 1)
    await sendInfo("pick")
    assert.equal(exits.length, 1)
    await sendInfo("pick")
    assert.equal(exits.length, 2)
  } finally {
    process.exit = origExit
  }
})

test("selectArray formats tuple and scalar items with padding and descriptions", () => {
  const items = Array.from({ length: 10 }, (_, i) => `item-${i}`)
  const formatted = selectArray(items)
  assert.equal(formatted[0].name, " 1. item-0")
  assert.equal(formatted[9].name, "10. item-9")

  const tuples = selectArray(
    [
      ["a", "Alpha"],
      ["b", "Beta"],
    ],
    ["first", "second"],
  )
  assert.deepEqual(tuples, [
    { name: "1. Alpha", value: "a", description: "first" },
    { name: "2. Beta", value: "b", description: "second" },
  ])
})

test("less falls back to stdout on ENOENT and kills child process", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-less-"))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const file = path.join(dir, "sample.log")
  await fs.writeFile(file, "hello log\n")

  const origSpawn = child_process.spawn
  const origWrite = process.stdout.write
  const chunks = []
  let killed = 0
  child_process.spawn = () => {
    const proc = new EventEmitter()
    proc.kill = () => {
      killed++
    }
    queueMicrotask(() => proc.emit("error", Object.assign(Error("missing"), { code: "ENOENT" })))
    return proc
  }
  process.stdout.write = chunk => {
    chunks.push(String(chunk))
    return true
  }
  queue.push("back")
  try {
    await less(file, false)
  } finally {
    child_process.spawn = origSpawn
    process.stdout.write = origWrite
  }
  assert.equal(chunks.join(""), "hello log\n")
  assert.equal(killed, 1)
})

test("lessZstd unpipes stdin and falls back to stdout on ENOENT", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-zstd-"))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const file = path.join(dir, "sample.log.zst")
  await fs.writeFile(file, zlib.zstdCompressSync(Buffer.from("compressed line\n")))

  const origSpawn = child_process.spawn
  const origWrite = process.stdout.write
  const origPipe = process.stdin.pipe
  const origUnpipe = process.stdin.unpipe
  const chunks = []
  let piped = 0
  let unpiped = 0
  let killed = 0
  const fakeStdin = new PassThrough()
  child_process.spawn = () => {
    const proc = new EventEmitter()
    proc.stdin = fakeStdin
    proc.kill = () => {
      killed++
    }
    queueMicrotask(() => proc.emit("error", Object.assign(Error("missing"), { code: "ENOENT" })))
    return proc
  }
  process.stdin.pipe = () => {
    piped++
    return fakeStdin
  }
  process.stdin.unpipe = () => {
    unpiped++
    return process.stdin
  }
  process.stdout.write = chunk => {
    chunks.push(String(chunk))
    return true
  }
  queue.push("back")
  try {
    await lessZstd(file)
  } finally {
    child_process.spawn = origSpawn
    process.stdout.write = origWrite
    process.stdin.pipe = origPipe
    process.stdin.unpipe = origUnpipe
  }
  assert.equal(piped, 1)
  assert.equal(unpiped, 1)
  assert.equal(killed, 1)
  assert.equal(chunks.join(""), "compressed line\n")
})
