// Quantile Rainbow tab: the RAQQR quantile bands of the SDCA app, over the whole
// history and extended to the end of 2030 (an extrapolation of the fitted curves),
// with the optional quantum-discount layer of the "BTC AQM + Quantum Discount v2"
// TradingView script. The SDCA model itself keeps the raw fan, as in the app.
import * as C from './core.js';
import { $, $$, TOUCH, GRID, BORDER, TIP, fitAxis, logTick, xTicks, store } from './ui.js';

let ctx, chart = null, labels = [], raw = [], disc = [], mult = [], dAt = [], hist = 0, total = 0, live = null;
const END = '2030-12-31';
const YEAR_ENDS = ['2026-12-31', '2027-12-31', '2028-12-31', '2029-12-31', '2030-12-31'];
const LEVEL_NAMES = ['Q1 rail', 'Q10', 'Q25', 'Median (Q50)', 'Q75', 'Q95', 'Q99 rail'];
const IDX = { median: 7, price: 9 };          // dataset indices used by the tooltip
const Q = () => C.quantumSettings(store.get('quantum', {}));
const pct = v => (v * 100).toFixed(1) + '%';

export default {
  init(c) { ctx = c; wire(); build(); },
  update(c) { ctx = c; },               // the rainbow only depends on price
  show() { chart && chart.resize(); },
  live(price) {
    live = price;
    if (!chart) return;                  // not opened yet: picked up by build()
    chart.data.datasets.at(-1).data = livePoint(); chart.update('none'); stats();
  },
};

// ── settings (same inputs as the script) ──
const FIELDS = [
  ['method', 'select', 'Method', [['refined', 'Refined (recommended)'], ['edwards', 'Edwards (as published)']]],
  ['timeline', 'select', 'Q-Day timeline', Object.entries(C.QUANTUM.TIMELINES)],
  ['custShift', 'number', 'Custom: shift central curve (years, + = later)', 0.5],
  ['uMin', 'number', 'Upgrade + migration: min (years)', 0.5],
  ['uMax', 'number', 'Upgrade + migration: max (years)', 0.5],
  ['started', 'check', 'Upgrade clock has started'],
  ['startDate', 'date', 'Upgrade start date'],
  ['cond', 'check', "Condition on 'no Q-Day yet'"],
  ['pFast', 'number', 'P(first CRQC is fast-clock) %', 5],
  ['lgdFast', 'number', 'LGD if fast-clock first (%)', 5],
  ['lgdSlow', 'number', 'LGD if slow-clock first (%)', 5],
  ['frozen', 'check', 'Dormant exposed coins get frozen (BIP-361-style)'],
  ['res', 'number', 'Residual if not frozen (%)', 1],
  ['resFrozen', 'number', 'Residual if frozen (%)', 1],
  ['applyHist', 'check', 'Apply discount to historical bars'],
];
const CHIPS = [['on', 'qOn'], ['showRaw', 'qRaw'], ['showScen', 'qScen'], ['showDisloc', 'qDisloc']];

