import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import {makeLogger} from '../common/log.js';
import {setCatalog, _} from '../common/i18n.js';
import {applyLanguage, listLanguages} from '../common/i18n-files.js';
import {PlaybackPolicy, parseWindowPauseMode, parseBatteryPauseMode, type PausePrefs} from '../core/pause-policy.js';
import {resolveOutputs, stillPlan, type MonitorChoices} from '../core/monitors.js';
import {gjsFrameRunner, type FrameRequest, type SpanFrameRequest} from '../wallpaper/static-wallpaper.js';
import {clampVolume} from '../core/volume.js';
import {Debouncer} from '../core/debounce.js';
import {glibScheduler} from '../core/supervisor.js';
import {watchBatteryLevel, watchOnBattery} from '../power/upower.js';
import {watchPowerSaver} from '../power/power-profile.js';
import {normalizeAscii, type AsciiSettings} from '../common/ascii.js';
import {parseFitMode} from '../common/fit-mode.js';
import {toStatusRecord} from '../common/renderer-status.js';
import {ResumeClock, parseResumeMode} from '../core/resume-clock.js';
import {soundOutput, shouldMute, type SoundPrefs} from '../core/sound.js';
import {watchOtherAudio} from '../media/other-audio.js';
import {RendererHost} from '../renderer-host/renderer-host.js';
import {runTeardown} from '../core/teardown.js';
import {HyprlandIPC} from '../hyprland/ipc.js';
import {createMonitorManager, type HyprlandMonitorManager} from '../hyprland/monitors.js';
import {HyprlandWindowFacts, type WindowPauseMode} from '../hyprland/window-facts.js';
import {HyprlandLockManager} from '../hyprland/lock.js';
import {HyprlandWallpaper} from '../hyprland/wallpaper.js';
import {MabelCLI} from '../hyprland/cli.js';
import type {Logger} from '../common/log.js';
import type {MonitorInfo} from '../core/monitors.js';
import type {Spawned} from '../core/supervisor.js';

const log = makeLogger('[mabel-daemon]');

/** Install root, derived from this module's location (<root>/daemon/main.js). */
const LIB_DIR = GLib.path_get_dirname(GLib.path_get_dirname(
    GLib.filename_from_uri(import.meta.url)[0]));

/** Daemon configuration from GSettings. */
interface DaemonConfig {
    videoUri: string;
    monitorVideos: MonitorChoices;
    fitMode: string;
    asciiMode: boolean;
    asciiCellSize: number;
    asciiGlow: number;
    asciiDarkCharacters: boolean;
    grayscaleEnabled: boolean;
    graphicsOffload: boolean;
    pauseOnWindows: WindowPauseMode;
    pauseInOverview: boolean;
    pauseOnBattery: boolean;
    batteryPauseMode: 'always' | 'below';
    batteryThreshold: number;
    pauseOnPowerSaver: boolean;
    resumeMode: 'continue' | 'restart';
    restartAfterMinutes: number;
    soundEnabled: boolean;
    soundVolume: number;
    muteWithOtherAudio: boolean;
    muteInOverview: boolean;
    soundAtSessionStart: boolean;
    language: string;
}

/** Lock resume state (carried across lock-caused restarts). */
type LockResume = Record<string, {uri: string; positionNs: number; pausedAtMs: number}>;

let lockResume: LockResume | null = null;
let manualPauseKept = false;

const nowMs = (): number => GLib.get_real_time() / 1000;

export class MabelDaemon {
    private readonly runtimeDir: string;
    private ipc: HyprlandIPC | null = null;
    private monitorManager: Awaited<ReturnType<typeof createMonitorManager>>['manager'] | null = null;
    private windowFacts: HyprlandWindowFacts | null = null;
    private lockManager: HyprlandLockManager | null = null;
    private wallpaper: HyprlandWallpaper | null = null;
    private frameRunner: ReturnType<typeof gjsFrameRunner> | null = null;
    private host: RendererHost | null = null;
    private settings: Gio.Settings | null = null;
    private policy: PlaybackPolicy | null = null;
    private clock: ResumeClock | null = null;
    private stopBattery: (() => void) | null = null;
    private stopBatteryLevel: (() => void) | null = null;
    private stopPowerSaver: (() => void) | null = null;
    private stopOtherAudio: (() => void) | null = null;

