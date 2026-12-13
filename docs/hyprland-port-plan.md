# Mabel → Hyprland Port Plan

## 1. Inventory of GNOME Dependencies

### Hard GNOME Shell Dependencies (must be replaced)

| File / Area | Dependency | Type | Replacement Strategy |
|-------------|------------|------|---------------------|
| `src/extension.ts` | `Extension` base class | Class | Replace with standalone daemon (systemd user service) |
| `src/compat/gnome51/index.ts` | `Main`, `PanelMenu`, `PopupMenu`, `Slider` | UI modules | Replace with `gtk4-layer-shell` windows + Waybar module |
| `src/compat/gnome51/live-overview.ts` | `Main`, `Workspace`, `Clutter.Clone`, `ShaderEffect` | Overview integration | **Remove** (no overview in Hyprland) |
| `src/compat/gnome51/index.ts` | `Meta.Window`, `Meta.Display`, `Meta.WaylandClient` | Window management | Replace with Hyprland IPC (socket2) + wlr-layer-shell |
| `src/compat/gnome51/index.ts` | `global.display`, `global.backend`, `global.workspace_manager` | Shell globals | Replace with `hyprctl monitors -j` + IPC events |
| `src/prefs.ts` | `ExtensionPreferences`, `Adw.PreferencesWindow` | Prefs framework | Standalone libadwaita app (keeps GTK4/Adwaita) |
| `src/prefs.ts` | `Gio.DBus.session.call('org.gnome.Mutter.DisplayConfig')` | Monitor config | Replace with `hyprctl monitors -j` |
| `src/wallpaper/gsettings.ts` | `org.gnome.desktop.background` | Wallpaper storage | Replace with `hyprpaper` / `awww` / `swww` CLI |
| `src/schemas/*.xml` | GSettings schema | Settings storage | **Decision needed**: keep GSettings (dconf works outside GNOME) or migrate to TOML/JSON config file |
| `src/metadata.json` | Extension metadata | Packaging | Remove; replace with `package.json` / `mabel.conf` |
| `tools/pack.sh`, `tools/build.sh` | Extension zip build | Build | Replace with standard `npm run build` → `~/.local` install |
| `tools/devkit.sh`, `tools/shell-test.sh` | Nested GNOME Shell test | Testing | Replace with headless Hyprland test or drop |

### GNOME-Specific Imports by File

```
src/extension.ts:           Extension, getSettings()
src/compat/index.ts:        PACKAGE_VERSION (from gnome-shell)
src/compat/gnome51/index.ts: Main, PanelMenu, PopupMenu, Slider, Meta, Clutter
src/compat/gnome51/live-overview.ts: Main, Workspace, Meta, Clutter
src/prefs.ts:               ExtensionPreferences, Adw.PreferencesWindow
src/wallpaper/gsettings.ts: org.gnome.desktop.background
src/wallpaper/static-wallpaper.ts: Uses gsettings.ts
```

### Soft Dependencies (can be kept as-is)

| Component | Status |
|-----------|--------|
| `src/renderer/*` | **Keep** — pure GTK4/GStreamer, no GNOME deps |
| `src/common/*` | **Keep** — pure logic, shared |
| `src/core/*` | **Keep** — pure logic, unit-tested |
| `src/power/upower.ts` | **Keep** — D-Bus UPower, works anywhere |
| `src/power/power-profile.ts` | **Keep** — D-Bus power-profiles-daemon |
| `src/media/other-audio.ts` | **Keep** — D-Bus MPRIS |
| `src/renderer-host/*` | **Adapt** — spawn via `Gio.Subprocess` instead of `Meta.WaylandClient` |
| `po/*.po`, i18n | **Keep** — same mechanism works |

---

## 2. Resource Mapping Table

