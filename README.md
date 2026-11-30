# Lightning current waveforms — web app

A static web page that generates lightning current waveforms in the browser:
linear ramp, double exponential, Heidler, CIGRE concave front (and CIGRE
median), CIGRE TB 839 double-peaked and subsequent strokes. Nothing is sent
to a server; there is no build step and no dependency besides the bundled
uPlot chart library.

**Open the app: https://todorovski-m.github.io/lcw-generator/**

## Use

Use it online at the link above, or locally: open `index.html` in a browser
(double-click works, also offline), or serve the folder with any static web
server, e.g. `python3 -m http.server` in this folder and open
http://localhost:8000.

- One row per waveform: choose the type and enter its parameters
  (units kA, µs, kA/µs). Rows that cannot be computed show the reason.
- tmax, Δt and the T2 reference (t = 0, or the virtual origin O1 of
  IEC 62305-1; applies to Heidler and double exponential) are global.
- Plot: full waveforms, fronts (0 – window), or fronts normalized to the
  first peak and aligned at t90. Drag to zoom, double-click to reset, click
  a legend entry to hide a curve.
- Front parameters table: Ip1, Imax, tp1, td10, td30, tm, Sm, SN and th,
  measured numerically on each waveform.
- Downloads: `currents.txt` (all waveforms in columns), `parameters.txt`
  (the table) and all `cur_XX.txt` (one file per waveform, zip).
- "Copy link" puts the whole input, the T2 reference and the plot view in
  the URL, to share a set of waveforms.
- Theme: Auto (follows the system), Light or Dark, top right; the choice is
  remembered in the browser (localStorage), not in the link.

## Layout

```
index.html         page
css/style.css      styles (light and dark)
js/waveforms.js    the waveforms, the Heidler and double-exponential fits,
                   and the measurement of front parameters
js/files.js        input text (used in the link), computation of an input,
                   currents.txt / cur_XX.txt / parameters.txt
js/zip.js          minimal zip writer for the cur_XX.txt download
js/app.js          user interface
vendor/            uPlot 1.6.30 (MIT license, see uPlot.LICENSE)
test/              tests (Node.js) and reference data
```

The scripts are classic `<script>` files (no modules), so the page also
works from `file://`. Each defines a part of the global `LCW` object; the
tests load the same files in Node.

## Fits

The Heidler and double-exponential constants are fitted to T1 = T10/0.8 and
T2 by Newton's method in the two time constants: for given time constants
the peak, the 10 % and 90 % instants on the front and the half value are
found by bisection. The 10/90 % levels can only be found on the front, so
no "solution" with levels on the tail is possible. If T2 is too short for
T1 (and n), there is no waveform and the row says so.

## Tests

```
node test/run_tests.mjs
```

1. 350 Heidler (n = 2…30) and 70 double-exponential fits (T1 = 0.2…10 µs,
   T2 = 20…350 µs, both T2 references) are checked against their definition
   (unit peak at tm, 10 %/90 % levels, T90 − T10 = 0.8 T1, half value after
   the peak, rising front) and against an independent Python implementation
   (`test/fits_reference.json`): equal to 1e-13 where both have a solution.
2. The example (the "Load example" waveforms, `test/reference/example_input.txt`):
   `currents.txt` and `parameters.txt` compared with the reference results in
   `test/reference/`; differences ≤ 3.4e-4 kA (Heidler n = 10, the reference
   fits on a time grid) and ≤ 1e-4 in `parameters.txt`.
3. Input text round trip.

## Deployment

Any static hosting works (GitHub Pages, Netlify, ...): publish this folder
as the site root. There is no build step.

## License

MIT (see `LICENSE`). The bundled uPlot is also MIT licensed
(`vendor/uPlot.LICENSE`).
