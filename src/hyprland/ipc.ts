import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {makeLogger} from '../common/log.js';
import type {Logger} from '../common/log.js';

const log = makeLogger('[mabel-hyprland]');

/** Hyprland IPC event from socket2. */
export interface HyprlandEvent {
    name: string;
    data: string;
}

/** Parsed window info from `hyprctl clients -j`. */
export interface HyprWindow {
    address: string;
    mapped: boolean;
    hidden: boolean;
    at: [number, number];
    size: [number, number];
    workspace: {id: number; name: string};
    floating: boolean;
    pseudo: boolean;
    monitor: number;
    class: string;
    title: string;
    initialClass: string;
    initialTitle: string;
    pid: number;
    xwayland: boolean;
    pinned: boolean;
    fullscreen: number; // 0 = none, 1 = fullscreen, 2 = maximized?
    fullscreenClient: string | null;
    grouped: string[];
    tags: string[];
    swallowing: string | null;
    focusHistoryID: number;
    inhibitingIdle: boolean;
}

/** Parsed monitor info from `hyprctl monitors -j`. */
export interface HyprMonitor {
    id: number;
    name: string;
    description: string;
    make: string;
    model: string;
    serial: string;
    activeWorkspace: {id: number; name: string};
    reserved: [number, number, number, number];
    scale: number;
    transform: number;
    focused: boolean;
    dpmsStatus: boolean;
    vrr: boolean;
    active: boolean;
    x: number;
    y: number;
    width: number;
    height: number;
    refreshRate: number;
}

/** Parsed workspace info from `hyprctl workspaces -j`. */
export interface HyprWorkspace {
    id: number;
    name: string;
    monitor: string;
    monitorID: number;
    windows: number;
    hasfullscreen: boolean;
    lastwindow: string | null;
    lastwindowtitle: string | null;
}

/** Callback for parsed events. */
export type EventCallback = (event: HyprlandEvent) => void;

/** Connects to Hyprland's socket2 (event stream) and parses events. */
export class HyprlandIPC {
    private readonly socketPath: string;
    private client: Gio.SocketClient | null = null;
    private connection: Gio.SocketConnection | null = null;
    private readonly callbacks = new Set<EventCallback>();
    private reconnectTimer: number | null = null;
    private readonly instanceSig: string;
    private destroyed = false;

    constructor(private readonly logger: Logger = log) {
        this.instanceSig = GLib.getenv('HYPRLAND_INSTANCE_SIGNATURE') ?? '';
        const runtimeDir = GLib.get_user_runtime_dir();
        this.socketPath = `${runtimeDir}/hypr/${this.instanceSig}/.socket2.sock`;
        this.logger.debug(`Hyprland IPC socket: ${this.socketPath}`);
    }

    /** Start listening for events. */
    connect(): void {
        if (this.destroyed) return;
        this.doConnect();
    }

    private doConnect(): void {
        if (this.destroyed) return;

        const socket = new Gio.UnixSocketAddress({path: this.socketPath});
        this.client = new Gio.SocketClient();
        // No socket timeout: socket2 is an idle event stream and must never time out

        (this.client as any).connect_async(socket, null, (client: any, res: Gio.AsyncResult) => {
            try {
                this.connection = client.connect_finish(res);
                this.logger.info('Connected to Hyprland IPC socket2');
                this.readLoop();
            } catch (e) {
                this.logger.warn(`Failed to connect to Hyprland IPC: ${e}`);
                this.scheduleReconnect();
            }
        });
    }

    private readLoop(): void {
        if (!this.connection || this.destroyed) return;

        const stream = this.connection.get_input_stream();
        const dataStream = new Gio.DataInputStream({base_stream: stream});

        const readLine = (): void => {
            if (this.destroyed) return;
            (dataStream as any).read_line_async(GLib.PRIORITY_DEFAULT, null, (ds: any, res: Gio.AsyncResult) => {
                try {
                    const [line] = ds.read_line_finish(res);
                    if (line === null) {
                        this.logger.info('Hyprland IPC connection closed');
                        this.onDisconnect();
                        return;
                    }
                    const text = new TextDecoder().decode(line).trim();
                    if (text) this.parseAndEmit(text);
                    readLine();
                } catch (e) {
                    this.logger.error(`IPC read error: ${e}`);
                    this.onDisconnect();
                }
            });
        };
        readLine();
    }