| Mabel Feature | GNOME Implementation | Hyprland Equivalent | Effort | Risk |
|---------------|---------------------|---------------------|--------|------|
| **Video window (background)** | `Meta.WaylandClient` + `Meta.Window` adoption (DESKTOP type, empty input region, `lower()`, `stick()`) | `gtk4-layer-shell` window, layer=`background` or `bottom`, `exclusive-zone=-1`, `keyboard-interactivity=none`, `anchor=all` | Medium | Layer ordering vs hyprpaper/awww; `gtk4-layer-shell` init order (LD_PRELOAD?) |
| **Multi-monitor** | `global.backend.get_monitor_manager()`, logical monitors, EDID-based IDs | `hyprctl monitors -j` + IPC `monitoradded`/`monitorremoved`, identify by `make`:`model`:`serial` | Medium | Hotplug handling; monitor index vs physical ID mapping |
| **Renderer process** | `Meta.WaylandClient.new_subprocess()` (fd 3 + WAYLAND_SOCKET) | `Gio.SubprocessLauncher` + `Gtk.Application` (standard Wayland client) | Low | Must init GTK before GStreamer (already done in `init-display.ts`) |
| **Control channel** | `Gio.DBusServer` on `unix:dir=$XDG_RUNTIME_DIR/mabel`, `AUTHENTICATION_REQUIRE_SAME_USER` | **Keep identical** — private socket, same-user auth | None | None |
| **Pause: windows covering screen** | `Meta.Window` facts (maximized, fullscreen, monitor, workspace, focus) | Hyprland IPC socket2 events (`windowopen`, `windowclose`, `windowmove`, `workspace`, `focusedmon`, `fullscreen`) + `hyprctl clients -j`/`workspaces -j` | High | Defining "covers screen" in tiling WM; per-monitor vs per-workspace; floating vs tiled |
| **Pause: overview** | `Main.overview` showing/hidden + live clones | **Remove** — no overview in Hyprland | None | None |
| **Pause: battery** | UPower D-Bus (`on-battery`, `percentage`) | **Keep identical** | None | None |
| **Pause: power profile** | power-profiles-daemon D-Bus (`ActiveProfile`) | **Keep identical** (needs daemon installed) | None | None |
| **Pause: lock screen** | `Main.sessionMode.isLocked` + disable/enable cycle | `logind` `LockedHint` + `Lock`/`Unlock` signals + `hyprlock` detection + `hypridle` listeners | Medium | Multiple lock paths; need to test which fires reliably |
| **Pause: DPMS/blank** | Extension disabled on idle blank | `hypridle` pre-lock/DPMS listeners → CLI `mabel pause`/`resume` | Low | Requires hypridle config |
| **Sound: MPRIS mute** | D-Bus MPRIS `PlaybackStatus=Playing` | **Keep identical** | None | None |
| **Panel button** | `PanelMenu.Button` in top bar | **Waybar custom module** (return-type=json, on-click, on-scroll, signal) + CLI | Medium | Waybar not required; fallback: SNI tray or keybinds only |
| **Preferences window** | `ExtensionPreferences` → `Adw.PreferencesWindow` | Standalone `Adw.Application` + `Adw.PreferencesWindow` (libadwaita) | Low | Settings storage: GSettings vs file |
| **Static wallpaper frame** | `org.gnome.desktop.background` GSettings | `hyprpaper` (ipc `hyprctl hyprpaper`), `awww` (DBus), `swww` (CLI), or `swaybg` | Medium | Restore original on exit; multi-monitor spanning |
| **Crash restart / backoff** | `RendererHost` + supervisor (3 restarts/60s) | **Keep logic**, adapt spawn to `Gio.Subprocess` | Low | None |
| **Autostart** | GNOME Shell extension auto-load | **systemd user service** (`mabel.service`, `WantedBy=graphical-session.target` + `After=hyprland.service` if using uwsm) | Low | uwsm integration |
| **Language / i18n** | Custom PO parser (per-process) | **Keep identical** | None | None |
| **Logging** | `journalctl --user -u gnome-shell` | `journalctl --user -u mabel` | None | None |

---

## 3. Architecture Decision

