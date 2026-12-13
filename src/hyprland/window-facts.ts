import {HyprlandIPC, HyprWindow, HyprMonitor, windowCoversMonitor, getWindows, getMonitors} from './ipc.js';
import {HyprlandMonitorManager} from './monitors.js';
import GLib from 'gi://GLib';
import {makeLogger} from '../common/log.js';
import type {Logger} from '../common/log.js';
import type {WindowFacts} from '../core/pause-policy.js';
const log = makeLogger('[mabel-hyprland]');

/** Window pause mode (matches core/pause-policy.ts). */
export type WindowPauseMode = 'never' | 'fullscreen' | 'maximized' | 'focused';

/** Parsed window facts for a single monitor. */
export interface MonitorWindowFacts {
    monitorIndex: number;
    /** True if any window covers this monitor per the current mode. */
    covered: boolean;
    /** True if the focused window is on this monitor. */
    focused: boolean;
    /** Number of visible windows on this monitor's active workspace. */
    windowCount: number;
}

/** Computes window facts for pause policy from Hyprland state. */
export class HyprlandWindowFacts {
    private readonly ipc: HyprlandIPC;
    private readonly monitorManager: HyprlandMonitorManager;
    private readonly logger: Logger;
    private mode: WindowPauseMode = 'maximized';
    private windows: HyprWindow[] = [];
    /** Raw `hyprctl monitors` state (has activeWorkspace per monitor). */
    private monitorState: HyprMonitor[] = [];
    /** Hyprland monitor id → its active workspace id. */
    private activeWsByMonitor = new Map<number, number>();
    private focusedWindowAddress: string | null = null;
    private pollTimer = 0;
    private readonly callbacks = new Set<(facts: MonitorWindowFacts[]) => void>();

    constructor(ipc: HyprlandIPC, monitorManager: HyprlandMonitorManager, logger: Logger = log) {
        this.ipc = ipc;
        this.monitorManager = monitorManager;
        this.logger = logger;
        this.setupEventHandlers();
    }

