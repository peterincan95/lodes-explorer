// All of the app's copy. Read at render time, so edits show without a reload.
export const COPY = {
  // {state} is the chosen state's name
  pageTitle: "{state} Commutes",
  mapLabel: "Map of {state}'s commutes from home to work, by census block, 2024",
  stateLabel: "State",
  states: {
    ca: "California",
    sc: "South Carolina",
    tx: "Texas",
    wa: "Washington",
  },
  view: {
    label: "Map view",
    lines: "Commutes",
    points: "Homes and jobs",
  },
  // The button that colours the points by predominant sector
  sectorButton: "Sector",
  // Shows and hides the city and town labels
  labelsButton: "Labels",
  // Lines view, after clicking a block: back to the full sample
  showAllLines: "Show all lines",
  loadError: "The map data couldn't load. Check your connection and reload the page.",

  // Sector groups the points are coloured by (see sectors.ts)
  sectorGroups: {
    office: "Office and professional",
    retail: "Retail",
    health: "Health care",
    food: "Food and lodging",
    services: "Arts and other services",
    education: "Education",
    government: "Government",
    industry: "Industry and transport",
  },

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

  // Hover tooltip and click popup on a point
  popup: {
    workers: "{count} workers",
    oneWorker: "1 worker",
    residents: "{count} residents",
    oneResident: "1 resident",
    noWorkers: "No workers",
    close: "Close",
  },
  legend: {
    title: "Predominant sector",
  },
};
