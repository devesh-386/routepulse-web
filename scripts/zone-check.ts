// Spatial plausibility check: where does the simulation flood, by rough North / Central / South Chennai
// latitude bands (>= 13.10, 13.02-13.10, < 13.02)? Compare with Deepthi et al. 2026 (MethodsX 17:104235), whose
// 2023 survey found knee-deep flooding reported by 48.5 % (North), 8.0 % (Central) and 3.0 % (South) of respondents.
// The bands only approximate the GCC zones the survey used. Run: npx vite-node scripts/zone-check.ts
import fs from "node:fs"; import path from "node:path";
import { StreetScenario, type StreetsMeta } from "../src/lib/streets";
const DIR = path.resolve(__dirname, "../public/data/streets");
const ab = (f: string) => { const b = fs.readFileSync(path.join(DIR, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const meta = JSON.parse(fs.readFileSync(path.join(DIR, "streets_meta.json"), "utf8")) as StreetsMeta;
const buf = ab("streets.bin");
const v = (n: string) => { const l = meta.layout.find((x) => x.name === n)!; return l.dtype === "uint32" ? new Uint32Array(buf, l.offset, l.length) : l.dtype === "uint16" ? new Uint16Array(buf, l.offset, l.length) : new Uint8Array(buf, l.offset, l.length); };
const offsets = v("offsets") as Uint32Array, verts = v("verts") as Uint16Array, len = v("length_dm") as Uint16Array, low = v("low_q") as Uint8Array;
const lat = (i: number) => meta.coord_origin[1] + verts[2 * ((offsets[i] + offsets[i + 1]) >> 1) + 1] * meta.coord_quantum_deg;
const zone = (i: number) => { const y = lat(i); return y >= 13.10 ? "North" : y >= 13.02 ? "Central" : "South"; };
for (const id of ["SC02", "SC04"]) {
  const sc = new StreetScenario(id, ab(`${id.toLowerCase()}_streets.bin`), meta.count, []);
  const steps = 112; const tot: Record<string, number> = {}, closedLenHours: Record<string, number> = {}, deep: Record<string, number> = {};
  for (let i = 0; i < meta.count; i++) tot[zone(i)] = (tot[zone(i)] ?? 0) + len[i];
  for (let k = 0; k < steps; k++) { const st = sc.state(k); for (const i of st.listed) { const z = zone(i); if (st.status[i] >= 3) closedLenHours[z] = (closedLenHours[z] ?? 0) + len[i]; if (st.depth[i] >= 30) deep[z] = (deep[z] ?? 0) + len[i]; } }
  console.log(id, Object.fromEntries(Object.keys(tot).map((z) => [z, { closedStepShare_pct: +(100 * (closedLenHours[z] ?? 0) / (tot[z] * steps)).toFixed(3), kneeDeep30cmStepShare_pct: +(100 * (deep[z] ?? 0) / (tot[z] * steps)).toFixed(3) }])));
}
const lowZ: Record<string, number[]> = {}; for (let i = 0; i < meta.count; i++) (lowZ[zone(i)] ??= []).push(low[i]);
console.log("mean low-lying proxy", Object.fromEntries(Object.entries(lowZ).map(([z, a]) => [z, +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1)])));
