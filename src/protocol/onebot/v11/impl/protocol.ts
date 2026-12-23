import type * as OBv11 from "../type/index.js"
import type Client from "./client.js"
import { EventConverter } from "./index.js"

export default class Protocol {
  event: EventConverter
  constructor(public client: Client) {
    this.event = new EventConverter(this.client)
  }

  handle(data: unknown) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      this.client.logger.warn("未知消息", data)
      return
    }
    if ("echo" in data) return this.echo(data as OBv11.API.Response)
    if ("post_type" in data) return this.post(data as OBv11.Event.Event)
    this.client.logger.warn("未知消息", data)
  }

  echo(data: OBv11.API.Response) {
    const cache = this.client.cache.get(data.echo)
    if (!cache) return
    if (data.retcode === 0 || data.retcode === 1) cache.resolve((data as OBv11.API.ResponseOK).data)
    else cache.reject(data)
  }

  async post(data: OBv11.Event.Event) {
    const event = await this.event.convert(data)
    if (event) return this.client.event_handle.handle(event)
  }
}
