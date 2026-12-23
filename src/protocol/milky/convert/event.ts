import { ulid } from "ulid"
import type * as Philia from "#protocol/type"
import { makeError } from "#util"
import type Impl from "../impl.js"
import type * as Milky from "../type/index.js"
import * as Common from "./common.js"
import * as Message from "./message.js"

/** 事件转换器 */
export default class Event {
  constructor(public impl: Impl) {}

  convert(event: Milky.Event.Event) {
    const handler = (this as unknown as Record<string, unknown>)[event.event_type]
    if (typeof handler === "function")
      return (handler as (event: never) => Promise<Philia.Event.Event>).call(this, event as never)
    throw makeError(`未知事件: ${event.event_type}`, { event })
  }

  async IncomingForwardedMessage(data: Milky.Struct.IncomingForwardedMessage) {
    const message = await new Message.MilkyToPhilia(
      this.impl,
      data as unknown as Milky.Struct.IncomingMessage,
    ).convert()
    const event: Philia.Message.Forward = {
      message: message.after,
      summary: message.summary,
      time: data.time,
      user: { name: data.sender_name ?? data.name, avatar: data.avatar_url },
    }
    return event
  }

  async IncomingMessage(data: Milky.Struct.IncomingMessage) {
    const message = await new Message.MilkyToPhilia(this.impl, data).convert()
    const event = {
      raw: data,
      id: Common.encodeMessageID(data.message_scene, data.peer_id, data.message_seq),
      type: "message",
      time: data.time,
      scene: "user",
      message: message.after,
      summary: message.summary,
    } as Philia.Event.Message

    switch (data.message_scene) {
      case "friend":
        event.user = this.impl.handle._convertUserInfo(data.friend)
        break
      case "group":
        event.scene = "group"
        event.user = this.impl.handle._convertGroupMemberInfo(data.group_member)
        event.group = this.impl.handle._convertGroupInfo(data.group)
        break
      case "temp":
        if (data.group) {
          event.user = await this.impl.handle.getGroupMemberInfo({
            id: String(data.group.group_id),
            uid: String(data.sender_id),
          })
          event.group = this.impl.handle._convertGroupInfo(data.group)
        } else {
          event.user = { id: String(data.sender_id), name: "未知" }
        }
    }
    return event
  }

  async message_receive(data: Milky.Event.MessageReceive) {
    return this.IncomingMessage(data.data)
  }

  async bot_offline(data: Milky.Event.BotOffline) {
    const event: Philia.Event.BotOffline = {
      raw: data,
      id: ulid(),
      type: "notice",
      scene: "bot_offline",
      time: data.time,
      user: await this.impl.handle.getSelfInfo(),
      reason: data.data.reason,
    }
    return event
  }

  async message_recall(data: Milky.Event.MessageRecall) {
    let event: Philia.Event.UserMessageRecall | Philia.Event.GroupMessageRecall
    const temp = {
      raw: data,
      id: ulid(),
      type: "notice" as const,
      time: data.time,
      message_id: Common.encodeMessageID(
        data.data.message_scene,
        data.data.peer_id,
        data.data.message_seq,
      ),
    }

    switch (data.data.message_scene) {
      case "temp":
      case "friend":
        event = {
          ...temp,
          scene: "user_message_recall",
          user: await this.impl.handle.getUserInfo({ id: String(data.data.peer_id) }),
        }
        if (data.data.peer_id === data.data.sender_id) event.is_self = true
        break
      case "group":
        event = {
          ...temp,
          scene: "group_message_recall",
          user: await this.impl.handle.getGroupMemberInfo({
            id: String(data.data.peer_id),
            uid: String(data.data.operator_id),
          }),
          group: await this.impl.handle.getGroupInfo({ id: String(data.data.peer_id) }),
        }
        if (data.data.operator_id !== data.data.sender_id)
          event.target = await this.impl.handle.getGroupMemberInfo({
            id: String(data.data.peer_id),
            uid: String(data.data.sender_id),
          })
        break
    }
    return event
  }

