import child_process from "node:child_process"
import fs from "node:fs/promises"
import Path from "node:path"
import * as inquirer from "@inquirer/prompts"
import YAML from "yaml"
import type { Logger } from "#logger"
import { getProjectDir } from "#util"
import { type inquirerSelect, selectArray, sendInfo } from "#util/tui.js"
import ProjectManagerTui from "./manager/tui.js"
import type * as Common from "./project/common.js"
import * as Project from "./project/index.js"
import * as PhiliaProject from "./project/philia.js"
import type { TSchema } from "./schema/index.js"
import { renderCreateWizard } from "./schema/tui.js"

function formatPluginBadge(plugin: Project.DiscoveredPlugin) {
  const runtime =
    plugin.runtime === "rust" ? (plugin.hasCargo ? "Rust · Cargo" : "Rust · 二进制") : "TypeScript"
  const roles = plugin.kinds.map(k => (k === "impl" ? "实现端" : "应用端")).join("/")
  const status = plugin.built ? "已构建" : "未构建"
  return `${runtime} | ${roles} | ${status} (${plugin.sourceDir}/${plugin.name})`
}

export function openInEditor(filePath: string) {
  const rawEditor =
    process.env.VISUAL || process.env.EDITOR || (process.platform === "win32" ? "notepad" : "vi")
  const [rawCmd, ...editorArgs] = Project.splitCommandArgs(rawEditor)
  const cmd = Project.resolvePlatformCommand(
    rawCmd || (process.platform === "win32" ? "notepad" : "vi"),
  )
  const res = child_process.spawnSync(cmd, [...editorArgs, filePath], {
    stdio: "inherit",
    shell: process.platform === "win32" && /\.(?:cmd|bat)$/i.test(cmd),
  })
  if (res.error) throw res.error
  return res.status ?? 0
}

export default class Tui {
  impl_path = getProjectDir("Impl")
  app_path = getProjectDir("App")
  plugin_paths = Project.getDefaultPluginDirs()
  constructor(public logger: Logger) {}

  async refreshPlugins() {
    return Project.refreshPlugins(this.plugin_paths)
  }

  async main() {
    for (;;)
      try {
        await this.refreshPlugins()
        const list = await this.list()
        const create = Symbol("create")
        const plugins = Symbol("plugins")
        const exit = Symbol("exit")
        const choose = await inquirer.select<symbol | string>({
          message: "欢迎使用 Philia 项目管理器",
          choices: [
            ...list,
            { name: "🆕 创建项目", value: create },
            { name: "📦 插件管理", value: plugins },
            { name: "🔚 退出", value: exit },
          ],
          pageSize: list.length + 3,
        })
        switch (choose) {
          case create:
            await this.create()
            break
          case plugins:
            await this.managePlugins()
            break
          case exit:
            this.exit()
            break
          default:
            await new ProjectManagerTui(this.logger, choose as string, this.plugin_paths).main()
        }
      } catch (err) {
        if ((err as Error)?.name !== "ExitPromptError") this.logger.error(err)
        await sendInfo()
      }
  }

  private async describeInstance(instanceDir: string): Promise<string | undefined> {
    try {
      const cfg = YAML.parse(await fs.readFile(Path.join(instanceDir, "config.yml"), "utf8"))
      const key = Project.resolveProjectKey(cfg)
      if (!key) return undefined
      const plugin = Project.getPluginInfo(key)
      const runtime = plugin
        ? plugin.runtime === "rust"
          ? "Rust 插件"
          : "TypeScript 插件"
        : "内置协议"
      const rpc = cfg.philia?.type ? ` · ${cfg.philia.type} ${cfg.philia.role ?? ""}`.trimEnd() : ""
      return `${runtime}: ${plugin?.name ?? key}${rpc}`
    } catch {
      return undefined
    }
  }

