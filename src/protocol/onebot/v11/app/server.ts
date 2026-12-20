import type { WebSocket } from "ws"
import type * as Philia from "#protocol/type"
import type { APIConverter } from "./api.js"

interface Request {
  action: string
  params?: Record<string, unknown>
  echo?: unknown
}

type Bridge = APIConverter | (() => APIConverter)

/** Minimal JSON WebSocket transport for the OneBot application side. */
export default class Server {
  constructor(readonly bridge: Bridge) {}

  private getBridge() {
    return typeof this.bridge === "function" ? this.bridge() : this.bridge
  }

  attach(ws: WebSocket) {
    ws.on("message", data => this.message(ws, data.toString()))
    return ws
  }

  async message(ws: WebSocket, input: string) {
    let request: Request | undefined
    try {
      request = JSON.parse(input) as Request
      if (!request.action) throw new Error("missing action")
      const bridge = this.getBridge()
      const handler = bridge[request.action as keyof APIConverter]
      if (typeof handler !== "function")
        throw new Error(`Unsupported OneBot application action: ${request.action}`)
      const data = await (handler as (params?: Record<string, unknown>) => unknown).call(bridge, request.params)
      ws.send(JSON.stringify({ status: "ok", retcode: 0, data, echo: request.echo }))
    } catch (error) {
      ws.send(
        JSON.stringify({
          status: "failed",
          retcode: 1400,
          msg: error instanceof Error ? error.message : String(error),
          wording: error instanceof Error ? error.message : String(error),
          data: null,
          echo: request?.echo,
        }),
      )
    }
  }

  async publish(ws: WebSocket, event: Philia.Event.Event) {
    ws.send(JSON.stringify(await this.getBridge().publish(event)))
  }
}
