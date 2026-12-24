import * as inquirer from "@inquirer/prompts"
import { ulid } from "ulid"
import { Impl } from "#protocol/milky"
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

  static async createConfig(name: IConfig["name"]): Promise<IConfig> {
    const server = await inquirer.input({
      message: "请输入 Milky 服务器地址:",
      default: "http://localhost:2536",
      required: true,
      validate(input) {
        try {
          new URL(input)
        } catch {
          return "请输入正确的URL"
        }
        return true
      },
    })

    return { id: ulid(), name, server, philia: await Philia.Project.createConfig("App") }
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