### Chosen Approach: **Daemon + Layer-Shell Windows + Waybar Module**

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         User Session (Hyprland)                             │
│  ┌──────────────────┐  ┌──────────────────┐  ┌──────────────────────────┐  │
│  │  mabel-daemon    │  │  mabel-renderer  │  │  Waybar (mabel module)   │  │
│  │  (systemd user   │  │  (GTK4 +         │  │  ← JSON status, clicks,  │  │
│  │   service)       │  │   GStreamer)     │  │    scroll → CLI)         │  │
│  │  - pause policy  │  │  - one window    │  │                          │  │
│  │  - monitor mgmt  │  │    per monitor   │  │  mabel-cli               │  │
│  │  - IPC server    │  │  - video/ASCII   │  │  - pause/resume/restart  │  │
│  │  - config watch  │  │  - control via   │  │  - volume/mute           │  │
│  │  - wallpaper     │  │    Unix socket   │  │  - open prefs            │  │
│  └────────┬─────────┘  └────────┬─────────┘  └───────────┬───────────────┘  │
│           │                     │                       │                   │
│           │   Private D-Bus     │                       │                   │
│           │   (unix:dir=...)    │                       │                   │
│           └──────────┬──────────┘                       │                   │
│                      ▼                                  │                   │
│           ┌────────────────────────┐                    │                   │
│           │  Hyprland IPC (socket2)│                    │                   │
│           │  - events: window,     │                    │                   │
│           │    workspace, monitor, │                    │                   │
│           │    fullscreen, focus   │                    │                   │
│           └────────────────────────┘                    │                   │
│                      ▲                                  │                   │
│           ┌──────────┴──────────┐                       │                   │
│           │  hypridle listeners │                       │                   │
│           │  (lock, dpms, idle) │                       │                   │
│           └─────────────────────┘                       │                   │
│                                                         │                   │
│  ┌──────────────────┐    ┌─────────────────────────┐   │                   │
│  │  mabel-prefs     │    │  hyprpaper / awww /     │   │                   │
│  │  (libadwaita     │    │  swww / swaybg          │   │                   │
│  │   standalone)    │    │  (wallpaper daemon)     │   │                   │
│  └────────┬─────────┘    └───────────┬──────────────┘   │
│           │                          │                   │
│           │    Config (GSettings or  │                   │
│           │     TOML/JSON file)      │                   │
│           └──────────────┬───────────┘                   │
│                          ▼                                │
│              ┌─────────────────────┐                      │
│              │  $XDG_CONFIG_HOME/  │                      │
│              │  mabel/config.toml  │                      │
│              └─────────────────────┘                      │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Key Decisions