    private asciiDebouncers: Debouncer[] = [];
    private lastStillRequest: string = '';
    private otherAudio = false;
    private overviewVisible = false; // Not used in Hyprland, kept for sound mute logic
    private cliSocket: Gio.Socket | null = null;
    private cliSourceId: number = 0;
    private destroyed = false;
    /** Called after the quit command's response was sent; stops the main loop. */
    onQuit: (() => void) | null = null;

    constructor() {
        this.runtimeDir = `${GLib.get_user_runtime_dir()}/mabel`;
        GLib.mkdir_with_parents(this.runtimeDir, 0o700);
    }

    /** Main entry point. */
    async run(): Promise<void> {
        log.info('Starting Mabel daemon');

        // Load settings
        this.settings = new Gio.Settings({schema_id: 'org.mabel'});
        const poDir = Gio.File.new_for_path(`${LIB_DIR}/po`);
        applyLanguage(poDir, this.settings.get_string('language'));

        // Initialize Hyprland components
        const {ipc, manager} = await createMonitorManager(log);
        this.ipc = ipc;
        this.monitorManager = manager;

        this.windowFacts = new HyprlandWindowFacts(ipc, manager, log);
        await this.windowFacts.init();
        this.lockManager = new HyprlandLockManager(ipc, log);

        const cacheDir = `${GLib.get_user_cache_dir()}/mabel`;
        GLib.mkdir_with_parents(cacheDir, 0o700);
        this.wallpaper = new HyprlandWallpaper(manager, cacheDir, log);
        this.frameRunner = gjsFrameRunner(`${LIB_DIR}/renderer/snapshot.js`, cacheDir);

        // Start renderer host
        this.host = new RendererHost({
            compat: this.createCompat(),
            rendererMain: `${LIB_DIR}/renderer/main.js`,
            runtimeDir: this.runtimeDir,
            log,
            onStatus: status => this.settings?.set_value('renderer-status',
                new GLib.Variant('a{ss}', toStatusRecord(status))),
        });

        // Read initial config
        const config = this.readConfig();

        // Apply grayscale setting
        this.host.setGrayscale(config.grayscaleEnabled);

        // Pause policy
        const pausePrefs = this.readPausePrefs(config);
        this.clock = new ResumeClock(nowMs);
        this.clock.setMode(config.resumeMode, config.restartAfterMinutes);

        this.policy = new PlaybackPolicy(pausePrefs, (monitor, playing) => {
            if (playing) {
                this.host?.setPlaying(monitor, true, this.clock?.resumed(monitor));
            } else {
                this.clock?.paused(monitor);
                this.host?.setPlaying(monitor, false);
            }
        });

        // Wire window facts to policy
        this.windowFacts.onChange(facts => {
            this.policy?.setWindows(this.windowFacts!.toCoreFacts());
        });
        this.windowFacts.setMode(config.pauseOnWindows);
        // Seed the policy's monitor set and window facts; without this, flush()
        // iterates an empty `last` map and no pause ever reaches the renderer.
        this.syncMonitors();
        this.policy?.setWindows(this.windowFacts.toCoreFacts());

        // Lock/DPMS handling
        this.lockManager.onChange(state => {
            const isLocked = state !== 'unlocked';
            this.policy?.setLocked(isLocked);
            if (isLocked) {
                this.saveLockResume();
            }
        });

        // Battery & power
        this.stopBattery = watchOnBattery(onBattery => this.policy?.setOnBattery(onBattery), log);
        this.stopBatteryLevel = watchBatteryLevel(percent => this.policy?.setBatteryLevel(percent), log);
        this.stopPowerSaver = watchPowerSaver(active => this.policy?.setPowerSaver(active), log);

        // Sound
        this.setupSound(config);

        // Settings watchers
        this.setupSettingsWatchers(config);

        // Initial video apply
        const resumeNs = this.computeLockResume();
        this.applyVideo(resumeNs);

        // Start CLI server
        await this.startCLIServer();

        log.info('Mabel daemon ready');
    }

