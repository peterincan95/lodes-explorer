// All of the app's copy. Read at render time, so edits show without a reload.
export const COPY = {
  // {state} is the chosen state's name
  pageTitle: "{state} Commutes",
  mapLabel: "Map of {state}'s commutes from home to work, by census block, 2024",
  // Read out by screen readers; the button itself shows the state's name
  stateLabel: "Select State",
  states: {
    ca: "California",
    fl: "Florida",
    sc: "South Carolina",
    tx: "Texas",
    wa: "Washington",
  },
  view: {
    label: "Map view",
    lines: "Connections",
    points: "Blocks",
  },
  // Shows and hides the city and town labels
  labelsButton: "Labels",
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
    // The popup's title, then the county
    block: "Block {fips}",
    // The popup's totals. {count} is drawn in the map's work or home colour
    workHere: "{count} people work here",
    oneWorksHere: "{count} person works here",
    liveHere: "{count} people live here",
    oneLivesHere: "{count} person lives here",
    close: "Close",
    // Lines view: shows only the block's commutes
    showConnections: "Show connections",
  },
};
