/* Input text (one line per waveform, used for the link), the computation of
 * all waveforms of an input, and the output files currents.txt, cur_XX.txt
 * and parameters.txt. Needs waveforms.js. Defines LCW.files.
 */
(function (root) {
  "use strict";
  const W = root.LCW.waveforms;

  const KEYWORDS = ["RAMP", "DEXP", "HEIDLER", "CIGRE", "CIGMED", "DP1", "DP2", "SU1", "SU2"];

  // ------------------------------------------------------------ input text
  // -> { tmax, dt, waves: [{ key, values }], warnings: [] }
  function parseInput(text) {
    let tmax = null, dt = null;
    const waves = [], warnings = [];
    text.split(/\r?\n/).forEach((line, ln) => {
      const s = line.trim();
      if (!s || s[0] === "!" || s[0] === "#") return;
      const f = s.split(/[\s,]+/);
      if (tmax === null) {
        tmax = Number(f[0]); dt = Number(f[1]);
        if (!(tmax > 0 && dt > 0)) warnings.push(`line ${ln + 1}: tmax and dt must be positive`);
        return;
      }
      const key = f[0].toUpperCase();
      if (!KEYWORDS.includes(key)) {      // skipped, not counted
        warnings.push(`line ${ln + 1}: unknown keyword ${f[0]} (line skipped)`);
        return;
      }
      waves.push({ key, values: f.slice(1).map(Number) });
    });
    if (tmax === null) warnings.push("no data in the input file");
    return { tmax, dt, waves, warnings };
  }

  function serializeInput(inp) {
    const num = (x) => (Number.isFinite(x) ? String(x) : "");
    const lines = ["! tmax (us)   dt (us)", `  ${num(inp.tmax)}   ${num(inp.dt)}`,
                   "! keyword  parameters (kA, us, kA/us)"];
    for (const w of inp.waves) lines.push(w.key.padEnd(9) + w.values.map(num).join("   "));
    return lines.join("\n") + "\n";
  }

  // ------------------------------------------------------------ one waveform
  // -> function at(t) giving i(t) in kA
  function build(key, v, t2ref) {
    const need = (k) => {
      if (v.length < k) throw new Error(`${key} needs ${k} values, got ${v.length}`);
      for (let j = 0; j < k; j++) if (!Number.isFinite(v[j])) throw new Error(`${key}: value ${j + 1} is not a number`);
    };
    switch (key) {
      case "RAMP": {
        need(3);
        const [Ip, tf, th] = v;
        return W.ramp(Ip, tf, th).at;
      }
      case "DEXP": {
        need(3);
        const [Ip, T1, T2] = v;
        return W.dexp(Ip, T1, T2, t2ref).at;
      }
      case "HEIDLER": {
        need(4);
        const [Ip, T1, T2, n] = v;
        return W.heidler(Ip, T1, T2, n, t2ref).at;
      }
      case "CIGRE":
      case "CIGMED": {
        let I, Sm, td30, th;
        if (key === "CIGRE") { need(4); [I, Sm, td30, th] = v; }
        else { need(2); [I, th] = v; ({ Sm, td30 } = W.cigmed(I)); }
        return W.cigre(I, Sm, td30, th).at;
      }
      case "DP1": case "DP2": case "SU1": case "SU2": {
        const ts = v.length > 0 && Number.isFinite(v[0]) ? v[0] : 1;
        const Ip = v.length > 1 && Number.isFinite(v[1]) ? v[1] : 0;
        return W.tb839(key, ts, Ip).at;
      }
      default:
        throw new Error(`unknown keyword ${key}`);
    }
  }

  // One waveform on the grid with its front parameters.
  // -> { no, key, values, i: Float64Array, fp } or { no, key, values, error }
  function computeWave(no, key, values, t2ref, tmax, dt) {
    try {
      const at = build(key, values, t2ref);
      const n = Math.round(tmax / dt);
      const i = new Float64Array(n + 1);
      for (let k = 0; k <= n; k++) i[k] = at(k * dt);
      const fp = W.frontParameters(at);
      return { no, key, values, i, fp };
    } catch (e) {
      return { no, key, values, error: e.message };
    }
  }

  // All waveforms of a parsed input. cache (optional Map) reuses results of
  // unchanged lines. -> { tmax, dt, n, waves: [...] }
  function compute(inp, t2ref, cache) {
    const { tmax, dt } = inp;
    if (!(tmax > 0 && dt > 0)) throw new Error("tmax and dt must be positive");
    const n = Math.round(tmax / dt);
    if (n > 2e6) throw new Error(`tmax/dt = ${n} time steps; at most 2 000 000`);
    const waves = inp.waves.map((w, j) => {
      const sig = JSON.stringify([w.key, w.values, t2ref, tmax, dt]);
      let r = cache && cache.get(sig);
      if (!r) {
        r = computeWave(j + 1, w.key, w.values, t2ref, tmax, dt);
        if (cache) cache.set(sig, r);
      }
      return { ...r, no: j + 1 };
    });
    return { tmax, dt, n, waves };
  }

  // ----------------------------------------------------------- output files
  function fmtE(x, prec, width) {            // C %W.PE
    let s = x.toExponential(prec).toUpperCase();          // 1.23450E-2
    s = s.replace(/E([+-])(\d)$/, "E$10$2");               // two exponent digits
    return s.padStart(width);
  }
  const fmtF = (x, prec, width) => x.toFixed(prec).padStart(width);
  const ok = (res) => res.waves.filter((w) => !w.error);

  function currentsTxt(res) {
    const ws = ok(res);
    let s = "# lightning current waveforms, t (us), i (kA)\n#     t     " +
            ws.map((w) => `    ${String(w.no).padStart(2, "0")} ${w.key.padEnd(8)}`).join("") + "\n";
    const rows = [];
    for (let k = 0; k <= res.n; k++) {
      rows.push(fmtE(k * res.dt, 5, 12) + ws.map((w) => " " + fmtE(w.i[k], 6, 14)).join(""));
    }
    return s + rows.join("\n") + "\n";
  }

  function curTxt(res, w) {
    const rows = [`# t (us), i (kA)   ${w.key}`];
    for (let k = 0; k <= res.n; k++) rows.push(fmtE(k * res.dt, 5, 12) + " " + fmtE(w.i[k], 6, 14));
    return rows.join("\n") + "\n";
  }

  const PARAM_HEADER = [
    "# Front parameters found numerically from the waveforms",
    "# Ip1 first peak (kA), Imax largest value (kA), tp1 time of first peak (us)",
    "# td10 = T10/0.8, td30 = T30/0.6, tm = Ip1/Sm (us), Sm max. steepness (kA/us)",
    "# SN = Sm*td30/Ip1, th time to half value from t = 0 (us)",
    "#  no name          Ip1      Imax       tp1      td10      td30        tm        Sm        SN        th",
  ];
  const PARAM_COLS = ["ip1", "imax", "tp1", "td10", "td30", "tm", "sm", "SN", "th"];

  function parametersTxt(res) {
    const rows = ok(res).map((w) => String(w.no).padStart(5) + " " + w.key.padEnd(8) +
                             PARAM_COLS.map((c) => fmtF(w.fp[c], 4, 10)).join(""));
    return PARAM_HEADER.concat(rows).join("\n") + "\n";
  }

  // example input
  const EXAMPLE = `! tmax (us)   dt (us)
  100.0       0.01
! keyword  parameters (kA, us, kA/us)
RAMP     31.0  3.0   77.5
DEXP     31.0  3.0   77.5
HEIDLER  31.0  3.0   77.5  10
HEIDLER  31.0  3.0   77.5  2
CIGRE    31.0  26.0  3.8   77.5
CIGMED   31.0  77.5
CIGMED   100.0 77.5
DP1      1.0   0.0
DP2      1.0   0.0
SU1      1.0   0.0
SU2      1.0   0.0
`;

  root.LCW.files = {
    KEYWORDS, EXAMPLE, PARAM_COLS, parseInput, serializeInput, build, compute,
    currentsTxt, curTxt, parametersTxt, fmtE,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
