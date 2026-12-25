import { Type } from "typebox"
import { Impl } from "#protocol/milky"
import {
  createLoggerConfigSchema,
  createPhiliaRpcSchema,
  defineConfigSchema,
  withPhilia,
} from "../../schema/index.js"
import { renderCreateWizard } from "../../schema/tui.js"
import * as Common from "../common.js"
import * as Philia from "../philia.js"

export interface MilkyServerObject {
  url: string | URL
  access_token?: string
}

export interface IConfig extends Common.IConfig {
  server: string | URL | MilkyServerObject
  access_token?: string
}

export class Project extends Common.Project {
  declare config: IConfig
  impl: Impl

  constructor(config: IConfig) {
    super(config)
    this.impl = new Impl(
      this.logger,
      this.config.philia,
      this.config.server as URL,
      this.config.access_token || undefined,
    )
  }

  static override getConfigSchema(name = "Milky") {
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
          title: "协议名称",
          readonly: true,
          skipInWizard: true,
          order: 2,
        }),
        server: withPhilia(
          Type.Union([
            Type.String({ format: "url", default: "http://localhost:2536" }),
            Type.Object({
              url: Type.String({ format: "url" }),
              access_token: Type.Optional(Type.String()),
            }),
          ]),
          {
            title: "Milky 服务器地址",
            prompt: "请输入 Milky 服务器地址:",
            description: "Milky 协议端 HTTP/WebSocket 根地址，例如 http://localhost:2536",
            widget: "url",
            group: "协议端连接",
            order: 10,
            variants: [
              {
                when: { path: "/name", notEquals: "__never__" },
                schema: {
                  type: "string",
                  format: "url",
                  default: "http://localhost:2536",
                  title: "Milky 服务器地址",
                  "x-philia": {
                    title: "Milky 服务器地址",
                    prompt: "请输入 Milky 服务器地址:",
                    widget: "url",
                    group: "协议端连接",
                    order: 10,
                  },
                },
              },
            ],
          },
        ),
        access_token: Type.Optional(
          withPhilia(Type.String(), {
            title: "Milky Access Token",
            description: "可选 Bearer 鉴权密钥",
            widget: "password",
            secret: true,
            omitIfEmpty: true,
            skipInWizard: true,
            group: "协议端连接",
            order: 11,
          }),
        ),
        philia: createPhiliaRpcSchema("App"),
        logger: createLoggerConfigSchema(),
      }),
      { title: "Milky 实现端配置" },
    )
  }

  static override async createConfig(name: IConfig["name"]): Promise<IConfig> {
    return renderCreateWizard<IConfig>(Project.getConfigSchema(name), {
      resolveSource: Philia.Project.resolveDynamicSource,
      initialValues: { name },
    })
  }

  verifyConfig() {
    const raw = this.config.server
    let urlInput: string | URL
    if (typeof raw === "object" && raw !== null && !(raw instanceof URL)) {
      urlInput = raw.url
      if (raw.access_token !== undefined) {
        if (typeof raw.access_token !== "string") throw TypeError("Milky access_token 必须为字符串")
        if (!this.config.access_token) this.config.access_token = raw.access_token
      }
    } else {
      urlInput = raw as string | URL
    }
    if (this.config.access_token !== undefined && typeof this.config.access_token !== "string")
      throw TypeError("Milky access_token 必须为字符串")
    try {
      this.config.server = new URL(urlInput)
    } catch (err) {
      throw TypeError("Milky 服务器地址格式错误", { cause: err })
    }
  }

  start() {
    return this.impl.start()
  }

  stop() {
    return this.impl.close()
  }
}
