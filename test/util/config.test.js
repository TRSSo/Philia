import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import YAML from "yaml"
import makeConfig from "../../lib/util/config.js"

test("makeConfig creates default YAML file, caches by name, and saves updates", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-config-"))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))

  const name = path.join(dir, "app")
  const defaults = { host: "127.0.0.1", port: 8080, nested: { tags: ["a", "b"] } }
  const first = await makeConfig(name, defaults)
  assert.deepEqual(first.config, defaults)

  const diskInitial = YAML.parse(await fs.readFile(`${name}.yml`, "utf8"))
  assert.deepEqual(diskInitial, defaults)

  const second = await makeConfig(name, { host: "other" })
  assert.equal(second, first)
  assert.equal(second.config.host, "127.0.0.1")

  first.config.port = 9090
  first.config.nested.tags.push("c")
  await first.configSave()

  const diskUpdated = YAML.parse(await fs.readFile(`${name}.yml`, "utf8"))
  assert.deepEqual(diskUpdated, {
    host: "127.0.0.1",
    port: 9090,
    nested: { tags: ["a", "b", "c"] },
  })
})

test("makeConfig merges existing YAML, enforces keep overrides, and supports replacer", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-config-"))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))

  const name = path.join(dir, "service")
  await fs.writeFile(`${name}.yml`, YAML.stringify({ host: "0.0.0.0", extra: true }), "utf8")

  const { config, configSave } = await makeConfig(
    name,
    { host: "127.0.0.1", port: 3000, version: 1 },
    { version: 2 },
    { replacer: async text => `# header\n${text}` },
  )
  assert.deepEqual(config, { host: "0.0.0.0", port: 3000, version: 2, extra: true })

  const saved = await fs.readFile(`${name}.yml`, "utf8")
  assert.ok(saved.startsWith("# header\n"))
  assert.equal(YAML.parse(saved).version, 2)

  config.port = 4000
  await configSave()
  const resaved = await fs.readFile(`${name}.yml`, "utf8")
  assert.ok(resaved.startsWith("# header\n"))
  assert.equal(YAML.parse(resaved).port, 4000)
})

test("makeConfig handles empty and corrupted YAML files gracefully", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-config-"))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))

  const emptyName = path.join(dir, "empty")
  await fs.writeFile(`${emptyName}.yml`, "", "utf8")
  const emptyRes = await makeConfig(emptyName, { enabled: true })
  assert.deepEqual(emptyRes.config, { enabled: true })
  assert.deepEqual(YAML.parse(await fs.readFile(`${emptyName}.yml`, "utf8")), { enabled: true })

  const brokenName = path.join(dir, "broken")
  await fs.writeFile(`${brokenName}.yml`, ":::not: [valid: yaml", "utf8")
  const brokenRes = await makeConfig(brokenName, { retries: 3 })
  assert.deepEqual(brokenRes.config, { retries: 3 })
  assert.deepEqual(YAML.parse(await fs.readFile(`${brokenName}.yml`, "utf8")), { retries: 3 })
})
