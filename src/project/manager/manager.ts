import type { Client } from "#connect/common"
import type { HandleMap } from "#connect/common/type.js"
import { type Logger, makeLogger } from "#logger"
import type * as Common from "../project/common.js"
import * as Philia from "../project/philia.js"
import API from "./api.js"
import LoggerManager from "./logger.js"
import MetricsManager from "./metrics.js"
import NoticeManager from "./notice.js"
import type * as type from "./type.js"

export default class Manager {
  config: type.ManagerConfig = {
    logger: {
      max_lines: 1e4,
    },
    philia: {
      name: "Philia",
      type: "Socket",
      role: "Server",
      path: "Manager",
    },
  }
  logger: Logger
  logger_manager: LoggerManager
  handle: ReturnType<typeof API> & Record<string, unknown>
  philia: Philia.Project
  notice = new NoticeManager(this)
  metrics = new MetricsManager(this)

  constructor(
    public project: Common.Project,
    config: Common.IConfig["manager"],
  ) {
    Object.assign(this.config.logger, config?.logger)
    if (config?.philia) this.config.philia = config.philia

    this.logger = makeLogger("Manager", this.config.logger.level, this.config.logger.inspect)
    this.logger_manager = new LoggerManager(this)

    this.handle = API(this) as ReturnType<typeof API> & Record<string, unknown>
    this.philia = new Philia.Project(this.config.philia, this.handle as unknown as HandleMap)
    this.philia.logger = this.logger
  }

  /** 注册扩展进程管理 RPC 处理器（供官方应用插件向 WebUI 暴露命名空间控制接口） */
  registerHandles(extra: Record<string, (data: any, client: Client) => unknown>) {
    for (const [name, fn] of Object.entries(extra)) {
      if (typeof fn !== "function") continue
      this.handle[name] = fn
      for (const c of this.philia.clients) {
        c.handle?.set(name, fn)
      }
    }
  }

  async start() {
    this.logger.info(`${this.project.config.name} 启动中……`)
    const results = await Promise.allSettled([this.philia.start(), this.project.start()])
    const rejected = results.find(i => i.status === "rejected")
    if (rejected) {
      await Promise.allSettled([this.project.stop(), this.philia.stop()])
      throw rejected.reason
    }
    this.logger.info(`${this.project.config.name} 启动完成`)
    return results.map(i => (i as PromiseFulfilledResult<unknown>).value) as [unknown, unknown]
  }

  stop() {
    this.logger.info(`${this.project.config.name} 关闭中……`)
    return Promise.all([this.project.stop(), this.philia.stop()]).then(i => {
      this.logger.info(`${this.project.config.name} 关闭完成`)
      return i
    })
  }
}
