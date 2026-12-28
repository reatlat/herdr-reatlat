// SPDX-License-Identifier: Apache-2.0
// ProdAdvice for Herdr: customized interface and behavior, 2026. See NOTICE.
// Space colors, shared by the agency picker and the PA-Advanced project tree
// (moved here unchanged from picker.js).
import { spaces, shared, setShared } from "herdr";

const MARK = { ansi6: "#85dee7", ansi3: "#ffad55", ansi4: "#a6bbff", ansi5: "#cc9bfa", ansi2: "#7ee7ad", ansi1: "#ff8176" };

// Space colors, kept by space id in shared "space.colors": a theme
// color name ("ansi6") or a picked #rrggbb. A space seen without one gets
// the theme color fewest spaces use, once; every mod does the same in the
// same order, so they agree, and adding or renaming spaces moves nothing.
const PROJECT_COLORS = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
export function spaceColors(list = spaces()) {
  const ids = new Set(list.map(p => p.id));
  const saved = shared("space.colors") ?? {};
  const kept = Object.fromEntries(Object.entries(saved).filter(([id]) => ids.has(id)));
  let changed = Object.keys(kept).length !== Object.keys(saved).length;
  const counts = new Map(PROJECT_COLORS.map(c => [c, 0]));
  for (const c of Object.values(kept)) if (counts.has(c)) counts.set(c, counts.get(c) + 1);
  for (const p of list) {
    if (kept[p.id] || p.name === "~") continue;
    const color = PROJECT_COLORS.reduce((best, c) => counts.get(c) < counts.get(best) ? c : best);
    kept[p.id] = color;
    counts.set(color, counts.get(color) + 1);
    changed = true;
  }
  if (changed) setShared("space.colors", kept);
  return kept;
}
export function spaceColor(t, p, colors) {
  if (p.name === "~") return t.dim;
  const c = (colors ?? spaceColors())[p.id] ?? PROJECT_COLORS[0];
  return c.startsWith("#") ? c : (MARK[c] ?? t[c]);
}
