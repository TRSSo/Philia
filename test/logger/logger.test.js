import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import log4js from "log4js"
import { closeStdout, getLogger, log4js_config, makeLogger } from "../../lib/logger/index.js"

test("logger creation, level filtering, caching, hooks, isolation, and closeStdout", async t => {
  const origCwd = process.cwd()
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-logger-"))
  process.chdir(dir)

  t.after(async () => {
    await new Promise(resolve => log4js.shutdown(() => resolve()))
    process.chdir(origCwd)
    await fs.rm(dir, { recursive: true, force: true })
  })

  const defaultLogger = makeLogger("default", "INFO", { string: true })
  assert.equal(getLogger("default"), defaultLogger)
  assert.equal(getLogger(), defaultLogger)

  const globalEvents = []
  defaultLogger.setHook((name, level, args) => {
    globalEvents.push({ name, level: level.levelStr, args })
  })
  defaultLogger.info("hello default")
  assert.equal(globalEvents.length, 1)
  assert.ok(globalEvents[0].name.includes("default"))
  assert.equal(globalEvents[0].level, "INFO")
  assert.deepEqual(globalEvents[0].args, ["hello default"])

  const warnLogger = makeLogger("warnSvc", "WARN", { string: true }, 10)
  const longLogger = makeLogger("VeryLongCategoryName", "DEBUG", { string: true }, 8)
  assert.equal(getLogger("warnSvc"), warnLogger)
  assert.equal(getLogger("VeryLongCategoryName"), longLogger)

  const warnHookEvents = []
  warnLogger.setHook((name, level, args) => {
    warnHookEvents.push({ name, level: level.levelStr, args })
  })
  const longHookEvents = []
  longLogger.setHook((name, level, args) => {
    longHookEvents.push({ name, level: level.levelStr, args })
  })

  warnLogger.info("suppressed info")
  warnLogger.error("visible error")
  longLogger.debug("visible debug")

  assert.equal(warnHookEvents.length, 2)
  assert.equal(longHookEvents.length, 1)
  assert.equal(longHookEvents[0].level, "DEBUG")

  warnLogger.setHook(undefined)
  warnLogger.error("after clear")
  assert.equal(warnHookEvents.length, 2)

  defaultLogger.setHook(undefined)

  const categories = Object.keys(log4js_config.categories)
  assert.ok(categories.some(c => c.includes("warnSvc")))
  assert.ok(categories.some(c => c.includes("VeryLon.")))

  closeStdout()
  assert.equal(log4js_config.appenders.stdout, undefined)
  for (const cat of Object.values(log4js_config.categories)) {
    assert.ok(!cat.appenders.includes("stdout"))
  }
  const snapshot = structuredClone(log4js_config.categories)
  closeStdout()
  assert.deepEqual(log4js_config.categories, snapshot)

  await new Promise(resolve => log4js.shutdown(() => resolve()))
  const logEntries = await fs.readdir(path.join(dir, "Log"))
  assert.ok(logEntries.includes("default"))
  assert.ok(logEntries.includes("warnSvc"))
  assert.ok(logEntries.includes("VeryLongCategoryName"))
})
