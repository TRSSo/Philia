import type * as Philia from "#protocol/type"
import { isJsonBuffer } from "#util"
import type * as OBv11 from "../type/index.js"
import type Client from "./client.js"
import { OBv11toPhilia } from "./message.js"

type IAPI = OBv11.API.IAPI

/** 将应用端 OneBot 动作转换为实现端 Philia API 调用 */
export class APIConverter implements OBv11.API.API {
  constructor(readonly client: Client) {}

  private unsupported(action: string): never {
    throw new Error(`不支持的 OneBot 应用端动作：${action}`)
  }

  async get_version_info() {
    const version = await this.client.api.getVersion()
    return {
      app_name: version.proto.id,
      app_version: version.proto.version,
      app_full_name: version.proto.name,
      protocol_version: "11",
    }
  }

  async get_login_info() {
    const self = await this.client.api.getSelfInfo()
    return {
      user_id: Number(self.id) || 0,
      nickname: self.name,
      ...(typeof self.avatar === "string" ? { avatar: self.avatar } : {}),
    }
  }

  async set_qq_profile({ nickname, personal_note }: IAPI["set_qq_profile"]["request"]) {
    await this.client.api.setSelfInfo({
      data: { name: nickname, personal_note },
    })
  }

  async set_qq_avatar({ file }: IAPI["set_qq_avatar"]["request"]) {
    await this.client.api.setSelfInfo({ data: { avatar: file } })
  }

  async get_stranger_info({ user_id, no_cache }: IAPI["get_stranger_info"]["request"]) {
    return this.user(await this.client.api.getUserInfo({ id: String(user_id), refresh: no_cache }))
  }

  async get_group_info({ group_id, no_cache }: IAPI["get_group_info"]["request"]) {
    return this.group(
      await this.client.api.getGroupInfo({ id: String(group_id), refresh: no_cache }),
    )
  }

  async get_group_member_info({
    group_id,
    user_id,
    no_cache,
  }: IAPI["get_group_member_info"]["request"]) {
    const member = await this.client.api.getGroupMemberInfo({
      id: String(group_id),
      uid: String(user_id),
      refresh: no_cache,
    })
    return { ...this.member(member), group_id }
  }

  async set_friend_remark({ user_id, remark }: IAPI["set_friend_remark"]["request"]) {
    await this.client.api.setInfo({
      scene: "user",
      id: String(user_id),
      data: { remark },
    })
  }

  async set_group_name({ group_id, group_name }: IAPI["set_group_name"]["request"]) {
    await this.client.api.setInfo({
      scene: "group",
      id: String(group_id),
      data: { name: group_name },
    })
  }

  async set_group_portrait({ group_id, file }: IAPI["set_group_portrait"]["request"]) {
    await this.client.api.setInfo({
      scene: "group",
      id: String(group_id),
      data: { avatar: file },
    })
  }

  async set_group_remark({ group_id, remark }: IAPI["set_group_remark"]["request"]) {
    await this.client.api.setInfo({
      scene: "group",
      id: String(group_id),
      data: { remark },
    })
  }

  async set_group_whole_ban({ group_id, enable }: IAPI["set_group_whole_ban"]["request"]) {
    await this.client.api.setInfo({
      scene: "group",
      id: String(group_id),
      data: { whole_mute: enable !== false },
    })
  }

  async set_group_card({ group_id, user_id, card }: IAPI["set_group_card"]["request"]) {
    await this.client.api.setGroupMemberInfo({
      id: String(group_id),
      uid: String(user_id),
      data: { card },
    })
  }

  async set_group_admin({ group_id, user_id, enable }: IAPI["set_group_admin"]["request"]) {
    await this.client.api.setGroupMemberInfo({
      id: String(group_id),
      uid: String(user_id),
      data: { role: enable ? "admin" : "member" },
    })
  }

  async set_group_special_title({
    group_id,
    user_id,
    special_title,
  }: IAPI["set_group_special_title"]["request"]) {
    await this.client.api.setGroupMemberInfo({
      id: String(group_id),
      uid: String(user_id),
      data: { title: special_title },
    })
  }

