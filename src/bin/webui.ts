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

export interface BrowserCommand {
  cmd: string
  args: string[]
}

function hasUnsafeUrlChars(value: string): boolean {
  if (/[\s"']/.test(value)) return true
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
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

export function normalizeBrowserUrl(rawUrl: string): string | null {
  if (typeof rawUrl !== "string") return null
  const trimmed = rawUrl.trim()
  if (!trimmed || hasUnsafeUrlChars(trimmed)) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null
  }
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase()
  if (!bareHost || bareHost === "0.0.0.0" || bareHost === "::" || bareHost === "0:0:0:0:0:0:0:0") {
    parsed.hostname = "127.0.0.1"
  }
  return parsed.toString()
}

export function resolveBrowserCommand(
  url: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): BrowserCommand | null {
  const safeUrl = normalizeBrowserUrl(url)
  if (!safeUrl) return null
  if (platform === "win32") {
    const sysRoot = (env.SystemRoot || env.WINDIR || "").trim().replace(/[\\/]+$/, "")
    const cmd = sysRoot ? `${sysRoot}\\System32\\rundll32.exe` : "rundll32.exe"
    return {
      cmd,
      args: ["url.dll,FileProtocolHandler", safeUrl],
    }
  }
  if (platform === "darwin") {
    return { cmd: "open", args: [safeUrl] }
  }
  return { cmd: "xdg-open", args: [safeUrl] }
}

export function openBrowser(url: string): boolean {
  if (process.env.CI) return false
  const spec = resolveBrowserCommand(url)
  if (!spec) return false
  try {
    const child = spawn(spec.cmd, spec.args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    })
    child.on("error", () => {})
    child.unref()
    return true
  } catch {
    // Headless or unavailable launcher: ignore cleanly
    return false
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
    const rawUrl = handle.loginUrl ?? handle.url
    const url = (rawUrl ? normalizeBrowserUrl(rawUrl) : null) ?? rawUrl
    logger.info(`Philia WebUI 已启动: ${url}`)
    if (parsed.open && url) {
      openBrowser(url)
    }
  } catch (err) {
    logger.error((err as Error)?.message ?? err)
    process.exitCode = 1
  }
}
