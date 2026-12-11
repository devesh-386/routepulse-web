// Chennai street layer: geometry, per-3-hour simulated state and routing.
// Everything numeric here is precomputed by routepulse-dataset/build_street_sim.py;
// the browser only decodes it and routes over it.

export interface StreetsMeta {
  count: number;
  bbox: [number, number, number, number];
  coord_origin: [number, number];
  coord_quantum_deg: number;
  layout: { name: string; dtype: string; offset: number; length: number }[];
  bytes: number;
  classes: string[];
  free_kph: number[];
  names: string[];
  flags: { tunnel: number; bridge: number; oneway: number };
  status_codes: string[];
  rain_block: { lon0: number; lat0: number; size: number; cells: number[] };
  susceptibility_note: string;
  attribution: string;
}

export interface StreetForecastInfo {
  method: string;
  checked_against_simulation: Record<string, {
    street_hours: number; closed_at_plus_3h: number; average_precision: number;
    brier: number; persistence_brier: number; new_closures_warned_pct: number;
  }>;
  caveat: string;
}

export interface Streets {
  meta: StreetsMeta;
  offsets: Uint32Array;
  verts: Uint16Array;
  name: Uint16Array;
  lengthDm: Uint16Array;
  cls: Uint8Array;
  flags: Uint8Array;
  low: Uint8Array;
  mult: Uint8Array;
  u: Uint8Array;
  v: Uint8Array;
  forecastInfo: StreetForecastInfo;
}

const BASE = "/data/streets";
// a missing or failed file should say so, not surface as "Unexpected token <" from an HTML error page
const ok = (r: Response) => { if (!r.ok) throw new Error(`${r.url.split("/").pop()}: HTTP ${r.status}`); return r; };
const NO_FORECAST = 255;
export const STEP_HOURS = 3;

function view(buf: ArrayBuffer, meta: StreetsMeta, name: string) {
  const l = meta.layout.find((x) => x.name === name)!;
  if (l.dtype === "uint32") return new Uint32Array(buf, l.offset, l.length);
  if (l.dtype === "uint16") return new Uint16Array(buf, l.offset, l.length);
  return new Uint8Array(buf, l.offset, l.length);
}

export async function loadStreets(): Promise<Streets> {
  const [meta, buf, forecastInfo] = await Promise.all([
    fetch(`${BASE}/streets_meta.json`).then((r) => ok(r).json() as Promise<StreetsMeta>),
    fetch(`${BASE}/streets.bin`).then((r) => ok(r).arrayBuffer()),
    fetch(`${BASE}/street_forecast.json`).then((r) => ok(r).json() as Promise<StreetForecastInfo>),
  ]);
  if (buf.byteLength !== meta.bytes) throw new Error(`streets.bin is ${buf.byteLength} bytes, meta says ${meta.bytes}`);
  return {
    meta, forecastInfo,
    offsets: view(buf, meta, "offsets") as Uint32Array,
    verts: view(buf, meta, "verts") as Uint16Array,
    name: view(buf, meta, "name") as Uint16Array,
    lengthDm: view(buf, meta, "length_dm") as Uint16Array,
    cls: view(buf, meta, "class") as Uint8Array,
    flags: view(buf, meta, "flags") as Uint8Array,
    low: view(buf, meta, "low_q") as Uint8Array,
    mult: view(buf, meta, "mult_q") as Uint8Array,
    u: view(buf, meta, "u_q") as Uint8Array,
    v: view(buf, meta, "v_q") as Uint8Array,
  };
}

export function coordsOf(s: Streets, i: number): [number, number][] {
  const [lon0, lat0] = s.meta.coord_origin;
  const q = s.meta.coord_quantum_deg;
  const out: [number, number][] = [];
  for (let k = s.offsets[i]; k < s.offsets[i + 1]; k++) {
    out.push([lon0 + s.verts[2 * k] * q, lat0 + s.verts[2 * k + 1] * q]);
  }
  return out;
}

export const streetName = (s: Streets, i: number) =>
  s.name[i] === 65535 ? null : s.meta.names[s.name[i]];

// ---------------------------------------------------------------- per-step state

export interface StepState {
  status: Uint8Array;    // 0 open … 4 closed, draining
  depth: Uint8Array;     // cm
  p: Uint8Array;         // P(closed at +3 h) %, 255 = no forecast
  listed: Uint32Array;   // streets with any water, status or risk at this step
}

/** One scenario's sparse street state; see write_sparse() in build_street_sim.py. */
export class StreetScenario {
  private steps: number;
  private offs: Uint32Array;
  private idx: Uint32Array;
  private st: Uint8Array;
  private dp: Uint8Array;
  private pr: Uint8Array;
  private cache = new Map<number, StepState>();

