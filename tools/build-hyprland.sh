#!/usr/bin/env bash
# Build Mabel for Hyprland
set -euo pipefail
cd "$(dirname "$0")/.."

OUT="build/hyprland"
rm -rf "$OUT"
mkdir -p "$OUT"

# Compile TypeScript
npx tsc -p tsconfig.hyprland.json

# Copy renderer shaders
mkdir -p "$OUT/renderer"
mkdir -p "$OUT/renderer/sources"
cp src/renderer/ascii.frag src/renderer/ascii-bloom.frag "$OUT/renderer/"
cp src/renderer/grayscale.frag "$OUT/renderer/sources/"

# Copy schemas
mkdir -p "$OUT/schemas"
cp src/schemas/org.mabel.gschema.xml "$OUT/schemas/"
glib-compile-schemas "$OUT/schemas"

# Copy translations
mkdir -p "$OUT/po"
cp po/*.po "$OUT/po/" 2>/dev/null || true

# Create wrapper scripts
cat > "$OUT/mabel-daemon" << 'EOF'
#!/usr/bin/env gjs
// Mabel daemon entry point
imports.searchPath.unshift(imports.searchPath[0] + '/mabel');
import {main} from './daemon/main.js';
main().catch(e => {
    logError(`Daemon failed: ${e}`);
    importSystem.exit(1);
});
EOF
chmod +x "$OUT/mabel-daemon"

cat > "$OUT/mabel-cli" << 'EOF'
#!/usr/bin/env gjs
// Mabel CLI entry point
imports.searchPath.unshift(imports.searchPath[0] + '/mabel');
import {runCLI} from './hyprland/cli.js';
const args = ARGV.slice(1);
runCLI(args).then(code => importSystem.exit(code));
EOF
chmod +x "$OUT/mabel-cli"

cat > "$OUT/mabel-prefs" << 'EOF'
#!/usr/bin/env gjs
// Mabel preferences entry point
imports.searchPath.unshift(imports.searchPath[0] + '/mabel');
import {main} from './prefs/main.js';
main().catch(e => {
    logError(`Prefs failed: ${e}`);
    importSystem.exit(1);
});
EOF
chmod +x "$OUT/mabel-prefs"

echo "Build complete: $OUT"