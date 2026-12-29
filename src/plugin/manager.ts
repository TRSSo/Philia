import fs from "node:fs/promises"
import Path from "node:path"
import { pathToFileURL } from "node:url"
import schedule from "node-schedule"
import YAML from "yaml"
import { type Logger, makeLogger } from "#logger"
import type { SubPluginInfo } from "#project/manager/type.js"
import { meetsRequiredRole, normalizeRole } from "#protocol/common"
import type { API } from "#protocol/type"
import { chalk } from "#util"
import type { Project } from "./app.js"
import type { BaseContext, GlobalContext, PluginKV } from "./context.js"
import { createSqliteKV, SqliteKVStore } from "./kv.js"
import * as type from "./type.js"

export { createSqliteKV, SqliteKVStore }

export type Plugin = type.Plugin & { logger: Logger }

function permissionToCapabilityRole(perm?: type.PermissionLevel): API.CapabilityRole {
  switch (perm) {
    case type.PermissionLevel.Owner:
      return "owner"
    case type.PermissionLevel.Admin:
      return "admin"
    default:
      return "member"
  }
}

export interface SubPluginPolicy {
  enabled?: boolean
  enable_groups?: string[]
  disable_groups?: string[]
  config?: Record<string, unknown>
}

export interface PluginRuntime {
  dataDir: string
  pluginConfig: Record<string, unknown>
  kv: PluginKV
  controller: AbortController
  signal: AbortSignal
  disposers: Set<() => void | Promise<void>>
  onDispose(fn: () => void | Promise<void>): void
}

export interface RegisteredSubPlugin {
  id: string
  key: string
  plugin: Plugin
  file?: string
  enabled: boolean
  policy: SubPluginPolicy
}

function sanitizeKey(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "plugin"
}