    private createCompat(): any { // Minimal compat interface for RendererHost
        return {
            missingApis: () => [] as string[],
            monitors: () => this.monitorManager?.getMonitors() ?? [],
            primaryMonitorIndex: () => this.monitorManager?.primaryMonitorIndex() ?? 0,
            isLocked: () => this.lockManager?.getState() === 'locked',
            spawnRenderer: (argv: string[]) => this.spawnRenderer(argv),
            watchMonitors: (cb: () => void) => this.monitorManager?.onChange(cb) ?? (() => {}),
            watchWindows: (cb: (windows: any[]) => void) => this.windowFacts?.onChange(facts => cb(facts)) ?? (() => {}),
            watchOverview: (cb: (visible: boolean) => void) => { cb(false); return () => {}; }, // No overview
            liveOverviewSupported: () => false,
            setLiveOverview: () => {},
            addPanelButton: () => ({destroy: () => {}}),
            destroy: () => {},
        };
    }

    private spawnRenderer(argv: string[]): Spawned {
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
        const proc = (launcher as any).spawnv(argv);
        const exited = new Promise<number>(resolve => {
            proc.wait_async(null, (_p: any, res: Gio.AsyncResult) => {
                try {
                    proc.wait_finish(res);
                } catch (e) {
                    log.warn(`wait_finish failed: ${e}`);
                }
                resolve(proc.get_if_signaled() ? 128 + proc.get_term_sig() : proc.get_exit_status());
            });
        });
        let exitedFlag = false;
        void exited.then(() => { exitedFlag = true; });
        return {
            pid: Number(proc.get_identifier()),
            exited,
            kill: () => { if (!exitedFlag) proc.force_exit(); },
        };
    }

    private readConfig(): DaemonConfig {
        const s = this.settings!;
        return {
            videoUri: s.get_string('video-uri'),
            monitorVideos: s.get_value('monitor-videos').deepUnpack() as MonitorChoices,
            fitMode: s.get_string('fit-mode'),
            asciiMode: s.get_boolean('ascii-mode'),
            asciiCellSize: s.get_int('ascii-cell-size'),
            asciiGlow: s.get_int('ascii-glow'),
            asciiDarkCharacters: s.get_boolean('ascii-dark-characters'),
            graphicsOffload: s.get_boolean('graphics-offload'),
            pauseOnWindows: parseWindowPauseMode(s.get_string('pause-on-windows')),
            pauseInOverview: s.get_boolean('pause-in-overview'),
            pauseOnBattery: s.get_boolean('pause-on-battery'),
            batteryPauseMode: parseBatteryPauseMode(s.get_string('battery-pause-mode')),
            batteryThreshold: s.get_int('battery-threshold'),
            pauseOnPowerSaver: s.get_boolean('pause-on-power-saver'),
            resumeMode: parseResumeMode(s.get_string('resume-mode')),
            restartAfterMinutes: s.get_int('restart-after-minutes'),
            soundEnabled: s.get_boolean('sound-enabled'),
            soundVolume: s.get_int('sound-volume'),
            muteWithOtherAudio: s.get_boolean('mute-with-other-audio'),
            muteInOverview: s.get_boolean('mute-in-overview'),
            soundAtSessionStart: s.get_boolean('sound-at-session-start'),
            grayscaleEnabled: s.get_boolean('grayscale-enabled'),
            language: s.get_string('language'),
        };
    }

