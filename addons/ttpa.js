/* Tampa TDWR (TTPA) as an extra radar choice, next to Tampa Bay (KTBW) in the radar list.
 * Add-on only: KTBW stays the default radar and every existing site keeps its place in the list.
 * TTPA is the airport Terminal Doppler radar near Tampa International: reflectivity + velocity,
 * ~90 km range, new scan about every minute. It keeps Tampa covered when KTBW's feed is down or behind.
 * TDWR has no hydrometeor product, so rain/snow/hail precip type comes from KTBW (same as TFLL uses KAMX). */
'use strict';
(() => {
  if (typeof RADARS === 'undefined' || RADARS.some(r => r.id === 'ttpa')) return;
  const ttpa = { id: 'ttpa', name: 'Tampa TDWR', sub: 'TTPA TDWR · Tampa Intl', lat: 27.8597, lon: -82.5181, type: 'tdwr',
    hcFrom: 'ktbw',
    note: 'Tampa airport Terminal Doppler radar: sharper close-in view and a new scan about every minute, 90 km range. ' +
      'Use it when the Tampa Bay (KTBW) radar is delayed. Precip type comes from KTBW.' };
  const i = RADARS.findIndex(r => r.id === 'ktbw');
  RADARS.splice(i >= 0 ? i + 1 : RADARS.length, 0, ttpa);
  try { renderRadarList(); drawSites(); } catch (e) { console.error(e); }
})();
