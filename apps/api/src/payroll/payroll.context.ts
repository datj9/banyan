// Country-agnostic helper that derives numeric indices the engine needs from
// the per-country `*_map_*` constants. ZERO country-specific knowledge — all
// mapping comes from the constants map (admin-editable rows in the DB).
//
// Conventions:
//   ptkp_map_<status_lower_no_slash>  → ptkpTableIndex
//   region_map_<region_lower>         → regionIndex
//
// Lane A seeds ptkp_map_tk0=0, ptkp_map_k2=1, etc.
// Lane B seeds region_map_i=0, region_map_ii=1, etc.
// A new country with new mapping just adds rows — no code change.

export function deriveEmployeeIndices(
  ptkpStatus: string,
  regionCode: string,
  constants: Map<string, number>,
): { ptkpTableIndex: number; regionIndex: number } {
  const ptkpKey = ptkpStatus ? 'ptkp_map_' + ptkpStatus.toLowerCase().replace(/\//g, '') : '';
  const regionKey = regionCode ? 'region_map_' + regionCode.toLowerCase() : '';
  return {
    ptkpTableIndex: ptkpKey ? (constants.get(ptkpKey) ?? 0) : 0,
    regionIndex: regionKey ? (constants.get(regionKey) ?? 0) : 0,
  };
}
