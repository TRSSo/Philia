import child_process from "node:child_process"
import fs from "node:fs/promises"
import Path from "node:path"
import { setTimeout } from "node:timers/promises"
import * as inquirer from "@inquirer/prompts"
import { renderUnicodeCompact } from "uqr"
import YAML from "yaml"
import { Client as SocketClient } from "#connect/socket"
import type { Logger } from "#logger"
import { createAPI } from "#protocol/common"
import { chalk, getCodeDir, getDateTime, getTime } from "#util"
import { less, lessZstd, selectArray, sendInfo } from "#util/tui.js"
import * as Project from "../project/index.js"
import * as Philia from "../project/philia.js"
import { type TSchema, writeConfigYamlAtomic } from "../schema/index.js"
import { renderSettingsMenu } from "../schema/tui.js"
import { openInEditor } from "../tui.js"
import type API from "./api.js"
import * as type from "./type.js"

export default class ProjectManagerTui {
  name: string
  client: SocketClient
  api: ReturnType<typeof createAPI<ReturnType<typeof API>>>

  constructor(
    public logger: Logger,
    public path: string,
    public plugin_paths = Project.getDefaultPluginDirs(),
  ) {
    this.name = Path.basename(this.path)
    this.client = new SocketClient(logger, {})
    this.api = createAPI<ReturnType<typeof API>>(this.client)
  }

  async main() {
    await this.connect().catch(() => {})
    for (;;)
      try {
        const plugin = await this.resolveBackingPlugin()
        const tag = plugin ? ` [${plugin.runtime === "rust" ? "Rust" : "TS"}:${plugin.name}]` : ""
        const choose = await (this.client.open
          ? this.openMenu(tag)
          : inquirer.select({
              message: `${this.name}${tag} 项目管理`,
              choices: [
                { name: "▶️ 启动", value: "start" },
                { name: "📝 日志", value: "log" },
                { name: "⚙️ 设置", value: "setting" },
                { name: "📌 前台", value: "foreground" },
                { name: "🗑️ 删除", value: "delete" },
                { name: "🔙 返回", value: "back" },
              ],
            } as const))
        if (choose && (await this[choose]()) === false) break
      } catch (err) {
        if ((err as Error)?.name !== "ExitPromptError") this.logger.error(err)
        await sendInfo()
      }
    this.client.close().catch(() => {})
  }

  private async readProjectConfig(): Promise<Record<string, any> | undefined> {
    try {
      const parsed = YAML.parse(await fs.readFile(Path.join(this.path, "config.yml"), "utf8"))
      return parsed && typeof parsed === "object" ? parsed : undefined
    } catch {
      return undefined
    }
  }

  private inferProjectKind(): "impl" | "app" {
    return Path.basename(Path.dirname(Path.resolve(this.path))).toLowerCase() === "impl"
      ? "impl"
      : "app"
  }

  private async resolveBackingPlugin(): Promise<Project.DiscoveredPlugin | undefined> {
    const cfg = await this.readProjectConfig()
    const key = Project.resolveProjectKey(cfg)
    if (!key) return undefined
    let info = Project.getPluginInfo(key)
    if (!info) {
      await Project.refreshPlugins(this.plugin_paths)
      info = Project.getPluginInfo(key)
    }
    return info
  }

  private async resolveProjectClass(cfg: Record<string, any>) {
    const kind = this.inferProjectKind()
    await Project.refreshPlugins(this.plugin_paths)
    const key = Project.resolveProjectKey(cfg) ?? cfg.name
    const info = key ? Project.getPluginInfo(key) : undefined
    const loader =
      (key ? Project[kind]?.[key] : undefined) ?? (info ? Project[kind]?.[info.name] : undefined)
    if (!loader) return undefined
    return (await loader()).Project
  }

  private async resolveProjectSchema(cfg: Record<string, any>): Promise<TSchema | undefined> {
    const ProjectClass = await this.resolveProjectClass(cfg)
    const key = Project.resolveProjectKey(cfg) ?? cfg.name ?? this.name
    const connectTarget = this.inferProjectKind() === "impl" ? "App" : "Impl"
    if (ProjectClass && typeof ProjectClass.getConfigSchema === "function") {
      return ProjectClass.getConfigSchema(key, connectTarget)
    }
    if (ProjectClass?.configSchema) return ProjectClass.configSchema
    return undefined
  }

