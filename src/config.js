// Everything that shapes the map. Read at draw time, so live edits show on the next frame.
export const CONFIG = {
  // Data
  state: "ca", // the state shown first (a folder under data/), unless the URL names one
  states: [
    "al", "ak", "az", "ar", "ca", "co", "ct", "de", "dc", "fl", "ga", "hi", "id",
    "il", "in", "ia", "ks", "ky", "la", "me", "md", "ma", "mi", "mn", "ms", "mo",
    "mt", "ne", "nv", "nh", "nj", "nm", "ny", "nc", "nd", "oh", "ok", "or", "pa",
    "ri", "sc", "sd", "tn", "tx", "ut", "vt", "va", "wa", "wv", "wi", "wy",
  ], // the states in the menu, each with data from prep
  olderYears: { ak: 2016, mi: 2021 }, // states whose newest data is older than the rest, shown beside their names
  view: "lines", // lines or points; the view the map opens on
  lineBudget: 1000000, // lines drawn: the first this many of the shuffled pairs, a random sample
  motionLineShare: 0.35, // 0–1; share of those drawn while the map moves, for speed
  // How much of the view the lines cover: their lengths added up, in heights of the view
  coverageMax: 116000, // past this, fewer lines are drawn, as that's what takes the GPU's time
  coverageMin: 50000, // under this at the home view, the lines are brightened to match
  coverageBoostFade: 0.5, // zoomed in, that brightening shrinks as zoom to this power
  settleMs: 150, // ms after the map stops before all the lines are drawn again
  settleSteps: 5, // frames that drawing is spread over, so a new drag never waits on it

  // Lines
  // Each line runs from home to workplace: homeColor fading out towards the middle, then workColor.
  homeColor: "#4d82fe",
  workColor: "#ff5c0a",
  homeFadeTo: 0.1, // 0–1 along the line; the home colour fades from full to midOpacity by here
  workFadeFrom: 0.9, // 0–1 along the line; the work colour rises from midOpacity to full from here
  midOpacity: 0.1, // 0–1; the middle of each line, relative to its ends

  lineWidth: 0.6, // CSS px; under a device pixel, lines get fainter instead of thinner
  lineSoftEdge: 0, // device px of smoothing past each side of a line; 0 is fastest
  lineOpacity: 0.04, // 0–1; a line carrying one worker
  countOpacityPower: 0.75, // opacity grows as the worker count to this power (0 ignores the count)
  lineOpacityMax: 1, // 0–1; no line is more opaque than this
  zoomOpacityPower: 0.35, // zoomed in, lines grow more opaque as zoom to this power, as fewer overlap
  focusLineOpacity: 0.05, // 0–1; a one-worker line when showing a single block's lines
  focusExposure: 4, // brightness before the tone curve when showing a single block's lines

  // Points
  // One per block. Colour blends homeColor and workColor by its share of residents and workers;
  // size follows its residents + workers (median block 37 people, 99th percentile 871).
  pointSize: 0.7, // CSS px across, at the home view, for a block of pointSizeFor people; under a device pixel, points get fainter instead
  pointSizeFor: 100, // people
  pointSizePower: 0.5, // size grows as people to this power (0.5 makes area follow people)
  pointGrowth: 0.75, // zoomed in, size grows as zoom to this power
  pointSmallView: 400, // km; states whose home view is less tall than this get points as if zoomed in from there
  pointSizeMax: 46.5, // CSS px
  pointOpacity: 0.2, // 0–1; every point, at the home view
  pointZoomOpacityPower: 0.4, // zoomed in, points grow more opaque as zoom to this power, as fewer overlap
  pointExposure: 1.35, // brightness before the tone curve, for points
  // The legend's bar for blocks, from all residents to all workers. Fixed, though blocks brighten zoomed in
  legendHome: "#72a4e4",
  legendMiddle: "#bd93a5",
  legendWork: "#e88417",

  // Hover and popup
  pickRadius: 6, // CSS px; how far from a point's edge the pointer can be and still pick it
  pickMinZoom: 20, // zoom (1 = whole state) from which hovering and clicking show a point's details
  pickMaxView: 25, // km; they also do once the view is this tall or less, as small states start close in

  // Glow
  // Lines add up as light, then a tone curve brings bright hubs back in range.
  lightResolution: 0.75, // 0.25–1; share of screen resolution the light is gathered at (lower is faster and softer)
  lightPixelsMax: 1.6, // million; large screens gather the lines' light at no more than this, for speed
  motionLightPixelsMax: 0.8, // million; and at no more than this while the map moves
  exposure: 0.45, // brightness before the tone curve
  saturation: 1.2, // 0–2; colour after the tone curve (1 leaves it)

  // Basemap
  showBasemap: true,
  stateLineColor: "rgb(255 255 255 / 30%)",
  stateLineWidth: 1, // CSS px
  // Zoomed in, detailed state lines take over
  borderDetailFrom: 180, // km; they start to fade in once the view is this tall
  borderDetailFull: 80, // km; they have fully taken over by this
  borderFadeMs: 300, // ms to fade in when they arrive later than that

  // Oceans and lakes. Zoomed in, detailed shores take over where the state lines' do
  showWater: true,
  waterColor: "#202022",
  waterFadeMs: 600, // ms to fade in once they have downloaded

  // Shaded relief (Natural Earth), under everything and only in the states. Level ground is the background
  showRelief: true,
  reliefShadow: 1, // 0–1; how far the darkest slopes go towards black
  reliefHighlight: 34, // 0–255; grey added on fully lit slopes
  reliefFadeFrom: 500, // km; it's fully shown while the view is this tall or taller
  reliefFadeTo: 100, // km; and gone by this
  reliefFadeMs: 600, // ms to fade in once it has downloaded

  // Highways (Natural Earth), which show where the map is darker than they are. They come in by
  // scale rank at the same views as the city label of that rank (maxRank and maxView in cityLabels)
  showHighways: true,
  highways: {
    metropolis: { width: 1, brightness: 0.25 }, // width in CSS px; brightness 0–1
    largeCity: { width: 1, brightness: 0.25 },
    mediumCity: { width: 1, brightness: 0.22 },
    smallTown: { width: 1, brightness: 0.2 },
  },
  highwayFade: 0.7, // 0–1; they're fully shown once the view is this share of the one they start at

  // City labels
  // Natural Earth places in four classes by its scale rank, 0 (New York) to 13 (the smallest).
  // Placed by rank, skipping any that would overlap one already placed.
  showPlaceLabels: true, // whether their setting starts on
  cityLabels: {
    metropolis: {
      maxRank: 2, // the last scale rank in this class; the next class starts after it
      maxView: 20000, // km; shown while the view is this tall or less
      size: 21, // CSS px
      weight: 700, // 100–900
      tracking: 0.25, // letter spacing, relative to the size
      isCaps: true,
    },
    largeCity: { maxRank: 4, maxView: 3500, size: 17, weight: 700, tracking: 0.14, isCaps: false },
    mediumCity: { maxRank: 8, maxView: 800, size: 14.5, weight: 400, tracking: 0.12, isCaps: false },
    smallTown: { maxRank: 13, maxView: 120, size: 12, weight: 400, tracking: 0, isCaps: false },
  },
  labelColor: "rgb(229 229 229 / 80%)",
  labelBlend: "normal", // how they mix with the map: color-dodge, plus-lighter, screen, overlay or normal
  labelHalo: "rgb(255 255 255 / 35%)",
  labelHaloWidth: 0, // CSS px; 0 for none
  labelShadow: "rgb(0 0 0 / 75%)",
  labelShadowBlur: 3, // CSS px
  labelShadowX: 1, // CSS px right
  labelShadowY: 1, // CSS px down
  labelGap: 6, // CSS px kept clear around each label
  labelWrapChars: 16, // longer labels wrap onto more lines, at spaces
  labelLineHeight: 1.1, // line spacing of wrapped labels, relative to their size
  // Likely employers at the biggest workplaces (where a state has guesses), in italics
  showEmployerLabels: true, // whether their setting starts on
  employerLabelMinJobs: 200000, // at the home view, workplaces with fewer jobs get no label
  employerLabelZoomPower: 1.3, // zoomed in, the minimum shrinks as zoom to this power
  employerLabelSize: 14,   // CSS px
  employerLabelWeight: 500, // 100–900
  employerLabelOffset: 11, // CSS px between a workplace and its label
  employerLabelColor: "rgb(255 255 255)",
  employerLabelHalo: "rgb(0 0 0 / 50%)",
  employerLabelHaloWidth: 0, // CSS px; 0 for none
  employerLabelShadow: "rgb(0 0 0 / 90%)",
  employerLabelShadowBlur: 5, // CSS px
  employerLabelShadowX: 1, // CSS px right
  employerLabelShadowY: 1.5, // CSS px down

  // View
  background: "#131313", // the land
  globeFade: 0.1, // 0–1; share of the globe's radius, in from its edge, over which it fades to black
  fieldOfView: 40, // degrees, top to bottom; wider brings the camera closer, so the globe curves away more
  mapFill: 0.94, // share of the map's width or height the state fills at the home view (and the US, zoomed right out)
  maxZoom: 400, // 1 is the home view
  closestView: 0.7, // km; the view never gets less tall than this, which small states reach before maxZoom
  panMargin: 0.25, // how far past the US the view can go, as a share of the view
  flightMs: 2200, // ms to fly from one state to another
  fadeMs: 900, // ms for a state's lines to fade in or out
  panMomentum: 120, // ms; how long the map glides on after a drag (0 for none)
};