  constructor(readonly id: string, buf: ArrayBuffer, private count: number, readonly fcst: number[][]) {
    const head = new DataView(buf);
    this.steps = head.getUint32(0, true);
    this.offs = new Uint32Array(buf.slice(4, 4 * (this.steps + 2)));
    const rows = this.offs[this.steps];
    const base = 4 * (this.steps + 2);
    this.idx = new Uint32Array(buf.slice(base, base + 4 * rows));
    this.st = new Uint8Array(buf, base + 4 * rows, rows);
    this.dp = new Uint8Array(buf, base + 5 * rows, rows);
    this.pr = new Uint8Array(buf, base + 6 * rows, rows);
  }

  stepOf(hour: number) { return Math.min(Math.floor(hour / STEP_HOURS), this.steps - 1); }

  state(step: number): StepState {
    let s = this.cache.get(step);
    if (s) return s;
    const lastStep = this.steps - 1;
    const status = new Uint8Array(this.count);
    const depth = new Uint8Array(this.count);
    // the last step has no +3 h target, so nothing there has a forecast; elsewhere unlisted streets are at 0 %
    const p = new Uint8Array(this.count).fill(step === lastStep ? NO_FORECAST : 0);
    const a = this.offs[step], b = this.offs[step + 1];
    for (let r = a; r < b; r++) {
      const i = this.idx[r];
      status[i] = this.st[r]; depth[i] = this.dp[r]; p[i] = this.pr[r];
    }
    s = { status, depth, p, listed: this.idx.subarray(a, b) };
    if (this.cache.size > 12) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(step, s);
    return s;
  }

  closedSeries(hours: number) {
    const out: number[] = [];
    for (let h = 0; h < hours; h++) {
      const k = this.stepOf(h);
      let n = 0;
      for (let r = this.offs[k]; r < this.offs[k + 1]; r++) if (this.st[r] >= 3) n++;
      out.push(n);
    }
    return out;
  }
}

const scenarioCache = new Map<string, Promise<StreetScenario>>();
export function loadStreetScenario(id: string, count: number) {
  const k = id.toLowerCase();
  if (!scenarioCache.has(k)) {
    const p = Promise.all([
      fetch(`${BASE}/${k}_streets.bin`).then((r) => ok(r).arrayBuffer()),
      fetch(`${BASE}/${k}_fcst.json`).then((r) => ok(r).json()),
    ]).then(([buf, f]) => new StreetScenario(id, buf, count, f.block_corners_mm));
    p.catch(() => scenarioCache.delete(k));
    scenarioCache.set(k, p);
  }
  return scenarioCache.get(k)!;
}

// ---------------------------------------------------------------- bands and factors

export type Band = "very_high" | "high" | "medium" | "low" | "none";
export const BANDS: { id: Band; label: string; range: string; color: string }[] = [
  { id: "very_high", label: "Very high", range: "≥ 70 %", color: "#ff4d5e" },
  { id: "high", label: "High", range: "40–69 %", color: "#ff8f33" },
  { id: "medium", label: "Medium", range: "10–39 %", color: "#f6c950" },
  { id: "low", label: "Low", range: "< 10 %", color: "#3fbf78" },
  { id: "none", label: "No estimate", range: "last 3 h", color: "#8193a8" },
];
/** Darker band colours for light backgrounds (the map and panels in light mode), same order as BANDS. */
const BAND_LIGHT: Record<Band, string> = { very_high: "#c8102e", high: "#c95400", medium: "#9a7400", low: "#2f7a3e", none: "#6b7889" };
export const bandHex = (b: { id: Band; color: string }, dark: boolean) => (dark ? b.color : BAND_LIGHT[b.id]);
export const BAND_CODE: Record<Band, number> = { very_high: 4, high: 3, medium: 2, low: 1, none: 0 };

export function bandOf(p: number): Band {
  if (p === NO_FORECAST) return "none";
  if (p >= 70) return "very_high";
  if (p >= 40) return "high";
  if (p >= 10) return "medium";
  return "low";
}

/** Rain at a street: bilinear over the four 0.25° cells, times its street-scale multiplier. */
export function streetRain(s: Streets, i: number, corners: number[]) {
  const u = s.u[i] / 255, v = s.v[i] / 255;
  const r = corners[0] * (1 - u) * (1 - v) + corners[1] * u * (1 - v) + corners[2] * (1 - u) * v + corners[3] * u * v;
  return r * (0.8 + 0.4 * (s.mult[i] / 255));
}

export const lowLyingLabel = (q: number) => (q >= 170 ? "High" : q >= 85 ? "Medium" : "Low");

// ---------------------------------------------------------------- routing

