import {HyprlandIPC, HyprMonitor, getMonitors, monitorId} from './ipc.js';
import {makeLogger} from '../common/log.js';
import type {Logger} from '../common/log.js';
import type {MonitorInfo} from '../core/monitors.js';

const log = makeLogger('[mabel-hyprland]');

/** Monitor info with stable physical ID, compatible with core/monitors.ts */
export interface HyprlandMonitorInfo extends MonitorInfo {
    /** Stable physical ID (make:model:serial) */
    physId: string;
    /** Hyprland monitor ID (changes on hotplug) */
    hyprId: number;
    /** Connector name (e.g., HDMI-A-1) */
    connector: string;
}

/**
 * Sorts Hyprland's monitors by position (x, then y) and renumbers them 0..n-1.
 * Hyprland's raw `id` is not stable across sessions (a single monitor can be id 0
 * one day and id 1 the next), while the renderer maps core indices onto GDK's
 * monitor list by position — so the core index must be the position, never the id.
 */
function positionIndex(monitors: HyprMonitor[]): Map<number, number> {
    const sorted = [...monitors].sort((a, b) => a.y - b.y || a.x - b.x || a.id - b.id);
    return new Map(sorted.map((m, i) => [m.id, i]));
}

/** Converts HyprMonitor to core MonitorInfo + physical ID. */
function toMonitorInfo(mon: HyprMonitor, index: number): HyprlandMonitorInfo {
    return {
        index,
        id: monitorId(mon),
        name: mon.name,
        x: mon.x,
        y: mon.y,
        width: mon.width,
        height: mon.height,
        scale: mon.scale,
        physId: monitorId(mon),
        hyprId: mon.id,
        connector: mon.name,
    };
}

/** Manages monitor list with hotplug support via Hyprland IPC. */
export class HyprlandMonitorManager {
    private monitors: HyprlandMonitorInfo[] = [];
    private readonly callbacks = new Set<() => void>();
    private readonly ipc: HyprlandIPC;
    private readonly logger: Logger;
    private destroyIpcOnDispose = true;

    constructor(ipc: HyprlandIPC, logger: Logger = log) {
        this.ipc = ipc;
        this.logger = logger;
        this.ipc.onEventNamed('monitoradded', () => this.refresh());
        this.ipc.onEventNamed('monitorremoved', () => this.refresh());
        this.ipc.onEventNamed('monitorchanged', () => this.refresh());
    }

    /** Initial load + start listening. */
    async init(): Promise<void> {
        await this.refresh();
    }

    /** Get current monitor list. */
    getMonitors(): HyprlandMonitorInfo[] {
        return [...this.monitors];
    }

    /** Get monitor by core index (for compatibility). */
    getMonitor(index: number): HyprlandMonitorInfo | undefined {
        return this.monitors.find(m => m.index === index);
    }

    /** Get monitor by stable physical ID. */
    getMonitorByPhysId(physId: string): HyprlandMonitorInfo | undefined {
        return this.monitors.find(m => m.physId === physId);
    }

    /** Get primary monitor (first active, or focused). */
    getPrimaryMonitor(): HyprlandMonitorInfo | undefined {
        // Primary = first active, or focused, or index 0
        const focused = this.monitors.find(m => m.name === this.getFocusedMonitorName());
        return focused ?? this.monitors.find(m => m.width > 0 && m.height > 0) ?? this.monitors[0];
    }

    private getFocusedMonitorName(): string | undefined {
        // We'd need to track focus via IPC; for now return undefined
        return undefined;
    }

    /** Primary monitor index (for core compatibility). */
    primaryMonitorIndex(): number {
        return this.getPrimaryMonitor()?.index ?? 0;
    }

    /** Subscribe to monitor changes. */
    onChange(cb: () => void): () => void {
        this.callbacks.add(cb);
        return () => this.callbacks.delete(cb);
    }

    /** Refresh monitor list from hyprctl. */
    async refresh(): Promise<void> {
        try {
            const raw = await getMonitors();
            const byPos = positionIndex(raw);
            const next = raw.map(m => toMonitorInfo(m, byPos.get(m.id)!));
            const changed = this.monitorsChanged(this.monitors, next);
            this.monitors = next;
            this.logger.debug(`Monitors refreshed: ${next.map(m => `${m.index}:${m.physId}`).join(', ')}`);
            if (changed) {
                for (const cb of this.callbacks) {
                    try { cb(); } catch (e) { this.logger.error(`Monitor callback failed: ${e}`); }
                }
            }
        } catch (e) {
            this.logger.error(`Failed to refresh monitors: ${e}`);
        }
    }

    private monitorsChanged(old: HyprlandMonitorInfo[], next: HyprlandMonitorInfo[]): boolean {
        if (old.length !== next.length) return true;
        for (let i = 0; i < old.length; i++) {
            if (old[i].physId !== next[i].physId ||
                old[i].index !== next[i].index ||
                old[i].width !== next[i].width ||
                old[i].height !== next[i].height ||
                old[i].scale !== next[i].scale) {
                return true;
            }
        }
        return false;
    }

    dispose(): void {
        this.callbacks.clear();
        if (this.destroyIpcOnDispose) this.ipc.destroy();
    }
}

/** Creates the IPC and monitor manager, returns both. */
export async function createMonitorManager(logger: Logger = log): Promise<{
    ipc: HyprlandIPC;
    manager: HyprlandMonitorManager;
}> {
    const ipc = new HyprlandIPC(logger);
    const manager = new HyprlandMonitorManager(ipc, logger);
    ipc.connect();
    await manager.init();
    return {ipc, manager};
}