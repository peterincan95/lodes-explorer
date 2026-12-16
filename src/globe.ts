/**
 * The globe's camera and projection. The globe has radius 1, and the camera looks straight
 * down at a longitude and latitude with north up, from an altitude in globe radii.
 *
 * Positions are worked out from their difference from the camera's centre, as
 * 1 − cos(angle) rather than cos(angle), so they stay exact zoomed right in, where the
 * angles are tiny. The shaders do the same in GLOBE_GLSL.
 */
import { CONFIG } from "./config.js";

export interface Camera {
  /** Degrees at the middle of the view. */
  lon: number;
  lat: number;
  /** Height above the surface, in globe radii. */
  altitude: number;
}

/** An area in degrees. Quantized 0–65535 values map to west + q / 65535 * lonSpan, and the same for latitude. */
export interface Bounds {
  west: number;
  south: number;
  lonSpan: number;
  latSpan: number;
}

export interface Size {
  width: number;
  height: number;
}

type Uniforms = Record<string, WebGLUniformLocation | null>;

const RAD = Math.PI / 180;

/** The lower 48, which the view is kept near. */
export const US: Bounds = { west: -124.8, south: 24.4, lonSpan: 57.9, latSpan: 25 };

export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Pixels per unit of x / distance, for a view this tall. */
export const focalLength = (height: number) => height / 2 / Math.tan((CONFIG.fieldOfView * RAD) / 2);

/** x, y in radii from the view's centre line (y up), and how far back from the nearest point the globe curves. */
function offsets(camera: { lon: number; lat: number }, lon: number, lat: number) {
  const sinX = Math.sin(((lon - camera.lon) * RAD) / 2);
  const sinY = Math.sin(((lat - camera.lat) * RAD) / 2);
  const cosLat = Math.cos(lat * RAD);
  return {
    x: cosLat * Math.sin((lon - camera.lon) * RAD),
    y: Math.sin((lat - camera.lat) * RAD) + 2 * Math.sin(camera.lat * RAD) * cosLat * sinX * sinX,
    back: 2 * sinY * sinY + 2 * Math.cos(camera.lat * RAD) * cosLat * sinX * sinX,
  };
}

/** Where a place is in a view `width` × `height`, from its top left; null on the far side. */
export function project(camera: Camera, { width, height }: Size, lon: number, lat: number): [number, number] | null {
  const { x, y, back } = offsets(camera, lon, lat);
  if (back * (1 + camera.altitude) >= camera.altitude) return null;
  const scale = focalLength(height) / (camera.altitude + back);
  return [width / 2 + x * scale, height / 2 - y * scale];
}

const EARTH_RADIUS_KM = 6371;

/** The altitude at which the view is `km` tall at its middle. */
export const altitudeFor = (km: number) => km / EARTH_RADIUS_KM / 2 / Math.tan((CONFIG.fieldOfView * RAD) / 2);

/** The angle from the middle of the view of what's seen `pixels` from it, in radians (the horizon's, past it). */
export function angleAt(camera: Camera, height: number, pixels: number) {
  const tilt = Math.atan(pixels / focalLength(height));
  const horizon = Math.asin(1 / (1 + camera.altitude));
  if (tilt >= horizon) return Math.PI / 2 - horizon;
  return Math.asin(Math.min(1, (1 + camera.altitude) * Math.sin(tilt))) - tilt;
}

/** The longitude and latitude at a point in the view (the nearest on the horizon, off the globe). */
export function unproject(camera: Camera, { width, height }: Size, px: number, py: number): [number, number] {
  const dx = px - width / 2;
  const dy = height / 2 - py;
  const r = Math.hypot(dx, dy);
  if (r < 1e-9) return [camera.lon, camera.lat];
  const angle = angleAt(camera, height, r);
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  const [sinLat, cosLat] = [Math.sin(camera.lat * RAD), Math.cos(camera.lat * RAD)];
  const lat = Math.asin(clamp(cos * sinLat + (dy / r) * sin * cosLat, -1, 1)) / RAD;
  const lon = camera.lon + Math.atan2((dx / r) * sin, cos * cosLat - (dy / r) * sin * sinLat) / RAD;
  return [lon, lat];
}