function save(patch) { store.set('quantum', { ...Q(), ...patch }); }
function wire() {
  $$('#rbRange button').forEach(b => b.addEventListener('click', () => {
    $$('#rbRange button').forEach(x => x.classList.toggle('on', x === b));
    const r = b.dataset.r, x = chart.options.scales.x;
    const at = d => Math.max(0, labels.indexOf(d));
    if (r === 'all') { x.min = undefined; x.max = undefined; }
    else if (r === 'hist') { x.min = 0; x.max = hist - 1; }
    else if (r === 'now') { x.min = Math.max(0, hist - 1 - 730); x.max = Math.min(total - 1, hist - 1 + 730); }
    else { x.min = at(r + '-01-01'); x.max = undefined; }
    chart.update('none');
  }));
  const s = Q();
  $('#qFields').innerHTML = FIELDS.map(([k, type, label, opt]) => {
    if (type === 'check') return `<label class="check qcheck"><input type="checkbox" data-q="${k}"${s[k] ? ' checked' : ''}>${label.toUpperCase()}</label>`;
    if (type === 'select') return `<label class="field">${label}<select data-q="${k}">${opt.map(([v, n]) => `<option value="${v}"${s[k] === v ? ' selected' : ''}>${n}</option>`).join('')}</select></label>`;
    return `<label class="field">${label}<input data-q="${k}" type="${type}" ${type === 'number' ? `step="${opt}"` : ''} value="${s[k]}"></label>`;
  }).join('');
  let timer = 0;
  $('#qFields').addEventListener('input', e => {
    const el = e.target, k = el.dataset.q; if (!k) return;
    const v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (isFinite(+el.value) && el.value !== '' ? +el.value : C.QUANTUM.DEFAULTS[k]) : el.value;
    if (el.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
    save({ [k]: v });
    clearTimeout(timer); timer = setTimeout(rebuild, 150);
  });
  for (const [k, id] of CHIPS) {
    const el = $('#' + id); el.checked = !!s[k];
    el.onchange = () => { save({ [k]: el.checked }); rebuild(); };
  }
  $('#qReset').onclick = () => { store.set('quantum', {}); wireReset(); rebuild(); };
}
function wireReset() {
  const s = Q();
  $$('#qFields [data-q]').forEach(el => { const k = el.dataset.q; if (el.type === 'checkbox') el.checked = !!s[k]; else el.value = s[k]; });
  for (const [k, id] of CHIPS) $('#' + id).checked = !!s[k];
}
function rebuild() {
  const x = chart && chart.options.scales.x, keep = x ? [x.min, x.max] : null;
  build();
  if (keep) { chart.options.scales.x.min = keep[0]; chart.options.scales.x.max = keep[1]; chart.update('none'); }
  ctx.quantumChanged();   // the SDCA + quantum signal and the header use these settings
}

function livePoint() {
  const out = new Array(total).fill(null);
  if (live) {
    const i = labels.indexOf(C.isoOf(Date.now() - Date.now() % 86400000));
    if (i >= 0) out[i] = live;
  }
  return out;
}

function build() {
  const D = ctx.D, s = Q();
  hist = D.dates.length;
  labels = D.dates.slice();
  for (let ms = C.msOf(D.dates[hist - 1]) + 86400000; ms <= C.msOf(END); ms += 86400000) labels.push(C.isoOf(ms));
  total = labels.length;
  raw = Array.from({ length: 7 }, () => new Array(total));
  disc = Array.from({ length: 7 }, () => new Array(total));
  mult = new Array(total).fill(1); dAt = new Array(total).fill(0);
  const fast = new Array(total).fill(null), slow = new Array(total).fill(null);
  labels.forEach((d, i) => {
    const ms = C.msOf(d), lv = C.raqqrLevels(ms);
    if (s.on) {
      const t = C.yearsOf(ms), main = C.quantumMain(t, s), applies = i >= hist || s.applyHist;
      dAt[i] = main.D;
      mult[i] = applies ? C.quantumMult(main.D) : 1;     // the script's projection always applies D
      if (s.showScen && applies && t >= 2025) {
        fast[i] = lv[3] * C.quantumMult(C.quantumFast(t, s).D);
        slow[i] = lv[3] * C.quantumMult(C.quantumSlow(t, s).D);
      }
    }
    lv.forEach((v, k) => { raw[k][i] = v; disc[k][i] = v * mult[i]; });
  });
  const price = labels.map((_, i) => i < hist ? D.price[i] : null);
  const shifted = mult.some(m => m < 0.9995);

  // 0-6: bands (fill to the previous level), 7: median, 8-9: price, then overlays, live last.
  // Chart.js paints higher `order` first: bands at the bottom, price on top.
  const ds = [{ label: 'Q1 rail', data: disc[0], borderColor: '#5fb8ff', borderWidth: 1.2, pointRadius: 0, fill: false, order: 10 }];
  for (let k = 1; k < 7; k++) {
    ds.push({ label: LEVEL_NAMES[k], data: disc[k], backgroundColor: C.RAINBOW_BANDS[k - 1].color, fill: '-1', pointRadius: 0, order: 10,
      borderColor: k === 6 ? '#ff5c61' : 'transparent', borderWidth: k === 6 ? 1.2 : 0 });
  }
  ds.push({ label: 'Median', data: disc[3], borderColor: '#ffffff', borderWidth: 2, pointRadius: 0, fill: false, order: 3 });
  ds.push({ label: 'outline', data: price, borderColor: '#000000', borderWidth: 4.5, pointRadius: 0, fill: false, order: 2 });
  ds.push({ label: 'BTC price', data: price, borderColor: '#ffffff', borderWidth: 2.2, pointRadius: 0, fill: false, order: 1 });
  if (s.on && s.showRaw && shifted) {
    raw.forEach((l, k) => ds.push({ label: 'raw ' + LEVEL_NAMES[k], data: l, pointRadius: 0, fill: false, order: 6,
      borderColor: k === 3 ? 'rgba(255,255,255,0.45)' : 'rgba(200,212,232,0.22)', borderWidth: k === 3 ? 1.6 : 1, borderDash: k === 3 ? [2, 3] : [] }));
  }
  if (s.on && s.showScen) {
    ds.push({ label: 'Median, fast scenario', data: fast, borderColor: '#ff6e6b', borderWidth: 1.8, borderDash: [6, 4], pointRadius: 0, fill: false, order: 4 });
    ds.push({ label: 'Median, slow scenario', data: slow, borderColor: '#64b5f6', borderWidth: 1.8, borderDash: [6, 4], pointRadius: 0, fill: false, order: 4 });
  }
  if (s.showDisloc) {
    C.QUANTUM.DISLOCATIONS.forEach(([n, x], j) => ds.push({ label: `Q1 −${(x * 100).toFixed(1)}% (${n})`, data: disc[0].map(v => v * (1 - x)),
      borderColor: `rgba(255,${150 - j * 30},40,${0.8 - j * 0.15})`, borderWidth: 1, borderDash: [2, 2], pointRadius: 0, fill: false, order: 5 }));
  }
  ds.push({ label: 'Live', data: livePoint(), borderColor: '#facc15', backgroundColor: '#facc15', pointRadius: 5, pointHoverRadius: 6, showLine: false, order: 0 });

  const projection = { id: 'proj', beforeDatasetsDraw(ch) {
    const { ctx: g, chartArea: { top, bottom, right, left }, scales: { x } } = ch;
    const x0 = x.getPixelForValue(hist - 1);
    if (x0 >= right) return;
    g.save(); g.fillStyle = 'rgba(255,255,255,0.035)'; g.fillRect(Math.max(x0, left), top, right - Math.max(x0, left), bottom - top);
    g.strokeStyle = 'rgba(255,255,255,0.25)'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x0, top); g.lineTo(x0, bottom); g.stroke();
    g.setLineDash([]); g.fillStyle = 'rgba(220,228,245,0.55)'; g.font = "8px 'Space Mono',monospace"; g.fillText('MODEL PROJECTION →', x0 + 6, top + 12);
    g.restore();
  } };

  chart && chart.destroy();
  chart = new Chart($('#rbChart'), { type: 'line', plugins: [projection], data: { labels, datasets: ds },
    options: { responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
      plugins: { legend: { display: false },
        zoom: { limits: { x: { min: 0, max: total - 1, minRange: 30 } },
          zoom: { wheel: { enabled: true, modifierKey: 'ctrl' }, pinch: { enabled: true }, drag: { enabled: !TOUCH, backgroundColor: 'rgba(0,212,255,0.08)' }, mode: 'x',
            onZoomComplete: () => $$('#rbRange button').forEach(b => b.classList.remove('on')) },
          pan: { enabled: true, mode: 'x', modifierKey: TOUCH ? null : 'shift' } },
        tooltip: { ...TIP, filter: i => i.datasetIndex === IDX.median, callbacks: {
          title: i => i[0].label + (i[0].dataIndex >= hist ? '  (projection)' : ''),
          label: i => {
            const k = i.dataIndex, p = price[k] ?? (i.chart.data.datasets.at(-1).data[k]), out = [];
            if (p) {
              const ms = C.msOf(labels[k]), band = C.rainbowBand(ms, p / mult[k]);
              out.push('  BTC:      ' + C.fmtUsd(p), '  Band:     ' + band.name + (mult[k] < 1 ? ' (discounted fan)' : ''),
                '  EQM risk: ' + C.raqqrRisk(ms, p / mult[k]).toFixed(1) + '%');
            }
            out.push('  Q99 rail: ' + C.fmtUsd(disc[6][k]), '  Median:   ' + C.fmtUsd(disc[3][k]), '  Q1 rail:  ' + C.fmtUsd(disc[0][k]));
            if (mult[k] < 1) out.push('  Quantum discount ' + pct(dAt[k]) + ' · raw median ' + C.fmtUsd(raw[3][k]));
            return out;
          },
          labelColor: () => ({ borderColor: 'transparent', backgroundColor: '#ffffff' }) } } },
      scales: { x: { grid: GRID, border: BORDER, ticks: xTicks(labels) },
        y: { type: 'logarithmic', position: 'right', grid: GRID, border: BORDER, afterFit: fitAxis, ticks: { color: '#4a5a78', callback: logTick } } } } });
  chart.canvas.style.touchAction = 'pan-y';
  chart.canvas.ondblclick = () => $('#rbRange button[data-r="all"]').click();
  $('#rbLegend').innerHTML = C.RAINBOW_BANDS.map(b => `<div class="li"><div class="ld" style="background:${b.solid}"></div>${b.range} · ${b.name}</div>`).join('')
    + '<div class="li"><div class="ld" style="background:#fff"></div>Median</div><div class="li"><div class="ld" style="background:#facc15"></div>Live price</div>'
    + (s.on && s.showScen ? '<div class="li"><div class="ld" style="background:#ef5350"></div>Fast scenario</div><div class="li"><div class="ld" style="background:#42a5f5"></div>Slow scenario</div>' : '')
    + (s.on && s.showRaw && shifted ? '<div class="li"><div class="ld" style="background:rgba(200,212,232,.5)"></div>Raw fan</div>' : '');
  $('#rbTitle').textContent = s.on ? `QUANTILE RAINBOW · QUANTUM-DISCOUNTED (D = ${pct(dAt[hist - 1])} TODAY)` : 'QUANTILE RAINBOW · RAW FAN';
  table(s);
  stats();
  quantum(s);
}

