import child_process from "node:child_process"
import fss from "node:fs"
import fs from "node:fs/promises"
import Path from "node:path"
import readline from "node:readline"
import { Type } from "typebox"
import YAML from "yaml"
import {
  isWindowsDrivePath,
  isWindowsPipePath,
  stripLocalSocketScheme,
} from "#connect/socket/address.js"
import type { Logger } from "#logger"
import { getProjectDir, getRootDir } from "#util"
import {
  createCommandConfigSchema,
  createLoggerConfigSchema,
  createPhiliaRpcSchema,
  defineConfigSchema,
  type PhiliaJsonSchema,
  type TSchema,
  withPhilia,
} from "../schema/index.js"
import { renderCreateWizard } from "../schema/tui.js"
import * as Common from "./common.js"
import * as Philia from "./philia.js"

export type PluginKind = "app" | "impl"
export type PluginRuntime = "typescript" | "rust"
export type CargoProfile = "release" | "debug"
export type TemplateMirror = "github" | "gitee" | "gitlab" | "gitcode"

export const TEMPLATE_MIRRORS: Record<TemplateMirror, string> = {
  github: "https://github.com/TRSSo",
  gitee: "https://gitee.com/TRSSo",
  gitlab: "https://gitlab.com/TRSSo",
  gitcode: "https://gitcode.com/TRSSo",
}

export interface PluginManifest {
  name?: string
  display_name?: string
  desc?: string
  description?: string
  runtime?: "typescript" | "ts" | "node" | "javascript" | "rust" | "rs" | "binary"
  type?: string
  role?: string
  kind?: string
  bin?: string
  args?: string[]
  profile?: CargoProfile
  build?: string
  /** 可选：内联 JSON Schema Draft 2020-12 对象或相对于插件目录的 schema 文件路径（如 schema.json） */
  schema?: PhiliaJsonSchema | string
}

export interface CargoTomlInfo {
  packageName?: string
  version?: string
  description?: string
  defaultRun?: string
  bins: { name: string; path?: string }[]
  metadata: PluginManifest
}

export interface DiscoveredPlugin {
  name: string
  dir: string
  sourceDir: string
  runtime: PluginRuntime
  kinds: PluginKind[]
  built: boolean
  hasCargo: boolean
  packageName?: string
  description?: string
  binaryPath?: string
  expectedBinName?: string
  entryFiles?: Partial<Record<PluginKind, string>>
  sourceFiles?: Partial<Record<PluginKind, string>>
  manifest?: PluginManifest
}

export interface RustProjectConfig extends Common.IConfig {
  plugin?: string
  command?: {
    prefix: string
    split: string
  }
}

const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;]*m`, "g")
const WIN32_CMD_SHIMS = new Set(["pnpm", "npm", "npx", "yarn", "corepack", "code"])

function withExe(name: string, platform = process.platform) {
  if (platform === "win32" && !/\.(?:exe|cmd|bat)$/i.test(name)) return `${name}.exe`
  return name
}

/** 按空白与引号拆分命令字符串（保留 Windows 路径中的反斜杠） */
export function splitCommandArgs(raw: string): string[] {
  const tokens: string[] = []
  let current = ""
  let quote: '"' | "'" | null = null
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current)
        current = ""
      }
    } else {
      current += ch
    }
  }
  if (current) tokens.push(current)
  return tokens
}

/** 在 Windows 上将常见包管理器/编辑器无后缀命令解析为 `.cmd` 包装脚本 */
export function resolvePlatformCommand(cmd: string, platform = process.platform): string {
  if (
    platform === "win32" &&
    !cmd.includes("/") &&
    !cmd.includes("\\") &&
    WIN32_CMD_SHIMS.has(cmd.toLowerCase())
  ) {
    return `${cmd}.cmd`
  }
  return cmd
}

function stripInlineTomlComment(line: string) {
  let inSingle = false
  let inDouble = false
  let escaped = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (inDouble && ch === "\\") {
      escaped = true
      continue
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle) inDouble = !inDouble
    else if (ch === "#" && !inSingle && !inDouble) return line.slice(0, i)
  }
  return line
}

function parseTomlString(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (trimmed.length < 2) return undefined
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\")
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1)
  }
  return undefined
}

function parseTomlStringArray(raw: string): string[] | undefined {
  const trimmed = raw.trim()
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return undefined
  const inner = trimmed.slice(1, -1).trim()
  if (!inner) return []
  const items: string[] = []
  let current = ""
  let quote: '"' | "'" | null = null
  let escaped = false
  for (const ch of inner) {
    if (escaped) {
      current += `\\${ch}`
      escaped = false
      continue
    }
    if (quote === '"' && ch === "\\") {
      escaped = true
      continue
    }
    if (!quote && (ch === '"' || ch === "'")) {
      quote = ch
      current += ch
    } else if (quote && ch === quote) {
      quote = null
      current += ch
    } else if (!quote && ch === ",") {
      const parsed = parseTomlString(current)
      if (parsed !== undefined) items.push(parsed)
      current = ""
    } else {
      current += ch
    }
  }
  if (current.trim()) {
    const parsed = parseTomlString(current)
    if (parsed !== undefined) items.push(parsed)
  }
  return items
}

/** 解析 Cargo.toml 中的 `[package]`、`[[bin]]` 与 `[package.metadata.philia]` */
export function parseCargoToml(content: string): CargoTomlInfo {
  const info: CargoTomlInfo = { bins: [], metadata: {} }
  let section = ""
  let currentBin: { name?: string; path?: string } | undefined

  const flushBin = () => {
    if (currentBin?.name) info.bins.push({ name: currentBin.name, path: currentBin.path })
    currentBin = undefined
  }

  for (const rawLine of content.split(/\r?\n/)) {
    const line = stripInlineTomlComment(rawLine).trim()
    if (!line) continue

    if (line.startsWith("[[") && line.endsWith("]]")) {
      flushBin()
      section = line.slice(2, -2).trim()
      if (section === "bin") currentBin = {}
      continue
    }
    if (line.startsWith("[") && line.endsWith("]")) {
      flushBin()
      section = line.slice(1, -1).trim()
      continue
    }

    const eq = line.indexOf("=")
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    const val = line.slice(eq + 1).trim()

    if (section === "package") {
      const str = parseTomlString(val)
      if (str === undefined) continue
      if (key === "name") info.packageName = str
      else if (key === "version") info.version = str
      else if (key === "description") info.description = str
      else if (key === "default-run") info.defaultRun = str
    } else if (section === "bin" && currentBin) {
      const str = parseTomlString(val)
      if (str === undefined) continue
      if (key === "name") currentBin.name = str
      else if (key === "path") currentBin.path = str
    } else if (section === "package.metadata.philia") {
      if (key === "args") {
        const arr = parseTomlStringArray(val)
        if (arr) info.metadata.args = arr
        continue
      }
      const str = parseTomlString(val)
      if (str === undefined) continue
      if (key === "type" || key === "role" || key === "kind") {
        info.metadata.type = str
      } else if (key === "runtime") {
        info.metadata.runtime = str as PluginManifest["runtime"]
      } else if (key === "bin") {
        info.metadata.bin = str
      } else if (key === "display_name") {
        info.metadata.display_name = str
      } else if (key === "profile" && (str === "release" || str === "debug")) {
        info.metadata.profile = str
      } else if (key === "build") {
        info.metadata.build = str
      } else if (key === "desc" || key === "description") {
        info.metadata.desc = str
      }
    }
  }
  flushBin()
  return info
}

function resolveManifestRole(manifest?: PluginManifest): string | undefined {
  return manifest?.type || manifest?.role || manifest?.kind
}

function resolveManifestDesc(manifest?: PluginManifest): string | undefined {
  return manifest?.desc || manifest?.description
}

export function normalizeKinds(raw?: string): PluginKind[] {
  const normalized = raw?.trim().toLowerCase()
  if (normalized === "impl") return ["impl"]
  if (
    normalized === "both" ||
    normalized === "all" ||
    normalized === "app,impl" ||
    normalized === "impl,app"
  ) {
    return ["app", "impl"]
  }
  return ["app"]
}

async function isRegularFile(filePath: string) {
  const st = await fs.stat(filePath).catch(() => null)
  return Boolean(st?.isFile())
}

async function isExecutableFile(filePath: string, allowNonExecBit = false) {
  const st = await fs.stat(filePath).catch(() => null)
  if (!st?.isFile()) return false
  if (process.platform === "win32") {
    return allowNonExecBit || /\.(?:exe|cmd|bat)$/i.test(filePath)
  }
  if ((st.mode & 0o111) !== 0) return true
  return allowNonExecBit
}

/** 读取插件目录下的清单配置（支持 `philia.yml` / `philia.yaml` / `philia.json` / `package.json#philia`） */
export async function loadPluginManifest(pluginDir: string): Promise<PluginManifest | undefined> {
  for (const file of ["philia.yml", "philia.yaml"]) {
    const full = Path.join(pluginDir, file)
    if (await isRegularFile(full)) {
      const parsed = YAML.parse(await fs.readFile(full, "utf8"))
      if (parsed && typeof parsed === "object") return parsed as PluginManifest
    }
  }
  const jsonFile = Path.join(pluginDir, "philia.json")
  if (await isRegularFile(jsonFile)) {
    const parsed = JSON.parse(await fs.readFile(jsonFile, "utf8"))
    if (parsed && typeof parsed === "object") return parsed as PluginManifest
  }
  const pkgFile = Path.join(pluginDir, "package.json")
  if (await isRegularFile(pkgFile)) {
    try {
      const pkg = JSON.parse(await fs.readFile(pkgFile, "utf8"))
      if (pkg?.philia && typeof pkg.philia === "object") return pkg.philia as PluginManifest
    } catch {}
  }
  return undefined
}