export interface Graph {
  nodeOfEnd: Int32Array;      // 2 per street: start node, end node
  // A street is split into pieces where another street's dead end meets its middle (a T-junction whose
  // shared vertex the zoom-14 tiles dropped). Most streets are one piece, covering fractions 0..1.
  pieceStreet: Int32Array;
  pieceA: Int32Array;         // node at fraction f0 (towards the street's first vertex)
  pieceB: Int32Array;         // node at fraction f1
  pieceF0: Float64Array;
  pieceF1: Float64Array;
  adjStart: Int32Array;       // CSR over nodes
  adjEdge: Int32Array;        // street index of the piece
  adjPiece: Int32Array;       // piece index
  adjFrom: Int32Array;
  adjTo: Int32Array;
  adjForward: Uint8Array;     // 1 if travelling along the street's geometry
  nodeXY: Float64Array;       // lon, lat
  mainComponent: Uint8Array;  // 1 if the node is in the largest connected component
  splicedJunctions: number;   // dead ends joined to the middle of another street
}

/** Dead ends this close to another street's line are taken as a T-junction on it. Coordinates are quantised
 *  to ~1.1 m, so a dropped junction vertex lies within one quantum of the through street. */
export const SPLICE_TOLERANCE_M = 1.5;

export function buildGraph(s: Streets): Graph {
  const n = s.meta.count;
  const key = new Map<number, number>();
  const nodeOfEnd = new Int32Array(2 * n);
  const xy: number[] = [];
  const [lon0, lat0] = s.meta.coord_origin;
  const q = s.meta.coord_quantum_deg;
  const nodeAt = (k: number) => {
    const x = s.verts[2 * k], y = s.verts[2 * k + 1];
    const id = x * 65536 + y;
    let v = key.get(id);
    if (v === undefined) { v = key.size; key.set(id, v); xy.push(lon0 + x * q, lat0 + y * q); }
    return v;
  };
  for (let i = 0; i < n; i++) {
    nodeOfEnd[2 * i] = nodeAt(s.offsets[i]);
    nodeOfEnd[2 * i + 1] = nodeAt(s.offsets[i + 1] - 1);
  }

  // ---- T-junction splice: join each dead end to the street line it touches
  const kx = Math.cos(((s.meta.bbox[1] + s.meta.bbox[3]) / 2) * Math.PI / 180);
  const mPerQ = q * 111_320;
  const ends = new Int32Array(key.size);
  for (let i = 0; i < n; i++) { ends[nodeOfEnd[2 * i]]++; ends[nodeOfEnd[2 * i + 1]]++; }
  const CELL = 64; // quanta, ~70 m
  const cellKey = (x: number, y: number) => Math.floor(x / CELL) * 4096 + Math.floor(y / CELL);
  const segStreet = new Int32Array(s.verts.length / 2);
  const grid = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    for (let k = s.offsets[i]; k < s.offsets[i + 1] - 1; k++) {
      segStreet[k] = i;
      const x0 = s.verts[2 * k], y0 = s.verts[2 * k + 1], x1 = s.verts[2 * k + 2], y1 = s.verts[2 * k + 3];
      for (let cx = Math.floor(Math.min(x0, x1) / CELL); cx <= Math.floor(Math.max(x0, x1) / CELL); cx++)
        for (let cy = Math.floor(Math.min(y0, y1) / CELL); cy <= Math.floor(Math.max(y0, y1) / CELL); cy++) {
          const ck = cx * 4096 + cy;
          let a = grid.get(ck);
          if (!a) grid.set(ck, (a = []));
          a.push(k);
        }
    }
  }
  // length along each street's line, in metres, from its first vertex to each vertex
  const along = new Float64Array(s.verts.length / 2);
  const streetLen = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let d = 0;
    along[s.offsets[i]] = 0;
    for (let k = s.offsets[i] + 1; k < s.offsets[i + 1]; k++) {
      d += Math.hypot((s.verts[2 * k] - s.verts[2 * k - 2]) * kx, s.verts[2 * k + 1] - s.verts[2 * k - 1]) * mPerQ;
      along[k] = d;
    }
    streetLen[i] = d;
  }
  const tolQ = SPLICE_TOLERANCE_M / mPerQ;
  const splits: Map<number, { f: number; node: number }[]> = new Map();
  const endOwner = new Int32Array(key.size).fill(-1);
  for (let i = 0; i < n; i++) { endOwner[nodeOfEnd[2 * i]] = i; endOwner[nodeOfEnd[2 * i + 1]] = i; }
  let splicedJunctions = 0;
  for (let node = 0; node < key.size; node++) {
    if (ends[node] !== 1) continue;
    const owner = endOwner[node];
    const X = (xy[2 * node] - lon0) / q, Y = (xy[2 * node + 1] - lat0) / q;
    let best = Infinity, bestK = -1, bestT = 0;
    const seen = new Set<number>();
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const k of grid.get(cellKey(X + dx * CELL, Y + dy * CELL)) ?? []) {
        if (seen.has(k) || segStreet[k] === owner) continue;
        seen.add(k);
        const ax = s.verts[2 * k] * kx, ay = s.verts[2 * k + 1], bx = s.verts[2 * k + 2] * kx, by = s.verts[2 * k + 3];
        const vx = bx - ax, vy = by - ay, L = vx * vx + vy * vy;
        const tt = L ? Math.max(0, Math.min(1, ((X * kx - ax) * vx + (Y - ay) * vy) / L)) : 0;
        const d = Math.hypot(X * kx - ax - tt * vx, Y - ay - tt * vy);
        if (d < best) { best = d; bestK = k; bestT = tt; }
      }
    }
    if (bestK < 0 || best > tolQ) continue;
    const host = segStreet[bestK];
    // a lane ending under a flyover (or over a tunnel) does not join it: only splice across the same level
    const level = s.meta.flags.bridge | s.meta.flags.tunnel;
    if ((s.flags[host] & level) !== (s.flags[owner] & level)) continue;
    const len = streetLen[host];
    if (len <= 0) continue;
    const at = along[bestK] + bestT * (along[bestK + 1] - along[bestK]);
    // landing on the host's own end: those already share a node unless quantisation split them; leave them
    if (at < 1 || at > len - 1) continue;
    let arr = splits.get(host);
    if (!arr) splits.set(host, (arr = []));
    arr.push({ f: at / len, node });
    splicedJunctions++;
  }

  // ---- pieces
  const parent = new Int32Array(key.size);
  for (let k = 0; k < key.size; k++) parent[k] = k;
  const find = (x: number) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const pStreet: number[] = [], pA: number[] = [], pB: number[] = [], pF0: number[] = [], pF1: number[] = [];
  for (let i = 0; i < n; i++) {
    const cuts = (splits.get(i) ?? []).sort((a, b) => a.f - b.f);
    let prevF = 0, prevNode = nodeOfEnd[2 * i];
    for (let c = 0; c < cuts.length; c++) {
      // two dead ends meeting the street within a metre of each other share one junction
      if ((cuts[c].f - prevF) * streetLen[i] < 1 && c > 0) { parent[find(cuts[c].node)] = find(prevNode); continue; }
      pStreet.push(i); pA.push(prevNode); pB.push(cuts[c].node); pF0.push(prevF); pF1.push(cuts[c].f);
      prevF = cuts[c].f; prevNode = cuts[c].node;
    }
    pStreet.push(i); pA.push(prevNode); pB.push(nodeOfEnd[2 * i + 1]); pF0.push(prevF); pF1.push(1);
  }
  const P = pStreet.length;
  const pieceStreet = Int32Array.from(pStreet), pieceA = Int32Array.from(pA, find), pieceB = Int32Array.from(pB, find);
  const pieceF0 = Float64Array.from(pF0), pieceF1 = Float64Array.from(pF1);
  for (let k = 0; k < 2 * n; k++) nodeOfEnd[k] = find(nodeOfEnd[k]);

  // ---- adjacency over pieces
  const N = key.size;
  const deg = new Int32Array(N + 1);
  const oneway = (p: number) => !!(s.flags[pieceStreet[p]] & s.meta.flags.oneway);
  for (let p = 0; p < P; p++) { deg[pieceA[p]]++; if (!oneway(p)) deg[pieceB[p]]++; }
  const adjStart = new Int32Array(N + 1);
  for (let k = 0; k < N; k++) adjStart[k + 1] = adjStart[k] + deg[k];
  const fill = adjStart.slice(0, N);
  const M = adjStart[N];
  const adjEdge = new Int32Array(M), adjPiece = new Int32Array(M), adjFrom = new Int32Array(M), adjTo = new Int32Array(M);
  const adjForward = new Uint8Array(M);
  for (let p = 0; p < P; p++) {
    const a = pieceA[p], b = pieceB[p];
    let e = fill[a]++; adjEdge[e] = pieceStreet[p]; adjPiece[e] = p; adjFrom[e] = a; adjTo[e] = b; adjForward[e] = 1;
    if (!oneway(p)) { e = fill[b]++; adjEdge[e] = pieceStreet[p]; adjPiece[e] = p; adjFrom[e] = b; adjTo[e] = a; adjForward[e] = 0; }
  }
  // largest component, treating every street as two-way for reachability
  const comp = new Int32Array(N).fill(-1);
  const und: number[][] = Array.from({ length: N }, () => []);
  for (let p = 0; p < P; p++) { und[pieceA[p]].push(pieceB[p]); und[pieceB[p]].push(pieceA[p]); }
  let best = -1, bestSize = 0, c = 0;
  for (let k = 0; k < N; k++) {
    if (comp[k] !== -1) continue;
    let size = 0;
    const stack = [k]; comp[k] = c;
    while (stack.length) {
      const x = stack.pop()!; size++;
      for (const y of und[x]) if (comp[y] === -1) { comp[y] = c; stack.push(y); }
    }
    if (size > bestSize) { bestSize = size; best = c; }
    c++;
  }
  const mainComponent = new Uint8Array(N);
  for (let k = 0; k < N; k++) mainComponent[k] = comp[k] === best ? 1 : 0;
  return { nodeOfEnd, pieceStreet, pieceA, pieceB, pieceF0, pieceF1, adjStart, adjEdge, adjPiece, adjFrom, adjTo, adjForward,
    nodeXY: new Float64Array(xy), mainComponent, splicedJunctions };
}

