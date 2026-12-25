/**
 * Draws a picture of water so that it moves.
 *
 * What was painted stays where it is: stones on the bed, the shadow of a boat, the wake of a rock. Over it go streaks of light:
 * soft, even noise that is smeared out along the current, so that it follows every bend and parts around every rock.
 *
 * Nothing can be carried along forever, because sooner or later it is pulled out of shape. So the noise is drawn twice. Each
 * copy fades in, goes along for a few seconds and fades out, and one is at its brightest when the other one starts again.
 */
import { FASTEST, FURTHEST } from "./flow.mjs";

/** A number as GLSL wants it, with a point. */
const glsl = value => value.toFixed(4);

/** How many squares water goes in a second at a speed of 1. */
export const PACE = 0.42;

/** How many seconds a copy lasts, and for how many seconds of the current a streak is smeared out. */
const LASTS = 3.2, SMEAR = 2;

/** How many squares the picture with the noise covers. */
const NOISE_SQUARES = 6.5;

export const VERTEX = `#version 300 es
  precision highp float;
  in vec2 aVertexPosition;             // inside the picture, 0 to 1
  uniform mat3 projectionMatrix;
  uniform mat3 translationMatrix;
  uniform vec2 waterSize;              // the size of the picture in squares
  out vec2 vPlace;
  void main() {
    vPlace = aVertexPosition * waterSize;
    gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
  }`;

