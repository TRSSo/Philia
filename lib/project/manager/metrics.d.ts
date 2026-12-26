import { type Client } from "#connect/common";
import type Manager from "./manager.js";
import type { DataPlaneConnectionSnapshot, ProcessMetrics } from "./type.js";
export declare function formatPacketPreview(payload: unknown): string;
export declare function formatPrometheusMetrics(metrics: ProcessMetrics): string;
export default class MetricsManager {
	manager: Manager;
	readonly startedAt: number;
	follows: {
		handle: string;
		includeHeartbeat?: boolean;
		client: Client;
	}[];
	private reqCorrelation;
	private attachedPhilia?;
	private readonly boundObserver;
	constructor(manager: Manager);
	private getDataPlane;
	listConnections(): DataPlaneConnectionSnapshot;
	get(): ProcessMetrics;
	toPrometheus(): string;
	saveSnapshot(filePath: string): Promise<void>;
	private syncObserverAttachment;
	private onDataPlaneFrame;
	follow(data: {
		handle?: string;
		includeHeartbeat?: boolean;
	} | undefined, client: Client): void;
	unfollow(client: Client): void;
}
