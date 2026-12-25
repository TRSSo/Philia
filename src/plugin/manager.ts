import fs from "node:fs/promises"
import Path from "node:path"
import { pathToFileURL } from "node:url"
import schedule from "node-schedule"
import { type Logger, makeLogger } from "#logger"
import type { SubPluginInfo } from "#project/manager/type.js"
import { chalk } from "#util"
import type { Project } from "./app.js"
import type { GlobalContext } from "./context.js"
import type * as type from "./type.js"

export type Plugin = type.Plugin & { logger: Logger }

export interface RegisteredSubPlugin {
  id: string
  key: string
  plugin: Plugin
  file?: string
  enabled: boolean
}

function formatCommandTrigger(cmd: type.Command["cmd"]): string {
  if (Array.isArray(cmd)) return cmd.join(" | ")
  if (cmd instanceof RegExp) return cmd.toString()
  return String(cmd)
}

/** 插件管理器 */
export default class PluginManager {
  loaded = false
  started = false
  private stopped = false
  path: string[]
  ctx: GlobalContext
  registry = new Map<string, RegisteredSubPlugin>()

  command: (type.Command & { plugin: Plugin })[] = []
  middleware: (type.Middleware & { plugin: Plugin })[] = []
  event: (type.Event & { plugin: Plugin })[] = []
  schedule: (type.Schedule & { job: schedule.Job })[] = []
  start: (Plugin & { start: NonNullable<Plugin["start"]> })[] = []
  stop: (Plugin & { stop: NonNullable<Plugin["stop"]> })[] = []
  connect: (Plugin & { connect: NonNullable<Plugin["connect"]> })[] = []
  close: (Plugin & { close: NonNullable<Plugin["close"]> })[] = []

  constructor(
    public project: Project,
    path: string | string[],
  ) {
    this.ctx = { logger: makeLogger("Plugin"), ctx_map: project.ctx_map }
    this.path = Array.isArray(path) ? path : [path]
  }

  private registerDiscovered(
    discovered: { plugin: Plugin; file?: string }[],
    previousEnabled?: Map<string, boolean>,
  ) {
    const sorted = [...discovered].sort((a, b) => a.plugin.priority - b.plugin.priority)
    const usedIds = new Set<string>()
    for (const item of sorted) {
      try {
        item.plugin.logger = this.makeLogger(this.ctx.logger, item.plugin.name)
        const relFile = item.file
          ? Path.relative(process.cwd(), item.file).replaceAll("\\", "/")
          : undefined
        const stableKey = `${relFile ?? "<memory>"}::${item.plugin.name}`
        let id = item.plugin.name
        if (usedIds.has(id)) {
          const stem = item.file ? Path.basename(item.file, ".js") : "sub"
          id = `${stem}:${item.plugin.name}`
          let seq = 2
          while (usedIds.has(id)) id = `${stem}:${item.plugin.name}#${seq++}`
        }
        usedIds.add(id)
        const enabled =
          previousEnabled?.get(stableKey) ?? previousEnabled?.get(item.plugin.name) ?? true
        this.registry.set(id, {
          id,
          key: stableKey,
          plugin: item.plugin,
          file: item.file,
          enabled,
        })
      } catch (err) {
        this.ctx.logger.error("插件加载错误", item.plugin, err)
      }
    }
    this.rebuildDispatchTables()
  }

  private rebuildDispatchTables() {
    this.cancelSchedule()
    this.command = []
    this.middleware = []
    this.event = []
    this.schedule = []
    this.start = []
    this.stop = []
    this.connect = []
    this.close = []

    const activeEntries = [...this.registry.values()]
      .filter(entry => entry.enabled)
      .sort((a, b) => a.plugin.priority - b.plugin.priority)
    const activePlugins = new Set<type.Plugin>(activeEntries.map(e => e.plugin))

    if (this.project.event?.hooks) {
      for (const hook of [...this.project.event.hooks]) {
        if (!activePlugins.has(hook.plugin)) {
          this.project.event.hooks.delete(hook)
        }
      }
    }

    for (const { plugin } of activeEntries) {
      try {
        for (const k of ["command", "middleware", "event"] as const)
          if (plugin[k]) for (const i of plugin[k]) this[k].push({ ...i, plugin } as never)

        for (const k of ["start", "stop", "connect", "close"] as const)
          if (plugin[k]) this[k].push(plugin as never)

        if (!this.stopped && plugin.schedule) {
          for (const i of plugin.schedule) {
            this.schedule.push({
              ...i,
              job: schedule.scheduleJob(i.spec, this.execSchedule.bind(this, plugin, i)),
            })
          }
        }
      } catch (err) {
        this.ctx.logger.error("插件装配错误", plugin, err)
      }
    }
  }