    private readPausePrefs(config: DaemonConfig): PausePrefs {
        return {
            windows: config.pauseOnWindows,
            inOverview: config.pauseInOverview,
            onBattery: config.pauseOnBattery,
            batteryMode: config.batteryPauseMode,
            batteryThreshold: config.batteryThreshold,
            onPowerSaver: config.pauseOnPowerSaver,
        };
    }

    private setupSound(config: DaemonConfig): void {
        // Silence on start unless opted in
        if (!config.soundAtSessionStart && config.soundEnabled) {
            this.settings!.set_boolean('sound-enabled', false);
        }

        const readSound = (): SoundPrefs => ({
            enabled: this.settings!.get_boolean('sound-enabled'),
            volumePercent: this.settings!.get_int('sound-volume'),
            muteWithOtherAudio: this.settings!.get_boolean('mute-with-other-audio'),
            muteInOverview: this.settings!.get_boolean('mute-in-overview'),
        });

        const applyMute = (prefs = readSound()): void =>
            this.host?.setMuted(shouldMute(prefs, this.otherAudio, this.overviewVisible));

        const applySound = (): void => {
            const prefs = readSound();
            const primaryIndex = this.monitorManager?.primaryMonitorIndex() ?? 0;
            const out = soundOutput(prefs, primaryIndex);
            this.host?.setSound(out.monitor, out.volume);
            applyMute(prefs);
        };

        const syncOtherAudioWatch = (): void => {
            const prefs = readSound();
            const want = prefs.enabled && prefs.muteWithOtherAudio;
            if (want && !this.stopOtherAudio) {
                this.stopOtherAudio = watchOtherAudio(playing => {
                    try {
                        this.otherAudio = playing;
                        applySound();
                    } catch (e) {
                        log.error(`other-audio: ${e}`);
                    }
                }, log);
            } else if (!want && this.stopOtherAudio) {
                this.stopOtherAudio();
                this.stopOtherAudio = null;
                this.otherAudio = false;
            }
        };

        syncOtherAudioWatch();
        applySound();

        // Watch for sound settings changes
        for (const key of ['sound-enabled', 'sound-volume', 'mute-with-other-audio', 'mute-in-overview']) {
            this.settings!.connect(`changed::${key}`, () => {
                syncOtherAudioWatch();
                applySound();
            });
        }
    }