  async FriendRequest(data: Milky.Struct.FriendRequest) {
    const event: Philia.Event.UserRequest = {
      raw: data,
      id: Common.encodeRequestID(
        Common.RequestScene.Friend,
        data.request_id ?? data.initiator_uid ?? String(data.time),
      ),
      type: "request",
      time: data.time,
      scene: "user_add",
      user: await this.impl.handle.getUserInfo({ id: String(data.initiator_id) }),
      state: data.state,
      reason: data.comment,
    }
    return event
  }
  friend_request(data: Milky.Event.FriendRequest) {
    return this.FriendRequest(data.data)
  }

  async GroupRequest(data: Milky.Struct.GroupRequest) {
    const event: Philia.Event.GroupRequest = {
      raw: data,
      id: Common.encodeRequestID(Common.RequestScene.Group, data.request_id),
      type: "request",
      time: data.time,
      scene: "group_add",
      user: await this.impl.handle.getUserInfo({ id: String(data.initiator_id) }),
      group: await this.impl.handle.getGroupInfo({ id: String(data.group_id) }),
      state: data.state,
    }
    switch (data.request_type) {
      case "invite":
        event.user = await this.impl.handle.getGroupMemberInfo({
          id: String(data.group_id),
          uid: String(data.initiator_id),
        })
        event.target = await this.impl.handle.getUserInfo({ id: String(data.invitee_id) })
        break
      case "join":
        event.reason = data.comment
        break
    }
    return event
  }
  group_request(data: Milky.Event.GroupRequest) {
    return this.GroupRequest(data.data)
  }

  async GroupInvitation(data: Milky.Struct.GroupInvitation) {
    const event: Philia.Event.GroupRequest = {
      raw: data,
      id: Common.encodeRequestID(Common.RequestScene.GroupInvitation, data.request_id),
      type: "request",
      time: data.time,
      scene: "group_invite",
      user: await this.impl.handle.getUserInfo({ id: String(data.initiator_id) }),
      group: await this.impl.handle.getGroupInfo({ id: String(data.group_id) }),
      state: data.state,
    }
    return event
  }
  group_invitation(data: Milky.Event.GroupInvitation) {
    return this.GroupInvitation(data.data)
  }

  /** 兼容 Milky 1.3 的群通知联合类型 */
  async group_notification(data: Milky.Event.GroupNotification) {
    const notification = data.data
    if (notification.type === "join_request" || notification.type === "invited_join_request") {
      const group = await this.impl.handle.getGroupInfo({ id: String(notification.group_id) })
      const initiator = await this.impl.handle.getUserInfo({
        id: String(notification.initiator_id),
      })
      const invitation = notification.type === "invited_join_request"
      const event: Philia.Event.GroupRequest = {
        raw: data,
        id: Common.encodeRequestID(
          invitation ? Common.RequestScene.GroupInvitation : Common.RequestScene.Group,
          `${notification.group_id}:${notification.notification_seq}`,
        ),
        type: "request",
        time: data.time,
        scene: invitation ? "group_invite" : "group_add",
        user: initiator,
        group,
        state: notification.state,
      }
      if (notification.type === "join_request") event.reason = notification.comment
      if (notification.type === "invited_join_request" && notification.target_user_id)
        event.target = await this.impl.handle.getUserInfo({
          id: String(notification.target_user_id),
        })
      return event
    }
    // 其他通知已经有独立的 Milky 事件类型；保留原始数据，避免丢失扩展字段。
    return {
      raw: data,
      id: ulid(),
      type: "notice",
      scene: `milky_${notification.type}`,
      time: data.time,
      data: notification,
    } as unknown as Philia.Event.Event
  }

  async group_disband(data: Milky.Event.GroupDisband) {
    return {
      raw: data,
      id: ulid(),
      type: "notice",
      scene: "group_disband",
      time: data.time,
      data: data.data,
    } as unknown as Philia.Event.Event
  }

  async peer_pin_change(data: Milky.Event.PeerPinChange) {
    return {
      raw: data,
      id: ulid(),
      type: "notice",
      scene: "peer_pin_change",
      time: data.time,
      data: data.data,
    } as unknown as Philia.Event.Event
  }

