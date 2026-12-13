> [!WARNING]
> **AI-assisted project — read before use.** Mabel port for Hyprland was developed with AI coding agents.
> Most of the code and documentation was written by AI and reviewed
> with AI assistance. That means:
>
> - **Bugs are expected.** Features may be incomplete, behave unexpectedly, or break on systems different from the
>   one it was developed on. The Hyprland port in particular is young and only tested on one setup.
> - **Read the code before trusting it.** Documentation may drift from what the code actually does.
> - **Use at your own risk.** It is a background video player, but it is still software running in your session.
>
> Bug reports and pull requests are very welcome.

<p align="center">
  <img src="docs/images/mabel_ascii.webp" width="640" alt="Mabel drawing a video wallpaper as glowing ASCII characters">
</p>

<p align="center">
  <b>Mabel Ain't Boring Everyday Look</b>: animated video wallpapers for Hyprland
</p>

# Mabel

Mabel plays a video in a loop as your desktop background. The video is decoded in a separate process, it pauses
whenever you cannot see it!

Mabel can also turn any video into **ASCII art**: the picture is redrawn as glowing text characters, live, on your
desktop (see [ASCII mode](#ascii-mode))

## How it works on Hyprland

Mabel runs as a small **user daemon** (`mabel-daemon`, managed by systemd) that watches Hyprland's IPC, decides when
the video should pause, and supervises a separate **renderer** process. The renderer draws the video into a
layer-shell surface at the background layer (`gtk4-layer-shell`), below all your windows. You control everything
with the `mabel` command-line tool or the preferences app.

## Features

- **ASCII mode**: draws the video as glowing text characters. You can adjust the character size and the glow, and
  optionally show faint characters in dark areas. It runs entirely on the GPU, and the still wallpaper gets the same
  look (details [below](#ascii-mode))
- Any video GStreamer can play (mp4, webm, H.264, H.265, VP9…) loops as your background, with hardware decoding
  (VA-API) when available
- Four fit modes: fill (crop), fit (black bars), stretch and original size
- Multiple monitors: every monitor plays the video, and any monitor other than the primary can show its own file or
  no video (the choice follows the physical monitor). Sound comes from the primary monitor
- Automatic pause when:
  - tiled windows cover the screen (fullscreen or maximized; mode configurable: never / fullscreen only / maximized
    / whenever a window has focus). Floating windows never pause the video
  - the screen is locked (hyprlock/logind) or blanked (DPMS/idle). Unlocking picks up where the video left off
  - running on battery (always, or below a chosen battery level)
  - the power profile is Power Saver
- Optionally restarts the video from the beginning after a long pause
- Optional sound, off by default, with fades. It mutes itself while another app plays audio and goes silent again
  after login or unlock (unless you choose otherwise)
- `mabel` CLI to pause/resume, set volume, toggle ASCII mode, open preferences — scriptable JSON status for Waybar
- Survives Hyprland restarts: the daemon reconnects to the IPC socket automatically
- If the video process crashes, Mabel restarts it. If it keeps crashing, Mabel gives up and leaves the still wallpaper

## ASCII mode

Turn on **ASCII mode** in the preferences (`mabel prefs`) or with `mabel ascii` and the video is drawn with real font
letters (Go Mono) instead of pixels: each character is picked by the brightness of its patch of the picture, tinted
with that patch's color, and surrounded by a soft glow. It follows the video live, in every fit mode and on every
monitor, and the still frame used as your wallpaper gets the same treatment.

| Setting | What it does |
|---|---|
| Character size | From fine (small letters, closer to the original picture) to large (bold, readable text) |
| Glow | The halo around bright areas, from none to strong |
| Characters in dark areas | Off (default): dark areas stay black. On: faint characters fill them |

All three change live, while the video plays. The letters keep the same size on screen whatever the video resolution.

Things to know:

- It costs more than the plain video, mostly GPU work
- It turns off the *Save CPU* option (graphics offload) while it is on, because the effect needs the frames in GPU
  memory rather than handed straight to the screen
- It needs no extra package (the OpenGL elements come with GStreamer's base plugins). If the effect cannot start
  anyway, for example because OpenGL is unavailable, Mabel plays the plain video and the preferences say so

## Requirements

- **Hyprland** on **Wayland** (the daemon talks to `hyprctl` and Hyprland's IPC sockets), with **gjs** (GNOME's
  JavaScript runtime) installed
- GTK 4, **gtk4-layer-shell** and GStreamer 1.24+, including the GTK 4 GStreamer sink. On Fedora:

  ```sh
  sudo dnf install gjs gtk4 gtk4-layer-shell gstreamer1-plugins-base gstreamer1-plugin-gtk4
  ```

  Without the GTK 4 sink Mabel cannot play video: it leaves your wallpaper untouched and says so in its preferences
- Recommended: VA-API hardware decoding for your video's codec. Without it the video is decoded by the CPU, which
  costs much more; the preferences show a warning when that happens

## Installation

From source:

```sh
git clone https://github.com/pedroborraz/mabel && cd mabel
./tools/build-hyprland.sh     # compiles the daemon and renderer to build/hyprland/
./tools/install-hyprland.sh   # installs to ~/.local, wrappers, GSettings schema, systemd unit
systemctl --user daemon-reload
systemctl --user enable --now mabel.service
```

Then set a video and go:

```sh
gsettings set org.mabel video-uri "file:///path/to/video.mp4"
mabel status
```

Full usage (CLI commands, pause rules, troubleshooting): [docs/hyprland-usage.md](docs/hyprland-usage.md)

## Usage

The `mabel` CLI is the main control: `mabel status`, `mabel toggle`, `mabel volume 75`, `mabel ascii on`,
`mabel prefs`, `mabel quit`. The preferences app (`mabel prefs`) has pages for **Video** (file, fit mode, ASCII mode,
sound), **Pausing** (pause rules) and **About** (language, version and status). `mabel status --json` emits
machine-readable status for bars and scripts (see [docs/hyprland-usage.md](docs/hyprland-usage.md) for a Waybar
snippet).

## Languages

Mabel follows the system language and falls back to English; the **About** page lets you pick another language just
for Mabel. Available today: English and Brazilian Portuguese. Translations are welcome: see
[Translating](CONTRIBUTING.md#translating).

## Known limitations

- ASCII mode uses more GPU than the plain video
- Wayland only (Hyprland only, in practice)
- Developed and tested on a single-monitor AMD system; multi-monitor and NVIDIA are untested
- There is no GNOME Shell build in this branch; the legacy GNOME extension code remains in `src/` but is not built
  or supported here

## Privacy

Mabel sends nothing over the network. Besides your video file, it only reads Hyprland's state, the battery and power
profile (UPower), the login session state (logind) and whether another app is playing audio (MPRIS), all locally.
The daemon and its renderer talk over a private, same-user connection, never the session bus

## How Mabel was built

Mabel started as a study of how to drive an AI coding agent (Claude Code) through a real project, from design to
tests and review, as groundwork for a training course. The Hyprland port continued that approach with AI agents.
The story is told, in Portuguese, in [docs/sobre-o-projeto.md](docs/sobre-o-projeto.md). Technical documentation:
[docs/architecture.md](docs/architecture.md) and [docs/pitfalls.md](docs/pitfalls.md)

## Credits

Mabel was inspired by [Hanabi](https://github.com/jeffshee/gnome-ext-hanabi), which gave me the original idea
and the starting point for its architecture

## License

[GPL-2.0-or-later](LICENSE)
