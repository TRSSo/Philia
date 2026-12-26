import fs from "node:fs/promises"
import Path from "node:path"
import { pathToFileURL } from "node:url"
import { getRootDir } from "#util"

export interface StartWebUiOptions {
  host?: string
  port?: number
  workspaceRoot?: string
  token?: string
  configPath?: string
}

export async function resolveWebUiServerModule(workspaceRoot = getRootDir()) {
  const candidates = [
    Path.join(workspaceRoot, "plugin", "Philia-WebUI", "lib", "server", "index.js"),
    Path.join(workspaceRoot, "plugins", "Philia-WebUI", "lib", "server", "index.js"),
    Path.join(workspaceRoot, "plugin", "philia-webui", "lib", "server", "index.js"),
    Path.join(workspaceRoot, "plugins", "philia-webui", "lib", "server", "index.js"),
  ]

  for (const candidate of candidates) {
    if (await fs.stat(candidate).catch(() => null)) {
      return import(pathToFileURL(candidate).href)
    }
  }

  try {
    const pkgName = "philia-webui"
    return await import(pkgName)
  } catch {
    throw Error(
      "未检测到 Philia-WebUI 插件或依赖，请先克隆至 plugin/Philia-WebUI（git clone -b lib https://github.com/TRSSo/Philia-WebUI plugin/Philia-WebUI）",
    )
  }
}

export async function launchWebUi(opts: StartWebUiOptions = {}) {
  const workspaceRoot = opts.workspaceRoot ?? getRootDir()
  const mod = await resolveWebUiServerModule(workspaceRoot)
  const startFn = mod.startWebUiServer ?? mod.default
  if (typeof startFn !== "function") {
    throw Error("Philia-WebUI 入口模块缺少 startWebUiServer 导出")
  }
  return startFn({
    workspaceRoot,
    host: opts.host,
    port: opts.port,
    token: opts.token,
    configPath: opts.configPath,
  })
}
