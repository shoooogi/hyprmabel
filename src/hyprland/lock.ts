import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {HyprlandIPC} from './ipc.js';
import {makeLogger} from '../common/log.js';
import type {Logger} from '../common/log.js';

const log = makeLogger('[mabel-hyprland]');

/** Lock state. */
export type LockState = 'unlocked' | 'locked' | 'dpms-off';

/** Callback for lock state changes. */
export type LockCallback = (state: LockState) => void;

/** Manages lock/DPMS detection via logind + hypridle + hyprlock. */
export class HyprlandLockManager {
    private readonly logger: Logger;
    private state: LockState = 'unlocked';
    private readonly callbacks = new Set<LockCallback>();
    private logindProxy: Gio.DBusProxy | null = null;
    private hypridleListener: (() => void) | null = null;
    private checkTimer: number | null = null;

    constructor(
        private readonly ipc: HyprlandIPC,
        logger: Logger = log
    ) {
        this.logger = logger;
        this.setupLogind();
        this.setupHypridle();
        this.startPeriodicCheck();
    }

    /** Get current lock state. */
    getState(): LockState {
        return this.state;
    }

    /** Subscribe to lock state changes. */
    onChange(cb: LockCallback): () => void {
        this.callbacks.add(cb);
        return () => this.callbacks.delete(cb);
    }

    private setupLogind(): void {
        try {
            const bus = Gio.bus_get_sync(Gio.BusType.SYSTEM, null);
            this.logindProxy = new Gio.DBusProxy({
                g_connection: bus,
                g_name: 'org.freedesktop.login1',
                g_object_path: '/org/freedesktop/login1',
                g_interface_name: 'org.freedesktop.login1.Manager',
                g_flags: Gio.DBusProxyFlags.NONE,
            });

            this.logindProxy.connect('g-signal', (_proxy, sender, signalName, params) => {
                if (signalName === 'SessionLocked' || signalName === 'SessionUnlocked') {
                    const [sessionPath] = params.deepUnpack() as [string];
                    this.logger.debug(`logind ${signalName}: ${sessionPath}`);
                    this.updateFromLogind();
                }
            });

            this.updateFromLogind();
        } catch (e) {
            this.logger.warn(`logind setup failed: ${e}`);
        }
    }

    private updateFromLogind(): void {
        if (!this.logindProxy) return;
        try {
            const sid = GLib.getenv('XDG_SESSION_ID');
            if (!sid) return; // no session id: rely on hyprlock pgrep + hypridle events
            // Get current session
            const result = this.logindProxy.call_sync('GetSession',
                new GLib.Variant('(s)', [sid]), Gio.DBusCallFlags.NONE, -1, null);
            const sessionPath = (result.deepUnpack() as [string])[0];

            const bus = Gio.bus_get_sync(Gio.BusType.SYSTEM, null);
            const sessionProxy = new Gio.DBusProxy({
                g_connection: bus,
                g_name: 'org.freedesktop.login1',
                g_object_path: sessionPath,
                g_interface_name: 'org.freedesktop.login1.Session',
                g_flags: Gio.DBusProxyFlags.NONE,
            });

            const getResult = sessionProxy.call_sync('Get',
                new GLib.Variant('(ss)', ['org.freedesktop.login1.Session', 'LockedHint']),
                Gio.DBusCallFlags.NONE, -1, null);
            const lockedHint = (getResult.deepUnpack() as [boolean])[0];

            this.setState(lockedHint ? 'locked' : 'unlocked');
        } catch (e) {
            this.logger.debug(`logind query failed: ${e}`);
        }
    }

    private setupHypridle(): void {
        // Listen for hypridle events via IPC
        // hypridle emits: "idle" (DPMS off), "resume" (wake), "lock" (lock screen)
        this.hypridleListener = this.ipc.onEventNamed(['idle', 'resume', 'lock'], (data) => {
            // The event name is in the callback closure, but we need to know which one
            // We'll handle this by checking the event name in a wrapper
        });

        // Better: register specific handlers
        this.ipc.onEventNamed('idle', () => this.setState('dpms-off'));
        this.ipc.onEventNamed('resume', () => {
            // Resume from idle - check if still locked
            this.updateFromLogind();
            if (this.state === 'dpms-off') this.setState('unlocked');
        });
        this.ipc.onEventNamed('lock', () => this.setState('locked'));
    }

    private startPeriodicCheck(): void {
        // Fallback: periodically check hyprlock process and logind
        this.checkTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 5000, () => {
            this.checkHyprlock();
            this.updateFromLogind();
            return GLib.SOURCE_CONTINUE;
        });
    }

    private checkHyprlock(): void {
        try {
            // Check if hyprlock is running; Subprocess.new (not the ctor form,
            // whose wait_async reports a wrong exit status)
            const proc = Gio.Subprocess.new(['pgrep', '-x', 'hyprlock'],
                Gio.SubprocessFlags.STDOUT_PIPE);
            proc.wait_async(null, (_p: any, res: Gio.AsyncResult) => {
                try {
                    proc.wait_finish(res);
                    const running = proc.get_exit_status() === 0;
                    if (running && this.state === 'unlocked') {
                        this.setState('locked');
                    } else if (!running && this.state === 'locked') {
                        // hyprlock exited, might be unlocked
                        this.updateFromLogind();
                    }
                } catch {
                    // ignore
                }
            });
        } catch {
            // ignore
        }
    }

    private setState(newState: LockState): void {
        if (newState === this.state) return;
        this.logger.info(`Lock state: ${this.state} -> ${newState}`);
        this.state = newState;
        for (const cb of this.callbacks) {
            try { cb(newState); } catch (e) { this.logger.error(`Lock callback failed: ${e}`); }
        }
    }

    dispose(): void {
        if (this.checkTimer !== null) {
            GLib.source_remove(this.checkTimer);
            this.checkTimer = null;
        }
        this.hypridleListener?.();
        this.callbacks.clear();
    }
}