function stats() {
  const D = ctx.D, s = Q(), i = hist - 1, d = D.dates[i], ms = C.msOf(d), p = D.price[i], m = mult[i];
  const lv = disc.map(l => l[i]), rawLv = raw.map(l => l[i]);
  const band = C.rainbowBand(ms, p / m), pos = C.raqqrPosition(ms, p);
  const tile = (l, v, sub, color) => `<div class="tile"><div class="tl">${l}</div><div class="tv" style="${color ? 'color:' + color : ''}">${v}</div><div class="ts">${sub}</div></div>`;
  const on = s.on && m < 1;
  let liveTile = '';
  if (live) {
    // today's bar is a historical bar for the script: discounted only with "apply to historical bars"
    const lms = Date.now(), lm = s.on && s.applyHist ? C.quantumMult(C.quantumMain(C.yearsOf(lms), s).D) : 1, lb = C.rainbowBand(lms, live / lm);
    liveTile = tile('Live price', C.fmtUsd(live), `${lb.name} · EQM risk ${C.raqqrRisk(lms, live / lm).toFixed(1)}%${on ? ' (disc.)' : ''}`, '#facc15');
  }
  const below = (v, ref) => v < ref ? ((1 - v / ref) * 100).toFixed(1) + '% below it' : ((v / ref - 1) * 100).toFixed(1) + '% above it';
  $('#rbStats').innerHTML = tile(`Close ${d}`, C.fmtUsd(p), band.name + (on ? ' · discounted fan' : ''), band.solid || (band.idx < 0 ? '#5fb8ff' : '#ff5c61'))
    + tile('EQM risk' + (on ? ' (disc. fan)' : ' (app scale)'), C.raqqrRisk(ms, p / m).toFixed(1) + '%', on ? 'raw fan: ' + C.raqqrRisk(ms, p).toFixed(1) + '%' : 'Log-position between the quantiles, 1–99')
    + tile('Q1 rail' + (on ? ' (disc.)' : ''), C.fmtUsd(lv[0]), 'Price is ' + below(p, lv[0]) + (on ? ' · raw ' + C.fmtUsd(rawLv[0]) : ''), '#5fb8ff')
    + tile('vs median', C.fmtSigned((p / lv[3] - 1) * 100, 1) + '%', 'Median ' + C.fmtUsd(lv[3]) + (on ? ' (raw ' + C.fmtUsd(rawLv[3]) + ')' : ''))
    + tile('SDCA price pillar', C.fmtSigned(-pos), 'On the raw fan, as in the app (+ = cheap)', C.zColor(pos))
    + liveTile;
}