/** 保存插件清单到 `philia.yml` */
export async function savePluginManifest(pluginDir: string, manifest: PluginManifest) {
  const cleaned: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(manifest)) {
    if (v !== undefined && v !== "") cleaned[k] = v
  }
  await fs.writeFile(Path.join(pluginDir, "philia.yml"), YAML.stringify(cleaned), "utf8")
}

function expandHyphenUnderscoreVariants(names: string[]): string[] {
  const out = new Set<string>()
  for (const name of names) {
    if (!name) continue
    out.add(name)
    if (name.includes("-")) out.add(name.replaceAll("-", "_"))
    if (name.includes("_")) out.add(name.replaceAll("_", "-"))
  }
  return Array.from(out)
}

/** 解析 Rust 插件可执行文件路径 */
export async function resolveRustBinary(
  pluginDir: string,
  pluginName: string,
  cargo?: CargoTomlInfo,
  manifest?: PluginManifest,
): Promise<{ binaryPath?: string; expectedBinName: string }> {
  const preferredBinName =
    cargo?.defaultRun || cargo?.bins[0]?.name || cargo?.packageName || manifest?.name || pluginName
  const explicitBin = manifest?.bin || cargo?.metadata.bin
  const hasExplicitPathSep = Boolean(
    explicitBin && (explicitBin.includes("/") || explicitBin.includes("\\")),
  )

  if (explicitBin) {
    const resolved = Path.resolve(pluginDir, explicitBin)
    if (await isExecutableFile(resolved, hasExplicitPathSep)) {
      return { binaryPath: resolved, expectedBinName: preferredBinName }
    }
    const resolvedExe = withExe(resolved)
    if (resolvedExe !== resolved && (await isExecutableFile(resolvedExe, hasExplicitPathSep))) {
      return { binaryPath: resolvedExe, expectedBinName: preferredBinName }
    }
  }

  const profile: CargoProfile = manifest?.profile || cargo?.metadata.profile || "release"
  const profiles: CargoProfile[] = profile === "debug" ? ["debug", "release"] : ["release", "debug"]
  const targetDirs = [
    ...(process.env.CARGO_TARGET_DIR
      ? [Path.resolve(pluginDir, process.env.CARGO_TARGET_DIR)]
      : []),
    Path.join(pluginDir, "target"),
  ]

  const bareExplicitBin = explicitBin && !hasExplicitPathSep ? [explicitBin] : []
  const candidateNames = expandHyphenUnderscoreVariants([
    ...bareExplicitBin,
    preferredBinName,
    pluginName,
    ...(cargo?.bins.map(b => b.name) ?? []),
  ])

  for (const targetDir of targetDirs) {
    for (const prof of profiles) {
      for (const name of candidateNames) {
        const candidate = Path.join(targetDir, prof, withExe(name))
        if (await isExecutableFile(candidate)) {
          return { binaryPath: candidate, expectedBinName: preferredBinName }
        }
      }
    }
  }

  const binDir = Path.join(pluginDir, "bin")
  for (const name of candidateNames) {
    const candidate = Path.join(binDir, withExe(name))
    if (await isExecutableFile(candidate)) {
      return { binaryPath: candidate, expectedBinName: preferredBinName }
    }
  }
  const binEntries = await fs.readdir(binDir, { withFileTypes: true }).catch(() => [])
  const execInBin: string[] = []
  for (const entry of binEntries) {
    if (!entry.isFile()) continue
    const full = Path.join(binDir, entry.name)
    if (await isExecutableFile(full)) execInBin.push(full)
  }
  if (execInBin.length === 1) {
    return { binaryPath: execInBin[0], expectedBinName: preferredBinName }
  }

  for (const name of candidateNames) {
    const candidate = Path.join(pluginDir, withExe(name))
    if (await isExecutableFile(candidate)) {
      return { binaryPath: candidate, expectedBinName: preferredBinName }
    }
  }

  const rootEntries = await fs.readdir(pluginDir, { withFileTypes: true }).catch(() => [])
  const ignoredFiles = new Set([
    "Cargo.toml",
    "Cargo.lock",
    "rustfmt.toml",
    "README.md",
    "LICENSE",
    "philia.yml",
    "philia.yaml",
    "philia.json",
    "package.json",
    "tsconfig.json",
    ".gitignore",
  ])
  for (const entry of rootEntries) {
    if (!entry.isFile() || ignoredFiles.has(entry.name) || entry.name.startsWith(".")) continue
    if (/\.(?:md|toml|ya?ml|json|lock|rs|ts|js|txt)$/i.test(entry.name)) continue
    if (
      entry.name.startsWith("philia-rs-app-template") ||
      entry.name.startsWith("philia-rs") ||
      entry.name.startsWith(`${pluginName}-`) ||
      entry.name.startsWith(`${preferredBinName}-`)
    ) {
      const full = Path.join(pluginDir, entry.name)
      if (await isExecutableFile(full)) {
        return { binaryPath: full, expectedBinName: preferredBinName }
      }
    }
  }

  return { binaryPath: undefined, expectedBinName: preferredBinName }
}

/** 获取默认插件扫描目录列表（同时支持 `plugin/` 与 `plugins/`） */
export function getDefaultPluginDirs(rootDir?: string) {
  const base = Path.resolve(rootDir ?? (getRootDir() || "."))
  return [Path.join(base, "plugin"), Path.join(base, "plugins")]
}

