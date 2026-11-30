/* User interface of the waveform generator. Needs uPlot, waveforms.js,
 * files.js and zip.js.
 */
(function () {
  "use strict";
  const G = LCW.files;

  // ------------------------------------------------------- waveform types
  const F = (name, html, unit, title, def) => ({ name, html, unit, title, def });
  const fIp = (def = 31) => F("Ip", "I<sub>p</sub>", "kA", "peak current", def);
  const fT1 = () => F("T1", "T<sub>1</sub>", "µs", "front time, T1 = T10/0.8", 3);
  const fT2 = () => F("T2", "T<sub>2</sub>", "µs", "time to half value", 77.5);
  const fth = () => F("th", "t<sub>h</sub>", "µs", "time to half value, from t = 0", 77.5);
  const fI = () => F("I", "I", "kA", "nominal peak current", 31);
  // TB 839 waveforms: the first peak is optional; empty = amplitudes as in TB 839
  const tbFields = () => [F("ts", "time scale", "", "multiplies all time constants; 1 = as in TB 839", 1),
                          { ...F("Ip", "I<sub>p1</sub>", "kA",
                                 "first peak; leave empty for the amplitudes as in TB 839", ""), optional: true }];
  // first peak of each TB 839 waveform with the published amplitudes (any time scale)
  const TB839_IP1 = { DP1: "40.07", DP2: "27.70", SU1: "12.01", SU2: "15.99" };
  const TYPES = {
    RAMP:    { label: "Linear ramp", fields: [fIp(), F("tf", "t<sub>f</sub>", "µs", "front time", 3), fth()] },
    DEXP:    { label: "Double exponential", fields: [fIp(), fT1(), fT2()] },
    HEIDLER: { label: "Heidler", fields: [fIp(), fT1(), fT2(), F("n", "n", "", "steepness exponent", 10)] },
    CIGRE:   { label: "CIGRE concave front", fields: [fI(), F("Sm", "S<sub>m</sub>", "kA/µs", "maximum steepness", 26),
               F("td30", "t<sub>d30</sub>", "µs", "front time, td30 = T30/0.6", 3.8), fth()] },
    CIGMED:  { label: "CIGRE, median S<sub>m</sub>, t<sub>d30</sub>", text: "CIGRE, median Sm and td30",
               fields: [fI(), fth()] },
    DP:      { label: "Double-peaked (TB 839)", datasets: ["DP1", "DP2"], fields: tbFields() },
    SU:      { label: "Subsequent (TB 839)", datasets: ["SU1", "SU2"], fields: tbFields() },
  };
  const typeOf = (key) => (key.startsWith("DP") ? "DP" : key.startsWith("SU") ? "SU" : key);
  const defaultKey = (type) => (TYPES[type].datasets ? TYPES[type].datasets[0] : type);

  const COLORS = ["#1f77b4", "#d62728", "#2ca02c", "#ff7f0e", "#9467bd",
                  "#8c564b", "#e377c2", "#17becf", "#7f7f7f", "#bcbd22"];
  const color = (j) => COLORS[j % COLORS.length];
  const dash = (j) => (j < COLORS.length ? undefined : [6, 3]);

  // ---------------------------------------------------------------- state
  const state = { tmax: "100", dt: "0.01", t2ref: "t0", view: "full", front: "20", waves: [] };
  const cache = new Map();
  const hidden = new Set();          // waveform numbers hidden in the plot
  let result = null, chart = null, timer = null;

  const $ = (id) => document.getElementById(id);
  const rowsEl = $("rows"), statusEl = $("status"), chartEl = $("chart"), tableEl = $("params");

  const parseNum = (s) => {
    const t = String(s).trim().replace(",", ".");
    return t === "" ? NaN : Number(t);
  };

  function newWave(type) {
    const fields = TYPES[type].fields;
    return { key: defaultKey(type), raw: fields.map((f) => String(f.def)) };
  }
  // an empty optional field (TB 839 first peak) is 0 = no scaling
  const values = (w) => {
    const fields = TYPES[typeOf(w.key)].fields;
    return w.raw.map((r, i) => (fields[i] && fields[i].optional && String(r).trim() === "" ? 0 : parseNum(r)));
  };
  const isBad = (f, v) => !(f.optional && String(v).trim() === "") && !Number.isFinite(parseNum(v));
  const inp = () => ({ tmax: parseNum(state.tmax), dt: parseNum(state.dt),
                       waves: state.waves.map((w) => ({ key: w.key, values: values(w) })) });

  // ------------------------------------------------------------ input form
  function renderRows() {
    rowsEl.innerHTML = "";
    state.waves.forEach((w, j) => rowsEl.appendChild(rowEl(w, j)));
  }

  function rowEl(w, j) {
    const type = typeOf(w.key), def = TYPES[type];
    const li = document.createElement("li");
    li.className = "row";

    const no = document.createElement("span");
    no.className = "no"; no.textContent = j + 1;
    li.appendChild(no);

    const tdiv = document.createElement("div");
    tdiv.className = "type";
    const sel = document.createElement("select");
    sel.setAttribute("aria-label", `waveform ${j + 1} type`);
    for (const [k, t] of Object.entries(TYPES)) {
      const o = document.createElement("option");
      o.value = k; o.textContent = t.text || t.label.replace(/<[^>]+>/g, "");
      if (k === type) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener("change", () => {
      state.waves[j] = newWave(sel.value);
      renderRows(); schedule();
    });
    tdiv.appendChild(sel);
    if (def.datasets) {
      const ds = document.createElement("select");
      ds.setAttribute("aria-label", `waveform ${j + 1} dataset`);
      for (const d of def.datasets) {
        const o = document.createElement("option");
        o.value = d; o.textContent = d; if (d === w.key) o.selected = true;
        ds.appendChild(o);
      }
      ds.addEventListener("change", () => { w.key = ds.value; renderRows(); schedule(); });
      tdiv.appendChild(ds);
    }
    li.appendChild(tdiv);

    const fdiv = document.createElement("div");
    fdiv.className = "fields";
    def.fields.forEach((f, i) => {
      const lab = document.createElement("label");
      lab.className = "field";
      let title = f.title;
      if (f.name === "T2") title += state.t2ref === "O1" ? ", from the virtual origin O1" : ", from t = 0";
      lab.title = title;
      const inpEl = document.createElement("input");
      inpEl.className = "num"; inpEl.inputMode = "decimal";
      inpEl.value = w.raw[i] ?? "";
      if (f.optional && TB839_IP1[w.key]) inpEl.placeholder = `${TB839_IP1[w.key]} (TB 839)`;
      if (f.optional) inpEl.classList.add("wide");
      inpEl.setAttribute("aria-label", `${f.name} (${title})${f.unit ? " in " + f.unit : ""}`);
      inpEl.classList.toggle("bad", isBad(f, inpEl.value));
      inpEl.addEventListener("input", () => {
        w.raw[i] = inpEl.value;
        inpEl.classList.toggle("bad", isBad(f, inpEl.value));
        schedule();
      });
      lab.innerHTML = f.html + " ";
      lab.appendChild(inpEl);
      if (f.unit) {
        const u = document.createElement("span");
        u.className = "unit"; u.textContent = " " + f.unit;
        lab.appendChild(u);
      }
      fdiv.appendChild(lab);
    });
    li.appendChild(fdiv);

    const del = document.createElement("button");
    del.type = "button"; del.className = "del"; del.textContent = "✕";
    del.title = "remove"; del.setAttribute("aria-label", `remove waveform ${j + 1}`);
    del.addEventListener("click", () => { state.waves.splice(j, 1); renderRows(); schedule(); });
    li.appendChild(del);

    const err = document.createElement("div");
    err.className = "err"; err.id = `err-${j}`; err.hidden = true;
    li.appendChild(err);
    return li;
  }

  function showRowErrors(res) {
    state.waves.forEach((_, j) => {
      const el = $(`err-${j}`);
      if (!el) return;
      const w = res && res.waves[j];
      el.hidden = !(w && w.error);
      el.textContent = w && w.error ? w.error : "";
    });
  }

  function showWarnings(list) {
    const el = $("warnings");
    el.hidden = !list.length;
    el.textContent = list.join(" · ");
  }

  function loadInp(text, t2ref) {
    const p = G.parseInput(text);
    showWarnings(p.warnings);
    if (Number.isFinite(p.tmax)) state.tmax = String(p.tmax);
    if (Number.isFinite(p.dt)) state.dt = String(p.dt);
    if (t2ref) state.t2ref = t2ref;
    state.waves = p.waves.map((w) => {
      const fields = TYPES[typeOf(w.key)].fields;
      return { key: w.key, raw: fields.map((f, i) => {
        if (i >= w.values.length) return TYPES[typeOf(w.key)].datasets ? String(f.def) : "";
        if (f.optional && w.values[i] === 0) return "";       // 0 = as in TB 839
        return String(w.values[i]);
      }) };
    });
    syncGlobals(); renderRows(); schedule(0);
  }

  function syncGlobals() {
    $("tmax").value = state.tmax; $("dt").value = state.dt; $("front").value = state.front;
    for (const r of document.querySelectorAll('input[name="t2ref"]')) r.checked = r.value === state.t2ref;
    for (const b of document.querySelectorAll(".seg [data-view]")) b.setAttribute("aria-selected", String(b.dataset.view === state.view));
  }

  // -------------------------------------------------------------- compute
  function schedule(delay = 300) {
    clearTimeout(timer);
    statusEl.textContent = "Computing…";
    timer = setTimeout(run, delay);
  }

  function run() {
    const t0 = performance.now();
    let res;
    try {
      if (cache.size > 80) cache.clear();
      res = G.compute(inp(), state.t2ref, cache);
    } catch (e) {
      result = null;
      statusEl.textContent = e.message;
      showRowErrors(null); drawChart(); drawTable(); setDownloads();
      return;
    }
    result = res;
    const nOk = res.waves.filter((w) => !w.error).length, nErr = res.waves.length - nOk;
    statusEl.textContent = `${nOk} waveform${nOk === 1 ? "" : "s"}` +
      (nErr ? `, ${nErr} with errors` : "") +
      ` · ${res.n + 1} time steps · ${Math.round(performance.now() - t0)} ms`;
    showRowErrors(res); drawChart(); drawTable(); setDownloads(); saveHash();
  }

  // ----------------------------------------------------------------- plot
  const MAXPTS = 20000;
  const fmt = (v, d) => (v == null || !Number.isFinite(v) ? "–" : v.toFixed(d));

  function plotData(res, ws) {
    const front = Math.max(parseNum(state.front) || 20, 1e-6);
    if (state.view === "norm") {
      const npts = 3000, x0 = -front, x1 = front / 4;
      const x = Array.from({ length: npts + 1 }, (_, k) => x0 + (x1 - x0) * k / npts);
      const ys = ws.map((w) => x.map((xx) => {
        const t = xx + w.fp.t90;
        if (t <= 0) return 0;
        const r = t / res.dt, k = Math.floor(r);
        if (k + 1 > res.n) return null;
        return (w.i[k] + (r - k) * (w.i[k + 1] - w.i[k])) / w.fp.ip1;
      }));
      return { x, ys, xl: "t − t90 (µs)", yl: "i / Ip1", yd: 4 };
    }
    const k1 = state.view === "front" ? Math.min(res.n, Math.ceil(front / res.dt)) : res.n;
    const step = Math.max(1, Math.ceil((k1 + 1) / MAXPTS));
    const idx = [];
    for (let k = 0; k <= k1; k += step) idx.push(k);
    if (idx[idx.length - 1] !== k1) idx.push(k1);
    return { x: idx.map((k) => k * res.dt), ys: ws.map((w) => idx.map((k) => w.i[k])),
             xl: "t (µs)", yl: "i (kA)", yd: 3 };
  }

  function drawChart() {
    if (chart) { chart.destroy(); chart = null; }
    chartEl.innerHTML = "";
    if (!result) return;
    const ws = result.waves.filter((w) => !w.error);
    if (!ws.length) return;
    const { x, ys, xl, yl, yd } = plotData(result, ws);
    const css = getComputedStyle(document.documentElement);
    const axis = css.getPropertyValue("--axis").trim(), grid = css.getPropertyValue("--grid").trim();
    const ax = (label) => ({ label, stroke: axis, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid, width: 1 } });
    const opts = {
      width: Math.max(chartEl.clientWidth, 280), height: 380,
      scales: { x: { time: false } },
      cursor: { drag: { x: true, y: true, uni: 30 } },
      legend: { live: true },
      series: [{ label: xl, value: (u, v) => fmt(v, 3) }].concat(ws.map((w, j) => ({
        label: `${w.no} ${w.key} ${w.values.filter(Number.isFinite).join(" ")}`,
        stroke: color(w.no - 1), dash: dash(w.no - 1), width: 1.6,
        show: !hidden.has(w.no), points: { show: false },
        value: (u, v) => fmt(v, yd),
      }))),
      axes: [ax(xl), ax(yl)],
      hooks: {
        setSeries: [(u, i) => {
          if (i == null || i < 1) return;
          const no = ws[i - 1].no;
          if (u.series[i].show) hidden.delete(no); else hidden.add(no);
        }],
      },
    };
    chart = new uPlot(opts, [x, ...ys], chartEl);
  }

  // ---------------------------------------------------------------- table
  function drawTable() {
    const cols = [["ip1", "I<sub>p1</sub>", "kA"], ["imax", "I<sub>max</sub>", "kA"], ["tp1", "t<sub>p1</sub>", "µs"],
                  ["td10", "t<sub>d10</sub>", "µs"], ["td30", "t<sub>d30</sub>", "µs"], ["tm", "t<sub>m</sub>", "µs"],
                  ["sm", "S<sub>m</sub>", "kA/µs"], ["SN", "S<sub>N</sub>", ""], ["th", "t<sub>h</sub>", "µs"]];
    let h = "<thead><tr><th>#</th><th>Waveform</th>" +
            cols.map(([, n, u]) => `<th>${n}<span class="u">${u || "&nbsp;"}</span></th>`).join("") + "</tr></thead><tbody>";
    if (result) {
      for (const w of result.waves) {
        if (w.error) continue;
        h += `<tr><td>${w.no}</td><td><span class="sw" style="background:${color(w.no - 1)}"></span>${w.key}</td>` +
             cols.map(([c]) => `<td>${fmt(w.fp[c], 4)}</td>`).join("") + "</tr>";
      }
    }
    tableEl.innerHTML = h + "</tbody>";
  }

  // ------------------------------------------------------------ downloads
  function save(name, data) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function setDownloads() {
    const has = !!(result && result.waves.some((w) => !w.error));
    for (const id of ["dl-currents", "dl-params", "dl-zip"]) $(id).disabled = !has;
  }

  // ------------------------------------------------------- link in the URL
  const b64e = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const b64d = (s) => new TextDecoder().decode(Uint8Array.from(
    atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));

  function saveHash() {
    const h = `#t2=${state.t2ref}&view=${state.view}&win=${encodeURIComponent(state.front)}` +
              `&inp=${b64e(G.serializeInput(inp()))}`;
    lastHash = h;
    try { history.replaceState(null, "", h); } catch (e) { /* file:// in some browsers */ }
  }

  function loadHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    if (!p.get("inp")) return false;
    if (["full", "front", "norm"].includes(p.get("view"))) state.view = p.get("view");
    if (p.get("win")) state.front = p.get("win");
    try {
      loadInp(b64d(p.get("inp")), p.get("t2") === "O1" ? "O1" : "t0");
      return true;
    } catch (e) {
      return false;
    }
  }

  // ---------------------------------------------------------------- wiring
  $("tmax").addEventListener("input", (e) => { state.tmax = e.target.value; schedule(); });
  $("dt").addEventListener("input", (e) => { state.dt = e.target.value; schedule(); });
  $("front").addEventListener("input", (e) => { state.front = e.target.value; drawChart(); saveHash(); });
  for (const r of document.querySelectorAll('input[name="t2ref"]')) {
    r.addEventListener("change", () => { state.t2ref = r.value; renderRows(); schedule(0); });
  }
  for (const b of document.querySelectorAll(".seg [data-view]")) {
    b.addEventListener("click", () => { state.view = b.dataset.view; syncGlobals(); drawChart(); saveHash(); });
  }
  $("btn-add").addEventListener("click", () => {
    state.waves.push(newWave("HEIDLER")); renderRows(); schedule();
  });
  $("btn-example").addEventListener("click", () => loadInp(G.EXAMPLE, "t0"));
  $("btn-link").addEventListener("click", () => {
    saveHash();
    const done = () => { statusEl.textContent = "Link copied to the clipboard."; };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(location.href).then(done, () => window.prompt("Copy this link:", location.href));
    } else {
      window.prompt("Copy this link:", location.href);
    }
  });
  $("dl-currents").addEventListener("click", () => result && save("currents.txt", G.currentsTxt(result)));
  $("dl-params").addEventListener("click", () =>
    result && save("parameters.txt", G.parametersTxt(result)));
  $("dl-zip").addEventListener("click", () => {
    if (!result) return;
    const files = result.waves.filter((w) => !w.error)
      .map((w) => ({ name: `cur_${String(w.no).padStart(2, "0")}.txt`, text: G.curTxt(result, w) }));
    save("currents.zip", LCW.zip.makeZip(files));
  });

  let rt = null;
  window.addEventListener("resize", () => {
    clearTimeout(rt);
    rt = setTimeout(() => { if (chart) chart.setSize({ width: Math.max(chartEl.clientWidth, 280), height: 380 }); }, 100);
  });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", drawChart);

  // light/dark theme: auto (system), light or dark; remembered in this browser
  function setTheme(choice, save) {
    const root = document.documentElement;
    if (choice === "light" || choice === "dark") root.setAttribute("data-theme", choice);
    else { root.removeAttribute("data-theme"); choice = "auto"; }
    for (const b of document.querySelectorAll("[data-theme-choice]")) {
      b.setAttribute("aria-pressed", String(b.dataset.themeChoice === choice));
    }
    if (save) {
      try {
        if (choice === "auto") localStorage.removeItem("lcw-theme");
        else localStorage.setItem("lcw-theme", choice);
      } catch (e) { /* storage blocked: the choice lasts until the page is closed */ }
    }
    drawChart();                       // the chart reads its colors from the theme
  }
  for (const b of document.querySelectorAll("[data-theme-choice]")) {
    b.addEventListener("click", () => setTheme(b.dataset.themeChoice, true));
  }
  setTheme(document.documentElement.getAttribute("data-theme") || "auto", false);

  // a link pasted into the address bar of an open page changes only the hash
  let lastHash = "";
  window.addEventListener("hashchange", () => {
    if (location.hash !== lastHash) { loadHash(); syncGlobals(); }
  });

  syncGlobals();
  if (!loadHash()) loadInp(G.EXAMPLE, "t0");
})();