    private setupSettingsWatchers(config: DaemonConfig): void {
        const s = this.settings!;

        // Video / monitor changes
        for (const key of ['video-uri', 'monitor-videos']) {
            s.connect(`changed::${key}`, () => {
                this.syncMonitors();
                this.applyVideo();
            });
        }

        // Pause policy
        for (const key of ['pause-on-windows', 'pause-in-overview', 'pause-on-battery',
            'battery-pause-mode', 'battery-threshold', 'pause-on-power-saver']) {
            s.connect(`changed::${key}`, () => {
                const config = this.readConfig();
                this.policy?.setPrefs(this.readPausePrefs(config));
                this.windowFacts?.setMode(config.pauseOnWindows);
            });
        }

        // Resume mode
        for (const key of ['resume-mode', 'restart-after-minutes']) {
            s.connect(`changed::${key}`, () => {
                const config = this.readConfig();
                this.clock?.setMode(config.resumeMode, config.restartAfterMinutes);
            });
        }

        // Fit mode
        s.connect('changed::fit-mode', () => {
            const fit = parseFitMode(s.get_string('fit-mode'));
            this.host?.setFitMode(fit);
            const uri = s.get_string('video-uri');
            if (uri !== '') this.updateStillFrame(uri);
        });

        // Graphics offload
        s.connect('changed::graphics-offload', () => {
            this.host?.setOffload(s.get_boolean('graphics-offload'));
        });

        // ASCII settings (debounced)
        let appliedCell = s.get_int('ascii-cell-size');
        const applyAscii = (): void => this.host?.setAscii(s.get_boolean('ascii-mode'),
            {...normalizeAscii(appliedCell, s.get_int('ascii-glow'), s.get_boolean('ascii-dark-characters'),
                s.get_int('ascii-color-mask'), s.get_uint('ascii-background-color') as number,
                s.get_boolean('ascii-color-mask-enabled'))});
        const asciiFrame = (): void => {
            const uri = s.get_string('video-uri');
            if (uri !== '') this.updateStillFrame(uri);
        };

        this.asciiDebouncers = [new Debouncer(glibScheduler, 300), new Debouncer(glibScheduler, 500)];
        const [cellDebounce, frameDebounce] = this.asciiDebouncers;

        s.connect('changed::ascii-mode', () => {
            cellDebounce.cancel();
            frameDebounce.cancel();
            appliedCell = s.get_int('ascii-cell-size');
            applyAscii();
            asciiFrame();
        });
        s.connect('changed::ascii-cell-size', () => cellDebounce.call(() => {
            appliedCell = s.get_int('ascii-cell-size');
            applyAscii();
        }));
        for (const key of ['ascii-cell-size', 'ascii-glow', 'ascii-dark-characters', 'ascii-color-mask',
            'ascii-background-color', 'ascii-color-mask-enabled']) {
            s.connect(`changed::${key}`, () => frameDebounce.call(asciiFrame));
        }
        for (const key of ['ascii-glow', 'ascii-dark-characters', 'ascii-color-mask', 'ascii-background-color',
            'ascii-color-mask-enabled']) {
            s.connect(`changed::${key}`, applyAscii);
        }
        applyAscii();

        // Grayscale
        const applyGrayscale = (): void => this.host?.setGrayscale(s.get_boolean('grayscale-enabled'));
        s.connect('changed::grayscale-enabled', applyGrayscale);
        applyGrayscale();

        // Language
        const poDir = Gio.File.new_for_path(`${LIB_DIR}/po`);
        s.connect('changed::language', () => {
            applyLanguage(poDir, s.get_string('language'));
        });

        // Monitor hotplug
        this.monitorManager?.onChange(() => {
            this.syncMonitors();
            this.host?.setPrimary(this.monitorManager!.primaryMonitorIndex());
            this.applyVideo();
            this.updateStillFrame(s.get_string('video-uri'));
        });
    }

    private syncMonitors(): void {
        const outputs = this.currentOutputs();
        this.policy?.setMonitors([...outputs.keys()]);
    }

    private currentOutputs(): Map<number, string> {
        if (!this.monitorManager) return new Map();
        return resolveOutputs(
            this.monitorManager.getMonitors(),
            this.settings!.get_string('video-uri'),
            this.settings!.get_value('monitor-videos').deepUnpack() as MonitorChoices,
            this.monitorManager.primaryMonitorIndex()
        );
    }

    private applyVideo(startNs?: Map<number, number>): void {
        const uri = this.settings!.get_string('video-uri');
        this.host?.setPrimary(this.monitorManager!.primaryMonitorIndex());
        this.host?.setOutputs(this.currentOutputs(), startNs);
        if (uri === '') {
            this.wallpaper?.restore();
            return;
        }
        this.updateStillFrame(uri);
    }

    private updateStillFrame(uri: string): void {
        const request = this.buildStillRequest(uri);
        if (!request) return;
        const still = JSON.stringify(request);
        if (still !== this.lastStillRequest && uri !== '') {
            this.showFrame(request);
            this.lastStillRequest = still;
        }
    }

    private showFrame(request: FrameRequest | SpanFrameRequest): void {
        this.frameRunner?.run(request, r => {
            if (r.ok) {
                this.wallpaper?.showFrame(r.path);
            } else {
                log.warn(`Frame extraction failed: ${r.message}`);
                this.wallpaper?.restore();
            }
        });
    }

