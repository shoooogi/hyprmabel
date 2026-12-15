import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {makeLogger} from '../common/log.js';
import type {Logger} from '../common/log.js';

const log = makeLogger('[mabel-cli]');

/** CLI command result. */
export interface CliResult {
    success: boolean;
    output?: string;
    error?: string;
}

/** Connects to the Mabel daemon's control socket and sends commands. */
export class MabelCLI {
    private readonly socketPath: string;
    private readonly logger: Logger;

    constructor(runtimeDir: string = GLib.get_user_runtime_dir(), logger: Logger = log) {
        this.socketPath = `${runtimeDir}/mabel/daemon.sock`;
        this.logger = logger;
    }

    /** Send a command to the daemon and return parsed JSON response. */
    private async sendCommand(command: string, args: Record<string, unknown> = {}): Promise<CliResult> {
        return new Promise((resolve) => {
            const client = new Gio.SocketClient();
            const address = new Gio.UnixSocketAddress({path: this.socketPath});

            this.logger.debug(`CLI connecting to ${this.socketPath}`);
            
            (client as any).connect_async(address, null, (c: any, res: Gio.AsyncResult) => {
                try {
                    const conn = c.connect_finish(res);
                    this.logger.debug('CLI connected to daemon');
                    const outputStream = conn.get_output_stream();
                    const inputStream = conn.get_input_stream();

                    // Send command as JSON line
                    const request = JSON.stringify({command, args}) + '\n';
                    const bytes = new GLib.Bytes(new TextEncoder().encode(request));
                    (outputStream as any).write_bytes_async(bytes, GLib.PRIORITY_DEFAULT, null, (os: any, r: Gio.AsyncResult) => {
                        try {
                            os.write_bytes_finish(r);
                            this.logger.debug('CLI request sent, waiting for response');
                            // Read response line
                            const dataStream = new Gio.DataInputStream({base_stream: inputStream});
                            (dataStream as any).read_line_async(GLib.PRIORITY_DEFAULT, null, (ds: any, rr: Gio.AsyncResult) => {
                                try {
                                    const [line] = ds.read_line_finish(rr);
                                    if (line) {
                                        const text = new TextDecoder().decode(line).trim();
                                        this.logger.debug(`CLI response received: ${text}`);
                                        const response = JSON.parse(text);
                                        resolve(response);
                                    } else {
                                        this.logger.debug('CLI connection closed by daemon');
                                        resolve({success: false, error: 'No response from daemon'});
                                    }
                                } catch (e) {
                                    this.logger.error(`CLI parse error: ${e}`);
                                    resolve({success: false, error: `Parse error: ${e}`});
                                }
                            });
                        } catch (e) {
                            this.logger.error(`CLI write failed: ${e}`);
                            resolve({success: false, error: `Write failed: ${e}`});
                        }
                    });
                } catch (e) {
                    this.logger.error(`CLI connect failed: ${e}`);
                    resolve({success: false, error: `Connect failed: ${e}`});
                }
            });
        });
    }

    /** Get daemon status (playing, paused, volume, etc.). */
    async status(json = false): Promise<CliResult> {
        const result = await this.sendCommand('status', {});
        if (result.success && json) {
            return {success: true, output: JSON.stringify(result.output)};
        }
        return result;
    }

    /** Toggle pause/resume. */
    async toggle(): Promise<CliResult> {
        return this.sendCommand('toggle', {});
    }

    /** Pause playback. */
    async pause(): Promise<CliResult> {
        return this.sendCommand('pause', {});
    }

    /** Resume playback. */
    async resume(): Promise<CliResult> {
        return this.sendCommand('resume', {});
    }

    /** Restart video from beginning. */
    async restart(): Promise<CliResult> {
        return this.sendCommand('restart', {});
    }

    /** Set volume (0-100). */
    async volume(percent: number): Promise<CliResult> {
        return this.sendCommand('volume', {percent: Math.max(0, Math.min(100, percent))});
    }