/** The camera that shows all of `bounds`, filling CONFIG.mapFill of the view one way. */
export function fit(bounds: Bounds, { width, height }: Size): Camera {
  const lon = bounds.west + bounds.lonSpan / 2;
  const lat = bounds.south + bounds.latSpan / 2;
  const focal = focalLength(height);
  let altitude = 1e-4;
  // A view laid out at no size (in a hidden window, say) has nothing to fit.
  if (!(width > 0 && height > 0)) return { lon, lat, altitude: 1 };
  for (const u of [0, 0.5, 1]) {
    for (const v of [0, 0.5, 1]) {
      const { x, y, back } = offsets({ lon, lat }, bounds.west + u * bounds.lonSpan, bounds.south + v * bounds.latSpan);
      const needed = Math.max(Math.abs(x) / (width / 2), Math.abs(y) / (height / 2)) / CONFIG.mapFill;
      altitude = Math.max(altitude, focal * needed - back);
    }
  }
  return { lon, lat, altitude };
}

/** The camera moved so that a place is seen at (px, py). */
export function holdAt(camera: Camera, size: Size, [lon, lat]: [number, number], px: number, py: number): Camera {
  let held = camera;
  for (let k = 0; k < 5; k++) {
    const [atLon, atLat] = unproject(held, size, px, py);
    held = { ...held, lon: held.lon + lon - atLon, lat: clamp(held.lat + lat - atLat, -80, 80) };
  }
  return held;
}

/**
 * A flight between two views, as a function of 0–1: along the great circle, rising so both
 * ends come into view when they're far apart (van Wijk and Nuij's path), up to `ceiling`.
 */
export function flightPath(from: Camera, to: Camera, ceiling: number): (t: number) => Camera {
  const vector = ({ lon, lat }: Camera) =>
    [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)] as const;
  const [a, b] = [vector(from), vector(to)];
  const distance = 2 * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2));
  const top = Math.max(ceiling, from.altitude, to.altitude);
  if (distance < 1e-6) {
    return (t) => ({ ...to, altitude: from.altitude * (to.altitude / from.altitude) ** t });
  }
  // How wide a view is at each end, in radians of the globe.
  const wide = 2 * Math.tan((CONFIG.fieldOfView * RAD) / 2);
  const [w0, w1] = [from.altitude * wide, to.altitude * wide];
  const rho2 = 2; // the path's curvature, squared: higher climbs more
  const bend = (sign: 1 | -1, w: number) =>
    -Math.asinh((w1 * w1 - w0 * w0 + sign * rho2 * rho2 * distance * distance) / (2 * w * rho2 * distance));
  const [r0, r1] = [bend(1, w0), bend(-1, w1)];
  return (t) => {
    if (t >= 1) return to;
    const r = r0 + t * (r1 - r0);
    const altitude = (w0 * Math.cosh(r0)) / Math.cosh(r) / wide;
    const along = clamp((w0 * (Math.cosh(r0) * Math.tanh(r) - Math.sinh(r0))) / (rho2 * distance), 0, 1);
    const [p, q] = [Math.sin((1 - along) * distance), Math.sin(along * distance)];
    const [x, y, z] = [a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q];
    return { lon: Math.atan2(y, x) / RAD, lat: Math.atan2(z, Math.hypot(x, y)) / RAD, altitude: Math.min(altitude, top) };
  };
}

/** The uniforms GLOBE_GLSL needs, which setGlobe sets. */
export const GLOBE_UNIFORMS = ["u_sinCosLat", "u_altitude", "u_focal", "u_viewport"];

