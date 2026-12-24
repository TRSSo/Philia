import { pathToFileURL } from "node:url"
import type * as Common from "./common.js"
import {
  buildPlugin,
  type DiscoveredPlugin,
  discoverPlugins,
  getDefaultPluginDirs,
  RustBinaryProject,
} from "./rust.js"

export * from "./rust.js"

export type type = {
  [key: string]: () => Promise<{
    Project: (new (
      ...args: ConstructorParameters<typeof Common.Project>
    ) => Common.Project) &
      typeof Common.Project
  }>
}

const BUILTIN_IMPL = {
  Milky: () => import("./impl/Milky.js"),
  OneBotv11: () => import("./impl/OneBotv11.js"),
} as unknown as type

const BUILTIN_APP = {
  OneBotv11: () => import("./app/OneBotv11.js"),
} as unknown as type

export const impl: type = { ...BUILTIN_IMPL }
export const app: type = { ...BUILTIN_APP }
export const plugins = new Map<string, DiscoveredPlugin>()

export function getPluginInfo(name: string): DiscoveredPlugin | undefined {
  const direct = plugins.get(name)
  if (direct) return direct
  for (const item of plugins.values()) {
    if (item.packageName === name || item.expectedBinName === name) return item
  }
  return undefined
}

export function resolveProjectKey(cfg?: { name?: string; plugin?: string }): string | undefined {
  if (!cfg) return undefined
  if (typeof cfg.plugin === "string" && cfg.plugin.trim()) return cfg.plugin.trim()
  if (typeof cfg.name === "string" && cfg.name.trim()) return cfg.name.trim()
  return undefined
}

/** 重新扫描 plugin/ 与 plugins/ 目录并刷新 impl / app 注册表 */
export async function refreshPlugins(
  pluginDirs = getDefaultPluginDirs(),
): Promise<DiscoveredPlugin[]> {
  for (const key of Object.keys(impl)) {
    if (!(key in BUILTIN_IMPL)) delete impl[key]
  }
  for (const key of Object.keys(app)) {
    if (!(key in BUILTIN_APP)) delete app[key]
  }
  plugins.clear()

  const list = await discoverPlugins(pluginDirs)
  for (const item of list) {
    plugins.set(item.name, item)
    if (item.runtime === "typescript") {
      for (const kind of item.kinds) {
        const targetRegistry = kind === "impl" ? impl : app
        targetRegistry[item.name] = async () => {
          let entry = item.entryFiles?.[kind]
          if (!entry) {
            const built = await buildPlugin(item)
            plugins.set(item.name, built)
            entry = built.entryFiles?.[kind]
          }
          if (!entry) {
            throw Error(`TypeScript 插件 ${item.name} 缺少 lib/${kind}.js 入口文件`)
          }
          return import(pathToFileURL(entry).href)
        }
      }
    } else {
      for (const kind of item.kinds) {
        const targetRegistry = kind === "impl" ? impl : app
        targetRegistry[item.name] = async () => ({
          Project: RustBinaryProject.createClass(item, kind) as unknown as Awaited<
            ReturnType<type[string]>
          >["Project"],
        })
      }
    }
  }

  return list
}

await refreshPlugins()
