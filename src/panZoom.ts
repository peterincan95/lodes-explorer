import { CONFIG } from "./config.js";
import { US, altitudeFor, angleAt, clamp, fit, flightPath, holdAt, unproject, type Bounds, type Camera } from "./globe";

// Zoom change per pixel of wheel movement. Trackpad pinches report far smaller steps.
const WHEEL_SPEED = 0.002;
const PINCH_WHEEL_SPEED = 0.012;
const LINE_HEIGHT_PIXELS = 16;
// Wheel zoom eases in rather than jumping: each frame closes this share of the gap
// per millisecond, as a time constant (63% of the way in this long, 95% in three times it).
const WHEEL_EASE_MS = 60;
// A drag's speed at release comes from its last stretch. Holding still for longer than
// this before letting go leaves the map where it is.
const THROW_WINDOW_MS = 80;
const THROW_HOLD_MS = 50;
// Slower than this (px per ms), a release doesn't drift, and a drift ends.
const THROW_MIN_SPEED = 0.1;
const DRIFT_END_SPEED = 0.02;

interface Pointer {
  x: number;
  y: number;
}

const prefersLessMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The globe's camera, moved by the wheel, by dragging and by pinching, and flown from state
 * to state. It stays near the US: zoomed right out shows the lower 48, and the view can only
 * go a little past them and the open state.
 */
export class PanZoom {
  camera: Camera = fit(US, { width: 1, height: 1 });
  /** The open state's view, which is zoom 1. */
  private home: Camera | null = null;
  /** The open state's extent, which may lie past the lower 48. */
  private homeBounds: Bounds = US;
  private size = { width: 1, height: 1 };
  private pointers = new Map<number, Pointer>();
  /** The frame of a flight or a drift; only one runs at a time. */
  private motion = 0;
  /** Where the flight under way ends. */
  private flyingTo: Camera | null = null;
  /** Where a one-finger drag has just been, for its speed at release. */
  private trail: (Pointer & { time: number })[] = [];
  private wasPinched = false;
  /** Wheel zoom still to come, as a log of the zoom factor, and where it's centred. */
  private glide = { frame: 0, remaining: 0, x: 0, y: 0, last: 0 };

  /** Called when a drag or pinch takes hold of the map, and when it lets go. */
  onHold: (isHeld: boolean) => void = () => {};

  constructor(private plot: HTMLElement, private onChange: (camera: Camera) => void) {
    plot.addEventListener("wheel", this.onWheel, { passive: false });
    plot.addEventListener("pointerdown", this.onPointerDown);
    plot.addEventListener("pointermove", this.onPointerMove);
    plot.addEventListener("pointerup", this.onPointerEnd);
    plot.addEventListener("pointercancel", this.onPointerEnd);
  }

  destroy() {
    this.stop();
    this.plot.removeEventListener("wheel", this.onWheel);
    this.plot.removeEventListener("pointerdown", this.onPointerDown);
    this.plot.removeEventListener("pointermove", this.onPointerMove);
    this.plot.removeEventListener("pointerup", this.onPointerEnd);
    this.plot.removeEventListener("pointercancel", this.onPointerEnd);
  }

  get isFlying() {
    return this.flyingTo !== null;
  }

  /** Takes the map's size in CSS px and the open state's view at that size. A view showing the whole state still does. */
  setLayout(width: number, height: number, home: Camera | null) {
    const wasHome = this.flyingTo === this.home || this.camera === this.home;
    this.size = { width, height };
    this.home = home;
    if (home && wasHome) {
      this.stopMotion();
      this.go(home);
    } else if (!this.flyingTo) this.moveTo(this.camera);
  }

  /** Opens a state's view: flies there, or with `isInstant` (or reduced motion) goes straight to it. */
  open(home: Camera, bounds: Bounds, isInstant = false) {
    this.stop();
    this.home = home;
    this.homeBounds = bounds;
    if (isInstant || prefersLessMotion() || !(CONFIG.flightMs > 0)) return this.go(home);
    const path = flightPath(this.camera, home, this.ceiling);
    const began = performance.now();
    this.flyingTo = home;
    this.plot.classList.add("drifting");
    const step = (now: number) => {
      const t = clamp((now - began) / CONFIG.flightMs, 0, 1);
      if (t >= 1) {
        this.stop();
        this.go(home);
        return;
      }
      this.motion = requestAnimationFrame(step);
      this.go(path((1 - Math.cos(Math.PI * t)) / 2));
    };
    this.motion = requestAnimationFrame(step);
  }

