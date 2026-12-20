import { WebSocket } from "ws"
import * as inquirer from "@inquirer/prompts"
import { ulid } from "ulid"
import type { Client } from "#connect/common"
import { createAPI } from "#protocol/common"
import { App } from "#protocol/onebot/v11"
import { promiseEvent } from "#util"
import type { API, Contact, Event } from "#protocol/type"
import * as Common from "../common.js"
import * as Philia from "../philia.js"

export interface IConfig extends Common.IConfig {
  /** OneBot v11 应用端 WebSocket 端点。 */
  server: {
    /** 正向连接应用端服务器，或反向监听端口。 */
    type: "ws" | "ws-reverse"
    /** ws 模式使用远程 WebSocket 地址，ws-reverse 模式使用本地监听端口。 */
    path: string | number
  }
}

export class Project extends Common.Project {
  declare config: IConfig
  philia: Philia.Project
  server?: App.Server
  client?: App.Client
  private active?: { client: Client; self: Contact.Self }
  private ready = Promise.withResolvers<void>()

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

  static async createConfig(name: IConfig["name"]): Promise<IConfig> {
    const type = await inquirer.select({
      message: "请选择 OneBotv11 协议类型",
      choices: [
        { name: "正向 WebSocket", value: "ws" },
        { name: "反向 WebSocket", value: "ws-reverse" },
      ],
    } as const)
    const path = await (type === "ws"
      ? inquirer.input({
          message: "请输入 OneBotv11 应用端服务器地址:",
          default: "ws://localhost:2536",
          required: true,
        })
      : inquirer.number({
          message: "请输入 OneBotv11 应用端监听端口:",
          default: 2536,
          min: 1,
          max: 65535,
          required: true,
        }))
    return {
      id: ulid(),
      name,
      server: { type, path },
      philia: await Philia.Project.createConfig("Impl"),
    }
  }

  verifyConfig() {
    switch (this.config.server?.type) {
      case "ws":
        if (typeof this.config.server.path !== "string")
          throw TypeError("OneBotv11 应用端服务器地址必须为字符串")
        break
      case "ws-reverse":
        if (
          typeof this.config.server.path !== "number" ||
          this.config.server.path < 1 ||
          this.config.server.path > 65535
        )
          throw TypeError("OneBotv11 应用端监听端口必须为1-65535")
        break
      default:
        throw TypeError("OneBotv11 协议类型必须为 ws 或 ws-reverse")
    }
  }

  private handleEvent(event: Event.Event) {
    if (this.server) return this.server.publish(event)
    if (this.client) return this.client.publish(event)
    return Promise.resolve([])
  }

  private async connected(client: Client) {
    const api = createAPI<API.API>(client)
    const self = await api.getSelfInfo()
    this.active = { client, self }
    this.ready.resolve()
    this.logger.info(self.name, "Philia 实现端已连接")
  }

  private closed(client: Client) {
    if (this.active?.client === client) {
      this.active = undefined
      this.ready.reject(Error("Philia 实现端已断开"))
    }
  }

  async start() {
    if (this.server || this.client) throw Error("OneBotv11 应用端项目已启动")
    try {
      this.ready = Promise.withResolvers<void>()
      await this.philia.start()
      await this.ready.promise
      if (!this.active) throw Error("未连接 Philia 实现端")
      const { type, path } = this.config.server
      if (type === "ws-reverse") {
        const server = new App.Server(
          this.logger,
          () => {
            if (!this.active) throw Error("未连接 Philia 实现端")
            return { client: this.active.client, selfId: this.active.self.id }
          },
          path as number,
        )
        this.server = server
        await promiseEvent(server.wss, "listening", "error")
      } else {
        const ws = new WebSocket(path as string)
        const client = new App.Client(
          this.logger,
          this.active.client,
          this.active.self.id,
          ws,
        )
        this.client = client
        await promiseEvent(ws, "open", "error")
      }
    } catch (error) {
      await this.stop()
      throw error
    }
  }

  async stop() {
    const client = this.client
    const server = this.server
    this.client = undefined
    this.server = undefined
    this.active = undefined
    try {
      if (client) await client.close()
      if (server) await server.close()
    } finally {
      await this.philia.stop()
    }
  }
}
