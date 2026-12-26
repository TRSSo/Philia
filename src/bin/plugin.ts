import { spawn } from "node:child_process"
import fs from "node:fs/promises"
import Path from "node:path"
import YAML from "yaml"
import { getLogger } from "#logger"

export type PluginRole = "app" | "impl"

export interface PluginEntry {
  name: string
  dir: string
  version?: string
  description?: string
  role?: string
  hasManifest: boolean
  hasPackageJson: boolean
}

export interface ParsedPluginArgs {
  subcommand: string
  name?: string
  role: PluginRole
  pluginsDir: string
  json: boolean
}

const SAFE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/

export function validatePluginName(name: string): string {
  const trimmed = name.trim()
  if (
    !trimmed ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("..") ||
    Path.isAbsolute(trimmed) ||
    !SAFE_NAME_RE.test(trimmed)
  ) {
    throw Error(`非法的插件名称: ${name}`)
  }
  return trimmed
}

export function resolvePluginPath(pluginsDir: string, name: string): string {
  const safe = validatePluginName(name)
  const base = Path.resolve(pluginsDir)
  const target = Path.resolve(base, safe)
  const rel = Path.relative(base, target)
  if (!rel || rel.startsWith("..") || Path.isAbsolute(rel)) {
    throw Error(`插件路径越界: ${name}`)
  }
  return target
}

export function parsePluginArgs(argv: string[]): ParsedPluginArgs {
  const subcommand = argv[0] ?? "list"
  let name: string | undefined
  let role: PluginRole = "app"
  let pluginsDir = Path.join(process.cwd(), "plugin")
  let json = false

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--role" && argv[i + 1]) {
      const val = argv[++i]
      if (val !== "app" && val !== "impl") throw Error(`不支持的插件角色: ${val}`)
      role = val
    } else if (arg === "--plugins-dir" && argv[i + 1]) {
      pluginsDir = Path.resolve(argv[++i])
    } else if (arg === "--json") {
      json = true
    } else if (!arg.startsWith("-") && !name) {
      name = arg
    }
  }

  return { subcommand, name, role, pluginsDir, json }
}

async function readJsonFile(file: string): Promise<Record<string, unknown> | undefined> {
  try {
    const raw = await fs.readFile(file, "utf8")
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

async function readYamlFile(file: string): Promise<Record<string, unknown> | undefined> {
  try {
    const raw = await fs.readFile(file, "utf8")
    const parsed = YAML.parse(raw)
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

function runCommand(cmd: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: "inherit", shell: process.platform === "win32" })
    child.on("error", reject)
    child.on("close", code => {
      if (code === 0) resolve()
      else reject(Error(`命令执行失败 (${cmd} ${args.join(" ")}): exit ${code}`))
    })
  })
}

export async function listPlugins(pluginsDir: string): Promise<PluginEntry[]> {
  let entries: import("node:fs").Dirent[]
  try {
    entries = await fs.readdir(pluginsDir, { withFileTypes: true })
  } catch (err: any) {
    if (err?.code === "ENOENT") return []
    throw err
  }
  const results: PluginEntry[] = []
  for (const dirent of entries) {
    if (!dirent.isDirectory() || dirent.name.startsWith(".")) continue
    const dir = Path.join(pluginsDir, dirent.name)
    const pkg = await readJsonFile(Path.join(dir, "package.json"))
    const manifest = await readYamlFile(Path.join(dir, "philia.yml"))
    results.push({
      name: dirent.name,
      dir,
      version:
        (typeof manifest?.version === "string" ? manifest.version : undefined) ??
        (typeof pkg?.version === "string" ? pkg.version : undefined),
      description:
        (typeof manifest?.description === "string" ? manifest.description : undefined) ??
        (typeof pkg?.description === "string" ? pkg.description : undefined),
      role: typeof manifest?.role === "string" ? manifest.role : undefined,
      hasManifest: Boolean(manifest),
      hasPackageJson: Boolean(pkg),
    })
  }
  results.sort((a, b) => a.name.localeCompare(b.name))
  return results
}

