export function parseTcpAddress(path: string) {
  const match = /^tcp:\/\/(?:\[([^\]]+)\]|([^:/?#]*)):(\d+)$/u.exec(path)
  if (!match) throw TypeError(`无效的 TCP 地址: ${path}`)
  return { host: match[1] ?? match[2], port: Number(match[3]) }
}
