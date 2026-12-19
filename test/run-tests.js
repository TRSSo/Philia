import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads"
import { performance } from "node:perf_hooks"
import { spawn } from "node:child_process"

const suites = [
  { name: "connect", pattern: "test/connect/*.test.js" },
  { name: "protocol", pattern: "test/protocol/**/*.test.js" },
]

if (!isMainThread) {
  const started = performance.now()
  const child = spawn(process.execPath, ["--test", workerData.pattern], {
    cwd: process.cwd(),
    stdio: ["ignore", "pipe", "pipe"],
  })
  let stdout = ""
  let stderr = ""
  child.stdout.on("data", chunk => (stdout += chunk))
  child.stderr.on("data", chunk => (stderr += chunk))
  child.once("error", error => {
    parentPort.postMessage({
      name: workerData.name,
      ok: false,
      duration: performance.now() - started,
      stdout,
      stderr: `${stderr}${error.stack ?? error}`,
    })
  })
  child.once("close", code => {
    parentPort.postMessage({
      name: workerData.name,
      ok: code === 0,
      duration: performance.now() - started,
      stdout,
      stderr,
    })
  })
} else {
  const started = performance.now()
  const results = await Promise.all(
    suites.map(
      suite =>
        new Promise(resolve => {
          const worker = new Worker(new URL(import.meta.url), { workerData: suite })
          worker.once("message", resolve)
          worker.once("error", error =>
            resolve({
              name: suite.name,
              ok: false,
              duration: 0,
              stdout: "",
              stderr: error.stack ?? String(error),
            }),
          )
        }),
    ),
  )

  for (const result of results) {
    process.stdout.write(`\n===== ${result.name} =====\n`)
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
      `${result.ok ? "PASS" : "FAIL"} ${result.name} ${(result.duration / 1000).toFixed(2)}s\n`,
    )
  }
  process.stdout.write(
    `result=${passed ? "PASS" : "FAIL"} suites=${results.length} tests=${totalTests} total=${(
      (performance.now() - started) /
      1000
    ).toFixed(2)}s\n`,
  )
  process.exitCode = passed ? 0 : 1
}
