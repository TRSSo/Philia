import type { Client } from "#connect/common"
import type * as Contact from "./contact.js"
import type * as Event from "./event.js"
import type * as Message from "./message.js"

export interface Base {
  /** 获取版本信息 */
  getVersion: {
    request: void
    response: {
      /** 实现端信息 */
      impl: { id: string; name: string; version: string }
      /** 协议端信息 */
      proto: { id: string; name: string; version: string }
    }
  }

  /** 接收事件 */
  receiveEvent: {
    request: { event: Event.Handle | Event.Handle[]; resume_from_seq?: number }
    response: Event.Handle[]
  }

  /** 取消接收事件 */
  unreceiveEvent: {
    request: { event: Event.Handle | Event.Handle[] }
    response: Event.Handle[]
  }

  /**
   * 获取自己信息
   * @param refresh 是否刷新
   */
  getSelfInfo: {
    request: void | { refresh?: boolean }
    response: Contact.Self
  }

  /**
   * 设置自己信息
   * @param data 信息对象
   * @returns 成功无返回，失败报错
   */
  setSelfInfo: {
    request: { data: Partial<Contact.Self> }
    response: void
  }

  /**
   * 获取用户信息
   * @param id 用户ID
   * @param refresh 是否刷新
   */
  getUserInfo: {
    request: { id: Contact.User["id"]; refresh?: boolean }
    response: Contact.User
  }

  /**
   * 获取群信息
   * @param id 群ID
   * @param refresh 是否刷新
   */
  getGroupInfo: {
    request: { id: Contact.Group["id"]; refresh?: boolean }
    response: Contact.Group
  }

  /**
   * 获取群成员信息
   * @param id 群ID
   * @param uid 用户ID
   * @param refresh 是否刷新
   */
  getGroupMemberInfo: {
    request: {
      id: Contact.Group["id"]
      uid: Contact.User["id"]
      refresh?: boolean
    }
    response: Contact.GroupMember
  }

  /**
   * 设置信息
   * @param scene 信息场景
   * @param id 信息ID
   * @param data 信息对象
   */
  setInfo: {
    request: {
      scene: Event.Message["scene"]
      id: (Contact.User | Contact.Group)["id"]
      data: Partial<Contact.User | Contact.Group>
    }
    response: void
  }

  /**
   * 设置群成员信息
   * @param id 群ID
   * @param uid 成员ID
   * @param data 信息对象
   */
  setGroupMemberInfo: {
    request: {
      id: Contact.Group["id"]
      uid: Contact.User["id"]
      data: Partial<Contact.GroupMember>
    }
    response: void
  }

  /**
   * 删好友
   * @param id 好友ID
   * @param block 是否禁止再次请求
   */
  delUser: {
    request: { id: Contact.User["id"]; block?: boolean }
    response: void
  }

  /**
   * 退群
   * @param id 群ID
   * @param block 是否禁止再次请求
   * @param dismiss 是群主时，是否解散群
   */
  delGroup: {
    request: { id: Contact.Group["id"]; block?: boolean; dismiss?: boolean }
    response: void
  }

  /**
   * 删除群成员
   * @param id 群ID
   * @param uid 成员ID
   * @param block 是否禁止再次请求
   */
  delGroupMember: {
    request: {
      id: Contact.Group["id"]
      uid: Contact.GroupMember["id"]
      block?: boolean
    }
    response: void
  }

  /**
   * 发送消息
   * @param scene 发送场景
   * @param id 发送对象ID
   * @param data 消息段
   */
  sendMsg: {
    request: {
      scene: Event.Message["scene"]
      id: (Contact.User | Contact.Group)["id"]
      data: Message.Message
    }
    response: Message.RSendMsg
  }

  /**
   * 发送多条消息（合并转发）
   * @param scene 发送场景
   * @param id 发送对象ID
   * @param data 消息数组
   */
  sendMultiMsg: {
    request: {
      scene: Event.Message["scene"]
      id: (Contact.User | Contact.Group)["id"]
      data: Message.Forward[]
    }
    response: Message.RSendMsg[]
  }

  /**
   * 获取消息
   * @param id 消息ID
   * @returns 消息
   */
  getMsg: {
    request: { id: Event.Message["id"] }
    response: Event.Message
  }