    /** Initial load of window/monitor state. */
    async init(): Promise<void> {
        await this.refreshMonitors();
        await this.refreshWindows();
        // Hyprland emits no socket2 event for floating-window moves/resizes,
        // so events alone miss geometry changes. A light poll is the safety net.
        this.pollTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2000, () => {
            this.refreshWindows();
            return GLib.SOURCE_CONTINUE;
        });
    }

    /** Set the window pause mode. */
    setMode(mode: WindowPauseMode): void {
        this.mode = mode;
        this.emit();
    }

    /** Get current facts for all monitors. */
    getFacts(): MonitorWindowFacts[] {
        const monitorInfos = this.monitorManager.getMonitors();
        return monitorInfos.map(mon => this.computeMonitorFacts(mon));
    }

    /** Subscribe to facts changes. */
    onChange(cb: (facts: MonitorWindowFacts[]) => void): () => void {
        this.callbacks.add(cb);
        return () => this.callbacks.delete(cb);
    }

    /** Convert to core WindowFacts[] (for compatibility with existing policy). */
    toCoreFacts(): WindowFacts[] {
        const coreFacts: WindowFacts[] = [];
        for (const mon of this.monitorManager.getMonitors()) {
            const activeWsId = this.activeWsByMonitor.get(mon.hyprId) ?? -1;
            const wins = this.windows.filter(w =>
                w.monitor === mon.hyprId &&
                w.mapped && !w.hidden && !w.pseudo &&
                w.workspace.id === activeWsId);
            for (const win of wins) {
                coreFacts.push({
                    monitor: mon.index,
                    onActiveWorkspace: true,
                    showing: win.mapped && !win.hidden,
                    overrideRedirect: false,
                    desktop: false,
                    // Hyprland client fullscreen field: 1 = maximized, 2 = real fullscreen.
                    // fs=2 pauses even on floating windows (Hyprland renders it fullscreen);
                    // floats with only a stale fs=1 keep playing (user rule).
                    fullscreen: win.fullscreen === 2,
                    maximized: this.isMaximized(win, {width: mon.width, height: mon.height, id: mon.hyprId}),
                    focused: win.address === this.focusedWindowAddress,
                });
            }
            // Add a fact for "no window" case so policy sees empty monitor
            if (wins.length === 0) {
                coreFacts.push({
                    monitor: mon.index,
                    onActiveWorkspace: true,
                    showing: false,
                    overrideRedirect: false,
                    desktop: false,
                    fullscreen: false,
                    maximized: false,
                    focused: false,
                });
            }
        }
        return coreFacts;
    }

    private setupEventHandlers(): void {
        // Window events (names verified against live Hyprland socket2 output;
        // there is no `windowfloating` event — it is `changefloatingmode`)
        this.ipc.onEventNamed([
            'openwindow', 'closewindow', 'movewindow', 'windowtitle',
            'changefloatingmode', 'fullscreen', 'pin',
        ], () => this.refreshWindows());

        // Workspace events: active workspace per monitor may have changed
        this.ipc.onEventNamed([
            'workspace', 'workspaceremoved', 'workspacechanged',
            'createworkspace', 'destroyworkspace', 'moveworkspace',
        ], () => this.refreshMonitors());

        // Focus: activewindowv2 carries the focused window's address
        this.ipc.onEventNamed('activewindowv2', data => {
            this.focusedWindowAddress = data || null;
            this.emit();
        });

        // Monitor events (handled by monitor manager, but we need to refresh)
        this.ipc.onEventNamed(['monitoradded', 'monitorremoved', 'monitorchanged'], () => {
            this.refreshMonitors();
        });
    }

    private async refreshWindows(): Promise<void> {
        try {
            this.windows = await getWindows();
            this.emit();
        } catch (e) {
            this.logger.error(`Failed to refresh windows: ${e}`);
        }
    }

    private async refreshMonitors(): Promise<void> {
        try {
            this.monitorState = await getMonitors();
            this.activeWsByMonitor = new Map(this.monitorState.map(m => [m.id, m.activeWorkspace.id]));
            this.emit();
        } catch (e) {
            this.logger.error(`Failed to refresh monitors: ${e}`);
        }
    }

    private computeMonitorFacts(mon: {index: number; hyprId: number; width: number; height: number}): MonitorWindowFacts {
        const monitor = this.monitorState.find(m => m.id === mon.hyprId);
        if (!monitor) {
            return {monitorIndex: mon.index, covered: false, focused: false, windowCount: 0};
        }

        // Windows on this monitor's active workspace
        const activeWsId = this.activeWsByMonitor.get(mon.hyprId) ?? -1;

        const winsOnMon = this.windows.filter(w =>
            w.monitor === mon.hyprId &&
            w.mapped &&
            !w.hidden &&
            !w.pseudo &&
            w.workspace.id === activeWsId
        );

        let covered = false;
        let focused = false;

        for (const win of winsOnMon) {
            if (win.address === this.focusedWindowAddress) focused = true;

            switch (this.mode) {
                case 'never':
                    covered = false;
                    break;
                case 'fullscreen':
                    if (win.fullscreen === 2) covered = true;
                    break;
                case 'maximized':
                    if (this.isMaximized(win, monitor)) covered = true;
                    break;
                case 'focused':
                    if (this.isMaximized(win, monitor) || win.address === this.focusedWindowAddress) covered = true;
                    break;
            }
            if (covered) break;
        }

        return {
            monitorIndex: mon.index,
            covered,
            focused,
            windowCount: winsOnMon.length,
        };
    }

    /**
     * True when a TILED window covers the monitor per the layout (fullscreen,
     * maximized, or single window filling the workspace). Floating windows
     * never pause on their own here — even screen-sized ones (product rule);
     * real fullscreen (fs=2, rendered fullscreen by Hyprland) is handled
     * separately by the caller.
     */
    private isMaximized(win: HyprWindow, monitor: {width: number; height: number; id: number}): boolean {
        if (win.floating) return false;
        const mon = this.monitorState.find(m => m.id === monitor.id);
        if (mon && windowCoversMonitor(win, mon)) return true;
        // Fallback without live monitor geometry: single tiled window fills the screen
        const wsWins = this.windows.filter(w =>
            w.workspace.id === win.workspace.id &&
            w.monitor === monitor.id &&
            w.mapped && !w.hidden && !w.pseudo
        );
        return wsWins.length === 1 && wsWins[0].address === win.address;
    }

    private emit(): void {
        const facts = this.getFacts();
        for (const cb of this.callbacks) {
            try { cb(facts); } catch (e) { this.logger.error(`Window facts callback failed: ${e}`); }
        }
    }

    dispose(): void {
        if (this.pollTimer) {
            GLib.source_remove(this.pollTimer);
            this.pollTimer = 0;
        }
        this.callbacks.clear();
    }
}