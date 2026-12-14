/**
 * WebGL2 commute lines, or the blocks as points (Renderer.view). Each OD pair is a quad from its home block to its
 * work block, coloured along its length: CONFIG.homeColor at home fading to
 * CONFIG.midOpacity in the middle, then rising into CONFIG.workColor at the workplace.
 *
 * Lines add up as light in a half-float framebuffer (order doesn't matter), and a tone
 * pass maps that light back into range, so where thousands of lines meet they bloom
 * towards white rather than clipping flat. The state outline is drawn on a 2D canvas above.
 */
import type { Camera } from "./camera";
import { CONFIG } from "./config.js";
import { NO_GROUP, type Employer, type Lines, type Meta, type Points, type Sectors } from "./data";
import { GROUPS } from "./sectors";
import { createPass, type Pass } from "./gl";

// Lines are read from textures by vertex number, six vertices (two triangles) a line, with
// no vertex attributes or index buffer, so the GPU holds only 9 bytes a line. Vertex work
// is small next to filling pixels (about 3 ms for a million lines on an integrated GPU).
const LINE_VERTEX = `#version 300 es
precision highp float;
precision highp usampler2D;
uniform usampler2D u_ends;   // home x, y, work x, y per line, quantized 0–65535
uniform usampler2D u_counts; // workers per line
uniform vec2 u_toShare;  // quantized 0–1 to the share of the data's width and height
uniform vec2 u_center;
uniform vec2 u_scale;    // share to clip space
uniform vec2 u_viewport; // device px
uniform float u_halfWidth; // device px, the quad's half width, room for smoothing included
uniform float u_alpha;
uniform float u_countPower;
uniform float u_alphaMax;
out float v_t;
out float v_side;
out float v_alpha;
const vec2 CORNERS[6] = vec2[6](vec2(0, -1), vec2(0, 1), vec2(1, -1), vec2(1, -1), vec2(0, 1), vec2(1, 1));
void main() {
  int line = gl_VertexID / 6;
  vec2 corner = CORNERS[gl_VertexID - line * 6];
  int width = textureSize(u_ends, 0).x;
  ivec2 at = ivec2(line % width, line / width);
  vec4 ends = vec4(texelFetch(u_ends, at, 0)) / 65535.0;
  float count = float(texelFetch(u_counts, at, 0).r);
  vec2 home = (ends.xy * u_toShare - u_center) * u_scale * 0.5 * u_viewport;
  vec2 work = (ends.zw * u_toShare - u_center) * u_scale * 0.5 * u_viewport;
  vec2 along = work - home;
  float len = length(along);
  vec2 dir = len > 1e-4 ? along / len : vec2(1.0, 0.0);
  vec2 normal = vec2(-dir.y, dir.x);
  vec2 p = mix(home, work, corner.x) + normal * corner.y * u_halfWidth;
  gl_Position = vec4(p / (0.5 * u_viewport), 0.0, 1.0);
  v_t = corner.x;
  v_side = corner.y * u_halfWidth;
  v_alpha = min(u_alphaMax, u_alpha * pow(count, u_countPower));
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

// Points: one per block, at its internal point. By people (u_bySector 0), colour blends
// homeColor and workColor by the block's share of residents and workers, and size follows
// the two together. By sector, colour is the predominant sector group's and size follows
// the block's jobs (from the WAC table); blocks with no jobs are left out.
const POINT_VERTEX = `#version 300 es
layout(location = 0) in vec2 a_position; // 0–1 over the quantized extent
layout(location = 1) in vec2 a_people;   // workers, residents
layout(location = 2) in vec2 a_sector;   // jobs, predominant group (255 for none)
uniform bool u_bySector;
uniform vec3 u_groups[8];
uniform vec2 u_toShare;
uniform vec2 u_center;
uniform vec2 u_scale;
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
void main() {
  float total = u_bySector ? a_sector.x : a_people.x + a_people.y;
  float wanted = min(u_sizeMax, u_size * pow(total / u_sizeFor, u_sizePower));
  // Under a pixel across, a point is drawn a pixel wide and fades by the share it would cover.
  v_size = max(wanted, 1.0);
  gl_Position = vec4((a_position * u_toShare - u_center) * u_scale, 0.0, 1.0);
  gl_PointSize = total > 0.0 ? v_size + 1.0 : 0.0;
  v_color = u_bySector
    ? u_groups[int(min(a_sector.y, 7.0))]
    : mix(u_home, u_work, a_people.x / max(total, 1.0));
  v_alpha = u_alpha * pow(wanted / v_size, 2.0);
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
uniform float u_exposure;
uniform float u_saturation;
uniform vec3 u_background;
out vec4 color;
void main() {
  vec3 light = texture(u_light, v_uv).rgb;
  vec3 c = 1.0 - exp(-light * u_exposure);
  float grey = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = clamp(mix(vec3(grey), c, u_saturation), 0.0, 1.0);
  // Screened over the background, so a black one leaves the light as it is.
  color = vec4(1.0 - (1.0 - u_background) * (1.0 - c), 1.0);
}`;

/** A CSS colour as 0–1 RGBA. */
const colorCanvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
export function rgba(css: string): [number, number, number, number] {
  colorCanvas.clearRect(0, 0, 1, 1);
  colorCanvas.fillStyle = "#000";
  colorCanvas.fillStyle = css;
  colorCanvas.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = colorCanvas.getImageData(0, 0, 1, 1).data;
  return [r! / 255, g! / 255, b! / 255, a! / 255];
}

export type View = "lines" | "points";

const LABEL_FONT = '"Roboto Variable", Roboto, system-ui, sans-serif';

interface LineTextures {
  ends: WebGLTexture;
  counts: WebGLTexture;
  count: number;
}
/** What the points show: residents and workers, or the predominant sector of the jobs. */
export type Symbology = "people" | "sector";

export interface FrameStats {
  /** CPU time spent issuing the last frame, in ms. */
  cpuMs: number;
  linesDrawn: number;
  pointsDrawn: number;
}

export class Renderer {
  camera: Camera = { zoom: 1, x: 0.5, y: 0.5 };
  fill: [number, number] = [1, 1];
  stats: FrameStats = { cpuMs: 0, linesDrawn: 0, pointsDrawn: 0 };
  view: View = "lines";
  symbology: Symbology = "people";
  /** Scratch canvas the label halos are drawn on before being laid down (paintLabels). */
  private haloLayer: HTMLCanvasElement | null = null;
  /** City and town labels, switched by the Labels button. */
  showLabels = CONFIG.showLabels;
  /** Likely employers of the biggest workplaces, labelled with the cities: name, x, y, jobs. */
  employers: Employer[] = [];
  onStats?: (stats: FrameStats) => void;

  private gl: WebGL2RenderingContext;
  private outline: CanvasRenderingContext2D;
  private linePass: Pass;
  private tonePass: Pass;
  private lineVao: WebGLVertexArrayObject;
  /** The line sample, and the one block's lines shown instead while a block is chosen. */
  private sample: LineTextures;
  private focus: LineTextures;
  private isFocused = false;
  private lineCount = 0;
  private pointPass: Pass;
  private pointVao: WebGLVertexArrayObject;
  private pointCount = 0;
  private light: { texture: WebGLTexture; framebuffer: WebGLFramebuffer; width: number; height: number } | null = null;
  private lightFormat: number;
  private frame = 0;
  /** While the camera moves, frames draw only part of the lines; a full frame follows once it settles. */
  private isMoving = false;
  private settleTimer = 0;
  private meta: Meta | null = null;
  /** Quantized 0–1 to the share of the data's width and height. */
  toShare: [number, number] = [1, 1];
  private dataAspect = 1;

  constructor(private canvas: HTMLCanvasElement, outlineCanvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error("WebGL2 is not available");
    this.gl = gl;
    this.outline = outlineCanvas.getContext("2d")!;
    // The canvas draws labels with whatever font is loaded, so redraw once Roboto is in.
    Promise.all([document.fonts.load(`600 12px ${LABEL_FONT}`), document.fonts.load(`italic 700 12px ${LABEL_FONT}`)])
      .then(() => this.requestRender())
      .catch(() => {});
    // Half floats need this to be rendered to; without it light clips at 1.
    this.lightFormat = gl.getExtension("EXT_color_buffer_float") ? gl.RGBA16F : gl.RGBA8;

    this.linePass = createPass(gl, LINE_VERTEX, LINE_FRAGMENT, [
      "u_ends", "u_counts", "u_toShare", "u_center", "u_scale", "u_viewport", "u_halfWidth", "u_alpha", "u_countPower", "u_alphaMax",
      "u_home", "u_work", "u_homeFadeTo", "u_workFadeFrom", "u_mid", "u_coreHalf", "u_thinness",
    ]);
    this.pointPass = createPass(gl, POINT_VERTEX, POINT_FRAGMENT, [
      "u_toShare", "u_center", "u_scale", "u_size", "u_sizeFor", "u_sizePower", "u_sizeMax", "u_alpha", "u_home", "u_work",
      "u_bySector", "u_groups",
    ]);
    this.tonePass = createPass(gl, TONE_VERTEX, TONE_FRAGMENT, ["u_light", "u_exposure", "u_saturation", "u_background"]);

    // An empty vertex array: the line shader reads everything from textures.
    this.lineVao = gl.createVertexArray()!;
    this.sample = { ends: gl.createTexture()!, counts: gl.createTexture()!, count: 0 };
    this.focus = { ends: gl.createTexture()!, counts: gl.createTexture()!, count: 0 };
    this.pointVao = gl.createVertexArray()!;
  }

  setMeta(meta: Meta) {
    this.employers = meta.employers ?? [];
    this.meta = meta;
    const { x0, y0, x1, y1, span } = meta.extent;
    this.toShare = [span / (x1 - x0), span / (y1 - y0)];
    this.dataAspect = (x1 - x0) / (y1 - y0);
    this.resize();
  }

  /** Hands the GPU the lines; later draws use the first CONFIG.lineBudget of them. */
  setLines(lines: Lines) {
    this.upload(this.sample, lines);
    this.lineCount = lines.length;
    this.requestRender();
  }

  /** Shows only these lines (one block's) in the lines view, or the sample again with null. */
  setFocus(lines: Lines | null) {
    if (lines) this.upload(this.focus, lines);
    this.isFocused = lines !== null;
    this.requestRender();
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

  /** Hands the GPU the block points. */
  setPoints(points: Points) {
    const gl = this.gl;
    gl.bindVertexArray(this.pointVao);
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
    this.pointCount = points.length;
    this.requestRender();
  }

  /** Hands the GPU each block's jobs and predominant sector group, for the sector symbology. */
  setSectors(sectors: Sectors) {
    const gl = this.gl;
    const data = new Float32Array(sectors.workers.length * 2);
    for (let i = 0; i < sectors.workers.length; i++) {
      data[i * 2] = sectors.group[i] === NO_GROUP ? 0 : sectors.workers[i]!;
      data[i * 2 + 1] = sectors.group[i]!;
    }
    gl.bindVertexArray(this.pointVao);
    const buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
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
      CONFIG.pointSize * this.camera.zoom ** CONFIG.pointGrowth * (people / CONFIG.pointSizeFor) ** CONFIG.pointSizePower,
    );
    return Math.max(css, 1 / dpr);
  }

  /** Sizes the canvases to their element and works out the home view's fill. */
  resize() {
    const dpr = window.devicePixelRatio || 1;
    const { clientWidth, clientHeight } = this.canvas;
    for (const c of [this.canvas, this.outline.canvas]) {
      c.width = Math.max(1, Math.round(clientWidth * dpr));
      c.height = Math.max(1, Math.round(clientHeight * dpr));
    }
    const plotAspect = clientWidth / Math.max(1, clientHeight);
    const fill = CONFIG.mapFill;
    this.fill = plotAspect > this.dataAspect
      ? [(fill * this.dataAspect) / plotAspect, fill]
      : [fill, (fill * plotAspect) / this.dataAspect];
    this.requestRender();
  }

  /** Moves the camera; frames draw CONFIG.motionLineShare of the lines until it settles. */
  moveCamera(camera: Camera) {
    this.camera = camera;
    this.isMoving = true;
    clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => {
      this.isMoving = false;
      this.requestRender();
    }, CONFIG.settleMs);
    this.requestRender();
  }

  /**
   * Stops drawing. Once the canvas has left the page (another state was picked), also
   * frees its GPU context; a hot reload keeps the canvas and makes a new renderer on it.
   */
  destroy() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    clearTimeout(this.settleTimer);
    this.onStats = undefined;
    if (!this.canvas.isConnected) this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  requestRender() {
    if (!this.frame) this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  /** Draws a frame now. `toScreen` false gathers the light only (for measuring). */
  render(toScreen = true) {
    const started = performance.now();
    const gl = this.gl;
    const { width, height } = this.canvas;

    // Light can gather at a lower resolution than the screen: thin lines cost about the
    // same per pixel of length however narrow they are, so this is the main speed lever.
    // Points are few and small, so they gather at full resolution and stay crisp.
    const resolution = this.view === "points" ? 1 : Math.min(1, Math.max(0.25, CONFIG.lightResolution));
    const lightWidth = Math.max(1, Math.round(width * resolution));
    const lightHeight = Math.max(1, Math.round(height * resolution));
    const light = this.lightTarget(lightWidth, lightHeight);
    gl.bindFramebuffer(gl.FRAMEBUFFER, light.framebuffer);
    gl.viewport(0, 0, lightWidth, lightHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const full = Math.min(this.lineCount, CONFIG.lineBudget);
    // The lines are in random order, so any first share of them is a random sample;
    // it's brightened by the same share so the picture keeps its density.
    const share = this.isMoving ? Math.min(1, Math.max(0.01, CONFIG.motionLineShare)) : 1;
    const lines = this.isFocused ? this.focus : this.sample;
    // A block's lines are few, so they're all drawn, and at their own opacity.
    const count = this.view !== "lines" ? 0 : this.isFocused ? this.focus.count : Math.round(full * share);
    const alpha = this.isFocused
      ? CONFIG.focusLineOpacity * this.camera.zoom ** CONFIG.zoomOpacityPower
      : (CONFIG.lineOpacity * this.camera.zoom ** CONFIG.zoomOpacityPower) / (count / Math.max(1, full));
    const points = this.view === "points" ? this.pointCount : 0;
    if (points > 0) this.drawPoints(points, lightWidth / width);
    if (count > 0) {
      const dpr = window.devicePixelRatio || 1;
      const wanted = CONFIG.lineWidth * dpr * (lightWidth / width);
      const drawn = Math.max(wanted, 1);
      const { program, uniforms: u } = this.linePass;
      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, lines.ends);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, lines.counts);
      gl.uniform1i(u.u_ends!, 0);
      gl.uniform1i(u.u_counts!, 1);
      gl.uniform2f(u.u_toShare!, ...this.toShare);
      gl.uniform2f(u.u_center!, this.camera.x, this.camera.y);
      gl.uniform2f(u.u_scale!, 2 * this.fill[0] * this.camera.zoom, 2 * this.fill[1] * this.camera.zoom);
      gl.uniform2f(u.u_viewport!, lightWidth, lightHeight);
      gl.uniform1f(u.u_halfWidth!, drawn / 2 + CONFIG.lineSoftEdge);
      gl.uniform1f(u.u_coreHalf!, drawn / 2);
      gl.uniform1f(u.u_thinness!, wanted / drawn);
      gl.uniform1f(u.u_alpha!, alpha);
      gl.uniform1f(u.u_countPower!, CONFIG.countOpacityPower);
      gl.uniform1f(u.u_alphaMax!, CONFIG.lineOpacityMax);
      gl.uniform3f(u.u_home!, ...rgba(CONFIG.homeColor).slice(0, 3) as [number, number, number]);
      gl.uniform3f(u.u_work!, ...rgba(CONFIG.workColor).slice(0, 3) as [number, number, number]);
      gl.uniform1f(u.u_homeFadeTo!, CONFIG.homeFadeTo);
      gl.uniform1f(u.u_workFadeFrom!, CONFIG.workFadeFrom);
      gl.uniform1f(u.u_mid!, CONFIG.midOpacity);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.bindVertexArray(this.lineVao);
      gl.drawArrays(gl.TRIANGLES, 0, count * 6);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!toScreen) return;
    gl.viewport(0, 0, width, height);
    const { program, uniforms: u } = this.tonePass;
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, light.texture);
    gl.uniform1i(u.u_light!, 0);
    const exposure = this.view === "lines"
      ? this.isFocused ? CONFIG.focusExposure : CONFIG.exposure
      : this.symbology === "sector" ? CONFIG.sectorExposure : CONFIG.pointExposure;
    gl.uniform1f(u.u_exposure!, exposure);
    gl.uniform1f(u.u_saturation!, CONFIG.saturation);
    gl.uniform3f(u.u_background!, ...rgba(CONFIG.background).slice(0, 3) as [number, number, number]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    this.drawOverlay();
    this.stats = { ...this.stats, cpuMs: performance.now() - started, linesDrawn: count, pointsDrawn: points };
    this.onStats?.(this.stats);
  }

  /** Draws the block points into the light buffer (bound). `scale` is light px per device px. */
  private drawPoints(count: number, scale: number) {
    const gl = this.gl;
    const dpr = window.devicePixelRatio || 1;
    const px = dpr * scale;
    const { program, uniforms: u } = this.pointPass;
    gl.useProgram(program);
    gl.uniform2f(u.u_toShare!, ...this.toShare);
    gl.uniform2f(u.u_center!, this.camera.x, this.camera.y);
    gl.uniform2f(u.u_scale!, 2 * this.fill[0] * this.camera.zoom, 2 * this.fill[1] * this.camera.zoom);
    gl.uniform1f(u.u_size!, CONFIG.pointSize * this.camera.zoom ** CONFIG.pointGrowth * px);
    gl.uniform1f(u.u_sizeFor!, CONFIG.pointSizeFor);
    gl.uniform1f(u.u_sizePower!, CONFIG.pointSizePower);
    gl.uniform1f(u.u_sizeMax!, CONFIG.pointSizeMax * px);
    gl.uniform1f(u.u_alpha!, CONFIG.pointOpacity * this.camera.zoom ** CONFIG.pointZoomOpacityPower);
    gl.uniform1i(u.u_bySector!, this.symbology === "sector" ? 1 : 0);
    gl.uniform3fv(u.u_groups!, GROUPS.flatMap((g) => rgba(CONFIG.sectorColors[g]).slice(0, 3)));
    gl.uniform3f(u.u_home!, ...rgba(CONFIG.homeColor).slice(0, 3) as [number, number, number]);
    gl.uniform3f(u.u_work!, ...rgba(CONFIG.workColor).slice(0, 3) as [number, number, number]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(this.pointVao);
    gl.drawArrays(gl.POINTS, 0, count);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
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

  private lightTarget(width: number, height: number) {
    const gl = this.gl;
    if (this.light && this.light.width === width && this.light.height === height) return this.light;
    if (this.light) {
      gl.deleteTexture(this.light.texture);
      gl.deleteFramebuffer(this.light.framebuffer);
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
    this.light = { texture, framebuffer, width, height };
    return this.light;
  }

  /** Draws the state boundary and the city and town labels over the map. */
  private drawOverlay() {
    const ctx = this.outline;
    const { width, height } = ctx.canvas;
    ctx.clearRect(0, 0, width, height);
    if (!this.meta) return;
    const dpr = window.devicePixelRatio || 1;
    const { x, y, zoom } = this.camera;
    const [sx, sy] = this.toShare;
    const scaleX = this.fill[0] * zoom * width;
    const scaleY = this.fill[1] * zoom * height;
    const toScreen = (qx: number, qy: number) => [
      width / 2 + ((qx / 65535) * sx - x) * scaleX,
      height / 2 - ((qy / 65535) * sy - y) * scaleY,
    ] as const;

    if (CONFIG.showOutline) {
      ctx.beginPath();
      for (const ring of this.meta.outline) {
        for (let i = 0; i < ring.length; i += 2) {
          const [px, py] = toScreen(ring[i]!, ring[i + 1]!);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
      }
      ctx.strokeStyle = CONFIG.outlineColor;
      ctx.lineWidth = CONFIG.outlineWidth * dpr;
      ctx.lineJoin = "round";
      ctx.stroke();
    }

    if (this.showLabels) this.drawLabels(ctx, toScreen, dpr);
  }

  /**
   * Labels the cities and towns, most populous first, leaving out any that would overlap
   * a label already placed or that fall under the population shown at this zoom.
   */
  private drawLabels(ctx: CanvasRenderingContext2D, toScreen: (qx: number, qy: number) => readonly [number, number], dpr: number) {
    const { width, height } = ctx.canvas;
    const largest = this.meta!.places[0]?.[3] ?? 0;
    const minPopulation = (largest * CONFIG.labelMinShare) / this.camera.zoom ** CONFIG.labelZoomPower;
    const gap = CONFIG.labelGap * dpr;
    const placed: number[] = []; // left, top, right, bottom of each placed label
    // Labels are placed first, then painted by paintLabels, a style at a time.
    const cities: LabelDraw[] = [];
    const employers: LabelDraw[] = [];
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // Cities: semibold caps, tracked out.
    let font = "";
    for (const [name, qx, qy, population] of this.meta!.places) {
      if (population < minPopulation) break;
      const [px, py] = toScreen(qx, qy);
      if (px < -200 || px > width + 200 || py < -50 || py > height + 50) continue;
      const tier = population >= 1_000_000 ? 2 : population >= 250_000 ? 1 : 0;
      const size = CONFIG.labelSize * [1, 1.15, 1.35][tier]! * dpr;
      const wanted = `600 ${size}px ${LABEL_FONT}`;
      if (wanted !== font) ctx.font = font = wanted;
      const tracking = CONFIG.labelTracking * size;
      ctx.letterSpacing = `${tracking}px`;
      const lines = wrapLabel(name.toUpperCase());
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
    const minJobs = CONFIG.employerLabelMinJobs / this.camera.zoom ** CONFIG.employerLabelZoomPower;
    const size = CONFIG.labelSize * CONFIG.employerLabelScale * dpr;
    const offset = CONFIG.employerLabelOffset * dpr;
    const employerFont = `italic 700 ${size}px ${LABEL_FONT}`;
    ctx.font = employerFont;
    const dot = 3 * dpr; // half the clear square kept around each workplace
    const shown: [string, number, number, number][] = []; // name, x, y, its square in placed
    for (const [name, qx, qy, jobs] of this.employers) {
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

    this.paintLabels(ctx, cities, CONFIG.labelColor, CONFIG.labelHalo, CONFIG.labelHaloWidth * dpr);
    this.paintLabels(ctx, employers, CONFIG.employerLabelColor, CONFIG.employerLabelHalo, CONFIG.employerLabelHaloWidth * dpr);
    ctx.textAlign = "center";
  }

  /**
   * Paints labels of one style. The halos go on a layer of their own in the halo's colour at
   * full strength, and that layer is laid down once at the halo's opacity: stroking a see-through
   * halo letter by letter would darken it wherever neighbouring letters' halos overlap.
   */
  private paintLabels(ctx: CanvasRenderingContext2D, labels: LabelDraw[], fill: string, halo: string, haloWidth: number) {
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
      ctx.globalAlpha = alpha;
      ctx.drawImage(layer, 0, 0);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = fill;
    for (const label of labels) {
      ctx.font = label.font;
      ctx.letterSpacing = `${label.tracking}px`;
      ctx.textAlign = label.align;
      eachLine(label, (line, x, y) => ctx.fillText(line, x, y));
    }
    ctx.letterSpacing = "0px";
  }
}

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