    private buildStillRequest(uri: string): FrameRequest | SpanFrameRequest | null {
        if (!this.monitorManager) return null;
        const fit = parseFitMode(this.settings!.get_string('fit-mode'));
        const monitors = this.monitorManager.getMonitors();
        const plan = stillPlan(monitors, this.currentOutputs(), uri);
        const ascii = this.asciiSettings();
        if (plan.kind === 'span') {
            return {canvasW: plan.canvasW, canvasH: plan.canvasH, regions: plan.regions, fallbackUri: uri, fit, ascii};
        }
        const primary = monitors.find(m => m.index === this.monitorManager!.primaryMonitorIndex());
        if (!primary) return null;
        return {videoUri: plan.uri, width: Math.round(primary.width * primary.scale),
            height: Math.round(primary.height * primary.scale), fit, ascii};
    }

    /** Current ASCII settings, or null when the mode is off (for still-frame requests). */
    private asciiSettings() {
        const s = this.settings!;
        return s.get_boolean('ascii-mode') ? normalizeAscii(
            s.get_int('ascii-cell-size'),
            s.get_int('ascii-glow'),
            s.get_boolean('ascii-dark-characters'),
            s.get_int('ascii-color-mask'),
            s.get_uint('ascii-background-color') as number,
            s.get_boolean('ascii-color-mask-enabled')
        ) : null;
    }

    private computeLockResume(): Map<number, number> | undefined {
        const resume = lockResume;
        lockResume = null;
        if (!resume || !this.monitorManager) return undefined;

        const outputs = this.currentOutputs();
        const resumeNs = new Map<number, number>();
        for (const mon of this.monitorManager.getMonitors()) {
            const entry = resume[mon.physId];
            if (!entry || outputs.get(mon.index) !== entry.uri) continue;
            this.clock!.paused(mon.index, entry.pausedAtMs);
            if (!this.clock!.wouldRestart(mon.index)) {
                resumeNs.set(mon.index, entry.positionNs);
            }
        }
        return resumeNs.size > 0 ? resumeNs : undefined;
    }

    private saveLockResume(): void {
        if (!this.monitorManager || !this.host || !this.settings) return;
        const monitors = this.monitorManager.getMonitors();
        const choices = this.settings.get_value('monitor-videos').deepUnpack() as MonitorChoices;
        const resume: LockResume = {};
        for (const [index, uri] of this.currentOutputs()) {
            const mon = monitors.find(m => m.index === index);
            if (!mon || mon.physId === '') continue;
            const positionNs = this.host.lastPosition(index);
            if (positionNs !== null) {
                resume[mon.physId] = {uri, positionNs, pausedAtMs: this.clock!.pausedSince(index) ?? nowMs()};
            }
        }
        lockResume = Object.keys(resume).length > 0 ? resume : null;
    }

    /** Start Unix socket server for CLI commands. */
    private async startCLIServer(): Promise<void> {
        const socketPath = `${this.runtimeDir}/daemon.sock`;
        try {
            GLib.unlink(socketPath);
        } catch {}

        // Create socket manually
        const socket = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT);
        const address = Gio.UnixSocketAddress.new(socketPath);
        socket.bind(address, true);
        socket.listen();
        // Non-blocking: a blocking accept() inside the timeout would freeze the main loop
        socket.set_blocking(false);

        this.cliSocket = socket;

