import { once } from "node:events"
import * as inquirer from "@inquirer/prompts"
import { ulid } from "ulid"
import type { Client } from "#connect/common"
import { createAPI } from "#protocol/common"
import { App } from "#protocol/onebot/v11"
import type { API } from "#protocol/type"
import * as Common from "../common.js"
import * as Philia from "../philia.js"

export interface IConfig extends Common.IConfig {
  /** OneBot v11 application WebSocket server. */
  server: {
    /** Port used by OneBot applications to connect. */
    path: number
  }
}

type Bridge = InstanceType<typeof App.APIConverter>
type AppServer = InstanceType<typeof App.Server>

export class Project extends Common.Project {
  declare config: IConfig
  philia: Philia.Project
  private server?: AppServer
  private active?: { client: Client; api: API.API; bridge: Bridge }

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
    const path = await inquirer.number({
      message: "请输入 OneBotv11 应用端监听端口:",
      default: 2536,
      min: 1,
      max: 65535,
      required: true,
    })
    return {
      id: ulid(),
      name,
      server: { path },
      philia: await Philia.Project.createConfig("Impl"),
    }
  }

  verifyConfig() {
    if (
      !this.config.server ||
      typeof this.config.server.path !== "number" ||
      this.config.server.path < 1 ||
      this.config.server.path > 65535
    )
      throw TypeError("OneBotv11 应用端监听端口必须为1-65535")
  }

  private handleEvent(event: Parameters<Bridge["publish"]>[0]) {
    return this.server?.publish(event) ?? Promise.resolve([])
  }

  private async connected(client: Client) {
    const api = createAPI<API.API>(client)
    const self = await api.getSelfInfo()
    this.active = {
      client,
      api,
      bridge: new App.APIConverter(api, self.id),
    }
    this.logger.info(self.name, "Philia 实现端已连接")
  }

  private closed(client: Client) {
    if (this.active?.client === client) this.active = undefined
  }

  async start() {
    if (this.server) throw Error("OneBotv11 应用端项目已启动")
    const server = new App.Server(
      this.logger,
      () => {
        if (!this.active) throw Error("No Philia implementation is connected")
        return this.active.bridge
      },
      this.config.server.path,
    )
    this.server = server
    await once(server.wss, "listening")
    try {
      await this.philia.start()
    } catch (error) {
      await this.stop()
      throw error
    }
  }

  async stop() {
    await this.philia.stop()
    const server = this.server
    if (!server) return
    await server.close()
    this.server = undefined
    this.active = undefined
  }
}
