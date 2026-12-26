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
import type { BaseContext } from "./context.js"
import { EventHandle } from "./event.js"
import PluginManager from "./manager.js"

export interface IConfig extends Common.IConfig {
  /** 命令插件配置 */
  command: {
    /** 命令前缀 */
    prefix: string
    /** 命令参数分隔符 */
    split: string
  }
}

export class Project extends Common.Project {
  declare config: IConfig
  philia: Philia.Project
  plugin: PluginManager
  event: EventHandle
  ctx_map = new Map<Client, BaseContext>()
  last_seq_map = new WeakMap<Client, number>()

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
          connected_fn: this.connect.bind(this),
          closed_fn: this.close.bind(this),
        },
      },
      { handle: this.event.handle.bind(this.event) },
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
  }

  async stop() {
    await this.plugin.execStop()
    await this.philia.stop()
  }

  async connect(client: Client) {
    try {
      const api = createAPI<API.API>(client)
      const self = await api.getSelfInfo()
      const ctx: BaseContext = { client, api, self, logger: makeLogger(self.id) }
      this.ctx_map.set(client, ctx)

      ctx.logger.info(self.name, "连接成功")
      await this.plugin.execConnect(ctx)
      const lastSeq = this.last_seq_map.get(client) ?? 0
      await api.receiveEvent({
        event: (["message", "notice", "request"] as const).map(i => ({
          type: i,
          handle: "handle",
        })),
        ...(lastSeq > 0 ? { resume_from_seq: lastSeq } : {}),
      })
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