// ── the script's info table ──
function quantum(s) {
  const D = ctx.D, i = hist - 1, ms = C.msOf(D.dates[i]), p = D.price[i], q = C.quantumInfo(ms, p, s);
  const ed = s.method === 'edwards', clock = s.started && !ed ? (q.uRem > 0 ? ' (in progress)' : ' (complete)') : ' (not started)';
  const dCol = q.D < 0.15 ? '#5aae61' : q.D < 0.40 ? '#ffa726' : '#ef5350';
  const rCol = q.runway == null ? '' : q.runway < 0 ? '#ef5350' : q.runway < 1 ? '#ffa726' : '#5aae61';
  const tl = s.timeline === 'custom' ? `Central ${C.fmtSigned(s.custShift, 1)}y` : { central: 'Central Dec-26', fast: 'Fast (Edwards)', slow: 'Slow (GRI)' }[s.timeline];
  const mm = d => C.fmtUsd(q.raw[3] * C.quantumMult(d));
  const rows = [
    ['Model', (ed ? 'Edwards' : 'Refined') + ' · ' + tl],
    ['Discount now (D)', s.on ? pct(q.D) : 'off', dCol],
    ['P(Q-Day before upgrade)', pct(q.p)],
    ['LGD / Residual', ed ? '100% / 0%' : pct(q.lgd) + ' / ' + pct(q.res)],
    ['Median Q-Day (given none yet)', q.medianQday == null ? 'beyond 60y' : new Date(C.msOfYears(q.medianQday)).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })],
    ['Upgrade time remaining', q.uRem.toFixed(1) + ' y' + clock],
    ['Secure runway', q.runway == null ? 'n/a' : C.fmtSigned(q.runway, 1) + ' y' + (q.runway < 0 ? '  INSIDE HORIZON' : ''), rCol],
    ['D in +1y / +2y / +3y', q.next.map(pct).join(' / ')],
    ['D scenarios: slow / fast', pct(q.slow.D) + ' / ' + pct(q.fast.D)],
    ['Median raw → discounted', C.fmtUsd(q.raw[3]) + ' → ' + C.fmtUsd(q.raw[3] * q.mult)],
    ['Median slow / fast', mm(q.slow.D) + ' / ' + mm(q.fast.D)],
    [`Price position (${s.on ? 'disc.' : 'raw'} fan)`, q.position],
    ['Dislocation below Q1 (close)', ((p / q.disc[0] - 1) * 100).toFixed(1) + '% · raw fan ' + ((p / q.raw[0] - 1) * 100).toFixed(1) + '%'],
    ['Inputs as of', '2 Dec 2026 research (script v2)'],
  ];
  $('#qTable').innerHTML = rows.map(([k, v, c]) => `<tr><td>${k}</td><td${c ? ` style="color:${c}"` : ''}>${v}</td></tr>`).join('');
}

