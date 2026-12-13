# Mabel on Hyprland — Usage

Animated video wallpaper for Hyprland, running as a user daemon with a GTK4
layer-shell renderer. Install once, then control it with the `mabel` CLI,
the preferences app, or the Waybar module.

## Install / update

```sh
cd ~/Downloads/mabel
./tools/build-hyprland.sh     # compile to build/hyprland/
./tools/install-hyprland.sh   # copy to ~/.local, wrappers, schema, systemd unit
systemctl --user daemon-reload
```

## Run

The daemon is managed by systemd and starts with your graphical session:

```sh
systemctl --user status mabel      # is it running?
systemctl --user restart mabel    # restart after config/build changes
journalctl --user -u mabel -f     # live logs
```

The wallpaper video is set in the preferences app or directly:

```sh
gsettings set org.mabel video-uri "file:///path/to/video.mp4"
systemctl --user restart mabel
```

## CLI

All control goes through `mabel <command>`:

| Command | Effect |
|---|---|
| `mabel status` | Human-readable status (playing, volume, monitors) |
| `mabel status --json` | Single-line JSON (for scripts/Waybar) |
| `mabel toggle` | Pause / resume playback |
| `mabel pause` / `mabel resume` | Explicit pause or resume |
| `mabel restart` | Restart the video from the beginning |
| `mabel volume 75` | Set volume (0–100) |
| `mabel volume +5` / `-5` | Relative volume (Waybar scroll) |
| `mabel mute` | Toggle sound on/off |
| `mabel ascii` | Toggle ASCII-art mode |
| `mabel ascii on` / `ascii off` | Set ASCII mode explicitly |
| `mabel prefs` | Open the preferences window |
| `mabel quit` | Stop the daemon (systemd will show it stopped) |

`mabel help` prints the same list. Exit code is 0 on success, 1 on error.

## ASCII mode

Renders the video as animated ASCII characters instead of raw frames.
Toggle it with `mabel ascii` or fine-tune it in the preferences app:
character size (`ascii-cell-size`), glow (`ascii-glow`), and dark/bright
character mapping (`ascii-dark-characters`). The setting persists across
reboots (GSettings `org.mabel ascii-mode`).

## Automatic pause

The wallpaper pauses itself when:

- a window covers the monitor (fullscreen, maximized, or a single tiled
  window filling the workspace — mode: `pause-on-windows`), and resumes
  when the desktop is visible again;
- the session is locked or the screen powers off (hyprlock/hypridle/logind);
- the battery is low or discharging (`pause-on-battery`,
  `battery-pause-mode`, `battery-threshold`);
- the power-saver profile is active (`pause-on-power-saver`).

Manual pause (`mabel pause`) always wins until `mabel resume`.

## Preferences

```sh
mabel prefs        # or launch ~/.local/bin/mabel-prefs
```

Video per monitor, sound, ASCII tuning, pause policies and language
(en / pt_BR) are all there.

## Waybar module

No helper script ships with it; wire your bar straight to the CLI, e.g.
in your Waybar config:

```json
"custom/mabel": {
    "exec": "mabel status --json",
    "on-click": "mabel toggle",
    "on-scroll-up": "mabel volume +5",
    "on-scroll-down": "mabel volume -5",
    "interval": 5
}
```

`mabel status --json` emits one compact JSON line — pipe it through
`jq -r '"\(.volume)% \(.asciiMode)"'` (or similar) to format the label.

## Troubleshooting

- **No wallpaper after Hyprland restart**: the daemon reconnects
  automatically; if not, `systemctl --user restart mabel`.
- **Layer surface missing** ("GtkWindow is not a layer surface"): the
  wrapper exports `LD_PRELOAD` for libgtk4-layer-shell — launch the daemon
  via `mabel-daemon`/systemd, not raw `gjs`.
- **CLI "Connection refused"**: the daemon isn't running; check
  `journalctl --user -u mabel`.
- **High CPU**: decode is currently software (openh264). Smaller/lower-fps
  source videos reduce cost.
