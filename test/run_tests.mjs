// Tests of the waveforms: fits checked against their definition and against an
// independent Python implementation (fits_reference.json), and the example
// checked against reference results (test/reference/).
//   node test/run_tests.mjs
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webapp = path.resolve(here, "..");
const refdir = path.join(here, "reference");
for (const f of ["js/waveforms.js", "js/files.js"]) {
  if (fs.existsSync(path.join(webapp, f))) {
    vm.runInThisContext(fs.readFileSync(path.join(webapp, f), "utf8"), { filename: f });
  }
}
const W = globalThis.LCW.waveforms;
let failures = 0;
const ok = (cond, msg) => { if (!cond) { failures++; console.log("  FAIL " + msg); } };
const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-12);

// Independent check of a fitted waveform against its definition, using only
// the curve i(t): unit peak at tm, 10 % and 90 % at t10, t90 on the front,
// t90 - t10 = 0.8*T1, half value at th after the peak, front rising.
function validate(at, p, T1, T2, t2ref) {
  const errs = [];
  const th = t2ref === "O1" ? p.t1 + T2 : T2;
  const near = (a, b, tol, what) => { if (!(Math.abs(a - b) <= tol)) errs.push(`${what}: ${a} vs ${b}`); };
  near(at(p.tm), 1, 1e-9, "i(tm)");
  if (!(at(p.tm * (1 - 1e-4)) < 1 && at(p.tm * (1 + 1e-4)) < 1)) errs.push("tm is not the maximum");
  near(at(p.t10), 0.1, 1e-9, "i(t10)");
  near(at(p.t90), 0.9, 1e-9, "i(t90)");
  near((p.t90 - p.t10) / (0.8 * T1), 1, 1e-9, "(t90 - t10)/(0.8 T1)");
  near(at(th), 0.5, 1e-9, "i(th)");
  if (!(p.t10 < p.t90 && p.t90 < p.tm && p.tm < th)) errs.push("order t10 < t90 < tm < th violated");
  let prev = 0;
  for (let k = 1; k <= 4000; k++) {
    const v = at(p.tm * k / 4000);
    if (v < prev - 1e-12) { errs.push("front not rising"); break; }
    prev = v;
  }
  return errs;
}

// ---- 1. fits: valid by definition, and equal to the Python implementation
const ref = JSON.parse(fs.readFileSync(path.join(here, "fits_reference.json"), "utf8"));
for (const [kind, keys, fit, curve] of [
  ["heidler", ["eta", "tau1", "tau2", "t10", "t90", "t1", "tm"],
   (c) => W.fitHeidler(c.T1, c.T2, c.n, c.t2ref), (c) => W.heidler(1, c.T1, c.T2, c.n, c.t2ref).at],
  ["dexp", ["A", "B", "C", "t10", "t90", "t1", "tm"],
   (c) => W.fitDexp(c.T1, c.T2, c.t2ref), (c) => W.dexp(1, c.T1, c.T2, c.t2ref).at],
]) {
  let worst = 0, n = 0, onlyJs = 0, none = 0;
  for (const c of ref[kind]) {
    const id = `${kind} T1=${c.T1} T2=${c.T2}${c.n ? " n=" + c.n : ""} ${c.t2ref}`;
    let p = null, err = null;
    try { p = fit(c); } catch (e) { err = e; }
    if (p) {
      const errs = validate(curve(c), p, c.T1, c.T2, c.t2ref);
      ok(errs.length === 0, `${id}: invalid waveform: ${errs.join("; ")}`);
    }
    if (c.failed) {                      // Python found no valid solution
      if (p) onlyJs++; else none++;
      continue;
    }
    if (err) { ok(false, `${id}: ${err.message}`); continue; }
    for (const k of keys) {
      // t1 can be ~0 (double exponential, Heidler n = 2): compare it absolutely, in units of T1
      const d = k === "t1" ? Math.abs(p[k] - c[k]) / c.T1 : rel(p[k], c[k]);
      worst = Math.max(worst, d);
    }
    n++;
  }
  console.log(`${kind}: ${n} fits equal to Python (worst relative difference ${worst.toExponential(1)}), ` +
              `${onlyJs} valid only in JS, ${none} without solution in both; all JS fits valid by definition`);
  ok(worst < 1e-8, `${kind}: difference from Python ${worst}`);
}

// ---- 2. the example against the reference results
if (globalThis.LCW.files) {
  const G = globalThis.LCW.files;
  const inp = fs.readFileSync(path.join(refdir, "example_input.txt"), "utf8");
  const t0 = Date.now();
  const res = G.compute(G.parseInput(inp), "t0");
  console.log(`example: ${res.waves.length} waveforms computed in ${Date.now() - t0} ms`);
  ok(res.waves.every((w) => !w.error), "example: a waveform failed: " +
     res.waves.filter((w) => w.error).map((w) => w.error).join("; "));
  const load = (f) => fs.readFileSync(path.join(refdir, f), "utf8")
    .split("\n").filter((l) => l.trim() && !l.startsWith("#"))
    .map((l) => l.trim().split(/\s+/).map(Number));
  const his = load("currents.txt");
  const mine = G.currentsTxt(res).split("\n").filter((l) => l.trim() && !l.startsWith("#"))
    .map((l) => l.trim().split(/\s+/).map(Number));
  ok(his.length === mine.length, `currents.txt: ${mine.length} rows vs ${his.length}`);
  const colMax = new Array(his[0].length).fill(0);
  for (let r = 0; r < Math.min(his.length, mine.length); r++) {
    for (let c = 0; c < his[0].length; c++) colMax[c] = Math.max(colMax[c], Math.abs(his[r][c] - mine[r][c]));
  }
  console.log("currents.txt vs reference, max |diff| per column (kA): " +
              colMax.slice(1).map((x) => x.toExponential(1)).join(" "));
  ok(Math.max(...colMax) < 5e-4, "currents.txt differs from the reference by more than 5e-4 kA");
  const hdrMine = G.currentsTxt(res).split("\n")[1];
  const hdrHis = fs.readFileSync(path.join(refdir, "currents.txt"), "utf8").split("\n")[1];
  ok(hdrMine === hdrHis, `currents.txt header differs:\n   ${hdrMine}\n   ${hdrHis}`);

  const pHis = load("parameters.txt"), pMine = G.parametersTxt(res).split("\n")
    .filter((l) => l.trim() && !l.startsWith("#")).map((l) => l.trim().split(/\s+/).map(Number));
  let pmax = 0;
  for (let r = 0; r < pHis.length; r++) {
    for (let c = 2; c < pHis[r].length; c++) {
      const d = Math.abs(pHis[r][c] - pMine[r][c]);
      if (d > 0) console.log(`   parameters row ${r + 1} col ${c}: ${pMine[r][c]} vs ${pHis[r][c]}`);
      pmax = Math.max(pmax, d);
    }
  }
  console.log(`parameters.txt vs reference: max |diff| ${pmax.toFixed(4)}`);
  ok(pmax <= 1.00001e-4, "parameters.txt differs from the reference by more than 1e-4");

  // input text round trip
  const again = G.parseInput(G.serializeInput(G.parseInput(inp)));
  ok(JSON.stringify(again) === JSON.stringify(G.parseInput(inp)), "input text round trip changed the input");
}

console.log(failures ? `\n${failures} FAILED` : "\nall tests passed");
process.exit(failures ? 1 : 0);