  async load() {
    if (this.loaded) throw Error("插件加载已完成")
    this.loaded = true
    this.stopped = false
    const discovered = (await Promise.all(this.path.map(p => this.readdirWithSource(p)))).flat()
    this.registerDiscovered(discovered)
  }

  private async readdirWithSource(
    path: string,
    cacheBustToken?: string,
  ): Promise<{ plugin: Plugin; file: string }[]> {
    try {
      const tasks: Promise<{ plugin: Plugin; file: string }[]>[] = []
      for (const i of await fs.readdir(path, { withFileTypes: true })) {
        if (i.isFile() && i.name.endsWith(".js")) {
          const full = Path.join(i.parentPath, i.name)
          tasks.push(
            this.import(full, cacheBustToken).then(list =>
              list.map(plugin => ({ plugin, file: full })),
            ),
          )
        }
      }
      return (await Promise.all(tasks)).flat()
    } catch (err) {
      this.ctx.logger.error(`文件夹读取错误 ${chalk.red(path)}`, err)
    }
    return []
  }

  async readdir(path: string) {
    return (await this.readdirWithSource(path)).map(i => i.plugin)
  }

  async import(file: string, cacheBustToken?: string) {
    const plugins: Plugin[] = []
    try {
      const href = pathToFileURL(file).href
      const specifier = cacheBustToken ? `${href}?update=${cacheBustToken}` : href
      const p = await import(specifier)
      for (const i in p)
        if (typeof p[i]?.plugin === "object" && p[i].plugin !== null) plugins.push(p[i].plugin)
    } catch (err) {
      this.ctx.logger.error(`插件加载错误 ${chalk.red(file)}`, err)
    }
    return plugins
  }

  listSubPlugins(): SubPluginInfo[] {
    return [...this.registry.values()]
      .sort((a, b) => a.plugin.priority - b.plugin.priority)
      .map(entry => ({
        id: entry.id,
        name: entry.plugin.name,
        desc: entry.plugin.desc ?? "",
        priority: entry.plugin.priority,
        ...(entry.file
          ? { file: Path.relative(process.cwd(), entry.file).replaceAll("\\", "/") }
          : {}),
        enabled: entry.enabled,
        commands: (entry.plugin.command ?? []).map(c => formatCommandTrigger(c.cmd)),
        eventCount: entry.plugin.event?.length ?? 0,
        middlewareCount: entry.plugin.middleware?.length ?? 0,
        scheduleCount: entry.plugin.schedule?.length ?? 0,
        hotReloadable: Boolean(entry.file),
      }))
  }

  async setSubPluginEnabled(target: {
    id?: string
    name?: string
    enabled: boolean
  }): Promise<SubPluginInfo[]> {
    const key = target.id ?? target.name
    if (!key) throw Error("必须指定子插件 id 或 name")
    let matched = this.registry.get(key)
    if (!matched) {
      matched = [...this.registry.values()].find(e => e.plugin.name === key || e.id === key)
    }
    if (!matched) throw Error(`未找到子插件: ${key}`)
    if (matched.enabled === target.enabled) return this.listSubPlugins()

    if (!target.enabled && this.started && matched.plugin.stop) {
      await this.exec(
        "关闭插件错误",
        "stop",
        [matched.plugin as Plugin & { stop: NonNullable<Plugin["stop"]> }],
        this.ctx,
      )
    }

    matched.enabled = target.enabled
    this.rebuildDispatchTables()

    if (target.enabled && this.started) {
      if (matched.plugin.start) {
        await this.exec(
          "开启插件错误",
          "start",
          [matched.plugin as Plugin & { start: NonNullable<Plugin["start"]> }],
          this.ctx,
        )
      }
      if (matched.plugin.connect && this.project.ctx_map?.size) {
        for (const botCtx of this.project.ctx_map.values()) {
          await this.exec(
            "机器人连接插件错误",
            "connect",
            [matched.plugin as Plugin & { connect: NonNullable<Plugin["connect"]> }],
            botCtx,
          )
        }
      }
    }

    return this.listSubPlugins()
  }

