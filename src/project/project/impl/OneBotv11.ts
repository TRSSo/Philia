import { Type } from "typebox"
import { parseTcpAddress } from "#connect/socket/address.js"
import { Impl } from "#protocol/onebot/v11"
import { promiseEvent } from "#util"
import {
  createLoggerConfigSchema,
  createPhiliaRpcSchema,
  defineConfigSchema,
  withPhilia,
} from "../../schema/index.js"
import { renderCreateWizard } from "../../schema/tui.js"
import * as Common from "../common.js"
import * as Philia from "../philia.js"

export interface IConfig extends Common.IConfig {
  server: {
    type: "ws" | "ws-reverse"
    path: string | number
    access_token?: string
  }
  access_token?: string
}

export function parseOneBotWsBind(raw: string | number): { host?: string; port: number } {
  if (typeof raw === "number") {
    if (!Number.isInteger(raw) || raw < 1 || raw > 65535)
      throw TypeError("OneBotv11 服务器监听端口必须为1-65535")
    return { port: raw }
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim()
    if (/^\d+$/.test(trimmed)) {
      const port = Number(trimmed)
      if (port < 1 || port > 65535) throw TypeError("OneBotv11 服务器监听端口必须为1-65535")
      return { port }
    }
    const candidate = trimmed.startsWith("tcp://") ? trimmed : `tcp://${trimmed}`
    try {
      const { host, port } = parseTcpAddress(candidate)
      if (port < 1 || port > 65535) throw TypeError("OneBotv11 服务器监听端口必须为1-65535")
      return host ? { host, port } : { port }
    } catch {
      throw TypeError("OneBotv11 服务器监听端口必须为1-65535或 host:port")
    }
  }
  throw TypeError("OneBotv11 服务器监听端口必须为1-65535")
}

export const parseOneBotWsReverseBind = parseOneBotWsBind

export class Project extends Common.Project {
  declare config: IConfig
  server?: Impl.Server
  client?: Impl.Client

  static override getConfigSchema(name = "OneBotv11") {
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
          Type.Object({
            type: withPhilia(
              Type.Union([Type.Literal("ws"), Type.Literal("ws-reverse")], { default: "ws" }),
              {
                title: "OneBotv11 协议类型",
                prompt: "请选择 OneBotv11 协议类型",
                widget: "select",
                options: [
                  { label: "正向 WebSocket (连接 OneBotv11 服务端)", value: "ws" },
                  { label: "反向 WebSocket (作为应用端监听端口)", value: "ws-reverse" },
                ],
                group: "协议端连接",
                order: 10,
              },
            ),
            path: withPhilia(
              Type.Union([
                Type.String({ minLength: 1 }),
                Type.Integer({ minimum: 1, maximum: 65535 }),
              ]),
              {
                title: "OneBotv11 地址/端口",
                group: "协议端连接",
                order: 11,
                variants: [
                  {
                    when: { path: "./type", equals: "ws" },
                    schema: {
                      type: "string",
                      minLength: 1,
                      default: "ws://localhost:2536",
                      title: "OneBotv11 服务器地址",
                      "x-philia": {
                        title: "OneBotv11 服务器地址",
                        prompt: "请输入 OneBotv11 服务器地址:",
                        widget: "text",
                      },
                    },
                  },
                  {
                    when: { path: "./type", equals: "ws-reverse" },
                    schema: {
                      type: "integer",
                      minimum: 1,
                      maximum: 65535,
                      default: 2536,
                      title: "OneBotv11 监听端口",
                      "x-philia": {
                        title: "OneBotv11 监听端口",
                        prompt: "请输入 OneBotv11 服务器监听端口:",
                        widget: "port",
                      },
                    },
                  },
                ],
              },
            ),
            access_token: Type.Optional(
              withPhilia(Type.String(), {
                title: "OneBotv11 Access Token",
                description: "可选 WebSocket Bearer 鉴权 Token",
                widget: "password",
                secret: true,
                omitIfEmpty: true,
                skipInWizard: true,
                group: "协议端连接",
                order: 12,
              }),
            ),
          }),
          {
            title: "OneBotv11 服务连接",
            group: "协议端连接",
            order: 10,
          },
        ),
        philia: createPhiliaRpcSchema("App"),
        logger: createLoggerConfigSchema(),
      }),
      {
        title: "OneBotv11 实现端配置",
        locks: [
          {
            when: { path: "/server/type", equals: "ws-reverse" },
            targetPath: "/philia/role",
            value: "Client",
            reason: "OneBotv11 实现端在反向 WebSocket 模式下 Philia 角色固定为客户端",
          },
        ],
      },
    )
  }

  static override async createConfig(name: IConfig["name"]): Promise<IConfig> {
    return renderCreateWizard<IConfig>(Project.getConfigSchema(name), {
      resolveSource: Philia.Project.resolveDynamicSource,
      initialValues: { name },
    })
  }

  verifyConfig() {
    switch (this.config.server?.type) {
      case "ws":
        if (typeof this.config.server.path !== "string" || !this.config.server.path.trim())
          throw TypeError("OneBotv11 服务器地址必须为字符串")
        break
      case "ws-reverse":
        parseOneBotWsReverseBind(this.config.server.path)
        break
      default:
        throw TypeError("OneBotv11 协议类型必须为 ws 或 ws-reverse")
    }
    if (
      this.config.server.access_token !== undefined &&
      typeof this.config.server.access_token !== "string"
    )
      throw TypeError("OneBotv11 access_token 必须为字符串")
    if (this.config.access_token !== undefined && typeof this.config.access_token !== "string")
      throw TypeError("OneBotv11 access_token 必须为字符串")
    if (this.config.access_token && !this.config.server.access_token) {
      this.config.server.access_token = this.config.access_token
    }
  }

  async start() {
    if (this.client || this.server) throw Error("OneBotv11 实现端项目已启动")
    const token = this.config.server.access_token || this.config.access_token || undefined
    try {
      if (this.config.server.type === "ws") {
        this.client = new Impl.Client(
          this.logger,
          this.config.philia,
          this.config.server.path as string,
          token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
        )
        return await promiseEvent(this.client.ws, "open", "error")
      }
      const { host, port } = parseOneBotWsReverseBind(this.config.server.path)
      const opts = {
        ...(host ? { host } : {}),
        ...(token ? { access_token: token } : {}),
      }
      this.server = new Impl.Server(
        this.logger,
        this.config.philia,
        port,
        Object.keys(opts).length ? opts : undefined,
      )
      return await promiseEvent(this.server.wss, "listening", "error")
    } catch (err) {
      await this.stop()
      throw err
    }
  }

  async stop() {
    const client = this.client
    const server = this.server
    this.client = undefined
    this.server = undefined
    if (this.config.server.type === "ws") {
      if (!client || client.ws.readyState === client.ws.CLOSED) return
      return client.close()
    }
    return server?.close()
  }
}