        // Use GLib.timeout_add for polling the socket for incoming connections
        // This is more reliable than io_add_watch in GJS
        log.debug('CLI server using timeout-based polling');
        const listenerSocket = this.cliSocket;
        this.cliSourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            if (this.destroyed) return false;
            try {
                const acceptedSocket = listenerSocket.accept(null);
                if (acceptedSocket) {
                    // Create a proper SocketConnection using the factory method
                    const conn = acceptedSocket.connection_factory_create_connection();
                    log.debug('CLI connection accepted');
                    this.handleCLIConnection(conn);
                }
            } catch (e) {
                // would-block is expected on every tick with no pending client
                const isWouldBlock = e instanceof GLib.Error &&
                    e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.WOULD_BLOCK);
                if (!this.destroyed && !isWouldBlock) {
                    log.error(`CLI accept error: ${e}`);
                }
            }
            return !this.destroyed;
        });
        log.debug('CLI server timeout-based polling started');

        log.info(`CLI server listening on ${socketPath}`);
    }

    private handleCLIConnection(conn: Gio.SocketConnection): void {
        const inputStream = conn.get_input_stream();
        const outputStream = conn.get_output_stream();
        const dataStream = new Gio.DataInputStream({base_stream: inputStream});

        log.debug('CLI connection accepted');
        
        (dataStream as any).read_line_async(GLib.PRIORITY_DEFAULT, null, (ds: any, res: any) => {
            try {
                const [line] = (ds as any).read_line_finish(res);
                if (!line) {
                    log.debug('CLI connection closed by client');
                    (conn as any).close(null);
                    return;
                }
                const text = new TextDecoder().decode(line).trim();
                log.debug(`CLI command received: ${text}`);
                const request = JSON.parse(text);
                this.handleCLICommand(request).then(response => {
                    const out = JSON.stringify(response) + '\n';
                    const bytes = new GLib.Bytes(new TextEncoder().encode(out));
                    log.debug(`CLI sending response: ${out}`);
                    (outputStream as any).write_bytes_async(bytes, GLib.PRIORITY_DEFAULT, null, (os: any, r: any) => {
                        try { (os as any).write_bytes_finish(r); } catch {}
                        log.debug('CLI response sent, closing connection');
                        (conn as any).close(null);
                        // Quit only after the response reached the client
                        if (request.command === 'quit') {
                            this.shutdown();
                            this.onQuit?.();
                        }
                    });
                }, e => {
                    log.error(`CLI handler rejected: ${e}`);
                    (conn as any).close(null);
                });
            } catch (e) {
                log.error(`CLI command failed: ${e}`);
                (conn as any).close(null);
            }
        });
    }

    private async handleCLICommand(request: {command: string; args: Record<string, unknown>}): Promise<any> {
        const cmd = request.command;
        try {
            switch (cmd) {
                case 'status':
                    return {success: true, output: this.getStatus()};
                case 'toggle':
                    this.policy?.setManualPause(!this.policy!.manualPause);
                    return {success: true};
                case 'pause':
                    this.policy?.setManualPause(true);
                    return {success: true};
                case 'resume':
                    this.policy?.setManualPause(false);
                    return {success: true};
                case 'restart':
                    this.policy?.setManualPause(false);
                    for (const m of this.currentOutputs().keys()) {
                        this.host?.seekStart(m);
                    }
                    return {success: true};
                case 'volume':
                    this.settings!.set_int('sound-volume', clampVolume(request.args.percent as number));
                    return {success: true};
                case 'mute':
                    this.settings!.set_boolean('sound-enabled', !this.settings!.get_boolean('sound-enabled'));
                    return {success: true};
                case 'ascii': {
                    const mode = request.args.mode as 'on' | 'off' | null;
                    const current = this.settings!.get_boolean('ascii-mode');
                    this.settings!.set_boolean('ascii-mode', mode === 'on' ? true : mode === 'off' ? false : !current);
                    return {success: true, output: {asciiMode: this.settings!.get_boolean('ascii-mode')}};
                }
                case 'grayscale': {
                    const mode = request.args.mode as 'on' | 'off' | null;
                    const current = this.settings!.get_boolean('grayscale-enabled');
                    this.settings!.set_boolean('grayscale-enabled', mode === 'on' ? true : mode === 'off' ? false : !current);
                    return {success: true, output: {grayscaleEnabled: this.settings!.get_boolean('grayscale-enabled')}};
                }
                case 'prefs':
                    this.launchPrefs();
                    return {success: true};
                case 'quit':
                    return {success: true};
                default:
                    return {success: false, error: `Unknown command: ${cmd}`};
            }
        } catch (e) {
            return {success: false, error: String(e)};
        }
    }

    private getStatus(): any {
        const outputs = this.currentOutputs();
        const monitors = this.monitorManager?.getMonitors() ?? [];
        return {
            playing: !this.policy?.manualPause,
            manualPause: this.policy?.manualPause,
            monitors: monitors.map(m => ({
                index: m.index,
                name: m.name,
                physId: m.physId,
                video: outputs.get(m.index) ?? 'none',
            })),
            volume: this.settings?.get_int('sound-volume') ?? 0,
            muted: !this.settings?.get_boolean('sound-enabled'),
            asciiMode: this.settings?.get_boolean('ascii-mode') ?? false,
        };
    }

    private launchPrefs(): void {
        // Launch preferences as a separate process. SubprocessLauncher.spawnv,
        // not the Gio.Subprocess ctor form (its spawn is a no-op in GJS 1.88).
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
        const proc = (launcher as any).spawnv(['gjs', '-m', `${LIB_DIR}/prefs/main.js`]);
        proc?.wait_async(null, () => {});
    }

    /** Clean shutdown. */
    shutdown(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        log.info('Shutting down Mabel daemon');

        const locked = this.lockManager?.getState() === 'locked';
        if (locked) {
            this.saveLockResume();
            manualPauseKept = this.policy?.manualPause ?? false;
        } else {
            lockResume = null;
            manualPauseKept = false;
        }

        runTeardown([
            ['battery.stop', () => this.stopBattery?.()],
            ['battery-level.stop', () => this.stopBatteryLevel?.()],
            ['power-saver.stop', () => this.stopPowerSaver?.()],
            ['other-audio.stop', () => this.stopOtherAudio?.()],
            ['host.stop', () => this.host?.stop()],
            ['status.reset', () => this.settings?.reset('renderer-status')],
            ['wallpaper', () => locked ? this.wallpaper?.detach() : this.wallpaper?.restore()],
            ['settings.disconnect', () => {}], // GSettings auto-disconnects on finalize
            ['ascii-debouncers', () => this.asciiDebouncers.forEach(d => d.cancel())],
            ['cli-source', () => { if (this.cliSourceId !== 0) { GLib.source_remove(this.cliSourceId); this.cliSourceId = 0; } }],
            ['cli-socket', () => this.cliSocket?.close()],
            ['ipc', () => this.ipc?.destroy()],
            ['lock-manager', () => this.lockManager?.dispose()],
            ['window-facts', () => this.windowFacts?.dispose()],
            ['monitor-manager', () => this.monitorManager?.dispose()],
            ['language.reset', () => setCatalog(null)],
        ], log);
    }
}

/** Main entry point. */
function main(): void {
    const daemon = new MabelDaemon();
    const loop = GLib.MainLoop.new(null, false);

    // Handle signals
    const handleSignal = () => {
        log.info('Received signal, shutting down');
        daemon.shutdown();
        loop.quit();
    };
    // GLib.unix_signal_add is available in GJS but not in TypeScript types
    (GLib as any).unix_signal_add(GLib.PRIORITY_DEFAULT, 2, handleSignal); // SIGINT
    (GLib as any).unix_signal_add(GLib.PRIORITY_DEFAULT, 15, handleSignal); // SIGTERM

    // The loop must start from a GLib callback, never from a promise microtask:
    // continuations (.then/await) scheduled while a loop started inside a microtask
    // runs would never drain, stalling every promise in the daemon.
    GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
        daemon.onQuit = () => loop.quit();
        daemon.run().then(() => {}, (e: unknown) => {
            log.error(`Daemon failed: ${e}`);
            loop.quit();
        });
        return GLib.SOURCE_REMOVE;
    });
    loop.run();
}

main();