async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  await fs.mkdir(Path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, content, "utf8")
  await fs.rename(tmp, filePath)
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
  policies = new Map<string, SubPluginPolicy>()
  private runtimes = new WeakMap<type.Plugin, PluginRuntime>()
  private runtimeByKey = new Map<string, PluginRuntime>()
  private kvStore?: SqliteKVStore
  private kvStorePath?: string

  command: (type.Command & { plugin: Plugin })[] = []
  middleware: (type.Middleware & { plugin: Plugin })[] = []
  event: (type.Event & { plugin: Plugin })[] = []
  tool: (type.Tool & { plugin: Plugin })[] = []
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

  getDataDir(): string | undefined {
    return this.project?.config?.dataDir
  }

  getPolicyPath(): string | undefined {
    const dir = this.getDataDir()
    return dir ? Path.join(dir, "plugins.yml") : undefined
  }

  async loadPolicies(): Promise<void> {
    const file = this.getPolicyPath()
    if (!file) return
    try {
      const raw = await fs.readFile(file, "utf8")
      const parsed = YAML.parse(raw)
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof v === "object" && !Array.isArray(v)) {
            this.policies.set(k, v as SubPluginPolicy)
          }
        }
      }
    } catch (err: any) {
      if (err?.code !== "ENOENT") {
        this.ctx.logger.warn("读取插件策略文件失败", file, err)
      }
    }
  }

  async savePolicies(): Promise<void> {
    const file = this.getPolicyPath()
    if (!file) return
    const out: Record<string, SubPluginPolicy> = {}
    for (const [k, v] of this.policies.entries()) {
      out[k] = v
    }
    await atomicWriteFile(file, YAML.stringify(out))
  }

  private resolveBaseDir(): string {
    return this.getDataDir() ?? Path.join(process.cwd(), "data")
  }

  private getKVStore(baseDir = this.resolveBaseDir()): SqliteKVStore {
    const dbPath = Path.resolve(baseDir, "kv.sqlite")
    if (!this.kvStore || this.kvStorePath !== dbPath) {
      this.kvStore?.close()
      this.kvStore = new SqliteKVStore(dbPath)
      this.kvStorePath = dbPath
    }
    return this.kvStore
  }

  closeKV(): void {
    this.kvStore?.close()
    this.kvStore = undefined
    this.kvStorePath = undefined
  }

  private createScopedKV(pluginNamespace: string): PluginKV {
    return {
      get: async <T = unknown>(key: string) => this.getKVStore().getSync<T>(pluginNamespace, key),
      set: async <T = unknown>(key: string, value: T) =>
        this.getKVStore().setSync<T>(pluginNamespace, key, value),
      delete: async (key: string) => this.getKVStore().deleteSync(pluginNamespace, key),
      has: async (key: string) => this.getKVStore().hasSync(pluginNamespace, key),
      keys: async () => this.getKVStore().keysSync(pluginNamespace),
      clear: async () => this.getKVStore().clearSync(pluginNamespace),
    }
  }

  private buildGlobalContext(plugin: Plugin): GlobalContext {
    const rt = this.getPluginRuntime(plugin)
    return {
      ...this.ctx,
      logger: plugin.logger,
      ...(rt
        ? {
            dataDir: rt.dataDir,
            pluginConfig: rt.pluginConfig,
            kv: rt.kv,
            signal: rt.signal,
            onDispose: rt.onDispose,
          }
        : {}),
    }
  }

  private getOrCreateRuntime(entry: RegisteredSubPlugin): PluginRuntime {
    let rt = this.runtimes.get(entry.plugin)
    if (rt) return rt
    const baseDir = this.resolveBaseDir()
    const pluginNamespace = sanitizeKey(entry.id)
    const dataDir = Path.join(baseDir, "plugins", pluginNamespace)
    const controller = new AbortController()
    const disposers = new Set<() => void | Promise<void>>()
    rt = {
      dataDir,
      pluginConfig: entry.policy.config ?? {},
      kv: this.createScopedKV(pluginNamespace),
      controller,
      signal: controller.signal,
      disposers,
      onDispose: (fn: () => void | Promise<void>) => {
        disposers.add(fn)
      },
    }
    this.runtimes.set(entry.plugin, rt)
    this.runtimeByKey.set(entry.key, rt)
    return rt
  }

  getPluginRuntime(plugin: type.Plugin): PluginRuntime | undefined {
    const existing = this.runtimes.get(plugin)
    if (existing) return existing
    const entry = [...this.registry.values()].find(e => e.plugin === plugin)
    return entry ? this.getOrCreateRuntime(entry) : undefined
  }

  getSubPluginPolicy(plugin: type.Plugin): SubPluginPolicy | undefined {
    const entry = [...this.registry.values()].find(e => e.plugin === plugin)
    return entry?.policy
  }

  isPluginAllowedForGroup(plugin: type.Plugin, groupId?: string): boolean {
    if (!groupId) return true
    const policy = this.getSubPluginPolicy(plugin)
    if (!policy) return true
    const gid = String(groupId)
    if (Array.isArray(policy.disable_groups) && policy.disable_groups.map(String).includes(gid)) {
      return false
    }
    if (
      Array.isArray(policy.enable_groups) &&
      policy.enable_groups.length > 0 &&
      !policy.enable_groups.map(String).includes(gid)
    ) {
      return false
    }
    return true
  }

  private async disposePlugin(plugin: type.Plugin): Promise<void> {
    const rt = this.runtimes.get(plugin)
    if (!rt) return
    rt.controller.abort()
    for (const fn of [...rt.disposers]) {
      rt.disposers.delete(fn)
      try {
        await fn()
      } catch (err) {
        this.ctx.logger.error("插件清理回调错误", plugin.name, err)
      }
    }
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
        const policy: SubPluginPolicy =
          this.policies.get(id) ??
          this.policies.get(stableKey) ??
          this.policies.get(item.plugin.name) ??
          {}
        const enabled =
          policy.enabled ??
          previousEnabled?.get(stableKey) ??
          previousEnabled?.get(item.plugin.name) ??
          true
        const entry: RegisteredSubPlugin = {
          id,
          key: stableKey,
          plugin: item.plugin,
          file: item.file,
          enabled,
          policy: { ...policy, enabled },
        }
        this.registry.set(id, entry)
        this.getOrCreateRuntime(entry)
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
    this.tool = []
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
        for (const k of ["command", "middleware", "event", "tool"] as const)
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
    await this.loadPolicies()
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

  listCapabilities(filter?: void | API.CapabilityListReq): API.CapabilityDescriptor[] {
    const ownerApp = this.project?.config?.name ?? "App"
    const out: API.CapabilityDescriptor[] = []
    for (const item of this.tool) {
      const desc: API.CapabilityDescriptor = {
        id: item.id,
        version: item.version ?? "1.0.0",
        title: item.title ?? item.id,
        description: item.description,
        owner_app: ownerApp,
        input_schema: item.parameters,
        ...(item.outputSchema ? { output_schema: item.outputSchema } : {}),
        side_effects: item.sideEffects ?? "read_only",
        required_role: permissionToCapabilityRole(item.permission),
        ...(item.timeoutMs ? { timeout_ms: item.timeoutMs } : {}),
        ...(item.tags ? { tags: item.tags } : {}),
      }
      if (filter?.owner_app && desc.owner_app !== filter.owner_app) continue
      if (
        Array.isArray(filter?.side_effects) &&
        filter.side_effects.length > 0 &&
        !filter.side_effects.includes(desc.side_effects)
      )
        continue
      if (Array.isArray(filter?.tags) && filter.tags.length > 0) {
        const tagSet = new Set(desc.tags ?? [])
        if (!filter.tags.some(t => tagSet.has(t))) continue
      }
      out.push(desc)
    }
    return out
  }

  async invokeCapability(
    req: API.CapabilityInvokeReq,
    botCtx?: BaseContext,
  ): Promise<API.CapabilityInvokeRes> {
    const started = Date.now()
    const matched = this.tool.find(t => t.id === req?.id)
    if (!matched) {
      return {
        ok: false,
        error: { code: "NOT_FOUND", message: `未找到工具: ${req?.id}`, retryable: false },
        duration_ms: Date.now() - started,
      }
    }
    if (!this.isPluginAllowedForGroup(matched.plugin, req.context?.group_id)) {
      return {
        ok: false,
        error: {
          code: "GROUP_DISABLED",
          message: `工具所属子插件在当前群已禁用: ${matched.plugin.name}`,
          retryable: false,
        },
        duration_ms: Date.now() - started,
      }
    }
    const requiredRole = permissionToCapabilityRole(matched.permission)
    const callerRole = normalizeRole(req.context?.user_role)
    if (!meetsRequiredRole(callerRole, requiredRole)) {
      return {
        ok: false,
        error: {
          code: "PERMISSION_DENIED",
          message: `权限不足，需要 ${requiredRole}`,
          retryable: false,
        },
        duration_ms: Date.now() - started,
      }
    }
    try {
      const toolCtx: type.ToolContext = {
        ...this.buildGlobalContext(matched.plugin),
        invocation: req.context,
        bot: botCtx,
      }
      const result = await matched.method(toolCtx, req.args ?? {})
      return {
        ok: true,
        result,
        duration_ms: Date.now() - started,
      }
    } catch (err: any) {
      return {
        ok: false,
        error: {
          code: "EXECUTION_ERROR",
          message: String(err?.message ?? err),
          retryable: false,
        },
        duration_ms: Date.now() - started,
      }
    }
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
        toolCount: entry.plugin.tool?.length ?? 0,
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

    if (!target.enabled) {
      if (this.started && matched.plugin.stop) {
        await this.exec(
          "关闭插件错误",
          "stop",
          [matched.plugin as Plugin & { stop: NonNullable<Plugin["stop"]> }],
          this.ctx,
        )
      }
      await this.disposePlugin(matched.plugin)
    }

    matched.enabled = target.enabled
    matched.policy = { ...matched.policy, enabled: target.enabled }
    this.policies.set(matched.id, matched.policy)
    await this.savePolicies()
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

    await this.project.syncCapabilities?.()
    return this.listSubPlugins()
  }

  async updateSubPluginPolicy(
    target: { id?: string; name?: string },
    patch: SubPluginPolicy,
  ): Promise<SubPluginInfo[]> {
    const key = target.id ?? target.name
    if (!key) throw Error("必须指定子插件 id 或 name")
    let matched = this.registry.get(key)
    if (!matched) {
      matched = [...this.registry.values()].find(e => e.plugin.name === key || e.id === key)
    }
    if (!matched) throw Error(`未找到子插件: ${key}`)
    const nextPolicy: SubPluginPolicy = {
      ...matched.policy,
      ...patch,
    }
    if (patch.config) {
      nextPolicy.config = { ...(matched.policy.config ?? {}), ...patch.config }
    }
    matched.policy = nextPolicy
    this.policies.set(matched.id, nextPolicy)
    const rt = this.runtimes.get(matched.plugin)
    if (rt && nextPolicy.config) {
      rt.pluginConfig = nextPolicy.config
    }
    await this.savePolicies()
    if (typeof patch.enabled === "boolean" && patch.enabled !== matched.enabled) {
      return this.setSubPluginEnabled({ id: matched.id, enabled: patch.enabled })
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
    for (const plugin of filePluginObjects) {
      await this.disposePlugin(plugin)
    }

    if (this.project.event?.hooks) {
      for (const hook of [...this.project.event.hooks]) {
        if (filePluginObjects.has(hook.plugin)) {
          this.project.event.hooks.delete(hook)
        }
      }
    }

    await this.loadPolicies()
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
    await this.project.syncCapabilities?.()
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
      await schedule.method(this.buildGlobalContext(plugin))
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
        const ctx =
          args[0] === this.ctx ? this.buildGlobalContext(i) : { ...args[0], logger: i.logger }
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
  async execStop() {
    this.started = false
    this.stopped = true
    this.cancelSchedule()
    await this.exec("关闭插件错误", "stop", this.stop, this.ctx)
    for (const entry of this.registry.values()) {
      await this.disposePlugin(entry.plugin)
    }
    this.closeKV()
  }
  execConnect(...args: Parameters<(typeof this.connect)[0]["connect"]>) {
    return this.exec("机器人连接插件错误", "connect", this.connect, ...args)
  }
  execClose(...args: Parameters<(typeof this.close)[0]["close"]>) {
    return this.exec("机器人断开插件错误", "close", this.close, ...args)
  }
}