    private parseAndEmit(line: string): void {
        // Format: "eventname>>data"
        const idx = line.indexOf('>>');
        if (idx < 0) return;
        const name = line.slice(0, idx);
        const data = line.slice(idx + 2);
        const event: HyprlandEvent = {name, data};
        for (const cb of this.callbacks) {
            try {
                cb(event);
            } catch (e) {
                this.logger.error(`Event callback failed: ${e}`);
            }
        }
    }

    private onDisconnect(): void {
        this.connection = null;
        this.client = null;
        if (!this.destroyed) this.scheduleReconnect();
    }

    private scheduleReconnect(): void {
        if (this.reconnectTimer !== null) return;
        this.reconnectTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2000, () => {
            this.reconnectTimer = null;
            // Check if instance signature changed (Hyprland restarted)
            const newSig = GLib.getenv('HYPRLAND_INSTANCE_SIGNATURE') ?? '';
            if (newSig !== this.instanceSig) {
                this.logger.info('Hyprland instance signature changed, reconnecting...');
                // Note: we can't easily change socketPath after construction
                // The daemon should recreate the IPC object on signature change
            }
            this.doConnect();
            return GLib.SOURCE_REMOVE;
        });
    }

    /** Register a callback for all events. */
    onEvent(cb: EventCallback): () => void {
        this.callbacks.add(cb);
        return () => this.callbacks.delete(cb);
    }

    /** Register a callback for specific event names. */
    onEventNamed(names: string | string[], cb: (data: string) => void): () => void {
        const set = new Set(Array.isArray(names) ? names : [names]);
        const wrapper = (event: HyprlandEvent) => {
            if (set.has(event.name)) cb(event.data);
        };
        return this.onEvent(wrapper);
    }

    destroy(): void {
        this.destroyed = true;
        if (this.reconnectTimer !== null) {
            GLib.source_remove(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        (this.connection as any)?.close(null);
        this.connection = null;
        this.client = null;
        this.callbacks.clear();
    }
}

/** Runs a `hyprctl` command and returns parsed JSON (synchronous version for use before main loop). */
export function hyprctlJson<T>(args: string[]): Promise<T> {
    return new Promise((resolve, reject) => {
        const proc = Gio.Subprocess.new(['hyprctl', '-j', ...args], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        try {
            // Use synchronous communicate to avoid main loop requirement
            const result = proc.communicate_utf8(null, null);
            const [, stdout, stderr] = result;
            if (proc.get_exit_status() !== 0) {
                reject(new Error(`hyprctl ${args.join(' ')} failed: ${stderr}`));
                return;
            }
            resolve(JSON.parse(stdout) as T);
        } catch (e) {
            reject(e);
        }
    });
}

/** Gets all monitors with stable physical IDs. */
export async function getMonitors(): Promise<HyprMonitor[]> {
    return hyprctlJson<HyprMonitor[]>(['monitors']);
}

/** Gets all windows (clients). */
export async function getWindows(): Promise<HyprWindow[]> {
    return hyprctlJson<HyprWindow[]>(['clients']);
}

/** Gets all workspaces. */
export async function getWorkspaces(): Promise<HyprWorkspace[]> {
    return hyprctlJson<HyprWorkspace[]>(['workspaces']);
}

/** Computes a stable monitor ID from EDID data (make:model:serial). */
export function monitorId(mon: HyprMonitor): string {
    const parts = [mon.make, mon.model, mon.serial].filter(Boolean);
    if (parts.length === 3) return parts.join(':');
    // Fallback: use name (connector) + description hash
    return `${mon.name}@${mon.description}`;
}

/** Checks if a window covers a monitor (fullscreen or maximized on that monitor). */
/**
 * True when the window visually covers most of the monitor: the on-screen
 * intersection of its rectangle with the monitor is >= 85% of the monitor
 * area. Deliberately geometric — Hyprland keeps `fullscreen` set after
 * togglefloating, so trusting that flag paused the video for small floats.
 */
export function windowCoversMonitor(win: HyprWindow, monitor: HyprMonitor): boolean {
    if (!win.mapped || win.hidden || win.pseudo) return false;
    if (win.monitor !== monitor.id) return false;
    const [x, y] = win.at ?? [0, 0];
    const [w, h] = win.size ?? [0, 0];
    const ix = Math.max(0, Math.min(x + w, monitor.width) - Math.max(x, 0));
    const iy = Math.max(0, Math.min(y + h, monitor.height) - Math.max(y, 0));
    return ix * iy >= 0.85 * monitor.width * monitor.height;
}