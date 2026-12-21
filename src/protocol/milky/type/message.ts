import type * as Struct from "./struct.js"

/** 消息段基类 */
export interface ASegment {
  /** 类型标识符 */
  type: string
  /** 结构体 */
  data: object
}

/** 文本消息段 */
export interface Text extends ASegment {
  type: "text"
  data: {
    /** 文本内容 */
    text: string
  }
}

/** 提及（@）消息段 */
export interface Mention extends ASegment {
  type: "mention"
  data: {
    /** 提及的QQ号 */
    user_id: number
    /** 去掉 @ 前缀的提及名称（Milky 1.2） */
    name?: string
  }
}

/** 提及全体（@全体成员）消息段 */
export interface MentionAll extends ASegment {
  type: "mention_all"
}

/** 表情消息段 */
export interface Face extends ASegment {
  type: "face"
  data: {
    /** 表情 ID */
    face_id: string
    /** 是否为超级表情（Milky 1.1） */
    is_large?: boolean
  }
}

/** 回复消息段 */
export interface Reply extends ASegment {
  type: "reply"
  data: {
    /** 被引用的消息序列号 */
    message_seq: number
    /** 被引用消息的发送者 QQ 号 */
    sender_id?: number
    /** 被引用消息的发送者名称（仅部分场景提供） */
    sender_name?: string
    /** 被引用消息的 Unix 时间戳（秒） */
    time?: number
    /** 被引用消息内容（Milky 1.2） */
    segments?: IncomingSegment[]
  }
}

/** 图片消息段 */
export interface IncomingImage extends ASegment {
  type: "image"
  data: {
    /** 资源 ID */
    resource_id: string
    /** 临时 URL */
    temp_url: string
    /** 图片宽度 */
    width: number
    /** 图片高度 */
    height: number
    /** 图片预览文本 */
    summary: string
    /** 图片类型 */
    sub_type: "normal" | "sticker"
  }
}

/** 语音消息段 */
export interface IncomingRecord extends ASegment {
  type: "record"
  data: {
    /** 资源 ID */
    resource_id: string
    /** 临时 URL */
    temp_url: string
    /** 语音时长（秒） */
    duration: number
  }
}

/** 视频消息段 */
export interface IncomingVideo extends ASegment {
  type: "video"
  data: {
    /** 资源 ID */
    resource_id: string
    /** 临时 URL */
    temp_url: string
    /** 视频宽度 */
    width: number
    /** 视频高度 */
    height: number
    /** 视频时长（秒） */
    duration: number
  }
}

/** 文件消息段 */
export interface IncomingFile extends ASegment {
  type: "file"
  data: {
    /** 文件 ID */
    file_id: string
    /** 文件名称 */
    file_name: string
    /** 文件大小（字节） */
    file_size: number
    /** 文件的 TriSHA1 哈希值（仅私聊文件提供） */
    file_hash?: string
  }
}

/** 合并转发消息段 */
export interface IncomingForward extends ASegment {
  type: "forward"
  data: {
    /** 合并转发 ID */
    forward_id: string
    /** 合并转发标题（Milky 1.1） */
    title: string
    /** 合并转发预览文本（Milky 1.1） */
    preview: string[]
    /** 合并转发摘要（Milky 1.1） */
    summary: string
  }
}

/** 市场表情消息段 */
export interface IncomingMarketFace extends ASegment {
  type: "market_face"
  data: {
    /** 市场表情包 ID（Milky 1.1） */
    emoji_package_id: number
    /** 市场表情 ID（Milky 1.1） */
    emoji_id: string
    /** 市场表情 Key（Milky 1.1） */
    key: string
    /** 市场表情预览文本（Milky 1.1） */
    summary: string
    /** 市场表情 URL */
    url: string
  }
}

/** 小程序消息段 */
export interface IncomingLightApp extends ASegment {
  type: "light_app"
  data: {
    /** 小程序名称 */
    app_name: string
    /** 小程序JSON数据 */
    json_payload: string
  }
}

/** XML 消息段 */
export interface IncomingXml extends ASegment {
  type: "xml"
  data: {
    /** 服务ID */
    service_id: number
    /** XML数据 */
    xml_payload: string
  }
}

/** Markdown 消息段（Milky 1.3） */
export interface Markdown extends ASegment {
  type: "markdown"
  data: { content: string }
}

/** 接收消息段 */
export type IncomingSegment =
  | Text
  | Mention
  | MentionAll
  | Face
  | Reply
  | IncomingImage
  | IncomingRecord
  | IncomingFile
  | IncomingVideo
  | IncomingForward
  | IncomingMarketFace
  | IncomingLightApp
  | IncomingXml
  | Markdown

/** 基础发送消息类型 */
export type IncomingMessageBase =
  | Text
  | Mention
  | MentionAll
  | Reply
  | IncomingImage
  | IncomingRecord
  | IncomingFile
  | IncomingVideo
/** 扩展发送消息类型 */
export type IncomingMessageExtend =
  Face | IncomingForward | IncomingMarketFace | IncomingLightApp | IncomingXml | Markdown
export const IncomingExtendArray: IncomingMessageExtend["type"][] = [
  "face",
  "forward",
  "market_face",
  "light_app",
  "xml",
  "markdown",
]

/** 图片消息段 */
export interface OutgoingImage extends ASegment {
  type: "image"
  data: {
    /** 文件 URI，支持 file:// http(s):// base64:// 三种格式 */
    uri: string
    /** 图片预览文本 */
    summary?: string
    /** 图片类型 */
    sub_type: "normal" | "sticker"
  }
}

/** 语音消息段 */
export interface OutgoingRecord extends ASegment {
  type: "record"
  data: {
    /** 文件 URI，支持 file:// http(s):// base64:// 三种格式 */
    uri: string
  }
}

/** 视频消息段 */
export interface OutgoingVideo extends ASegment {
  type: "video"
  data: {
    /** 文件 URI */
    uri: string
    /** 封面图片 URI */
    thumb_uri?: string
  }
}

/** 合并转发消息段 */
export interface OutgoingForward extends ASegment {
  type: "forward"
  data: {
    /** 合并转发消息内容 */
    messages: Struct.OutgoingForwardedMessage[]
    /** 合并转发标题（Milky 1.2） */
    title?: string
    /** 合并转发预览文本（Milky 1.2） */
    preview?: string[]
    /** 合并转发摘要（Milky 1.2） */
    summary?: string
    /** 合并转发预览外显文本（Milky 1.2） */
    prompt?: string
  }
}

/** 小程序消息段 */
export interface OutgoingLightApp extends ASegment {
  type: "light_app"
  data: { json_payload: string }
}

/** 发送消息段 */
export type OutgoingSegment =
  | Text
  | Mention
  | MentionAll
  | Face
  | Reply
  | OutgoingImage
  | OutgoingRecord
  | OutgoingVideo
  | OutgoingForward
  | OutgoingLightApp
  | Markdown

/** 基础发送消息类型 */
export type OutgoingMessageBase =
  | Text
  | Mention
  | MentionAll
  | Reply
  | OutgoingImage
  | OutgoingRecord
  | OutgoingVideo
  | OutgoingForward
/** 扩展发送消息类型 */
export type OutgoingMessageExtend = Face | Markdown
export const OutgoingExtendArray: OutgoingMessageExtend["type"][] = ["face", "markdown"]
