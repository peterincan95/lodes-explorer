/**
 * WebGL2 commute lines, or the blocks as points (Renderer.view). Each OD pair is a quad from its home block to its
 * work block, coloured along its length: CONFIG.homeColor at home fading to
 * CONFIG.midOpacity in the middle, then rising into CONFIG.workColor at the workplace.
 *
 * Lines add up as light in a half-float framebuffer (order doesn't matter), and a tone
 * pass maps that light back into range, so where thousands of lines meet they bloom
 * towards white rather than clipping flat. That goes over the shaded relief; the highways
 * and state lines go over both, and the labels on a 2D canvas above.
 *
 * Everything is on a globe (see globe.ts). Each state is a layer of its own, so one can fade
 * out while the next fades in.
 */
import { CONFIG } from "./config.js";
import { type City, type Lines, type Meta, type Points } from "./data";
import { createPass, type Pass } from "./gl";
import { Relief } from "./relief";
import { Tiles } from "./tiles";
import { Water } from "./water";
import { altitudeFor, CENTER_GLSL, focalLength, GLOBE_GLSL, GLOBE_UNIFORMS, fit, project, setBounds, setCenter, setGlobe, setReach, type Bounds, type Camera, type Size } from "./globe";

// Lines are read from textures by vertex number, six vertices (two triangles) a line, with
// no vertex attributes or index buffer, so the GPU holds only 9 bytes a line. Vertex work
// is small next to filling pixels (about 3 ms for a million lines on an integrated GPU).
const LINE_VERTEX = `#version 300 es
precision highp float;
precision highp usampler2D;
uniform usampler2D u_ends;   // home x, y, work x, y per line, quantized 0–65535
uniform usampler2D u_counts; // workers per line
uniform vec2 u_origin;   // the bounds' corner, radians from the camera's centre
uniform vec2 u_span;     // the bounds' size, radians
uniform float u_gain;    // the layer's exposure and fade
uniform float u_reach;   // tangent of the angle from the camera's centre that lines are cut off at
uniform float u_halfWidth; // device px, the quad's half width, room for smoothing included
uniform float u_alpha;
uniform float u_countPower;
uniform float u_alphaMax;
out float v_t;
out float v_side;
out float v_alpha;
${GLOBE_GLSL}
const vec2 CORNERS[6] = vec2[6](vec2(0, -1), vec2(0, 1), vec2(1, -1), vec2(1, -1), vec2(0, 1), vec2(1, 1));
vec3 fromPlane(vec2 g) { // the surface under a point on that plane
  float q = 1.0 + dot(g, g);
  float r = sqrt(q);
  return vec3(g / r, dot(g, g) / (q + r));
}
void main() {
  int line = gl_VertexID / 6;
  vec2 corner = CORNERS[gl_VertexID - line * 6];
  int width = textureSize(u_ends, 0).x;
  ivec2 at = ivec2(line % width, line / width);
  vec4 ends = vec4(texelFetch(u_ends, at, 0)) / 65535.0;
  float count = float(texelFetch(u_counts, at, 0).r);
  // A line can end far outside the view, even over the horizon, so it's cut to the part near
  // the view. That's done on the plane touching the globe at the view's centre, seen from the
  // globe's middle, where the shortest way between two places is a straight line.
  vec3 homeAt = surface(u_origin + ends.xy * u_span);
  vec3 workAt = surface(u_origin + ends.zw * u_span);
  vec2 from = homeAt.xy / (1.0 - homeAt.z);
  vec2 to = workAt.xy / (1.0 - workAt.z);
  float limit = u_reach * u_reach;
  bool isSeen = true;
  float start = 0.0;
  float end = 1.0;
  vec3 startAt = homeAt;
  vec3 endAt = workAt;
  if (max(dot(from, from), dot(to, to)) > limit) {
    vec2 run = to - from;
    float a = max(dot(run, run), 1e-20);
    float b = dot(from, run);
    float turn = from.x * run.y - from.y * run.x;
    float inside = a * limit - turn * turn;
    float root = sqrt(max(inside, 0.0));
    start = max(0.0, (-b - root) / a);
    end = min(1.0, (-b + root) / a);
    isSeen = inside > 0.0 && start < end;
    if (start > 0.0) startAt = fromPlane(from + start * run);
    if (end < 1.0) endAt = fromPlane(from + end * run);
  }
  vec2 home = toScreen(startAt);
  vec2 work = toScreen(endAt);
  vec2 along = work - home;
  float len = length(along);
  vec2 dir = len > 1e-4 ? along / len : vec2(1.0, 0.0);
  vec2 normal = vec2(-dir.y, dir.x);
  vec2 p = mix(home, work, corner.x) + normal * corner.y * u_halfWidth;
  gl_Position = isSeen ? vec4(p / (0.5 * u_viewport), 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  // How far along the whole line this end of the part drawn is, for its colour.
  float whole = max(distance(homeAt, workAt), 1e-12);
  v_t = corner.x < 0.5
    ? (start > 0.0 ? min(1.0, distance(homeAt, startAt) / whole) : 0.0)
    : (end < 1.0 ? min(1.0, distance(homeAt, endAt) / whole) : 1.0);
  v_side = corner.y * u_halfWidth;
  v_alpha = min(u_alphaMax, u_alpha * pow(count, u_countPower)) * u_gain;
}`;

const LINE_FRAGMENT = `#version 300 es
precision highp float;
in float v_t;
in float v_side;
in float v_alpha;
uniform vec3 u_home;
uniform vec3 u_work;
uniform float u_homeFadeTo;
uniform float u_workFadeFrom;
uniform float u_mid;
uniform float u_coreHalf;  // device px, half the drawn width
uniform float u_thinness;  // under a device pixel wide, the share of it a line covers
out vec4 color;
void main() {
  float cover = clamp(u_coreHalf + 0.5 - abs(v_side), 0.0, 1.0); // a pixel-wide ramp at the edge
  vec3 c;
  float a;
  if (v_t < u_homeFadeTo) {
    c = u_home;
    a = mix(1.0, u_mid, v_t / u_homeFadeTo);
  } else if (v_t > u_workFadeFrom) {
    c = u_work;
    a = mix(u_mid, 1.0, (v_t - u_workFadeFrom) / (1.0 - u_workFadeFrom));
  } else {
    c = mix(u_home, u_work, (v_t - u_homeFadeTo) / max(u_workFadeFrom - u_homeFadeTo, 1e-5));
    a = u_mid;
  }
  color = vec4(c * (a * cover * v_alpha * u_thinness), 0.0);
}`;