  private async validateConfigObject(cfg: Record<string, any>) {
    const ProjectClass = await this.resolveProjectClass(cfg)
    if (!ProjectClass) {
      new Philia.Project(cfg.philia)
      return
    }
    const cwd = process.cwd()
    try {
      process.chdir(this.path)
      new ProjectClass(structuredClone(cfg) as never)
    } finally {
      process.chdir(cwd)
    }
  }

  async openMenu(tag = "") {
    const check_notice = await this.checkNotice()
    const notice: { name: string; value: "notice" }[] = []
    if (check_notice !== 0)
      notice.push({
        name: `🔔 通知${typeof check_notice === "object" ? `: ${check_notice.name}` : `(${check_notice})`}`,
        value: "notice",
      })

    const controller = new AbortController()
    this.client.handle.setOnce("newNotice", () => controller.abort())
    return inquirer
      .select(
        {
          message: `${this.name}${tag} 项目运行中`,
          choices: [
            ...notice,
            { name: "📝 日志", value: "log" },
            { name: "⏹️ 停止", value: "stop" },
            { name: "🔙 返回", value: "back" },
          ],
        } as const,
        { signal: controller.signal },
      )
      .catch(i => {
        if (!controller.signal.aborted) throw i
      })
      .finally(() => {
        if (!controller.signal.aborted) this.client.handle.del("newNotice")
      })
  }

  connect() {
    return this.client.connect(Path.join(Path.resolve(this.path), "Manager"), 0)
  }

  async checkNotice() {
    const count = await this.api.countNotice()
    if (count === 1) return (await this.api.listNotice())[0]
    return count
  }

  async handleNotice(notice: Awaited<ReturnType<typeof this.api.listNotice>>[0]) {
    if (notice.payload?.kind === "qr" && notice.payload.content) {
      process.stdout.write(`\n${renderUnicodeCompact(notice.payload.content)}\n`)
    }
    const errHint = notice.lastError ? ` [上次失败: ${notice.lastError}]` : ""
    const choose = await inquirer.select({
      message: `${notice.desc}${errHint}`,
      choices: [
        notice.input
          ? ({ name: "📥 处理", value: "handle" } as const)
          : ({ name: "✅ 完成", value: "done" } as const),
        ...(notice.dismissible ? [{ name: "✖️ 取消通知", value: "cancel" } as const] : []),
        { name: "🔙 返回", value: "back" },
      ],
    } as const)
    let data: string | undefined
    switch (choose) {
      case "back":
        return false
      case "cancel":
        await this.api.handleNotice({ id: notice.id, action: "cancel" })
        return
      case "handle":
        if (notice.payload?.kind === "select" && notice.payload.options.length > 0) {
          data = await inquirer.select({
            message: "请选择:",
            choices: notice.payload.options.map(o => ({
              name: o.label,
              value: o.value,
              ...(o.desc ? { description: o.desc } : {}),
            })),
            ...(notice.payload.defaultValue ? { default: notice.payload.defaultValue } : {}),
          })
        } else if (notice.payload?.kind === "confirm") {
          data = String(await inquirer.confirm({ message: notice.name, default: true }))
        } else if (
          notice.sensitive &&
          typeof (inquirer as Record<string, unknown>).password === "function"
        ) {
          data = await inquirer.password({ message: "请输入数据:", mask: "*" })
        } else {
          data = await inquirer.input({ message: "请输入数据:", required: true })
        }
    }
    const ret = await this.api.handleNotice({ id: notice.id, data, revision: notice.revision })
    if (ret) await sendInfo(`处理结果: ${ret}`)
  }

