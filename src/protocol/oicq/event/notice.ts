import { normalizeEvent } from "#protocol/common"
import type { Event } from "#protocol/type"
import type { Client } from "../app.js"

export const NOTICE_SCENES = [
  "bot_offline",
  "user_message_recall",
  "group_message_recall",
  "user_poke",
  "group_poke",
  "user_file_upload",
  "group_file_upload",
  "group_essence_message_add",
  "group_essence_message_del",
  "group_member_add",
  "group_member_del",
  "user_message_reaction_add",
  "user_message_reaction_del",
  "group_message_reaction_add",
  "group_message_reaction_del",
  "group_info",
  "group_member_info",
] as const

export type NoticeScene = (typeof NOTICE_SCENES)[number]

const KICKOFF_REASON_RE =
  /下线|踢|异地|其他设备|密码|冻结|封禁|安全|风控|限制|登录失效|kick|kickoff|kicked|frozen|banned|password|security|restrict/i

export function emitBotOffline(client: Client, raw: Event.BotOffline) {
  normalizeEvent(raw)
  const extra = raw as Event.BotOffline & { tag?: string; message?: string }
  const message = raw.reason || extra.message || "连接断开"
  const probe = `${raw.reason ?? ""} ${extra.tag ?? ""} ${extra.message ?? ""}`.trim()
  const subType = KICKOFF_REASON_RE.test(probe) ? "kickoff" : "network"
  const event = {
    post_type: "system" as const,
    system_type: "offline" as const,
    sub_type: subType,
    user_id: raw.user?.id ?? client.uin,
    message,
    reason: raw.reason,
    ...(extra.tag !== undefined ? { tag: extra.tag } : {}),
    time: raw.time,
  }
  client.em(`system.offline.${subType}`, event)
}

export function emitUserMessageRecall(client: Client, raw: Event.UserMessageRecall) {
  normalizeEvent(raw)
  const event = {
    post_type: "notice" as const,
    notice_type: "friend" as const,
    sub_type: "recall" as const,
    user_id: raw.user.id,
    friend: client.pickFriend(raw.user.id),
    operator_id: raw.is_self ? client.uin : raw.user.id,
    message_id: raw.message_id,
    seq: Number(raw.raw?.seq ?? 0),
    rand: Number(raw.raw?.rand ?? 0),
    time: raw.time,
  }
  client.em("notice.friend.recall", event)
}

export function emitGroupMessageRecall(client: Client, raw: Event.GroupMessageRecall) {
  normalizeEvent(raw)
  const event = {
    post_type: "notice" as const,
    notice_type: "group" as const,
    sub_type: "recall" as const,
    group_id: raw.group.id,
    group: client.pickGroup(raw.group.id),
    user_id: raw.target?.id ?? raw.user.id,
    operator_id: raw.user.id,
    message_id: raw.message_id,
    seq: Number(raw.raw?.seq ?? 0),
    rand: Number(raw.raw?.rand ?? 0),
    time: raw.time,
  }
  client.em("notice.group.recall", event)
}

export function emitUserPoke(client: Client, raw: Event.UserPoke) {
  normalizeEvent(raw)
  const event = {
    post_type: "notice" as const,
    notice_type: "friend" as const,
    sub_type: "poke" as const,
    user_id: raw.user.id,
    friend: client.pickFriend(raw.user.id),
    operator_id: raw.is_self ? client.uin : raw.user.id,
    target_id: raw.is_self_target ? client.uin : raw.user.id,
    action: String(raw.raw?.action ?? ""),
    suffix: String(raw.raw?.suffix ?? ""),
  }
  client.em("notice.friend.poke", event)
}

export function emitGroupPoke(client: Client, raw: Event.GroupPoke) {
  normalizeEvent(raw)
  const target = raw.target ?? raw.user
  const event = {
    post_type: "notice" as const,
    notice_type: "group" as const,
    sub_type: "poke" as const,
    group_id: raw.group.id,
    group: client.pickGroup(raw.group.id),
    user_id: target.id,
    operator_id: raw.user.id,
    target_id: target.id,
    action: String(raw.raw?.action ?? ""),
    suffix: String(raw.raw?.suffix ?? ""),
  }
  client.em("notice.group.poke", event)
}