/** 扫描指定目录列表下的全部 TypeScript 与 Rust 二进制插件项目 */
export async function discoverPlugins(
  pluginDirs = getDefaultPluginDirs(),
): Promise<DiscoveredPlugin[]> {
  const discovered = new Map<string, DiscoveredPlugin>()

  for (const rawBase of pluginDirs) {
    const baseDir = Path.resolve(rawBase)
    const sourceLabel = Path.basename(baseDir)
    const entries = await fs.readdir(baseDir, { withFileTypes: true }).catch(() => [])
    entries.sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
      const pluginDir = Path.join(baseDir, entry.name)
      const st = await fs.stat(pluginDir).catch(() => null)
      if (!st?.isDirectory()) continue

      const manifest = await loadPluginManifest(pluginDir).catch(() => undefined)
      const cargoPath = Path.join(pluginDir, "Cargo.toml")
      const cargoRaw = (await isRegularFile(cargoPath))
        ? await fs.readFile(cargoPath, "utf8").catch(() => "")
        : ""
      const cargoInfo = cargoRaw ? parseCargoToml(cargoRaw) : undefined
      const hasCargo = Boolean(cargoInfo?.packageName)
      const pkgPath = Path.join(pluginDir, "package.json")
      const hasPkgJson = await isRegularFile(pkgPath)

      const forcedRust =
        manifest?.runtime === "rust" ||
        manifest?.runtime === "rs" ||
        manifest?.runtime === "binary" ||
        Boolean(manifest?.bin)
      const forcedTs =
        manifest?.runtime === "typescript" ||
        manifest?.runtime === "ts" ||
        manifest?.runtime === "node" ||
        manifest?.runtime === "javascript"
      // Rust Cargo.toml takes precedence over optional lib/app.js compatibility shims.
      const preferRust = forcedRust || (!forcedTs && hasCargo)

      const libApp = Path.join(pluginDir, "lib", "app.js")
      const libImpl = Path.join(pluginDir, "lib", "impl.js")
      const srcApp = Path.join(pluginDir, "src", "app.ts")
      const srcImpl = Path.join(pluginDir, "src", "impl.ts")

      const hasLibApp = await isRegularFile(libApp)
      const hasLibImpl = await isRegularFile(libImpl)
      const hasSrcApp = await isRegularFile(srcApp)
      const hasSrcImpl = await isRegularFile(srcImpl)

      if (
        !preferRust &&
        (forcedTs || hasLibApp || hasLibImpl || (hasPkgJson && (hasSrcApp || hasSrcImpl)))
      ) {
        let pkgName: string | undefined
        let pkgDesc: string | undefined
        if (hasPkgJson) {
          try {
            const pkg = JSON.parse(await fs.readFile(pkgPath, "utf8"))
            pkgName = typeof pkg.name === "string" ? pkg.name : undefined
            pkgDesc = typeof pkg.description === "string" ? pkg.description : undefined
          } catch {}
        }

        const kinds: PluginKind[] = []
        const entryFiles: Partial<Record<PluginKind, string>> = {}
        const sourceFiles: Partial<Record<PluginKind, string>> = {}

        if (hasLibImpl || hasSrcImpl) {
          kinds.push("impl")
          if (hasLibImpl) entryFiles.impl = libImpl
          if (hasSrcImpl) sourceFiles.impl = srcImpl
        }
        if (hasLibApp || hasSrcApp) {
          kinds.push("app")
          if (hasLibApp) entryFiles.app = libApp
          if (hasSrcApp) sourceFiles.app = srcApp
        }
        const manifestRole = resolveManifestRole(manifest)
        if (!kinds.length && manifestRole) {
          kinds.push(...normalizeKinds(manifestRole))
        }
        if (!kinds.length) continue

        if (!discovered.has(entry.name)) {
          discovered.set(entry.name, {
            name: entry.name,
            dir: pluginDir,
            sourceDir: sourceLabel,
            runtime: "typescript",
            kinds,
            built: Boolean(
              (kinds.includes("app") ? hasLibApp : true) &&
                (kinds.includes("impl") ? hasLibImpl : true),
            ),
            hasCargo: false,
            packageName: pkgName,
            description: resolveManifestDesc(manifest) || pkgDesc,
            entryFiles,
            sourceFiles,
            manifest,
          })
        }
        continue
      }

      const { binaryPath, expectedBinName } = await resolveRustBinary(
        pluginDir,
        entry.name,
        cargoInfo,
        manifest,
      )

      if (hasCargo || forcedRust || binaryPath) {
        const mergedType = resolveManifestRole(manifest) || resolveManifestRole(cargoInfo?.metadata)
        const kinds = normalizeKinds(mergedType)
        if (!discovered.has(entry.name)) {
          discovered.set(entry.name, {
            name: entry.name,
            dir: pluginDir,
            sourceDir: sourceLabel,
            runtime: "rust",
            kinds,
            built: Boolean(binaryPath),
            hasCargo,
            packageName: cargoInfo?.packageName || manifest?.name,
            description:
              resolveManifestDesc(manifest) ||
              resolveManifestDesc(cargoInfo?.metadata) ||
              cargoInfo?.description,
            binaryPath,
            expectedBinName,
            manifest: {
              ...cargoInfo?.metadata,
              ...manifest,
            },
          })
        }
      }
    }
  }

  return Array.from(discovered.values())
}

function runCommandStreaming(
  cmd: string,
  args: string[],
  cwd: string,
  logger?: Logger,
  env?: NodeJS.ProcessEnv,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const resolvedCmd = resolvePlatformCommand(cmd)
  return new Promise((resolve, reject) => {
    const child = child_process.spawn(resolvedCmd, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      shell: process.platform === "win32" && /\.(?:cmd|bat)$/i.test(resolvedCmd),
    })
    let stdout = ""
    let stderr = ""

    if (child.stdout) {
      const rl = readline.createInterface({ input: child.stdout })
      rl.on("line", line => {
        stdout += `${line}\n`
        logger?.info(line)
      })
    }
    if (child.stderr) {
      const rl = readline.createInterface({ input: child.stderr })
      rl.on("line", line => {
        stderr += `${line}\n`
        logger?.info(line)
      })
    }

    child.once("error", err => reject(err))
    child.once("close", code => resolve({ code: code ?? 1, stdout, stderr }))
  })
}

/** 构建 TypeScript 或 Rust 插件项目 */
export async function buildPlugin(
  plugin: DiscoveredPlugin,
  logger?: Logger,
  opts: { profile?: CargoProfile } = {},
): Promise<DiscoveredPlugin> {
  if (plugin.runtime === "rust") {
    const customBuild = plugin.manifest?.build
    if (customBuild) {
      const [cmd, ...rest] = splitCommandArgs(customBuild)
      if (!cmd) throw Error("自定义构建命令不能为空")
      const res = await runCommandStreaming(cmd, rest, plugin.dir, logger)
      if (res.code !== 0) {
        throw Error(`Rust 插件构建失败 (exit=${res.code}): ${res.stderr.trim() || customBuild}`)
      }
    } else if (plugin.hasCargo) {
      const profile = opts.profile || plugin.manifest?.profile || "release"
      const args = profile === "release" ? ["build", "--release"] : ["build"]
      logger?.info(`正在编译 Rust 插件 ${plugin.name}: cargo ${args.join(" ")}`)
      let res: { code: number; stdout: string; stderr: string }
      try {
        res = await runCommandStreaming("cargo", args, plugin.dir, logger)
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
          throw Error("未找到 cargo 工具链，请先安装 Rust 或提供预编译二进制文件")
        }
        throw err
      }
      if (res.code !== 0) {
        throw Error(`cargo 编译失败 (exit=${res.code}): ${res.stderr.trim()}`)
      }
    } else if (!plugin.binaryPath) {
      throw Error(`Rust 插件 ${plugin.name} 不包含 Cargo.toml 且未找到预编译可执行文件`)
    }
  } else {
    logger?.info(`正在构建 TypeScript 插件 ${plugin.name}: pnpm run build`)
    const res = await runCommandStreaming("pnpm", ["run", "build"], plugin.dir, logger)
    if (res.code !== 0) {
      throw Error(`TypeScript 插件构建失败 (exit=${res.code}): ${res.stderr.trim()}`)
    }
  }

  const refreshed = await discoverPlugins([Path.dirname(plugin.dir)])
  return refreshed.find(p => p.name === plugin.name) ?? plugin
}

