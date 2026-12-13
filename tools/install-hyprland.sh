#!/usr/bin/env bash
# Install Mabel for Hyprland locally (no root required)
set -euo pipefail
cd "$(dirname "$0")/.."

PREFIX="${HOME}/.local"
BINDIR="${PREFIX}/bin"
LIBDIR="${PREFIX}/lib/mabel"
SHAREDIR="${PREFIX}/share/mabel"
SCHEMADIR="${PREFIX}/share/glib-2.0/schemas"
SYSTEMDDIR="${HOME}/.config/systemd/user"
HYPRCONFDIR="${HOME}/.config/hypr"

echo "Installing Mabel to ${PREFIX}..."

# Build first
tools/build-hyprland.sh

# Create directories
mkdir -p "${BINDIR}" "${LIBDIR}" "${SHAREDIR}" "${SCHEMADIR}" "${SYSTEMDDIR}" "${HYPRCONFDIR}"

# Copy built files
cp -r build/hyprland/* "${LIBDIR}/"

# Copy schemas
cp build/hyprland/schemas/org.mabel.gschema.xml "${SCHEMADIR}/"
glib-compile-schemas "${SCHEMADIR}"

# Detect gtk4-layer-shell for LD_PRELOAD (link-order workaround, see gtk4-layer-shell linking.md)
LAYER_LIB="$(ls /usr/lib/libgtk4-layer-shell.so.* /usr/lib64/libgtk4-layer-shell.so.* /usr/local/lib/libgtk4-layer-shell.so.* 2>/dev/null | head -1 || true)"
LAYER_ENV=""
if [ -n "${LAYER_LIB}" ]; then
    LAYER_ENV="export LD_PRELOAD=\"${LAYER_LIB}:\${LD_PRELOAD:-}\""
fi

# Create wrapper scripts in ~/.local/bin
cat > "${BINDIR}/mabel-daemon" << EOF
#!/bin/sh
export GI_TYPELIB_PATH="${LIBDIR}:\${GI_TYPELIB_PATH}"
export GSETTINGS_SCHEMA_DIR="${SCHEMADIR}:\${GSETTINGS_SCHEMA_DIR}"
${LAYER_ENV}
exec gjs -m "${LIBDIR}/daemon/main.js" "\$@"
EOF
chmod +x "${BINDIR}/mabel-daemon"

cat > "${BINDIR}/mabel" << EOF
#!/bin/sh
export GI_TYPELIB_PATH="${LIBDIR}:\${GI_TYPELIB_PATH}"
export GSETTINGS_SCHEMA_DIR="${SCHEMADIR}:\${GSETTINGS_SCHEMA_DIR}"
exec gjs -m "${LIBDIR}/hyprland/cli-main.js" "\$@"
EOF
chmod +x "${BINDIR}/mabel"

cat > "${BINDIR}/mabel-prefs" << EOF
#!/bin/sh
export GI_TYPELIB_PATH="${LIBDIR}:\${GI_TYPELIB_PATH}"
export GSETTINGS_SCHEMA_DIR="${SCHEMADIR}:\${GSETTINGS_SCHEMA_DIR}"
exec gjs -m "${LIBDIR}/prefs/main.js" "\$@"
EOF
chmod +x "${BINDIR}/mabel-prefs"

# Install systemd user service
cat > "${SYSTEMDDIR}/mabel.service" << EOF
[Unit]
Description=Mabel animated video wallpaper daemon
After=graphical-session.target wayland.service
Wants=graphical-session.target
ConditionEnvironment=HYPRLAND_INSTANCE_SIGNATURE

[Service]
Type=simple
Environment=GI_TYPELIB_PATH=${LIBDIR}
Environment=GSETTINGS_SCHEMA_DIR=${SCHEMADIR}
ExecStart=${BINDIR}/mabel-daemon
Restart=on-failure
RestartSec=5
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=graphical-session.target
EOF

# Install Hyprland config snippet
cat > "${HYPRCONFDIR}/mabel.conf" << 'EOF'
# Mabel Hyprland integration
# Source this file from your hyprland.conf:
#   source = ~/.config/hypr/mabel.conf

# Autostart the daemon via systemd (preferred) or exec-once
# exec-once = mabel-daemon

# Wallpaper daemon (hyprpaper) - Mabel will use it for static frames
# If you don't have hyprpaper, install it or Mabel will fall back to awww/swaybg

# Keybinds for Mabel control (adjust as needed)
# bind = SUPER, M, exec, mabel toggle
# bind = SUPER SHIFT, M, exec, mabel restart
# bind = SUPER, comma, exec, mabel prefs
# bind = SUPER, bracketleft, exec, mabel volume 10
# bind = SUPER, bracketright, exec, mabel volume -10

# Optional: pause on lock via hypridle (add to hypridle.conf)
# listener = lock,exec,mabel pause
# listener = unlock,exec,mabel resume
# listener = dpms-on,exec,mabel resume
# listener = dpms-off,exec,mabel pause

# Layer rule for Mabel renderer windows (if needed)
# layerrule = noanim, mabel-monitor-*
# layerrule = noblur, mabel-monitor-*
EOF

# Install Waybar module config
mkdir -p "${HOME}/.config/waybar"
cat > "${HOME}/.config/waybar/mabel.json" << 'EOF'
{
    "custom/mabel": {
        "format": "{icon} {status}",
        "format-icons": {
            "playing": "",
            "paused": ""
        },
        "return-type": "json",
        "exec": "mabel status --json",
        "interval": 2,
        "on-click": "mabel toggle",
        "on-scroll-up": "mabel volume +5",
        "on-scroll-down": "mabel volume -5",
        "signal": 10,
        "tooltip": true
    }
}
EOF

echo ""
echo "Installation complete!"
echo ""
echo "Next steps:"
echo "1. Add ~/.local/bin to your PATH (if not already):"
echo "   export PATH=\"\$HOME/.local/bin:\$PATH\""
echo ""
echo "2. Enable and start the daemon:"
echo "   systemctl --user daemon-reload"
echo "   systemctl --user enable --now mabel.service"
echo ""
echo "3. Or source the Hyprland config snippet:"
echo "   echo 'source = ~/.config/hypr/mabel.conf' >> ~/.config/hypr/hyprland.conf"
echo ""
echo "4. Configure Mabel:"
echo "   mabel-prefs"
echo ""
echo "5. For Waybar, add to your waybar config:"
echo "   Include the module from ~/.config/waybar/mabel.json"
echo ""
echo "Logs: journalctl --user -u mabel -f"