  /** The highest the camera goes: where it shows the lower 48. */
  private get ceiling() {
    return Math.max(fit(US, this.size).altitude, this.home?.altitude ?? 0);
  }

  /** The lowest it goes: CONFIG.maxZoom on the open state, or the closest view allowed if that's higher. */
  private get floor() {
    return this.home ? Math.min(this.home.altitude, Math.max(this.home.altitude / CONFIG.maxZoom, altitudeFor(CONFIG.closestView))) : 0;
  }

  /** Stops every motion under way. */
  private stop() {
    this.stopMotion();
    this.stopGlide();
  }

  private stopMotion() {
    cancelAnimationFrame(this.motion);
    this.motion = 0;
    this.flyingTo = null;
    this.plot.classList.remove("drifting");
  }

  /** Moves the map on after a drag, slowing from the drag's speed (px per ms). */
  private drift(speedX: number, speedY: number) {
    const lasts = prefersLessMotion() ? 0 : CONFIG.panMomentum;
    if (!(lasts > 0) || Math.hypot(speedX, speedY) < THROW_MIN_SPEED) return;
    this.stopMotion();
    this.plot.classList.add("drifting");
    let last = performance.now();
    const step = (now: number) => {
      const elapsed = clamp(now - last, 0, 100);
      last = now;
      const slowed = Math.exp(-elapsed / lasts);
      const reach = lasts * (1 - slowed);
      const [moveX, moveY] = [speedX * reach, speedY * reach];
      speedX *= slowed;
      speedY *= slowed;
      if (Math.hypot(speedX, speedY) < DRIFT_END_SPEED) this.stopMotion();
      else this.motion = requestAnimationFrame(step);
      this.panBy(this.size.width / 2, this.size.height / 2, moveX, moveY);
    };
    this.motion = requestAnimationFrame(step);
  }

  private stopGlide() {
    cancelAnimationFrame(this.glide.frame);
    this.glide.frame = 0;
    this.glide.remaining = 0;
  }

  /** Adds wheel zoom to the glide: it eases in over the next few frames, around the pointer. */
  private glideZoom(x: number, y: number, logFactor: number) {
    const glide = this.glide;
    glide.remaining += logFactor;
    glide.x = x;
    glide.y = y;
    if (glide.frame) return;
    glide.last = performance.now();
    const step = (now: number) => {
      // A frame's timestamp can be a little before the glide began, so never count backwards.
      const elapsed = clamp(now - glide.last, 0, 100);
      glide.last = now;
      let part = glide.remaining * (1 - Math.exp(-elapsed / WHEEL_EASE_MS));
      // Finish once what's left is too small to see.
      if (Math.abs(glide.remaining - part) < 1e-3) part = glide.remaining;
      glide.remaining -= part;
      const before = this.camera.altitude;
      this.zoomAround(glide.x, glide.y, Math.exp(part));
      // At the zoom limits there's nowhere left to go.
      if (part !== 0 && this.camera.altitude === before) glide.remaining = 0;
      glide.frame = glide.remaining !== 0 ? requestAnimationFrame(step) : 0;
    };
    glide.frame = requestAnimationFrame(step);
  }

  /**
   * Keeps the view near the US: its edges can go past the lower 48 by CONFIG.panMargin of
   * the view. That closes in to nothing zoomed right out, so the whole US is always what
   * shows there. The open state gets the same margins, so one past the lower 48 (Alaska) can
   * be panned all over, until zooming out leads back to the whole US.
   */
  private limited(camera: Camera): Camera {
    const { width, height } = this.size;
    const home = this.home ?? camera;
    camera = { ...camera, altitude: clamp(camera.altitude, this.floor, this.ceiling) };
    const { ceiling } = this;
    const out = camera.altitude / ceiling;
    const homeward = ceiling > home.altitude ? clamp((ceiling - camera.altitude) / (ceiling - home.altitude), 0, 1) : 1;
    const reach = (pixels: number) => (angleAt(camera, height, pixels) * 180) / Math.PI;
    const limit = (center: number, half: number, [start, span]: [number, number], [homeStart, homeSpan]: [number, number]) => {
      const range = (from: number, length: number) => {
        const inset = Math.min(half, length / 2) - CONFIG.panMargin * 2 * half * (1 - out * out);
        return [from + inset, from + length - inset] as const;
      };
      const [low, high] = range(start, span);
      const [homeLow, homeHigh] = range(homeStart, homeSpan);
      return clamp(center, low + Math.min(0, homeLow - low) * homeward, high + Math.max(0, homeHigh - high) * homeward);
    };
    const { homeBounds } = this;
    return {
      altitude: camera.altitude,
      lon: limit(camera.lon, reach(width / 2) / Math.cos((camera.lat * Math.PI) / 180), [US.west, US.lonSpan], [homeBounds.west, homeBounds.lonSpan]),
      lat: limit(camera.lat, reach(height / 2), [US.south, US.latSpan], [homeBounds.south, homeBounds.latSpan]),
    };
  }