/** 校验 TypeScript 或 Rust 插件项目可用性 */
export async function checkPlugin(
  plugin: DiscoveredPlugin,
  logger?: Logger,
): Promise<{ ok: boolean; detail: string }> {
  if (plugin.runtime === "rust") {
    if (plugin.binaryPath) {
      if (process.platform !== "win32") {
        await fs.chmod(plugin.binaryPath, 0o755).catch(() => {})
      }
      const res = await runCommandStreaming(plugin.binaryPath, ["--version"], plugin.dir)
      if (res.code === 0) {
        return { ok: true, detail: res.stdout.trim() || plugin.binaryPath }
      }
    }
    if (plugin.hasCargo) {
      const res = await runCommandStreaming("cargo", ["check"], plugin.dir, logger)
      if (res.code === 0) return { ok: true, detail: "cargo check 通过" }
      return { ok: false, detail: res.stderr.trim() || `cargo check 失败 (${res.code})` }
    }
    return {
      ok: Boolean(plugin.binaryPath),
      detail: plugin.binaryPath ? `可执行文件就绪: ${plugin.binaryPath}` : "未找到可执行文件",
    }
  }

  const entry = plugin.entryFiles?.app || plugin.entryFiles?.impl
  if (!entry) return { ok: false, detail: "尚未编译生成 lib/app.js 或 lib/impl.js" }
  return { ok: true, detail: `入口文件就绪: ${entry}` }
}

/** 从官方模板仓库克隆 TypeScript 或 Rust 插件项目 */
export async function clonePluginTemplate(
  targetDir: string,
  opts: {
    runtime: PluginRuntime
    mirror?: TemplateMirror
    branch?: string
    logger?: Logger
  },
) {
  const baseUrl = TEMPLATE_MIRRORS[opts.mirror ?? "github"]
  const repoUrl =
    opts.runtime === "rust" ? `${baseUrl}/philia-rs-app-template` : `${baseUrl}/Philia-App-Template`
  const args = ["clone"]
  if (opts.branch) args.push("-b", opts.branch, "--depth", "1")
  args.push(repoUrl, targetDir)

  opts.logger?.info(`正在克隆模板仓库: git ${args.join(" ")}`)
  const res = await runCommandStreaming("git", args, process.cwd(), opts.logger)
  if (res.code !== 0) {
    throw Error(`克隆模板失败 (exit=${res.code}): ${res.stderr.trim()}`)
  }
}

function sanitizeCrateName(raw: string) {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
  if (!cleaned) return "philia-rust-plugin"
  return /^[0-9]/.test(cleaned) ? `plugin-${cleaned}` : cleaned
}

