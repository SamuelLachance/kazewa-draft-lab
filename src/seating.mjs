/**
 * Frees `role` in a team ({ role: name }) by moving its holder to another of its lanes, and the
 * holder of that lane in turn if needed. Returns the new team with `role` empty, or null when no
 * arrangement exists. `lanesOf(name)` are the roles a pick may move to (its own only, when fixed).
 */
export function reseat(picks, lanesOf, role, seen = new Set([role])) {
  const holder = picks[role];
  if (!holder) return { ...picks };
  for (const lane of lanesOf(holder)) {
    if (seen.has(lane)) continue;
    seen.add(lane);
    const next = reseat(picks, lanesOf, lane, seen);
    if (next) return { ...next, [lane]: holder, [role]: null };
  }
  return null;
}
