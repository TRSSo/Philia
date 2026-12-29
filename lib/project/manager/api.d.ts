import type { Client } from "#connect/common";
import type { API as ProtocolAPI } from "#protocol/type";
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
	getMetrics: () => import("./type.js").ProcessMetrics;
	listConnections: () => import("./type.js").DataPlaneConnectionSnapshot;
	followPackets: (data: Parameters<typeof manager.metrics.follow>[0], client: Client) => void;
	unfollowPackets: (_: undefined, client: Client) => void;
	listSubPlugins(): import("./type.js").SubPluginInfo[];
	setSubPluginEnabled(data: {
		id?: string;
		name?: string;
		enabled: boolean;
	}): Promise<import("./type.js").SubPluginInfo[]>;
	reloadSubPlugins(): Promise<import("./type.js").SubPluginInfo[]>;
	"capability.list"(req?: ProtocolAPI.CapabilityListReq): ProtocolAPI.CapabilityListRes;
	"capability.invoke"(req: ProtocolAPI.CapabilityInvokeReq): Promise<ProtocolAPI.CapabilityInvokeRes>;
	"sandbox.capture"(req: ProtocolAPI.SandboxCaptureReq): Promise<ProtocolAPI.SandboxCaptureRes>;
};