/** 在本地初始化一个与 `philia-rs` 兼容的 Rust 二进制插件脚手架工程 */
export async function scaffoldRustPlugin(
  targetDir: string,
  opts: {
    name?: string
    philiaRsPath?: string
    philiaRsGit?: string
  } = {},
) {
  const dirName = Path.basename(targetDir)
  const crateName = sanitizeCrateName(opts.name || dirName)
  const gitUrl = opts.philiaRsGit || "https://github.com/TRSSo/philia-rs.git"
  const depSpec = (crate: string) =>
    opts.philiaRsPath
      ? `{ path = "${Path.join(Path.resolve(opts.philiaRsPath), "crates", crate).replace(/\\/g, "/")}" }`
      : `{ git = "${gitUrl}" }`

  await fs.mkdir(Path.join(targetDir, "src"), { recursive: true })

  const cargoToml = `[package]
name = "${crateName}"
description = "Philia Rust application plugin"
version = "0.1.0"
edition = "2024"
license = "LGPL-3.0"

[package.metadata.philia]
runtime = "rust"
type = "app"
role = "app"
profile = "release"

[dependencies]
async-trait = "0.1"
clap = { version = "4", features = ["derive"] }
philia-connect = ${depSpec("philia-connect")}
philia-plugin = ${depSpec("philia-plugin")}
philia-project = ${depSpec("philia-project")}
philia-protocol = ${depSpec("philia-protocol")}
philia-util = ${depSpec("philia-util")}
regex = "1"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
serde_yaml_ng = "0.10"
tokio = { version = "1", features = ["full"] }
tracing = "0.1"
tracing-subscriber = { version = "0.3", features = ["env-filter", "fmt"] }
`

  const rustfmtToml = `edition = "2024"
tab_spaces = 2
`

  const philiaYml = YAML.stringify({
    runtime: "rust",
    type: "app",
    profile: "release",
  })

  const gitignore = `/target
/Log
`

  const mainRs = `use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;

use clap::{Parser, Subcommand};
use philia_connect::{
  HandleMap, HttpRpcClient, RpcEndpoint, SessionEndpoint, SocketClient, SocketServer, WsClient,
  WsServer,
};
use philia_plugin::{CommandConfig, PluginAppConfig, PluginAppHost, PluginBuilder, PluginManager};
use philia_project::{
  LoggerConfig, ManagerConfig, PhiliaRpcConfig, PhiliaRpcPath, PhiliaRpcRole, PhiliaRpcType,
};
use philia_protocol::{EventSubscription, MessageSegment, PhiliaApi, PhiliaEvent, RpcApiClient};
use philia_util::{PhiliaError, Result};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::Mutex;
use tracing::{info, warn};
use tracing_subscriber::EnvFilter;

#[derive(Debug, Parser)]
#[command(version, about = "Philia Rust application plugin")]
struct Cli {
  #[arg(short, long, global = true)]
  config: Option<PathBuf>,
  #[command(subcommand)]
  command: Option<Commands>,
}

#[derive(Debug, Subcommand)]
enum Commands {
  /// Run the plugin project from a directory or config.yml
  Run {
    #[arg(default_value = ".")]
    dir: PathBuf,
    #[arg(long)]
    dry_run: bool,
  },
  /// Validate a project config.yml
  Check {
    #[arg(default_value = "config.yml")]
    file: PathBuf,
  },
  /// List registered plugins
  Plugins,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct AppConfig {
  id: String,
  name: String,
  #[serde(default)]
  command: CommandConfig,
  philia: PhiliaRpcConfig,
  #[serde(skip_serializing_if = "Option::is_none")]
  logger: Option<LoggerConfig>,
  #[serde(skip_serializing_if = "Option::is_none")]
  manager: Option<ManagerConfig>,
}

impl AppConfig {
  fn load(path: &Path) -> Result<Self> {
    let raw = std::fs::read_to_string(path)
      .map_err(|e| PhiliaError::msg(format!("failed to read {}: {e}", path.display())))?;
    let cfg: Self = serde_yaml_ng::from_str(&raw)
      .map_err(|e| PhiliaError::msg(format!("invalid YAML configuration: {e}")))?;
    cfg.philia.verify()?;
    if let Some(ref mgr) = cfg.manager {
      mgr.verify()?;
    }
    Ok(cfg)
  }
}

fn register_plugins(manager: &mut PluginManager) {
  let hello_re = Regex::new(r"^hello(?:\\s+(.*))?$").expect("valid regex");
  let plugin = PluginBuilder::new("示例插件", "提供 /ping 与 /hello 示例命令。")
    .command_exact("ping", None, |ctx, args| async move {
      let reply = if args.is_empty() {
        "pong".to_string()
      } else {
        format!("pong: {args}")
      };
      ctx.reply(vec![MessageSegment::text(reply)]).await?;
      Ok(())
    })
    .command_regex(hello_re, None, |ctx, caps| async move {
      let target = caps
        .get(1)
        .and_then(|v| v.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(ctx.event.user.name.as_str());
      ctx
        .reply(vec![MessageSegment::text(format!("Hello, {target}!"))])
        .await?;
      Ok(())
    })
    .build();
  manager.register(plugin);
}

fn resolve_config_and_dir(input: &Path, explicit_cfg: Option<&Path>) -> (PathBuf, PathBuf) {
  let target = if let Some(cfg) = explicit_cfg {
    cfg.to_path_buf()
  } else if (input == Path::new(".") || input == Path::new("config.yml"))
    && let Ok(env_cfg) = std::env::var("PHILIA_CONFIG")
    && !env_cfg.trim().is_empty()
  {
    PathBuf::from(env_cfg)
  } else {
    input.to_path_buf()
  };

  if target.is_file() || target.extension().is_some_and(|e| e == "yml" || e == "yaml") {
    let base = target
      .parent()
      .filter(|p| !p.as_os_str().is_empty())
      .unwrap_or_else(|| Path::new("."))
      .to_path_buf();
    (target, base)
  } else {
    (target.join("config.yml"), target)
  }
}

fn normalize_lexical(path: &Path) -> PathBuf {
  let mut out = PathBuf::new();
  for comp in path.components() {
    match comp {
      Component::Prefix(p) => out.push(p.as_os_str()),
      Component::RootDir => out.push(comp.as_os_str()),
      Component::CurDir => {}
      Component::ParentDir => {
        if matches!(out.components().next_back(), Some(Component::Normal(_))) {
          out.pop();
        }
      }
      Component::Normal(seg) => out.push(seg),
    }
  }
  if out.as_os_str().is_empty() {
    PathBuf::from(".")
  } else {
    out
  }
}

fn resolve_rpc_path(base_dir: &Path, raw: &str) -> String {
  let trimmed = raw.trim();
  if trimmed.starts_with("tcp://")
    || trimmed.starts_with("ws://")
    || trimmed.starts_with("wss://")
    || trimmed.starts_with("http://")
    || trimmed.starts_with("https://")
    || trimmed.starts_with('\\0')
    || trimmed.starts_with(r"\\\\?\\pipe\\")
    || trimmed.starts_with(r"\\\\.\\pipe\\")
  {
    return trimmed.to_string();
  }
  if let Some(rest) = trimmed.strip_prefix("unix://") {
    let p = Path::new(rest);
    let joined = if p.is_absolute() {
      p.to_path_buf()
    } else {
      base_dir.join(p)
    };
    return format!("unix://{}", normalize_lexical(&joined).to_string_lossy());
  }
  if trimmed.starts_with("file://") {
    let p = philia_util::file_uri_to_path(trimmed);
    let joined = if p.is_absolute() { p } else { base_dir.join(p) };
    return normalize_lexical(&joined).to_string_lossy().into_owned();
  }
  let p = Path::new(trimmed);
  let joined = if p.is_absolute() {
    p.to_path_buf()
  } else {
    base_dir.join(p)
  };
  normalize_lexical(&joined).to_string_lossy().into_owned()
}

#[derive(Clone)]
struct DynEndpoint(Arc<dyn RpcEndpoint>);

#[async_trait::async_trait]
impl RpcEndpoint for DynEndpoint {
  fn id(&self) -> &str {
    self.0.id()
  }
  fn is_open(&self) -> bool {
    self.0.is_open()
  }
  async fn request_raw(&self, method: &str, params: Value) -> Result<Value> {
    self.0.request_raw(method, params).await
  }
}

async fn attach_endpoint(
  host: &PluginAppHost,
  connected: &Mutex<HashSet<String>>,
  endpoint: Arc<dyn RpcEndpoint>,
  subscribe: bool,
) -> Result<()> {
  let cid = endpoint.id().to_string();
  if connected.lock().await.contains(&cid) {
    return Ok(());
  }
  let api: Arc<dyn PhiliaApi> = Arc::new(RpcApiClient::new(Arc::new(DynEndpoint(Arc::clone(
    &endpoint,
  )))));
  let self_info = api.get_self_info(false).await?;
  if connected.lock().await.insert(cid.clone()) {
    info!(bot_id = %self_info.id, bot_name = %self_info.name, "connected to Philia implementation");
    host.connect_client(cid.clone(), api, self_info).await;
  }
  if subscribe {
    let subs: Vec<EventSubscription> = ["message", "notice", "request"]
      .into_iter()
      .map(|kind| EventSubscription {
        event_type: kind.to_string(),
        handle: "handle".to_string(),
        scene: None,
        uid: None,
        gid: None,
      })
      .collect();
    endpoint
      .request_raw("receiveEvent", json!({ "event": subs }))
      .await?;
  }
  Ok(())
}

async fn wait_for_shutdown_signal() {
  #[cfg(unix)]
  {
    use tokio::signal::unix::{SignalKind, signal};
    match signal(SignalKind::terminate()) {
      Ok(mut sigterm) => {
        tokio::select! {
          _ = tokio::signal::ctrl_c() => {}
          _ = sigterm.recv() => {}
        }
      }
      Err(_) => {
        let _ = tokio::signal::ctrl_c().await;
      }
    }
  }
  #[cfg(not(unix))]
  {
    let _ = tokio::signal::ctrl_c().await;
  }
}

async fn run_project(cfg: AppConfig, base_dir: PathBuf, dry_run: bool) -> Result<()> {
  let mut host = PluginAppHost::new(PluginAppConfig::new(
    cfg.id.clone(),
    cfg.name.clone(),
    cfg.command.clone(),
  ))?;
  register_plugins(&mut host.manager);
  let host = Arc::new(host);
  host.start().await;

  let connected = Arc::new(Mutex::new(HashSet::<String>::new()));
  let handle = HandleMap::new();
  {
    let host_ref = Arc::clone(&host);
    let conn_ref = Arc::clone(&connected);
    handle.set("handle", move |params: Value, ep: Arc<dyn RpcEndpoint>| {
      let host_ref = Arc::clone(&host_ref);
      let conn_ref = Arc::clone(&conn_ref);
      async move {
        let cid = ep.id().to_string();
        if !conn_ref.lock().await.contains(&cid) {
          let _ = attach_endpoint(&host_ref, &conn_ref, Arc::clone(&ep), false).await;
        }
        let ev: PhiliaEvent = serde_json::from_value(params)
          .map_err(|e| PhiliaError::msg(format!("invalid event: {e}")))?;
        host_ref.dispatch_event(&cid, ev).await;
        Ok(Value::Null)
      }
    });
  }

  let mut sock_clients = Vec::new();
  let mut ws_clients = Vec::new();
  let mut sock_server: Option<Arc<SocketServer>> = None;
  let mut ws_server: Option<Arc<WsServer>> = None;

  match (cfg.philia.rpc_type, cfg.philia.role) {
    (PhiliaRpcType::Socket, PhiliaRpcRole::Client) => {
      let list = match &cfg.philia.path {
        Some(PhiliaRpcPath::List(v)) => v.clone(),
        Some(PhiliaRpcPath::Single(s)) => vec![s.clone()],
        _ => return Err(PhiliaError::msg("missing Socket client path")),
      };
      for raw in list {
        let target = resolve_rpc_path(&base_dir, &raw);
        let cli = SocketClient::from_defaults(handle.clone());
        cli.connect(&target).await?;
        let ep: Arc<dyn RpcEndpoint> = Arc::clone(&cli) as Arc<dyn RpcEndpoint>;
        attach_endpoint(&host, &connected, ep, true).await?;
        sock_clients.push(cli);
      }
    }
    (PhiliaRpcType::WebSocket, PhiliaRpcRole::Client) => {
      let list = match &cfg.philia.path {
        Some(PhiliaRpcPath::List(v)) => v.clone(),
        Some(PhiliaRpcPath::Single(s)) => vec![s.clone()],
        _ => return Err(PhiliaError::msg("missing WebSocket client URL")),
      };
      for url in list {
        let cli = WsClient::from_defaults(handle.clone());
        cli.connect(&url).await?;
        let ep: Arc<dyn RpcEndpoint> = Arc::clone(&cli) as Arc<dyn RpcEndpoint>;
        attach_endpoint(&host, &connected, ep, true).await?;
        ws_clients.push(cli);
      }
    }
    (PhiliaRpcType::Http, PhiliaRpcRole::Client) => {
      let list = match &cfg.philia.path {
        Some(PhiliaRpcPath::List(v)) => v.clone(),
        Some(PhiliaRpcPath::Single(s)) => vec![s.clone()],
        _ => return Err(PhiliaError::msg("missing HTTP client URL")),
      };
      for url in list {
        let cli = Arc::new(HttpRpcClient::new(url));
        let ep: Arc<dyn RpcEndpoint> = cli;
        attach_endpoint(&host, &connected, ep, false).await?;
      }
    }
    (PhiliaRpcType::Socket, PhiliaRpcRole::Server) => {
      let target = match &cfg.philia.path {
        Some(PhiliaRpcPath::Single(s)) => resolve_rpc_path(&base_dir, s),
        Some(PhiliaRpcPath::Port(p)) => format!("tcp://127.0.0.1:{p}"),
        None => resolve_rpc_path(&base_dir, "Philia"),
        _ => return Err(PhiliaError::msg("invalid Socket server path")),
      };
      let srv = Arc::new(SocketServer::from_defaults(handle));
      srv.listen(&target).await?;
      sock_server = Some(srv);
    }
    (PhiliaRpcType::WebSocket, PhiliaRpcRole::Server) => {
      let addr = match &cfg.philia.path {
        Some(PhiliaRpcPath::Port(p)) => format!("127.0.0.1:{p}"),
        Some(PhiliaRpcPath::Single(s)) => s.clone(),
        _ => return Err(PhiliaError::msg("invalid WebSocket server port")),
      };
      let srv = Arc::new(WsServer::from_defaults(handle));
      srv.listen(&addr).await?;
      ws_server = Some(srv);
    }
    _ => return Err(PhiliaError::msg("unsupported HTTP Server role for plugin app")),
  }

  let watcher = if sock_server.is_some() || ws_server.is_some() {
    let ss = sock_server.clone();
    let ws = ws_server.clone();
    let host_ref = Arc::clone(&host);
    let conn_ref = Arc::clone(&connected);
    Some(tokio::spawn(async move {
      let mut ticker = tokio::time::interval(std::time::Duration::from_millis(25));
      loop {
        ticker.tick().await;
        let sessions = if let Some(ref s) = ss {
          s.clients()
        } else if let Some(ref w) = ws {
          w.clients()
        } else {
          Vec::new()
        };
        for session in sessions {
          if !session.is_open() {
            continue;
          }
          let id = session.id().to_string();
          if !conn_ref.lock().await.contains(&id) {
            let ep: Arc<dyn RpcEndpoint> = Arc::new(SessionEndpoint(session));
            if let Err(err) = attach_endpoint(&host_ref, &conn_ref, ep, true).await {
              warn!(client_id = %id, error = %err, "failed to attach inbound session");
            }
          }
        }
      }
    }))
  } else {
    None
  };

  if !dry_run {
    wait_for_shutdown_signal().await;
  }

  if let Some(w) = watcher {
    w.abort();
  }
  if let Some(s) = sock_server {
    s.close().await;
  }
  if let Some(w) = ws_server {
    w.close().await;
  }
  for c in sock_clients {
    c.close().await;
  }
  for c in ws_clients {
    c.close().await;
  }
  host.stop().await;
  Ok(())
}

#[tokio::main]
async fn main() -> ExitCode {
  let filter = std::env::var("PHILIA_LOG")
    .ok()
    .and_then(|v| EnvFilter::try_new(v).ok())
    .or_else(|| EnvFilter::try_from_default_env().ok())
    .unwrap_or_else(|| EnvFilter::new("info"));
  let _ = tracing_subscriber::fmt().with_env_filter(filter).try_init();

  let cli = Cli::parse();
  let explicit_cfg = cli.config.as_deref();
  let res: Result<()> = async {
    match cli.command {
      None | Some(Commands::Plugins) => {
        let mut mgr = PluginManager::default();
        register_plugins(&mut mgr);
        println!("Registered plugins ({}):", mgr.plugin_names().len());
        for name in mgr.plugin_names() {
          println!("  - {name}");
        }
        Ok(())
      }
      Some(Commands::Check { file }) => {
        let (cfg_path, _) = resolve_config_and_dir(&file, explicit_cfg);
        let cfg = AppConfig::load(&cfg_path)?;
        println!("OK: {} ({})", cfg.name, cfg_path.display());
        Ok(())
      }
      Some(Commands::Run { dir, dry_run }) => {
        let (cfg_path, base_dir) = resolve_config_and_dir(&dir, explicit_cfg);
        let cfg = AppConfig::load(&cfg_path)?;
        run_project(cfg, base_dir, dry_run).await
      }
    }
  }
  .await;

  match res {
    Ok(()) => ExitCode::SUCCESS,
    Err(err) => {
      eprintln!("error: {err}");
      ExitCode::FAILURE
    }
  }
}
`

  await Promise.all([
    fs.writeFile(Path.join(targetDir, "Cargo.toml"), cargoToml, "utf8"),
    fs.writeFile(Path.join(targetDir, "rustfmt.toml"), rustfmtToml, "utf8"),
    fs.writeFile(Path.join(targetDir, "philia.yml"), philiaYml, "utf8"),
    fs.writeFile(Path.join(targetDir, ".gitignore"), gitignore, "utf8"),
    fs.writeFile(Path.join(targetDir, "src", "main.rs"), mainRs, "utf8"),
  ])
}

