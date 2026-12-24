import * as inquirer from "@inquirer/prompts"
import { ulid } from "ulid"
import { WebSocket } from "ws"
import type { Client } from "#connect/common"
import { createAPI } from "#protocol/common"
import { App } from "#protocol/onebot/v11"
import type { API, Contact, Event } from "#protocol/type"
import { promiseEvent } from "#util"
import * as Common from "../common.js"
import { parseOneBotWsReverseBind } from "../impl/OneBotv11.js"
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
          message: "请输入 OneBotv11 服务器地址:",
          default: "ws://localhost:2536",
          required: true,
        })
      : inquirer.number({
          message: "请输入 OneBotv11 服务器监听端口:",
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
      if (this.config.server.type === "ws-reverse") {
        const { host, port } = parseOneBotWsReverseBind(this.config.server.path)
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
    const result = this.config.server.type === "ws" ? await client?.close() : await server?.close()
    await this.philia.stop()
    return result
  }
}