// Points: one per block, at its internal point. Colour blends homeColor and workColor by
// the block's share of residents and workers, and size follows the two together.
const POINT_VERTEX = `#version 300 es
layout(location = 0) in vec2 a_position; // 0–1 over the state's bounds
layout(location = 1) in vec2 a_people;   // workers, residents
uniform vec2 u_origin;
uniform vec2 u_span;
uniform float u_gain;
uniform float u_size;      // device px across for a block of u_sizeFor people
uniform float u_sizeFor;
uniform float u_sizePower; // size grows as people to this power (0.5 makes area follow people)
uniform float u_sizeMax;   // device px
uniform float u_alpha;
uniform vec3 u_home;
uniform vec3 u_work;
out vec3 v_color;
out float v_alpha;
out float v_size;
${GLOBE_GLSL}
void main() {
  float total = a_people.x + a_people.y;
  float wanted = min(u_sizeMax, u_size * pow(total / u_sizeFor, u_sizePower));
  // Under a pixel across, a point is drawn a pixel wide and fades by the share it would cover.
  v_size = max(wanted, 1.0);
  vec3 at = onGlobe(u_origin + a_position * u_span);
  gl_Position = at.z > 0.0 ? vec4(at.xy / (0.5 * u_viewport), 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = total > 0.0 ? v_size + 1.0 : 0.0;
  v_color = mix(u_home, u_work, a_people.x / max(total, 1.0));
  v_alpha = u_alpha * pow(wanted / v_size, 2.0) * u_gain;
}`;

const POINT_FRAGMENT = `#version 300 es
precision highp float;
in vec3 v_color;
in float v_alpha;
in float v_size;
out vec4 color;
void main() {
  // A round dot with a one-pixel soft edge (the sprite is a pixel wider than the dot).
  float r = length(gl_PointCoord - 0.5) * (v_size + 1.0);
  float cover = clamp(v_size * 0.5 + 0.5 - r, 0.0, 1.0);
  color = vec4(v_color * (v_alpha * cover), 0.0);
}`;

