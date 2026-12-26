import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import dynamicImport from "../../lib/index.js"
import pkg from "../../package.json" with { type: "json" }

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")

function runNode(args, cwd) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 5000,
    })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", chunk => (stdout += chunk))
    child.stderr.on("data", chunk => (stderr += chunk))
    child.once("close", (code, signal) => resolve({ code, signal, stdout, stderr }))
  })
}

test("lib/index.js exports dynamic import helper and package.json exports resolve", async () => {
  assert.equal(typeof dynamicImport, "function")
  const utilMod = await dynamicImport("./util/index.js")
  assert.equal(typeof utilMod.makeError, "function")

  assert.equal(pkg.exports["."], "./lib/index.js")
  assert.equal(pkg.exports["./*"], "./lib/*/index.js")
  assert.equal(pkg.exports["./*.js"], "./lib/*.js")
  assert.equal(pkg.exports["./package.json"], "./package.json")

  for (const target of [
    "lib/index.js",
    "lib/util/index.js",
    "lib/logger/index.js",
    "lib/main.js",
  ]) {
    await fs.access(path.join(repoRoot, target))
  }
})

test("CLI main.js routes empty, help, -h, and --help to help.js cleanly", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-cli-"))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))

  const mainJs = path.join(repoRoot, "lib", "main.js")
  for (const args of [[], ["help"], ["-h"], ["--help"]]) {
    const res = await runNode([mainJs, ...args], dir)
    assert.equal(res.signal, null)
    assert.equal(
      res.code,
      0,
      `expected exit 0 for args=${JSON.stringify(args)}, stderr=${res.stderr}`,
    )
    assert.match(res.stdout, /Philia 命令行帮助/)
  }
})

test("CLI main.js rejects unknown subcommand and bin/run.js fails cleanly without config.yml", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-cli-"))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))

  const mainJs = path.join(repoRoot, "lib", "main.js")
  const unknown = await runNode([mainJs, "nonexistent-subcommand-xyz"], dir)
  assert.equal(unknown.signal, null)
  assert.notEqual(unknown.code, 0)
  assert.match(unknown.stderr, /ERR_MODULE_NOT_FOUND/)

  const runJs = path.join(repoRoot, "lib", "bin", "run.js")
  const missingCfg = await runNode([runJs, dir], dir)
  assert.equal(missingCfg.signal, null)
  assert.notEqual(missingCfg.code, 0)
  assert.match(missingCfg.stderr, /ENOENT/)
})

test("CLI main.js service systemd prints unit and supports --write", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-service-"))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))

  const mainJs = path.join(repoRoot, "lib", "main.js")
  const printed = await runNode([mainJs, "service", "systemd", "--port", "2599"], dir)
  assert.equal(printed.code, 0, printed.stderr)
  assert.match(printed.stdout, /\[Unit\]/)
  assert.match(printed.stdout, /\[Service\]/)
  assert.match(printed.stdout, /--port 2599/)

  const outFile = path.join(dir, "philia-custom.service")
  const written = await runNode(
    [mainJs, "service", "systemd", "--write", "--out", outFile, "--port", "2600"],
    dir,
  )
  assert.equal(written.code, 0, written.stderr)
  const content = await fs.readFile(outFile, "utf8")
  assert.match(content, /\[Install\]/)
  assert.match(content, /--host 127\.0\.0\.1 --port 2600/)

  const hosted = await runNode(
    [mainJs, "service", "systemd", "--host", "0.0.0.0", "--port", "2700"],
    dir,
  )
  assert.equal(hosted.code, 0, hosted.stderr)
  assert.match(hosted.stdout, /webui --host 0\.0\.0\.0 --port 2700/)

  const projectUnit = await runNode(
    [mainJs, "service", "systemd", "--cwd", dir, "--project", "Project/Impl/my-bot"],
    dir,
  )
  assert.equal(projectUnit.code, 0, projectUnit.stderr)
  assert.match(
    projectUnit.stdout,
    new RegExp(`run ${path.resolve(dir, "Project/Impl/my-bot").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
  )
})
