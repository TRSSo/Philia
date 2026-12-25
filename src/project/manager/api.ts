import type { Client } from "#connect/common"
import type PluginManager from "#plugin/manager.js"
import type Manager from "./manager.js"

function getPluginManager(manager: Manager): PluginManager | undefined {
  const candidate = (manager.project as unknown as { plugin?: PluginManager })?.plugin
  if (candidate && typeof candidate.listSubPlugins === "function") return candidate
  return undefined
}

export default function API(manager: Manager) {
  return {
    stop() {
      process.nextTick(() => manager.stop().finally(() => process.exit()))
      setTimeout(() => {
        manager.logger.warn(`${manager.project.config.name} 关闭超时，已强制停止`)
        process.exit()
      }, 1e4).unref()
    },
    closeConsole() {
      process.stdin.destroy()
      process.stdout.end()
      process.stderr.end()
    },
    getLog: manager.logger_manager.get.bind(manager.logger_manager),
    followLog: manager.logger_manager.follow.bind(manager.logger_manager) as (
      data: Parameters<typeof manager.logger_manager.follow>[0],
    ) => ReturnType<typeof manager.logger_manager.follow>,
    unfollowLog: (_: undefined, client: Client) => manager.logger_manager.unfollow(client),
    countNotice: manager.notice.count.bind(manager.notice),
    listNotice: manager.notice.list.bind(manager.notice),
    handleNotice: manager.notice.handle.bind(manager.notice),
    getMetrics: () => manager.metrics?.get(),
    listConnections: () => manager.metrics?.listConnections(),
    followPackets: (data: Parameters<typeof manager.metrics.follow>[0], client: Client) =>
      manager.metrics?.follow(data, client),
    unfollowPackets: (_: undefined, client: Client) => manager.metrics?.unfollow(client),
    listSubPlugins() {
      return getPluginManager(manager)?.listSubPlugins() ?? []
    },
    setSubPluginEnabled(data: { id?: string; name?: string; enabled: boolean }) {
      const pm = getPluginManager(manager)
      if (!pm) throw Error("当前项目不支持子插件管理")
      return pm.setSubPluginEnabled(data)
    },
    reloadSubPlugins() {
      const pm = getPluginManager(manager)
      if (!pm) throw Error("当前项目不支持子插件热重载")
      return pm.reloadSubPlugins()
    },
  }
}
