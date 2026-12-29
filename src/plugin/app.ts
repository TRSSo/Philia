import { Type } from "typebox"
import type { Client } from "#connect/common"
import { makeLogger } from "#logger"
import * as Common from "#project/project/common.js"
import * as Philia from "#project/project/philia.js"
import {
  createCommandConfigSchema,
  createLoggerConfigSchema,
  createPhiliaRpcSchema,
  defineConfigSchema,
  withPhilia,
} from "#project/schema"
import { renderCreateWizard } from "#project/schema/tui.js"
import { createAPI } from "#protocol/common"
import type { API } from "#protocol/type"
import { runAppSandboxCapture } from "./capture.js"
import type { BaseContext, PermissionConfig } from "./context.js"
import { EventHandle } from "./event.js"
import PluginManager from "./manager.js"

const MAX_SEQ_ENTRIES = 1024

export interface IConfig extends Common.IConfig {
  /** 命令插件配置 */
  command: {
    /** 命令前缀 */
    prefix: string
    /** 命令参数分隔符 */
    split: string
  }
  /** 数据目录（用于 data/plugins.yml 和插件 KV 存储） */
  dataDir?: string
  /** 权限等级配置 */
  permission?: PermissionConfig
}

export class Project extends Common.Project {
  declare config: IConfig
  philia: Philia.Project
  plugin: PluginManager
  event: EventHandle
  ctx_map = new Map<Client, BaseContext>()
  last_seq_map = new Map<string, number>()
  private remote_boot_map = new Map<string, string>()

  getPeerKey(client: Client): string {
    return client.meta?.remote?.id || client.meta?.local?.id || "default"
  }

  getLastSeq(client: Client): number {
    const key = this.getPeerKey(client)
    const bootId = client.meta?.remote?.boot_id
    const prevBoot = this.remote_boot_map.get(key)
    if (bootId && prevBoot && bootId !== prevBoot) {
      this.remote_boot_map.set(key, bootId)
      this.last_seq_map.delete(key)
      return 0
    }
    if (bootId && !prevBoot) {
      this.remote_boot_map.set(key, bootId)
    }
    return this.last_seq_map.get(key) ?? 0
  }

  setLastSeq(client: Client, seq: number): void {
    const key = this.getPeerKey(client)
    if (this.last_seq_map.has(key)) {
      this.last_seq_map.delete(key)
    } else if (this.last_seq_map.size >= MAX_SEQ_ENTRIES) {
      const oldest = this.last_seq_map.keys().next().value
      if (oldest !== undefined) {
        this.last_seq_map.delete(oldest)
        this.remote_boot_map.delete(oldest)
      }
    }
    this.last_seq_map.set(key, seq)
  }

  /**
   * 创建应用端插件项目
   * @param config 项目配置
   * @param path 插件文件夹
   */
  constructor(config: IConfig, path: string | string[]) {
    super(config)
    this.event = new EventHandle(this)
    this.plugin = new PluginManager(this, path)
    this.philia = new Philia.Project(
      {
        ...config.philia,
        opts: {
          ...config.philia.opts,
          meta: {
            ...(config.name ? { name: config.name } : {}),
            ...config.philia.opts?.meta,
          } as NonNullable<Philia.IConfig["opts"]>["meta"],
          connected_fn: this.connect.bind(this),
          closed_fn: this.close.bind(this),
        },
      },
      {
        handle: this.event.handle.bind(this.event),
        "capability.list": (req?: API.CapabilityListReq): API.CapabilityListRes => ({
          capabilities: this.plugin.listCapabilities(req).map(d => ({
            ...d,
            session_id: this.config.id,
            online: true,
          })),
        }),
        "capability.invoke": (req: API.CapabilityInvokeReq, client: Client) =>
          this.plugin.invokeCapability(req, this.ctx_map.get(client)),
        "sandbox.capture": (req: API.SandboxCaptureReq, client: Client) =>
          runAppSandboxCapture(this, req, this.ctx_map.get(client)),
      },
    )
  }

  static override getConfigSchema(name = "App") {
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
          title: "应用插件名称",
          readonly: true,
          skipInWizard: true,
          order: 2,
        }),
        command: createCommandConfigSchema(),
        philia: createPhiliaRpcSchema("Impl"),
        logger: createLoggerConfigSchema(),
      }),
      { title: `${name} 应用插件配置` },
    )
  }

  static override async createConfig(name: IConfig["name"]): Promise<IConfig> {
    // biome-ignore lint/complexity/noThisInStatic: polymorphic static schema dispatch for App.Project subclasses
    const schema = this.getConfigSchema(name)
    return renderCreateWizard<IConfig>(schema, {
      resolveSource: Philia.Project.resolveDynamicSource,
      initialValues: { name },
    })
  }

  verifyConfig() {
    if (
      typeof this.config.command?.prefix !== "string" ||
      typeof this.config.command?.split !== "string"
    )
      throw Error("命令插件配置必须为字符串")
  }

  async start() {
    await Promise.all([this.plugin.load(), this.philia.start()])
    await this.plugin.execStart()
    await this.syncCapabilities()
  }

  async stop() {
    await this.plugin.execStop()
    await this.philia.stop()
  }

  async syncCapabilities(targetClient?: Client): Promise<void> {
    const capabilities = this.plugin.listCapabilities()
    const entries = targetClient
      ? [[targetClient, this.ctx_map.get(targetClient)] as const]
      : [...this.ctx_map.entries()]
    for (const [client, ctx] of entries) {
      if (!ctx || !client?.open) continue
      if (capabilities.length === 0 && !targetClient) {
        await ctx.api["capability.unregister"]?.({ ids: [] }).catch(() => {})
        continue
      }
      if (capabilities.length > 0) {
        await ctx.api["capability.register"]?.({ capabilities, replace: true }).catch(() => {})
      }
    }
  }

  async connect(client: Client) {
    try {
      const api = createAPI<API.API>(client)
      const self = await api.getSelfInfo()
      const ctx: BaseContext = { client, api, self, logger: makeLogger(self.id) }
      this.ctx_map.set(client, ctx)

      ctx.logger.info(self.name, "连接成功")
      await this.plugin.execConnect(ctx)
      const lastSeq = this.getLastSeq(client)
      await api.receiveEvent({
        event: (["message", "notice", "request"] as const).map(i => ({
          type: i,
          handle: "handle",
        })),
        ...(lastSeq > 0 ? { resume_from_seq: lastSeq } : {}),
      })
      if (this.plugin.loaded && this.plugin.tool.length > 0) {
        await this.syncCapabilities(client)
      }
    } catch (err) {
      this.logger.error("客户端连接错误", client, err)
      client.close()
    }
  }

  close(client: Client) {
    const ctx = this.ctx_map.get(client)
    if (!ctx) return this.logger.warn("客户端上下文不存在", client)
    this.ctx_map.delete(client)
    ctx.logger.info(ctx.self.name, "连接已断开")
    return this.plugin.execClose(ctx)
  }
}