  async set_group_ban({ group_id, user_id, duration }: IAPI["set_group_ban"]["request"]) {
    await this.client.api.setGroupMemberInfo({
      id: String(group_id),
      uid: String(user_id),
      data: { mute_time: duration },
    })
  }

  async delete_friend({ user_id }: IAPI["delete_friend"]["request"]) {
    await this.client.api.delUser({ id: String(user_id) })
  }

  async set_group_leave({ group_id, is_dismiss }: IAPI["set_group_leave"]["request"]) {
    await this.client.api.delGroup({ id: String(group_id), dismiss: is_dismiss })
  }

  async set_group_kick({
    group_id,
    user_id,
    reject_add_request,
  }: IAPI["set_group_kick"]["request"]) {
    await this.client.api.delGroupMember({
      id: String(group_id),
      uid: String(user_id),
      block: reject_add_request,
    })
  }

  async send_private_msg({
    user_id,
    message,
  }: {
    user_id: number
    message: OBv11.Message.Message
  }) {
    return this.send_msg({ user_id, message })
  }

  async send_group_msg({
    group_id,
    message,
  }: {
    group_id: number
    message: OBv11.Message.Message
  }) {
    return this.send_msg({ group_id, message })
  }

  async send_msg({
    message_type,
    group_id,
    user_id,
    message,
  }: Omit<IAPI["send_msg"]["request"], "message"> & {
    message: OBv11.Message.Message
    message_type?: "private" | "group"
  }) {
    const scene =
      message_type === "group" || (message_type !== "private" && group_id !== undefined)
        ? "group"
        : "user"
    const id = scene === "group" ? group_id : user_id
    if (id === undefined) throw new Error("send_msg 需要 user_id 或 group_id")
    const result = await this.client.api.sendMsg({
      scene,
      id: String(id),
      data: new OBv11toPhilia(message).convert().after,
    })
    return { message_id: Number(result.id) || 0 }
  }

  send_group_forward_msg(_data: IAPI["send_group_forward_msg"]["request"]) {
    return this.unsupported("send_group_forward_msg")
  }
  send_private_forward_msg(_data: IAPI["send_private_forward_msg"]["request"]) {
    return this.unsupported("send_private_forward_msg")
  }

  async get_msg({ message_id }: IAPI["get_msg"]["request"]) {
    return this.client.event_handle.convert(
      await this.client.api.getMsg({ id: String(message_id) }),
    ) as IAPI["get_msg"]["response"]
  }

  async delete_msg({ message_id }: IAPI["delete_msg"]["request"]) {
    await this.client.api.delMsg({ id: String(message_id) })
  }

  get_forward_msg(_data: IAPI["get_forward_msg"]["request"]) {
    return this.unsupported("get_forward_msg")
  }

  async get_friend_list() {
    return Promise.all((await this.client.api.getUserArray()).map(user => this.user(user)))
  }

  async get_group_list() {
    return Promise.all((await this.client.api.getGroupArray()).map(group => this.group(group)))
  }

  async get_group_member_list({ group_id }: IAPI["get_group_member_list"]["request"]) {
    return Promise.all(
      (await this.client.api.getGroupMemberArray({ id: String(group_id) })).map(member => ({
        ...this.member(member),
        group_id,
      })),
    )
  }

  async set_friend_add_request({
    flag,
    approve,
    remark,
  }: IAPI["set_friend_add_request"]["request"]) {
    await this.client.api.setRequest({
      id: flag,
      result: approve !== false,
      reason: remark,
    })
  }

  async set_group_add_request({ flag, approve, reason }: IAPI["set_group_add_request"]["request"]) {
    await this.client.api.setRequest({
      id: flag,
      result: approve !== false,
      reason,
    })
  }

  download_file(_data: IAPI["download_file"]["request"]) {
    return this.unsupported("download_file")
  }

