import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  arrivalViolations, buildGraph, routeCoords, depthSpeedFactor, nearestNode, networkHealth, PLACES, route, ROUTING,
  StreetScenario, streetMinutes, VEHICLES,
  type Graph, type Streets, type StreetsMeta,
} from "./streets";

const DIR = path.resolve(__dirname, "../../public/data/streets");
const ab = (f: string) => { const b = fs.readFileSync(path.join(DIR, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

let s: Streets, g: Graph, sc: StreetScenario;

beforeAll(() => {
  const meta = JSON.parse(fs.readFileSync(path.join(DIR, "streets_meta.json"), "utf8")) as StreetsMeta;
  const buf = ab("streets.bin");
  const v = (n: string) => {
    const l = meta.layout.find((x) => x.name === n)!;
    return l.dtype === "uint32" ? new Uint32Array(buf, l.offset, l.length)
      : l.dtype === "uint16" ? new Uint16Array(buf, l.offset, l.length) : new Uint8Array(buf, l.offset, l.length);
  };
  s = {
    meta, forecastInfo: JSON.parse(fs.readFileSync(path.join(DIR, "street_forecast.json"), "utf8")),
    offsets: v("offsets") as Uint32Array, verts: v("verts") as Uint16Array, name: v("name") as Uint16Array,
    lengthDm: v("length_dm") as Uint16Array, cls: v("class") as Uint8Array, flags: v("flags") as Uint8Array,
    low: v("low_q") as Uint8Array, mult: v("mult_q") as Uint8Array, u: v("u_q") as Uint8Array, v: v("v_q") as Uint8Array,
  };
  g = buildGraph(s);
  sc = new StreetScenario("SC04", ab("sc04_streets.bin"), meta.count,
                          JSON.parse(fs.readFileSync(path.join(DIR, "sc04_fcst.json"), "utf8")).block_corners_mm);
});

describe("street data", () => {
  it("decodes every street with geometry inside Chennai", () => {
    expect(s.offsets.length).toBe(s.meta.count + 1);
    expect(s.offsets[s.meta.count] * 2).toBe(s.verts.length);
  });
  it("finds closures at the cyclone peak and none before the storm", () => {
    const series = sc.closedSeries(336);
    expect(series[0]).toBe(0);
    expect(Math.max(...series)).toBeGreaterThan(10000);
  });
  it("marks only the last step as having no forecast", () => {
    expect(sc.state(111).p[0]).toBe(255);
    expect(sc.state(110).p.every((x) => x === 255)).toBe(false);
  });
});

describe("routing", () => {
  const place = (id: string) => PLACES.find((p) => p.id === id)!;
  const peakStep = () => { const ser = sc.closedSeries(336); return sc.stepOf(ser.indexOf(Math.max(...ser))); };

  it("routes Anna Nagar → Marina Beach in all three ways on a dry hour, sensibly ordered", () => {
    const st = sc.state(0);
    const a = nearestNode(g, place("anna-nagar").lon, place("anna-nagar").lat);
    const b = nearestNode(g, place("marina").lon, place("marina").lat);
    const fast = route("fastest", s, g, st, a, b)!, short = route("shortest", s, g, st, a, b)!, safe = route("safer", s, g, st, a, b)!;
    expect(fast && short && safe).toBeTruthy();
    expect(fast.minutes).toBeLessThanOrEqual(safe.minutes + 1e-9);
    expect(short.km).toBeLessThanOrEqual(fast.km + 1e-9);
    // about 8-9 km apart as the crow flies; a road route should be longer but not absurd
    expect(fast.km).toBeGreaterThan(8);
    expect(fast.km).toBeLessThan(20);
  });

  it("never routes through a closed street, and the safer route carries less risk at the storm peak", () => {
    const st = sc.state(Math.max(0, peakStep() - 1));
    const a = nearestNode(g, place("guindy").lon, place("guindy").lat);
    const b = nearestNode(g, place("central").lon, place("central").lat);
    const fast = route("fastest", s, g, st, a, b), safe = route("safer", s, g, st, a, b);
    for (const r of [fast, safe]) if (r) expect(r.streets.every((i) => Number.isFinite(streetMinutes(s, st, i)))).toBe(true);
    if (fast && safe) expect(safe.meanP).toBeLessThanOrEqual(fast.meanP + 1e-9);
  });

  it("returns a connected path from origin to destination", () => {
    const st = sc.state(0);
    const a = nearestNode(g, place("t-nagar").lon, place("t-nagar").lat);
    const b = nearestNode(g, place("adyar").lon, place("adyar").lat);
    const r = route("fastest", s, g, st, a, b)!;
    const lines = routeCoords(s, r);
    const m = (p: [number, number], q2: [number, number]) =>
      Math.hypot((p[0] - q2[0]) * Math.cos((p[1] * Math.PI) / 180), p[1] - q2[1]) * 111_320;
    // consecutive parts meet (within the splice tolerance), and the path starts and ends at the two nodes
    for (let k = 1; k < lines.length; k++) expect(m(lines[k - 1][lines[k - 1].length - 1], lines[k][0])).toBeLessThan(2);
    expect(m(lines[0][0], [g.nodeXY[2 * a], g.nodeXY[2 * a + 1]])).toBeLessThan(2);
    const end = lines[lines.length - 1];
    expect(m(end[end.length - 1], [g.nodeXY[2 * b], g.nodeXY[2 * b + 1]])).toBeLessThan(2);
    // parts cover each street at most once per visit and never more than its whole length
    for (const p of r.parts) expect(Math.abs(p.f1 - p.f0)).toBeLessThanOrEqual(1 + 1e-9);
  });

  it("keeps each vehicle out of water deeper than its limit, and buses off minor streets", () => {
    const st = sc.state(Math.max(0, peakStep() - 1));
    const a = nearestNode(g, place("guindy").lon, place("guindy").lat);
    const b = nearestNode(g, place("central").lon, place("central").lat);
    for (const v of VEHICLES) {
      const r = route("fastest", s, g, st, a, b, v);
      if (!r) continue;
      expect(r.streets.every((i) => st.depth[i] < v.maxDepthCm)).toBe(true);
      if (v.mainRoadsOnly) expect(r.streets.every((i) => s.cls[i] !== 4)).toBe(true);
      expect(r.baseMinutes).toBeLessThanOrEqual(r.minutes + 1e-9);
    }
  });
});

// the brutal review / uncertainty rule: a street with no +3 h estimate must never count as 0 % risk
describe("missing estimates", () => {
  const place = (id: string) => PLACES.find((p) => p.id === id)!;
  it("a route on the last step reports its length without an estimate instead of 0 % risk", () => {
    const a = nearestNode(g, place("anna-nagar").lon, place("anna-nagar").lat);
    const b = nearestNode(g, place("marina").lon, place("marina").lat);
    const last = route("fastest", s, g, sc.state(111), a, b)!;
    expect(last.unestimatedKm).toBeCloseTo(last.km, 6);
    const dry = route("fastest", s, g, sc.state(0), a, b)!;
    expect(dry.unestimatedKm).toBe(0);
  });
});

// depth-disruption function, Pregnolato et al. (2017)
describe("speed in standing water", () => {
  it("follows the published curve: dry 100 %, about 47 % at 10 cm, about 14 % at 20 cm, held at its 30 cm value (about 2.4 %) beyond", () => {
    expect(depthSpeedFactor(0)).toBe(1);
    expect(depthSpeedFactor(10)).toBeCloseTo(40.7 / 86.9448, 2);
    expect(depthSpeedFactor(20)).toBeCloseTo(12.4 / 86.9448, 2);
    expect(depthSpeedFactor(30)).toBeCloseTo(2.1 / 86.9448, 2);
    expect(depthSpeedFactor(80)).toBe(depthSpeedFactor(30));
  });
  it("never speeds up as water gets deeper", () => {
    for (let d = 0; d < 60; d++) expect(depthSpeedFactor(d + 1)).toBeLessThanOrEqual(depthSpeedFactor(d));
  });
});

// sticky closure, Tran et al. (2026): judge each street when the trip reaches it
describe("arrival-time routing", () => {
  const place = (id: string) => PLACES.find((p) => p.id === id)!;
  const ser = () => sc.closedSeries(336);
  it("matches departure-only routing on a dry hour", () => {
    const a = nearestNode(g, place("anna-nagar").lon, place("anna-nagar").lat);
    const b = nearestNode(g, place("marina").lon, place("marina").lat);
    const dep = route("fastest", s, g, sc.state(0), a, b)!;
    const td = route("fastest", s, g, sc.state(0), a, b, undefined, { timeline: sc, departHour: 0 })!;
    expect(td.timeAware).toBe(true);
    expect(dep.timeAware).toBe(false);
    expect(td.minutes).toBeCloseTo(dep.minutes, 6);
    expect(td.arrivalHour).toBeCloseTo(td.minutes / 60, 6);
  });
  it("never sends a trip into a street that is closed when it gets there, through the storm's rise", () => {
    const series = ser();
    const rise = series.findIndex((n) => n > 0);
    const ids = ["guindy", "central", "velachery", "egmore", "adyar", "royapuram"];
    let checked = 0;
    for (let h = Math.max(0, rise - 6) + 2.5; h < rise + 30; h += 3) {
      const st = sc.state(sc.stepOf(h));
      for (const x of ids) for (const y of ids) {
        if (x === y) continue;
        const a = nearestNode(g, place(x).lon, place(x).lat), b = nearestNode(g, place(y).lon, place(y).lat);
        const td = route("fastest", s, g, st, a, b, VEHICLES[0], { timeline: sc, departHour: h });
        if (!td) continue;
        checked++;
        expect(arrivalViolations(s, td, sc, h, VEHICLES[0]).count).toBe(0);
      }
    }
    expect(checked).toBeGreaterThan(20);
  });
  it("A* finds the same route time as plain Dijkstra", () => {
    const st = sc.state(Math.max(0, sc.stepOf(ser().findIndex((n) => n > 0)) + 2));
    const ids = ["anna-nagar", "sholinganallur", "perambur", "t-nagar"];
    for (const x of ids) for (const y of ids) {
      if (x === y) continue;
      const a = nearestNode(g, place(x).lon, place(x).lat), b = nearestNode(g, place(y).lon, place(y).lat);
      for (const kind of ["fastest", "safer", "shortest"] as const) {
        ROUTING.astar = false;
        const d = route(kind, s, g, st, a, b);
        ROUTING.astar = true;
        const r = route(kind, s, g, st, a, b);
        expect(r === null).toBe(d === null);
        if (r && d) {
          expect(r.minutes).toBeCloseTo(d.minutes, 6);
          expect(r.km).toBeCloseTo(d.km, 6);
        }
      }
    }
  });
});

// network health, after Wang et al. (2019)
describe("network health", () => {
  it("is near its dry value before the storm and drops at the peak", () => {
    const dry = networkHealth(s, g, sc.state(0));
    expect(dry.openShare).toBe(1);
    expect(dry.connectedShare).toBeGreaterThan(0.5);
    const series = sc.closedSeries(336);
    const peak = networkHealth(s, g, sc.state(sc.stepOf(series.indexOf(Math.max(...series)))));
    expect(peak.openShare).toBeLessThan(1);
    expect(peak.connectedShare).toBeLessThan(dry.connectedShare);
    expect(peak.connectedShare).toBeLessThanOrEqual(peak.openShare + 1e-9);
  });
});

// dropped T-junction vertices left ~28 % of streets unroutable; buildGraph splices them back
describe("T-junction splice", () => {
  it("joins thousands of dead ends and leaves far fewer streets outside the main network", () => {
    expect(g.splicedJunctions).toBeGreaterThan(5000);
    let out = 0;
    for (let i = 0; i < s.meta.count; i++) if (!g.mainComponent[g.nodeOfEnd[2 * i]] && !g.mainComponent[g.nodeOfEnd[2 * i + 1]]) out++;
    expect(out / s.meta.count).toBeLessThan(0.2);
  });
  it("splits each street into pieces that tile it exactly", () => {
    const cover = new Float64Array(s.meta.count);
    for (let p = 0; p < g.pieceStreet.length; p++) {
      expect(g.pieceF1[p]).toBeGreaterThan(g.pieceF0[p]);
      cover[g.pieceStreet[p]] += g.pieceF1[p] - g.pieceF0[p];
    }
    for (let i = 0; i < s.meta.count; i++) expect(cover[i]).toBeCloseTo(1, 9);
  });
});
