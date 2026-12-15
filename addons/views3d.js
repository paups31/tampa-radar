/* Add-on: one "3D views" section in the radar panel that holds every 3-dimensional option:
 *   - 3D rainfall bars      (addons/rain3d.js, section #rain3dSec, moved in whole)
 *   - 3D storm clouds       (addons/storm3d.js, section #storm3dSec, moved in whole)
 *   - 3D wind vectors       (addons/windshear.js) - that add-on looks its checkbox up inside its own Wind shear
 *     section, so the original stays there (hidden) and this section shows a linked copy kept in step with it.
 * Owner request 2026-12-14: put the 3D cloud option with 3D rainfall and gather all 3D options in one section.
 * Runs after the add-ons it gathers; changes nothing inside them. */
'use strict';
(() => {
  const rain = document.getElementById('rain3dSec');
  const clouds = document.getElementById('storm3dSec');
  const wsVec = document.getElementById('wsVec');
  if (!rain && !clouds && !wsVec) return;

  const sec = document.createElement('section');
  sec.id = 'views3dSec';
  sec.innerHTML = `<h2>3D views <span id="v3Pill" class="pill">off</span></h2>
    <div class="muted small v3-intro">Tilted 3D maps. Right-drag (or Ctrl + drag, or two fingers on a phone) to tilt and turn.</div>`;
  (rain || clouds || wsVec.closest('section')).before(sec);
  if (rain) sec.appendChild(rain);
  if (clouds) sec.appendChild(clouds);

  // 3D wind vectors: linked copy of the Wind shear section's checkbox.
  let proxy = null;
  if (wsVec) {
    const box = document.createElement('section');
    box.id = 'wind3dSec';
    box.innerHTML = `<h2>3D wind vectors</h2>
      <div class="checks"><label><input type="checkbox" id="v3Wind"> <span class="sw v3-wsw"></span>Wind arrows at 5 heights (opens the 3D rainfall view)</label></div>
      <div class="muted small">Model winds from the surface to ~30,000 ft: shows how the wind turns and speeds up with height.</div>`;
    sec.appendChild(box);
    proxy = box.querySelector('#v3Wind');
    const orig = wsVec.closest('label');
    if (orig) orig.hidden = true;
    proxy.addEventListener('change', () => { if (wsVec.checked !== proxy.checked) wsVec.click(); });
  }

  // Pill: which 3D views are on.
  const pill = sec.querySelector('#v3Pill');
  function sync() {
    if (proxy && proxy.checked !== wsVec.checked) proxy.checked = wsVec.checked;
    const on = [document.getElementById('r3On')?.checked && 'rain', document.getElementById('s3On')?.checked && 'clouds', wsVec?.checked && 'wind'].filter(Boolean);
    const txt = on.length ? on.join(' + ') : 'off';
    if (pill.textContent !== txt) pill.textContent = txt;
  }
  sec.addEventListener('change', () => setTimeout(sync, 0));
  wsVec?.addEventListener('change', sync);
  setInterval(sync, 700);        // other buttons (e.g. "Wind vectors" inside the 3D view, Esc) change these too
  sync();

  // Links from the home page (?show=rain3d / wind3d) should land on this section.
  const show = new URLSearchParams(location.search).get('show');
  if (show === 'rain3d' || show === 'wind3d') setTimeout(() => sec.scrollIntoView({ block: 'center', behavior: 'smooth' }), 700);
})();