  async list() {
    const ret: inquirerSelect<string> = []
    let index = 0
    const impl_list = (await fs.readdir(this.impl_path).catch(() => [])).sort()
    if (impl_list.length) {
      ret.push(new inquirer.Separator("────实现端────"))
      for (const i of impl_list) {
        const value = Path.join(this.impl_path, i)
        const description = await this.describeInstance(value)
        ret.push(
          description
            ? { name: `${++index}. ${i}`, value, description }
            : { name: `${++index}. ${i}`, value },
        )
      }
    }
    const app_list = (await fs.readdir(this.app_path).catch(() => [])).sort()
    if (app_list.length) {
      ret.push(new inquirer.Separator("────应用端────"))
      for (const i of app_list) {
        const value = Path.join(this.app_path, i)
        const description = await this.describeInstance(value)
        ret.push(
          description
            ? { name: `${++index}. ${i}`, value, description }
            : { name: `${++index}. ${i}`, value },
        )
      }
    }
    if (ret.length) ret.push(new inquirer.Separator("──────────────"))
    return ret
  }

  async create(preselected?: { type: "impl" | "app"; name: string }) {
    await this.refreshPlugins()
    const type =
      preselected?.type ??
      (await inquirer.select({
        message: "请选择 Philia 类型",
        choices: [
          { name: "实现端", value: "impl" },
          { name: "应用端", value: "app" },
        ],
      } as const))

    const project_list = Object.keys(Project[type])
    if (!project_list.length) return sendInfo("没有可创建项目")
    const descriptions = project_list.map(key => {
      const p = Project.getPluginInfo(key)
      return p ? formatPluginBadge(p) : "内置协议"
    })
    const name =
      preselected?.name ??
      (await inquirer.select({
        message: "选择创建项目",
        choices: selectArray(project_list, descriptions),
      }))

    const pluginInfo = Project.getPluginInfo(name)
    if (pluginInfo && !pluginInfo.built) {
      if (pluginInfo.runtime === "rust" && pluginInfo.hasCargo) {
        if (
          await inquirer.confirm({
            message: `Rust 插件 ${name} 尚未编译，是否立即执行 cargo build --release?`,
            default: true,
          })
        ) {
          await Project.buildPlugin(pluginInfo, this.logger)
          await this.refreshPlugins()
        }
      } else if (pluginInfo.runtime === "typescript") {
        await Project.buildPlugin(pluginInfo, this.logger)
        await this.refreshPlugins()
      }
    }

    const project = (await (Project[type] as typeof Project.impl & typeof Project.app)[name]())
      .Project as typeof Common.Project & {
      createConfig?: (name: string) => Promise<Record<string, any>>
      getConfigSchema?: (name?: string, connectType?: "Impl" | "App") => TSchema
      configSchema?: TSchema
    }
    const connectTarget: "Impl" | "App" = type === "impl" ? "App" : "Impl"
    let config: Record<string, any>
    if (typeof project.createConfig === "function") {
      config = await project.createConfig(name)
    } else {
      const rawSchema =
        typeof project.getConfigSchema === "function"
          ? project.getConfigSchema(name, connectTarget)
          : project.configSchema
      if (!rawSchema) {
        throw TypeError(`插件 ${name} 未提供 createConfig 或 getConfigSchema 配置定义`)
      }
      config = await renderCreateWizard<Record<string, any>>(rawSchema, {
        resolveSource: PhiliaProject.Project.resolveDynamicSource,
        initialValues: { name },
      })
    }
    if (pluginInfo && !config.plugin) {
      config.plugin = pluginInfo.name
    }

    let path = await inquirer.input({
      message: "请输入项目名:",
      validate: async input => {
        if (Path.basename(input) !== input) return "输入无效"
        if (await fs.stat(Path.join(this[`${type}_path`], input)).catch(() => false))
          return "项目已存在"
        return true
      },
      required: true,
      default: config.name,
    })
    path = Path.join(this[`${type}_path`], path)

    if (pluginInfo?.runtime === "rust" && config.philia) {
      Project.normalizeSocketClientPaths(config.philia, path)
    }

    await fs.mkdir(path, { recursive: true })
    const cwd = process.cwd()
    let failed = false
    try {
      process.chdir(path)
      const instance = new (
        project as unknown as new (
          cfg: Record<string, any>,
        ) => {
          verifyConfig?: () => void
        }
      )(config)
      if (typeof instance.verifyConfig === "function") instance.verifyConfig()
      await fs.writeFile("config.yml", YAML.stringify(config))
    } catch (err) {
      failed = true
      throw err
    } finally {
      process.chdir(cwd)
      if (failed) await fs.rm(path, { recursive: true, force: true })
    }
    await new ProjectManagerTui(this.logger, path, this.plugin_paths).main()
  }

