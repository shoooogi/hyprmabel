import {BackgroundKeeper, BackgroundKey, SavedBackground} from '../core/background.js';
import {HyprlandWallpaper} from './wallpaper.js';
import {HyprlandMonitorManager} from './monitors.js';
import {isOwnFrame} from '../common/frames.js';
import type {Logger} from '../common/log.js';

/** Hyprland-specific BackgroundSettings implementation using HyprlandWallpaper. */
export class HyprlandBackgroundSettings {
    private readonly logger: Logger;

    constructor(logger: Logger) {
        this.logger = logger;
    }

    userValue(key: BackgroundKey): string | null {
        // Hyprland doesn't have a global "user wallpaper" concept like GNOME.
        // We track it internally via the wallpaper manager's saved state.
        return null;
    }

    set(key: BackgroundKey, value: string): void {
        this.logger.debug(`BackgroundSettings.set(${key}, ${value}) - no-op`);
    }

    reset(key: BackgroundKey): void {
        this.logger.debug(`BackgroundSettings.reset(${key}) - no-op`);
    }

    watch(cb: (key: BackgroundKey) => void): () => void {
        // No settings to watch in Hyprland; wallpaper changes are explicit
        return () => {};
    }
}

/** Hyprland-specific SavedBackgroundStore that uses the wallpaper's saved state. */
export class HyprlandSavedBackgroundStore {
    private saved: SavedBackground | null = null;
    private readonly logger: Logger;

    constructor(logger: Logger) {
        this.logger = logger;
    }

    load(): SavedBackground | null {
        return this.saved;
    }

    save(saved: SavedBackground): void {
        this.saved = saved;
        this.logger.debug('Saved background stored');
    }

    clear(): void {
        this.saved = null;
        this.logger.debug('Saved background cleared');
    }
}

/** Creates a BackgroundKeeper for Hyprland that delegates to HyprlandWallpaper. */
export function createHyprlandBackgroundKeeper(
    wallpaper: HyprlandWallpaper,
    monitorManager: HyprlandMonitorManager,
    logger: Logger
): BackgroundKeeper {
    const settings = new HyprlandBackgroundSettings(logger);
    const store = new HyprlandSavedBackgroundStore(logger);

    return new BackgroundKeeper(settings, store, uri => isOwnFrame(uri, wallpaper.getCacheDir()));
}