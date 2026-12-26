import { getLogger } from "#logger"

const logger = getLogger()

logger.info(
  [
    "Philia 命令行帮助:",
    "  node . tui                       启动终端项目与插件管理器 (TUI)",
    "  node . webui [--port 2530] [--config <path>] [--open] 启动网页可视化管理控制台 (Philia-WebUI)",
    "  node . plugin <list|new|build|remove|update>          管理工作区插件",
    "  node . run <Project/Impl|App/名>                      启动指定项目实例",
    "  node . service systemd [--write]                      生成 systemd 服务单元文件",
    "  node . tty                                            启动终端聊天协议调试沙盒",
    "  node . help                                           显示本帮助信息",
  ].join("\n"),
)