  async notice(notice?: Awaited<ReturnType<typeof this.api.listNotice>>) {
    notice ??= await this.api.listNotice()
    for (; notice.length; notice = await this.api.listNotice()) {
      if (notice.length === 1) {
        if ((await this.handleNotice(notice[0])) === false) break
        continue
      }
      const back = Symbol("back") as unknown as number
      const choose = await inquirer.select({
        message: "通知列表",
        choices: [
          ...selectArray(
            notice.map(({ name }, i) => [i, name] as const),
            notice.map(({ desc }) => desc),
          ),
          { name: "🔙 返回", value: back },
        ],
      })
      if (choose === back) break
      await this.handleNotice(notice[choose])
    }
  }

  async followLog(level: type.LoggerLevel, time = -1, resolver = Promise.withResolvers<void>()) {
    if (time === -1) {
      const notice = await this.checkNotice()
      if (notice) {
        if (typeof notice === "object") {
          this.logger.info(`收到新通知: ${notice.name}`)
          await this.notice([notice])
        } else await this.notice()
      }
    } else {
      const notice = await this.api.listNotice()
      if (notice.length) {
        this.logger.info(`收到新通知: ${notice[notice.length - 1].name}`)
        await this.notice(notice)
      }
    }

    const handle = "receiveLog"
    this.client.handle.set(handle, (event: type.LoggerEvent) =>
      process.stdout.write(this.printLog(event)),
    )
    const controller = new AbortController()
    const onNotice = () => controller.abort()
    this.client.handle.setOnce("newNotice", onNotice)
    inquirer
      .confirm({ message: "正在监听实时日志，按回车键结束" }, { signal: controller.signal })
      .then(
        () => controller.signal.aborted || resolver.resolve(),
        i => controller.signal.aborted || resolver.reject(i),
      )
      .finally(() => {
        this.api.unfollowLog().catch(() => {})
        this.client.handle.del(handle)
        if (controller.signal.aborted)
          this.followLog(level, Date.now(), resolver).catch(resolver.reject)
        else this.client.handle.del("newNotice")
      })

    process.stdout.write("\n")
    await this.getLog({ level, time, ...(time === -1 ? { lines: 10 } : {}) })
    await this.api.followLog({ level, handle })
    return resolver.promise
  }

  printLog(data: type.LoggerEvent) {
    const time = getTime(new Date(data.time))
    const level = type.LoggerLevel[data.level] as keyof typeof type.LoggerLevelColor
    return `${chalk[type.LoggerLevelColor[level]](`[${time}][${level.slice(0, 4)}]`)}${data.name} ${data.data.join(" ")}\n`
  }

  async getLog(data: Parameters<typeof this.api.getLog>["0"]) {
    const events = await this.api.getLog(data)
    if (!events.length) return
    let log = ""
    for (const i of events) log += this.printLog(i)
    process.stdout.write(log)
    return events[events.length - 1]
  }

  async requestLog(data: Parameters<typeof this.getLog>["0"]) {
    if (!data.lines || (data.time && data.time < 0)) return this.getLog(data)
    let time = data.time,
      event: type.LoggerEvent | undefined
    while ((event = await this.getLog({ ...data, time }))) {
      if (!(await inquirer.confirm({ message: `往下查看${data.lines}条日志` }))) return
      time = event.time + 1
    }
    if (await inquirer.confirm({ message: "没有日志了，监听实时日志?" }))
      return this.followLog(data.level, time)
  }

  async fileLog(follow = false) {
    const dir = Path.join(this.path, "Log")
    const back = Symbol("back") as unknown as string
    for (;;) {
      const dirs = await fs.readdir(dir).catch(err => {
        if (err.code === "ENOENT") return []
        else throw err
      })
      const choose = await inquirer.select({
        message: "选择日志分类",
        choices: [...selectArray(dirs), { name: "🔙 返回", value: back }],
      })
      if (choose === back) break

      const path = Path.join(dir, choose)
      for (;;) {
        const files = await fs.readdir(path).catch(err => {
          if (err.code === "ENOENT") return []
          else throw err
        })
        const choose = await inquirer.select({
          message: "选择日志文件",
          choices: [...selectArray(files), { name: "🔙 返回", value: back }],
        })
        if (choose === back) break
        const file = Path.join(path, choose)
        await (choose.endsWith(".zst") ? lessZstd(file) : less(file, follow))
      }
    }
  }

