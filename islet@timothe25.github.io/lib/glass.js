// SPDX-License-Identifier: MIT
// Liquid Glass: the island as a slab of glass over what's behind it.
//
// What's under the island is captured (the island itself hidden for that
// instant), then drawn through one fragment shader that does all of the
// material at once:
//   - a soft blur of the background, with more vibrant colours;
//   - lensing: towards the rim the glass bends the light, the background
//     slides and magnifies like through a thick convex edge;
//   - a little chromatic dispersion where the bending is strongest;
//   - a specular highlight that follows a light (which leans towards the
//     pointer), a bright hairline rim and a darker far edge for depth;
//   - the rounded shape itself, anti-aliased, for any size and radius, so the
//     glass morphs with the island frame by frame.

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';

const DECLARATIONS = `
uniform float u_w;
uniform float u_h;
uniform float u_r;
uniform float u_scale;
uniform float u_dark;
uniform float u_alpha;
uniform float u_lx;
uniform float u_ly;

float islet_round_box(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + vec2(r);
    return min(max(q.x, q.y), 0.0) + length(max(q, vec2(0.0))) - r;
}
`;

const CODE = `
vec2 size = vec2(max(u_w, 1.0), max(u_h, 1.0));
vec2 uv = cogl_tex_coord_in[0].st;
vec2 halfSize = size * 0.5;
vec2 p = uv * size - halfSize;
float radius = min(u_r, min(halfSize.x, halfSize.y));
float d = islet_round_box(p, halfSize, radius);

// Anti-aliased shape (one pixel of coverage at the border).
float mask = clamp(0.5 - d, 0.0, 1.0);

// The surface normal at the rim, from the distance field's gradient.
float e = 1.0;
vec2 n = vec2(
    islet_round_box(p + vec2(e, 0.0), halfSize, radius) - islet_round_box(p - vec2(e, 0.0), halfSize, radius),
    islet_round_box(p + vec2(0.0, e), halfSize, radius) - islet_round_box(p - vec2(0.0, e), halfSize, radius));
n = n / max(length(n), 0.0001);

// Lens band: strongest at the rim, nothing in the middle.
float band = 26.0 * u_scale;
float t = clamp(1.0 + d / band, 0.0, 1.0);
float lens = t * t * (3.0 - 2.0 * t);
lens = lens * lens;

vec2 texel = 1.0 / size;
vec2 refracted = uv * size - n * lens * band * 1.15;
vec2 dispersion = n * lens * 2.6 * u_scale;

// The background arrives already frosted (GNOME's Gaussian blur on the
// capture): here it is only bent, and split a little into its colours.
vec3 col = vec3(
    texture2D(cogl_sampler0, clamp((refracted - dispersion) * texel, 0.0, 1.0)).r,
    texture2D(cogl_sampler0, clamp(refracted * texel, 0.0, 1.0)).g,
    texture2D(cogl_sampler0, clamp((refracted + dispersion) * texel, 0.0, 1.0)).b);

// Vibrancy, then the glass's own tint (dark or light).
float luma = dot(col, vec3(0.299, 0.587, 0.114));
col = mix(vec3(luma), col, u_dark > 0.5 ? 1.35 : 1.15);
vec3 tint = u_dark > 0.5 ? vec3(0.05, 0.05, 0.065) : vec3(0.985, 0.985, 0.995);
// Lighter in the lens band: the rim catches more light than the middle.
float body = u_dark > 0.5 ? 0.6 : 0.68;
col = mix(col, tint, body - 0.14 * lens);

// Light: specular sweep along the rim facing it, hairline rim, deeper far edge.
vec2 light = normalize(vec2(u_lx, u_ly));
float facing = max(dot(n, light), 0.0);
float away = max(dot(n, -light), 0.0);
float spec = pow(facing, 2.5) * lens;
float rim = 1.0 - smoothstep(0.0, 1.8 * u_scale, -d);
col += vec3(1.0) * (spec * (u_dark > 0.5 ? 0.42 : 0.38) + rim * (0.09 + 0.5 * facing));
col -= vec3(u_dark > 0.5 ? 0.06 : 0.09) * away * away * lens;
// A faint sheen across the top.
col += vec3(u_dark > 0.5 ? 0.035 : 0.02) * (1.0 - smoothstep(0.0, 0.45, uv.y));

float alpha = mask * u_alpha;
cogl_color_out = vec4(clamp(col, 0.0, 1.0) * alpha, alpha);
`;

/**
 * The shader, on GNOME 46–50 through Shell.GLSLEffect, on GNOME 51+ (which
 * dropped it) through Clutter.ShaderEffect and Cogl snippets.
 */
let GlassEffectClass = null;

