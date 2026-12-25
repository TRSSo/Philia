import type { Client } from "#connect/common";
import type Manager from "./manager.js";
export default function API(manager: Manager): {
	stop(): void;
	closeConsole(): void;
	getLog: (opts: {
		level: import("./type.js").LoggerLevel;
		time?: number;
		lines?: number;
	}) => import("./type.js").LoggerEvent[];
	followLog: (data: Parameters<typeof manager.logger_manager.follow>[0]) => ReturnType<typeof manager.logger_manager.follow>;
	unfollowLog: (_: undefined, client: Client) => void;
	countNotice: () => number;
	listNotice: () => import("./type.js").NoticeItem[];
	handleNotice: ({ id, data, revision, action, }: {
		id: string;
		data?: string;
		revision?: number;
		action?: "submit" | "cancel";
	}, client: Client) => void | string | Promise<void | string>;
};
