// Routing evaluation for the paper: departure-only vs arrival-time (sticky closure) routing, and A* vs Dijkstra.
// Run: npx vite-node scripts/eval-routing.ts   (writes docs/eval-routing.json)
import fs from "node:fs";
import path from "node:path";
import {
  arrivalViolations, buildGraph, nearestNode, PLACES, route, ROUTING, StreetScenario, VEHICLES,
  type Streets, type StreetsMeta,
} from "../src/lib/streets";

const DIR = path.resolve(__dirname, "../public/data/streets");
const ab = (f: string) => { const b = fs.readFileSync(path.join(DIR, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const meta = JSON.parse(fs.readFileSync(path.join(DIR, "streets_meta.json"), "utf8")) as StreetsMeta;
const buf = ab("streets.bin");
const v = (n: string) => {
  const l = meta.layout.find((x) => x.name === n)!;
  return l.dtype === "uint32" ? new Uint32Array(buf, l.offset, l.length)
    : l.dtype === "uint16" ? new Uint16Array(buf, l.offset, l.length) : new Uint8Array(buf, l.offset, l.length);
};
const s: Streets = {
  meta, forecastInfo: JSON.parse(fs.readFileSync(path.join(DIR, "street_forecast.json"), "utf8")),
  offsets: v("offsets") as Uint32Array, verts: v("verts") as Uint16Array, name: v("name") as Uint16Array,
  lengthDm: v("length_dm") as Uint16Array, cls: v("class") as Uint8Array, flags: v("flags") as Uint8Array,
  low: v("low_q") as Uint8Array, mult: v("mult_q") as Uint8Array, u: v("u_q") as Uint8Array, v: v("v_q") as Uint8Array,
};
const t0 = performance.now();
const g = buildGraph(s);
const buildMs = performance.now() - t0;
const nodes = PLACES.map((p) => nearestNode(g, p.lon, p.lat));
const out: Record<string, unknown> = {};
{
  let outside = 0;
  for (let i = 0; i < meta.count; i++) if (!g.mainComponent[g.nodeOfEnd[2 * i]] && !g.mainComponent[g.nodeOfEnd[2 * i + 1]]) outside++;
  out["graph"] = { streets: meta.count, splicedJunctions: g.splicedJunctions, pieces: g.pieceStreet.length,
    streetsOutsideMainNetwork_pct: +(100 * outside / meta.count).toFixed(2), buildMs: Math.round(buildMs) };
  console.log(out["graph"]);
}
const q = (a: number[], p: number) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(p * b.length))] : NaN; };

for (const id of ["SC02", "SC04"]) {
  const sc = new StreetScenario(id, ab(`${id.toLowerCase()}_streets.bin`), meta.count,
    JSON.parse(fs.readFileSync(path.join(DIR, `${id.toLowerCase()}_fcst.json`), "utf8")).block_corners_mm);
  const series = sc.closedSeries(336);
  for (const veh of [undefined, VEHICLES[0]]) {
    let trips = 0, depViol = 0, depViolKm = 0, tdViol = 0, tdNoRoute = 0, depOnlyNoRoute = 0;
    const extraMin: number[] = [];
    // departures at 1.5 h and 2.5 h into every 3-hour step that has any closure now or in the next step:
    // late in a step is when a trip straddles the boundary, which is where departure-only routing goes wrong
    for (let h = 0; h < 333; h += 0.5) {
      if (h % 3 !== 1.5 && h % 3 !== 2.5) continue;
      if (!series[Math.floor(h)] && !series[Math.min(335, Math.floor(h) + 3)]) continue;
      const st = sc.state(sc.stepOf(h));
      for (let a = 0; a < nodes.length; a++) for (let b = 0; b < nodes.length; b++) {
        if (a === b || nodes[a] === nodes[b]) continue;
        const dep = route("fastest", s, g, st, nodes[a], nodes[b], veh);
        const td = route("fastest", s, g, st, nodes[a], nodes[b], veh, { timeline: sc, departHour: h });
        if (!dep) depOnlyNoRoute++;
        if (!td) tdNoRoute++;
        if (!dep) continue;
        trips++; // trips the departure-only router would have sent on their way
        const viol = arrivalViolations(s, dep, sc, h, veh);
        if (viol.count) { depViol++; depViolKm += viol.km; }
        if (td) {
          if (arrivalViolations(s, td, sc, h, veh).count) tdViol++;
          extraMin.push(td.minutes - dep.minutes);
        }
      }
    }
    out[`${id}/${veh?.id ?? "any"}`] = {
      trips, departureOnly_tripsEnteringClosedStreet: depViol,
      departureOnly_pct: +(100 * depViol / Math.max(1, trips)).toFixed(2),
      departureOnly_closedKm: +depViolKm.toFixed(2),
      timeAware_tripsEnteringClosedStreet: tdViol,
      odQueries_noRoute_departureOnly: depOnlyNoRoute, odQueries_noRoute_timeAware: tdNoRoute,
      timeAware_tripsLonger: extraMin.filter((x) => x > 1e-6).length,
      timeAware_extraMinutes_median: +q(extraMin, 0.5).toFixed(2), timeAware_extraMinutes_p95: +q(extraMin, 0.95).toFixed(2),
      // among only the trips the time-aware router changed
      timeAware_extraMinutesWhenLonger_median: +q(extraMin.filter((x) => x > 1e-6), 0.5).toFixed(2),
      timeAware_extraMinutesWhenLonger_p95: +q(extraMin.filter((x) => x > 1e-6), 0.95).toFixed(2),
    };
    console.log(id, veh?.id ?? "any", out[`${id}/${veh?.id ?? "any"}`]);
  }
}

// A* vs Dijkstra: same cost, fewer milliseconds
{
  const sc = new StreetScenario("SC04", ab("sc04_streets.bin"), meta.count,
    JSON.parse(fs.readFileSync(path.join(DIR, "sc04_fcst.json"), "utf8")).block_corners_mm);
  const timeIt = (astar: boolean) => {
    ROUTING.astar = astar;
    const ms: number[] = [], cost: number[] = [];
    for (const h of [0, 120, 180, 240]) {
      const st = sc.state(sc.stepOf(h));
      for (let a = 0; a < nodes.length; a++) for (let b = 0; b < nodes.length; b++) {
        if (a === b) continue;
        const t0 = performance.now();
        const r = route("fastest", s, g, st, nodes[a], nodes[b], undefined, { timeline: sc, departHour: h });
        ms.push(performance.now() - t0); cost.push(r ? r.minutes : -1);
      }
    }
    return { ms, cost };
  };
  timeIt(true); // warm up
  const d = timeIt(false), a = timeIt(true);
  const sameCost = d.cost.every((c, k) => Math.abs(c - a.cost[k]) < 1e-6);
  out["astar_vs_dijkstra"] = {
    queries: d.ms.length, sameResult: sameCost,
    dijkstra_ms_median: +q(d.ms, 0.5).toFixed(2), dijkstra_ms_p95: +q(d.ms, 0.95).toFixed(2),
    astar_ms_median: +q(a.ms, 0.5).toFixed(2), astar_ms_p95: +q(a.ms, 0.95).toFixed(2),
  };
  console.log(out["astar_vs_dijkstra"]);
}
fs.writeFileSync(path.resolve(__dirname, "../docs/eval-routing.json"), JSON.stringify(out, null, 2) + "\n");