  /**
   * 撤回消息
   * @param id 消息ID
   */
  delMsg: {
    request: { id: Event.Message["id"] }
    response: void
  }

  /**
   * 转发消息
   * @param scene 转发场景
   * @param id 发送对象ID
   * @param mid 被转发消息ID
   */
  sendMsgForward: {
    request: {
      scene: Event.Message["scene"]
      id: (Contact.User | Contact.Group)["id"]
      mid: Event.Message["id"]
    }
    response: Message.RSendMsg
  }

  /**
   * 获取文件
   * @param id 文件ID
   */
  getFile: {
    request: { id: Message.IDFile["id"] }
    response: Message.BinaryFile | Message.URLFile
  }

  /**
   * 获取消息记录
   * @param type ID类型
   * message: 从该消息开始
   * user: 从该用户最新消息
   * group: 从该群最新消息
   * @param id ID
   * @param count 往前获取消息数量
   * @param newer 往后获取新消息
   */
  getChatHistory: {
    request: {
      type: "message" | Event.Message["scene"]
      id: (Event.Message | Contact.User | Contact.Group)["id"]
      count?: number
      newer?: boolean
    }
    response: Event.Message[]
  }

  /** 获取用户ID列表 */
  getUserList: {
    request: void | { refresh?: boolean }
    response: Contact.User["id"][]
  }
  /** 获取用户信息列表 */
  getUserArray: {
    request: void | { refresh?: boolean }
    response: Contact.User[]
  }

  /** 获取群ID列表 */
  getGroupList: {
    request: void | { refresh?: boolean }
    response: Contact.Group["id"][]
  }
  /** 获取群信息列表 */
  getGroupArray: {
    request: void | { refresh?: boolean }
    response: Contact.Group[]
  }

  /** 获取群ID列表 */
  getGroupMemberList: {
    request: { id: Contact.Group["id"]; refresh?: boolean }
    response: Contact.GroupMember["id"][]
  }
  /** 获取群信息列表 */
  getGroupMemberArray: {
    request: { id: Contact.Group["id"]; refresh?: boolean }
    response: Contact.GroupMember[]
  }

  /**
   * 获取请求列表
   * @param scene 请求场景，默认全部
   * @param count 请求数量
   */
  getRequestArray: {
    request: void | {
      scene?: Event.Request["scene"]
      count?: number
    }
    response: Event.Request[]
  }

  /**
   * 处理请求
   * @param id 请求ID
   * @param result 是否同意
   * @param reason 处理原因
   * @param block 是否禁止再次请求
   */
  setRequest: {
    request: { id: string; result: boolean; reason?: string; block?: boolean }
    response: void
  }

  /**
   * 上传文件到缓存目录
   * @param file 文件路径/二进制
   * @returns 文件ID
   */
  uploadCacheFile: {
    request: { file: string | Buffer }
    response: string
  }

  /** 清空缓存目录 */
  clearCache: {
    request: void
    response: void
  }
}

export interface Hide {
  _sendFile: {
    request: {
      scene: Event.Message["scene"]
      id: (Contact.User | Contact.Group)["id"]
      data: Message.IFile
    }
    response: unknown
  }
}

export interface OICQ {
  /**
   * 获取合并转发消息
   * @param id 转发ID
   */
  getForwardMsg: {
    request: { id: string }
    response: Message.Forward[]
  }

  /**
   * 发送戳一戳
   * @param scene 发送场景
   * @param id 发送对象ID
   * @param tid 戳目标ID
   */
  sendPoke: {
    request: {
      scene: Event.Message["scene"]
      id: (Contact.User | Contact.Group)["id"]
      tid: Contact.User["id"]
    }
    response: void
  }

  /**
   * 获取群公告列表
   * @param id 群ID
   */
  getGroupAnnounceList: {
    request: { id: Contact.Group["id"] }
    response: {
      id: string
      time: number
      gid: Contact.Group["id"]
      uid: Contact.User["id"]
      content: string
      image?: Message.IFile
    }[]
  }

  /**
   * 发送群公告
   * @param id 群ID
   * @param content 公告内容
   * @param image 图片文件
   */
  sendGroupAnnounce: {
    request: { id: Contact.Group["id"]; content: string; image?: Message.IFile }
    response: void
  }

