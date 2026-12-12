// Everything that shapes the map. Read at draw time, so live edits show on the next frame.
export const CONFIG = {
  // Data
  state: "ca", // folder under data/
  view: "lines", // lines or points; the view the map opens on
  lineBudget: 1000000, // lines drawn: the first this many of the shuffled pairs, a random sample
  motionLineShare: 0.35, // 0–1; share of those drawn while the map moves, for speed
  settleMs: 150, // ms after the map stops before all the lines are drawn again

  // Lines
  // Each line runs from home to workplace: homeColor fading out towards the middle, then workColor.
  homeColor: "#261bff",
  workColor: "#ff5c0a",
  homeFadeTo: 0.4, // 0–1 along the line; the home colour fades from full to midOpacity by here
  workFadeFrom: 0.6, // 0–1 along the line; the work colour rises from midOpacity to full from here
  midOpacity: 0.1, // 0–1; the middle of each line, relative to its ends

  lineWidth: 0.6, // CSS px; under a device pixel, lines get fainter instead of thinner
  lineSoftEdge: 0, // device px of smoothing past each side of a line; 0 is fastest
  lineOpacity: 0.02, // 0–1; a line carrying one worker
  countOpacityPower: 0.75, // opacity grows as the worker count to this power (0 ignores the count)
  lineOpacityMax: 1, // 0–1; no line is more opaque than this
  zoomOpacityPower: 0.35, // zoomed in, lines grow more opaque as zoom to this power, as fewer overlap

  // Points
  // One per block. Colour blends homeColor and workColor by its share of residents and workers.
  pointSize: 1, // CSS px at the home view; under a device pixel, points get fainter instead
  pointGrowth: 0.5, // zoomed in, size grows as zoom to this power
  pointSizeMax: 6.5, // CSS px
  pointOpacity: 0.01, // 0–1; a block with one worker or resident, at the home view
  pointCountPower: 0.65, // opacity grows as the block's workers + residents to this power
  pointZoomOpacityPower: 0.4, // zoomed in, points grow more opaque as zoom to this power, as fewer overlap
  pointOpacityMax: 4, // light a single point can add; above 1 lets the busiest blocks glow
  pointExposure: 1.35, // brightness before the tone curve, for points

  // Glow
  // Lines add up as light, then a tone curve brings bright hubs back in range.
  lightResolution: 0.75, // 0.25–1; share of screen resolution the light is gathered at (lower is faster and softer)
  exposure: 0.45, // brightness before the tone curve
  saturation: 1.2, // 0–2; colour after the tone curve (1 leaves it)

  // State outline
  showOutline: false,
  outlineColor: "rgb(255 255 255 / 25%)",
  outlineWidth: 1, // CSS px

  // View
  background: "#000000",
  mapFill: 0.94, // share of the map's width or height the state fills at the home view
  maxZoom: 400,
  panMomentum: 120, // ms; how long the map glides on after a drag (0 for none)
};
