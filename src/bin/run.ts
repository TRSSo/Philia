import fs from "node:fs/promises"
import path from "node:path"
import YAML from "yaml"
import { makeLogger } from "#logger"
import { Manager } from "#project/manager"
import * as Project from "#project/project"
import type * as Common from "#project/project/common.js"

const dir = process.argv[process.argv[2] === "run" ? 3 : 2]
if (dir) process.chdir(dir)

const type = path.basename(path.dirname(process.cwd())).toLowerCase() as "impl" | "app"
const config = YAML.parse(await fs.readFile("config.yml", "utf8")) as Common.IConfig & {
  plugin?: string
}
const key = Project.resolveProjectKey(config) ?? config.name
if (!Project[type]?.[key]) await Project.refreshPlugins()
const info = Project.getPluginInfo(key)
const loader = Project[type]?.[key] ?? (info ? Project[type]?.[info.name] : undefined)
if (!loader) throw Error(`未找到 ${type}/${key} 对应的项目或插件实现`)
const ProjectClass = (await loader()).Project
const project = new ProjectClass(config) as Common.Project
if (!project.logger) {
  project.logger = makeLogger(config.name, config.logger?.level, config.logger?.inspect)
}
if (typeof project.verifyConfig === "function") {
  project.verifyConfig()
}
if (!project.manager) {
  project.manager = new Manager(project, config.manager)
}
if (project instanceof Project.RustBinaryProject) project.autoExitOnChildStop = true
await project.manager.start()