function mapFileMeta(file: Event.GroupFileUpload["file"] | Event.UserFileUpload["file"]) {
  return {
    id: file.id ?? "",
    fid: file.id ?? "",
    name: file.name ?? "",
    size: file.size ?? 0,
    url: file.url,
    busid: Number(file.raw?.busid ?? 0),
  }
}

export function emitUserFileUpload(client: Client, raw: Event.UserFileUpload) {
  normalizeEvent(raw)
  const event = {
    post_type: "notice" as const,
    notice_type: "friend" as const,
    sub_type: "file_upload" as const,
    user_id: raw.user.id,
    friend: client.pickFriend(raw.user.id),
    is_self: Boolean(raw.is_self),
    file: mapFileMeta(raw.file),
    time: raw.time,
  }
  client.em("notice.friend.file_upload", event)
}

export function emitGroupFileUpload(client: Client, raw: Event.GroupFileUpload) {
  normalizeEvent(raw)
  const event = {
    post_type: "notice" as const,
    notice_type: "group" as const,
    sub_type: "file_upload" as const,
    group_id: raw.group.id,
    group: client.pickGroup(raw.group.id),
    user_id: raw.user.id,
    file: mapFileMeta(raw.file),
    time: raw.time,
  }
  client.em("notice.group.file_upload", event)
}

export function emitGroupEssenceMessage(
  client: Client,
  raw: Event.GroupEssenceMessage,
  subType: "add" | "delete",
) {
  normalizeEvent(raw)
  const event = {
    post_type: "notice" as const,
    notice_type: "group" as const,
    sub_type: "essence" as const,
    action: subType,
    group_id: raw.group.id,
    group: client.pickGroup(raw.group.id),
    user_id: raw.user.id,
    operator_id: raw.user.id,
    message_id: raw.message_id,
    time: raw.time,
  }
  client.em(`notice.group.essence.${subType}`, event)
}

export function emitGroupMemberAdd(client: Client, raw: Event.GroupMember) {
  normalizeEvent(raw)
  const ginfo = client.gl?.get(raw.group.id)
  if (ginfo) {
    ginfo.member_count = (ginfo.member_count ?? 0) + 1
  }
  const mlist = client.gml?.get(raw.group.id)
  if (mlist && !mlist.has(raw.user.id)) {
    mlist.set(raw.user.id, {
      user_id: raw.user.id,
      nickname: raw.user.name ?? "",
      card: raw.user.card ?? "",
      group_id: raw.group.id,
      role: "member",
    } as any)
  }
  const event = {
    post_type: "notice" as const,
    notice_type: "group" as const,
    sub_type: "increase" as const,
    group_id: raw.group.id,
    group: client.pickGroup(raw.group.id),
    user_id: raw.user.id,
    nickname: raw.user.name,
    operator_id: raw.operator?.id,
  }
  client.em("notice.group.increase", event)
}

export function emitGroupMemberDel(client: Client, raw: Event.GroupMember) {
  normalizeEvent(raw)
  const ginfo = client.gl?.get(raw.group.id)
  if (ginfo && typeof ginfo.member_count === "number" && ginfo.member_count > 0) {
    ginfo.member_count -= 1
  }
  const mlist = client.gml?.get(raw.group.id)
  if (mlist) mlist.delete(raw.user.id)
  const event = {
    post_type: "notice" as const,
    notice_type: "group" as const,
    sub_type: "decrease" as const,
    group_id: raw.group.id,
    group: client.pickGroup(raw.group.id),
    user_id: raw.user.id,
    operator_id: raw.operator?.id ?? raw.user.id,
    dismiss: false,
  }
  client.em("notice.group.decrease", event)
}

export function emitUserMessageReaction(
  client: Client,
  raw: Event.UserMessageReaction,
  set: boolean,
) {
  normalizeEvent(raw)
  const event = {
    post_type: "notice" as const,
    notice_type: "friend" as const,
    sub_type: "reaction" as const,
    user_id: raw.user.id,
    friend: client.pickFriend(raw.user.id),
    message_id: raw.message_id,
    id: raw.data?.id ?? "",
    data: raw.data,
    set,
    time: raw.time,
  }
  client.em(`notice.friend.reaction.${set ? "add" : "del"}`, event)
}