  async friend_nudge(data: Milky.Event.FriendNudge) {
    const event: Philia.Event.UserPoke = {
      raw: data,
      id: ulid(),
      type: "notice",
      time: data.time,
      scene: "user_poke",
      user: await this.impl.handle.getUserInfo({ id: String(data.data.user_id) }),
    }
    if (data.data.is_self_send) event.is_self = true
    if (data.data.is_self_receive) event.is_self_target = true
    return event
  }

  async friend_file_upload(data: Milky.Event.FriendFileUpload) {
    const event: Philia.Event.UserFileUpload = {
      raw: data,
      id: ulid(),
      type: "notice",
      time: data.time,
      scene: "user_file_upload",
      user: await this.impl.handle.getUserInfo({ id: String(data.data.user_id) }),
      file: {
        type: "file",
        name: data.data.file_name,
        size: data.data.file_size,
        data: "id",
        id: Common.encodeFileID(Common.FileScene.Private, data.data.file_id, data.data.user_id),
      },
    }
    if (data.data.is_self) event.is_self = true
    return event
  }

  async group_admin_change(data: Milky.Event.GroupAdminChange) {
    const user = data.data.operator_id
      ? await this.impl.handle.getGroupMemberInfo({
          id: String(data.data.group_id),
          uid: String(data.data.operator_id),
        })
      : (await this.impl.handle.getGroupMemberArray({ id: String(data.data.group_id) })).find(
          i => i.role === "owner",
        )!
    const event: Philia.Event.GroupMemberInfo = {
      raw: data,
      id: ulid(),
      type: "notice",
      time: data.time,
      scene: "group_member_info",
      user,
      target: await this.impl.handle.getGroupMemberInfo({
        id: String(data.data.group_id),
        uid: String(data.data.user_id),
      }),
      group: await this.impl.handle.getGroupInfo({ id: String(data.data.group_id) }),
      change: { role: data.data.is_set ? "admin" : "member" },
    }
    return event
  }

  async group_essence_message_change(data: Milky.Event.GroupEssenceMessageChange) {
    const message = await this.impl.handle.getMsg({
      id: Common.encodeMessageID("group", data.data.group_id, data.data.message_seq),
    })
    const event: Philia.Event.GroupEssenceMessage = {
      raw: data,
      id: ulid(),
      type: "notice",
      time: data.time,
      scene: `group_essence_message_${data.data.is_set ? "add" : "del"}`,
      user: message.user as Philia.Contact.GroupMember,
      group: await this.impl.handle.getGroupInfo({ id: String(data.data.group_id) }),
      message_id: message.id,
    }
    return event
  }

  async group_member_increase(data: Milky.Event.GroupMemberIncrease) {
    const event: Philia.Event.GroupMember = {
      raw: data,
      id: ulid(),
      type: "notice",
      time: data.time,
      scene: "group_member_add",
      user: await this.impl.handle.getGroupMemberInfo({
        id: String(data.data.group_id),
        uid: String(data.data.user_id),
      }),
      group: await this.impl.handle.getGroupInfo({ id: String(data.data.group_id) }),
    }
    if (data.data.operator_id)
      event.operator = await this.impl.handle.getGroupMemberInfo({
        id: String(data.data.group_id),
        uid: String(data.data.operator_id),
      })
    if (data.data.invitor_id)
      event.invitor = await this.impl.handle.getGroupMemberInfo({
        id: String(data.data.group_id),
        uid: String(data.data.invitor_id),
      })
    return event
  }

  async group_member_decrease(data: Milky.Event.GroupMemberDecrease) {
    const event: Philia.Event.GroupMember = {
      raw: data,
      id: ulid(),
      type: "notice",
      time: data.time,
      scene: "group_member_del",
      user: await this.impl.handle.getGroupMemberInfo({
        id: String(data.data.group_id),
        uid: String(data.data.user_id),
      }),
      group: await this.impl.handle.getGroupInfo({ id: String(data.data.group_id) }),
    }
    if (data.data.operator_id)
      event.operator = await this.impl.handle.getGroupMemberInfo({
        id: String(data.data.group_id),
        uid: String(data.data.operator_id),
      })
    return event
  }