function table(s) {
  const D = ctx.D, cols = [D.dates[hist - 1], ...YEAR_ENDS];
  const cell = d => {
    const ms = C.msOf(d), lv = C.raqqrLevels(ms), m = s.on ? C.quantumMult(C.quantumMain(C.yearsOf(ms), s).D) : 1;
    const applied = s.on && (d > D.dates[hist - 1] || s.applyHist);
    return lv.map(v => applied ? `${C.fmtUsd(v * m)}<br><span style="color:#3a4a68">raw ${C.fmtUsd(v)}</span>` : C.fmtUsd(v));
  };
  const lv = cols.map(cell);
  const head = `<tr><th>Level${s.on ? ' (quantum-discounted)' : ''}</th>${cols.map((d, j) => `<th>${j ? d.slice(0, 4) + ' end' : 'Today (' + d + ')'}</th>`).join('')}</tr>`;
  const rows = LEVEL_NAMES.map((n, k) => `<tr${k === 3 ? ' class="hl"' : ''}><td>${n}${k < 6 ? `<span class="badge" style="color:${C.RAINBOW_BANDS[k].solid};border-color:${C.RAINBOW_BANDS[k].solid}">→ ${C.RAINBOW_BANDS[k].name}</span>` : ''}</td>${lv.map(l => `<td>${l[k]}</td>`).join('')}</tr>`).join('');
  $('#rbTable').innerHTML = head + rows;
}