function effectClass() {
    if (GlassEffectClass)
        return GlassEffectClass;
    if (Shell.GLSLEffect) {
        GlassEffectClass = GObject.registerClass(
        class IsletGlassEffect extends Shell.GLSLEffect {
            vfunc_build_pipeline() {
                const hook = Shell.SnippetHook?.FRAGMENT ?? Cogl.SnippetHook.FRAGMENT;
                this.add_glsl_snippet(hook, DECLARATIONS, CODE, true);
            }

            setUniform(name, value) {
                this._locations ??= {};
                this._locations[name] ??= this.get_uniform_location(name);
                this.set_uniform_float(this._locations[name], 1, [value]);
            }
        });
    } else {
        GlassEffectClass = GObject.registerClass(
        class IsletGlassEffect extends Clutter.ShaderEffect {
            vfunc_get_static_snippet() {
                const snippet = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, DECLARATIONS, null);
                snippet.set_replace(CODE);
                return snippet;
            }

            setUniform(name, value) {
                this.set_uniform_float(name, 1, [value]);
            }
        });
    }
    return GlassEffectClass;
}

/** The glass slab: a backdrop actor with the captured background and the shader. */
export class Glass {
    constructor() {
        // Clipped: the shader's texture is exactly the glass, whatever the background's extent.
        this.actor = new Clutter.Actor({visible: false, opacity: 0, clip_to_allocation: true});
        this._snapshot = new Clutter.Actor();
        this._snapshot.set_content_scaling_filters(Clutter.ScalingFilter.TRILINEAR, Clutter.ScalingFilter.LINEAR);
        // Frosting: GNOME's own Gaussian blur (the lock screen's), on the capture only.
        try {
            this._blur = new Shell.BlurEffect({mode: Shell.BlurMode.ACTOR, brightness: 1.0});
            this._blurRadius(24);
            this._snapshot.add_effect_with_name('islet-frost', this._blur);
        } catch (e) {
            console.warn(`Islet: no blur for Liquid Glass: ${e.message}`);
            this._blur = null;
        }
        this.actor.add_child(this._snapshot);
        this._values = {};
        this.effect = null;
        try {
            const Effect = effectClass();
            this.effect = new Effect();
            this.actor.add_effect_with_name('islet-glass', this.effect);
        } catch (e) {
            console.warn(`Islet: Liquid Glass is unavailable here: ${e.message}`);
            this.effect = null;
        }
        this._light = [-0.45, -0.9];
        this._lightGoal = [-0.45, -0.9];
    }

    _blurRadius(radius) {
        // GNOME 46 calls it "radius"; older builds called it "sigma".
        if (!this._blur)
            return;
        if ('radius' in this._blur)
            this._blur.radius = radius;
        else
            this._blur.sigma = radius / 2;
    }

    get available() {
        return this.effect !== null;
    }

    _set(name, value) {
        if (!this.effect || this._values[name] === value)
            return false;
        this._values[name] = value;
        this.effect.setUniform(name, value);
        return true;
    }

    /**
     * Shapes the glass for this frame.
     *
     * @param {object} geometry - {width, height, radius, scale, dark, alpha}
     */
    update({width, height, radius, scale, dark, alpha}) {
        let changed = false;
        changed = this._set('u_w', width) || changed;
        changed = this._set('u_h', height) || changed;
        changed = this._set('u_r', radius) || changed;
        if (this._scale !== scale) {
            this._scale = scale;
            this._blurRadius(Math.round(26 * scale));
        }
        changed = this._set('u_scale', scale) || changed;
        changed = this._set('u_dark', dark ? 1 : 0) || changed;
        changed = this._set('u_alpha', 1) || changed;
        changed = this._set('u_lx', this._light[0]) || changed;
        changed = this._set('u_ly', this._light[1]) || changed;
        this.actor.opacity = Math.round(255 * alpha);
        this.actor.visible = alpha > 0.004;
        if (changed)
            this.effect?.queue_repaint();
    }

    /** The light leans towards the pointer (x, y relative to the glass centre, -1…1). */
    leanTowards(x, y) {
        const lx = -0.45 + 0.6 * x, ly = -0.9 + 0.35 * y;
        const len = Math.hypot(lx, ly) || 1;
        this._lightGoal = [lx / len, ly / len];
    }

    /** One step of the light easing towards its goal; true while it still moves. */
    stepLight() {
        const [gx, gy] = this._lightGoal;
        const [x, y] = this._light;
        const nx = x + (gx - x) * 0.18, ny = y + (gy - y) * 0.18;
        this._light = [nx, ny];
        const moving = Math.abs(gx - nx) + Math.abs(gy - ny) > 0.002;
        this._set('u_lx', nx);
        this._set('u_ly', ny);
        this.effect?.queue_repaint();
        return moving;
    }

    /** Shows the captured background, placed in the glass's own coordinates. */
    setBackground(content, x, y, width, height) {
        this._snapshot.set_content(content);
        this._snapshot.set_position(x, y);
        this._snapshot.set_size(width, height);
        this._snapRect = {x, y, width, height};
    }

    /** Keeps the background still on screen while the glass moves (its origin changed by dx, dy). */
    placeBackground(x, y) {
        this._snapshot.set_position(x, y);
    }

    clear() {
        this._snapshot.set_content(null);
    }

    destroy() {
        this.actor.destroy();
    }
}