// State lines: an instanced quad per pair of neighbouring vertices. A vertex with
// an impossible latitude ends a line, so pairs with one aren't drawn.
const BASEMAP_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_from; // degrees
layout(location = 1) in vec2 a_to;
uniform float u_halfWidth;
out float v_side;
${GLOBE_GLSL}
${CENTER_GLSL}
const vec2 CORNERS[6] = vec2[6](vec2(0, -1), vec2(0, 1), vec2(1, -1), vec2(1, -1), vec2(0, 1), vec2(1, 1));
void main() {
  vec2 corner = CORNERS[gl_VertexID];
  vec3 from = onGlobe(fromCenter(a_from));
  vec3 to = onGlobe(fromCenter(a_to));
  vec2 along = to.xy - from.xy;
  float len = length(along);
  vec2 dir = len > 1e-4 ? along / len : vec2(1.0, 0.0);
  vec2 p = mix(from.xy, to.xy, corner.x) + vec2(-dir.y, dir.x) * corner.y * u_halfWidth;
  bool isDrawn = max(a_from.y, a_to.y) < 100.0 && min(from.z, to.z) > 0.0;
  gl_Position = isDrawn ? vec4(p / (0.5 * u_viewport), 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  v_side = corner.y * u_halfWidth;
}`;

const BASEMAP_FRAGMENT = `#version 300 es
precision highp float;
in float v_side;
uniform highp float u_halfWidth;
uniform vec4 u_color;
uniform bool u_isLightest;
out vec4 color;
void main() {
  float cover = clamp(u_halfWidth - abs(v_side), 0.0, 1.0);
  // Highways keep the lighter of themselves and the map, which takes no notice of alpha.
  color = u_isLightest ? vec4(u_color.rgb * cover, 1.0) : vec4(u_color.rgb, u_color.a * cover);
}`;

const TONE_VERTEX = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const TONE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_light;
uniform float u_saturation;
out vec4 color;
void main() {
  vec3 light = texture(u_light, v_uv).rgb;
  vec3 c = 1.0 - exp(-light);
  float grey = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = clamp(mix(vec3(grey), c, u_saturation), 0.0, 1.0);
  color = vec4(c, 1.0); // present() screens it over the ground
}`;

// Darkens what's on screen towards the globe's edge, and blacks out what's past it.
const EDGE_FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 u_middle; // px
uniform float u_edge;  // px from the middle to the globe's edge
uniform float u_fade;  // px
out vec4 color;
float noise(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  float kept = smoothstep(0.0, 1.0, (u_edge - distance(gl_FragCoord.xy, u_middle)) / u_fade);
  // Noise of about one grey level, at the water's brightness, hides the steps between greys this dark.
  if (kept > 0.0 && kept < 1.0) kept = clamp(kept + (noise(gl_FragCoord.xy) - 0.5) / 32.0, 0.0, 1.0);
  color = vec4(0.0, 0.0, 0.0, kept); // present() multiplies the screen by it
}`;

/** A CSS colour as 0–1 RGBA. */
const colorCanvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
const parsed = new Map<string, [number, number, number, number]>();
export function rgba(css: string): [number, number, number, number] {
  const known = parsed.get(css);
  if (known) return known;
  colorCanvas.clearRect(0, 0, 1, 1);
  colorCanvas.fillStyle = "#000";
  colorCanvas.fillStyle = css;
  colorCanvas.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = colorCanvas.getImageData(0, 0, 1, 1).data;
  const color: [number, number, number, number] = [r! / 255, g! / 255, b! / 255, a! / 255];
  parsed.set(css, color);
  return color;
}

export type View = "lines" | "points";

const LABEL_FONT = '"Roboto Variable", Roboto, system-ui, sans-serif';

interface LightTarget {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  width: number;
  height: number;
}

interface LineTextures {
  ends: WebGLTexture;
  counts: WebGLTexture;
  count: number;
}

const LENGTH_SAMPLE = 1500;

/** The mean length of the parts of lines within the view, as a share of the view's height. */
function meanLength({ ends, length }: Lines, bounds: Bounds, camera: Camera, size: Size) {
  const at = (k: number) =>
    project(camera, size, bounds.west + (ends[k]! / 65535) * bounds.lonSpan, bounds.south + (ends[k + 1]! / 65535) * bounds.latSpan);
  let total = 0;
  for (let i = 0; i < length; i++) {
    const [from, to] = [at(i * 4), at(i * 4 + 2)];
    if (!from || !to) continue;
    // The share of the line between each pair of the view's edges.
    let [start, end] = [0, 1];
    for (const [axis, side] of [[0, size.width], [1, size.height]] as const) {
      const run = to[axis] - from[axis];
      if (run === 0) {
        if (from[axis] < 0 || from[axis] > side) end = 0;
        continue;
      }
      const [a, b] = [-from[axis] / run, (side - from[axis]) / run];
      start = Math.max(start, Math.min(a, b));
      end = Math.min(end, Math.max(a, b));
    }
    if (end > start) total += (end - start) * Math.hypot(to[0] - from[0], to[1] - from[1]);
  }
  return length && size.height > 0 ? total / length / size.height : 0;
}

/** Outlines on the GPU: the state lines, or the highways of one rank. */
interface Outline {
  buffer: WebGLBuffer;
  vao: WebGLVertexArrayObject;
  count: number;
}

/** A vertex with this latitude ends a line, as in state-outlines.bin. */
const BREAK = 999;

/** One state on the map: its lines, points and labels, and how far it has faded in. */
export interface StateLayer {
  meta: Meta;
  /** The view that shows the whole state; zoom 1. */
  home: Camera;
  /** The line sample, and the one block's lines shown instead while a block is chosen. */
  sample: LineTextures;
  focus: LineTextures;
  isFocused: boolean;
  /** The first few lines, for working out how much of a view they cover. */
  few: Lines | null;
  /** Their mean length on the current view and the home view, as a share of its height, each kept until that view changes. */
  viewLength: { camera: Camera | null; mean: number };
  homeLength: { camera: Camera | null; mean: number };
  pointVao: WebGLVertexArrayObject;
  pointBuffers: WebGLBuffer[];
  pointCount: number;
  /** 0–1. It rises once there's something to show, and falls once another state is opened. */
  shown: number;
  isClosed: boolean;
}

export interface FrameStats {
  /** CPU time spent issuing the last frame, in ms. */
  cpuMs: number;
  linesDrawn: number;
  pointsDrawn: number;
}

export class Renderer {
  camera: Camera = { lon: -96, lat: 37, altitude: 1 };
  stats: FrameStats = { cpuMs: 0, linesDrawn: 0, pointsDrawn: 0 };
  view: View = "lines";
  /** Scratch canvas the label halos are drawn on before being laid down (paintLabels). */
  private haloLayer: HTMLCanvasElement | null = null;
  /** The labels of cities and towns, and of employers, each switched in the settings menu. */
  showPlaceLabels = CONFIG.showPlaceLabels;
  showEmployerLabels = CONFIG.showEmployerLabels;
  onStats?: (stats: FrameStats) => void;
  /** Called each time the screen is redrawn. */
  onPresent?: () => void;

  private gl: WebGL2RenderingContext;
  private labels: CanvasRenderingContext2D;
  /** Each state's city labels, in the order they claim space. */
  private cities: Record<string, City[]> = {};
  /**
   * Employer labels, and the city labels' shadows, have a canvas of their own, as
   * CONFIG.labelBlend mixes the whole city canvas with the map.
   */
  private employerLabels: CanvasRenderingContext2D;
  /** The open state's layer last, after any still fading out. */
  private layers: StateLayer[] = [];
  private fadedAt = 0;
  private basemapPass: Pass;
  private basemap: Outline | null = null;
  private linePass: Pass;
  private tonePass: Pass;
  private edgePass: Pass;
  private lineVao: WebGLVertexArrayObject;
  private pointPass: Pass;
  /** Where light is gathered: coarsely while the map moves, finer once it's still. `light` is the one on screen. */
  private movingLight: LightTarget | null = null;
  private stillLight: LightTarget | null = null;
  private light: LightTarget | null = null;
  private lightFormat: number;
  private frame = 0;
  /** While the camera moves, frames draw only part of the lines; a full frame follows once it settles. */
  private isMoving = false;
  private settleTimer = 0;
  private refineFrame = 0;
  private presentFrame = 0;
  /** Whether a drag has hold of the map; it doesn't settle until that lets go. */
  private isHeld = false;
  /** Called once the map has been still for CONFIG.settleMs. */
  onSettle?: () => void;
  /** The highways, by scale rank. */
  private highways: Outline[] = [];
  private relief: Relief;
  /** The detailed state lines. */
  private borders = new Tiles<Outline>({
    file: "border-tiles",
    span: ([first, count]) => [first! * 2, count! * 2],
    unpack: (packed, _, west, south) => {
      const vertices = new Float32Array(packed.length);
      for (let i = 0; i < packed.length; i += 2) {
        const isBreak = packed[i] === 65535;
        vertices[i] = isBreak ? 0 : west + packed[i]! / 65534;
        vertices[i + 1] = isBreak ? BREAK : south + packed[i + 1]! / 65534;
      }
      return this.uploadOutline(vertices);
    },
  }, () => this.requestPresent());
  private water: Water;

  constructor(private canvas: HTMLCanvasElement, labelCanvas: HTMLCanvasElement, employerLabelCanvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error("WebGL2 is not available");
    this.gl = gl;
    this.labels = labelCanvas.getContext("2d")!;
    this.employerLabels = employerLabelCanvas.getContext("2d")!;
    // The canvas draws labels with whatever font is loaded, so redraw once Roboto is in.
    Promise.all([document.fonts.load(`700 12px ${LABEL_FONT}`), document.fonts.load(`italic ${CONFIG.employerLabelWeight} 12px ${LABEL_FONT}`)])
      .then(() => this.requestRender())
      .catch(() => {});
    // Half floats need this to be rendered to; without it light clips at 1.
    this.lightFormat = gl.getExtension("EXT_color_buffer_float") ? gl.RGBA16F : gl.RGBA8;

    this.linePass = createPass(gl, LINE_VERTEX, LINE_FRAGMENT, [
      ...GLOBE_UNIFORMS, "u_origin", "u_span", "u_gain", "u_reach", "u_ends", "u_counts", "u_halfWidth", "u_alpha", "u_countPower", "u_alphaMax",
      "u_home", "u_work", "u_homeFadeTo", "u_workFadeFrom", "u_mid", "u_coreHalf", "u_thinness",
    ]);
    this.pointPass = createPass(gl, POINT_VERTEX, POINT_FRAGMENT, [
      ...GLOBE_UNIFORMS, "u_origin", "u_span", "u_gain", "u_size", "u_sizeFor", "u_sizePower", "u_sizeMax", "u_alpha", "u_home", "u_work",
    ]);
    this.tonePass = createPass(gl, TONE_VERTEX, TONE_FRAGMENT, ["u_light", "u_saturation"]);
    this.edgePass = createPass(gl, TONE_VERTEX, EDGE_FRAGMENT, ["u_middle", "u_edge", "u_fade"]);
    this.basemapPass = createPass(gl, BASEMAP_VERTEX, BASEMAP_FRAGMENT, [...GLOBE_UNIFORMS, "u_center", "u_halfWidth", "u_color", "u_isLightest"]);

    this.relief = new Relief(gl, () => this.requestPresent());
    this.water = new Water(gl, () => this.requestPresent());

    // An empty vertex array: the line shader reads everything from textures.
    this.lineVao = gl.createVertexArray()!;
  }

  /** The open state's layer. */
  get layer(): StateLayer | undefined {
    return this.layers.at(-1);
  }

  /** CSS px. */
  get size() {
    return { width: this.canvas.clientWidth, height: this.canvas.clientHeight };
  }

  /** How far in the view is on the open state: 1 shows all of it, 2 is twice as close. */
  get zoom() {
    return this.layer ? this.zoomOf(this.layer) : 1;
  }

  /** Whether the view is close enough in to tell blocks apart, for hovering and clicking them. */
  get canPick() {
    return this.zoom >= CONFIG.pickMinZoom || this.camera.altitude <= altitudeFor(CONFIG.pickMaxView);
  }

  private zoomOf(layer: StateLayer) {
    return layer.home.altitude / this.camera.altitude;
  }

  /** The zoom points are sized for. A small state's home view is already close in, so it starts past 1. */
  private pointZoomOf(layer: StateLayer) {
    return this.zoomOf(layer) * Math.max(1, altitudeFor(CONFIG.pointSmallView) / layer.home.altitude);
  }

  /** Starts every state on the map fading out. */
  closeStates() {
    for (const layer of this.layers) layer.isClosed = true;
    this.requestRender();
  }

  /** Opens a state as a new layer; the ones before it fade out. */
  openState(meta: Meta): StateLayer {
    const gl = this.gl;
    const textures = () => ({ ends: gl.createTexture()!, counts: gl.createTexture()!, count: 0 });
    this.closeStates();
    const layer: StateLayer = {
      meta,
      home: fit(meta.homeBounds, this.size),
      sample: textures(),
      focus: textures(),
      isFocused: false,
      few: null,
      viewLength: { camera: null, mean: 0 },
      homeLength: { camera: null, mean: 0 },
      pointVao: gl.createVertexArray()!,
      pointBuffers: [],
      pointCount: 0,
      shown: 0,
      isClosed: false,
    };
    this.layers.push(layer);
    this.requestRender();
    return layer;
  }

  /** Frees a layer that has faded out. */
  private drop(layer: StateLayer) {
    const gl = this.gl;
    for (const { ends, counts } of [layer.sample, layer.focus]) {
      gl.deleteTexture(ends);
      gl.deleteTexture(counts);
    }
    for (const buffer of layer.pointBuffers) gl.deleteBuffer(buffer);
    gl.deleteVertexArray(layer.pointVao);
    this.layers = this.layers.filter((l) => l !== layer);
  }

  /** Moves each layer's fade on by the time since the last frame. */
  private fade() {
    const now = performance.now();
    const step = CONFIG.fadeMs > 0 ? Math.min(50, now - this.fadedAt) / CONFIG.fadeMs : 1;
    this.fadedAt = now;
    for (const layer of [...this.layers]) {
      const isReady = (this.view === "lines" ? layer.sample.count : layer.pointCount) > 0;
      if (layer.isClosed) {
        layer.shown -= step;
        if (layer.shown <= 0) this.drop(layer);
        else this.requestRender();
      } else if (isReady && layer.shown < 1) {
        layer.shown = Math.min(1, layer.shown + step);
        this.requestRender();
      }
    }
  }

  /** Hands the GPU a state's lines; later draws use the first CONFIG.lineBudget of them. */
  setLines(layer: StateLayer, lines: Lines) {
    if (!this.layers.includes(layer)) return;
    this.upload(layer.sample, lines);
    const length = Math.min(lines.length, LENGTH_SAMPLE);
    layer.few = { ends: lines.ends.slice(0, length * 4), counts: lines.counts.slice(0, length), length };
    layer.viewLength.camera = layer.homeLength.camera = null;
    this.requestRender();
  }

  /** Shows only these lines (one block's) in the lines view, or the sample again with null. */
  setFocus(layer: StateLayer, lines: Lines | null) {
    // A state on its way out keeps showing what it did.
    if (layer.isClosed || !this.layers.includes(layer)) return;
    if (lines) this.upload(layer.focus, lines);
    layer.isFocused = lines !== null;
    this.requestRender();
  }

  setCities(cities: Record<string, City[]>) {
    this.cities = cities;
    this.requestRender();
  }

  /** Hands the GPU the state lines. */
  setBasemap(vertices: Float32Array) {
    this.basemap = this.uploadOutline(vertices);
    this.requestRender();
  }

  /** Hands the GPU the highways of each scale rank. */
  setHighways(ranks: Float32Array[]) {
    this.highways = ranks.map((vertices) => this.uploadOutline(vertices));
    this.requestPresent();
  }

  /** Downloads the water, and the detailed state lines around the view or the relief under it, where it shows them. */
  loadGround() {
    this.relief.load(this.camera, this.size);
    this.water.load(this.camera, this.size);
    if (CONFIG.showBasemap) this.borders.load(this.camera, this.size);
  }

  /** Hands the GPU outlines: longitude, latitude pairs in degrees, with a break after each line. */
  private uploadOutline(vertices: Float32Array): Outline {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    const buffer = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    for (const k of [0, 1]) {
      gl.enableVertexAttribArray(k);
      gl.vertexAttribDivisor(k, 1);
    }
    gl.bindVertexArray(null);
    return { vao, buffer, count: vertices.length / 2 };
  }

  private upload(target: LineTextures, lines: Lines) {
    const gl = this.gl;
    const width = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
    const height = Math.ceil(lines.length / width);
    const ends = new Uint16Array(width * height * 4);
    ends.set(lines.ends);
    const counts = new Uint8Array(width * height);
    counts.set(lines.counts);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    for (const [texture, format, internal, type, data] of [
      [target.ends, gl.RGBA_INTEGER, gl.RGBA16UI, gl.UNSIGNED_SHORT, ends],
      [target.counts, gl.RED_INTEGER, gl.R8UI, gl.UNSIGNED_BYTE, counts],
    ] as const) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, type, data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    target.count = lines.length;
  }

  /** Hands the GPU a state's block points. */
  setPoints(layer: StateLayer, points: Points) {
    if (!this.layers.includes(layer)) return;
    const gl = this.gl;
    gl.bindVertexArray(layer.pointVao);
    const positions = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, positions);
    gl.bufferData(gl.ARRAY_BUFFER, points.positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.UNSIGNED_SHORT, true, 0, 0);
    const people = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, people);
    gl.bufferData(gl.ARRAY_BUFFER, points.people, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    layer.pointBuffers = [positions, people];
    layer.pointCount = points.length;
    this.requestRender();
  }

  /**
   * A point's diameter on screen, in CSS px, for a block of `people` (as the point
   * shader works it out; at least a device pixel), or 0 when it isn't drawn.
   */
  pointDiameter(people: number) {
    if (!(people > 0)) return 0;
    const dpr = window.devicePixelRatio || 1;
    const css = Math.min(
      CONFIG.pointSizeMax,
      CONFIG.pointSize * (this.layer ? this.pointZoomOf(this.layer) : 1) ** CONFIG.pointGrowth * (people / CONFIG.pointSizeFor) ** CONFIG.pointSizePower,
    );
    return Math.max(css, 1 / dpr);
  }

  /** Sizes the canvases to their element and works out each state's home view. */
  resize() {
    const dpr = window.devicePixelRatio || 1;
    const { clientWidth, clientHeight } = this.canvas;
    for (const c of [this.canvas, this.labels.canvas, this.employerLabels.canvas]) {
      c.width = Math.max(1, Math.round(clientWidth * dpr));
      c.height = Math.max(1, Math.round(clientHeight * dpr));
    }
    for (const layer of this.layers) layer.home = fit(layer.meta.homeBounds, this.size);
    this.requestRender();
  }

  /** Moves the camera; frames draw CONFIG.motionLineShare of the lines until it settles. */
  moveCamera(camera: Camera) {
    this.camera = camera;
    this.isMoving = true;
    this.settleLater();
    this.requestRender();
  }

  /** Takes hold of the map for a drag, or lets it go. */
  setHeld(isHeld: boolean) {
    this.isHeld = isHeld;
    if (isHeld) clearTimeout(this.settleTimer);
    else if (this.isMoving) this.settleLater();
  }

  private settleLater() {
    clearTimeout(this.settleTimer);
    if (this.isHeld) return;
    this.settleTimer = window.setTimeout(() => {
      this.isMoving = false;
      this.refine();
      this.onSettle?.();
    }, CONFIG.settleMs);
  }

  /**
   * Draws the settled view with all its lines. They're gathered a share at a time, over
   * CONFIG.settleSteps frames, and shown once they're all in: drawn at once they can hold up the
   * GPU for several frames, and a drag starting then would stutter. Any other frame cancels it.
   */
  private refine() {
    const steps = Math.max(1, Math.round(CONFIG.settleSteps));
    const isFading = this.layers.some((l) => l.isClosed || l.shown < 1);
    // The light on screen can't be gathered in step by step, as it may be shown again meanwhile.
    const isOnScreen = this.light === this.stillLight;
    if (this.view === "points" || isFading || isOnScreen || steps === 1) return this.requestRender();
    let [step, linesDrawn, cpuMs] = [0, 0, 0];
    const next = () => {
      const started = performance.now();
      this.refineFrame = 0;
      const light = this.lightTarget();
      this.gather(light, step === 0, (layer, width, height) => {
        linesDrawn += this.drawLines(layer, width, height, [step / steps, (step + 1) / steps]);
      });
      step += 1;
      if (step < steps) {
        cpuMs += performance.now() - started;
        this.refineFrame = requestAnimationFrame(next);
        return;
      }
      this.light = light;
      this.present();
      this.stats = { cpuMs: cpuMs + performance.now() - started, linesDrawn, pointsDrawn: 0 };
      this.onStats?.(this.stats);
    };
    cancelAnimationFrame(this.refineFrame);
    this.refineFrame = requestAnimationFrame(next);
  }

  /**
   * Stops drawing. Once the canvas has left the page (another state was picked), also
   * frees its GPU context; a hot reload keeps the canvas and makes a new renderer on it.
   */
  destroy() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    cancelAnimationFrame(this.refineFrame);
    cancelAnimationFrame(this.presentFrame);
    clearTimeout(this.settleTimer);
    this.onStats = undefined;
    if (!this.canvas.isConnected) this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  requestRender() {
    cancelAnimationFrame(this.refineFrame);
    this.refineFrame = 0;
    if (!this.frame) this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  /** Redraws only what's around the light (relief, highways, state lines and labels), unless a whole frame is on its way. */
  private requestPresent() {
    this.presentFrame ||= requestAnimationFrame(() => {
      this.presentFrame = 0;
      if (!this.frame && this.light) this.present();
    });
  }

  /** Draws a frame now. `toScreen` false gathers the light only (for measuring). */
  render(toScreen = true) {
    const started = performance.now();
    this.fade();
    const light = (this.light = this.lightTarget());
    let [linesDrawn, pointsDrawn] = [0, 0];
    this.gather(light, true, (layer, width, height) => {
      if (this.view === "points") pointsDrawn += this.drawPoints(layer, width, height);
      else linesDrawn += this.drawLines(layer, width, height);
    });
    if (!toScreen) return;
    this.present();
    this.stats = { cpuMs: performance.now() - started, linesDrawn, pointsDrawn };
    this.onStats?.(this.stats);
  }

  /** Adds each state's light to a target, emptied first if `isFresh`. */
  private gather(light: LightTarget, isFresh: boolean, draw: (layer: StateLayer, width: number, height: number) => void) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, light.framebuffer);
    gl.viewport(0, 0, light.width, light.height);
    if (isFresh) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (const layer of this.layers) if (layer.shown > 0) draw(layer, light.width, light.height);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** The target to gather this view's light in, made again if its size has changed. */
  private lightTarget(): LightTarget {
    // A chosen block's lines are few, so they stay sharp while the map moves.
    const isCoarse = this.isMoving && this.view === "lines" && !this.layer?.isFocused;
    if (isCoarse) return (this.movingLight = this.sizedLight(this.movingLight, CONFIG.motionLightPixelsMax));
    return (this.stillLight = this.sizedLight(this.stillLight, CONFIG.lightPixelsMax));
  }

  /** The target given if it's the right size for this view, of at most `most` million pixels, or a new one. */
  private sizedLight(light: LightTarget | null, most: number): LightTarget {
    // Light can gather at a lower resolution than the screen: thin lines cost about the
    // same per pixel of length however narrow they are, so this is the main speed lever.
    // Points are few and small, so they gather at full resolution and stay crisp.
    // That cost grows faster than the screen does, so past a size it stops growing with it.
    const capped = Math.sqrt((most * 1e6) / (this.canvas.width * this.canvas.height));
    const resolution = this.view === "points" ? 1 : Math.min(1, Math.max(0.25, CONFIG.lightResolution), capped);
    const width = Math.max(1, Math.round(this.canvas.width * resolution));
    const height = Math.max(1, Math.round(this.canvas.height * resolution));
    if (light && light.width === width && light.height === height) return light;
    const gl = this.gl;
    if (light) {
      gl.deleteTexture(light.texture);
      gl.deleteFramebuffer(light.framebuffer);
    }
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, this.lightFormat, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const framebuffer = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { texture, framebuffer, width, height };
  }

  /** Puts the gathered light on screen over the relief, then the highways, state lines and labels over it. */
  private present() {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    const [red, green, blue] = rgba(CONFIG.background);
    gl.clearColor(red, green, blue, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.relief.draw(this.camera, this.size, this.canvas.width, this.canvas.height);
    this.water.draw(this.camera, this.size, this.canvas.width, this.canvas.height);
    // Screened over the ground, so black ground leaves the light as it is.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE_MINUS_DST_COLOR, gl.ONE);
    const { program, uniforms: u } = this.tonePass;
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.light!.texture);
    gl.uniform1i(u.u_light!, 0);
    gl.uniform1f(u.u_saturation!, CONFIG.saturation);
    gl.bindVertexArray(this.lineVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);

    this.drawHighways();
    this.drawBasemap();
    this.fadeEdge();
    this.drawOverlay();
    this.onPresent?.();
  }

  /** Fades the globe to black towards its edge, when that's in view. */
  private fadeEdge() {
    const { width, height } = this.canvas;
    const edge = focalLength(height) / Math.sqrt((1 + this.camera.altitude) ** 2 - 1);
    const fade = Math.max(1, CONFIG.globeFade * edge);
    if (Math.hypot(width, height) / 2 <= edge - fade) return;
    const gl = this.gl;
    const { program, uniforms: u } = this.edgePass;
    gl.useProgram(program);
    gl.uniform2f(u.u_middle!, width / 2, height / 2);
    gl.uniform1f(u.u_edge!, edge);
    gl.uniform1f(u.u_fade!, fade);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ZERO, gl.SRC_ALPHA);
    gl.bindVertexArray(this.lineVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  /**
   * How many of a state's sample to draw, and how much to brighten them by. What lines cost
   * the GPU follows how much of the view they cover, as does how bright they are at the home
   * view: few lines, or short ones, leave Alaska nearly black, and long ones overfill a
   * small, busy place like DC. So the home view is brightened to CONFIG.coverageMin or
   * thinned out to coverageMax. Other views draw as many lines as coverageMax allows there,
   * brightened or dimmed to keep the home view's density.
   */
  private sampleFor(layer: StateLayer) {
    const all = Math.min(layer.sample.count, CONFIG.lineBudget);
    if (!layer.few) return { full: all, light: 1 };
    const { few, meta, home, viewLength, homeLength } = layer;
    const most = (mean: number) => Math.max(1, Math.round(Math.min(all, CONFIG.coverageMax / Math.max(mean, 1e-9))));
    for (const [length, camera] of [[viewLength, this.camera], [homeLength, home]] as const) {
      if (length.camera === camera) continue;
      length.mean = meanLength(few, meta.bounds, camera, this.size);
      length.camera = camera;
    }
    const atHome = most(homeLength.mean);
    const full = most(viewLength.mean);
    const needed = CONFIG.coverageMin / Math.max(atHome * homeLength.mean, 1e-9);
    const boost = Math.max(1, needed / Math.max(1, this.zoomOf(layer)) ** CONFIG.coverageBoostFade);
    return { full, light: (boost * atHome) / full };
  }

  /**
   * Draws a state's lines into the light buffer (bound, `width` × `height`), or only the part
   * of them from one share (0–1) to another. Returns how many.
   */
  private drawLines(layer: StateLayer, width: number, height: number, [from, to] = [0, 1]) {
    const gl = this.gl;
    const lines = layer.isFocused ? layer.focus : layer.sample;
    const { full, light } = layer.isFocused ? { full: lines.count, light: 1 } : this.sampleFor(layer);
    // The lines are in random order, so any first share of them is a random sample;
    // it's brightened by the same share so the picture keeps its density.
    // A block's lines are few, so they're all drawn, and at their own opacity.
    const share = this.isMoving && !layer.isFocused ? Math.min(1, Math.max(0.01, CONFIG.motionLineShare)) : 1;
    const count = Math.round(full * share);
    const first = Math.round(count * from!);
    const drawing = Math.round(count * to!) - first;
    if (drawing <= 0) return 0;
    const opacity = layer.isFocused ? CONFIG.focusLineOpacity : (CONFIG.lineOpacity * light) / (count / full);
    const wanted = CONFIG.lineWidth * (window.devicePixelRatio || 1) * (width / this.canvas.width);
    const drawn = Math.max(wanted, 1);
    const { program, uniforms: u } = this.linePass;
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, lines.ends);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, lines.counts);
    gl.uniform1i(u.u_ends!, 0);
    gl.uniform1i(u.u_counts!, 1);
    setGlobe(gl, u, this.camera, width, height);
    setBounds(gl, u, this.camera, layer.meta.bounds);
    setReach(gl, u, this.camera, width, height);
    gl.uniform1f(u.u_gain!, eased(layer.shown) * (layer.isFocused ? CONFIG.focusExposure : CONFIG.exposure));
    gl.uniform1f(u.u_halfWidth!, drawn / 2 + CONFIG.lineSoftEdge);
    gl.uniform1f(u.u_coreHalf!, drawn / 2);
    gl.uniform1f(u.u_thinness!, wanted / drawn);
    gl.uniform1f(u.u_alpha!, opacity * this.zoomOf(layer) ** CONFIG.zoomOpacityPower);
    gl.uniform1f(u.u_countPower!, CONFIG.countOpacityPower);
    gl.uniform1f(u.u_alphaMax!, CONFIG.lineOpacityMax);
    gl.uniform3f(u.u_home!, ...rgba(CONFIG.homeColor).slice(0, 3) as [number, number, number]);
    gl.uniform3f(u.u_work!, ...rgba(CONFIG.workColor).slice(0, 3) as [number, number, number]);
    gl.uniform1f(u.u_homeFadeTo!, CONFIG.homeFadeTo);
    gl.uniform1f(u.u_workFadeFrom!, CONFIG.workFadeFrom);
    gl.uniform1f(u.u_mid!, CONFIG.midOpacity);
    gl.bindVertexArray(this.lineVao);
    gl.drawArrays(gl.TRIANGLES, first * 6, drawing * 6);
    gl.bindVertexArray(null);
    return drawing;
  }

  /** Draws the state lines over the map, on the screen. */
  private drawBasemap() {
    if (!this.basemap || !CONFIG.showBasemap) return;
    const gl = this.gl;
    const { tiles, share } = this.borders.step(this.camera, this.size);
    this.startOutlines(CONFIG.stateLineWidth);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const [red, green, blue, alpha] = rgba(CONFIG.stateLineColor);
    // The detailed lines fade in as the basemap's fade out.
    this.drawOutline(this.basemap, red, green, blue, alpha * (1 - share));
    for (const tile of tiles) this.drawOutline(tile, red, green, blue, alpha * share);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  /**
   * Draws the highways of every scale rank shown at this view: each comes in with the class of
   * city labels its rank is in. They only lighten what's darker than they are, so they sink under
   * the light and don't add up where they cross.
   */
  private drawHighways() {
    if (!CONFIG.showHighways) return;
    const gl = this.gl;
    const { metropolis, largeCity, mediumCity, smallTown } = CONFIG.cityLabels;
    const { highways } = CONFIG;
    const classes = [
      { ...metropolis, ...highways.metropolis },
      { ...largeCity, ...highways.largeCity },
      { ...mediumCity, ...highways.mediumCity },
      { ...smallTown, ...highways.smallTown },
    ];
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    this.highways.forEach((lines, rank) => {
      const style = classes.find((c) => rank <= c.maxRank);
      if (!style || lines.count < 2) return;
      const closer = Math.log(altitudeFor(style.maxView) / this.camera.altitude);
      if (closer <= 0) return;
      const share = CONFIG.highwayFade < 1 ? Math.min(1, closer / -Math.log(CONFIG.highwayFade)) : 1;
      this.startOutlines(style.width, true);
      const grey = style.brightness * share;
      this.drawOutline(lines, grey, grey, grey, 1);
    });
    gl.bindVertexArray(null);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
  }

  /** Readies the shader that draws outlines `lineWidth` CSS px wide on the screen. */
  private startOutlines(lineWidth: number, isLightest = false) {
    const gl = this.gl;
    const { program, uniforms: u } = this.basemapPass;
    gl.useProgram(program);
    setGlobe(gl, u, this.camera, this.canvas.width, this.canvas.height);
    setCenter(gl, u, this.camera);
    gl.uniform1f(u.u_halfWidth!, (lineWidth * (window.devicePixelRatio || 1)) / 2 + 0.5);
    gl.uniform1i(u.u_isLightest!, isLightest ? 1 : 0);
  }

  private drawOutline({ vao, buffer, count }: Outline, red: number, green: number, blue: number, alpha: number) {
    if (count < 2 || alpha <= 0) return;
    const gl = this.gl;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 8, 8);
    gl.uniform4f(this.basemapPass.uniforms.u_color!, red, green, blue, alpha);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count - 1);
  }

  /** Draws a state's block points into the light buffer (bound, `width` × `height`). Returns how many. */
  private drawPoints(layer: StateLayer, width: number, height: number) {
    if (layer.pointCount === 0) return 0;
    const gl = this.gl;
    const px = (window.devicePixelRatio || 1) * (width / this.canvas.width); // light px per CSS px
    const zoom = this.pointZoomOf(layer);
    const { program, uniforms: u } = this.pointPass;
    gl.useProgram(program);
    setGlobe(gl, u, this.camera, width, height);
    setBounds(gl, u, this.camera, layer.meta.bounds);
    gl.uniform1f(u.u_gain!, eased(layer.shown) * CONFIG.pointExposure);
    gl.uniform1f(u.u_size!, CONFIG.pointSize * zoom ** CONFIG.pointGrowth * px);
    gl.uniform1f(u.u_sizeFor!, CONFIG.pointSizeFor);
    gl.uniform1f(u.u_sizePower!, CONFIG.pointSizePower);
    gl.uniform1f(u.u_sizeMax!, CONFIG.pointSizeMax * px);
    gl.uniform1f(u.u_alpha!, CONFIG.pointOpacity * zoom ** CONFIG.pointZoomOpacityPower);
    gl.uniform3f(u.u_home!, ...rgba(CONFIG.homeColor).slice(0, 3) as [number, number, number]);
    gl.uniform3f(u.u_work!, ...rgba(CONFIG.workColor).slice(0, 3) as [number, number, number]);
    gl.bindVertexArray(layer.pointVao);
    gl.drawArrays(gl.POINTS, 0, layer.pointCount);
    gl.bindVertexArray(null);
    return layer.pointCount;
  }

  /**
   * Dev only: the GPU time of drawing the current view, in ms, as the mean of `frames`
   * frames issued back to back. It waits on the light buffer rather than the screen, as
   * waiting on the screen (and timer queries, under ANGLE) also counts the browser's
   * frame pacing. So the measured frames skip the tone pass to the screen, a single
   * full-screen pass that costs well under a millisecond.
   */
  measure(frames = 5) {
    const gl = this.gl;
    const pixel = this.lightFormat === gl.RGBA8 ? new Uint8Array(4) : new Float32Array(4);
    const type = this.lightFormat === gl.RGBA8 ? gl.UNSIGNED_BYTE : gl.FLOAT;
    const sync = () => {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.light!.framebuffer);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, type, pixel);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    };
    const onStats = this.onStats;
    this.onStats = undefined;
    this.render();
    sync();
    const started = performance.now();
    for (let i = 0; i < frames; i++) this.render(false);
    sync();
    const ms = (performance.now() - started) / frames;
    this.render();
    this.onStats = onStats;
    return ms;
  }

  /** Draws the city, town and employer labels over the map, each state's fading with it. */
  private drawOverlay() {
    const ctx = this.labels;
    const { width, height } = ctx.canvas;
    ctx.clearRect(0, 0, width, height);
    this.employerLabels.clearRect(0, 0, width, height);
    ctx.canvas.style.mixBlendMode = CONFIG.labelBlend;
    if (!this.showPlaceLabels && !this.showEmployerLabels) return;
    const dpr = window.devicePixelRatio || 1;
    for (const layer of this.layers) if (layer.shown > 0) this.drawLabels(ctx, layer, dpr);
  }

  /**
   * Labels the cities by scale rank, in the style of their class (CONFIG.cityLabels), leaving
   * out classes not shown at this zoom and any label that would overlap one already placed.
   * Then the likely employers, where there's room.
   */
  private drawLabels(ctx: CanvasRenderingContext2D, layer: StateLayer, dpr: number) {
    const { width, height } = ctx.canvas;
    const { state, employers: workplaces = [], bounds } = layer.meta;
    const zoom = this.zoomOf(layer);
    const toScreen = (qx: number, qy: number) =>
      project(this.camera, ctx.canvas, bounds.west + (qx / 65535) * bounds.lonSpan, bounds.south + (qy / 65535) * bounds.latSpan)
        ?? [-1e6, -1e6]; // on the far side, so off the map
    const { metropolis, largeCity, mediumCity, smallTown } = CONFIG.cityLabels;
    const classes = [metropolis, largeCity, mediumCity, smallTown];
    const gap = CONFIG.labelGap * dpr;
    const placed: number[] = []; // left, top, right, bottom of each placed label
    // Labels are placed first, then painted by paintLabels, a style at a time.
    const cities: LabelDraw[] = [];
    const employers: LabelDraw[] = [];
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let font = "";
    for (const [name, lon, lat, rank] of (this.showPlaceLabels && this.cities[state]) || []) {
      const style = classes.find((c) => rank <= c.maxRank);
      if (!style || this.camera.altitude > altitudeFor(style.maxView)) continue;
      const [px, py] = project(this.camera, ctx.canvas, lon, lat) ?? [-1e6, -1e6];
      if (px < -200 || px > width + 200 || py < -50 || py > height + 50) continue;
      const size = style.size * dpr;
      const wanted = `${style.weight} ${size}px ${LABEL_FONT}`;
      if (wanted !== font) ctx.font = font = wanted;
      const tracking = style.tracking * size;
      ctx.letterSpacing = `${tracking}px`;
      const lines = wrapLabel(style.isCaps ? name.toUpperCase() : name);
      const lineHeight = size * CONFIG.labelLineHeight;
      const half = linesWidth(ctx, lines) / 2 + gap;
      const halfHeight = (size + (lines.length - 1) * lineHeight) / 2 + gap;
      const box = [px - half, py - halfHeight, px + half, py + halfHeight];
      let overlaps = false;
      for (let k = 0; k < placed.length && !overlaps; k += 4) {
        overlaps = box[0]! < placed[k + 2]! && box[2]! > placed[k]! && box[1]! < placed[k + 3]! && box[3]! > placed[k + 1]!;
      }
      if (overlaps) continue;
      placed.push(...box);
      // Tracking also follows the last letter, so the centre moves by half of it.
      cities.push({ lines, x: px + tracking / 2, y: py, lineHeight, font, tracking, align: "center" });
    }
    ctx.letterSpacing = "0px";

    // Likely employers, in italics, after the cities so a city keeps its place; they come
    // in by jobs, later than the cities do. Each label sits beside its workplace, not on it:
    // the workplaces being labelled are kept clear first, then each label takes the first
    // free side of right, left, below and above.
    const minJobs = CONFIG.employerLabelMinJobs / zoom ** CONFIG.employerLabelZoomPower;
    const size = CONFIG.employerLabelSize * dpr;
    const offset = CONFIG.employerLabelOffset * dpr;
    const employerFont = `italic ${CONFIG.employerLabelWeight} ${size}px ${LABEL_FONT}`;
    ctx.font = employerFont;
    const dot = 3 * dpr; // half the clear square kept around each workplace
    const shown: [string, number, number, number][] = []; // name, x, y, its square in placed
    for (const [name, qx, qy, jobs] of this.showEmployerLabels ? workplaces : []) {
      if (jobs < minJobs) break;
      const [px, py] = toScreen(qx, qy);
      if (px < -300 || px > width + 300 || py < -50 || py > height + 50) continue;
      shown.push([name, px, py, placed.length]);
      placed.push(px - dot, py - dot, px + dot, py + dot);
    }
    const overlapsPlaced = (box: number[], own: number) => {
      for (let k = 0; k < placed.length; k += 4) {
        if (k === own) continue;
        if (box[0]! < placed[k + 2]! && box[2]! > placed[k]! && box[1]! < placed[k + 3]! && box[3]! > placed[k + 1]!) return true;
      }
      return false;
    };
    const lineHeight = size * CONFIG.labelLineHeight;
    for (const [name, px, py, own] of shown) {
      const lines = wrapLabel(name);
      const w = linesWidth(ctx, lines);
      const h = size + (lines.length - 1) * lineHeight;
      // Centre of the text block on each side, and how its lines line up towards the point.
      const sides: [number, number, CanvasTextAlign][] = [
        [px + offset + w / 2, py, "left"], // right
        [px - offset - w / 2, py, "right"], // left
        [px, py + offset + h / 2, "center"], // below
        [px, py - offset - h / 2, "center"], // above
      ];
      for (const [cx, cy, align] of sides) {
        const box = [cx - w / 2 - gap, cy - h / 2 - gap, cx + w / 2 + gap, cy + h / 2 + gap];
        if (overlapsPlaced(box, own)) continue;
        placed.push(...box);
        const x = align === "left" ? cx - w / 2 : align === "right" ? cx + w / 2 : cx;
        employers.push({ lines, x, y: cy, lineHeight, font: employerFont, tracking: 0, align });
        break;
      }
    }

    const opacity = eased(layer.shown);
    this.paintLabels(ctx, cities, CONFIG.labelColor, CONFIG.labelHalo, CONFIG.labelHaloWidth * dpr, opacity);
    this.employerLabels.textBaseline = "middle";
    const { labelShadow, labelShadowBlur, labelShadowX, labelShadowY } = CONFIG;
    this.paintShadows(this.employerLabels, cities, labelShadow, labelShadowBlur * dpr, labelShadowX * dpr, labelShadowY * dpr, opacity);
    this.cutOut(this.employerLabels, cities);
    const { employerLabelShadow, employerLabelShadowBlur, employerLabelShadowX, employerLabelShadowY } = CONFIG;
    this.paintShadows(this.employerLabels, employers, employerLabelShadow, employerLabelShadowBlur * dpr, employerLabelShadowX * dpr, employerLabelShadowY * dpr, opacity);
    this.paintLabels(this.employerLabels, employers, CONFIG.employerLabelColor, CONFIG.employerLabelHalo, CONFIG.employerLabelHaloWidth * dpr, opacity);
    ctx.textAlign = "center";
  }

  /**
   * Paints labels' drop shadows, without the labels: the text itself is drawn off
   * the canvas and only its shadow lands on it, so no line's shadow falls on another line's text.
   */
  private paintShadows(ctx: CanvasRenderingContext2D, labels: LabelDraw[], color: string, blur: number, shiftX: number, shiftY: number, opacity: number) {
    const away = ctx.canvas.width * 2;
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.fillStyle = "#000";
    ctx.shadowColor = color;
    ctx.shadowBlur = blur;
    ctx.shadowOffsetX = away + shiftX;
    ctx.shadowOffsetY = shiftY;
    for (const label of labels) {
      ctx.font = label.font;
      ctx.letterSpacing = `${label.tracking}px`;
      ctx.textAlign = label.align;
      eachLine(label, (line, x, y) => ctx.fillText(line, x - away, y));
    }
    ctx.restore();
  }

  /** Clears the shape of labels' text, so shadows here don't dim text blended with the map below. */
  private cutOut(ctx: CanvasRenderingContext2D, labels: LabelDraw[]) {
    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "#000";
    for (const label of labels) {
      ctx.font = label.font;
      ctx.letterSpacing = `${label.tracking}px`;
      ctx.textAlign = label.align;
      eachLine(label, (line, x, y) => ctx.fillText(line, x, y));
    }
    ctx.restore();
  }

  /**
   * Paints labels of one style. The halos go on a layer of their own in the halo's colour at
   * full strength, and that layer is laid down once at the halo's opacity: stroking a see-through
   * halo letter by letter would darken it wherever neighbouring letters' halos overlap.
   */
  private paintLabels(ctx: CanvasRenderingContext2D, labels: LabelDraw[], fill: string, halo: string, haloWidth: number, opacity: number) {
    if (!labels.length) return;
    if (haloWidth > 0) {
      const [solid, alpha] = splitAlpha(halo);
      const layer = (this.haloLayer ??= document.createElement("canvas"));
      if (layer.width !== ctx.canvas.width || layer.height !== ctx.canvas.height) {
        layer.width = ctx.canvas.width;
        layer.height = ctx.canvas.height;
      }
      const hctx = layer.getContext("2d")!;
      hctx.clearRect(0, 0, layer.width, layer.height);
      hctx.textBaseline = "middle";
      hctx.lineJoin = "round";
      hctx.lineWidth = haloWidth;
      hctx.strokeStyle = solid;
      hctx.fillStyle = solid;
      for (const label of labels) {
        hctx.font = label.font;
        hctx.letterSpacing = `${label.tracking}px`;
        hctx.textAlign = label.align;
        eachLine(label, (line, x, y) => {
          hctx.strokeText(line, x, y);
          hctx.fillText(line, x, y);
        });
      }
      ctx.globalAlpha = alpha * opacity;
      ctx.drawImage(layer, 0, 0);
    }
    ctx.globalAlpha = opacity;
    ctx.fillStyle = fill;
    for (const label of labels) {
      ctx.font = label.font;
      ctx.letterSpacing = `${label.tracking}px`;
      ctx.textAlign = label.align;
      eachLine(label, (line, x, y) => ctx.fillText(line, x, y));
    }
    ctx.globalAlpha = 1;
    ctx.letterSpacing = "0px";
  }
}

/** A 0–1 fade with a soft start and end. */
const eased = (t: number) => t * t * (3 - 2 * t);

/** A label's lines: words joined while a line stays within CONFIG.labelWrapChars characters. */
const wrapped = new Map<string, string[]>();
function wrapLabel(name: string): string[] {
  const key = `${CONFIG.labelWrapChars}|${name}`;
  let lines = wrapped.get(key);
  if (!lines) {
    lines = [];
    let line = "";
    for (const word of name.split(" ")) {
      if (line && line.length + 1 + word.length > CONFIG.labelWrapChars) {
        lines.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    lines.push(line);
    wrapped.set(key, lines);
  }
  return lines;
}

/** The width of a label's widest line, in the context's current font. */
function linesWidth(ctx: CanvasRenderingContext2D, lines: string[]): number {
  let width = 0;
  for (const line of lines) width = Math.max(width, ctx.measureText(line).width);
  return width;
}

/** A placed label, ready to paint: its lines, anchor (centred vertically), font and alignment. */
interface LabelDraw {
  lines: string[];
  x: number;
  y: number;
  lineHeight: number;
  font: string;
  tracking: number; // letter spacing, device px
  align: CanvasTextAlign;
}

/** Calls draw for each line of a label, at its position. */
function eachLine(label: LabelDraw, draw: (line: string, x: number, y: number) => void) {
  const top = label.y - ((label.lines.length - 1) * label.lineHeight) / 2;
  for (let k = 0; k < label.lines.length; k++) draw(label.lines[k]!, label.x, top + k * label.lineHeight);
}

/** A CSS colour as the same colour fully opaque, and its opacity. */
const colorParts = new Map<string, [string, number]>();
function splitAlpha(color: string): [string, number] {
  let parts = colorParts.get(color);
  if (!parts) {
    const probe = document.createElement("canvas").getContext("2d")!;
    probe.fillStyle = color;
    const normal = String(probe.fillStyle); // "#rrggbb" when opaque, else "rgba(r, g, b, a)"
    const match = normal.match(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/);
    parts = match ? [`rgb(${match[1]}, ${match[2]}, ${match[3]})`, Number(match[4])] : [normal, 1];
    colorParts.set(color, parts);
  }
  return parts;
}