  private go(camera: Camera) {
    this.camera = camera;
    this.onChange(camera);
  }

  private moveTo(camera: Camera) {
    this.go(this.limited(camera));
  }

  /** Moves what's at (x, y) on the map by CSS px. */
  private panBy(x: number, y: number, moveX: number, moveY: number) {
    this.moveTo(holdAt(this.camera, this.size, unproject(this.camera, this.size, x, y), x + moveX, y + moveY));
  }

  /** Zooms while keeping the place at a point on the map still. */
  private zoomAround(x: number, y: number, factor: number) {
    const altitude = clamp(this.camera.altitude / factor, this.floor, this.ceiling);
    if (altitude === this.camera.altitude) return;
    this.moveTo(holdAt({ ...this.camera, altitude }, this.size, unproject(this.camera, this.size, x, y), x, y));
  }

  /** Where a pointer is on the map, in CSS px from its top left. */
  private at(event: MouseEvent): Pointer {
    const { left, top } = this.plot.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  }

  private onWheel = (event: WheelEvent) => {
    event.preventDefault();
    this.stopMotion();
    const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE
      ? event.deltaY * LINE_HEIGHT_PIXELS
      : event.deltaY;
    const { x, y } = this.at(event);
    // Trackpad pinches (ctrlKey) already move smoothly and should follow the fingers exactly.
    if (event.ctrlKey) {
      this.stopGlide();
      this.zoomAround(x, y, Math.exp(-pixels * PINCH_WHEEL_SPEED));
    } else {
      this.glideZoom(x, y, -pixels * WHEEL_SPEED);
    }
  };

  private onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    this.stop();
    this.plot.setPointerCapture(event.pointerId);
    const at = this.at(event);
    this.pointers.set(event.pointerId, at);
    this.wasPinched = this.pointers.size > 1;
    this.trail = [{ ...at, time: event.timeStamp }];
    this.plot.classList.add("panning");
    this.onHold(true);
  };

  private onPointerMove = (event: PointerEvent) => {
    const pointer = this.pointers.get(event.pointerId);
    if (!pointer) return;
    const next = this.at(event);
    const other = [...this.pointers].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      // Two fingers: follow the middle of the pinch and the distance between them.
      const before = Math.hypot(pointer.x - other.x, pointer.y - other.y);
      const after = Math.hypot(next.x - other.x, next.y - other.y);
      const [x, y] = [(pointer.x + other.x) / 2, (pointer.y + other.y) / 2];
      this.panBy(x, y, (next.x - pointer.x) / 2, (next.y - pointer.y) / 2);
      if (before > 0) this.zoomAround((next.x + other.x) / 2, (next.y + other.y) / 2, after / before);
    } else if (next.x !== pointer.x || next.y !== pointer.y) {
      this.panBy(pointer.x, pointer.y, next.x - pointer.x, next.y - pointer.y);
    }
    this.pointers.set(event.pointerId, next);
    this.trail.push({ ...next, time: event.timeStamp });
    while (event.timeStamp - this.trail[0]!.time > THROW_WINDOW_MS) this.trail.shift();
  };

  private onPointerEnd = (event: PointerEvent) => {
    if (!this.pointers.delete(event.pointerId) || this.pointers.size > 0) return;
    this.plot.classList.remove("panning");
    this.onHold(false);
    const first = this.trail[0];
    const last = this.trail.at(-1);
    // Fingers leave a pinch unevenly, so only a plain drag carries on.
    if (event.type !== "pointerup" || this.wasPinched || !first || !last) return;
    const took = last.time - first.time;
    if (took <= 0 || event.timeStamp - last.time > THROW_HOLD_MS) return;
    this.drift((last.x - first.x) / took, (last.y - first.y) / took);
  };
}
