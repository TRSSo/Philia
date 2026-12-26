import type { type as SocketType } from "#connect/common"
import { normalizeEvent } from "#protocol/common"
import type { Event } from "#protocol/type"
import type { Client } from "../app.js"
import { GroupMessage, PrivateMessage } from "../message/message.js"
import {
  emitBotOffline,
  emitGroupEssenceMessage,
  emitGroupFileUpload,
  emitGroupInfo,
  emitGroupMemberAdd,
  emitGroupMemberDel,
  emitGroupMemberInfo,
  emitGroupMessageReaction,
  emitGroupMessageRecall,
  emitGroupPoke,
  emitUserFileUpload,
  emitUserMessageReaction,
  emitUserMessageRecall,
  emitUserPoke,
} from "./notice.js"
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
      { type: "notice", scene: "bot_offline" },
      { type: "notice", scene: "user_message_recall" },
      { type: "notice", scene: "group_message_recall" },
      { type: "notice", scene: "user_poke" },
      { type: "notice", scene: "group_poke" },
      { type: "notice", scene: "user_file_upload" },
      { type: "notice", scene: "group_file_upload" },
      { type: "notice", scene: "group_essence_message_add" },
      { type: "notice", scene: "group_essence_message_del" },
      { type: "notice", scene: "group_member_add" },
      { type: "notice", scene: "group_member_del" },
      { type: "notice", scene: "user_message_reaction_add" },
      { type: "notice", scene: "user_message_reaction_del" },
      { type: "notice", scene: "group_message_reaction_add" },
      { type: "notice", scene: "group_message_reaction_del" },
      { type: "notice", scene: "group_info" },
      { type: "notice", scene: "group_member_info" },
    ] as const
  ).map(i => ({ ...i, handle: `${i.type}.${i.scene || ""}` }))
  constructor(public client: Client) {}

  private trackSeq(raw: Event.Event): boolean {
    if (typeof this.client.trackEventSeq === "function") {
      return this.client.trackEventSeq(raw)
    }
    return true
  }

  async "message.user"(raw: Event.UserMessage) {
    if (!this.trackSeq(raw)) return
    normalizeEvent(raw)
    const event: types.PrivateMessageEvent = await PrivateMessage.deserialize(this.client, raw)
    this.client.logger.info(`用户消息 [${event.nickname}(${event.user_id})] ${event.raw_message}`)
    this.client.em("message.private.friend", event)
  }

  async "message.group"(raw: Event.GroupMessage) {
    if (!this.trackSeq(raw)) return
    normalizeEvent(raw)
    const event: types.GroupMessageEvent = await GroupMessage.deserialize(this.client, raw)
    this.client.logger.info(
      `群消息 [${event.group_name}(${event.group_id}), ${event.nickname}(${event.user_id})] ${event.raw_message}`,
    )
    this.client.em("message.group.normal", event)
  }

  async "request.user_add"(raw: Event.UserRequest) {
    if (!this.trackSeq(raw)) return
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
    if (!this.trackSeq(raw)) return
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
    if (!this.trackSeq(raw)) return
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

  async "notice.bot_offline"(raw: Event.BotOffline) {
    if (!this.trackSeq(raw)) return
    emitBotOffline(this.client, raw)
  }

  async "notice.user_message_recall"(raw: Event.UserMessageRecall) {
    if (!this.trackSeq(raw)) return
    emitUserMessageRecall(this.client, raw)
  }

  async "notice.group_message_recall"(raw: Event.GroupMessageRecall) {
    if (!this.trackSeq(raw)) return
    emitGroupMessageRecall(this.client, raw)
  }

  async "notice.user_poke"(raw: Event.UserPoke) {
    if (!this.trackSeq(raw)) return
    emitUserPoke(this.client, raw)
  }

  async "notice.group_poke"(raw: Event.GroupPoke) {
    if (!this.trackSeq(raw)) return
    emitGroupPoke(this.client, raw)
  }

  async "notice.user_file_upload"(raw: Event.UserFileUpload) {
    if (!this.trackSeq(raw)) return
    emitUserFileUpload(this.client, raw)
  }

  async "notice.group_file_upload"(raw: Event.GroupFileUpload) {
    if (!this.trackSeq(raw)) return
    emitGroupFileUpload(this.client, raw)
  }

  async "notice.group_essence_message_add"(raw: Event.GroupEssenceMessage) {
    if (!this.trackSeq(raw)) return
    emitGroupEssenceMessage(this.client, raw, "add")
  }

  async "notice.group_essence_message_del"(raw: Event.GroupEssenceMessage) {
    if (!this.trackSeq(raw)) return
    emitGroupEssenceMessage(this.client, raw, "delete")
  }

  async "notice.group_member_add"(raw: Event.GroupMember) {
    if (!this.trackSeq(raw)) return
    emitGroupMemberAdd(this.client, raw)
  }

  async "notice.group_member_del"(raw: Event.GroupMember) {
    if (!this.trackSeq(raw)) return
    emitGroupMemberDel(this.client, raw)
  }

  async "notice.user_message_reaction_add"(raw: Event.UserMessageReaction) {
    if (!this.trackSeq(raw)) return
    emitUserMessageReaction(this.client, raw, true)
  }

  async "notice.user_message_reaction_del"(raw: Event.UserMessageReaction) {
    if (!this.trackSeq(raw)) return
    emitUserMessageReaction(this.client, raw, false)
  }

  async "notice.group_message_reaction_add"(raw: Event.GroupMessageReaction) {
    if (!this.trackSeq(raw)) return
    emitGroupMessageReaction(this.client, raw, true)
  }

  async "notice.group_message_reaction_del"(raw: Event.GroupMessageReaction) {
    if (!this.trackSeq(raw)) return
    emitGroupMessageReaction(this.client, raw, false)
  }

  async "notice.group_info"(raw: Event.GroupInfo) {
    if (!this.trackSeq(raw)) return
    emitGroupInfo(this.client, raw)
  }

  async "notice.group_member_info"(raw: Event.GroupMemberInfo) {
    if (!this.client.trackEventSeq(raw)) return
    emitGroupMemberInfo(this.client, raw)
  }
}