  async managePlugins() {
    const createSym = Symbol("createPlugin")
    const backSym = Symbol("back")
    for (;;) {
      const discovered = await this.refreshPlugins()
      const choices: inquirerSelect<symbol | string> = [
        ...selectArray(
          discovered.map(
            p =>
              [
                p.name,
                `[${p.runtime === "rust" ? "Rust" : "TS"}] ${p.name}${p.built ? "" : " (未构建)"}`,
              ] as const,
          ),
          discovered.map(formatPluginBadge),
        ),
        { name: "🆕 创建/安装插件", value: createSym },
        { name: "🔙 返回", value: backSym },
      ]

      const choose = await inquirer.select<symbol | string>({
        message: "插件管理 (plugin / plugins)",
        choices,
        pageSize: Math.max(choices.length, 8),
      })

      if (choose === backSym) return
      if (choose === createSym) {
        await this.installOrCreatePlugin()
        continue
      }

      const selected = discovered.find(p => p.name === choose)
      if (selected) await this.pluginMenu(selected)
    }
  }

  private async selectPluginRootDir() {
    const existing: string[] = []
    for (const dir of this.plugin_paths) {
      if (await fs.stat(dir).catch(() => null)) existing.push(dir)
    }
    if (existing.length <= 1) return existing[0] ?? this.plugin_paths[0]
    return inquirer.select({
      message: "请选择插件存放目录",
      choices: existing.map(dir => ({ name: Path.basename(dir), value: dir })),
    })
  }

  async installOrCreatePlugin() {
    const mode = await inquirer.select({
      message: "请选择插件创建方式",
      choices: [
        { name: "🦀 Rust 插件（本地脚手架初始化）", value: "rust-scaffold" },
        { name: "🦀 Rust 插件（从 philia-rs-app-template 克隆）", value: "rust-clone" },
        { name: "📘 TypeScript 插件（本地脚手架初始化）", value: "ts-scaffold" },
        { name: "📘 TypeScript 插件（从 Philia-App-Template 克隆）", value: "ts-clone" },
        { name: "🔙 返回", value: "back" },
      ],
    } as const)
    if (mode === "back") return

    const baseDir = await this.selectPluginRootDir()
    await fs.mkdir(baseDir, { recursive: true })

    const defaultName = mode.startsWith("rust") ? "rs-template" : "template"
    const pluginName = await inquirer.input({
      message: "请输入插件目录名:",
      default: defaultName,
      required: true,
      validate: async input => {
        if (!input.trim() || Path.basename(input) !== input) return "目录名无效"
        for (const root of this.plugin_paths) {
          if (await fs.stat(Path.join(root, input)).catch(() => null)) return `插件 ${input} 已存在`
        }
        return true
      },
    })
    const targetDir = Path.join(baseDir, pluginName)

    if (mode === "rust-scaffold") {
      await Project.scaffoldRustPlugin(targetDir, { name: pluginName })
      this.logger.info(`已初始化 Rust 插件工程: ${targetDir}`)
    } else if (mode === "ts-scaffold") {
      await Project.scaffoldTsPlugin(targetDir, { name: pluginName })
      this.logger.info(`已初始化 TypeScript 插件工程: ${targetDir}`)
    } else {
      const mirror = await inquirer.select<Project.TemplateMirror>({
        message: "请选择代码仓库镜像源",
        choices: [
          { name: "GitHub (推荐国外)", value: "github" },
          { name: "Gitee (推荐国内)", value: "gitee" },
          { name: "GitLab", value: "gitlab" },
          { name: "GitCode", value: "gitcode" },
        ],
      })
      const runtime = mode === "rust-clone" ? "rust" : "typescript"
      const branch =
        runtime === "typescript"
          ? await inquirer.select({
              message: "请选择克隆分支",
              choices: [
                { name: "预编译分支 (lib)", value: "lib" },
                { name: "源码开发分支 (main)", value: "" },
              ],
            } as const)
          : ""
      await Project.clonePluginTemplate(targetDir, {
        runtime,
        mirror,
        branch: branch || undefined,
        logger: this.logger,
      })
    }

    const discovered = await this.refreshPlugins()
    const created = discovered.find(p => p.name === pluginName)
    if (created && !created.built) {
      if (
        await inquirer.confirm({
          message: `是否立即构建插件 ${pluginName}?`,
          default: true,
        })
      ) {
        await Project.buildPlugin(created, this.logger)
        await this.refreshPlugins()
      }
    }
  }

