/**
 * The 20 NAICS sectors of the WAC table (CNS01–CNS20, in that order) and the groups the
 * map colours by. Twenty hues can't be told apart on a map, so points take their
 * predominant group's colour; the popup still lists every sector. Names are in
 * strings.js, colours in config.js.
 */

export const GROUPS = ["office", "retail", "health", "food", "services", "education", "government", "industry"] as const;
export type Group = (typeof GROUPS)[number];

/** Sector keys in CNS order, each with its group. */
export const SECTORS = [
  ["agriculture", "industry"], // CNS01 NAICS 11
  ["mining", "industry"], // CNS02 21
  ["utilities", "industry"], // CNS03 22
  ["construction", "industry"], // CNS04 23
  ["manufacturing", "industry"], // CNS05 31–33
  ["wholesale", "industry"], // CNS06 42
  ["retail", "retail"], // CNS07 44–45
  ["transportation", "industry"], // CNS08 48–49
  ["information", "office"], // CNS09 51
  ["finance", "office"], // CNS10 52
  ["realEstate", "office"], // CNS11 53
  ["professional", "office"], // CNS12 54
  ["management", "office"], // CNS13 55
  ["administrative", "office"], // CNS14 56
  ["education", "education"], // CNS15 61
  ["health", "health"], // CNS16 62
  ["arts", "services"], // CNS17 71
  ["food", "food"], // CNS18 72
  ["otherServices", "services"], // CNS19 81
  ["publicAdministration", "government"], // CNS20 92
] as const satisfies readonly (readonly [string, Group])[];

export type SectorKey = (typeof SECTORS)[number][0];

export const groupIndex = (group: Group) => GROUPS.indexOf(group);