/** 在本地初始化一个 TypeScript 插件脚手架工程 */
export async function scaffoldTsPlugin(targetDir: string, opts: { name?: string } = {}) {
  const dirName = Path.basename(targetDir)
  const pkgName = sanitizeCrateName(opts.name || `philia-${dirName}`)
  await fs.mkdir(Path.join(targetDir, "src", "app"), { recursive: true })

  const pkgJson = JSON.stringify(
    {
      name: pkgName,
      version: "0.1.0",
      description: "Philia TypeScript application plugin",
      license: "LGPL-3.0",
      type: "module",
      scripts: {
        lint: "biome check --write src",
        compile: "node -e \"fs.rmSync('lib',{recursive:true,force:true})\" && tsc",
        minify: "minify lib",
        build: "pnpm lint && pnpm compile && pnpm minify",
      },
      dependencies: {
        philia: "workspace:^",
      },
      exports: {
        ".": "./lib/index.js",
        "./*": "./lib/*/index.js",
        "./*.js": "./lib/*.js",
        "./package.json": "./package.json",
      },
    },
    null,
    2,
  )

  const tsconfigJson = JSON.stringify(
    {
      include: ["src"],
      compilerOptions: {
        types: ["node"],
        rootDir: "src",
        outDir: "lib",
        strict: true,
        module: "nodenext",
        target: "esnext",
        declaration: false,
        allowSyntheticDefaultImports: true,
      },
    },
    null,
    2,
  )

  const indexTs = `export { hello } from "./app/hello.js"
export { Project } from "./app.js"
`

  const appTs = `import path from "node:path"
import { App } from "philia/plugin"

export class Project extends App.Project {
  constructor(config: App.IConfig) {
    super(config, path.join(import.meta.dirname, "app"))
  }
}
`

  const helloTs = `import { createPlugin } from "philia/plugin"

export const hello = new createPlugin("示例插件", "提供 /ping 与 /hello 示例命令。")
  .command("ping", async (ctx, args) => {
    await ctx.reply(args ? \`pong: \${args}\` : "pong")
  })
  .command(/^hello(?:\\s+(.*))?$/i, async (ctx, match) => {
    const target = match[1]?.trim() || ctx.event.user.name
    await ctx.reply(\`Hello, \${target}!\`)
  })
`

  await Promise.all([
    fs.writeFile(Path.join(targetDir, "package.json"), `${pkgJson}\n`, "utf8"),
    fs.writeFile(Path.join(targetDir, "tsconfig.json"), `${tsconfigJson}\n`, "utf8"),
    fs.writeFile(Path.join(targetDir, "src", "index.ts"), indexTs, "utf8"),
    fs.writeFile(Path.join(targetDir, "src", "app.ts"), appTs, "utf8"),
    fs.writeFile(Path.join(targetDir, "src", "app", "hello.ts"), helloTs, "utf8"),
  ])
}