    /** Toggle mute. */
    async mute(): Promise<CliResult> {
        return this.sendCommand('mute', {});
    }

    /** Set ASCII mode: 'on', 'off' or omit to toggle. */
    async ascii(mode?: 'on' | 'off'): Promise<CliResult> {
        return this.sendCommand('ascii', {mode: mode ?? null});
    }

    /** Set grayscale mode: 'on', 'off' or omit to toggle. */
    async grayscale(mode?: 'on' | 'off'): Promise<CliResult> {
        return this.sendCommand('grayscale', {mode: mode ?? null});
    }

    /** Open preferences window. */
    async prefs(): Promise<CliResult> {
        return this.sendCommand('prefs', {});
    }

    /** Quit daemon. */
    async quit(): Promise<CliResult> {
        return this.sendCommand('quit', {});
    }
}

/** Runs the CLI with given arguments (for command-line entry point). */
export async function runCLI(args: string[]): Promise<number> {
    const cli = new MabelCLI();
    const cmd = args[0] ?? 'help';

    try {
        let result: CliResult;

        switch (cmd) {
            case 'status':
                result = await cli.status(args.includes('--json'));
                if (result.success && result.output && typeof result.output === 'object')
                    result = {success: true, output: JSON.stringify(result.output, null, 2)};
                break;
            case 'toggle':
                result = await cli.toggle();
                break;
            case 'pause':
                result = await cli.pause();
                break;
            case 'resume':
                result = await cli.resume();
                break;
            case 'restart':
                result = await cli.restart();
                break;
            case 'volume': {
                const arg = args[1] ?? '50';
                let percent = parseInt(arg, 10);
                // Relative adjust (waybar scroll): resolve against current volume
                if ((arg.startsWith('+') || arg.startsWith('-')) && !Number.isNaN(percent)) {
                    const cur = await cli.status(true);
                    try { percent = (JSON.parse(cur.output ?? '{}').volume ?? 50) + percent; } catch {}
                }
                result = await cli.volume(percent);
                break;
            }
            case 'mute':
                result = await cli.mute();
                break;
            case 'ascii': {
                const arg = args[1];
                const mode = arg === 'on' || arg === 'off' ? arg : undefined;
                result = await cli.ascii(mode);
                if (result.success && result.output && typeof result.output === 'object')
                    result = {success: true, output: `ascii mode: ${(result.output as any).asciiMode ? 'on' : 'off'}`};
                break;
            }
            case 'grayscale': {
                const arg = args[1];
                const mode = arg === 'on' || arg === 'off' ? arg : undefined;
                result = await cli.grayscale(mode);
                if (result.success && result.output && typeof result.output === 'object')
                    result = {success: true, output: `grayscale mode: ${(result.output as any).grayscaleEnabled ? 'on' : 'off'}`};
                break;
            }
            case 'prefs':
                result = await cli.prefs();
                break;
            case 'quit':
                result = await cli.quit();
                break;
            case 'help':
            default:
                printHelp();
                return 0;
        }

        if (result.success) {
            if (result.output) print(result.output);
            return 0;
        } else {
            printerr(`Error: ${result.error}`);
            return 1;
        }
    } catch (e) {
        printerr(`CLI error: ${e}`);
        return 1;
    }
}

function printHelp(): void {
    print(`
Mabel CLI - Control animated video wallpapers

Usage: mabel <command> [args]

Commands:
  status [--json]    Show current status (playing, paused, volume, monitor info)
  toggle             Toggle pause/resume
  pause              Pause playback
  resume             Resume playback
  restart            Restart video from beginning
  volume <0-100>     Set volume percentage
  mute               Toggle mute
  ascii [on|off]     Toggle ASCII art mode (or set it explicitly)
  grayscale [on|off] Toggle black and white filter (or set it explicitly)
  prefs              Open preferences window
  quit               Stop the daemon
  help               Show this help

Examples:
  mabel status
  mabel status --json
  mabel toggle
  mabel volume 75
  mabel mute
`);
}