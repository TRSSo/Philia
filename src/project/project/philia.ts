import fss from "node:fs"
import fs from "node:fs/promises"
import Path from "node:path"
import * as inquirer from "@inquirer/prompts"
import { ulid } from "ulid"
import YAML from "yaml"
import type { Client, type } from "#connect/common"
import type HTTPClient from "#connect/common/http.js"
import type { Config as HTTPConfig } from "#connect/common/http.js"
import * as Socket from "#connect/socket"
import {
  isWindowsDrivePath,
  isWindowsPipePath,
  stripLocalSocketScheme,
} from "#connect/socket/address.js"
import * as WebSocket from "#connect/websocket"
import { type Logger, makeLogger } from "#logger"
import { getProjectDir } from "#util"
import { selectArray } from "#util/tui.js"
import type { type as ManagerType } from "../manager/index.js"

export interface IConfig {
  name: string
  type: "Socket" | "WebSocket"
  role: "Server" | "Client"
  path?: string | string[] | number
  opts?: type.Options
  logger?: ManagerType.LoggerConfig
  http?: HTTPConfig
}

export class Project {
  logger: Logger
  server?: Socket.Server | WebSocket.Server
  clients = new Set<Client>()
  http?: HTTPClient
  private startup?: Promise<unknown>
  private shutdown?: Promise<unknown>

  constructor(
    public config: IConfig,
    public handles: type.HandleMap = {},
  ) {
    this.config.name ??= "Philia"
    this.verifyConfig()
    this.logger = makeLogger(
      this.config.name,
      this.config.logger?.level,
      this.config.logger?.inspect,
    )
  }

  static async getClientProject(connect_type: "Impl" | "App") {
    const path_type = getProjectDir(connect_type)
    const config_list = (await fs.readdir(path_type).catch(() => [])).map(
      async i =>
        [
          i,
          YAML.parse(await fs.readFile(Path.join(path_type, i, "config.yml"), "utf8"))
            ?.philia as IConfig,
        ] as const,
    )
    const list: [string, string][] = []
    for (const i of await Promise.allSettled(config_list))
      if (
        i.status === "fulfilled" &&
        typeof i.value[1]?.name === "string" &&
        i.value[1].name.trim().length > 0 &&
        i.value[1].type === "Socket" &&
        i.value[1].role === "Server"
      )
        list.push([Path.join(connect_type, i.value[0]), i.value[0]])
    return list
  }

  /**
   * 解析 Socket Client 目标地址，兼容：
   * - `tcp://host:port`
   * - `unix:///abs/or/rel/path`（显式文件系统 Unix Domain Socket）
   * - `file:///abs/or/rel/path`（含 Windows `file:///C:/...`）
   * - 显式 Windows 命名管道（`\\?\pipe\...`、`\\.\pipe\...`）与 Linux 抽象套接字（`\0...`）
   * - 相对当前项目目录路径（`./...`、`../...`）或绝对路径
   * - TUI 工作区项目简写（如 `Impl/NapCat`）
   */
  static resolveSocketClientPath(rawPath: string) {
    if (
      rawPath.startsWith("tcp://") ||
      rawPath.startsWith("unix://") ||
      rawPath.startsWith("\0") ||
      isWindowsPipePath(rawPath)
    )
      return rawPath
    if (rawPath.startsWith("file://")) return stripLocalSocketScheme(rawPath).path
    if (
      Path.isAbsolute(rawPath) ||
      isWindowsDrivePath(rawPath) ||
      rawPath.startsWith("./") ||
      rawPath.startsWith("../") ||
      rawPath.startsWith(".\\") ||
      rawPath.startsWith("..\\")
    )
      return rawPath

    const targetDir = getProjectDir(rawPath)
    const targetCfgPath = Path.join(targetDir, "config.yml")
    if (fss.existsSync(targetCfgPath)) {
      try {
        const parsed = YAML.parse(fss.readFileSync(targetCfgPath, "utf8"))
        const serverPath =
          typeof parsed?.philia?.path === "string" && parsed.philia.path.trim()
            ? parsed.philia.path.trim()
            : "Philia"
        if (
          serverPath.startsWith("tcp://") ||
          serverPath.startsWith("\0") ||
          isWindowsPipePath(serverPath)
        )
          return serverPath
        if (serverPath.startsWith("unix://")) {
          const inner = stripLocalSocketScheme(serverPath).path
          return `unix://${Path.isAbsolute(inner) || isWindowsDrivePath(inner) ? inner : Path.join(targetDir, inner)}`
        }
        const stripped = serverPath.startsWith("file://")
          ? stripLocalSocketScheme(serverPath).path
          : serverPath
        if (Path.isAbsolute(stripped) || isWindowsDrivePath(stripped)) return stripped
        return Path.join(targetDir, stripped)
      } catch {}
    }

    return getProjectDir(rawPath, "Philia")
  }

