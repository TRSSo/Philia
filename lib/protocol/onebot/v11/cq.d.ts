import type * as OBv11 from "./type/index.js";
/** 转义 CQ 码纯文本内容（先转义 & 防止双重转义） */
export declare function escapeCQText(text: string): string;
/** 转义 CQ 码参数值（先转义 & 防止双重转义） */
export declare function escapeCQValue(text: string): string;
/**
 * 单遍反转义 CQ 码文本/参数值。
 * 使用单次正则替换避免 `&amp;#91;` 被二次反转义为 `[` 导致 CQ 码注入。
 */
export declare function unescapeCQ(text: string, includeComma?: boolean): string;
/**
 * 将 OneBot v11 CQ 码字符串解析为消息段数组。
 * 纯文本段仅做单遍反转义，不会对反转义结果再次匹配 CQ 标签。
 */
export declare function parseCQCode(input: string): OBv11.Message.MessageSegment[];
