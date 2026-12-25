import { Type } from "typebox"
import { WebSocket } from "ws"
import type { Client } from "#connect/common"
import { createAPI } from "#protocol/common"
import { App } from "#protocol/onebot/v11"
import type { API, Contact, Event } from "#protocol/type"
import { promiseEvent } from "#util"
import {
  createLoggerConfigSchema,
  createPhiliaRpcSchema,
  defineConfigSchema,
  withPhilia,
} from "../../schema/index.js"
import { renderCreateWizard } from "../../schema/tui.js"
import * as Common from "../common.js"
import { parseOneBotWsBind } from "../impl/OneBotv11.js"
import * as Philia from "../philia.js"

export interface IConfig extends Common.IConfig {
  server: {
    type: "ws" | "ws-reverse"
    path: string | number
    access_token?: string
  }
  access_token?: string
}

export class Project extends Common.Project {
  declare config: IConfig
  philia: Philia.Project
  server?: App.Server
  client?: App.Client
  private active?: { client: Client; self: Contact.Self }
  private ready?: ReturnType<typeof Promise.withResolvers<void>>

  constructor(config: IConfig) {
    super(config)
    this.philia = new Philia.Project(
      {
        ...config.philia,
        opts: {
          ...config.philia.opts,
          connected_fn: this.connected.bind(this),
          closed_fn: this.closed.bind(this),
        },
      },
      { event: this.handleEvent.bind(this) },
    )
  }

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
                  { label: "正向 WebSocket (作为 OneBotv11 服务端监听)", value: "ws" },
                  { label: "反向 WebSocket (连接 OneBotv11 应用端)", value: "ws-reverse" },
                ],
                group: "协议端连接",
                order: 10,
              },
            ),
            path: withPhilia(
              Type.Union([
                Type.Integer({ minimum: 1, maximum: 65535 }),
                Type.String({ minLength: 1 }),
              ]),
              {
                title: "OneBotv11 监听端口/应用端地址",
                group: "协议端连接",
                order: 11,
                variants: [
                  {
                    when: { path: "./type", equals: "ws" },
                    schema: {
                      type: "integer",
                      minimum: 1,
                      maximum: 65535,
                      default: 2536,
                      title: "OneBotv11 正向 WS 监听端口",
                      "x-philia": {
                        title: "OneBotv11 正向 WS 监听端口",
                        prompt: "请输入 OneBotv11 正向 WS 监听端口:",
                        widget: "port",
                      },
                    },
                  },
                  {
                    when: { path: "./type", equals: "ws-reverse" },
                    schema: {
                      type: "string",
                      minLength: 1,
                      default: "ws://localhost:8080/onebot/v11/ws",
                      title: "OneBotv11 反向 WS 应用端地址",
                      "x-philia": {
                        title: "OneBotv11 反向 WS 应用端地址",
                        prompt: "请输入 OneBotv11 反向 WS 应用端地址:",
                        widget: "text",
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
            title: "OneBotv11 下游服务",
            group: "协议端连接",
            order: 10,
          },
        ),
        philia: createPhiliaRpcSchema("Impl"),
        logger: createLoggerConfigSchema(),
      }),
      { title: "OneBotv11 应用端配置" },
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
        parseOneBotWsBind(this.config.server.path)
        break
      case "ws-reverse":
        if (typeof this.config.server.path !== "string" || !this.config.server.path.trim())
          throw TypeError("OneBotv11 应用端反向 WebSocket 地址必须为字符串")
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

  private handleEvent(event: Event.Event) {
    if (this.server) return this.server.publish(event)
    if (this.client) return this.client.protocol.publish(event)
    return Promise.resolve([])
  }

  private async connected(client: Client) {
    const ready = this.ready
    try {
      const api = createAPI<API.API>(client)
      const self = await api.getSelfInfo()
      if (!this.server && !this.client && (!ready || this.ready !== ready)) return
      this.active = { client, self }
      if (this.ready === ready) {
        this.ready?.resolve()
        this.ready = undefined
      }
      this.logger.info(self.name, "Philia 实现端已连接")
    } catch (error) {
      if (this.ready === ready) {
        this.ready?.reject(error)
        this.ready = undefined
      }
      this.logger.error("Philia 实现端连接错误", error)
    }
  }

  private closed(client: Client) {
    if (this.active?.client === client) {
      this.active = undefined
      this.ready?.reject(Error("Philia 实现端已断开"))
      this.ready = undefined
    }
  }

  async start() {
    if (this.server || this.client) throw Error("OneBotv11 应用端项目已启动")
    const ready = Promise.withResolvers<void>()
    this.ready = ready
    const token = this.config.server.access_token || this.config.access_token || undefined
    try {
      await this.philia.start()
      await ready.promise
      if (!this.active) throw Error("未连接 Philia 实现端")
      if (this.config.server.type === "ws") {
        const { host, port } = parseOneBotWsBind(this.config.server.path)
        const opts = {
          ...(host ? { host } : {}),
          ...(token ? { access_token: token } : {}),
        }
        this.server = new App.Server(
          this.logger,
          this.active.client,
          this.active.self.id,
          port,
          Object.keys(opts).length ? opts : undefined,
        )
        return await promiseEvent(this.server.wss, "listening", "error")
      }
      const path = this.config.server.path as string
      const ws = new WebSocket(path, {
        headers: {
          "X-Self-Id": String(this.active.self.id),
          "X-Client-Role": "Universal",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      })
      const pendingMessages: WebSocket.RawData[] = []
      const bufferMessage = (data: WebSocket.RawData) => pendingMessages.push(data)
      ws.on("message", bufferMessage)
      try {
        await promiseEvent(ws, "open", "error")
      } catch (error) {
        ws.off("message", bufferMessage)
        ws.terminate()
        throw error
      }
      ws.off("message", bufferMessage)
      this.client = new App.Client(this.logger, this.active.client, this.active.self.id, ws)
      this.client.path = path
      for (const data of pendingMessages)
        this.client.message({ data } as unknown as WebSocket.MessageEvent)
    } catch (error) {
      await this.stop()
      throw error
    } finally {
      if (this.ready === ready) this.ready = undefined
    }
  }

  async stop() {
    const client = this.client
    const server = this.server
    this.client = undefined
    this.server = undefined
    this.active = undefined
    this.ready?.reject(Error("OneBotv11 应用端项目已停止"))
    this.ready = undefined
    const result = client ? await client.close() : await server?.close()
    await this.philia.stop()
    return result
  }
}
