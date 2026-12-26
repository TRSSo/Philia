import { spawn } from "node:child_process"
import { getLogger } from "#logger"
import { launchWebUi } from "#project/webui.js"

export interface ParsedWebUiArgs {
  host?: string
  port?: number
  token?: string
  configPath?: string
  open: boolean
}

export function parseWebUiArgs(args: string[]): ParsedWebUiArgs {
  let host: string | undefined
  let port: number | undefined
  let token: string | undefined
  let configPath: string | undefined
  let open = false

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if ((arg === "--host" || arg === "-H") && args[i + 1]) {
      host = args[++i]
    } else if ((arg === "--port" || arg === "-p") && args[i + 1]) {
      port = Number(args[++i])
    } else if (arg === "--token" && args[i + 1]) {
      token = args[++i]
    } else if ((arg === "--config" || arg === "-c") && args[i + 1]) {
      configPath = args[++i]
    } else if (arg === "--open") {
      open = true
    }
  }

  return { host, port, token, configPath, open }
}

export function openBrowser(url: string): void {
  if (process.env.CI) return
  try {
    const cmd =
      process.platform === "win32"
        ? "explorer.exe"
        : process.platform === "darwin"
          ? "open"
          : "xdg-open"
    const child = spawn(cmd, [url], {
      detached: true,
      stdio: "ignore",
    })
    child.on("error", () => {})
    child.unref()
  } catch {
    // Headless or unavailable launcher: ignore cleanly
  }
}

const isEntrypoint = process.argv[1]?.endsWith("webui.js") || process.argv[2] === "webui"
if (isEntrypoint) {
  const logger = getLogger("WEBUI")
  const args = process.argv.slice(process.argv[2] === "webui" ? 3 : 2)
  const parsed = parseWebUiArgs(args)

  try {
    const handle = await launchWebUi({
      host: parsed.host,
      port: parsed.port,
      token: parsed.token,
      configPath: parsed.configPath,
    })
    const url = handle.loginUrl ?? handle.url
    logger.info(`Philia WebUI 已启动: ${url}`)
    if (parsed.open && url) {
      openBrowser(url)
    }
  } catch (err) {
    logger.error((err as Error)?.message ?? err)
    process.exitCode = 1
  }
}
