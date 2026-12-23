import type * as Philia from "#protocol/type"
import type * as OBv11 from "../type/index.js"
import type Client from "./client.js"

interface Request {
  action: string
  params?: Record<string, unknown>
  echo?: unknown
}

/** OneBot v11 应用端 WebSocket 协议 */
export default class Protocol {
  constructor(public client: Client) {}

  handle(data: unknown) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      this.client.logger.warn("未知消息", data)
      return
    }
    if ("action" in data && typeof (data as Request).action === "string")
      return this.action(data as Request)
    this.client.logger.warn("未知消息", data)
  }

  async action(data: Request) {
    let response: Record<string, unknown>
    const isProtoProp = Object.hasOwn(Object.prototype, data.action)
    const handler = isProtoProp
      ? undefined
      : this.client.handle[data.action as keyof typeof this.client.handle]
    if (typeof handler !== "function") {
      const message = `不支持的 OneBot 应用端动作：${data.action}`
      response = {
        status: "failed",
        retcode: 1404,
        msg: message,
        wording: message,
        data: null,
        echo: data.echo,
      }
      this.client.ws.send(JSON.stringify(response))
      return
    }
    try {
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
    const output = this.client.event_handle.convert(event)
    this.client.ws.send(JSON.stringify(output))
    return output
  }

  post(data: OBv11.Event.Event) {
    this.client.logger.warn("应用端不接收 OneBot 事件", data)
  }
}
