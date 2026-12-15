#version 100
// Mabel grayscale filter (GStreamer glshader, GLSL 100).
// Input: the previous stage output (full screen size).
// Uniform: enabled = 1 to apply grayscale, 0 = passthrough.
#ifdef GL_ES
precision highp float;
#endif
varying vec2 v_texcoord;
uniform sampler2D tex;
uniform int enabled;

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

void main() {
    vec3 col = texture2D(tex, v_texcoord).rgb;
    if (enabled == 1) {
        float y = luma(col);
        gl_FragColor = vec4(vec3(y), 1.0);
    } else {
        gl_FragColor = vec4(col, 1.0);
    }
}