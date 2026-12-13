import Gtk from 'gi://Gtk?version=4.0';
import Gdk from 'gi://Gdk?version=4.0';
import cairo from 'cairo';
import type {FitMode} from '../common/fit-mode.js';

// Gtk4LayerShell has no TypeScript types; import dynamically
const Gtk4LayerShell = (globalThis as any).imports.gi.Gtk4LayerShell;

const CONTENT_FIT: Record<FitMode, Gtk.ContentFit> = {
    fill: Gtk.ContentFit.COVER,
    fit: Gtk.ContentFit.CONTAIN,
    stretch: Gtk.ContentFit.FILL,
    original: Gtk.ContentFit.SCALE_DOWN,
};

const offloadPolicy = (enabled: boolean): Gtk.GraphicsOffloadEnabled =>
    enabled ? Gtk.GraphicsOffloadEnabled.ENABLED : Gtk.GraphicsOffloadEnabled.DISABLED;

/** Layer-shell window for video background (click-through, no focus, behind everything). */
export class MonitorWindow {
    private readonly window: Gtk.Window;
    private readonly picture: Gtk.Picture;
    private readonly offload: Gtk.GraphicsOffload;
    private monitor: Gdk.Monitor | null = null;
    private monitorHandler = 0;

    constructor(app: Gtk.Application, monitorIndex: number, paintable: Gdk.Paintable | null, fit: FitMode,
        offload: boolean, private readonly onMonitorSize: (width: number, height: number) => void = () => {}) {
        this.picture = new Gtk.Picture({
            paintable,
            content_fit: CONTENT_FIT[fit],
            can_focus: false,
        });

        this.offload = new Gtk.GraphicsOffload({
            child: this.picture,
            black_background: true,
            enabled: offloadPolicy(offload),
            can_focus: false,
            focusable: false,
        });

        // Use a plain Gtk.Window (not ApplicationWindow) for layer-shell
        this.window = new Gtk.Window({
            application: app,
            title: `mabel-monitor-${monitorIndex}`,
            decorated: false,
            default_width: 1280,
            default_height: 720,
            can_focus: false,
            focusable: false,
            child: this.offload,
        });

        // Initialize layer-shell: must be called before window is realized
        Gtk4LayerShell.init_for_window(this.window);
        Gtk4LayerShell.set_layer(this.window, Gtk4LayerShell.Layer.BACKGROUND);
        Gtk4LayerShell.set_keyboard_mode(this.window, Gtk4LayerShell.KeyboardMode.NONE);
        Gtk4LayerShell.set_exclusive_zone(this.window, -1);
        // Anchor to all edges to cover the entire monitor
        Gtk4LayerShell.set_anchor(this.window, Gtk4LayerShell.Edge.TOP, true);
        Gtk4LayerShell.set_anchor(this.window, Gtk4LayerShell.Edge.BOTTOM, true);
        Gtk4LayerShell.set_anchor(this.window, Gtk4LayerShell.Edge.LEFT, true);
        Gtk4LayerShell.set_anchor(this.window, Gtk4LayerShell.Edge.RIGHT, true);
        // set_monitor takes a Gdk.Monitor, not the output index the renderer passes
        const display = Gdk.Display.get_default();
        const gdkMonitor = display ? (display.get_monitors().get_item(monitorIndex) as Gdk.Monitor | null) : null;
        if (!gdkMonitor) throw new Error(`no Gdk monitor for index ${monitorIndex}`);
        // shortcut: Hyprland output ids are assumed to match GDK enumeration order; revisit if a
        // monitor ever shows its video on the wrong screen
        Gtk4LayerShell.set_monitor(this.window, gdkMonitor);

        // Monitor geometry changes (for physical size reporting)
        this.followMonitor(gdkMonitor);

        // Empty input region: clicks go through to whatever is below.
        this.window.connect('map', () => {
            this.window.get_surface()?.set_input_region(new cairo.Region());
        });

        this.window.present();
    }

    /** GraphicsOffload policy of this window (not proof that a frame was actually offloaded). */
    get offloadPolicy(): 'ENABLED' | 'DISABLED' {
        return this.offload.get_enabled() === Gtk.GraphicsOffloadEnabled.ENABLED ? 'ENABLED' : 'DISABLED';
    }

    setFit(fit: FitMode): void {
        this.picture.set_content_fit(CONTENT_FIT[fit]);
    }

    /** Takes effect on the next frame: GTK then composites the video itself (or hands it over again). */
    setOffload(enabled: boolean): void {
        this.offload.set_enabled(offloadPolicy(enabled));
    }

    destroy(): void {
        this.followMonitor(null);
        this.window.destroy();
    }

    private followMonitor(monitor: Gdk.Monitor | null): void {
        if (this.monitor && this.monitorHandler !== 0)
            this.monitor.disconnect(this.monitorHandler);
        this.monitor = monitor;
        this.monitorHandler = 0;
        if (!monitor)
            return;
        this.monitorHandler = monitor.connect('notify::geometry', () => this.fitMonitor());
        this.fitMonitor();
    }

    private fitMonitor(): void {
        if (!this.monitor)
            return;
        const geo = this.monitor.get_geometry();
        // The constraint goes on the window's direct child (the offload widget).
        this.offload.set_size_request(geo.width, geo.height);
        // Geometry is in logical pixels; effects drawn at screen resolution need the physical size.
        const scale = this.monitor.get_scale();
        this.onMonitorSize(Math.round(geo.width * scale), Math.round(geo.height * scale));
    }
}