/**
 * 将 TUI 生成的 Socket Client 工作区项目简写（如 `Impl/NapCat`）转换为跨 TS/RS 兼容的路径
 */
export function normalizeSocketClientPaths(philiaCfg: Philia.IConfig, projectDir?: string) {
  if (philiaCfg.type !== "Socket" || philiaCfg.role !== "Client" || !Array.isArray(philiaCfg.path))
    return philiaCfg

  philiaCfg.path = philiaCfg.path.map(raw => {
    if (
      raw.startsWith("tcp://") ||
      raw.startsWith("unix://") ||
      raw.startsWith("file://") ||
      raw.startsWith("\0") ||
      isWindowsPipePath(raw) ||
      Path.isAbsolute(raw) ||
      isWindowsDrivePath(raw) ||
      raw.startsWith("./") ||
      raw.startsWith("../") ||
      raw.startsWith(".\\") ||
      raw.startsWith("..\\")
    )
      return raw

    const targetDir = Path.resolve(getProjectDir(raw))
    let serverSock = "Philia"
    const targetCfg = Path.join(targetDir, "config.yml")
    if (fss.existsSync(targetCfg)) {
      try {
        const parsed = YAML.parse(fss.readFileSync(targetCfg, "utf8"))
        if (typeof parsed?.philia?.path === "string" && parsed.philia.path.trim()) {
          serverSock = parsed.philia.path.trim()
        }
      } catch {}
    }
    if (
      serverSock.startsWith("tcp://") ||
      serverSock.startsWith("\0") ||
      isWindowsPipePath(serverSock)
    )
      return serverSock
    if (serverSock.startsWith("unix://")) {
      const inner = stripLocalSocketScheme(serverSock).path
      if (Path.isAbsolute(inner) || isWindowsDrivePath(inner)) return `unix://${inner}`
      return `unix://${Path.join(targetDir, inner)}`
    }

    const stripped = serverSock.startsWith("file://")
      ? stripLocalSocketScheme(serverSock).path
      : serverSock
    if (Path.isAbsolute(stripped) || isWindowsDrivePath(stripped)) return `file://${stripped}`

    const fullTarget = Path.join(targetDir, stripped)
    if (projectDir) {
      const rel = Path.relative(Path.resolve(projectDir), fullTarget).replace(/\\/g, "/")
      if (Path.isAbsolute(rel) || isWindowsDrivePath(rel)) return `file://${fullTarget}`
      return rel.startsWith(".") ? rel : `./${rel}`
    }
    const normalizedRaw = raw.replace(/\\/g, "/")
    if (/^(?:Impl|App)\/[^/]+$/.test(normalizedRaw)) {
      return `../../${normalizedRaw}/${stripped}`
    }
    return `file://${fullTarget}`
  })

  return philiaCfg
}

export function buildRustPluginConfigSchema(
  name: string,
  kind: PluginKind,
  plugin?: DiscoveredPlugin,
): TSchema {
  if (plugin?.manifest?.schema) {
    if (typeof plugin.manifest.schema === "object") {
      return plugin.manifest.schema as unknown as TSchema
    }
    if (typeof plugin.manifest.schema === "string" && plugin.dir) {
      const schemaFile = Path.resolve(plugin.dir, plugin.manifest.schema)
      if (fss.existsSync(schemaFile)) {
        try {
          const raw = fss.readFileSync(schemaFile, "utf8")
          const parsed = schemaFile.endsWith(".json") ? JSON.parse(raw) : YAML.parse(raw)
          if (parsed && typeof parsed === "object") return parsed as TSchema
        } catch {}
      }
    }
  }
  if (plugin?.dir) {
    const defaultSchemaJson = Path.join(plugin.dir, "schema.json")
    if (fss.existsSync(defaultSchemaJson)) {
      try {
        const parsed = JSON.parse(fss.readFileSync(defaultSchemaJson, "utf8"))
        if (parsed && typeof parsed === "object") return parsed as TSchema
      } catch {}
    }
  }

  if (kind === "impl") {
    return defineConfigSchema(
      Type.Object({
        id: withPhilia(Type.String({ minLength: 1, format: "ulid" }), {
          title: "项目实例 ID",
          autoGenerate: "ulid",
          readonly: true,
          widget: "hidden",
          order: 1,
        }),
        name: withPhilia(Type.String({ minLength: 1, default: name }), {
          title: "Rust 实现端名称",
          readonly: true,
          skipInWizard: true,
          order: 2,
        }),
        philia: createPhiliaRpcSchema("App"),
        logger: createLoggerConfigSchema(),
      }),
      { title: `${name} Rust 实现端配置` },
    )
  }

  return defineConfigSchema(
    Type.Object({
      id: withPhilia(Type.String({ minLength: 1, format: "ulid" }), {
        title: "项目实例 ID",
        autoGenerate: "ulid",
        readonly: true,
        widget: "hidden",
        order: 1,
      }),
      name: withPhilia(Type.String({ minLength: 1, default: name }), {
        title: "Rust 应用端名称",
        readonly: true,
        skipInWizard: true,
        order: 2,
      }),
      command: createCommandConfigSchema(),
      philia: createPhiliaRpcSchema("Impl"),
      logger: createLoggerConfigSchema(),
    }),
    { title: `${name} Rust 应用端配置` },
  )
}

async function createRustProjectConfig(
  name: Common.IConfig["name"],
  kind: PluginKind,
  plugin?: DiscoveredPlugin,
): Promise<RustProjectConfig> {
  const schema = buildRustPluginConfigSchema(name, kind, plugin)
  const cfg = await renderCreateWizard<RustProjectConfig>(schema, {
    resolveSource: Philia.Project.resolveDynamicSource,
    initialValues: { name },
  })
  if (cfg.philia) normalizeSocketClientPaths(cfg.philia)
  return cfg
}

function forwardProcessLine(logger: Logger, line: string, defaultError = false) {
  const plain = line.replace(ANSI_ESCAPE_RE, "").trim()
  if (!plain) return
  if (/\bTRACE\b/.test(plain)) logger.trace(plain)
  else if (/\bDEBUG\b/.test(plain)) logger.debug(plain)
  else if (/\bWARN(?:ING)?\b/.test(plain)) logger.warn(plain)
  else if (/\b(?:ERROR|FATAL)\b|^error:/i.test(plain)) logger.error(plain)
  else if (/\bINFO\b/.test(plain)) logger.info(plain)
  else if (defaultError) logger.warn(plain)
  else logger.info(plain)
}

/** 托管运行于 `plugin/` 或 `plugins/` 目录下的 Rust 二进制插件项目 */
export class RustBinaryProject extends Common.Project {
  static pluginInfo: DiscoveredPlugin
  static pluginKind: PluginKind = "app"
  static readonly isRustBinary = true

  declare config: RustProjectConfig
  plugin: DiscoveredPlugin
  kind: PluginKind
  child?: child_process.ChildProcess
  autoExitOnChildStop = false
  startupCheckMs = 150
  stopTimeoutMs = 3000
  stopping = false

  constructor(config: RustProjectConfig, plugin?: DiscoveredPlugin, kind?: PluginKind) {
    const ctor = new.target as typeof RustBinaryProject
    const resolvedPlugin = plugin ?? ctor.pluginInfo
    const resolvedKind = kind ?? ctor.pluginKind
    if (resolvedKind === "app" && config.command === undefined) {
      config.command = { prefix: "/", split: " " }
    }
    super(config)
    this.plugin = resolvedPlugin
    this.kind = resolvedKind
  }

  static override getConfigSchema(name = "RustPlugin") {
    return buildRustPluginConfigSchema(
      name,
      RustBinaryProject.pluginKind,
      RustBinaryProject.pluginInfo,
    )
  }