/** Points of street i between fractions f0 and f1 of its length, in the street's own direction. */
export function coordsBetween(s: Streets, i: number, f0: number, f1: number): [number, number][] {
  const c = coordsOf(s, i);
  if (f0 <= 0 && f1 >= 1) return c;
  const k = Math.cos((c[0][1] * Math.PI) / 180);
  const cum = [0];
  for (let j = 1; j < c.length; j++) cum.push(cum[j - 1] + Math.hypot((c[j][0] - c[j - 1][0]) * k, c[j][1] - c[j - 1][1]));
  const L = cum[cum.length - 1];
  const at = (d: number): [number, number] => {
    let j = 1;
    while (j < c.length - 1 && cum[j] < d) j++;
    const span = cum[j] - cum[j - 1] || 1, t = Math.max(0, Math.min(1, (d - cum[j - 1]) / span));
    return [c[j - 1][0] + (c[j][0] - c[j - 1][0]) * t, c[j - 1][1] + (c[j][1] - c[j - 1][1]) * t];
  };
  const d0 = f0 * L, d1 = f1 * L;
  const out: [number, number][] = [at(d0)];
  for (let j = 1; j < c.length - 1; j++) if (cum[j] > d0 && cum[j] < d1) out.push(c[j]);
  out.push(at(d1));
  return out;
}

