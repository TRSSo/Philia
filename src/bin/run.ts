import fs from "node:fs/promises"
import path from "node:path"
import YAML from "yaml"
import * as Project from "#project/project"
import type * as Common from "#project/project/common.js"

const dir = process.argv[process.argv[2] === "run" ? 3 : 2]
if (dir) process.chdir(dir)

const type = path.basename(path.dirname(process.cwd())).toLowerCase() as "impl" | "app"
const config: Common.IConfig = YAML.parse(await fs.readFile("config.yml", "utf8"))
if (!Project[type]?.[config.name]) await Project.refreshPlugins()
const loader = Project[type]?.[config.name]
if (!loader) throw Error(`未找到 ${type}/${config.name} 对应的项目或插件实现`)
const project = new (await loader()).Project(config)
if (project instanceof Project.RustBinaryProject) project.autoExitOnChildStop = true
project.manager.start()
