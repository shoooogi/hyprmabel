# Hyprland Environment Survey

Date: 2026-12-12

## Hyprland

```
Hyprland 0.56.2 built from branch v0.56.2 at commit efb50993780079460b0cbed1363e2166a2de1d9f clean ([gha] Nix: update inputs).
Date: Wed Aug 5 14:13:21 2026
Tag: v0.56.2, commits: 7661
```

- Instance signature: `efb50993780079460b0cbed1363e2166a2de1d9f_1797076117_264901456`
- Socket directory: `$XDG_RUNTIME_DIR/hypr/efb50993780079460b0cbed1363e2166a2de1d9f_1797076117_264901456/`
- IPC sockets: `.socket.sock` (commands), `.socket2.sock` (events)

## Distro

- Arch Linux (rolling)
- Kernel: 7.1.8-arch1-3

## GPU / VA-API

- GPU: AMD Radeon RX 580 2048SP (radeonsi, polaris10, ACO, DRM 3.64)
- VA-API: 1.24 (libva 2.24.0)
- Supported decode: MPEG2, VC1, H.264 (Baseline/Main/High), HEVC (Main/Main10), JPEG
- No AV1 hardware decode on this GPU

## GStreamer

- Version: 1.28.6
- Core only (`gstreamer` package)
- **Missing**: `gst-plugin-gtk4` (provides `gtk4paintablesink`) — REQUIRED
- **Missing**: `gst-plugins-base`, `gst-plugins-good`, `gst-plugins-bad`, `gst-plugins-ugly` — needed for video codecs
- Available GL elements: `glupload`, `glcolorconvert`, `glcolorscale`, `glshader`, `capsfilter` (all from `gst-plugins-base`)

## Hyprland Ecosystem Tools

| Tool | Status | Notes |
|------|--------|-------|
| `waybar` | ✅ installed | Used for panel module |
| `hyprpaper` | ❌ not installed | Alternative: `awww` (installed), `swaybg` (installed) |
| `hypridle` | ❌ not installed | Needed for idle/DPMS/lock integration |
| `hyprlock` | ❌ not installed | Lock screen |
| `uwsm` | ✅ installed | Session manager (how Hyprland is started) |
| `power-profiles-daemon` | ❌ not installed | Needed for power profile detection (Power Saver) |
| `upower` | ✅ installed | Battery monitoring |
| `swaybg` | ✅ installed | Fallback wallpaper setter |
| `awww` | ✅ installed | Wallpaper daemon (alternative to hyprpaper) |

## Session Startup

- Started via `uwsm` (Universal Wayland Session Manager)
- `uwsm` manages the user systemd graphical session target
- Autostart currently uses `exec-once` in `hyprland.conf`
- Environment variables propagated via `dbus-update-activation-environment --systemd` and `systemctl --user import-environment`

## Node.js / npm

- Node: v26.7.0 (via nvm)
- npm: available

## Missing Packages (to install)

```sh
# Core GStreamer plugins + GTK4 sink
sudo pacman -S gst-plugin-gtk4 gst-plugins-base gst-plugins-good gst-plugins-bad gst-plugins-ugly

# Hyprland ecosystem
sudo pacman -S hyprpaper hypridle hyprlock power-profiles-daemon

# Wallpaper alternative (already have awww and swaybg)
# Optional: swww (more features)

# Development
# gtk4-layer-shell already in extra/gtk4-layer-shell 1.3.0-1
sudo pacman -S gtk4-layer-shell
```

## Notes

- `gtk4-layer-shell` is required for the layer-shell windows (background layer)
- `gtk4paintablesink` is required for the video sink (from `gst-plugin-gtk4`)
- The ASCII mode needs GL elements from `gst-plugins-base` (already covered above)
- Power profile detection needs `power-profiles-daemon` running
- Lock/DPMS integration works best with `hypridle` + `hyprlock`
- Monitor identification by EDID (vendor:product:serial) works via `hyprctl monitors -j`