  async pluginMenu(initial: Project.DiscoveredPlugin) {
    let plugin = initial
    for (;;) {
      const refreshed = (await this.refreshPlugins()).find(p => p.name === plugin.name)
      if (!refreshed) return
      plugin = refreshed

      const action = await inquirer.select({
        message: `${plugin.name} [${formatPluginBadge(plugin)}]`,
        choices: [
          { name: "🆕 以此插件创建项目实例", value: "create" },
          { name: "🔨 构建 / 重新编译", value: "build" },
          { name: "⚙️ 配置插件清单 (philia.yml)", value: "configure" },
          { name: "✏️ 编辑插件文件", value: "edit" },
          { name: "🔍 校验插件状态", value: "check" },
          { name: "🗑️ 删除插件", value: "delete" },
          { name: "🔙 返回", value: "back" },
        ],
      } as const)

      switch (action) {
        case "back":
          return
        case "create": {
          const kind =
            plugin.kinds.length === 1
              ? plugin.kinds[0]
              : await inquirer.select<Project.PluginKind>({
                  message: "请选择创建的项目端类型",
                  choices: plugin.kinds.map(k => ({
                    name: k === "impl" ? "实现端" : "应用端",
                    value: k,
                  })),
                })
          await this.create({ type: kind, name: plugin.name })
          break
        }
        case "build": {
          const profile =
            plugin.runtime === "rust" && plugin.hasCargo
              ? await inquirer.select<Project.CargoProfile>({
                  message: "请选择 Cargo 编译模式",
                  choices: [
                    { name: "Release (优化构建 --release)", value: "release" },
                    { name: "Debug (调试构建)", value: "debug" },
                  ],
                })
              : undefined
          plugin = await Project.buildPlugin(plugin, this.logger, { profile })
          await sendInfo(`插件 ${plugin.name} 构建完成`)
          break
        }
        case "configure":
          await this.configurePluginManifest(plugin)
          break
        case "edit":
          await this.editPluginFile(plugin)
          break
        case "check": {
          const res = await Project.checkPlugin(plugin, this.logger)
          await sendInfo(`${res.ok ? "校验通过" : "校验未通过"}: ${res.detail}`)
          break
        }
        case "delete":
          if (await this.deletePlugin(plugin)) return
          break
      }
    }
  }

