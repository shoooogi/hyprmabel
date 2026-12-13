import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {HyprlandMonitorManager, HyprlandMonitorInfo} from './monitors.js';
import {makeLogger} from '../common/log.js';
import type {Logger} from '../common/log.js';
import {isOwnFrame} from '../common/frames.js';

const log = makeLogger('[mabel-hyprland]');

/** Wallpaper backend type. */
export type WallpaperBackend = 'hyprpaper' | 'awww' | 'swww' | 'swaybg';

/** Saved wallpaper state for restoration. */
export interface SavedWallpaper {
    /** Monitor physical ID -> wallpaper path */
    monitors: Record<string, string>;
    /** Whether we have a saved state */
    hasSaved: boolean;
}

/** Wallpaper manager using hyprpaper (preferred) or fallbacks. */
export class HyprlandWallpaper {
    private readonly backend: WallpaperBackend;
    private readonly cacheDir: string;
    private saved: SavedWallpaper = {monitors: {}, hasSaved: false};
    private readonly logger: Logger;

    constructor(
        private readonly monitorManager: HyprlandMonitorManager,
        cacheDir: string,
        logger: Logger = log
    ) {
        this.cacheDir = cacheDir;
        this.logger = logger;
        this.backend = this.detectBackend();
        this.logger.info(`Wallpaper backend: ${this.backend}`);
    }

    getCacheDir(): string {
        return this.cacheDir;
    }

    private detectBackend(): WallpaperBackend {
        // Check hyprpaper first (native to Hyprland)
        if (GLib.find_program_in_path('hyprctl')) {
            try {
                const proc = new Gio.Subprocess({
                    argv: ['hyprctl', 'hyprpaper', 'listloaded'],
                    flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
                });
                proc.wait_async(null, () => {});
                return 'hyprpaper';
            } catch {
                // ignore
            }
        }
        if (GLib.find_program_in_path('awww')) return 'awww';
        if (GLib.find_program_in_path('swww')) return 'swww';
        return 'swaybg';
    }

    /** Preload a wallpaper image for all monitors (or specific ones). */
    async preload(imagePath: string, monitors?: HyprlandMonitorInfo[]): Promise<boolean> {
        const targetMonitors = monitors ?? this.monitorManager.getMonitors();
        switch (this.backend) {
            case 'hyprpaper':
                return this.preloadHyprpaper(imagePath, targetMonitors);
            case 'awww':
                return this.preloadAwww(imagePath, targetMonitors);
            case 'swww':
                return this.preloadSwww(imagePath, targetMonitors);
            case 'swaybg':
                return this.preloadSwaybg(imagePath, targetMonitors);
        }
    }

    /** Set the preloaded wallpaper as active. */
    async setWallpaper(imagePath: string, monitors?: HyprlandMonitorInfo[]): Promise<boolean> {
        const targetMonitors = monitors ?? this.monitorManager.getMonitors();
        switch (this.backend) {
            case 'hyprpaper':
                return this.setHyprpaper(imagePath, targetMonitors);
            case 'awww':
                return this.setAwww(imagePath, targetMonitors);
            case 'swww':
                return this.setSwww(imagePath, targetMonitors);
            case 'swaybg':
                return this.setSwaybg(imagePath, targetMonitors);
        }
    }

    /** Show a frame (preload + set in one go for simplicity). */
    async showFrame(imagePath: string, monitors?: HyprlandMonitorInfo[]): Promise<void> {
        // Save current wallpapers before first change
        if (!this.saved.hasSaved) {
            await this.saveCurrentWallpapers(monitors);
        }
        await this.preload(imagePath, monitors);
        await this.setWallpaper(imagePath, monitors);
    }

    /** Restore saved wallpapers. */
    async restore(): Promise<void> {
        if (!this.saved.hasSaved) return;
        this.logger.info('Restoring user wallpapers');
        for (const [physId, path] of Object.entries(this.saved.monitors)) {
            const mon = this.monitorManager.getMonitorByPhysId(physId);
            if (mon) {
                await this.setWallpaper(path, [mon]);
            }
        }
        this.saved = {monitors: {}, hasSaved: false};
    }

    /** Detach without restoring (for lock screen). */
    detach(): void {
        this.logger.info('Detaching wallpaper (keeping Mabel frame for lock screen)');
        // Don't restore, don't clear saved
    }

    private async saveCurrentWallpapers(monitors?: HyprlandMonitorInfo[]): Promise<void> {
        const targetMonitors = monitors ?? this.monitorManager.getMonitors();
        this.saved = {monitors: {}, hasSaved: false};

        for (const mon of targetMonitors) {
            try {
                const current = await this.getCurrentWallpaper(mon);
                if (current && !isOwnFrame(current, this.cacheDir)) {
                    this.saved.monitors[mon.physId] = current;
                    this.logger.debug(`Saved wallpaper for ${mon.physId}: ${current}`);
                }
            } catch (e) {
                this.logger.warn(`Failed to get current wallpaper for ${mon.physId}: ${e}`);
            }
        }
        this.saved.hasSaved = Object.keys(this.saved.monitors).length > 0;
    }