  static createClass(plugin: DiscoveredPlugin, kind: PluginKind) {
    return class BoundRustBinaryProject extends RustBinaryProject {
      static override pluginInfo = plugin
      static override pluginKind = kind
      static override getConfigSchema(name = plugin.name) {
        return buildRustPluginConfigSchema(name, kind, plugin)
      }
      static override createConfig(name: Common.IConfig["name"]) {
        return createRustProjectConfig(name, kind, plugin)
      }
    }
  }

  static override createConfig(name: Common.IConfig["name"]): Promise<RustProjectConfig> {
    return createRustProjectConfig(name, RustBinaryProject.pluginKind, RustBinaryProject.pluginInfo)
  }

  verifyConfig() {
    const ctor = this.constructor as typeof RustBinaryProject
    const kind = this.kind ?? ctor.pluginKind
    if (typeof this.config.id !== "string" || !this.config.id.trim())
      throw TypeError("Rust 插件项目 id 必须为非空字符串")
    if (typeof this.config.name !== "string" || !this.config.name.trim())
      throw TypeError("Rust 插件项目 name 必须为非空字符串")
    if (kind === "app" && this.config.command !== undefined) {
      if (
        typeof this.config.command.prefix !== "string" ||
        typeof this.config.command.split !== "string"
      )
        throw TypeError("命令插件配置必须为字符串")
    }
  }

  async ensureBinary(): Promise<string> {
    const cargoPath = Path.join(this.plugin.dir, "Cargo.toml")
    const cargoRaw = (await isRegularFile(cargoPath))
      ? await fs.readFile(cargoPath, "utf8").catch(() => "")
      : ""
    const cargoInfo = cargoRaw ? parseCargoToml(cargoRaw) : undefined
    const hasCargo = Boolean(cargoInfo?.packageName)
    const manifest =
      (await loadPluginManifest(this.plugin.dir).catch(() => undefined)) ?? this.plugin.manifest

    let { binaryPath } = await resolveRustBinary(
      this.plugin.dir,
      this.plugin.name,
      cargoInfo,
      manifest,
    )
    if (!binaryPath && (hasCargo || manifest?.build)) {
      const built = await buildPlugin({ ...this.plugin, hasCargo, manifest }, this.logger, {
        profile: manifest?.profile,
      })
      this.plugin = built
      binaryPath = built.binaryPath
    }
    if (!binaryPath) {
      throw Error(
        `未找到 Rust 插件 ${this.plugin.name} 的可执行文件（目录: ${this.plugin.dir}），请先编译或在 philia.yml 中指定 bin`,
      )
    }
    if (process.platform !== "win32") {
      await fs.chmod(binaryPath, 0o755).catch(() => {})
    }
    return binaryPath
  }

  resolveArgs(projectDir: string, configPath: string): string[] {
    const template = this.plugin.manifest?.args
    if (Array.isArray(template)) {
      return template.map(arg =>
        arg.replaceAll("{dir}", projectDir).replaceAll("{config}", configPath),
      )
    }
    return ["run"]
  }

  async start() {
    if (this.child) throw Error("Rust 插件项目已启动")
    const binPath = await this.ensureBinary()
    const projectDir = process.cwd()
    const configPath = Path.join(projectDir, "config.yml")

    if (await isRegularFile(configPath)) {
      try {
        const diskCfg = YAML.parse(await fs.readFile(configPath, "utf8"))
        if (
          diskCfg?.philia?.type === "Socket" &&
          diskCfg.philia.role === "Client" &&
          Array.isArray(diskCfg.philia.path)
        ) {
          const before = JSON.stringify(diskCfg.philia.path)
          normalizeSocketClientPaths(diskCfg.philia, projectDir)
          if (JSON.stringify(diskCfg.philia.path) !== before) {
            await fs.writeFile(configPath, YAML.stringify(diskCfg), "utf8")
          }
        }
      } catch {}
    }

    const args = this.resolveArgs(projectDir, configPath)
    this.stopping = false
    this.logger.info(`启动 Rust 插件进程: ${binPath} ${args.join(" ")}`)

    const child = child_process.spawn(binPath, args, {
      cwd: projectDir,
      env: {
        ...process.env,
        PHILIA_PROJECT_DIR: projectDir,
        PHILIA_CONFIG_PATH: configPath,
        PHILIA_CONFIG: configPath,
        PHILIA_PLUGIN_DIR: this.plugin.dir,
        PHILIA_MANAGED: "1",
        PHILIA_MANAGER_HOSTED: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
      shell: process.platform === "win32" && /\.(?:cmd|bat)$/i.test(binPath),
    })
    this.child = child

    const stderrTail: string[] = []
    if (child.stdout) {
      const rl = readline.createInterface({ input: child.stdout })
      rl.on("line", line => forwardProcessLine(this.logger, line, false))
    }
    if (child.stderr) {
      const rl = readline.createInterface({ input: child.stderr })
      rl.on("line", line => {
        if (stderrTail.length >= 20) stderrTail.shift()
        stderrTail.push(line)
        forwardProcessLine(this.logger, line, true)
      })
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        cleanup()
        resolve()
      }, this.startupCheckMs)

      const onError = (err: Error) => {
        if (settled) return
        settled = true
        cleanup()
        this.child = undefined
        reject(err)
      }

      const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
        if (settled) return
        settled = true
        cleanup()
        this.child = undefined
        if (this.stopping) {
          resolve()
          return
        }
        const detail = stderrTail.join("\n").trim()
        reject(
          Error(
            `Rust 插件进程启动失败 (code=${code ?? "null"}, signal=${signal ?? "none"})${detail ? `: ${detail}` : ""}`,
          ),
        )
      }

      const cleanup = () => {
        clearTimeout(timer)
        child.off("error", onError)
        child.off("exit", onExit)
      }

      child.once("error", onError)
      child.once("exit", onExit)
    })

    child.once("exit", (code, signal) => {
      if (this.child === child) this.child = undefined
      if (!this.stopping) {
        this.logger.error(
          `Rust 插件进程异常退出 (code=${code ?? "null"}, signal=${signal ?? "none"})`,
        )
        if (this.autoExitOnChildStop) {
          this.manager.stop().finally(() => process.exit(code ?? 1))
        }
      }
    })
  }

  async stop() {
    const child = this.child
    if (!child) return
    this.stopping = true
    this.child = undefined

    if (child.exitCode !== null || child.signalCode !== null) {
      this.stopping = false
      return
    }

    await new Promise<void>(resolve => {
      let termTimer: NodeJS.Timeout | undefined
      let killTimer: NodeJS.Timeout | undefined

      const done = () => {
        clearTimeout(termTimer)
        clearTimeout(killTimer)
        resolve()
      }

      child.once("exit", done)

      if (process.platform === "win32") {
        // Windows has no POSIX SIGINT for piped child processes; child.kill() calls TerminateProcess cleanly.
        try {
          child.kill()
        } catch {
          if (child.exitCode !== null || child.signalCode !== null) {
            done()
            return
          }
        }
      } else {
        let signaled = false
        try {
          signaled = child.kill("SIGINT")
        } catch {}
        if (!signaled && child.exitCode === null && child.signalCode === null) {
          try {
            child.kill("SIGTERM")
          } catch {}
        }
        termTimer = setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) {
            try {
              child.kill("SIGTERM")
            } catch {}
          }
        }, this.stopTimeoutMs)
        termTimer.unref?.()
      }

      killTimer = setTimeout(
        () => {
          if (child.exitCode === null && child.signalCode === null) {
            try {
              child.kill("SIGKILL")
            } catch {}
          }
          if (child.exitCode !== null || child.signalCode !== null) done()
        },
        process.platform === "win32" ? this.stopTimeoutMs : this.stopTimeoutMs + 1000,
      )
      killTimer.unref?.()
    })

    this.stopping = false
  }
}
