export function parseTcpAddress(path: string) {
  const match = /^tcp:\/\/(?:\[([^\]]+)\]|([^:/?#[\]]*)):(\d+)$/u.exec(path)
  if (!match) throw TypeError(`无效的 TCP 地址: ${path}`)
  const port = Number(match[3])
  if (port > 65535) throw RangeError(`无效的 TCP 端口: ${match[3]}`)
  return { host: match[1] ?? match[2], port }
}