  static async createConfig(
    connect_type: "Impl" | "App",
    role?: IConfig["role"],
  ): Promise<IConfig> {
    const type = await inquirer.select({
      message: "请选择 Philia 协议类型",
      choices: [
        { name: "Socket", value: "Socket" },
        { name: "WebSocket", value: "WebSocket" },
      ],
    } as const)
    role ??= await inquirer.select({
      message: "请选择 Philia 协议端类型",
      choices: [
        { name: "服务端", value: "Server" },
        { name: "客户端", value: "Client" },
      ],
    })

    let path: IConfig["path"]
    switch (type) {
      case "Socket":
        if (role === "Client") {
          const list = await Project.getClientProject(connect_type)
          const custom = Symbol("custom") as unknown as string
          list.push([custom, "自定义"])
          path = await inquirer.checkbox({
            message: "请选择项目",
            choices: selectArray(list),
          })
          const index = path.indexOf(custom)
          if (index !== -1) {
            path.splice(index, 1)
            path.push(
              ...(
                await inquirer.input({
                  message: "请输入 Philia Socket 服务器地址，多个按半角逗号分隔:",
                })
              )
                .split(",")
                .map(i => i.trim())
                .filter(Boolean)
                .map(i =>
                  i.startsWith("tcp://") ||
                  i.startsWith("unix://") ||
                  i.startsWith("file://") ||
                  isWindowsPipePath(i)
                    ? i
                    : `file://${i}`,
                ),
            )
          }
          if (!path.length) throw TypeError("连接地址不能为空")
        }
        break
      case "WebSocket":
        if (role === "Server")
          path = await inquirer.number({
            message: "请输入 Philia WebSocket 服务器监听端口:",
            min: 1,
            max: 65535,
            required: true,
          })
        else
          path = (
            await inquirer.input({
              message: "请输入 Philia WebSocket 服务器地址，多个按半角逗号分隔:",
              default: "ws://localhost:2536",
              required: true,
            })
          )
            .split(",")
            .map(i => i.trim())
            .filter(Boolean)
        break
    }
    return { name: "Philia", type, role, path, opts: { meta: { id: ulid() } } }
  }

  verifyConfig() {
    if (typeof this.config.name !== "string" || !this.config.name.trim())
      throw TypeError("Philia 协议配置名称必须为非空字符串")
    if (this.config.role !== "Server" && this.config.role !== "Client")
      throw TypeError("Philia 协议端类型必须为 Server 或 Client")
    switch (this.config.type) {
      case "Socket":
        if (this.config.role === "Client") {
          if (!Array.isArray(this.config.path) || this.config.path.some(i => typeof i !== "string"))
            throw TypeError("Philia 客户端地址必须为字符串数组")
        } else {
          if (this.config.path && typeof this.config.path !== "string")
            throw TypeError("Philia 服务端监听地址必须为字符串")
        }
        break
      case "WebSocket":
        if (this.config.role === "Client") {
          if (!Array.isArray(this.config.path) || this.config.path.some(i => typeof i !== "string"))
            throw TypeError("Philia 客户端地址必须为字符串数组")
        } else {
          if (
            typeof this.config.path !== "number" ||
            !Number.isInteger(this.config.path) ||
            this.config.path < 1 ||
            this.config.path > 65535
          )
            throw TypeError("Philia 服务端监听端口必须为1-65535")
        }
        break
      default:
        throw TypeError("Philia 协议类型必须为 Socket 或 WebSocket")
    }
  }

  async httpStart() {
    if (this.config.http) {
      const http = new (await import("#connect/common/http.js")).default(
        this.config.http,
        this.logger,
        this.handles,
      )
      await http.start()
      this.http = http
    }
  }

  async start() {
    if (this.startup || this.shutdown) throw Error("Philia 项目已启动或正在启动")
    const startup = Promise.resolve().then(() => this.startProject())
    this.startup = startup
    try {
      return await startup
    } catch (err) {
      this.startup = undefined
      throw err
    }
  }

  private async startProject() {
    if (this.config.http) await this.httpStart()
    try {
      return await this.startTransport()
    } catch (err) {
      if (this.config.role === "Client") {
        // A later address can throw after earlier clients have already begun connecting.
        for (const client of this.clients) client.forceClose()
        this.clients.clear()
      }
      await this.http?.stop().catch(closeError => this.logger.error(closeError))
      this.http = undefined
      throw err
    }
  }

  private startTransport() {
    switch (this.config.type) {
      case "Socket":
        if (this.config.role === "Client") {
          return Promise.allSettled(
            (this.config.path as string[]).map(raw => {
              const target = Project.resolveSocketClientPath(raw)
              const client = new Socket.Client(this.logger, this.handles, this.config.opts)
              this.clients.add(client)
              return client.connect(target)
            }),
          )
        } else {
          this.server = new Socket.Server(this.logger, this.handles, this.config.opts)
          this.clients = this.server.clients
          return this.server.listen((this.config.path as string) || "Philia")
        }
      case "WebSocket":
        if (this.config.role === "Client") {
          return Promise.allSettled(
            (this.config.path as string[]).map(i => {
              const client = new WebSocket.Client(this.logger, this.handles, this.config.opts)
              this.clients.add(client)
              return client.connect(i)
            }),
          )
        } else {
          this.server = new WebSocket.Server(this.logger, this.handles, this.config.opts)
          this.clients = this.server.clients
          return this.server.listen(this.config.path as number)
        }
    }
  }

  async stop() {
    if (!this.startup) return
    return (this.shutdown ??= this.stopProject(this.startup))
  }

  private async stopProject(startup: Promise<unknown>) {
    try {
      // Startup rolls back any listeners it opened if it fails.
      try {
        await startup
      } catch {
        return
      }
      const result = await this.closeTransports()
      this.startup = undefined
      this.clients.clear()
      return result
    } finally {
      this.shutdown = undefined
    }
  }

  private async closeTransports() {
    const [result] = await Promise.all([
      this.config.role === "Server"
        ? this.server?.close()
        : Promise.allSettled([...this.clients].map(i => i.close())),
      this.http?.stop(),
    ])
    return result
  }
}
