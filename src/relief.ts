/**
 * The shaded relief under the map: one image each for the lower 48, Alaska and Hawaii (see
 * prep_relief.py), downloaded the first time the view is over it. Level ground is the map's
 * background; slopes facing the light are lighter and those facing away darker.
 */
import { CONFIG } from "./config.js";
import { loadReliefImage, loadReliefInfo, type ReliefInfo } from "./data";
import { createPass, type Pass } from "./gl";
import { altitudeFor, clamp, focalLength, GLOBE_GLSL, GLOBE_UNIFORMS, setBounds, setGlobe, unproject, type Bounds, type Camera, type Size } from "./globe";
import { rgba } from "./renderer";

// A grid of quads over the image's area, bent onto the globe.
const COLUMNS = 128;
const ROWS = 64;

const VERTEX = `#version 300 es
precision highp float;
uniform vec2 u_origin;
uniform vec2 u_span;
out highp vec2 v_uv;
out float v_front;
${GLOBE_GLSL}
const vec2 CORNERS[6] = vec2[6](vec2(0, 0), vec2(1, 0), vec2(0, 1), vec2(0, 1), vec2(1, 0), vec2(1, 1));
void main() {
  int cell = gl_VertexID / 6;
  vec2 at = (vec2(cell % ${COLUMNS}, cell / ${COLUMNS}) + CORNERS[gl_VertexID - cell * 6]) / vec2(${COLUMNS}, ${ROWS});
  vec3 p = onGlobe(u_origin + at * u_span);
  v_front = p.z;
  v_uv = vec2(at.x, 1.0 - at.y); // image rows run north to south
  gl_Position = vec4(p.xy / (0.5 * u_viewport), 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in highp vec2 v_uv;
in float v_front;
uniform sampler2D u_relief;
uniform vec3 u_background;
uniform float u_flat;      // the image's grey for level ground, 0–1
uniform float u_shadow;    // 0–1: how far the darkest slopes go towards black
uniform float u_highlight; // grey added on fully lit slopes, 0–1
uniform float u_shown;     // 0–1
uniform float u_smooth;    // 0–1: how much to smooth between the image's pixels, as they're drawn larger
out vec4 color;
float noise(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float smoothed(vec2 uv) { // a cubic B-spline, from four blended reads
  vec2 size = vec2(textureSize(u_relief, 0));
  vec2 p = uv * size - 0.5;
  vec2 f = fract(p);
  p -= f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1;
  vec2 g1 = w2 + w3;
  vec2 a = (p - 0.5 + w1 / g0) / size;
  vec2 b = (p + 1.5 + w3 / g1) / size;
  return g0.y * (g0.x * textureLod(u_relief, a, 0.0).r + g1.x * textureLod(u_relief, vec2(b.x, a.y), 0.0).r)
    + g1.y * (g0.x * textureLod(u_relief, vec2(a.x, b.y), 0.0).r + g1.x * textureLod(u_relief, b, 0.0).r);
}
void main() {
  if (v_front <= 0.0) discard;
  float h = texture(u_relief, v_uv).r;
  if (u_smooth > 0.0) h = mix(h, smoothed(v_uv), u_smooth);
  float d = (h - u_flat) * u_shown;
  vec3 c = d < 0.0 ? u_background * (1.0 + d / u_flat * u_shadow) : u_background + d / (1.0 - u_flat) * u_highlight;
  // Noise under a grey level hides the steps between greys this dark.
  if (abs(d) > 0.002) c += (noise(gl_FragCoord.xy) - 0.5) / 255.0;
  color = vec4(c, 1.0);
}`;

interface Image {
  bounds: Bounds;
  /** Null until it has arrived. */
  texture: WebGLTexture | null;
  rows: number;
  isAsked: boolean;
  /** 0–1: how far it has faded in since it arrived. */
  ready: number;
}

export class Relief {
  private pass: Pass;
  private vao: WebGLVertexArrayObject;
  private info: ReliefInfo | null = null;
  private isAsked = false;
  private images = new Map<string, Image>();
  private steppedAt = 0;

  constructor(private gl: WebGL2RenderingContext, private onChange: () => void) {
    this.pass = createPass(gl, VERTEX, FRAGMENT, [
      ...GLOBE_UNIFORMS, "u_origin", "u_span", "u_relief", "u_background", "u_flat", "u_shadow", "u_highlight", "u_shown", "u_smooth",
    ]);
    this.vao = gl.createVertexArray()!;
  }

