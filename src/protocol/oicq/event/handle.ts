import type { type as SocketType } from "#connect/common"
import { normalizeEvent } from "#protocol/common"
import type { Event } from "#protocol/type"
import type { Client } from "../app.js"
import { GroupMessage, PrivateMessage } from "../message/message.js"
import type * as types from "./types.js"

export default class Handle implements SocketType.HandleMap {
  [key: string]: SocketType.HandleMap[string]
  static event = (
    [
      { type: "message", scene: "user" },
      { type: "message", scene: "group" },
      { type: "request", scene: "user_add" },
      { type: "request", scene: "group_add" },
      { type: "request", scene: "group_invite" },
      { type: "notice", scene: "user_message_recall" },
      { type: "notice", scene: "group_message_recall" },
      { type: "notice", scene: "user_poke" },
      { type: "notice", scene: "group_poke" },
      { type: "notice", scene: "group_member_add" },
      { type: "notice", scene: "group_member_del" },
    ] as const
  ).map(i => ({ ...i, handle: `${i.type}.${i.scene || ""}` }))
  constructor(public client: Client) {}

  async "message.user"(raw: Event.UserMessage) {
    normalizeEvent(raw)
    const event: types.PrivateMessageEvent = await PrivateMessage.deserialize(this.client, raw)
    this.client.logger.info(`用户消息 [${event.nickname}(${event.user_id})] ${event.raw_message}`)
    this.client.em("message.private.friend", event)
  }

  async "message.group"(raw: Event.GroupMessage) {
    normalizeEvent(raw)
    const event: types.GroupMessageEvent = await GroupMessage.deserialize(this.client, raw)
    this.client.logger.info(
      `群消息 [${event.group_name}(${event.group_id}), ${event.nickname}(${event.user_id})] ${event.raw_message}`,
    )
    this.client.em("message.group.normal", event)
  }

  async "request.user_add"(raw: Event.UserRequest) {
    normalizeEvent(raw)
    const event = {
      post_type: "request" as const,
      request_type: "friend" as const,
      sub_type: "add" as const,
      user_id: raw.user.id,
      nickname: raw.user.name,
      flag: raw.id,
      seq: Number(raw.raw?.seq ?? 0),
      time: raw.time,
      comment: raw.reason ?? "",
      source: "",
      age: 0,
      sex: 0,
      approve: (yes = true) =>
        this.client.api.setRequest({ id: raw.id, result: yes }).then(() => true),
    }
    this.client.em("request.friend.add", event)
  }

  async "request.group_add"(raw: Event.GroupRequest) {
    normalizeEvent(raw)
    const event = {
      post_type: "request" as const,
      request_type: "group" as const,
      sub_type: "add" as const,
      user_id: raw.user.id,
      nickname: raw.user.name,
      flag: raw.id,
      seq: Number(raw.raw?.seq ?? 0),
      time: raw.time,
      group_id: raw.group.id,
      group_name: raw.group.name,
      comment: raw.reason ?? "",
      tips: "",
      approve: (yes = true) =>
        this.client.api.setRequest({ id: raw.id, result: yes }).then(() => true),
    }
    this.client.em("request.group.add", event)
  }

  async "request.group_invite"(raw: Event.GroupRequest) {
    normalizeEvent(raw)
    const event = {
      post_type: "request" as const,
      request_type: "group" as const,
      sub_type: "invite" as const,
      user_id: raw.user.id,
      nickname: raw.user.name,
      flag: raw.id,
      seq: Number(raw.raw?.seq ?? 0),
      time: raw.time,
      group_id: raw.group.id,
      group_name: raw.group.name,
      role: "member" as const,
      approve: (yes = true) =>
        this.client.api.setRequest({ id: raw.id, result: yes }).then(() => true),
    }
    this.client.em("request.group.invite", event)
  }

  async "notice.user_message_recall"(raw: Event.UserMessageRecall) {
    normalizeEvent(raw)
    const event = {
      post_type: "notice" as const,
      notice_type: "friend" as const,
      sub_type: "recall" as const,
      user_id: raw.user.id,
      friend: this.client.pickFriend(raw.user.id),
      operator_id: raw.user.id,
      message_id: raw.message_id,
      seq: Number(raw.raw?.seq ?? 0),
      rand: Number(raw.raw?.rand ?? 0),
      time: raw.time,
    }
    this.client.em("notice.friend.recall", event)
  }

  async "notice.group_message_recall"(raw: Event.GroupMessageRecall) {
    normalizeEvent(raw)
    const event = {
      post_type: "notice" as const,
      notice_type: "group" as const,
      sub_type: "recall" as const,
      group_id: raw.group.id,
      group: this.client.pickGroup(raw.group.id),
      user_id: raw.target?.id ?? raw.user.id,
      operator_id: raw.user.id,
      message_id: raw.message_id,
      seq: Number(raw.raw?.seq ?? 0),
      rand: Number(raw.raw?.rand ?? 0),
      time: raw.time,
    }
    this.client.em("notice.group.recall", event)
  }

  async "notice.user_poke"(raw: Event.UserPoke) {
    normalizeEvent(raw)
    const event = {
      post_type: "notice" as const,
      notice_type: "friend" as const,
      sub_type: "poke" as const,
      user_id: raw.user.id,
      friend: this.client.pickFriend(raw.user.id),
      operator_id: raw.user.id,
      target_id: raw.user.id,
      action: String(raw.raw?.action ?? ""),
      suffix: String(raw.raw?.suffix ?? ""),
    }
    this.client.em("notice.friend.poke", event)
  }

  async "notice.group_poke"(raw: Event.GroupPoke) {
    normalizeEvent(raw)
    const target = raw.target ?? raw.user
    const event = {
      post_type: "notice" as const,
      notice_type: "group" as const,
      sub_type: "poke" as const,
      group_id: raw.group.id,
      group: this.client.pickGroup(raw.group.id),
      user_id: target.id,
      operator_id: raw.user.id,
      target_id: target.id,
      action: String(raw.raw?.action ?? ""),
      suffix: String(raw.raw?.suffix ?? ""),
    }
    this.client.em("notice.group.poke", event)
  }

  async "notice.group_member_add"(raw: Event.GroupMember) {
    normalizeEvent(raw)
    const event = {
      post_type: "notice" as const,
      notice_type: "group" as const,
      sub_type: "increase" as const,
      group_id: raw.group.id,
      group: this.client.pickGroup(raw.group.id),
      user_id: raw.user.id,
      nickname: raw.user.name,
    }
    this.client.em("notice.group.increase", event)
  }

  async "notice.group_member_del"(raw: Event.GroupMember) {
    normalizeEvent(raw)
    const event = {
      post_type: "notice" as const,
      notice_type: "group" as const,
      sub_type: "decrease" as const,
      group_id: raw.group.id,
      group: this.client.pickGroup(raw.group.id),
      user_id: raw.user.id,
      operator_id: raw.operator?.id ?? raw.user.id,
      dismiss: false,
    }
    this.client.em("notice.group.decrease", event)
  }
}
