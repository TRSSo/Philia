import type * as Philia from "#protocol/type"
import type * as OBv11 from "../type/index.js"
import { PhiliaToOBv11 } from "../convert/event.js"
import type { EventClientLike } from "../convert/message.js"

type API = Philia.API.API

/** Core bridge used by a OneBot application transport.
 *
 * The transport is deliberately kept outside this class: a WebSocket or HTTP
 * adapter can dispatch actions here and publish converted Philia events back
 * to the application without reusing the implementation-side action channel.
 */
export default class Bridge {
  readonly events: PhiliaToOBv11

  constructor(
    readonly api: API,
    private readonly client: EventClientLike,
  ) {
    this.events = new PhiliaToOBv11(client)
  }

  async dispatch(action: string, params: Record<string, unknown> = {}) {
    const id = (value: unknown) => String(value ?? "")
    switch (action) {
      case "get_login_info":
        return this.api.getSelfInfo()
      case "get_stranger_info":
        return this.api.getUserInfo({ id: id(params.user_id), refresh: Boolean(params.no_cache) })
      case "get_group_info":
        return this.api.getGroupInfo({ id: id(params.group_id), refresh: Boolean(params.no_cache) })
      case "get_group_member_info":
        return this.api.getGroupMemberInfo({
          id: id(params.group_id),
          uid: id(params.user_id),
          refresh: Boolean(params.no_cache),
        })
      case "get_friend_list":
        return this.api.getUserArray()
      case "get_group_list":
        return this.api.getGroupArray()
      case "get_group_member_list":
        return this.api.getGroupMemberArray({ id: id(params.group_id) })
      case "send_msg": {
        const scene = params.message_type === "group" ? "group" : "user"
        return this.api.sendMsg({ scene, id: id(params[scene === "group" ? "group_id" : "user_id"]), data: params.message as never })
      }
      case "delete_msg":
        return this.api.delMsg({ id: id(params.message_id) })
      case "get_msg":
        return this.api.getMsg({ id: id(params.message_id) })
      case "set_friend_add_request":
      case "set_group_add_request":
        return this.api.setRequest({
          id: id(params.flag),
          result: params.approve !== false,
          reason: typeof params.reason === "string" ? params.reason : undefined,
        })
      default:
        throw new Error(`Unsupported OneBot application action: ${action}`)
    }
  }

  publish(event: Philia.Event.Event): Promise<OBv11.Event.Event> {
    return this.events.convert(event)
  }
}
