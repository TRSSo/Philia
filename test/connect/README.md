# Philia connect tests

Run `pnpm build` once, then `pnpm test connect`. The suite uses loopback
listeners with ephemeral ports. It does not need a running bot or an
external service.

| Area | Coverage |
| --- | --- |
| Delivery | TCP and WebSocket request/reply in both directions, default and JSON codecs, async acknowledgements, handler and encoding errors |
| Framing and handshake | IPv6 TCP, split and joined TCP frames, protocol version mismatch, overlapping opens, early disconnect, cancelled WebSocket upgrades |
| Retry and reconnect | Lost replies, same-ID cache hits, exact retry exhaustion, advertised ACK wait, queue progress, no replay across a reconnect |
| HTTP | JSON and MsgPack, gzip and zstd, async polling, disconnect and same-ID retry, cache expiry, HTTP method errors |
| Startup and shutdown | Project rollback and restart, active and negotiating peers, WebSocket listener ownership and shared HTTP listeners |

The loopback suite does not replace separate tests for OS-specific local socket
paths, HTTPS/WSS certificate configuration, or multi-gigabyte TCP frames.
