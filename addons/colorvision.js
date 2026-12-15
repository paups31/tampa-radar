/* Add-on: color vision options for red-green color blindness (protanopia, deuteranopia, protanomaly, deuteranomaly).
 *
 * How it works: the radar images come from NOAA with fixed colors, so instead of repainting each layer this add-on
 * runs the whole page through one color correction ("daltonization"). For the chosen type it works out which color
 * differences that eye loses (Machado, Oliveira & Fernandes 2009 color vision model; full strength for -opia,
 * 60 % for -omaly) and moves those differences into colors that eye can still tell apart (more blue and more
 * lightness contrast). Map, legends, 3D views and alerts all change together, so legends keep matching the map.
 * A "preview" switch shows the opposite: how the page looks to that eye without help, for people checking it.
 * The choice is remembered on this device and used on every WeatherBoy page.
 *   window.WBColorVision.set(mode, { strength, preview })   mode: 'normal'|'protanopia'|'deuteranopia'|'protanomaly'|'deuteranomaly'
 *   window.WBColorVision.get()
 * Uses only the DOM; does not change the base app. */
'use strict';
(() => {
  const KEY = 'wb.colorvision';
  const MODES = [
    ['normal', 'Standard', 'No change'],
    ['protanopia', 'Protanopia', 'No red cones: reds look dark, red and green look alike'],
    ['deuteranopia', 'Deuteranopia', 'No green cones: red, orange and green look alike'],
    ['protanomaly', 'Protanomaly', 'Weak red cones: reds look dull and darker'],
    ['deuteranomaly', 'Deuteranomaly', 'Weak green cones (most common): greens and reds are hard to tell apart'],
  ];
  // How each eye sees linear RGB (Machado et al. 2009). -opia: severity 1.0, -omaly: severity 0.6.
  const SIM = {
    protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
    deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.011820, 0.042940, 0.968881],
    protanomaly: [0.385450, 0.769005, -0.154455, 0.100526, 0.829802, 0.069673, -0.007442, -0.022190, 1.029632],
    deuteranomaly: [0.498864, 0.674741, -0.173604, 0.205199, 0.754872, 0.039929, -0.011131, 0.030969, 0.980162],
  };
  // Where the lost red-green difference goes: into green/lightness and into blue (Fidaner et al. daltonization).
  const SHIFT = [0, 0, 0, 0.7, 1, 0, 0.7, 0, 1];

  let st = { mode: 'normal', strength: 100, preview: false };
  try { st = { ...st, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { /* ignore */ }
  if (!SIM[st.mode]) st.mode = 'normal';

  const mul = (a, b) => { const r = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]); return r; };
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  function matrix() {
    const S = SIM[st.mode];
    if (st.preview) return S;                                   // simulate the eye
    const k = Math.max(0, Math.min(1.5, st.strength / 100));
    const err = I.map((v, i) => v - S[i]);                      // what this eye cannot see
    const fix = mul(SHIFT, err);
    return I.map((v, i) => v + k * fix[i]);                      // c + k * SHIFT * (c - S c)
  }

  const NS = 'http://www.w3.org/2000/svg';
  let svg, cm;
  function ensureFilter() {
    if (svg) return;
    svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    const f = document.createElementNS(NS, 'filter');
    f.id = 'wb-cvd';
    f.setAttribute('color-interpolation-filters', 'linearRGB');   // the model works on linear light
    cm = document.createElementNS(NS, 'feColorMatrix');
    cm.setAttribute('type', 'matrix');
    f.appendChild(cm); svg.appendChild(f);
    (document.body || document.documentElement).appendChild(svg);
  }
  function apply() {
    const on = st.mode !== 'normal';
    if (on) {
      ensureFilter();
      const m = matrix();
      const row = i => `${m[i * 3].toFixed(5)} ${m[i * 3 + 1].toFixed(5)} ${m[i * 3 + 2].toFixed(5)} 0 0`;
      cm.setAttribute('values', `${row(0)} ${row(1)} ${row(2)} 0 0 0 1 0`);
    }
    document.documentElement.classList.toggle('wb-cvd', on);
    document.documentElement.dataset.cvd = on ? st.mode : '';
    syncUI();
    window.dispatchEvent(new CustomEvent('wb-colorvision', { detail: { ...st } }));
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* ignore */ } }
  function set(mode, opts = {}) {
    if (mode && (SIM[mode] || mode === 'normal')) st.mode = mode;
    if (opts.strength != null) st.strength = +opts.strength;
    if (opts.preview != null) st.preview = !!opts.preview;
    save(); apply();
  }

  const css = document.createElement('style');
  css.textContent = `
    html.wb-cvd { filter: url(#wb-cvd); }
    .wb-cv h2 { display:flex; align-items:center; gap:8px; }
    .wb-cv .seg { margin-bottom:8px; }
    .wb-cv .seg button { font-size:12.5px; padding:6px 9px; }
    .wb-cv-desc { font-size:12px; color:var(--muted, #9aa7b8); margin:0 0 8px; min-height:1em; }
    .wb-cv-row { display:flex; align-items:center; gap:10px; font-size:13px; margin:6px 0; }
    .wb-cv-row input[type=range] { flex:1; }
    .wb-cv-row b { min-width:38px; text-align:right; font-weight:600; }
    .wb-cv-off { opacity:.45; pointer-events:none; }
    .wb-cv-swatch { display:flex; height:12px; border-radius:6px; overflow:hidden; margin:4px 0 2px; }
    .wb-cv-swatch i { flex:1; }
    .wb-cv-note { font-size:11.5px; color:var(--muted, #9aa7b8); margin:6px 0 0; line-height:1.35; }
  `;
  document.head.appendChild(css);

  let ui;
  function buildUI() {
    const panel = document.getElementById('panel');
    if (!panel || ui) return;
    ui = document.createElement('section');
    ui.className = 'wb-cv';
    ui.id = 'colorVisionSec';
    // radar reflectivity colors, light rain to hail, so the change can be judged at a glance
    const ramp = ['#04e9e7', '#019ff4', '#0300f4', '#02fd02', '#01c501', '#008e00', '#fdf802', '#e5bc00', '#fd9500', '#fd0000', '#d40000', '#bc0000', '#f800fd', '#9854c6'];
    ui.innerHTML = `
      <h2>Color vision <span class="pill" id="cvPill">standard</span></h2>
      <div class="seg" role="group" aria-label="Color vision">${MODES.map(([id, name]) => `<button type="button" data-cv="${id}">${name}</button>`).join('')}</div>
      <p class="wb-cv-desc" id="cvDesc"></p>
      <div class="wb-cv-swatch" title="Radar colors, light rain to hail">${ramp.map(c => `<i style="background:${c}"></i>`).join('')}</div>
      <div class="wb-cv-row" id="cvStrRow"><span>Strength</span><input type="range" id="cvStr" min="25" max="150" step="5" aria-label="Correction strength"><b id="cvStrVal"></b></div>
      <label class="wb-cv-row" id="cvPrevRow"><input type="checkbox" id="cvPrev"> <span>Preview how this type sees the page (no correction)</span></label>
      <p class="wb-cv-note">Recolors the radar, legends, 3D views and alerts together so red, orange and green areas stand apart. Applies to every WeatherBoy page on this device.</p>`;
    const anchor = panel.querySelector('.wb-units-panel') || panel.querySelector('.brand');
    const firstSec = panel.querySelector('section');
    if (firstSec) firstSec.before(ui); else if (anchor) anchor.after(ui); else panel.prepend(ui);
    ui.querySelectorAll('[data-cv]').forEach(b => b.addEventListener('click', () => set(b.dataset.cv)));
    ui.querySelector('#cvStr').addEventListener('input', e => set(null, { strength: e.target.value }));
    ui.querySelector('#cvPrev').addEventListener('change', e => set(null, { preview: e.target.checked }));
    syncUI();
  }
  function syncUI() {
    if (!ui) return;
    const m = MODES.find(x => x[0] === st.mode);
    ui.querySelectorAll('[data-cv]').forEach(b => { const on = b.dataset.cv === st.mode; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
    ui.querySelector('#cvPill').textContent = st.mode === 'normal' ? 'standard' : st.preview ? 'preview' : m[1].toLowerCase();
    ui.querySelector('#cvDesc').textContent = st.mode === 'normal' ? 'Pick a type to make the radar colors easier to tell apart.' : m[2] + '.';
    const off = st.mode === 'normal';
    ui.querySelector('#cvStrRow').classList.toggle('wb-cv-off', off || st.preview);
    ui.querySelector('#cvPrevRow').classList.toggle('wb-cv-off', off);
    ui.querySelector('#cvStr').value = st.strength;
    ui.querySelector('#cvStrVal').textContent = st.strength + '%';
    ui.querySelector('#cvPrev').checked = st.preview;
  }

  // other WeatherBoy tabs follow a change made here
  window.addEventListener('storage', e => {
    if (e.key !== KEY) return;
    try { st = { ...st, ...JSON.parse(e.newValue || '{}') }; } catch { /* ignore */ }
    apply();
  });

  window.WBColorVision = { set, get: () => ({ ...st }), modes: MODES.map(m => m[0]) };
  const start = () => { buildUI(); apply(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
