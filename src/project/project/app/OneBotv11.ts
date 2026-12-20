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
  /** OneBot v11 application WebSocket endpoint. */
  server: {
    /** Forward connection to an application server, or reverse listener. */
    type: "ws" | "ws-reverse"
    /** Remote WebSocket URL for ws, or local port for ws-reverse. */
    path: string | number
  }
}

type AppServer = InstanceType<typeof App.Server>
type AppClient = InstanceType<typeof App.Client>

export class Project extends Common.Project {
  declare config: IConfig
  philia: Philia.Project
  server?: AppServer
  client?: AppClient
  private active?: { client: Client; self: Contact.Self }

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
    this.logger.info(self.name, "Philia 实现端已连接")
  }

  private closed(client: Client) {
    if (this.active?.client === client) this.active = undefined
  }

  async start() {
    if (this.server || this.client) throw Error("OneBotv11 应用端项目已启动")
    try {
      await this.philia.start()
      if (!this.active) throw Error("No Philia implementation is connected")
      if (this.config.server.type === "ws-reverse") {
        const server = new App.Server(
          this.logger,
          () => {
            if (!this.active) throw Error("No Philia implementation is connected")
            return { client: this.active.client, selfId: this.active.self.id }
          },
          this.config.server.path,
        )
        this.server = server
        await promiseEvent(server.wss, "listening", "error")
      } else {
        const ws = new WebSocket(this.config.server.path)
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
