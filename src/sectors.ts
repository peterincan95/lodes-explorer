/** The 20 NAICS sectors of the WAC table (CNS01–CNS20, in that order). Names are in strings.js. */

/** Sector keys in CNS order. */
export const SECTORS = [
  "agriculture", // CNS01 NAICS 11
  "mining", // CNS02 21
  "utilities", // CNS03 22
  "construction", // CNS04 23
  "manufacturing", // CNS05 31–33
  "wholesale", // CNS06 42
  "retail", // CNS07 44–45
  "transportation", // CNS08 48–49
  "information", // CNS09 51
  "finance", // CNS10 52
  "realEstate", // CNS11 53
  "professional", // CNS12 54
  "management", // CNS13 55
  "administrative", // CNS14 56
  "education", // CNS15 61
  "health", // CNS16 62
  "arts", // CNS17 71
  "food", // CNS18 72
  "otherServices", // CNS19 81
  "publicAdministration", // CNS20 92
] as const;

export type SectorKey = (typeof SECTORS)[number];