/**
 * Places snap to the largest connected piece of the street graph. buildGraph splices dropped T-junctions
 * back in, which reconnects most short lanes; what is left over (lanes that really end short of another
 * street in the data) stays unroutable until build_streets.py splits T-junctions at source.
 */
export function nearestNode(g: Graph, lon: number, lat: number) {
  let best = -1, bd = Infinity;
  const k = Math.cos((lat * Math.PI) / 180);
  for (let i = 0; i < g.mainComponent.length; i++) {
    if (!g.mainComponent[i]) continue;
    const dx = (g.nodeXY[2 * i] - lon) * k, dy = g.nodeXY[2 * i + 1] - lat;
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

export type RouteKind = "fastest" | "safer" | "shortest";

/**
 * Vehicle depth limits. These are policy settings, not safety standards; docs/vehicle-limits.md gives
 * the source for each. Pregnolato et al. (2017, Transp. Res. D 55) put the depth at which a typical
 * car starts to float at ~300 mm and air-intake flooding at ~150 mm; Tran et al. (2026, arXiv
 * 2611.02479) use motorbike 20 / car 30 / truck 35 cm. RoutePulse is stricter on purpose: car 20 cm
 * (two-thirds of the float depth), two-wheeler 12 cm (below the ~15 cm intake/exhaust level), bus 30 cm.
 */
export interface Vehicle { id: string; label: string; maxDepthCm: number; mainRoadsOnly: boolean; speed: number }
export const VEHICLES: Vehicle[] = [
  { id: "car", label: "Car", maxDepthCm: 20, mainRoadsOnly: false, speed: 1 },
  { id: "motorcycle", label: "Motorcycle or scooter", maxDepthCm: 12, mainRoadsOnly: false, speed: 1 },
  { id: "bus", label: "Bus (generic)", maxDepthCm: 30, mainRoadsOnly: true, speed: 0.8 },
];
const MINOR = 4;

/**
 * Share of free-flow speed left at a standing-water depth, from the depth-disruption function of
 * Pregnolato et al. (2017): v(w) = 0.0009 w² − 0.5529 w + 86.9448 km/h, w in mm, fitted to video and
 * experimental data (R² = 0.95). Used as a ratio to its dry value, so it scales each road class's own
 * free speed. Depth is capped at 300 mm, where the curve bottoms out (about 2.4 %), so a passable street
 * never costs Infinity; vehicle limits close streets well before that.
 * The old rule, max(0.22, 1 − 0.015·cm), kept 85 % of speed at 10 cm where the curve keeps 47 %.
 */
export function depthSpeedFactor(depthCm: number) {
  if (depthCm <= 0) return 1;
  const w = Math.min(depthCm * 10, 300);
  const v = 0.0009 * w * w - 0.5529 * w + 86.9448;
  return Math.min(1, Math.max(0.02, v / 86.9448));
}

/** Anything that can hand back the street state at a 3-hour step; a StreetScenario is one. */
export interface Timeline { state(step: number): StepState; stepOf(hour: number): number }

/**
 * Time-aware routing: judge each street by its state when the vehicle gets there, not at departure.
 * A street counts as closed if it is closed (or too deep for the vehicle) at any step from departure
 * until the vehicle has left it plus `marginMin` ("sticky closure", Tran et al. 2026). The closed set
 * only grows with arrival time, so earliest-arrival Dijkstra stays exact.
 */
export interface RouteTiming { timeline: Timeline; departHour: number; marginMin?: number }
export const DEFAULT_MARGIN_MIN = 10;

/** Search switches, for evaluation and tests only: `astar: false` falls back to plain Dijkstra. */
export const ROUTING = { astar: true };

/** A stretch of one street on a route, in travel order: fractions f0 → f1 of its length (f0 > f1 when
 *  the route runs against the street's geometry). */
export interface RoutePart { street: number; f0: number; f1: number }

export interface Route {
  kind: RouteKind;
  streets: number[];     // streets in travel order, each listed once per visit
  parts: RoutePart[];    // the exact stretches driven; a street can be entered or left part-way at a T-junction
  minutes: number;
  baseMinutes: number;   // the same path on dry, empty roads
  km: number;
  maxP: number;          // highest P(closed +3 h) on the route, %
  meanP: number;         // length-weighted, %
  deepestCm: number;
  unestimatedKm: number; // length with no +3 h estimate; maxP and meanP cover only the rest
  timeAware: boolean;    // streets were judged at arrival time (true) or all at departure (false)
  arrivalHour: number;   // simulated hour of arrival; equals the departure hour when timeAware is false
}

const blocked = (s: Streets, st: StepState, i: number, v?: Vehicle) =>
  st.status[i] >= 3 || (!!v && (st.depth[i] >= v.maxDepthCm || (v.mainRoadsOnly && s.cls[i] === MINOR)));

/** Travel time on one street now, in minutes, or Infinity if it is closed (or too deep or off-limits for the vehicle). */
export function streetMinutes(s: Streets, st: StepState, i: number, v?: Vehicle) {
  if (blocked(s, st, i, v)) return Infinity;
  const kph = s.meta.free_kph[s.cls[i]] * (v?.speed ?? 1) * depthSpeedFactor(st.depth[i]);
  return (s.lengthDm[i] / 10000) / kph * 60;
}

function edgeCost(kind: RouteKind, s: Streets, st: StepState, i: number, t: number, frac: number) {
  if (kind === "shortest") return s.lengthDm[i] * frac;
  if (kind === "fastest") return t;
  // safer: time, inflated by the street's simulated closure risk and by water already standing
  const p = st.p[i] === NO_FORECAST ? 0 : st.p[i] / 100;
  return t * (1 + 6 * p + (st.depth[i] > 8 ? 2 : 0));
}

/**
 * Minutes to cross `frac` of street i entered at `enterMin` after departure, under sticky closure; Infinity
 * if it is shut at any step between departure and leaving it plus the margin. Returns the state used for speed.
 */
function timedStreet(s: Streets, tm: RouteTiming, i: number, frac: number, enterMin: number, v?: Vehicle): [number, StepState] {
  const { timeline, departHour } = tm;
  const margin = tm.marginMin ?? DEFAULT_MARGIN_MIN;
  const kIn = timeline.stepOf(departHour + enterMin / 60);
  const stIn = timeline.state(kIn);
  const t = streetMinutes(s, stIn, i, v) * frac;
  if (!Number.isFinite(t)) return [Infinity, stIn];
  const k0 = timeline.stepOf(departHour);
  const kOut = timeline.stepOf(departHour + (enterMin + t + margin) / 60);
  for (let k = k0; k <= kOut; k++) if (k !== kIn && blocked(s, timeline.state(k), i, v)) return [Infinity, stIn];
  return [t, stIn];
}

/** Straight-line metres between two graph nodes (equirectangular; fine at city scale). */
function nodeMetres(g: Graph, a: number, b: number) {
  const k = Math.cos((g.nodeXY[2 * b + 1] * Math.PI) / 180);
  const dx = (g.nodeXY[2 * a] - g.nodeXY[2 * b]) * k, dy = g.nodeXY[2 * a + 1] - g.nodeXY[2 * b + 1];
  return Math.sqrt(dx * dx + dy * dy) * 111_320;
}

/**
 * Route between two graph nodes. Without `timing`, every street is judged at the state `st` (the
 * departure step). With `timing`, each street is judged when the vehicle reaches it (see RouteTiming).
 * A* with a straight-line lower bound (0.9 × crow-flies at the fastest free speed) prunes the search;
 * it is admissible for all three kinds because water only ever slows a street down.
 */
export function route(kind: RouteKind, s: Streets, g: Graph, st: StepState, from: number, to: number, veh?: Vehicle,
  timing?: RouteTiming): Route | null {
  const N = g.mainComponent.length;
  const dist = new Float64Array(N).fill(Infinity);
  const arrive = new Float64Array(N).fill(Infinity); // minutes after departure along the best-cost path
  const via = new Int32Array(N).fill(-1);
  const vmax = Math.max(...s.meta.free_kph) * (veh?.speed ?? 1);
  const lowerBound = (v: number) => {
    if (!ROUTING.astar) return 0;
    const m = 0.9 * nodeMetres(g, v, to);
    return kind === "shortest" ? m * 10 : (m / 1000) / vmax * 60;
  };
  // binary heap of [cost, node]
  const heap: number[] = [];
  const push = (c: number, v: number) => {
    heap.push(c, v);
    let i = heap.length / 2 - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[2 * p] <= heap[2 * i]) break;
      [heap[2 * p], heap[2 * i]] = [heap[2 * i], heap[2 * p]];
      [heap[2 * p + 1], heap[2 * i + 1]] = [heap[2 * i + 1], heap[2 * p + 1]];
      i = p;
    }
  };
  const pop = () => {
    const c = heap[0], v = heap[1];
    const lastNode = heap.pop()!, lastCost = heap.pop()!;
    if (heap.length) {
      heap[0] = lastCost; heap[1] = lastNode;
      let i = 0;
      const n = heap.length / 2;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < n && heap[2 * l] < heap[2 * m]) m = l;
        if (r < n && heap[2 * r] < heap[2 * m]) m = r;
        if (m === i) break;
        [heap[2 * m], heap[2 * i]] = [heap[2 * i], heap[2 * m]];
        [heap[2 * m + 1], heap[2 * i + 1]] = [heap[2 * i + 1], heap[2 * m + 1]];
        i = m;
      }
    }
    return [c, v];
  };
  dist[from] = 0; arrive[from] = 0;
  push(lowerBound(from), from);
  while (heap.length) {
    const [f, v] = pop();
    if (f - lowerBound(v) > dist[v] + 1e-9) continue;
    if (v === to) break;
    const c = dist[v];
    for (let e = g.adjStart[v]; e < g.adjStart[v + 1]; e++) {
      const i = g.adjEdge[e], pc = g.adjPiece[e];
      const frac = g.pieceF1[pc] - g.pieceF0[pc];
      const [t, sti] = timing ? timedStreet(s, timing, i, frac, arrive[v], veh) : [streetMinutes(s, st, i, veh) * frac, st];
      if (!Number.isFinite(t)) continue;
      const nc = c + edgeCost(kind, s, sti, i, t, frac), y = g.adjTo[e];
      if (nc < dist[y]) { dist[y] = nc; arrive[y] = arrive[v] + t; via[y] = e; push(nc + lowerBound(y), y); }
    }
  }
  if (!Number.isFinite(dist[to])) return null;
  const edges: number[] = [];
  for (let v = to; v !== from; v = g.adjFrom[via[v]]) edges.push(via[v]);
  edges.reverse();
  // stretches in travel order; consecutive pieces of one street merge into one part
  const parts: RoutePart[] = [];
  for (const e of edges) {
    const pc = g.adjPiece[e], i = g.adjEdge[e];
    const [a, b] = g.adjForward[e] ? [g.pieceF0[pc], g.pieceF1[pc]] : [g.pieceF1[pc], g.pieceF0[pc]];
    const last = parts[parts.length - 1];
    if (last && last.street === i && Math.abs(last.f1 - a) < 1e-9) last.f1 = b;
    else parts.push({ street: i, f0: a, f1: b });
  }
  const streets = parts.map((x) => x.street);
  let minutes = 0, baseMinutes = 0, km = 0, maxP = 0, pSum = 0, deepest = 0, unknown = 0;
  for (const { street: i, f0, f1 } of parts) {
    const frac = Math.abs(f1 - f0);
    const len = s.lengthDm[i] / 10000 * frac;
    // each street's figures come from the state it was judged at (its arrival step when time-aware)
    const sti = timing ? timing.timeline.state(timing.timeline.stepOf(timing.departHour + minutes / 60)) : st;
    minutes += streetMinutes(s, sti, i, veh) * frac; km += len; deepest = Math.max(deepest, sti.depth[i]);
    baseMinutes += len / (s.meta.free_kph[s.cls[i]] * (veh?.speed ?? 1)) * 60;
    // a missing estimate is unknown, not 0 %: keep it out of the risk figures and report it separately
    if (sti.p[i] === NO_FORECAST) { unknown += len; continue; }
    maxP = Math.max(maxP, sti.p[i]); pSum += sti.p[i] * len;
  }
  const known = km - unknown;
  const departHour = timing?.departHour ?? 0;
  return { kind, streets, parts, minutes, baseMinutes, km, maxP, meanP: known > 1e-9 ? pSum / known : 0, deepestCm: deepest,
    unestimatedKm: unknown, timeAware: !!timing, arrivalHour: timing ? departHour + minutes / 60 : departHour };
}