    private async getCurrentWallpaper(mon: HyprlandMonitorInfo): Promise<string | null> {
        switch (this.backend) {
            case 'hyprpaper':
                return this.getCurrentHyprpaper(mon);
            case 'awww':
                return this.getCurrentAwww(mon);
            case 'swww':
                return this.getCurrentSwww(mon);
            case 'swaybg':
                return null; // swaybg doesn't support query
        }
    }

    // --- hyprpaper backend ---

    private async preloadHyprpaper(imagePath: string, monitors: HyprlandMonitorInfo[]): Promise<boolean> {
        // hyprpaper: preload with `hyprctl hyprpaper preload <path>`
        // then set per monitor with `hyprctl hyprpaper wallpaper <monitor>,<path>`
        try {
            await this.runHyprctl(['hyprpaper', 'preload', imagePath]);
            return true;
        } catch (e) {
            this.logger.error(`hyprpaper preload failed: ${e}`);
            return false;
        }
    }

    private async setHyprpaper(imagePath: string, monitors: HyprlandMonitorInfo[]): Promise<boolean> {
        try {
            for (const mon of monitors) {
                await this.runHyprctl(['hyprpaper', 'wallpaper', `${mon.connector},${imagePath}`]);
            }
            return true;
        } catch (e) {
            this.logger.error(`hyprpaper set failed: ${e}`);
            return false;
        }
    }

    private async getCurrentHyprpaper(mon: HyprlandMonitorInfo): Promise<string | null> {
        try {
            const output = await this.runHyprctlJson<{wallpapers: Record<string, string>}>(['hyprpaper', 'listactive']);
            return output.wallpapers[mon.connector] ?? null;
        } catch {
            return null;
        }
    }

    // --- awww backend ---

    private async preloadAwww(imagePath: string, monitors: HyprlandMonitorInfo[]): Promise<boolean> {
        // awww uses DBus, but we can use CLI if available
        return true; // awww doesn't need preload
    }

    private async setAwww(imagePath: string, monitors: HyprlandMonitorInfo[]): Promise<boolean> {
        // awww: `awww set <path> --output <connector>`
        try {
            for (const mon of monitors) {
                await this.runCmd(['awww', 'set', imagePath, '--output', mon.connector]);
            }
            return true;
        } catch (e) {
            this.logger.error(`awww set failed: ${e}`);
            return false;
        }
    }

    private async getCurrentAwww(mon: HyprlandMonitorInfo): Promise<string | null> {
        return null; // awww query not straightforward
    }

    // --- swww backend ---

    private async preloadSwww(imagePath: string, monitors: HyprlandMonitorInfo[]): Promise<boolean> {
        return true; // swww doesn't need preload
    }

    private async setSwww(imagePath: string, monitors: HyprlandMonitorInfo[]): Promise<boolean> {
        try {
            for (const mon of monitors) {
                await this.runCmd(['swww', 'img', imagePath, '--outputs', mon.connector]);
            }
            return true;
        } catch (e) {
            this.logger.error(`swww set failed: ${e}`);
            return false;
        }
    }

    private async getCurrentSwww(mon: HyprlandMonitorInfo): Promise<string | null> {
        return null;
    }

    // --- swaybg backend (fallback, single monitor only) ---

    private async preloadSwaybg(imagePath: string, monitors: HyprlandMonitorInfo[]): Promise<boolean> {
        return true;
    }

    private async setSwaybg(imagePath: string, monitors: HyprlandMonitorInfo[]): Promise<boolean> {
        try {
            // swaybg only supports one output at a time; use first monitor
            const mon = monitors[0];
            if (!mon) return false;
            // Kill existing swaybg
            await this.runCmd(['pkill', '-x', 'swaybg']);
            // Start new swaybg
            const proc = new Gio.Subprocess({
                argv: ['swaybg', '-i', imagePath, '-m', 'fill'],
                flags: Gio.SubprocessFlags.NONE,
            });
            // Don't wait; it runs in background
            return true;
        } catch (e) {
            this.logger.error(`swaybg set failed: ${e}`);
            return false;
        }
    }

    private async getCurrentSwaybg(mon: HyprlandMonitorInfo): Promise<string | null> {
        return null;
    }

    // --- helpers ---

    private runHyprctl(args: string[]): Promise<void> {
        return this.runCmd(['hyprctl', ...args]);
    }

    private async runHyprctlJson<T>(args: string[]): Promise<T> {
        const proc = new Gio.Subprocess({
            argv: ['hyprctl', '-j', ...args],
            flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
        });
        const [stdout] = await proc.communicate_utf8_async(null, null);
        if (proc.get_exit_status() !== 0) {
            const [, stderr] = await proc.communicate_utf8_async(null, null);
            throw new Error(`hyprctl ${args.join(' ')} failed: ${stderr}`);
        }
        return JSON.parse(stdout) as T;
    }

    private runCmd(argv: string[]): Promise<void> {
        return new Promise((resolve, reject) => {
            const proc = new Gio.Subprocess({
                argv,
                flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
            });
            proc.wait_async(null, (_p, res) => {
                try {
                    proc.wait_finish(res);
                    if (proc.get_exit_status() !== 0) {
                        proc.communicate_utf8_async(null, null).then(([, stderr]) => {
                            reject(new Error(`${argv[0]} failed: ${stderr}`));
                        });
                    } else {
                        resolve();
                    }
                } catch (e) {
                    reject(e);
                }
            });
        });
    }
}