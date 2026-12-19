import * as inquirer from "@inquirer/prompts"
import { once } from "node:events"
import { WebSocketServer, type WebSocket } from "ws"
import { ulid } from "ulid"
import { App } from "#protocol/onebot/v11"
import { createAPI } from "#protocol/common"
import type { API } from "#protocol/type"
import type { Client } from "#connect/common"
import * as Common from "../common.js"
import * as Philia from "../philia.js"

export interface IConfig extends Common.IConfig {
  /** OneBot v11 application WebSocket server. */
  server: {
    /** Port used by OneBot applications to connect. */
    path: number
  }
}

type Bridge = InstanceType<typeof App.Bridge>
type AppServer = InstanceType<typeof App.Server>

export class Project extends Common.Project {
  declare config: IConfig
  philia: Philia.Project
  private wss?: WebSocketServer
  private readonly peers = new Set<WebSocket>()
  private active?: { client: Client; api: API.API; bridge: Bridge }
  private readonly server: AppServer

  constructor(config: IConfig) {
    super(config)
    this.server = new App.Server({
      dispatch: (...args: Parameters<Bridge["dispatch"]>) => {
        if (!this.active) throw Error("No Philia implementation is connected")
        return this.active.bridge.dispatch(...args)
      },
      publish: event => {
        if (!this.active) throw Error("No Philia implementation is connected")
        return this.active.bridge.publish(event)
      },
    } as Bridge)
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
    return Promise.all([...this.peers].map(peer => this.server.publish(peer, event)))
  }

  private async connected(client: Client) {
    const api = createAPI<API.API>(client)
    const self = await api.getSelfInfo()
    // The converter is shared with the implementation-side adapter. This is
    // a local compatibility view over the same Philia API, not another client.
    const eventClient = {
      api: {
        get_login_info: async () => ({
          user_id: Number(self.id),
          nickname: self.name,
        }),
      },
      handle: {
        _sendFile: (data: Parameters<NonNullable<API.API["_sendFile"]>>[0]) => api._sendFile(data),
      },
    }
    this.active = {
      client,
      api,
      bridge: new App.Bridge(api, eventClient as never),
    }
    this.logger.info(self.name, "Philia 实现端已连接")
  }

  private closed(client: Client) {
    if (this.active?.client === client) this.active = undefined
  }

  async start() {
    if (this.wss) throw Error("OneBotv11 应用端项目已启动")
    this.wss = new WebSocketServer({ port: this.config.server.path })
    this.wss.on("connection", peer => {
      this.peers.add(peer)
      this.server.attach(peer)
      peer.once("close", () => this.peers.delete(peer))
    })
    await once(this.wss, "listening")
    try {
      await this.philia.start()
    } catch (error) {
      await this.stop()
      throw error
    }
  }

  async stop() {
    await this.philia.stop()
    const wss = this.wss
    if (!wss) return
    for (const peer of this.peers) peer.close()
    this.peers.clear()
    await new Promise<void>((resolve, reject) => {
      wss.close(error => (error ? reject(error) : resolve()))
    })
    this.wss = undefined
    this.active = undefined
  }
}