/** The route's exact geometry, one polyline per part, each in travel direction. */
export function routeCoords(s: Streets, r: { parts: RoutePart[] }): [number, number][][] {
  return r.parts.map(({ street, f0, f1 }) => {
    const c = coordsBetween(s, street, Math.min(f0, f1), Math.max(f0, f1));
    return f0 > f1 ? c.reverse() : c;
  });
}

/**
 * Evaluation helper: drive a route at simulated speed from `departHour` and count the streets that are
 * closed (or too deep for the vehicle) at the moment it reaches them. A departure-only route can score
 * above zero; a time-aware route never should. Returns the count and the length affected in km.
 */
export function arrivalViolations(s: Streets, r: Route, timeline: Timeline, departHour: number, veh?: Vehicle) {
  let t = 0, count = 0, km = 0;
  for (const { street: i, f0, f1 } of r.parts) {
    const frac = Math.abs(f1 - f0);
    const st = timeline.state(timeline.stepOf(departHour + t / 60));
    const m = streetMinutes(s, st, i, veh) * frac;
    if (!Number.isFinite(m)) {
      count++; km += s.lengthDm[i] / 10000 * frac;
      // keep the clock moving at dry speed so later streets are still judged at a sensible time
      t += (s.lengthDm[i] / 10000 * frac) / (s.meta.free_kph[s.cls[i]] * (veh?.speed ?? 1)) * 60;
    } else t += m;
  }
  return { count, km };
}

