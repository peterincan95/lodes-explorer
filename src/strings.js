// All of the app's copy. Read at render time, so edits show without a reload.
export const COPY = {
  pageTitle: "LODES Explorer",
  // {state} is the chosen state's name
  mapLabel: "Map of {state}'s commutes from home to work, by census block, {year}",
  // Read out by screen readers; the button itself shows the state's name
  stateLabel: "Select State",
  // Beside the name of a state whose newest data is older than the rest's
  olderState: "{state} ({year})",
  states: {
    al: "Alabama",
    ak: "Alaska",
    az: "Arizona",
    ar: "Arkansas",
    ca: "California",
    co: "Colorado",
    ct: "Connecticut",
    de: "Delaware",
    dc: "District of Columbia",
    fl: "Florida",
    ga: "Georgia",
    hi: "Hawaii",
    id: "Idaho",
    il: "Illinois",
    in: "Indiana",
    ia: "Iowa",
    ks: "Kansas",
    ky: "Kentucky",
    la: "Louisiana",
    me: "Maine",
    md: "Maryland",
    ma: "Massachusetts",
    mi: "Michigan",
    mn: "Minnesota",
    ms: "Mississippi",
    mo: "Missouri",
    mt: "Montana",
    ne: "Nebraska",
    nv: "Nevada",
    nh: "New Hampshire",
    nj: "New Jersey",
    nm: "New Mexico",
    ny: "New York",
    nc: "North Carolina",
    nd: "North Dakota",
    oh: "Ohio",
    ok: "Oklahoma",
    or: "Oregon",
    pa: "Pennsylvania",
    ri: "Rhode Island",
    sc: "South Carolina",
    sd: "South Dakota",
    tn: "Tennessee",
    tx: "Texas",
    ut: "Utah",
    vt: "Vermont",
    va: "Virginia",
    wa: "Washington",
    wv: "West Virginia",
    wi: "Wisconsin",
    wy: "Wyoming",
  },
  view: {
    label: "Map view",
    lines: "Connections",
    points: "Blocks",
  },
  // The round button at the bottom right, and its menu
  settings: {
    button: "Settings",
    // Shows and hides the city and employer labels
    labels: "Labels",
  },
  // The window that opens when the app loads, and the round button that reopens it
  info: {
    button: "About the data",
    title: "LODES Explorer",
    description:
      "The US Census Bureau's LODES dataset (LEHD Origin-Destination Employment Statistics) models the connections between residences and employers for over 100 million American workers. Use this map to explore connections state by state. The blue end of a line represents a person's home. The orange end is their employer.",
    limitsTitle: "Limitations",
    limits: [
      "The data connects employees' homes with the location of their employer, which is not necessarily where they commute to work. For example, all the employees of a given school district connect to the district's headquarters, not the school where they work. Likewise, state government employees often all connect to the state capitol.",
      "Self-employed workers, the military, informal jobs and some federal agencies are not tracked in this dataset.",
      "Locations are partly synthetic to protect privacy, so treat single blocks as approximate.",
      "Commutes across state lines are only shown between neighboring states.",
      "The data is from 2024 with the exception of Alaska (2016) and Michigan (2021).",
      "The locations of major employers are approximate and are estimated based on employee numbers, sector breakdown and general location.",
    ],
  },
  // The legend at the bottom right
  legend: {
    label: "Legend",
    // The ends of the colour ramp, in both views
    home: "Home",
    work: "Work",
    // Blocks view, over the example circles
    people: "People",
  },
  // The two lines at the bottom left
  credits: {
    author: "Peter Atwood, 2026",
    data: "Data: U.S. Census Bureau, Natural Earth",
  },
  // Lines view, after clicking a block: back to the full sample
  showAllLines: "Show all lines",
  loadError: "The map data couldn't load. Check your connection and reload the page.",

  // The 20 NAICS sectors of the WAC table
  sectors: {
    agriculture: "Agriculture, forestry, fishing and hunting",
    mining: "Mining, quarrying, and oil and gas",
    utilities: "Utilities",
    construction: "Construction",
    manufacturing: "Manufacturing",
    wholesale: "Wholesale trade",
    retail: "Retail trade",
    transportation: "Transportation and warehousing",
    information: "Information",
    finance: "Finance and insurance",
    realEstate: "Real estate and rental and leasing",
    professional: "Professional, scientific and technical services",
    management: "Management of companies and enterprises",
    administrative: "Administrative, support and waste management",
    education: "Educational services",
    health: "Health care and social assistance",
    arts: "Arts, entertainment and recreation",
    food: "Accommodation and food services",
    otherServices: "Other services",
    publicAdministration: "Public administration",
  },

  // Hover tooltip and click popup on a block
  popup: {
    workers: "{count} workers",
    oneWorker: "1 worker",
    residents: "{count} residents",
    oneResident: "1 resident",
    noWorkers: "No workers",
    // Under the popup's title, which is the county
    block: "Block {fips}",
    // The popup's totals. {count} is drawn in the map's work or home colour
    workHere: "{count} people work here",
    oneWorksHere: "{count} person works here",
    liveHere: "{count} workers live here",
    oneLivesHere: "{count} worker lives here",
    close: "Close",
    // Shows only the block's commutes, switching to the lines view if need be
    showConnections: "Show connections",
  },
};