export function emitGroupMessageReaction(
  client: Client,
  raw: Event.GroupMessageReaction,
  set: boolean,
) {
  normalizeEvent(raw)
  const event = {
    post_type: "notice" as const,
    notice_type: "group" as const,
    sub_type: "reaction" as const,
    group_id: raw.group.id,
    group: client.pickGroup(raw.group.id),
    user_id: raw.user.id,
    message_id: raw.message_id,
    id: raw.data?.id ?? "",
    data: raw.data,
    set,
    time: raw.time,
  }
  client.em(`notice.group.reaction.${set ? "add" : "del"}`, event)
}

export function emitGroupInfo(client: Client, raw: Event.GroupInfo) {
  normalizeEvent(raw)
  const change = raw.change ?? {}
  const ginfo = client.gl?.get(raw.group.id)
  if (ginfo) {
    if (change.name !== undefined) ginfo.group_name = change.name
    if (change.whole_mute !== undefined) ginfo.shutup_time_whole = change.whole_mute ? -1 : 0
  }
  if (change.whole_mute !== undefined) {
    const event = {
      post_type: "notice" as const,
      notice_type: "group" as const,
      sub_type: "ban" as const,
      group_id: raw.group.id,
      group: client.pickGroup(raw.group.id),
      operator_id: raw.user.id,
      user_id: "0",
      duration: change.whole_mute ? -1 : 0,
      change,
      time: raw.time,
    }
    client.em("notice.group.ban", event)
    return
  }
  const event = {
    post_type: "notice" as const,
    notice_type: "group" as const,
    sub_type: "info" as const,
    group_id: raw.group.id,
    group: client.pickGroup(raw.group.id),
    operator_id: raw.user.id,
    change,
    time: raw.time,
  }
  client.em("notice.group.info", event)
}

export function emitGroupMemberInfo(client: Client, raw: Event.GroupMemberInfo) {
  normalizeEvent(raw)
  const change = raw.change ?? {}
  const targetId = raw.target?.id ?? raw.user.id
  const ginfo = client.gl?.get(raw.group.id)
  const minfo = client.gml?.get(raw.group.id)?.get(targetId)
  if (minfo) {
    if (change.card !== undefined) minfo.card = change.card
    if (change.title !== undefined) minfo.title = change.title
    if (change.role !== undefined) minfo.role = change.role
    if (change.mute_time !== undefined) minfo.shutup_time = change.mute_time
  }
  if (ginfo && change.role !== undefined) {
    if (change.role === "owner") ginfo.owner_id = targetId
    if (targetId === client.uin) ginfo.admin_flag = change.role === "admin"
  }
  if (change.role !== undefined) {
    if (change.role === "owner") {
      client.em("notice.group.transfer", {
        post_type: "notice" as const,
        notice_type: "group" as const,
        sub_type: "transfer" as const,
        group_id: raw.group.id,
        group: client.pickGroup(raw.group.id),
        operator_id: raw.user.id,
        user_id: targetId,
        time: raw.time,
      })
      return
    }
    client.em("notice.group.admin", {
      post_type: "notice" as const,
      notice_type: "group" as const,
      sub_type: "admin" as const,
      group_id: raw.group.id,
      group: client.pickGroup(raw.group.id),
      operator_id: raw.user.id,
      user_id: targetId,
      set: change.role === "admin",
      time: raw.time,
    })
    return
  }
  if (change.mute_time !== undefined) {
    client.em("notice.group.ban", {
      post_type: "notice" as const,
      notice_type: "group" as const,
      sub_type: "ban" as const,
      group_id: raw.group.id,
      group: client.pickGroup(raw.group.id),
      operator_id: raw.user.id,
      user_id: targetId,
      duration: change.mute_time,
      time: raw.time,
    })
    return
  }
  client.em("notice.group.member_info", {
    post_type: "notice" as const,
    notice_type: "group" as const,
    sub_type: "member_info" as const,
    group_id: raw.group.id,
    group: client.pickGroup(raw.group.id),
    operator_id: raw.user.id,
    user_id: targetId,
    change,
    time: raw.time,
  })
}