/**
 * Network health at one step (after Wang et al. 2019, Nat. Commun. 10:2114): the share of all street
 * length that is open AND still in the largest connected piece of the open network. Floods break a road
 * network abruptly once enough links fail, so a falling value warns before closures alone look alarming.
 * Compare against the same figure at a dry step: even then, lanes the data leaves unconnected keep it below 1.
 */
export function networkHealth(s: Streets, g: Graph, st: StepState) {
  const N = g.mainComponent.length, P = g.pieceStreet.length;
  const parent = new Int32Array(N);
  for (let k = 0; k < N; k++) parent[k] = k;
  const find = (x: number) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const pieceLen = (p: number) => s.lengthDm[g.pieceStreet[p]] * (g.pieceF1[p] - g.pieceF0[p]);
  let total = 0, open = 0;
  for (let p = 0; p < P; p++) {
    const len = pieceLen(p);
    total += len;
    if (st.status[g.pieceStreet[p]] >= 3) continue;
    open += len;
    const a = find(g.pieceA[p]), b = find(g.pieceB[p]);
    if (a !== b) parent[a] = b;
  }
  const compLen = new Float64Array(N);
  for (let p = 0; p < P; p++) if (st.status[g.pieceStreet[p]] < 3) compLen[find(g.pieceA[p])] += pieceLen(p);
  let biggest = 0;
  for (let k = 0; k < N; k++) if (compLen[k] > biggest) biggest = compLen[k];
  return { connectedShare: total ? biggest / total : 0, openShare: total ? open / total : 0 };
}