  async reloadSubPlugins(): Promise<SubPluginInfo[]> {
    const prevEnabled = new Map<string, boolean>()
    const inMemoryEntries: { plugin: Plugin; file?: string }[] = []
    const filePluginsToStop: (Plugin & { stop: NonNullable<Plugin["stop"]> })[] = []
    const filePluginObjects = new Set<type.Plugin>()

    for (const entry of this.registry.values()) {
      prevEnabled.set(entry.key, entry.enabled)
      prevEnabled.set(entry.plugin.name, entry.enabled)
      if (!entry.file) {
        inMemoryEntries.push({ plugin: entry.plugin })
      } else {
        filePluginObjects.add(entry.plugin)
        if (entry.enabled && this.started && entry.plugin.stop) {
          filePluginsToStop.push(entry.plugin as Plugin & { stop: NonNullable<Plugin["stop"]> })
        }
      }
    }

    const wasStarted = this.started
    this.cancelSchedule()
    if (filePluginsToStop.length > 0) {
      await this.exec("关闭插件错误", "stop", filePluginsToStop, this.ctx)
    }

    if (this.project.event?.hooks) {
      for (const hook of [...this.project.event.hooks]) {
        if (filePluginObjects.has(hook.plugin)) {
          this.project.event.hooks.delete(hook)
        }
      }
    }

    this.registry.clear()
    this.stopped = false
    const bust = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const discovered = (
      await Promise.all(this.path.map(p => this.readdirWithSource(p, bust)))
    ).flat()
    this.registerDiscovered([...inMemoryEntries, ...discovered], prevEnabled)

    if (wasStarted) {
      this.started = true
      const newlyReloadedFilePlugins = [...this.registry.values()]
        .filter(e => e.enabled && Boolean(e.file))
        .map(e => e.plugin)
      const toStart = newlyReloadedFilePlugins.filter(
        (p): p is Plugin & { start: NonNullable<Plugin["start"]> } => typeof p.start === "function",
      )
      if (toStart.length > 0) {
        await this.exec("开启插件错误", "start", toStart, this.ctx)
      }
      const toConnect = newlyReloadedFilePlugins.filter(
        (p): p is Plugin & { connect: NonNullable<Plugin["connect"]> } =>
          typeof p.connect === "function",
      )
      if (toConnect.length > 0 && this.project.ctx_map?.size) {
        for (const botCtx of this.project.ctx_map.values()) {
          await this.exec("机器人连接插件错误", "connect", toConnect, botCtx)
        }
      }
    }

    this.loaded = true
    return this.listSubPlugins()
  }

  makeLogger(logger: Logger, name: string): Logger {
    name = chalk.cyan(`[${name}]`)
    return Object.setPrototypeOf(
      {
        trace: logger.trace.bind(logger, name),
        debug: logger.debug.bind(logger, name),
        info: logger.info.bind(logger, name),
        warn: logger.warn.bind(logger, name),
        error: logger.error.bind(logger, name),
        fatal: logger.fatal.bind(logger, name),
        mark: logger.mark.bind(logger, name),
      },
      logger,
    )
  }

  async execSchedule(plugin: Plugin, schedule: type.Schedule) {
    try {
      plugin.logger.debug("定时任务开始执行")
      await schedule.method({ ...this.ctx, logger: plugin.logger })
      plugin.logger.debug("定时任务执行完成")
    } catch (err) {
      plugin.logger.error("定时任务执行错误", err)
    }
  }

  exec<T extends string, U extends Plugin & { [_ in T]: (...args: any[]) => unknown }>(
    error_message: string,
    name: T,
    array: U[],
    ...args: Parameters<U[T]>
  ) {
    const rest = args.slice(1)
    return Promise.all(
      array.map(async i => {
        const ctx = { ...args[0], logger: i.logger }
        try {
          await i[name](ctx, ...rest)
        } catch (err) {
          i.logger.error(error_message, err)
        }
      }),
    )
  }
  cancelSchedule() {
    for (const i of this.schedule) i.job?.cancel()
  }
  execStart() {
    this.started = true
    this.stopped = false
    return this.exec("开启插件错误", "start", this.start, this.ctx)
  }
  execStop() {
    this.started = false
    this.stopped = true
    this.cancelSchedule()
    return this.exec("关闭插件错误", "stop", this.stop, this.ctx)
  }
  execConnect(...args: Parameters<(typeof this.connect)[0]["connect"]>) {
    return this.exec("机器人连接插件错误", "connect", this.connect, ...args)
  }
  execClose(...args: Parameters<(typeof this.close)[0]["close"]>) {
    return this.exec("机器人断开插件错误", "close", this.close, ...args)
  }
}
