import type { WebSocket } from "ws"
import type * as Philia from "#protocol/type"
import type { APIConverter } from "./api.js"

interface Request {
  action: string
  params?: Record<string, unknown>
  echo?: unknown
}

/** Minimal JSON WebSocket transport for the OneBot application side. */
export default class Server {
  constructor(readonly bridge: APIConverter) {}

  attach(ws: WebSocket) {
    ws.on("message", data => this.message(ws, data.toString()))
    return ws
  }

  async message(ws: WebSocket, input: string) {
    let request: Request | undefined
    try {
      request = JSON.parse(input) as Request
      if (!request.action) throw new Error("missing action")
      const data = await this.bridge.dispatch(request.action, request.params)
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
    ws.send(JSON.stringify(await this.bridge.publish(event)))
  }
}