/** Points a shader at the camera, for a target `width` × `height` px. */
export function setGlobe(gl: WebGL2RenderingContext, u: Uniforms, camera: Camera, width: number, height: number) {
  gl.uniform2f(u.u_sinCosLat!, Math.sin(camera.lat * RAD), Math.cos(camera.lat * RAD));
  gl.uniform1f(u.u_altitude!, camera.altitude);
  gl.uniform1f(u.u_focal!, focalLength(height));
  gl.uniform2f(u.u_viewport!, width, height);
}

/** Sets u_origin and u_span, which turn a state's quantized 0–1 positions into radians from the camera's centre. */
export function setBounds(gl: WebGL2RenderingContext, u: Uniforms, camera: Camera, bounds: Bounds) {
  gl.uniform2f(u.u_origin!, (bounds.west - camera.lon) * RAD, (bounds.south - camera.lat) * RAD);
  gl.uniform2f(u.u_span!, bounds.lonSpan * RAD, bounds.latSpan * RAD);
}

/** Sets u_reach: how far from the camera's centre lines are drawn, a little past the view's corners. */
export function setReach(gl: WebGL2RenderingContext, u: Uniforms, camera: Camera, width: number, height: number) {
  const corner = angleAt(camera, height, Math.hypot(width, height) / 2);
  const horizon = Math.acos(1 / (1 + camera.altitude));
  gl.uniform1f(u.u_reach!, Math.tan(Math.min(corner * 1.3, horizon * 0.98)));
}

/**
 * surface: where a place `d` radians of longitude and latitude from the camera's centre is:
 * x, y in radii from the view's centre line, and how far back the globe curves there.
 * toScreen: its pixel position, from the view's middle, y up.
 * onGlobe: both, with z negative on the far side.
 * The sines are series, as GPUs' own can be too coarse for the tiny angles zoomed in.
 */
export const GLOBE_GLSL = `
uniform vec2 u_sinCosLat; // of the camera's latitude
uniform float u_altitude; // globe radii
uniform float u_focal;    // px
uniform vec2 u_viewport;  // px
float sine(float x) { // for -pi/2 to pi/2
  float s = x * x;
  return x * (1.0 - s / 6.0 * (1.0 - s / 20.0 * (1.0 - s / 42.0 * (1.0 - s / 72.0))));
}
vec3 surface(vec2 d) {
  vec2 s = vec2(sine(d.x * 0.5), sine(d.y * 0.5));
  vec2 c = sqrt(max(vec2(0.0), 1.0 - s * s));
  float sinY = 2.0 * s.y * c.y;
  float cosLat = u_sinCosLat.y * (1.0 - 2.0 * s.y * s.y) - u_sinCosLat.x * sinY;
  float bulge = 2.0 * cosLat * s.x * s.x;
  float back = 2.0 * s.y * s.y + u_sinCosLat.y * bulge;
  vec2 p = vec2(cosLat * 2.0 * s.x * c.x, sinY + u_sinCosLat.x * bulge);
  return vec3(p, back);
}
vec2 toScreen(vec3 s) {
  return s.xy * u_focal / (u_altitude + s.z);
}
vec3 onGlobe(vec2 d) {
  vec3 s = surface(d);
  return vec3(toScreen(s), u_altitude - s.z * (1.0 + u_altitude));
}
`;

/** fromCenter: a place in degrees as radians from the camera's centre, for onGlobe. */
export const CENTER_GLSL = `
uniform vec4 u_center; // the camera's centre in degrees: as floats, then what those leave off
vec2 fromCenter(vec2 place) {
  vec2 d = (place - u_center.xy) - u_center.zw;
  d.x -= 360.0 * floor((d.x + 180.0) / 360.0);
  return radians(d);
}
`;

/** Sets CENTER_GLSL's u_center. */
export function setCenter(gl: WebGL2RenderingContext, u: Uniforms, { lon, lat }: Camera) {
  gl.uniform4f(u.u_center!, Math.fround(lon), Math.fround(lat), lon - Math.fround(lon), lat - Math.fround(lat));
}
