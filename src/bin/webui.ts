import { getLogger } from "#logger"
import { launchWebUi } from "#project/webui.js"

const logger = getLogger("WEBUI")
const args = process.argv.slice(process.argv[2] === "webui" ? 3 : 2)

let host: string | undefined
let port: number | undefined
let token: string | undefined

for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if ((arg === "--host" || arg === "-H") && args[i + 1]) {
    host = args[++i]
  } else if ((arg === "--port" || arg === "-p") && args[i + 1]) {
    port = Number(args[++i])
  } else if (arg === "--token" && args[i + 1]) {
    token = args[++i]
  }
}

try {
  const handle = await launchWebUi({ host, port, token })
  logger.info(`Philia WebUI 已启动: ${handle.loginUrl ?? handle.url}`)
} catch (err) {
  logger.error((err as Error)?.message ?? err)
  process.exitCode = 1
}
