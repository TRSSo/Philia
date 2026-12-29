import type { Client } from "#connect/common"
import type { Project as AppProject } from "#plugin/app.js"
import { runAppSandboxCapture } from "#plugin/capture.js"
import type PluginManager from "#plugin/manager.js"
import type { API as ProtocolAPI } from "#protocol/type"
import type Manager from "./manager.js"

function getPluginManager(manager: Manager): PluginManager | undefined {
  const candidate = (manager.project as unknown as { plugin?: PluginManager })?.plugin
  if (candidate && typeof candidate.listSubPlugins === "function") return candidate
  return undefined
}

function getAppProject(manager: Manager): AppProject | undefined {
  const pm = getPluginManager(manager)
  if (!pm) return undefined
  return manager.project as unknown as AppProject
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
    "capability.list"(req?: ProtocolAPI.CapabilityListReq): ProtocolAPI.CapabilityListRes {
      const pm = getPluginManager(manager)
      if (!pm) return { capabilities: [] }
      return {
        capabilities: pm.listCapabilities(req).map(d => ({
          ...d,
          session_id: manager.project.config.id,
          online: true,
        })),
      }
    },
    "capability.invoke"(req: ProtocolAPI.CapabilityInvokeReq) {
      const pm = getPluginManager(manager)
      if (!pm) throw Error("当前项目不支持能力调用")
      const app = getAppProject(manager)
      const botCtx = app?.ctx_map ? [...app.ctx_map.values()][0] : undefined
      return pm.invokeCapability(req, botCtx)
    },
    "sandbox.capture"(req: ProtocolAPI.SandboxCaptureReq) {
      const app = getAppProject(manager)
      if (!app) throw Error("当前项目不支持沙盒回环捕获")
      return runAppSandboxCapture(app, req)
    },
  }
}
