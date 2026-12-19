<div align="center">

# Philia

通用聊天应用接口标准及 TypeScript 实现

</div>

## RPC 断线行为

Socket 和 WebSocket 自动重连只恢复连接，不重放旧请求。连接关闭时，仍在等待的调用返回 `RPC_DISCONNECTED`。这不代表对端没有执行：重连后不要盲目重试发送消息等有副作用的操作。