| Decision | Rationale |
|----------|-----------|
| **Settings: GSettings (dconf)** | Works outside GNOME, no migration code, prefs already bind to it, `dconf` CLI for scripts. Keep schema path `/org/mabel/` (not `org.gnome.shell...`). |
| **Renderer spawn** | `Gio.SubprocessLauncher` with `Gtk.Application` — standard Wayland client, no Mutter dependency. `init-display.ts` already ensures GTK before GStreamer. |
| **Layer shell** | `gtk4-layer-shell` (v1.3.0 in Arch extra). Layer `background` (below everything) or `bottom` (above `background`, below apps). Use `background` for video, `bottom` if hyprpaper uses `background`. `exclusive-zone=-1`, `anchor=all`, `keyboard-interactivity=none`. |
| **Monitor identity** | `hyprctl monitors -j` → `make`:`model`:`serial` (same as Mabel's `vendor:product:serial`). Connector name as fallback. |
| **Pause policy (windows)** | "Covers screen" = any window on the monitor's workspace that is fullscreen OR (maximized AND covering the monitor) OR (focused AND `pause-on-windows=focused`). Tiling WM: check `hyprctl clients -j` for `fullscreen=true`, `floating=false` + size == monitor, `focusHistory`. Per-monitor evaluation. |
| **Lock/DPMS** | Primary: `logind` `Lock`/`Unlock` signals (systemd-inhibit style). Fallback: `hypridle` listeners → `mabel-cli pause/resume`. `hyprlock` detection via process check. |
| **Wallpaper** | Use `hyprpaper` (Hyprland-native, IPC via `hyprctl hyprpaper`). Preload frame, set per-monitor. Restore on exit. |
| **Autostart** | systemd user service `mabel.service` with `WantedBy=graphical-session.target`. uwsm starts `graphical-session.target`, so it fits. Also provide `exec-once` snippet for manual config. |
| **Preferences** | Standalone `Adw.Application` (GTK4/libadwaita). Reads/writes same GSettings. Can be launched from CLI or Waybar. |
| **Waybar module** | Custom module with `return-type: json`, `on-click` (toggle pause), `on-scroll-up/down` (volume), `signal` (refresh). CLI `mabel status --json` feeds it. |

---

## 4. Code Reuse Assessment

| Module | Reuse % | Changes Needed |
|--------|---------|----------------|
| `src/renderer/*` | 95% | Only `monitor-window.ts`: replace `Gtk.ApplicationWindow` adoption with `gtk4-layer-shell` init; remove `fitMonitor` (layer-shell handles geometry) |
| `src/common/*` | 100% | None |
| `src/core/*` | 90% | `pause-policy.ts`: new `WindowFacts` source (Hyprland IPC); `monitors.ts`: new monitor source |
| `src/power/*` | 100% | None |
| `src/media/*` | 100% | None |
| `src/renderer-host/*` | 70% | `renderer-host.ts`: spawn via `Gio.Subprocess` not `Meta.WaylandClient`; `control-server.ts`: keep |
| `src/wallpaper/*` | 40% | `static-wallpaper.ts`: keep frame logic; `gsettings.ts`: new backend for hyprpaper/awww |
| `src/compat/*` | 0% | **Replace entirely** with `src/hyprland/` (new) |
| `src/extension.ts` | 0% | **Replace** with `src/daemon/main.ts` |
| `src/prefs.ts` | 80% | Remove `ExtensionPreferences` base; make standalone `Adw.Application`; replace `Mutter.DisplayConfig` with `hyprctl` |
| `tools/*` | 30% | New build/install scripts; drop pack/devkit/shell-test |

---

## 5. Phase 1 Deliverables

1. ✅ `docs/hyprland-env.md` — Environment survey (done)
2. 📝 `docs/hyprland-port-plan.md` — This document
3. 🔧 Create `hyprland` branch
4. 📦 Install missing packages (`gst-plugin-gtk4`, `gtk4-layer-shell`, `hyprpaper`, `hypridle`, `hyprlock`, `power-profiles-daemon`)
5. 🏗️ Set up new project structure:
   ```
   src/
     hyprland/           # New: Hyprland compat layer
       ipc.ts            # Socket2 event parsing
       monitors.ts       # hyprctl monitors + hotplug
       window-facts.ts   # "Covers screen" logic
       lock.ts           # logind + hypridle integration
       wallpaper.ts      # hyprpaper/awww backend
       cli.ts            # mabel-cli (status, pause, volume, prefs)
     daemon/             # New: main daemon
       main.ts           # Entry point (systemd service)
       config.ts         # GSettings wrapper (schema /org/mabel/)
     renderer/           # Keep, adapt monitor-window.ts
     prefs/              # New: standalone prefs app
       main.ts
       pages/            # Reuse video, pause, about pages
   tools/
     install.sh          # Local install to ~/.local
     mabel.conf          # Hyprland config snippet (source =)
     mabel.service       # systemd user unit
     waybar-mabel.json   # Waybar module config
   ```

---

## 6. Open Questions (need confirmation)

1. **Settings storage**: Keep GSettings (schema `/org/mabel/`) or migrate to TOML/JSON with file watcher?
   - *Recommendation*: Keep GSettings. dconf works without GNOME, zero migration, prefs already use it. Just change schema path.

2. **Layer**: `background` or `bottom`?
   - `background` is lowest. `hyprpaper` uses `background` layer. If both run, `bottom` is above `background`. Use `background` for video, let hyprpaper manage static frame on same layer? Or use `bottom` for video, `background` for hyprpaper frame. Need to test.

3. **gtk4-layer-shell init**: Does it need `LD_PRELOAD=libgtk4-layer-shell.so`?
   - Docs say: "must be loaded before libwayland-client". In GJS/TypeScript, import order may not suffice. Test without first; if windows don't appear, add `LD_PRELOAD` to systemd service `Environment=`.

4. **Hyprpaper vs awww vs swww**: You have `awww` and `swaybg`. `hyprpaper` is native to Hyprland. Install `hyprpaper` and use its IPC.

5. **Power profiles**: `power-profiles-daemon` not installed. Install it or fallback to UPower only?

---

## 7. Risk Summary

| Risk | Impact | Mitigation |
|------|--------|------------|
| Layer-shell window not click-through | High | Test `set_input_region(empty)` + `keyboard-interactivity=none` + `focusable=false` |
| "Covers screen" logic wrong for tiling | High | Start simple: fullscreen only; add maximized/focused iteratively with tests |
| Hyprland IPC reconnection on restart | Medium | Daemon watches `HYPRLAND_INSTANCE_SIGNATURE` env; reconnect on change |
| Renderer crash loop | Medium | Keep supervisor (3/60s); systemd `Restart=on-failure` for daemon |
| GSettings schema conflict | Low | Use `/org/mabel/` path, not `/org/gnome/shell/extensions/mabel/` |
| ASCII mode GL chain in layer-shell | Medium | Test early; fallback to plain video if `glshader` fails |

---

## 8. Next Steps

1. Install missing packages
2. Create `hyprland` branch
3. Scaffold new `src/hyprland/` and `src/daemon/`
4. Implement IPC client (`hyprland/ipc.ts`) and monitor watcher
5. Adapt `renderer/monitor-window.ts` for `gtk4-layer-shell`
6. Write daemon main loop with pause policy
7. Build CLI and Waybar module
8. Adapt prefs to standalone app
9. Wallpaper integration with hyprpaper
10. Systemd service + install script
11. Tests + manual test checklist