export const FRAGMENT = `#version 300 es
  precision highp float;
  in vec2 vPlace;
  out vec4 colour;
  uniform sampler2D waterArt;          // the picture: water, and see-through where something else is
  uniform sampler2D waterCurrent;      // from currentSheet in flow.mjs
  uniform sampler2D waterNoise;        // from noiseSheet
  uniform vec2 waterSize;
  uniform vec4 waterFrame;             // where the picture is in its texture: left, top, width, height
  uniform float waterTime;             // in seconds
  uniform float waterSpeed;            // 1 is a calm river
  uniform float waterShine;            // how bright the streaks are, 1 is normal
  uniform float waterFoam;             // how much foam there is at the banks, 1 is normal
  uniform float waterBlur;             // the smaller copy of the picture in which its strokes are gone

  const int STEPS = 36;
  const float LASTS = ${glsl(LASTS)}, SMEAR = ${glsl(SMEAR)}, STEP = (LASTS + SMEAR) / float(STEPS);

  vec4 noise(vec2 at) { return texture(waterNoise, at / ${glsl(NOISE_SQUARES)}); }

  /** The current, in squares a second, and how many squares the bank is away. */
  vec3 currentAt(vec2 at) {
    vec3 sheet = textureLod(waterCurrent, at / waterSize, 0.0).rgb;
    vec2 way = ((sheet.rg * 255.0) - 127.5) / 127.5;
    way *= smoothstep(0.004, 0.02, length(way));
    return vec3(way * ${glsl(FASTEST * PACE)} * waterSpeed, sheet.b * ${glsl(FURTHEST)});
  }

  vec2 inArt(vec2 at) { return waterFrame.xy + (clamp(at / waterSize, 0.0, 1.0) * waterFrame.zw); }

  /** The colour of the water around a spot, without the strokes on it. */
  vec3 softAt(vec2 at) {
    vec4 soft = textureLod(waterArt, inArt(at), waterBlur);
    return soft.rgb / max(soft.a, 0.01);
  }

  /** How much of a painted stroke there is at a spot: something pale, so brighter than the water in every colour. */
  float strokeAt(vec2 at) {
    vec4 art = texture(waterArt, inArt(at));
    vec3 more = (art.rgb / max(art.a, 0.01)) - softAt(at);
    return art.a * smoothstep(0.01, 0.05, min(more.r, min(more.g, more.b)));
  }

  void main() {
    // Look at the picture through the moving surface.
    vec2 sway = vec2(noise((0.28 * vPlace) + vec2(0.11, 0.07) * waterTime).r, noise((0.28 * vPlace) + vec2(5.0 - (0.09 * waterTime), 0.1 * waterTime)).g) - 0.5;
    vec3 current = currentAt(vPlace);
    float bank = current.z, fast = length(current.xy);
    vec4 here = texture(waterArt, inArt(vPlace));
    if ( here.a <= 0.002 ) { colour = vec4(0.0); return; }
    vec2 bent = vPlace + (0.035 * sway * smoothstep(0.0, 0.3, bank));
    vec4 art = texture(waterArt, inArt(bent));
    vec3 bed = (art.a > 0.9) ? art.rgb / art.a : here.rgb / here.a;
    vec3 soft = softAt(vPlace);

    // Two copies that take turns. They don't do that everywhere at once, or the whole river would beat like a heart. But that
    // has to change slowly from place to place, because water that is further along next to water that isn't gets torn.
    float turn = (waterTime / LASTS) + (0.3 * sin(dot(vPlace, vec2(0.43, 0.29)))) + (0.3 * sin(dot(vPlace, vec2(-0.31, 0.47)) + 2.0));
    vec2 age = fract(vec2(turn, turn + 0.5)), share = 1.0 - abs((2.0 * age) - 1.0);
    vec2 first = floor(turn) * vec2(3.7, 7.1), second = floor(turn + 0.5) * vec2(5.3, 2.9) + 4.4;

    // Go up the river from here, and collect what will have come down by now.
    float flowing = smoothstep(0.03, 0.14, fast);
    float grain = max(1.0, 0.8 * waterSpeed); // Fast water has longer and wider streaks.
    vec2 streak = vec2(0.0), weight = vec2(0.0001);
    vec2 at = vPlace;
    if ( flowing > 0.0 ) {
      for ( int i = 0; i < STEPS; i++ ) {
        float gone = (float(i) + 0.5) * STEP;
        vec2 part = max(vec2(0.0), 1.0 - (abs(gone - (age * LASTS) - (0.5 * SMEAR)) / (0.5 * SMEAR)));
        if ( part.x > 0.0 ) streak.x += part.x * noise((at / grain) + first).r;
        if ( part.y > 0.0 ) streak.y += part.y * noise((at / grain) + second).g;
        weight += part;
        at -= STEP * currentAt(at - (0.5 * STEP * current.xy)).xy;
      }
    }
    streak /= weight;
    // How far this is from the usual, in standard deviations.
    float crest = (dot(streak, share) - 0.5) / (0.11 * length(share));
    float patches = noise((0.17 * vPlace) - (0.02 * waterTime)).a - 0.5;
    float light = smoothstep(0.95, 1.6, crest + (1.1 * patches)), shade = smoothstep(0.6, 2.4, -crest);

    // Still water has a net of thin lines that wander about: where two layers of noise are the same.
    float net = 1.0 - smoothstep(0.0, 0.075, abs(noise((0.33 * vPlace) + (0.035 * waterTime)).r - noise((0.33 * vPlace.yx) + vec2(3.0 - (0.04 * waterTime), 0.03 * waterTime)).g));
    float quiet = net * smoothstep(0.45, 0.85, noise((0.16 * vPlace) + vec2(0.03, -0.02) * waterTime).b);
    light = mix(0.55 * quiet, light, flowing);
    shade = mix(0.0, shade, flowing);

    // The strokes that were painted on the water stay where they are, like the wake of a rock, but the light runs along them.
    float painted = strokeAt(vPlace) * flowing;
    vec3 water = mix(bed, min(bed, soft + 0.02), painted * (1.0 - smoothstep(-1.4, 1.0, crest)) * 0.8);

    // Foam laps at the banks and is torn off by the current.
    float edge = bank + (0.05 * sin((1.3 * waterTime) + (9.0 * noise(0.24 * vPlace).g))) + mix(0.12 * sway.x, -0.06 * crest, flowing);
    float foam = waterFoam * (0.2 + (0.25 * smoothstep(0.2, 1.2, fast))) * (1.0 - smoothstep(0.03, 0.2, edge));

    vec3 bright = soft + (0.75 * (soft + 0.14) * (1.0 - soft));
    water *= 1.0 - (0.10 * waterShine * shade);
    water = mix(water, bright, clamp((0.55 * waterShine * light) + foam, 0.0, 0.9));
    colour = vec4(clamp(water, 0.0, 1.0), 1.0) * here.a;
  }`;

/** How many times the picture has to be halved until its painted strokes are gone. */
export const blurFor = pixelsPerSquare => Math.max(0, Math.log2(0.2 * pixelsPerSquare));
