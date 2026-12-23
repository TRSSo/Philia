import { spawn } from "node:child_process"
import { appendFile, readdir, stat } from "node:fs/promises"
import { cpus } from "node:os"
import { dirname, relative } from "node:path"
import { performance } from "node:perf_hooks"
import { fileURLToPath } from "node:url"
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads"

async function collectTests(inputs) {
  const files = []
  for (const input of inputs) {
    const info = await stat(input)
    if (info.isFile()) {
      files.push(input)
      continue
    }
    if (!info.isDirectory()) continue
    const entries = await readdir(input, { withFileTypes: true })
    const children = entries.map(entry => `${input}/${entry.name}`)
    files.push(...(await collectTests(children)).filter(file => file.endsWith(".test.js")))
  }
  return files
}

function displayFile(file) {
  const path = relative(process.cwd(), file).replaceAll("\\", "/")
  return path.startsWith("test/") ? path.slice("test/".length) : path
}

function runTest(file) {
  return new Promise(resolve => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { file } })
    let settled = false
    const finish = result => {
      if (settled) return
      settled = true
      void worker.terminate().finally(() => resolve(result))
    }
    worker.once("message", finish)
    worker.once("error", error =>
      finish({
        file,
        ok: false,
        duration: 0,
        stdout: "",
        stderr: error.stack ?? String(error),
      }),
    )
    worker.once("exit", code =>
      finish({
        file,
        ok: false,
        duration: 0,
        stdout: "",
        stderr: `Test worker exited unexpectedly with code ${code}\n`,
      }),
    )
  })
}

if (!isMainThread) {
  const started = performance.now()
  const timeoutMs = Number(process.env.PHILIA_TEST_TIMEOUT_MS) || 60000
  const child = spawn(process.execPath, ["--test", workerData.file], {
    cwd: process.cwd(),
    stdio: ["ignore", "pipe", "pipe"],
  })
  let stdout = ""
  let stderr = ""
  let finished = false
  let timedOut = false
  const finish = (ok, extraStderr = "") => {
    if (finished) return
    finished = true
    clearTimeout(timer)
    parentPort.postMessage({
      file: workerData.file,
      ok,
      duration: performance.now() - started,
      stdout,
      stderr: `${stderr}${extraStderr}`,
    })
  }
  const timer = setTimeout(() => {
    timedOut = true
    child.kill("SIGKILL")
    finish(false, `\nTest file timed out after ${timeoutMs}ms\n`)
  }, timeoutMs)
  child.stdout.on("data", chunk => (stdout += chunk))
  child.stderr.on("data", chunk => (stderr += chunk))
  child.once("error", error => finish(false, error.stack ?? String(error)))
  child.once("close", code => {
    if (timedOut) return
    finish(code === 0)
  })
} else {
  const scriptDir = dirname(fileURLToPath(import.meta.url))
  const inputs = process.argv.slice(2)
  const roots = inputs.length
    ? inputs.map(input => {
        const path = input.startsWith("test/") ? input : `${scriptDir}/${input}`
        return path
      })
    : [scriptDir]
  const files = await collectTests(roots)
  if (!files.length) {
    console.error("No test files found.")
    process.exitCode = 1
  } else {
    const results = []
    let next = 0
    const workerCount = Math.max(1, Math.min(cpus().length - 1, files.length))

    async function runWorker() {
      while (next < files.length) {
        const index = next++
        results[index] = await runTest(files[index])
      }
    }

    await Promise.all(Array.from({ length: workerCount }, runWorker))

    for (const result of results) {
      process.stdout.write(`\n===== ${displayFile(result.file)} =====\n`)
      process.stdout.write(result.stdout)
      if (result.stderr) process.stderr.write(result.stderr)
    }

    const totalTests = results.reduce((sum, result) => {
      const match = result.stdout.match(/\btests\s+(\d+)/)
      return sum + (match ? Number(match[1]) : 0)
    }, 0)
    const passed = results.every(result => result.ok)
    process.stdout.write("\n===== test summary =====\n")
    for (const result of results) {
      process.stdout.write(
        `${result.ok ? "PASS" : "FAIL"} ${displayFile(result.file)} ${(result.duration / 1000).toFixed(2)}s\n`,
      )
    }
    const totalSeconds = (
      results.reduce((max, result) => Math.max(max, result.duration), 0) / 1000
    ).toFixed(2)
    const resultLine = `result=${passed ? "PASS" : "FAIL"} workers=${workerCount} files=${files.length} tests=${totalTests} total=${totalSeconds}s\n`
    process.stdout.write(resultLine)

    if (process.env.GITHUB_STEP_SUMMARY) {
      const summary = [
        "## Test summary",
        "",
        "| File | Result | Duration |",
        "| --- | --- | ---: |",
        ...results.map(
          result =>
            `| ${displayFile(result.file)} | ${result.ok ? "PASS" : "FAIL"} | ${(result.duration / 1000).toFixed(2)}s |`,
        ),
        "",
        `**${passed ? "PASS" : "FAIL"}** · workers: ${workerCount} · files: ${files.length} · tests: ${totalTests} · total: ${totalSeconds}s`,
        "",
      ].join("\n")
      await appendFile(process.env.GITHUB_STEP_SUMMARY, summary)
    }
    process.exitCode = passed ? 0 : 1
  }
}