  async group_name_change(data: Milky.Event.GroupNameChange) {
    const event: Philia.Event.GroupInfo = {
      raw: data,
      id: ulid(),
      type: "notice",
      time: data.time,
      scene: "group_info",
      user: await this.impl.handle.getGroupMemberInfo({
        id: String(data.data.group_id),
        uid: String(data.data.operator_id),
      }),
      group: await this.impl.handle.getGroupInfo({ id: String(data.data.group_id) }),
      change: { name: data.data.new_group_name ?? data.data.name },
    }
    return event
  }

  async group_message_reaction(data: Milky.Event.GroupMessageReaction) {
    const event: Philia.Event.GroupMessageReaction = {
      raw: data,
      id: ulid(),
      type: "notice",
      time: data.time,
      scene: `group_message_reaction_${data.data.is_add === false ? "del" : "add"}`,
      user: await this.impl.handle.getGroupMemberInfo({
        id: String(data.data.group_id),
        uid: String(data.data.user_id),
      }),
      group: await this.impl.handle.getGroupInfo({ id: String(data.data.group_id) }),
      message_id: Common.encodeMessageID("group", data.data.group_id, data.data.message_seq),
      data: { type: "face", id: data.data.face_id },
    }
    return event
  }

  async group_mute(data: Milky.Event.GroupMute) {
    const event: Philia.Event.GroupMemberInfo = {
      raw: data,
      id: ulid(),
      type: "notice",
      time: data.time,
      scene: "group_member_info",
      user: await this.impl.handle.getGroupMemberInfo({
        id: String(data.data.group_id),
        uid: String(data.data.operator_id),
      }),
      target: await this.impl.handle.getGroupMemberInfo({
        id: String(data.data.group_id),
        uid: String(data.data.user_id),
      }),
      group: await this.impl.handle.getGroupInfo({ id: String(data.data.group_id) }),
      change: { mute_time: data.data.duration },
    }
    return event
  }

  async group_whole_mute(data: Milky.Event.GroupWholeMute) {
    const event: Philia.Event.GroupInfo = {
      raw: data,
      id: ulid(),
      type: "notice",
      time: data.time,
      scene: "group_info",
      user: await this.impl.handle.getGroupMemberInfo({
        id: String(data.data.group_id),
        uid: String(data.data.operator_id),
      }),
      group: await this.impl.handle.getGroupInfo({ id: String(data.data.group_id) }),
      change: { whole_mute: data.data.is_mute },
    }
    return event
  }

  async group_nudge(data: Milky.Event.GroupNudge) {
    const event: Philia.Event.GroupPoke = {
      raw: data,
      id: ulid(),
      type: "notice",
      time: data.time,
      scene: "group_poke",
      user: await this.impl.handle.getGroupMemberInfo({
        id: String(data.data.group_id),
        uid: String(data.data.sender_id),
      }),
      group: await this.impl.handle.getGroupInfo({ id: String(data.data.group_id) }),
    }
    if (data.data.sender_id !== data.data.receiver_id)
      event.target = await this.impl.handle.getGroupMemberInfo({
        id: String(data.data.group_id),
        uid: String(data.data.receiver_id),
      })
    return event
  }

  async group_file_upload(data: Milky.Event.GroupFileUpload) {
    const event: Philia.Event.GroupFileUpload = {
      raw: data,
      id: ulid(),
      type: "notice",
      time: data.time,
      scene: "group_file_upload",
      user: await this.impl.handle.getGroupMemberInfo({
        id: String(data.data.group_id),
        uid: String(data.data.user_id),
      }),
      group: await this.impl.handle.getGroupInfo({ id: String(data.data.group_id) }),
      file: {
        type: "file",
        name: data.data.file_name,
        size: data.data.file_size,
        data: "id",
        id: Common.encodeFileID(Common.FileScene.Group, data.data.file_id, data.data.group_id),
      },
    }
    return event
  }
}
