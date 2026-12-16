/**
 * The oceans and lakes, filled in over the land: the whole globe's, from one file, and near the
 * US detailed tiles that take over zoomed in (see prep_water.py).
 */
import { CONFIG } from "./config.js";
import { loadWater } from "./data";
import { createPass, type Pass } from "./gl";
import { CENTER_GLSL, GLOBE_GLSL, GLOBE_UNIFORMS, setCenter, setGlobe, type Camera, type Size } from "./globe";
import { rgba } from "./renderer";
import { Tiles } from "./tiles";

const VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_place; // degrees
out float v_front;
${GLOBE_GLSL}
${CENTER_GLSL}
void main() {
  vec3 p = onGlobe(fromCenter(a_place));
  v_front = p.z;
  gl_Position = vec4(p.xy / (0.5 * u_viewport), 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in float v_front;
uniform vec3 u_color;
out vec4 color;
void main() {
  if (v_front <= 0.0) discard;
  color = vec4(u_color, 0.0);
}`;

/** Triangles on the GPU. */
interface Mesh {
  vao: WebGLVertexArrayObject;
  count: number;
  type: number;
}

export class Water {
  private pass: Pass;
  /** The whole globe's, once it has arrived. */
  private globe: Mesh | null = null;
  private isAsked = false;
  /** 0–1: how far it has faded in since. */
  private ready = 0;
  private steppedAt = 0;
  private tiles: Tiles<Mesh>;

  constructor(private gl: WebGL2RenderingContext, private onChange: () => void) {
    this.pass = createPass(gl, VERTEX, FRAGMENT, [...GLOBE_UNIFORMS, "u_center", "u_color"]);
    this.tiles = new Tiles<Mesh>({
      file: "water-tiles",
      span: ([first, vertices, triangles]) => [first!, vertices! * 2 + triangles! * 3],
      unpack: (packed, [, vertices], west, south) => {
        const places = new Float32Array(vertices! * 2);
        for (let i = 0; i < places.length; i += 2) {
          places[i] = west + packed[i]! / 65534;
          places[i + 1] = south + packed[i + 1]! / 65534;
        }
        return this.upload(places, packed.subarray(places.length));
      },
    }, onChange);
  }

  /** Downloads the globe's water, and the detailed tiles around the view once it's close enough in. */
  load(camera: Camera, size: Size) {
    if (!CONFIG.showWater) return;
    this.tiles.load(camera, size);
    if (this.isAsked) return;
    this.isAsked = true;
    loadWater().then(
      ({ places, triangles }) => {
        this.globe = this.upload(places, triangles);
        this.onChange();
      },
      (e) => {
        console.error(e); // the map works without it
        this.isAsked = false;
      },
    );
  }

  private upload(places: Float32Array, triangles: Uint16Array | Uint32Array): Mesh {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, places, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, triangles, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, count: triangles.length, type: triangles instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT };
  }

  /** Draws the water over the land, on the screen, `width` × `height` px. */
  draw(camera: Camera, size: Size, width: number, height: number) {
    const now = performance.now();
    const step = CONFIG.waterFadeMs > 0 ? Math.min(50, now - this.steppedAt) / CONFIG.waterFadeMs : 1;
    this.steppedAt = now;
    if (!CONFIG.showWater || !this.globe) return;
    if (this.ready < 1) {
      this.ready = Math.min(1, this.ready + step);
      if (this.ready < 1) this.onChange();
    }
    const gl = this.gl;
    const { program, uniforms: u } = this.pass;
    const { tiles, share } = this.tiles.step(camera, size);
    const [land, water] = [rgba(CONFIG.background), rgba(CONFIG.waterColor)];
    const change = [0, 1, 2].map((k) => water[k]! - land[k]!);
    // Only the difference from the land is added, so the rough shores and the detailed ones
    // always come to the same colour where both have water, however far one has faded into the other.
    const isDarker = change[0]! + change[1]! + change[2]! < 0;
    gl.useProgram(program);
    setGlobe(gl, u, camera, width, height);
    setCenter(gl, u, camera);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    if (isDarker) gl.blendEquation(gl.FUNC_REVERSE_SUBTRACT);
    const fill = (meshes: Mesh[], amount: number) => {
      if (amount <= 0) return;
      const [red, green, blue] = change.map((c) => Math.max(0, isDarker ? -c : c) * amount * this.ready) as [number, number, number];
      gl.uniform3f(u.u_color!, red, green, blue);
      for (const { vao, count, type } of meshes) {
        gl.bindVertexArray(vao);
        gl.drawElements(gl.TRIANGLES, count, type, 0);
      }
    };
    fill([this.globe], 1 - share);
    fill(tiles, share);
    gl.bindVertexArray(null);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
  }
}
