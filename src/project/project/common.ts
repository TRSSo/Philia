import { Type } from "typebox"
import { type Logger, makeLogger } from "#logger"
import { Manager, type type as ManagerType } from "../manager/index.js"
import {
  createLoggerConfigSchema,
  createPhiliaRpcSchema,
  defineConfigSchema,
  type TSchema,
  withPhilia,
} from "../schema/index.js"
import { renderCreateWizard } from "../schema/tui.js"
import * as Philia from "./philia.js"

export interface IConfig {
  /** 项目ID */
  id: string
  /** 项目名 */
  name: string
  /** 项目 Philia 端配置 */
  philia: Philia.IConfig
  /** 日志配置 */
  logger?: ManagerType.LoggerConfig
  /** 项目管理器配置 */
  manager?: ManagerType.ManagerConfig
}

export interface IServiceConfig extends Omit<IConfig, "philia"> {
  philia?: Philia.IConfig
}

export abstract class Project {
  static configSchema?: TSchema
  static requiresPhilia = true
  logger: Logger
  manager: Manager

  constructor(public config: IConfig) {
    this.verifyConfig()
    if ((this.constructor as typeof Project).requiresPhilia !== false || this.config.philia) {
      this.verifyPhiliaConfig()
      if (this.config.logger && this.config.philia) this.config.philia.logger ??= this.config.logger
    }
    this.manager = new Manager(this, config.manager)
    this.logger = makeLogger(config.name, config.logger?.level, config.logger?.inspect)
  }

  verifyPhiliaConfig() {
    new Philia.Project(this.config.philia)
  }

  /** 获取声明式项目配置 Schema（子类可重写或直接设置 static configSchema，一次编写供 TUI 与 WebUI 共用） */
  static getConfigSchema(name = "Project", connectType: "Impl" | "App" = "Impl"): TSchema {
    // biome-ignore lint/complexity/noThisInStatic: polymorphic static schema lookup for Project subclasses
    const custom = this.configSchema
    if (custom) return custom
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
          title: "协议/插件名称",
          readonly: true,
          skipInWizard: true,
          order: 2,
        }),
        philia: createPhiliaRpcSchema(connectType),
        logger: createLoggerConfigSchema(),
      }),
      { title: `${name} 项目配置` },
    )
  }

  /** 创建配置文件，静态方法（自动由 getConfigSchema 驱动） */
  static async createConfig(name: IConfig["name"]): Promise<IConfig> {
    // biome-ignore lint/complexity/noThisInStatic: polymorphic static schema dispatch for Project subclasses
    const schema = this.getConfigSchema(name, "Impl")
    return renderCreateWizard<IConfig>(schema, {
      resolveSource: Philia.Project.resolveDynamicSource,
      initialValues: { name },
    })
  }
  /** 验证配置 */
  abstract verifyConfig(): void
  /** 启动项目 */
  abstract start(): Promise<unknown>
  /** 停止项目 */
  abstract stop(): Promise<unknown>
}