  /**
   * 发送群公告
   * @param id 公告ID
   * @param gid 群ID
   */
  delGroupAnnounce: {
    request: { id: string; gid: Contact.Group["id"] }
    response: void
  }

  writeUni: {
    request: unknown[]
    response: void
  }
  sendOidb: {
    request: unknown[]
    response: Buffer
  }
  sendPacket: {
    request: unknown[]
    response: Buffer
  }
  sendUni: {
    request: unknown[]
    response: Buffer
  }
  sendOidbSvcTrpcTcp: {
    request: unknown[]
    response: unknown
  }

  getRoamingStamp: {
    request: void | { refresh?: boolean }
    response: string[]
  }
  delRoamingStamp: {
    request: { id: string | string[] }
    response: void
  }
  setUserClass: {
    request: { name: string | number; id: Contact.User["id"] }
    response: void
  }
  addUserClass: {
    request: { name: string }
    response: void
  }
  delUserClass: {
    request: { name: string | number }
    response: void
  }
  renameUserClass: {
    request: { name: string | number; new_name: string }
    response: void
  }
  getImageOCR: {
    request: { image: Message.Image }
    response: unknown
  }
  getSelfCookie: {
    request: void | { domain?: string }
    response: string | Record<string, string>
  }
  getSelfCSRFToken: {
    request: void
    response: number
  }
  sendUserLike: {
    request: { id: Contact.User["id"]; times: number }
    response: void
  }
  addUserBack: {
    request: { id: Contact.User["id"]; seq: number; remark: string }
    response: void
  }
  searchUserSameGroup: {
    request: { id: Contact.User["id"] }
    response: Contact.Group[]
  }

  getGroupFSDf: {
    request: { id: Contact.Group["id"] }
    response: unknown
  }
  getGroupFSStat: {
    request: { id: Contact.Group["id"]; fid: string }
    response: unknown
  }
  getGroupFSDir: {
    request: {
      id: Contact.Group["id"]
      pid?: string
      start?: number
      limit?: number
    }
    response: unknown
  }
  addGroupFSDir: {
    request: { id: Contact.Group["id"]; name: string }
    response: unknown
  }
  delGroupFSFile: {
    request: { id: Contact.Group["id"]; fid: string }
    response: void
  }
  renameGroupFSFile: {
    request: { id: Contact.Group["id"]; fid: string; name: string }
    response: void
  }
  moveGroupFSFile: {
    request: { id: Contact.Group["id"]; fid: string; pid: string }
    response: void
  }
  uploadGroupFSFile: {
    request: { id: Contact.Group["id"]; file: string | Buffer; pid?: string; name?: string }
    response: unknown
  }
  forwardGroupFSFile: {
    request: { id: Contact.Group["id"]; fid: unknown | string; pid?: string; name?: string }
    response: unknown
  }
  getGroupFSFile: {
    request: { id: Contact.Group["id"]; fid: string }
    response: { url: string }
  }

  /** 若有 seq，则id为群ID，否则为消息ID */
  addGroupEssence: {
    request: {
      id: Event.Message["id"] | Contact.Group["id"]
      seq?: number
      rand?: number
    }
    response: void
  }
  delGroupEssence: {
    request: {
      id: Event.Message["id"] | Contact.Group["id"]
      seq?: number
      rand?: number
    }
    response: void
  }
  setReaded: {
    request: { id: Event.Message["id"] | Contact.Group["id"]; seq?: number; time?: number }
    response: void
  }
  setMessageRate: {
    request: { id: Contact.Group["id"]; times: number }
    response: void
  }
  setGroupJoinType: {
    request: {
      id: Contact.Group["id"]
      type: string
      question?: string
      answer?: string
    }
    response: void
  }
  getGroupAtAllRemainder: {
    request: { id: Contact.Group["id"] }
    response: number
  }
  sendGroupUserInvite: {
    request: { id: Contact.Group["id"]; uid: Contact.User["id"] }
    response: void
  }
  sendGroupSign: {
    request: { id: Contact.Group["id"] }
    response: void
  }
  setReaction: {
    request: {
      type: "message" | Event.Message["scene"]
      id: (Event.Message | Contact.User | Contact.Group)["id"]
      eid: string
      etype?: number
      seq?: number
    }
    response: void
  }
  delReaction: {
    request: {
      type: "message" | Event.Message["scene"]
      id: (Event.Message | Contact.User | Contact.Group)["id"]
      eid: string
      etype?: number
      seq?: number
    }
    response: void
  }
}

