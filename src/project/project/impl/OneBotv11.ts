import * as inquirer from "@inquirer/prompts"
import { ulid } from "ulid"
import { parseTcpAddress } from "#connect/socket/address.js"
import { Impl } from "#protocol/onebot/v11"
import { promiseEvent } from "#util"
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

export function parseOneBotWsReverseBind(raw: string | number): { host?: string; port: number } {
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

export class Project extends Common.Project {
  declare config: IConfig
  server?: Impl.Server
  client?: Impl.Client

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
      philia: await Philia.Project.createConfig(
        "App",
        type === "ws-reverse" ? "Client" : undefined,
      ),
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
