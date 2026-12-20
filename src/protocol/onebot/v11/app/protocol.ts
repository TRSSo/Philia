import type * as Philia from "#protocol/type"
import type * as OBv11 from "../type/index.js"
import type Client from "./client.js"

interface Request {
  action: string
  params?: Record<string, unknown>
  echo?: unknown
}

/** OneBot v11 application-side WebSocket protocol. */
export default class Protocol {
  constructor(public client: Client) {}

  handle(data: object) {
    if ("action" in data) return this.action(data as Request)
    this.client.logger.warn("未知消息", data)
  }

  async action(data: Request) {
    let response: Record<string, unknown>
    try {
      const handler = this.client.handle[data.action as keyof typeof this.client.handle]
      if (typeof handler !== "function")
        throw new Error(`Unsupported OneBot application action: ${data.action}`)
      const result = await (handler as (params?: Record<string, unknown>) => unknown).call(
        this.client.handle,
        data.params,
      )
      response = { status: "ok", retcode: 0, data: result, echo: data.echo }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      response = {
        status: "failed",
        retcode: 1400,
        msg: message,
        wording: message,
        data: null,
        echo: data.echo,
      }
    }
    this.client.ws.send(JSON.stringify(response))
  }

  publish(event: Philia.Event.Event) {
    const output = this.client.handle.events.convert(event)
    this.client.ws.send(JSON.stringify(output))
    return output
  }

  post(data: OBv11.Event.Event) {
    this.client.logger.warn("应用端不接收 OneBot 事件", data)
  }
}