  async log() {
    if (!this.client.open) return this.fileLog()
    const choose = await inquirer.select({
      message: "请选择查看类型",
      choices: [
        { name: "⏱️ 实时日志", value: "now" },
        { name: "📜 历史日志", value: "history" },
        { name: "📄 文件日志", value: "file" },
      ],
    } as const)
    if (choose === "file") return this.fileLog(true)

    const level =
      type.LoggerLevel[
        await inquirer.select({
          message: "请选择日志等级",
          choices: selectArray(
            Object.keys(type.LoggerLevelColor) as (keyof typeof type.LoggerLevelColor)[],
          ),
        })
      ]
    if (choose === "now") return this.followLog(level)

    const lines = await inquirer.number({
      message: "请输入获取行数:",
      default: 10,
      min: 1,
    })
    const time = await inquirer.input({
      message: "请输入开始时间:",
      default: getDateTime(new Date(Date.now() - 6e5)),
      validate(i) {
        if (i && Number.isNaN(Date.parse(i))) return "时间格式错误"
        return true
      },
    })
    await this.requestLog({ level, lines, time: time ? Date.parse(time) : undefined })
  }

  async start() {
    const plugin = await this.resolveBackingPlugin()
    if (plugin && !plugin.built && (plugin.hasCargo || plugin.runtime === "typescript")) {
      await Project.buildPlugin(plugin, this.logger)
    }

    const p = child_process.spawn(
      process.execPath,
      [Path.join(getCodeDir(), "bin", "run"), this.path],
      { detached: true },
    )
    p.stdout.pipe(process.stdout)
    p.stderr.pipe(process.stderr)

    for (let i = 0; i < 30; i++)
      try {
        await setTimeout(500)
        if (p.exitCode !== null) break
        await this.connect()
        if (this.client.open) {
          await this.api.closeConsole()
          p.stdin.end()
          p.stdout.destroy()
          p.stderr.destroy()
          p.unref()
          return sendInfo("启动完成")
        }
      } catch {}

    p.kill("SIGKILL")
    return sendInfo(`启动错误(${p.exitCode})`)
  }

  foreground() {
    try {
      return process.execve!(
        process.execPath,
        [process.execPath, Path.join(getCodeDir(), "bin", "run"), this.path],
        process.env,
      )
    } catch {}
    return child_process.spawnSync(
      process.execPath,
      [Path.join(getCodeDir(), "bin", "run"), this.path],
      { stdio: "inherit" },
    )
  }

  async stop() {
    const promise = Promise.withResolvers<SocketClient>()
    this.client.closed_fn = promise.resolve
    await this.api.stop()
    if (!this.client.open) return this.client
    return promise.promise
  }