  /** 0–1: how much of the relief the zoom leaves; it fades out on the way in, as its pixels grow. */
  private wanted(camera: Camera) {
    if (!CONFIG.showRelief) return 0;
    const [far, near] = [altitudeFor(CONFIG.reliefFadeFrom), altitudeFor(CONFIG.reliefFadeTo)];
    if (!(far > near)) return camera.altitude >= near ? 1 : 0;
    const t = clamp(Math.log(camera.altitude / near) / Math.log(far / near), 0, 1);
    return t * t * (3 - 2 * t);
  }

  /** The images a view is over. */
  private under(camera: Camera, size: Size) {
    let [west, east, south, north] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const u of [0, 0.5, 1]) {
      for (const v of [0, 0.5, 1]) {
        const [lon, lat] = unproject(camera, size, u * size.width, v * size.height);
        [west, east] = [Math.min(west, lon), Math.max(east, lon)];
        [south, north] = [Math.min(south, lat), Math.max(north, lat)];
      }
    }
    return [...this.images.values()].filter(({ bounds: b }) =>
      west < b.west + b.lonSpan && east > b.west && south < b.south + b.latSpan && north > b.south);
  }

  /** Downloads the images under the view, unless it's too close in to show them. */
  load(camera: Camera, size: Size) {
    if (this.wanted(camera) === 0) return;
    if (!this.info) {
      if (this.isAsked) return;
      this.isAsked = true;
      loadReliefInfo().then(
        (info) => {
          this.info = info;
          for (const [name, [west, north, lonSpan, latSpan]] of Object.entries(info.images)) {
            this.images.set(name, { bounds: { west, south: north - latSpan, lonSpan, latSpan }, texture: null, rows: 0, isAsked: false, ready: 0 });
          }
          this.load(camera, size);
        },
        (e) => {
          console.error(e); // the map works without it
          this.isAsked = false;
        },
      );
      return;
    }
    const under = this.under(camera, size);
    for (const [name, image] of this.images) {
      if (image.isAsked || !under.includes(image)) continue;
      image.isAsked = true;
      loadReliefImage(name, this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number).then(
        (bitmap) => {
          this.upload(image, bitmap);
          this.onChange();
        },
        (e) => {
          console.error(e);
          image.isAsked = false;
        },
      );
    }
  }

  private upload(image: Image, bitmap: ImageBitmap) {
    const gl = this.gl;
    image.texture = gl.createTexture()!;
    image.rows = bitmap.height;
    gl.bindTexture(gl.TEXTURE_2D, image.texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, bitmap);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    bitmap.close();
  }

  /** Draws the relief over the background, on the screen, `width` × `height` px. */
  draw(camera: Camera, size: Size, width: number, height: number) {
    const now = performance.now();
    const step = CONFIG.reliefFadeMs > 0 ? Math.min(50, now - this.steppedAt) / CONFIG.reliefFadeMs : 1;
    this.steppedAt = now;
    const wanted = this.wanted(camera);
    if (wanted === 0 || !this.info) return;
    const gl = this.gl;
    const { program, uniforms: u } = this.pass;
    for (const image of this.under(camera, size)) {
      if (!image.texture) continue;
      if (image.ready < 1) {
        image.ready = Math.min(1, image.ready + step);
        if (image.ready < 1) this.onChange();
      }
      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, image.texture);
      setGlobe(gl, u, camera, width, height);
      setBounds(gl, u, camera, image.bounds);
      // Screen px per pixel of the image, at the middle of the view.
      const enlarged = (focalLength(height) / camera.altitude) * ((image.bounds.latSpan * Math.PI) / 180 / image.rows);
      gl.uniform1i(u.u_relief!, 0);
      gl.uniform3f(u.u_background!, ...(rgba(CONFIG.background).slice(0, 3) as [number, number, number]));
      gl.uniform1f(u.u_flat!, this.info.flat / 255);
      gl.uniform1f(u.u_shadow!, CONFIG.reliefShadow);
      gl.uniform1f(u.u_highlight!, CONFIG.reliefHighlight / 255);
      gl.uniform1f(u.u_shown!, wanted * image.ready);
      gl.uniform1f(u.u_smooth!, clamp(enlarged - 1, 0, 1));
      gl.bindVertexArray(this.vao);
      gl.drawArrays(gl.TRIANGLES, 0, COLUMNS * ROWS * 6);
      gl.bindVertexArray(null);
    }
  }
}