export type CapabilitySideEffects = "read_only" | "write_local" | "external_io" | "destructive"
export type CapabilityRole = "member" | "admin" | "owner" | "master"

export interface CapabilityDescriptor {
  id: string
  version: string
  title: string
  description: string
  owner_app: string
  input_schema: Record<string, unknown>
  output_schema?: Record<string, unknown>
  side_effects: CapabilitySideEffects
  required_role?: CapabilityRole
  timeout_ms?: number
  tags?: string[]
}

export interface InvocationContext {
  trace_id: string
  caller_app: string
  bot_id: string
  scene: "user" | "group"
  user_id: string
  group_id?: string
  user_role?: CapabilityRole
  deadline_ms: number
}

export interface CapabilityRegisterReq {
  capabilities: CapabilityDescriptor[]
  replace?: boolean
}

export interface CapabilityRegisterRes {
  registered: string[]
  rejected: { id: string; reason: string }[]
}

export interface CapabilityUnregisterReq {
  ids: string[]
}

export interface CapabilityUnregisterRes {
  removed: string[]
}

export interface CapabilityListReq {
  owner_app?: string
  tags?: string[]
  side_effects?: CapabilitySideEffects[]
}

export interface CapabilityListItem extends CapabilityDescriptor {
  session_id: string
  online: boolean
}

export interface CapabilityListRes {
  capabilities: CapabilityListItem[]
}

export interface CapabilityInvokeReq {
  id: string
  args: Record<string, unknown>
  context: InvocationContext
}

export interface CapabilityInvokeRes {
  ok: boolean
  result?: unknown
  error?: { code: string; message: string; retryable?: boolean }
  duration_ms: number
}

export interface SandboxCaptureTiming {
  initial_wait_ms?: number
  idle_settle_ms?: number
  max_total_ms?: number
  tombstone_ms?: number
}

export interface SandboxCaptureFilter {
  interim_patterns?: string[]
  max_items?: number
  allow_forward?: boolean
}

export interface SandboxCaptureReq {
  capture_id?: string
  target_session_id?: string
  target_app_name?: string
  event: {
    scene: "user" | "group"
    user: Contact.User | Contact.GroupMember
    group?: Contact.Group
    message: Message.MessageSegment[]
    summary?: string
  }
  context: InvocationContext
  timing?: SandboxCaptureTiming
  filter?: SandboxCaptureFilter
}

export interface CapturedReplyItem {
  kind: "sendMsg" | "sendMultiMsg"
  scene: "user" | "group"
  target_id: string
  segments: Message.MessageSegment[] | Message.Forward[]
  interim: boolean
  captured_at_ms: number
  synthetic_message_id: string
}

export interface BlockedApiItem {
  method: string
  reason: string
  ts_ms: number
}

export interface SandboxCaptureRes {
  capture_id: string
  status: "completed" | "timed_out" | "cancelled" | "no_target" | "error"
  replies: CapturedReplyItem[]
  interim_suppressed: number
  blocked_apis: BlockedApiItem[]
  tombstone_until_ms: number
  elapsed_ms: number
}

export interface Capability {
  "capability.register": {
    request: CapabilityRegisterReq
    response: CapabilityRegisterRes
  }
  "capability.unregister": {
    request: CapabilityUnregisterReq
    response: CapabilityUnregisterRes
  }
  "capability.list": {
    request: void | CapabilityListReq
    response: CapabilityListRes
  }
  "capability.invoke": {
    request: CapabilityInvokeReq
    response: CapabilityInvokeRes
  }
  "sandbox.capture": {
    request: SandboxCaptureReq
    response: SandboxCaptureRes
  }
}

export type Extend = Hide & OICQ & Capability

export type Req<T extends keyof (Base & Extend)> = (Base & Extend)[T]["request"]

export type IAPI<T extends Record<keyof T, { request: unknown; response: unknown }>> = {
  [K in keyof T]: (
    data: T[K]["request"],
    client?: Client,
  ) => T[K]["response"] | Promise<T[K]["response"]>
}

/** API 可返回同步或异步 Promise */
export type API = IAPI<Base> & Partial<IAPI<Extend>>
