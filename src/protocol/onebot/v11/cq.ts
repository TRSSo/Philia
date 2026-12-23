import type * as OBv11 from "./type/index.js"

const CQ_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "[": "&#91;",
  "]": "&#93;",
}

const CQ_VALUE_ESCAPE_MAP: Record<string, string> = {
  ...CQ_ESCAPE_MAP,
  ",": "&#44;",
}

const CQ_UNESCAPE_MAP: Record<string, string> = {
  "&amp;": "&",
  "&#91;": "[",
  "&#93;": "]",
  "&#44;": ",",
}

/** 转义 CQ 码纯文本内容（先转义 & 防止双重转义） */
export function escapeCQText(text: string): string {
  return text.replace(/[&[\]]/g, ch => CQ_ESCAPE_MAP[ch] ?? ch)
}

/** 转义 CQ 码参数值（先转义 & 防止双重转义） */
export function escapeCQValue(text: string): string {
  return text.replace(/[&[\],]/g, ch => CQ_VALUE_ESCAPE_MAP[ch] ?? ch)
}

/**
 * 单遍反转义 CQ 码文本/参数值。
 * 使用单次正则替换避免 `&amp;#91;` 被二次反转义为 `[` 导致 CQ 码注入。
 */
export function unescapeCQ(text: string, includeComma = false): string {
  const pattern = includeComma ? /&(?:amp|#91|#93|#44);/g : /&(?:amp|#91|#93);/g
  return text.replace(pattern, match => CQ_UNESCAPE_MAP[match] ?? match)
}

const CQ_TAG_RE = /\[CQ:([a-zA-Z0-9._-]+)((?:,[^,\]]*)*)\]/g

/**
 * 将 OneBot v11 CQ 码字符串解析为消息段数组。
 * 纯文本段仅做单遍反转义，不会对反转义结果再次匹配 CQ 标签。
 */
export function parseCQCode(input: string): OBv11.Message.MessageSegment[] {
  const segments: OBv11.Message.MessageSegment[] = []
  let lastIndex = 0

  for (const match of input.matchAll(CQ_TAG_RE)) {
    const start = match.index ?? 0
    if (start > lastIndex) {
      const rawText = input.slice(lastIndex, start)
      const text = unescapeCQ(rawText, false)
      if (text.length) segments.push({ type: "text", data: { text } })
    }

    const type = match[1]
    const rawParams = match[2] ?? ""
    const data: Record<string, string> = {}

    if (rawParams.length > 0) {
      for (const pair of rawParams.slice(1).split(",")) {
        const eqIdx = pair.indexOf("=")
        if (eqIdx === -1) continue
        const key = pair.slice(0, eqIdx).trim()
        const value = unescapeCQ(pair.slice(eqIdx + 1), true)
        if (key) data[key] = value
      }
    }

    segments.push({ type, data } as OBv11.Message.MessageSegment)
    lastIndex = start + match[0].length
  }

  if (lastIndex < input.length) {
    const text = unescapeCQ(input.slice(lastIndex), false)
    if (text.length) segments.push({ type: "text", data: { text } })
  }

  return segments
}