// ---------------------------------------------------------------- places

/** Approximate neighbourhood centres; routes start and end at the nearest connected street. */
export const PLACES: { id: string; name: string; lon: number; lat: number }[] = [
  { id: "anna-nagar", name: "Anna Nagar", lon: 80.2101, lat: 13.0850 },
  { id: "marina", name: "Marina Beach", lon: 80.2824, lat: 13.0500 },
  { id: "central", name: "Chennai Central", lon: 80.2757, lat: 13.0827 },
  { id: "egmore", name: "Egmore", lon: 80.2609, lat: 13.0732 },
  { id: "t-nagar", name: "T. Nagar", lon: 80.2341, lat: 13.0418 },
  { id: "mylapore", name: "Mylapore", lon: 80.2676, lat: 13.0368 },
  { id: "adyar", name: "Adyar", lon: 80.2565, lat: 13.0012 },
  { id: "guindy", name: "Guindy", lon: 80.2206, lat: 13.0067 },
  { id: "velachery", name: "Velachery", lon: 80.2180, lat: 12.9815 },
  { id: "koyambedu", name: "Koyambedu", lon: 80.1948, lat: 13.0694 },
  { id: "perambur", name: "Perambur", lon: 80.2333, lat: 13.1186 },
  { id: "royapuram", name: "Royapuram", lon: 80.2954, lat: 13.1137 },
  { id: "sholinganallur", name: "Sholinganallur", lon: 80.2279, lat: 12.9010 },
];
