/* Lightning current waveforms.
 *
 *   ramp, double exponential (fitted), Heidler (fitted), CIGRE concave
 *   front, TB 839 sums of Heidler functions (double-peaked, subsequent),
 *   and the numerical measurement of front parameters.
 *
 * Units: kA, us, kA/us. Every waveform is an object with
 *   at(t)  -> i(t) in kA (0 for t <= 0)
 * Classic script: defines globalThis.LCW.waveforms (works from file:// and in Node).
 */
(function (root) {
  "use strict";

  // ---------------------------------------------------------------- helpers
  const LN2 = Math.log(2);

  function softplus(u) {            // log(1 + e^u) without overflow
    return u > 0 ? u + Math.log1p(Math.exp(-u)) : Math.log1p(Math.exp(u));
  }

  // root of an increasing function f on [lo, hi] (f(lo) <= 0 <= f(hi))
  function bisect(f, lo, hi) {
    for (let k = 0; k < 200; k++) {
      const mid = 0.5 * (lo + hi);
      if (mid === lo || mid === hi) break;
      if (f(mid) < 0) lo = mid; else hi = mid;
    }
    return 0.5 * (lo + hi);
  }

  // Damped Newton for 2 equations in 2 unknowns, finite-difference Jacobian.
  function newton2(F, x0, what) {
    let x = x0.slice();
    let r = F(x);
    const norm = (v) => Math.max(Math.abs(v[0]), Math.abs(v[1]));
    for (let it = 0; it < 200 && norm(r) > 1e-13; it++) {
      const J = [[0, 0], [0, 0]];
      for (let j = 0; j < 2; j++) {
        const h = 1e-7 * Math.max(1, Math.abs(x[j]));
        const xp = x.slice(); xp[j] += h;
        const rp = F(xp);
        J[0][j] = (rp[0] - r[0]) / h;
        J[1][j] = (rp[1] - r[1]) / h;
      }
      const det = J[0][0] * J[1][1] - J[0][1] * J[1][0];
      if (!isFinite(det) || det === 0) break;
      const dx = [(-r[0] * J[1][1] + r[1] * J[0][1]) / det,
                  (-r[1] * J[0][0] + r[0] * J[1][0]) / det];
      let lam = 1, improved = false;
      for (let ls = 0; ls < 40; ls++) {          // backtracking line search
        const xn = [x[0] + lam * dx[0], x[1] + lam * dx[1]];
        const rn = F(xn);
        if (isFinite(rn[0]) && isFinite(rn[1]) && norm(rn) < norm(r)) {
          x = xn; r = rn; improved = true; break;
        }
        lam *= 0.5;
      }
      if (!improved) break;
    }
    if (!(norm(r) <= 1e-9)) {
      throw new Error(`${what}: no valid waveform found for these T1 and T2 ` +
                      `(T2 is probably too short for this T1)`);
    }
    return x;
  }

  // ------------------------------------------- unit-peak shape, fitted by T1, T2
  // A "shape" is lng(t) = log of the un-normalized waveform and its peak time tm.
  // Common fit: unknowns x = two log time constants; conditions
  //   (t90 - t10) = 0.8*T1,   h(th) = 0.5,   h = g/g(tm)
  // th = T2 (from t = 0) or t1 + T2 (from the virtual origin O1),
  // t1 = t10 - 0.1*T1.
  function evalShape(shape, T1, T2, t2ref) {
    const tm = shape.tm;
    const lnPeak = shape.lng(tm);
    const lnh = (t) => shape.lng(t) - lnPeak;
    const level = (p) => bisect((t) => (t <= 0 ? -Infinity : lnh(t) - Math.log(p)), 0, tm);
    const t10 = level(0.1), t90 = level(0.9);
    const t1 = t10 - 0.1 * T1;
    const th = t2ref === "O1" ? t1 + T2 : T2;
    return { tm, lnPeak, lnh, t10, t90, t1, th };
  }

  function fitShape(makeShape, x0, T1, T2, t2ref, what) {
    const F = (x) => {
      const s = evalShape(makeShape(x), T1, T2, t2ref);
      if (!(s.th > 0)) return [NaN, NaN];
      return [(s.t90 - s.t10) / (0.8 * T1) - 1, s.lnh(s.th) - Math.log(0.5)];
    };
    const x = newton2(F, x0, what);
    const shape = makeShape(x);
    const s = evalShape(shape, T1, T2, t2ref);
    if (!(s.th > s.tm)) {          // half value on the front: not a valid waveform
      throw new Error(`${what}: no waveform with T1 = ${T1} us and T2 = ${T2} us ` +
                      `(T2 too short: the half value would be before the peak at ${s.tm.toPrecision(3)} us)`);
    }
    return { x, shape, ...s };
  }

  // ---------------------------------------------------------------- Heidler
  //   i(t) = Ip/eta * (t/tau1)^n/(1 + (t/tau1)^n) * exp(-t/tau2), exact peak Ip
  function heidlerShape(tau1, tau2, n) {
    const lng = (t) => { const u = n * Math.log(t / tau1); return u - softplus(u) - t / tau2; };
    // dg/dt = 0  <=>  (t/tau1)^n * t/(n tau2) + t/(n tau2) - 1 = 0 (increasing in t)
    const fd = (t) => Math.exp(n * Math.log(t / tau1)) * t / (n * tau2) + t / (n * tau2) - 1;
    const tm = bisect(fd, 0, n * tau2);
    return { lng, tm };
  }

  function fitHeidler(T1, T2, n, t2ref) {
    check(T1 > 0 && T2 > 0, "T1 and T2 must be positive");
    check(n >= 1, "n must be at least 1");
    check(T2 > T1, "T2 must be larger than T1");
    const t10 = 0.8 * T1 / (Math.pow(81, 1 / n) - 1);
    let tau1 = Math.pow(9, 1 / n) * t10;
    let tau2 = (T2 - 2 * tau1) / LN2;
    if (!(tau2 > 0)) tau2 = T2;
    const f = fitShape((x) => heidlerShape(Math.exp(x[0]), Math.exp(x[1]), n),
                       [Math.log(tau1), Math.log(tau2)], T1, T2, t2ref, "Heidler");
    tau1 = Math.exp(f.x[0]); tau2 = Math.exp(f.x[1]);
    return { n, tau1, tau2, eta: Math.exp(f.lnPeak), t10: f.t10, t90: f.t90,
             t1: f.t1, tm: f.tm };
  }

  function heidler(Ip, T1, T2, n, t2ref) {
    const p = fitHeidler(T1, T2, n, t2ref);
    const { tau1, tau2, eta } = p;
    return {
      params: p,
      at(t) {
        if (t <= 0) return 0;
        const u = n * Math.log(t / tau1);
        return Ip / eta * Math.exp(u - softplus(u) - t / tau2);
      },
    };
  }

  // ---------------------------------------------------- double exponential
  //   i(t) = Ip*A*(exp(-B t) - exp(-C t)), C > B, exact peak Ip
  function dexpShape(B, C) {
    const lng = (t) => -B * t + Math.log(-Math.expm1(-(C - B) * t));
    const tm = Math.log(C / B) / (C - B);
    return { lng, tm };
  }

  function fitDexp(T1, T2, t2ref) {
    check(T1 > 0 && T2 > 0, "T1 and T2 must be positive");
    check(T2 > T1, "T2 must be larger than T1");
    const C0 = Math.log(9) / (0.8 * T1), B0 = LN2 / T2;
    // unknowns: log B and log(C - B), so that C > B always
    const f = fitShape((x) => { const B = Math.exp(x[0]); return dexpShape(B, B + Math.exp(x[1])); },
                       [Math.log(B0), Math.log(C0 - B0)], T1, T2, t2ref, "Double exponential");
    const B = Math.exp(f.x[0]), C = B + Math.exp(f.x[1]);
    return { A: Math.exp(-f.lnPeak), B, C, t10: f.t10, t90: f.t90, t1: f.t1, tm: f.tm };
  }

  function dexp(Ip, T1, T2, t2ref) {
    const p = fitDexp(T1, T2, t2ref);
    const { A, B, C } = p;
    return { params: p, at: (t) => (t <= 0 ? 0 : Ip * A * (Math.exp(-B * t) - Math.exp(-C * t))) };
  }

  // ------------------------------------------------------------------ ramp
  function ramp(Ip, tf, th) {
    check(tf > 0 && th > tf, "need 0 < tf < th");
    return {
      params: { Ip, tf, th },
      at(t) {
        if (t <= 0) return 0;
        if (t <= tf) return Ip * t / tf;
        return Math.max(Ip * (1 - 0.5 * (t - tf) / (th - tf)), 0);
      },
    };
  }

  // ------------------------------------------------- CIGRE concave front
  function cigreConst(I, Sm, td30, th) {
    check(I > 0 && Sm > 0 && td30 > 0, "I, Sm and td30 must be positive");
    const SN = Sm * td30 / I;
    check(SN > 1, `shape number SN = Sm*td30/I = ${SN.toFixed(3)} must be larger than 1`);
    const n = 1 + 2 * (SN - 1) * (2 + 1 / SN);
    const tn = 0.6 * td30 * 3 * SN * SN / (1 + SN * SN);
    check(th > tn, `th must be larger than tn = ${tn.toFixed(3)} us`);
    const A = (0.9 * I * n / tn - Sm) / (n - 1);
    const B = (Sm * tn - 0.9 * I) / ((n - 1) * Math.pow(tn, n));
    const t1 = (th - tn) / LN2;
    const t2 = 0.1 * I / Sm;
    const I1 = t1 * t2 / (t1 - t2) * (Sm + 0.9 * I / t2);
    const I2 = t1 * t2 / (t1 - t2) * (Sm + 0.9 * I / t1);
    return { I, Sm, td30, th, SN, n, tn, A, B, t1, t2, I1, I2 };
  }

  function cigre(I, Sm, td30, th) {
    const c = cigreConst(I, Sm, td30, th);
    return {
      params: c,
      at(t) {
        if (t <= 0) return 0;
        if (t <= c.tn) return c.A * t + c.B * Math.pow(t, c.n);
        const s = t - c.tn;
        return c.I1 * Math.exp(-s / c.t1) - c.I2 * Math.exp(-s / c.t2);
      },
    };
  }

  function cigmed(Ip) {            // median Sm and td30 of TB 63 for the peak Ip
    check(Ip > 0, "Ip must be positive");
    return { Sm: 6.50 * Math.pow(Ip, 0.375), td30: 0.906 * Math.pow(Ip, 0.411) };
  }

  // ------------------------------------------- TB 839 sums of Heidler functions
  // rows (I0 kA, n, tau1 us, tau2 us)
  const DATASETS = {
    DP1: [[6.0, 2, 3.0, 76.0], [5.0, 3, 3.5, 10.0], [5.0, 5, 4.8, 30.0], [8.0, 9, 6.0, 26.0],
          [16.5, 30, 7.0, 23.2], [17.0, 2, 70.0, 200.0], [12.0, 14, 12.0, 26.0]],
    DP2: [[3.0, 2, 3.0, 76.0], [4.5, 3, 3.5, 25.0], [3.0, 5, 5.2, 20.0], [3.8, 7, 6.0, 60.0],
          [13.6, 44, 6.6, 60.0], [11.0, 2, 100.0, 600.0], [5.7, 15, 11.7, 48.5]],
    SU1: [[10.7, 2, 0.25, 2.5], [6.5, 2, 2.1, 230.0]],
    SU2: [[15.4, 3.4, 0.6, 4.0], [7.2, 2, 4.0, 120.0]],
  };

  function heidlerSumFn(terms) {
    const k = terms.map(([I0, n, tau1, tau2]) => {
      const eta = Math.exp(-(tau1 / tau2) * Math.pow(n * tau2 / tau1, 1 / n));
      return [I0 / eta, n, tau1, tau2];
    });
    return (t) => {
      if (t <= 0) return 0;
      let s = 0;
      for (const [a, n, tau1, tau2] of k) {
        const u = n * Math.log(t / tau1);
        s += a * Math.exp(u - softplus(u) - t / tau2);
      }
      return s;
    };
  }

  // ts multiplies all time constants; Ip > 0 scales the first peak to Ip
  function tb839(name, ts, Ip) {
    check(DATASETS[name], `unknown dataset ${name}`);
    check(ts > 0, "time scale must be positive");
    check(Ip >= 0, "Ip must be 0 (as published) or positive");
    let terms = DATASETS[name].map(([I0, n, a, b]) => [I0, n, a * ts, b * ts]);
    if (Ip > 0) {
      const f = Ip / frontParameters(heidlerSumFn(terms)).ip1;
      terms = terms.map(([I0, n, a, b]) => [I0 * f, n, a, b]);
    }
    return { params: { name, ts, Ip, terms }, at: heidlerSumFn(terms) };
  }

  // ---------------------------------------- front parameters, measured on a grid
  function measureGrid(at, dt, tmax) {
    const n = Math.round(tmax / dt);
    const c = new Float64Array(n + 1);
    for (let k = 0; k <= n; k++) c[k] = at(k * dt);
    let km = 0;
    for (let k = 1; k <= n; k++) if (c[k] > c[km]) km = k;
    const imax = c[km];
    let kp = km;                         // first local max above Imax/2
    for (let k = 1; k <= km - 1; k++) {
      if (c[k] > 0.5 * imax && c[k] >= c[k - 1] && c[k] > c[k + 1]) { kp = k; break; }
    }
    const ip1 = c[kp];
    const cross = (level) => {
      for (let j = 1; j <= kp; j++) {
        if (c[j] >= level) return (j - 1) * dt + dt * (level - c[j - 1]) / (c[j] - c[j - 1]);
      }
      return 0;
    };
    const x10 = cross(0.1 * ip1), x30 = cross(0.3 * ip1), x90 = cross(0.9 * ip1);
    let sm = 0;
    for (let k = 1; k <= kp; k++) { const s = (c[k] - c[k - 1]) / dt; if (s > sm) sm = s; }
    let th = tmax;
    for (let k = km + 1; k <= n; k++) {
      if (c[k] <= 0.5 * imax) {
        th = (k - 1) * dt + dt * (c[k - 1] - 0.5 * imax) / (c[k - 1] - c[k]);
        break;
      }
    }
    return { ip1, tp1: kp * dt, imax, tmx: km * dt, t10: x90 - x10, t30: x90 - x30,
             t90: x90, sm, th };
  }

  // coarse pass (dt = 0.01 us up to 3000 us), then a fine grid around the first peak
  function frontParameters(at) {
    let p = measureGrid(at, 0.01, 3000);
    check(p.tp1 > 0 && p.ip1 > 0, "the waveform has no peak");
    const th = p.th;
    const tend = Math.max(20 * p.tp1, 5 * p.tmx, 3 * th);
    p = measureGrid(at, p.tp1 / 20000, Math.min(tend, 40 * p.tp1));
    p.th = th;
    p.td10 = p.t10 / 0.8;
    p.td30 = p.t30 / 0.6;
    p.SN = p.sm * p.td30 / p.ip1;
    p.tm = p.ip1 / p.sm;
    return p;
  }

  function check(cond, msg) { if (!cond) throw new Error(msg); }

  root.LCW = root.LCW || {};
  root.LCW.waveforms = {
    ramp, dexp, fitDexp, heidler, fitHeidler, cigre, cigreConst, cigmed,
    tb839, DATASETS, heidlerSumFn, measureGrid, frontParameters,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