  async configurePluginManifest(plugin: Project.DiscoveredPlugin) {
    const current = (await Project.loadPluginManifest(plugin.dir)) ?? plugin.manifest ?? {}
    const currentRole = current.type ?? current.role ?? current.kind ?? "app"
    const type = await inquirer.select<"app" | "impl" | "both">({
      message: "请选择插件支持端类型",
      choices: [
        { name: "应用端 (app)", value: "app" },
        { name: "实现端 (impl)", value: "impl" },
        { name: "同时支持实现端与应用端 (both)", value: "both" },
      ],
      default: currentRole === "impl" || currentRole === "both" ? currentRole : "app",
    })

    const next: Project.PluginManifest = {
      ...current,
      runtime: plugin.runtime,
      type,
    }

    if (plugin.runtime === "rust") {
      if (plugin.hasCargo) {
        next.profile = await inquirer.select<Project.CargoProfile>({
          message: "默认 Cargo 编译模式",
          choices: [
            { name: "release", value: "release" },
            { name: "debug", value: "debug" },
          ],
          default: current.profile ?? "release",
        })
      }
      const bin = await inquirer.input({
        message: "自定义可执行文件相对路径 (留空自动按 Cargo/默认规则探测):",
        default: current.bin ?? "",
      })
      next.bin = bin.trim() || undefined

      const argsRaw = await inquirer.input({
        message: "启动参数模板 (空格分隔，支持 {dir} 与 {config}，留空默认 `run`):",
        default: current.args?.join(" ") ?? "",
      })
      next.args = argsRaw.trim() ? argsRaw.trim().split(/\s+/) : undefined
    }

    const desc = await inquirer.input({
      message: "插件备注描述 (可选):",
      default: current.desc ?? current.description ?? plugin.description ?? "",
    })
    next.desc = desc.trim() || undefined

    await Project.savePluginManifest(plugin.dir, next)
    await this.refreshPlugins()
  }

  async editPluginFile(plugin: Project.DiscoveredPlugin) {
    const candidates =
      plugin.runtime === "rust"
        ? ["Cargo.toml", "philia.yml", "src/main.rs", "src/lib.rs", "src/app.rs", "README.md"]
        : ["package.json", "tsconfig.json", "philia.yml", "src/index.ts", "src/app.ts", "README.md"]

    const available: string[] = []
    for (const rel of candidates) {
      if (await fs.stat(Path.join(plugin.dir, rel)).catch(() => null)) available.push(rel)
    }
    if (!available.includes("philia.yml")) available.push("philia.yml")

    const back = Symbol("back") as unknown as string
    const chosen = await inquirer.select({
      message: "请选择要编辑的文件",
      choices: [...selectArray(available), { name: "🔙 返回", value: back }],
    })
    if (chosen === back) return
    openInEditor(Path.join(plugin.dir, chosen))
  }

  private async findDependentInstances(pluginName: string) {
    const dependents: string[] = []
    const pluginInfo = Project.getPluginInfo(pluginName)
    for (const root of [this.impl_path, this.app_path]) {
      const dirs = await fs.readdir(root).catch(() => [])
      for (const d of dirs) {
        try {
          const cfg = YAML.parse(await fs.readFile(Path.join(root, d, "config.yml"), "utf8"))
          const key = Project.resolveProjectKey(cfg)
          if (
            key === pluginName ||
            (pluginInfo && (key === pluginInfo.packageName || key === pluginInfo.expectedBinName))
          ) {
            dependents.push(Path.join(Path.basename(root), d))
          }
        } catch {}
      }
    }
    return dependents
  }

  async deletePlugin(plugin: Project.DiscoveredPlugin): Promise<boolean> {
    const dependents = await this.findDependentInstances(plugin.name)
    const warnSuffix = dependents.length
      ? `（注意：已有项目实例 ${dependents.join(", ")} 引用了该插件）`
      : ""
    if (
      !(await inquirer.confirm({
        message: `确认删除插件 ${plugin.name} (${plugin.dir})?${warnSuffix}`,
        default: false,
      }))
    )
      return false
    await fs.rm(plugin.dir, { recursive: true, force: true })
    await this.refreshPlugins()
    return true
  }

  exit() {
    process.exit()
  }
}