  async get_file({ file, file_id }: IAPI["get_file"]["request"]) {
    const result = await this.client.api.getFile({ id: String(file_id ?? file) })
    const binary: unknown = result.binary
    const base64 = Buffer.isBuffer(binary)
      ? binary.toString("base64")
      : binary instanceof Uint8Array
        ? Buffer.from(binary).toString("base64")
        : isJsonBuffer(binary)
          ? Buffer.from(binary.data).toString("base64")
          : typeof binary === "string"
            ? binary.replace(/^base64:\/\//, "")
            : undefined
    return {
      ...(result.id ? { file: result.id } : {}),
      ...(result.url ? { url: result.url } : {}),
      ...(result.size === undefined ? {} : { file_size: result.size }),
      ...(result.name ? { file_name: result.name } : {}),
      ...(base64 !== undefined ? { base64 } : {}),
    }
  }

  async clean_cache() {
    await this.client.api.clearCache()
  }

  async get_friend_msg_history({
    user_id,
    message_seq,
    count,
  }: IAPI["get_friend_msg_history"]["request"]) {
    const messages = await this.client.api.getChatHistory({
      type: message_seq === undefined ? "user" : "message",
      id: String(message_seq ?? user_id),
      count,
    })
    return {
      messages: messages.map(
        event => this.client.event_handle.convert(event) as OBv11.Event.Message,
      ),
    }
  }

  async get_group_msg_history({
    group_id,
    message_seq,
    count,
  }: IAPI["get_group_msg_history"]["request"]) {
    const messages = await this.client.api.getChatHistory({
      type: message_seq === undefined ? "group" : "message",
      id: String(message_seq ?? group_id),
      count,
    })
    return {
      messages: messages.map(
        event => this.client.event_handle.convert(event) as OBv11.Event.Message,
      ),
    }
  }
  private async uploadFile(scene: "user" | "group", id: number, file: string, name: string) {
    const data = file.startsWith("base64://")
      ? { type: "file" as const, data: "binary" as const, binary: file.slice(9), name }
      : file.startsWith("http://") || file.startsWith("https://")
        ? { type: "file" as const, data: "url" as const, url: file, name }
        : /^(?:[a-zA-Z]:[\\/]|[\\/]{1,2}|file:\/\/)/.test(file)
          ? {
              type: "file" as const,
              data: "path" as const,
              path: file.replace(/^file:\/\//, ""),
              name,
            }
          : { type: "file" as const, data: "id" as const, id: file, name }
    if (!this.client.api._sendFile) throw new Error("Philia 实现端不支持文件上传")
    await this.client.api._sendFile({ scene, id: String(id), data })
  }

  async upload_private_file({ user_id, file, name }: IAPI["upload_private_file"]["request"]) {
    await this.uploadFile("user", user_id, file, name)
  }

  async upload_group_file({ group_id, file, name }: IAPI["upload_group_file"]["request"]) {
    await this.uploadFile("group", group_id, file, name)
  }

  private user(user: Philia.Contact.User): IAPI["get_stranger_info"]["response"] {
    return {
      user_id: Number(user.id) || 0,
      nickname: user.name,
      ...(typeof user.avatar === "string" ? { avatar: user.avatar } : {}),
      ...(user.remark === undefined ? {} : { remark: user.remark }),
      sex: "unknown",
      age: 0,
      qid: "",
      level: 0,
      login_days: 0,
    }
  }

  private group(group: Philia.Contact.Group): IAPI["get_group_info"]["response"] {
    return {
      group_id: Number(group.id) || 0,
      group_name: group.name,
      avatar: group.avatar,
      group_memo: group.remark || "",
      group_create_time: 0,
      group_level: 0,
      member_count: 0,
      max_member_count: 0,
    }
  }

  private member(member: Philia.Contact.GroupMember): IAPI["get_group_member_info"]["response"] {
    return {
      group_id: 0,
      user_id: Number(member.id) || 0,
      nickname: member.name,
      ...(typeof member.avatar === "string" ? { avatar: member.avatar } : {}),
      card: member.card,
      sex: "unknown",
      age: 0,
      join_time: 0,
      last_sent_time: 0,
      level: 0,
      role: member.role || "member",
      unfriendly: false,
      title: member.title || "",
      title_expire_time: 0,
      card_changeable: true,
      shut_up_timestamp: member.mute_time || 0,
    }
  }
}
