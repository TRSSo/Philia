import fs from "node:fs/promises"
import path from "node:path"
import { getLogger } from "#logger"

export interface SystemdUnitOptions {
  name?: string
  description?: string
  workingDirectory?: string
  execStart?: string
  user?: string
  env?: Record<string, string>
}

export function generateSystemdUnit(options: SystemdUnitOptions = {}): string {
  const description = options.description ?? "Philia Universal Chat Interface Service"
  const workingDirectory = path.resolve(options.workingDirectory ?? process.cwd())
  const execStart =
    options.execStart ??
    `${process.execPath} ${path.join(workingDirectory, "lib", "main.js")} webui --port 2530`
  const envLines = Object.entries(options.env ?? { NODE_ENV: "production" }).map(
    ([key, value]) => `Environment=${key}=${value}`,
  )
  const lines = [
    "[Unit]",
    `Description=${description}`,
    "After=network-online.target",
    "Wants=network-online.target",
    "",
    "[Service]",
    "Type=simple",
    ...(options.user ? [`User=${options.user}`] : []),
    `WorkingDirectory=${workingDirectory}`,
    ...envLines,
    `ExecStart=${execStart}`,
    "Restart=always",
    "RestartSec=5",
    "StandardOutput=journal",
    "StandardError=journal",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    "",
  ]
  return lines.join("\n")
}

export async function runServiceCli(args: string[] = process.argv.slice(3)) {
  const logger = getLogger("service")
  const sub = args[0]
  if (sub !== "systemd") {
    logger.error(
      "用法: node . service systemd [--write] [--out <file>] [--name <service>] [--host <host>] [--port <port>] [--project <projectDir>] [--cwd <dir>]",
    )
    process.exitCode = 1
    return
  }

  const shouldWrite = args.includes("--write")
  const readFlag = (flag: string) => {
    const idx = args.indexOf(flag)
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : undefined
  }
  const name = readFlag("--name") ?? "philia"
  const host = readFlag("--host") ?? "127.0.0.1"
  const port = readFlag("--port") ?? "2530"
  const projectDir = readFlag("--project")
  const outPath = readFlag("--out") ?? path.join(process.cwd(), `${name}.service`)
  const workingDirectory = readFlag("--cwd") ?? process.cwd()
  const mainScript = path.join(path.resolve(workingDirectory), "lib", "main.js")
  const execStart = projectDir
    ? `${process.execPath} ${mainScript} run ${path.resolve(workingDirectory, projectDir)}`
    : `${process.execPath} ${mainScript} webui --host ${host} --port ${port}`

  const unit = generateSystemdUnit({
    name,
    workingDirectory,
    execStart,
  })

  if (shouldWrite) {
    await fs.mkdir(path.dirname(outPath), { recursive: true })
    await fs.writeFile(outPath, unit, "utf8")
    logger.info(`已写入 systemd 服务文件: ${outPath}`)
    return outPath
  }

  process.stdout.write(unit)
  return unit
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join("bin", "service.js"))
if (isEntrypoint || process.argv[2] === "service") {
  void runServiceCli()
}