  async setting() {
    const cfgFile = Path.join(this.path, "config.yml")
    for (;;) {
      const cfg = await this.readProjectConfig()
      if (!cfg) return sendInfo("未找到有效的 config.yml")
      const plugin = await this.resolveBackingPlugin()
      const kind = this.inferProjectKind()
      const schema = await this.resolveProjectSchema(cfg)
      const hasCommand = Boolean(cfg.command) || (kind === "app" && plugin !== undefined)

      const choices: { name: string; value: string }[] = [
        ...(schema ? [{ name: "🎛️ 修改项目配置项 (Schema 交互表单)", value: "schema" }] : []),
        { name: "🔌 重新向导配置 Philia RPC 通信", value: "philia" },
        ...(hasCommand ? [{ name: "⌨️ 修改命令前缀与分隔符", value: "command" }] : []),
        { name: "📝 修改日志等级", value: "logger" },
        { name: "✏️ 使用编辑器编辑 config.yml", value: "editor" },
        ...(plugin
          ? [
              {
                name: `🔨 重新构建关联${plugin.runtime === "rust" ? " Rust " : " TS "}插件 (${plugin.name})`,
                value: "rebuild",
              },
            ]
          : []),
        { name: "🔍 校验当前配置", value: "validate" },
        { name: "🔙 返回", value: "back" },
      ]

      const action = await inquirer.select({
        message: `${this.name} 项目设置 (${Project.resolveProjectKey(cfg) ?? cfg.name})`,
        choices,
      })

      if (action === "back") return

      if (action === "schema" && schema) {
        const updated = await renderSettingsMenu(schema, cfg, {
          resolveSource: Philia.Project.resolveDynamicSource,
        })
        if (updated) {
          if (plugin?.runtime === "rust" && updated.philia) {
            Project.normalizeSocketClientPaths(updated.philia, this.path)
          }
          await this.validateConfigObject(updated)
          await writeConfigYamlAtomic(cfgFile, updated)
          await sendInfo("配置已保存 (注释已保留)")
        }
      } else if (action === "philia") {
        const connectTarget = kind === "impl" ? "App" : "Impl"
        const nextPhilia = await Philia.Project.createConfig(connectTarget)
        if (plugin?.runtime === "rust") {
          Project.normalizeSocketClientPaths(nextPhilia, this.path)
        }
        const nextCfg = { ...cfg, philia: nextPhilia }
        await this.validateConfigObject(nextCfg)
        await writeConfigYamlAtomic(cfgFile, nextCfg)
      } else if (action === "command") {
        const prefix = await inquirer.input({
          message: "请输入命令前缀:",
          default: cfg.command?.prefix ?? "/",
          required: true,
        })
        const split = await inquirer.input({
          message: "请输入命令分隔符:",
          default: cfg.command?.split ?? " ",
        })
        const nextCfg = { ...cfg, command: { prefix, split } }
        await this.validateConfigObject(nextCfg)
        await writeConfigYamlAtomic(cfgFile, nextCfg)
      } else if (action === "logger") {
        const level = await inquirer.select({
          message: "请选择项目日志等级",
          choices: selectArray([
            "ALL",
            "TRACE",
            "DEBUG",
            "INFO",
            "WARN",
            "ERROR",
            "FATAL",
            "MARK",
            "OFF",
          ]),
          default: cfg.logger?.level ?? "INFO",
        })
        const nextCfg = { ...cfg, logger: { ...cfg.logger, level } }
        await this.validateConfigObject(nextCfg)
        await writeConfigYamlAtomic(cfgFile, nextCfg)
      } else if (action === "editor") {
        const backup = await fs.readFile(cfgFile, "utf8")
        openInEditor(cfgFile)
        try {
          const edited = YAML.parse(await fs.readFile(cfgFile, "utf8"))
          if (!edited || typeof edited !== "object") throw TypeError("config.yml 内容无效")
          await this.validateConfigObject(edited)
        } catch (err) {
          this.logger.error("配置校验失败，已恢复修改前配置", err)
          await fs.writeFile(cfgFile, backup, "utf8")
          await sendInfo(`配置校验失败，已还原: ${(err as Error).message}`)
        }
      } else if (action === "rebuild" && plugin) {
        await Project.buildPlugin(plugin, this.logger)
        await sendInfo(`插件 ${plugin.name} 构建完成`)
      } else if (action === "validate") {
        await this.validateConfigObject(cfg)
        let extra = ""
        if (plugin?.runtime === "rust" && plugin.binaryPath) {
          const spawnOpts = {
            cwd: this.path,
            encoding: "utf8" as const,
            env: { ...process.env, PHILIA_CONFIG: cfgFile, PHILIA_CONFIG_PATH: cfgFile },
            shell: process.platform === "win32" && /\.(?:cmd|bat)$/i.test(plugin.binaryPath),
          }
          let res = child_process.spawnSync(plugin.binaryPath, ["check"], spawnOpts)
          if (res.status !== 0) {
            res = child_process.spawnSync(plugin.binaryPath, ["check", cfgFile], spawnOpts)
          }
          if (res.status === 0 && res.stdout.trim()) extra = ` (${res.stdout.trim()})`
        }
        await sendInfo(`配置校验通过${extra}`)
      }
    }
  }

  async delete() {
    if (!(await inquirer.confirm({ message: "是否删除项目?" }))) return
    await fs.rm(this.path, { recursive: true })
    return false
  }

  back() {
    return false
  }
}
