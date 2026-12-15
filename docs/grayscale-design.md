# Grayscale Filter Design

## Design Choice

I will implement the grayscale filter as a **final shader stage inside the `AsciiBin` chain** (after the main ASCII shader, before the output capsfilter), and for plain video (no ASCII), I will add a simple **`GrayscaleBin` that wraps the plain sink** with a grayscale shader. This ensures:

1. **Color mask works with original colors** - the mask runs in the ASCII shader BEFORE the grayscale stage
2. **ASCII effect works with original colors** - same reason
3. **Still frames work** - the snapshot path reuses `AsciiBin`
4. **Plain video works** - `GrayscaleBin` wraps the plain sink when ASCII is off
5. **No extra CPU copies** - everything stays in GL memory via `glshader`
6. **Live toggle** - D-Bus method `SetGrayscale(b)` + uniform update, like `SetAscii`

## Pipeline Structure

### With ASCII enabled:
```
playbin -> glupload -> glcolorconvert -> capsfilter -> (glcolorscale + capsfilter)x4
  -> glcolorscale -> gridFilter -> bloomShader -> bloomFilter -> mainShader
  -> grayscaleShader -> outFilter -> plainSink (gtk4paintablesink)
```

### Without ASCII (plain video):
```
playbin -> grayscaleBin (grayscaleShader) -> plainSink (gtk4paintablesink)
```

## Grayscale Shader

Simple fragment shader using Rec.709 luma weights:
```glsl
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
    vec3 col = texture2D(tex, v_texcoord).rgb;
    float y = luma(col);
    gl_FragColor = vec4(vec3(y), 1.0);
}
```

Uniform: `enabled` (bool) - when false, passes through unchanged.

## Settings

- GSettings: `grayscale-enabled` (boolean, default false)
- Schema key: `grayscale-enabled`
- CLI: `mabel grayscale [on|off]` (toggles if no arg)
- Status JSON: `"grayscale": true/false`
- Prefs: Switch row in a new "Effects" group (separate from ASCII)

## D-Bus Protocol

New method on renderer control interface:
```xml
<method name="SetGrayscale">
  <arg type="b" name="enabled" direction="in"/>
</method>
```

New signal (optional): `GrayscaleChanged(enabled)`

## Implementation Plan

1. **Shader**: Add `grayscale.frag` to `src/renderer/`
2. **AsciiBin**: Add `grayscaleShader` + `grayscaleFilter` to chain, `setGrayscale(enabled)` method
3. **VideoSource**: Add `grayscaleEnabled` state, `GrayscaleBin` class, integrate with `setAscii`/`swapToPlainSink`
4. **Daemon**: Read `grayscale-enabled` setting, watch changes, send `SetGrayscale` D-Bus
5. **Control protocol**: Add `SetGrayscale` method
6. **CLI**: `mabel grayscale [on|off]`
7. **Prefs**: Switch row in new "Effects" group
8. **Schema**: Add `grayscale-enabled` key
8. **Snapshot**: Reuses `AsciiBin` - automatically gets grayscale
9. **Tests**: Unit tests for new code paths
10. **i18n**: Update po templates
10. **Docs**: Update `hyprland-usage.md` and README