export async function scaffoldPlugin(
  pluginsDir: string,
  name: string,
  role: PluginRole = "app",
): Promise<string> {
  const targetDir = resolvePluginPath(pluginsDir, name)
  const exists = await fs.stat(targetDir).catch(() => null)
  if (exists) throw Error(`插件目录已存在: ${targetDir}`)

  await fs.mkdir(Path.join(targetDir, "src"), { recursive: true })
  const pkg = {
    name: name.toLowerCase(),
    version: "0.0.1",
    type: "module",
    main: "lib/index.js",
    scripts: {
      build: "tsc",
    },
    dependencies: {
      philia: "workspace:^",
    },
  }
  const tsconfig = {
    compilerOptions: {
      target: "ESNext",
      module: "NodeNext",
      moduleResolution: "NodeNext",
      outDir: "lib",
      rootDir: "src",
      declaration: true,
      strict: true,
      skipLibCheck: true,
    },
    include: ["src"],
  }
  const manifest = [
    "# yaml-language-server: $schema=https://p.trss.me/schema/philia-manifest.schema.json",
    `name: ${name}`,
    "version: 0.0.1",
    `role: ${role}`,
    `description: Philia ${role} plugin`,
    "",
  ].join("\n")
  const indexSource =
    role === "app"
      ? [
          'import { App } from "philia/plugin"',
          "",
          `export default class ${name.replace(/[^a-zA-Z0-9]/g, "") || "Plugin"}App extends App {`,
          "  // Register plugins or hooks here",
          "}",
          "",
        ].join("\n")
      : [`export const name = ${JSON.stringify(name)}`, 'export const role = "impl"', ""].join("\n")

  await fs.writeFile(Path.join(targetDir, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`)
  await fs.writeFile(
    Path.join(targetDir, "tsconfig.json"),
    `${JSON.stringify(tsconfig, null, 2)}\n`,
  )
  await fs.writeFile(Path.join(targetDir, "philia.yml"), manifest)
  await fs.writeFile(Path.join(targetDir, "src", "index.ts"), indexSource)
  return targetDir
}

export async function removePlugin(pluginsDir: string, name: string): Promise<string> {
  const targetDir = resolvePluginPath(pluginsDir, name)
  const exists = await fs.stat(targetDir).catch(() => null)
  if (!exists) throw Error(`未找到插件目录: ${targetDir}`)
  await fs.rm(targetDir, { recursive: true, force: true })
  return targetDir
}

export async function runPluginCli(argv: string[]): Promise<void> {
  const logger = getLogger("PLUGIN")
  const parsed = parsePluginArgs(argv)

  switch (parsed.subcommand) {
    case "list": {
      const plugins = await listPlugins(parsed.pluginsDir)
      if (parsed.json) {
        console.log(JSON.stringify(plugins, null, 2))
      } else if (plugins.length === 0) {
        logger.info(`目录 ${parsed.pluginsDir} 下暂无插件`)
      } else {
        for (const p of plugins) {
          logger.info(
            `${p.name}${p.version ? `@${p.version}` : ""}${p.role ? ` [${p.role}]` : ""}${p.description ? ` - ${p.description}` : ""}`,
          )
        }
      }
      return
    }
    case "new": {
      if (!parsed.name) throw Error("用法: philia plugin new <name> [--role app|impl]")
      const dir = await scaffoldPlugin(parsed.pluginsDir, parsed.name, parsed.role)
      if (parsed.json) {
        console.log(JSON.stringify({ created: dir, name: parsed.name, role: parsed.role }))
      } else {
        logger.info(`已创建插件模板: ${dir}`)
      }
      return
    }
    case "build": {
      if (!parsed.name) throw Error("用法: philia plugin build <name>")
      const dir = resolvePluginPath(parsed.pluginsDir, parsed.name)
      await runCommand("pnpm", ["run", "build"], dir)
      if (parsed.json) {
        console.log(JSON.stringify({ built: dir, name: parsed.name }))
      } else {
        logger.info(`插件构建完成: ${parsed.name}`)
      }
      return
    }
    case "remove": {
      if (!parsed.name) throw Error("用法: philia plugin remove <name>")
      const dir = await removePlugin(parsed.pluginsDir, parsed.name)
      if (parsed.json) {
        console.log(JSON.stringify({ removed: dir, name: parsed.name }))
      } else {
        logger.info(`已移除插件: ${dir}`)
      }
      return
    }
    case "update": {
      if (!parsed.name) throw Error("用法: philia plugin update <name>")
      const dir = resolvePluginPath(pluginsDirOrDefault(parsed.pluginsDir), parsed.name)
      await runCommand("git", ["pull", "--ff-only"], dir)
      if (parsed.json) {
        console.log(JSON.stringify({ updated: dir, name: parsed.name }))
      } else {
        logger.info(`已更新插件: ${parsed.name}`)
      }
      return
    }
    default:
      throw Error(`未知的 plugin 子命令: ${parsed.subcommand}`)
  }
}

function pluginsDirOrDefault(dir: string): string {
  return dir || Path.join(process.cwd(), "plugin")
}

const isEntrypoint = process.argv[1]?.endsWith("plugin.js") || process.argv[2] === "plugin"
if (isEntrypoint) {
  const args = process.argv.slice(process.argv[2] === "plugin" ? 3 : 2)
  runPluginCli(args).catch(err => {
    getLogger("PLUGIN").error((err as Error)?.message ?? err)
    process.exitCode = 1
  })
}
