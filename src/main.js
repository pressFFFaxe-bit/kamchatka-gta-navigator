import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { registerSW } from 'virtual:pwa-register';
import './style.css';
import { createGtaSaStyle } from './mapStyle.js';
import { fetchDrivingRoute, reverseGeocode } from './api.js';
import { getPoiCategoryMeta, registerGtaPoiBlips } from './poiBlips.js';
import { findDistrictAt } from './districts.js';
import {
  downloadPetropavlovskOfflineMap,
  isOfflineMapCached
} from './offlineCache.js';
import { findOfflineRoadRoute, loadRoadGraph } from './offlineRouter.js';
import { loadOfflinePlaces, searchOfflinePlaces } from './offlineSearch.js';
import {
  computeTurnGuidance,
  extractRouteManeuvers,
  formatTurnDistance,
  getManeuverSvg
} from './turnByTurn.js';
import {
  addSavedPlace,
  loadSavedPlaces,
  removeSavedPlace,
  SAVED_ICON_META,
  savedPlacesToGeoJson
} from './savedPlaces.js';
import {
  isSoundEnabled,
  playArrivalSound,
  playTargetSetSound,
  playTurnAlertSound,
  playUiTickSound,
  setSoundEnabled
} from './soundFx.js';

registerSW({ immediate: true });

const DEFAULT_CENTER = [158.64, 53.02]; // lon, lat
const START_ZOOM = 14.2;
const START_PITCH = 52;
const START_BEARING = 0;
const OFF_ROUTE_THRESHOLD_METERS = 45;
const ARRIVAL_RADIUS_METERS = 30;
const REROUTE_COOLDOWN_MS = 6000;
const MANUAL_CAMERA_RETURN_MS = 5000;
const LONG_PRESS_MS = 500;
const LAST_GPS_STORAGE_KEY = 'pk_last_gps_pos';
const PREFS_STORAGE_KEY = 'pk_prefs';

function loadPrefs() {
  const defaults = {
    mapMode: 'gta',
    terrainEnabled: true,
    streetLabelsVisible: true,
    buildingsVisible: true,
    blipsVisible: true,
    placesVisible: true
  };
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

function savePrefs() {
  try {
    localStorage.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({
        mapMode: state.mapMode,
        terrainEnabled: state.terrainEnabled,
        streetLabelsVisible: state.streetLabelsVisible,
        buildingsVisible: state.buildingsVisible,
        blipsVisible: state.blipsVisible,
        placesVisible: state.placesVisible
      })
    );
  } catch {
    // Ignore storage errors
  }
}

const initialPrefs = loadPrefs();

function loadSavedGpsPos() {
  try {
    const raw = localStorage.getItem(LAST_GPS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      typeof parsed?.lat === 'number' &&
      typeof parsed?.lon === 'number' &&
      Number.isFinite(parsed.lat) &&
      Number.isFinite(parsed.lon)
    ) {
      return {
        lat: parsed.lat,
        lon: parsed.lon,
        heading: typeof parsed.heading === 'number' ? parsed.heading : 0
      };
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function saveGpsPos(lat, lon, heading) {
  try {
    localStorage.setItem(
      LAST_GPS_STORAGE_KEY,
      JSON.stringify({ lat, lon, heading, ts: Date.now() })
    );
  } catch {
    // Ignore storage errors
  }
}

const initialGps = loadSavedGpsPos();
const initialCoord = initialGps ? [initialGps.lon, initialGps.lat] : DEFAULT_CENTER;

// Cached DOM References (never queried inside rAF or watchPosition)
const dom = {
  hudPanel: document.getElementById('hud-panel'),
  hudHeader: document.getElementById('hud-header'),
  btnCollapse: document.getElementById('btn-collapse'),
  btnSound: document.getElementById('btn-sound'),

  btnStyleMenu: document.getElementById('btn-style-menu'),
  styleMenuLabel: document.getElementById('style-menu-label'),
  styleSubmenu: document.getElementById('style-submenu'),
  modeGtaBtn: document.getElementById('mode-gta'),
  modeSatBtn: document.getElementById('mode-satellite'),
  optBuildings: document.getElementById('opt-buildings'),
  optBlips: document.getElementById('opt-blips'),
  optPlaces: document.getElementById('opt-places'),
  optSound: document.getElementById('opt-sound'),

  searchInput: document.getElementById('search-input'),
  btnSearchClear: document.getElementById('btn-search-clear'),
  btnSearch: document.getElementById('btn-search'),
  searchResults: document.getElementById('search-results'),

  savedPlacesList: document.getElementById('saved-places-list'),

  labelB: document.getElementById('label-b'),
  btnClear: document.getElementById('btn-clear'),

  btnRouteDetails: document.getElementById('btn-route-details'),
  routeDetailsBody: document.getElementById('route-details-body'),
  statDistance: document.getElementById('stat-distance'),
  statDuration: document.getElementById('stat-duration'),
  routeStatus: document.getElementById('route-status'),

  btnDownloadMap: document.getElementById('btn-download-map'),
  offlineProgressWrap: document.getElementById('offline-progress-wrap'),
  offlineProgressText: document.getElementById('offline-progress-text'),
  offlineProgressBar: document.getElementById('offline-progress-bar'),

  btnDrive: document.getElementById('btn-drive'),
  btnStop: document.getElementById('btn-stop'),

  turnHud: document.getElementById('turn-hud'),
  turnHudIcon: document.getElementById('turn-hud-icon'),
  turnHudDist: document.getElementById('turn-hud-dist'),
  turnHudLabel: document.getElementById('turn-hud-label'),

  routeEtaPill: document.getElementById('route-eta-pill'),
  etaPillDist: document.getElementById('eta-pill-dist'),
  etaPillTime: document.getElementById('eta-pill-time'),
  etaProgressBar: document.getElementById('eta-progress-bar'),

  longPressRing: document.getElementById('long-press-ring'),
  cameraPausedPill: document.getElementById('camera-paused-pill'),

  confirmModal: document.getElementById('confirm-modal'),
  confirmViewMain: document.getElementById('confirm-view-main'),
  confirmViewSave: document.getElementById('confirm-view-save'),
  confirmModalPlace: document.getElementById('confirm-modal-place'),
  btnConfirmGo: document.getElementById('btn-confirm-go'),
  btnConfirmSave: document.getElementById('btn-confirm-save'),
  btnConfirmCancel: document.getElementById('btn-confirm-cancel'),

  saveNameInput: document.getElementById('save-name-input'),
  saveIconPicker: document.getElementById('save-icon-picker'),
  btnSaveSubmit: document.getElementById('btn-save-submit'),
  btnSaveBack: document.getElementById('btn-save-back'),

  speedReadout: document.getElementById('speed-readout'),
  gtaBanner: document.getElementById('gta-banner'),
  gtaBannerTitle: document.getElementById('gta-banner-title'),
  gtaBannerSub: document.getElementById('gta-banner-sub'),
  districtToast: document.getElementById('district-toast'),

  btnGps: document.getElementById('btn-gps'),
  btnToggleStreets: document.getElementById('btn-toggle-streets'),
  btnToggle3d: document.getElementById('btn-toggle-3d')
};

// Dirty-checked text cache to skip redundant DOM writes
const lastDomText = {
  speed: '0',
  dist: '',
  dur: '',
  turnType: '',
  turnDist: '',
  turnLabel: ''
};

// Application State
const state = {
  mapMode: initialPrefs.mapMode,
  terrainEnabled: initialPrefs.terrainEnabled,
  streetLabelsVisible: initialPrefs.streetLabelsVisible,
  buildingsVisible: initialPrefs.buildingsVisible,
  blipsVisible: initialPrefs.blipsVisible,
  placesVisible: initialPrefs.placesVisible,
  playerPos: {
    lat: initialCoord[1],
    lon: initialCoord[0],
    heading: initialGps ? initialGps.heading : 0,
    speedKmh: 0
  },
  pointB: null,
  markerB: null,
  playerMarker: null,
  route: null, // { coordinates, distanceMeters, durationSeconds, isOfflineRoad, profile }
  tripActive: false,
  wakeLock: null,
  manualCameraUntil: 0,
  manualReturnTimer: null,
  manualCountdownTimer: null,
  pendingTarget: null,
  selectedSaveIcon: 'home',
  savedPlaces: loadSavedPlaces(),
  gps: {
    active: false,
    watchId: null,
    lastCoord: null,
    lastFixTime: 0,
    lastCamCoord: null,
    lastCamBearing: 0,
    lastCamPitch: START_PITCH,
    lastRerouteAt: 0,
    rerouting: false,
    pendingPos: null,
    rafScheduled: false,
    lastUiTickAt: 0
  },
  currentDistrict: null,
  districtTimer: null,
  bannerTimer: null
};

// Initialize MapLibre GL JS (sharp buildings, zero fade overdraw, capped 2x DPI for 60 FPS)
const map = new maplibregl.Map({
  container: 'map',
  style: createGtaSaStyle(),
  center: initialCoord,
  zoom: START_ZOOM,
  pitch: START_PITCH,
  bearing: initialGps ? initialGps.heading : START_BEARING,
  maxPitch: 75,
  antialias: true,
  pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
  fadeDuration: 0
});

map.on('error', (e) => {
  if (e?.error) {
    console.warn('MapLibre warning:', e.error.message || e.error);
  }
});

// Geometry Helpers
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function haversineMeters([lon1, lat1], [lon2, lat2]) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * DEG2RAD;
  const dLon = (lon2 - lon1) * DEG2RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearingDegrees([lon1, lat1], [lon2, lat2]) {
  const phi1 = lat1 * DEG2RAD;
  const phi2 = lat2 * DEG2RAD;
  const dLon = (lon2 - lon1) * DEG2RAD;
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * RAD2DEG) + 360) % 360;
}

function lerpAngle(current, target, t) {
  const diff = ((target - current + 540) % 360) - 180;
  return (current + diff * t + 360) % 360;
}

function distanceToPolylineMeters(point, coordinates) {
  if (!coordinates || coordinates.length === 0) return Infinity;
  if (coordinates.length === 1) return haversineMeters(point, coordinates[0]);

  const refLatRad = point[1] * DEG2RAD;
  const metersPerDegLat = 111132.92;
  const metersPerDegLon = 111320 * Math.cos(refLatRad);

  const px = point[0] * metersPerDegLon;
  const py = point[1] * metersPerDegLat;

  let minSq = Infinity;
  for (let i = 0; i < coordinates.length - 1; i++) {
    const ax = coordinates[i][0] * metersPerDegLon;
    const ay = coordinates[i][1] * metersPerDegLat;
    const bx = coordinates[i + 1][0] * metersPerDegLon;
    const by = coordinates[i + 1][1] * metersPerDegLat;

    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;

    let t = 0;
    if (lenSq > 0) {
      t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    }

    const cx = ax + t * dx;
    const cy = ay + t * dy;
    const distSq = (px - cx) ** 2 + (py - cy) ** 2;
    if (distSq < minSq) minSq = distSq;
  }

  return Math.sqrt(minSq);
}

/**
 * Speed-adaptive dynamic camera (zoom & pitch scale smoothly with speed).
 * <= 35 km/h: closer & higher look-down (yards)
 * >= 60 km/h: wider forward horizon view (highways)
 */
function computeDynamicCamera(speedKmh, terrainEnabled) {
  const clamped = Math.max(0, Math.min(speedKmh, 80));
  let zoom;
  let pitch;

  if (clamped <= 35) {
    const t = clamped / 35;
    zoom = 16.7 - t * 0.6; // 16.7 -> 16.1
    pitch = 46 + t * 10; // 46° -> 56°
  } else if (clamped <= 60) {
    const t = (clamped - 35) / 25;
    zoom = 16.1 - t * 0.8; // 16.1 -> 15.3
    pitch = 56 + t * 9; // 56° -> 65°
  } else {
    zoom = 15.3;
    pitch = 65;
  }

  return {
    zoom,
    pitch: terrainEnabled ? pitch : 0
  };
}

// UI Helpers
function showGtaBanner(title, subtitle, variant = 'route') {
  clearTimeout(state.bannerTimer);
  dom.gtaBannerTitle.textContent = title;
  dom.gtaBannerSub.textContent = subtitle;
  dom.gtaBanner.classList.toggle('is-finished', variant === 'finished');
  dom.gtaBanner.classList.add('is-visible');
  state.bannerTimer = setTimeout(() => {
    dom.gtaBanner.classList.remove('is-visible');
  }, 3600);
}

function formatDuration(seconds) {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} МИН`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h} Ч ${m} МИН`;
}

function setStatus(text, isError = false) {
  dom.routeStatus.textContent = text;
  dom.routeStatus.classList.toggle('is-error', isError);
}

function updateSoundButtons() {
  const enabled = isSoundEnabled();
  dom.optSound.checked = enabled;
  dom.btnSound.textContent = enabled ? '🔊' : '🔇';
  dom.btnSound.classList.toggle('is-muted', !enabled);
}

updateSoundButtons();

function updateNavigationDisplays() {
  if (!state.route) {
    if (lastDomText.dist !== '— КМ') {
      dom.statDistance.textContent = '— КМ';
      lastDomText.dist = '— КМ';
    }
    if (lastDomText.dur !== '— МИН') {
      dom.statDuration.textContent = '— МИН';
      lastDomText.dur = '— МИН';
    }
    dom.routeEtaPill.classList.add('hidden');
    dom.turnHud.classList.add('hidden');
    return;
  }

  const playerCoord = [state.playerPos.lon, state.playerPos.lat];
  const guidance = state.route.profile
    ? computeTurnGuidance(playerCoord, state.route.profile)
    : null;

  const remMeters = guidance
    ? Math.min(state.route.distanceMeters, guidance.remainingTotal)
    : state.route.distanceMeters;
  const ratio = state.route.distanceMeters > 0 ? remMeters / state.route.distanceMeters : 1;
  const remSeconds = state.route.durationSeconds * ratio;

  const kmText = `${(remMeters / 1000).toFixed(2)} КМ`;
  const minText = formatDuration(remSeconds);

  if (lastDomText.dist !== kmText) {
    dom.statDistance.textContent = kmText;
    dom.etaPillDist.textContent = kmText;
    lastDomText.dist = kmText;
  }
  if (lastDomText.dur !== minText) {
    dom.statDuration.textContent = minText;
    dom.etaPillTime.textContent = minText;
    lastDomText.dur = minText;
  }

  const isCollapsed = dom.hudPanel.classList.contains('is-collapsed');
  dom.routeEtaPill.classList.toggle('hidden', !isCollapsed);
  const progress = Math.max(0, Math.min(1, 1 - ratio));
  dom.etaProgressBar.style.transform = `scaleX(${progress.toFixed(3)})`;

  if (guidance && isCollapsed) {
    dom.turnHud.classList.remove('hidden');

    if (lastDomText.turnType !== guidance.type) {
      dom.turnHudIcon.innerHTML = getManeuverSvg(guidance.type);
      lastDomText.turnType = guidance.type;
    }
    const turnDistText = formatTurnDistance(guidance.distToTurn);
    if (lastDomText.turnDist !== turnDistText) {
      dom.turnHudDist.textContent = turnDistText;
      lastDomText.turnDist = turnDistText;
    }
    if (lastDomText.turnLabel !== guidance.label) {
      dom.turnHudLabel.textContent = guidance.label;
      lastDomText.turnLabel = guidance.label;
    }

    // 100m pre-turn audio alert (fires once per maneuver during active trip)
    if (
      state.tripActive &&
      guidance.maneuverRef &&
      !guidance.maneuverRef.announced100m &&
      guidance.distToTurn <= 100 &&
      guidance.distToTurn > 20
    ) {
      guidance.maneuverRef.announced100m = true;
      playTurnAlertSound();
    }
  } else {
    dom.turnHud.classList.add('hidden');
  }
}

function setPanelCollapsed(collapsed) {
  dom.hudPanel.classList.toggle('is-collapsed', collapsed);
  dom.btnCollapse.textContent = collapsed ? '▸' : '▾';
  updateNavigationDisplays();
}

function updateSpeedometer(speedMps) {
  const rawKmh =
    typeof speedMps === 'number' && Number.isFinite(speedMps) && speedMps >= 0
      ? Math.round(speedMps * 3.6)
      : 0;
  // Deadband < 3 km/h suppresses stationary GPS drift flicker at traffic lights
  const kmh = rawKmh < 3 ? 0 : rawKmh;
  state.playerPos.speedKmh = kmh;
  const txt = String(kmh);
  if (lastDomText.speed !== txt) {
    dom.speedReadout.textContent = txt;
    lastDomText.speed = txt;
  }
}

function showDistrictToast(name) {
  clearTimeout(state.districtTimer);
  dom.districtToast.textContent = name;
  dom.districtToast.classList.add('is-visible');
  state.districtTimer = setTimeout(() => {
    dom.districtToast.classList.remove('is-visible');
  }, 3500);
}

function checkDistrictEntry(lat, lon) {
  const district = findDistrictAt(lat, lon);
  if (district && district !== state.currentDistrict) {
    state.currentDistrict = district;
    showDistrictToast(district);
  }
}

// Screen Wake Lock API
async function acquireWakeLock() {
  if (!('wakeLock' in navigator)) return;
  try {
    if (state.wakeLock && !state.wakeLock.released) return;
    state.wakeLock = await navigator.wakeLock.request('screen');
    state.wakeLock.addEventListener('release', () => {
      state.wakeLock = null;
    });
  } catch (err) {
    console.warn('Wake Lock request failed:', err?.message || err);
  }
}

async function releaseWakeLock() {
  if (!state.wakeLock) return;
  try {
    await state.wakeLock.release();
  } catch {
    // Ignore
  } finally {
    state.wakeLock = null;
  }
}

document.addEventListener('visibilitychange', () => {
  if (state.tripActive && document.visibilityState === 'visible') {
    acquireWakeLock();
  }
});

// Custom Markers: GTA SA White 4-pointed Cross (GPS Player) & Target Crosshair (Point B)
const WHITE_CROSS_SVG = `
  <svg viewBox="0 0 40 40" width="38" height="38" aria-hidden="true">
    <polygon
      points="20,2 24.5,17.5 36,21 24.5,24.5 20,36 15.5,24.5 4,21 15.5,17.5"
      fill="#ffffff"
      stroke="#000000"
      stroke-width="2.8"
      stroke-linejoin="miter"
    />
  </svg>
`;

function createTargetPinElement() {
  const el = document.createElement('div');
  el.className = 'gta-marker-pin--b';
  el.title = 'Цель (Точка Б)';
  el.innerHTML = `
    <svg viewBox="0 0 40 40" width="34" height="34" aria-hidden="true">
      <rect x="17.5" y="1" width="5" height="9" fill="#d92b2b" stroke="#000000" stroke-width="2" />
      <rect x="17.5" y="30" width="5" height="9" fill="#d92b2b" stroke="#000000" stroke-width="2" />
      <rect x="1" y="17.5" width="9" height="5" fill="#d92b2b" stroke="#000000" stroke-width="2" />
      <rect x="30" y="17.5" width="9" height="5" fill="#d92b2b" stroke="#000000" stroke-width="2" />
      <circle cx="20" cy="20" r="10.5" fill="#d92b2b" stroke="#000000" stroke-width="3" />
      <circle cx="20" cy="20" r="3.8" fill="#000000" />
    </svg>
  `;
  return el;
}

function createPlayerArrowElement() {
  const wrapper = document.createElement('div');
  wrapper.className = 'gta-player-arrow';
  wrapper.innerHTML = WHITE_CROSS_SVG;
  return wrapper;
}

function ensurePlayerMarker(coord, bearing = 0) {
  if (!state.playerMarker) {
    state.playerMarker = new maplibregl.Marker({
      element: createPlayerArrowElement(),
      anchor: 'center',
      rotationAlignment: 'map',
      pitchAlignment: 'map'
    })
      .setLngLat(coord)
      .setRotation(bearing)
      .addTo(map);
  } else {
    state.playerMarker.setLngLat(coord).setRotation(bearing);
  }
}

function attachTargetMarker(lat, lon) {
  if (state.markerB) {
    state.markerB.setLngLat([lon, lat]);
    return state.markerB;
  }
  state.markerB = new maplibregl.Marker({
    element: createTargetPinElement(),
    anchor: 'center',
    draggable: false
  })
    .setLngLat([lon, lat])
    .addTo(map);
  return state.markerB;
}

// Saved Places Rendering (both GeoJSON map blips & HUD list)
function syncSavedPlaces() {
  const savedSource = map.getSource('saved-places');
  if (savedSource) {
    savedSource.setData(savedPlacesToGeoJson(state.savedPlaces));
  }

  const container = dom.savedPlacesList;
  container.innerHTML = '';

  if (state.savedPlaces.length === 0) {
    const emptyEl = document.createElement('span');
    emptyEl.className = 'saved-empty';
    emptyEl.textContent = 'Удерживайте точку на карте → «В ИЗБРАННОЕ»';
    container.appendChild(emptyEl);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const place of state.savedPlaces) {
    const chip = document.createElement('div');
    chip.className = 'saved-chip';

    const goBtn = document.createElement('button');
    goBtn.type = 'button';
    goBtn.className = 'saved-chip__go';
    const meta = SAVED_ICON_META[place.icon] || SAVED_ICON_META.pin;
    goBtn.innerHTML = `<span class="saved-chip__tag">${meta.short}</span><span>${escapeHtml(place.name)}</span>`;
    goBtn.addEventListener('click', async () => {
      playTargetSetSound();
      await setDestination(place.lat, place.lon, place.name, false);
      await startTrip();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'saved-chip__del';
    delBtn.title = 'Удалить точку';
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', () => {
      playUiTickSound();
      state.savedPlaces = removeSavedPlace(place.id);
      syncSavedPlaces();
    });

    chip.appendChild(goBtn);
    chip.appendChild(delBtn);
    frag.appendChild(chip);
  }
  container.appendChild(frag);
}

function applyInitialPrefs() {
  setMapMode(state.mapMode, false);

  dom.optBuildings.checked = state.buildingsVisible;
  if (map.getLayer('building-3d')) {
    map.setLayoutProperty('building-3d', 'visibility', state.buildingsVisible ? 'visible' : 'none');
  }

  dom.optBlips.checked = state.blipsVisible;
  if (map.getLayer('poi-blips')) {
    map.setLayoutProperty('poi-blips', 'visibility', state.blipsVisible ? 'visible' : 'none');
  }

  dom.optPlaces.checked = state.placesVisible;
  const placesVis = state.placesVisible ? 'visible' : 'none';
  for (const id of ['place-labels-districts', 'place-labels-city', 'peak-labels', 'water-labels']) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', placesVis);
  }

  setToggleState(dom.btnToggleStreets, state.streetLabelsVisible);
  const streetsVis = state.streetLabelsVisible ? 'visible' : 'none';
  for (const id of ['road-labels-major', 'road-labels-streets']) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', streetsVis);
  }

  setToggleState(dom.btnToggle3d, state.terrainEnabled);
  if (!state.terrainEnabled) {
    map.setTerrain(null);
    apply3dBuildingsHeight(false);
    map.setPitch(0);
  }
}

// Map Load + Warmup Offline Assets
map.on('load', () => {
  registerGtaPoiBlips(map);
  applyInitialPrefs();
  ensurePlayerMarker(initialCoord, state.playerPos.heading);
  syncSavedPlaces();
  loadRoadGraph().catch(() => {});
  loadOfflinePlaces().catch(() => {});
  startGpsTracking();
});

map.on('styleimagemissing', () => {
  registerGtaPoiBlips(map);
});

// Destination Setting (Point B)
async function setDestination(lat, lon, label = null, flyToRoute = true) {
  const displayLabel = label || `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  state.pointB = { lat, lon, label: displayLabel };
  dom.labelB.textContent = displayLabel;
  attachTargetMarker(lat, lon);

  if (!label && navigator.onLine !== false) {
    reverseGeocode(lat, lon).then((resolved) => {
      if (state.pointB && state.pointB.lat === lat && state.pointB.lon === lon) {
        state.pointB.label = resolved;
        dom.labelB.textContent = resolved;
      }
    });
  }

  await calculateAndDrawRoute({ silentBanner: false, fitMap: flyToRoute });
}

function fitRouteBounds(coordinates) {
  const bounds = new maplibregl.LngLatBounds();
  for (const c of coordinates) bounds.extend(c);
  const isMobile = window.innerWidth <= 768;
  map.fitBounds(bounds, {
    padding: isMobile
      ? { top: 150, bottom: 95, left: 32, right: 32 }
      : { top: 80, bottom: 95, left: 400, right: 80 },
    pitch: state.terrainEnabled ? 48 : 0,
    maxZoom: 15.5,
    duration: 850
  });
}

async function calculateAndDrawRoute({ silentBanner = false, fitMap = true } = {}) {
  if (!state.pointB) return;

  const origin = { lat: state.playerPos.lat, lon: state.playerPos.lon };
  const dest = state.pointB;

  if (!silentBanner) {
    setStatus('Расчёт маршрута...');
    dom.btnDrive.disabled = true;
    dom.btnStop.disabled = !state.tripActive;
  }

  let result = null;
  let usedOfflineAStar = false;

  if (navigator.onLine !== false) {
    try {
      result = await fetchDrivingRoute(origin, dest);
    } catch (err) {
      console.warn('OSRM unavailable, falling back to offline A* graph:', err?.message || err);
    }
  }

  if (!result) {
    try {
      result = await findOfflineRoadRoute(origin, dest);
      usedOfflineAStar = true;
    } catch (offlineErr) {
      console.error(offlineErr);
      setStatus(offlineErr?.message || 'Ошибка построения маршрута', true);
      if (!silentBanner) clearRouteLayer();
      return;
    }
  }

  const coordinates = result.geometry.coordinates;
  const extracted = extractRouteManeuvers(coordinates);
  state.route = {
    coordinates,
    distanceMeters: result.distanceMeters,
    durationSeconds: result.durationSeconds,
    isOfflineRoad: usedOfflineAStar,
    profile: {
      coordinates,
      cumDist: extracted.cumDist,
      totalMeters: extracted.totalMeters,
      maneuvers: extracted.maneuvers
    }
  };

  // Reuse existing GeoJSON source via setData() only
  const routeSource = map.getSource('route');
  if (routeSource) {
    routeSource.setData({
      type: 'Feature',
      geometry: result.geometry
    });
  }

  updateNavigationDisplays();

  const kmStr = `${(result.distanceMeters / 1000).toFixed(2)} КМ`;
  const durStr = formatDuration(result.durationSeconds);

  setStatus(
    usedOfflineAStar
      ? 'Офлайн-маршрут по дорогам (A*)'
      : state.tripActive
        ? 'Поездка активна — ведение по маршруту'
        : 'Маршрут готов. Нажмите «ПОЕХАЛИ».'
  );

  dom.btnDrive.disabled = state.tripActive;
  dom.btnStop.disabled = !state.tripActive;

  if (fitMap) fitRouteBounds(coordinates);

  if (!silentBanner) {
    showGtaBanner(
      usedOfflineAStar ? 'ОФЛАЙН-МАРШРУТ (A*)' : 'МАРШРУТ ПРОЛОЖЕН',
      `${kmStr} • ${durStr}`,
      'route'
    );
  }
}

function clearRouteLayer() {
  state.route = null;
  const routeSource = map.getSource('route');
  if (routeSource) {
    routeSource.setData({ type: 'FeatureCollection', features: [] });
  }
  updateNavigationDisplays();
  dom.btnDrive.disabled = true;
  dom.btnStop.disabled = !state.tripActive;
}

function clearDestinationAndRoute() {
  state.pointB = null;
  dom.labelB.textContent = 'Удерживайте карту или найдите';
  if (state.markerB) {
    state.markerB.remove();
    state.markerB = null;
  }
  clearRouteLayer();
}

// Active Trip («ПОЕХАЛИ» / «СТОП») + Auto-Collapse + Wake Lock
async function startTrip() {
  if (!state.route) return;
  state.tripActive = true;
  state.currentDistrict = null;
  clearManualCameraPause();

  dom.btnDrive.disabled = true;
  dom.btnStop.disabled = false;

  setPanelCollapsed(true);
  await acquireWakeLock();

  if (!state.gps.active) {
    startGpsTracking();
  }

  centerCameraOnPlayer();
  setStatus(
    state.route.isOfflineRoad
      ? 'Офлайн-поездка активна (A*)'
      : 'Поездка активна — ведение по маршруту'
  );
  updateNavigationDisplays();
}

async function stopTrip() {
  state.tripActive = false;
  dom.btnStop.disabled = true;
  dom.btnDrive.disabled = !state.route;
  await releaseWakeLock();

  map.easeTo({
    pitch: state.terrainEnabled ? START_PITCH : 0,
    duration: 500
  });
  setStatus(
    state.route
      ? 'Поездка остановлена. Нажмите «ПОЕХАЛИ».'
      : 'Удерживайте точку на карте (0.5 сек) или введите адрес'
  );
  updateNavigationDisplays();
}

async function completeRouteOnArrival() {
  state.tripActive = false;
  dom.btnStop.disabled = true;
  await releaseWakeLock();
  clearDestinationAndRoute();
  playArrivalSound();
  showGtaBanner('ЦЕЛЬ ДОСТИГНУТА', 'ВЫ ПРИБЫЛИ В ПУНКТ НАЗНАЧЕНИЯ', 'finished');
  setStatus('Цель достигнута! Удерживайте карту для нового маршрута.');
  map.easeTo({
    pitch: state.terrainEnabled ? START_PITCH : 0,
    duration: 600
  });
}

dom.btnDrive.addEventListener('click', () => {
  playTargetSetSound();
  startTrip();
});
dom.btnStop.addEventListener('click', () => {
  playUiTickSound();
  stopTrip();
});

// Free Camera Pause / Auto-Resume (5s after user stops panning/zooming)
function clearManualCameraPause() {
  state.manualCameraUntil = 0;
  clearTimeout(state.manualReturnTimer);
  clearInterval(state.manualCountdownTimer);
  state.manualReturnTimer = null;
  state.manualCountdownTimer = null;
  dom.cameraPausedPill.classList.add('hidden');
}

function updateCameraPausedPill() {
  if (!state.gps.active || Date.now() >= state.manualCameraUntil) {
    dom.cameraPausedPill.classList.add('hidden');
    return;
  }
  const remSec = Math.max(1, Math.ceil((state.manualCameraUntil - Date.now()) / 1000));
  const text = remSec <= 10 ? `ОБЗОР • ${remSec}С К GPS` : 'ОБЗОР • ВЕРНУТЬСЯ К GPS';
  if (dom.cameraPausedPill.textContent !== text) {
    dom.cameraPausedPill.textContent = text;
  }
  dom.cameraPausedPill.classList.remove('hidden');
}

function pauseCameraAutoFollow(durationMs = 60000) {
  state.manualCameraUntil = Date.now() + durationMs;
  clearTimeout(state.manualReturnTimer);
  clearInterval(state.manualCountdownTimer);
  state.manualReturnTimer = null;
  state.manualCountdownTimer = null;
  updateCameraPausedPill();
}

function scheduleCameraResume() {
  clearTimeout(state.manualReturnTimer);
  clearInterval(state.manualCountdownTimer);
  state.manualCameraUntil = Date.now() + MANUAL_CAMERA_RETURN_MS;
  updateCameraPausedPill();

  if (state.gps.active) {
    state.manualCountdownTimer = setInterval(updateCameraPausedPill, 500);
  }

  state.manualReturnTimer = setTimeout(() => {
    clearManualCameraPause();
    if (state.gps.active) {
      centerCameraOnPlayer();
    }
  }, MANUAL_CAMERA_RETURN_MS);
}

function centerCameraOnPlayer() {
  const coord = [state.playerPos.lon, state.playerPos.lat];
  const cam = state.tripActive || state.gps.active
    ? computeDynamicCamera(state.playerPos.speedKmh, state.terrainEnabled)
    : { zoom: START_ZOOM, pitch: state.terrainEnabled ? START_PITCH : 0 };

  state.gps.lastCamCoord = coord;
  state.gps.lastCamBearing = state.playerPos.heading;
  state.gps.lastCamPitch = cam.pitch;

  map.easeTo({
    center: coord,
    bearing: state.playerPos.heading,
    pitch: cam.pitch,
    zoom: cam.zoom,
    duration: 550
  });
}

dom.cameraPausedPill.addEventListener('click', () => {
  playUiTickSound();
  clearManualCameraPause();
  centerCameraOnPlayer();
});

map.on('dragstart', (e) => {
  if (e.originalEvent) pauseCameraAutoFollow(60000);
});
map.on('dragend', (e) => {
  if (e.originalEvent) scheduleCameraResume();
});
map.on('touchstart', (e) => {
  if (e.originalEvent) pauseCameraAutoFollow(60000);
});
map.on('touchend', (e) => {
  if (e.originalEvent) scheduleCameraResume();
});
map.on('wheel', () => {
  pauseCameraAutoFollow(MANUAL_CAMERA_RETURN_MS);
  scheduleCameraResume();
});

// Real GPS Tracking with rAF coalescing & throttled route/UI updates
function stopGpsTracking(updateStatusText = true) {
  if (state.gps.watchId !== null && 'geolocation' in navigator) {
    navigator.geolocation.clearWatch(state.gps.watchId);
  }
  state.gps.watchId = null;
  state.gps.active = false;
  state.gps.rerouting = false;
  state.gps.pendingPos = null;
  state.gps.lastFixTime = 0;
  state.gps.lastCamCoord = null;
  clearManualCameraPause();
  setToggleState(dom.btnGps, false);
  updateSpeedometer(0);

  if (updateStatusText) {
    setStatus('GPS отключён — показана последняя фиксация');
  }
}

async function maybeRerouteFromGps(lat, lon) {
  if (!state.tripActive || !state.pointB || !state.route?.coordinates?.length) return;
  if (state.gps.rerouting) return;

  const deviationMeters = distanceToPolylineMeters([lon, lat], state.route.coordinates);
  const shouldUpgradeOnline = state.route.isOfflineRoad && navigator.onLine !== false;
  if (!shouldUpgradeOnline && deviationMeters <= OFF_ROUTE_THRESHOLD_METERS) return;

  const now = Date.now();
  if (now - state.gps.lastRerouteAt < REROUTE_COOLDOWN_MS) return;

  state.gps.lastRerouteAt = now;
  state.gps.rerouting = true;
  setStatus(
    shouldUpgradeOnline
      ? 'Сеть появилась — обновление по OSRM...'
      : `Сход с маршрута (${Math.round(deviationMeters)} м) — перестроение...`
  );

  try {
    await calculateAndDrawRoute({ silentBanner: true, fitMap: false });
  } finally {
    state.gps.rerouting = false;
  }
}

function processPendingGpsFrame() {
  state.gps.rafScheduled = false;
  const pos = state.gps.pendingPos;
  state.gps.pendingPos = null;
  if (!pos || !state.gps.active) return;

  const lat = pos.coords.latitude;
  const lon = pos.coords.longitude;
  const coord = [lon, lat];
  const nowMs = Date.now();
  const accuracy =
    typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
      ? pos.coords.accuracy
      : null;

  // Reject huge cell-tower jump outliers once an initial fix exists
  if (accuracy !== null && accuracy > 120 && state.gps.lastCoord) {
    return;
  }

  const reliableForHeading = accuracy === null || accuracy <= 50;
  const movedFromLast = state.gps.lastCoord ? haversineMeters(state.gps.lastCoord, coord) : 0;

  // Prefer hardware Doppler speed; fall back to distance/dt only on real motion (>= 4.5 m)
  let rawSpeedMps = 0;
  if (typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed) && pos.coords.speed >= 0) {
    rawSpeedMps = pos.coords.speed;
  } else if (state.gps.lastCoord && state.gps.lastFixTime > 0 && reliableForHeading) {
    const dtSec = (nowMs - state.gps.lastFixTime) / 1000;
    if (dtSec >= 0.4 && dtSec <= 15 && movedFromLast >= 4.5) {
      rawSpeedMps = movedFromLast / dtSec;
    }
  }
  updateSpeedometer(rawSpeedMps);

  // Lock player heading when parked so GPS wander never spins radar at red lights
  const isMovingForHeading =
    !state.gps.lastCoord ||
    state.playerPos.speedKmh >= 4 ||
    rawSpeedMps >= 1.2 ||
    movedFromLast >= 4.5;

  let nextHeading = state.playerPos.heading;
  if (isMovingForHeading && reliableForHeading) {
    if (typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)) {
      nextHeading = pos.coords.heading;
    } else if (movedFromLast >= 4.5) {
      nextHeading = bearingDegrees(state.gps.lastCoord, coord);
    }
  }
  const smoothHeading = lerpAngle(state.playerPos.heading, nextHeading, 0.55);

  if (!state.gps.lastCoord || movedFromLast >= 4.5) {
    state.gps.lastCoord = coord;
    state.gps.lastFixTime = nowMs;
  }

  const headingDelta = Math.abs(((smoothHeading - state.playerPos.heading + 540) % 360) - 180);
  const markerMoved =
    Math.abs(lat - state.playerPos.lat) > 0.00001 ||
    Math.abs(lon - state.playerPos.lon) > 0.00001 ||
    headingDelta >= 1.5;

  state.playerPos.lat = lat;
  state.playerPos.lon = lon;
  state.playerPos.heading = smoothHeading;

  if (markerMoved) {
    saveGpsPos(lat, lon, smoothHeading);
    ensurePlayerMarker(coord, smoothHeading);
  }

  // Respect manual camera pause and skip redundant easeTo animations when stationary
  if (nowMs >= state.manualCameraUntil) {
    const cam = computeDynamicCamera(state.playerPos.speedKmh, state.terrainEnabled);
    const camMoved = state.gps.lastCamCoord
      ? haversineMeters(state.gps.lastCamCoord, coord)
      : Infinity;
    const camBearingDiff = Math.abs(((smoothHeading - state.gps.lastCamBearing + 540) % 360) - 180);
    const camPitchDiff = Math.abs(cam.pitch - state.gps.lastCamPitch);

    if (camMoved >= 1.8 || camBearingDiff >= 1.5 || camPitchDiff >= 0.5) {
      state.gps.lastCamCoord = coord;
      state.gps.lastCamBearing = smoothHeading;
      state.gps.lastCamPitch = cam.pitch;
      map.easeTo({
        center: coord,
        bearing: smoothHeading,
        pitch: cam.pitch,
        zoom: cam.zoom,
        duration: 480
      });
    }
  }

  // Throttle heavier geometry/DOM guidance checks to <= 4 Hz
  const now = performance.now();
  if (now - state.gps.lastUiTickAt < 250) return;
  state.gps.lastUiTickAt = now;

  checkDistrictEntry(lat, lon);

  if (state.pointB) {
    const distToGoal = haversineMeters(coord, [state.pointB.lon, state.pointB.lat]);
    if (distToGoal < ARRIVAL_RADIUS_METERS) {
      completeRouteOnArrival();
      return;
    }
  }

  if (state.route) {
    updateNavigationDisplays();
  }

  if (state.tripActive) {
    maybeRerouteFromGps(lat, lon);
  } else if (state.pointB && !state.route) {
    calculateAndDrawRoute({ silentBanner: false, fitMap: false });
  }
}

function startGpsTracking() {
  if (!('geolocation' in navigator)) {
    setToggleState(dom.btnGps, false);
    setStatus('Геолокация не поддерживается браузером', true);
    return;
  }

  state.gps.active = true;
  state.gps.lastCoord = null;
  state.gps.lastFixTime = 0;
  state.gps.lastCamCoord = null;
  setToggleState(dom.btnGps, true);

  state.gps.watchId = navigator.geolocation.watchPosition(
    (pos) => {
      if (!state.gps.active) return;
      state.gps.pendingPos = pos;
      if (!state.gps.rafScheduled) {
        state.gps.rafScheduled = true;
        requestAnimationFrame(processPendingGpsFrame);
      }
    },
    (err) => {
      console.warn('Geolocation error:', err);
      stopGpsTracking(false);
      setStatus('Сигнал GPS недоступен — курсор на последней позиции');
    },
    {
      enableHighAccuracy: true,
      maximumAge: 2000,
      timeout: 10000
    }
  );
}

// Long-Press (~500ms) -> Confirmation / Save to Favorites
const mapCanvas = map.getCanvas();
let longPressTimer = null;
let longPressVisualTimer = null;
let longPressOrigin = null;

function cancelLongPress() {
  if (longPressTimer) {
    clearTimeout(longPressTimer);
    longPressTimer = null;
  }
  if (longPressVisualTimer) {
    clearTimeout(longPressVisualTimer);
    longPressVisualTimer = null;
  }
  longPressOrigin = null;
  dom.longPressRing.classList.remove('is-active');
}

function showConfirmMainView() {
  dom.confirmViewMain.classList.remove('hidden');
  dom.confirmViewSave.classList.add('hidden');
}

function openDestinationConfirm(lat, lon) {
  pauseCameraAutoFollow(12000);
  state.pendingTarget = { lat, lon, label: `${lat.toFixed(4)}, ${lon.toFixed(4)}` };
  dom.confirmModalPlace.textContent = state.pendingTarget.label;
  showConfirmMainView();
  dom.confirmModal.classList.remove('hidden');

  if (navigator.vibrate) {
    try {
      navigator.vibrate(40);
    } catch {
      // Ignore vibration errors
    }
  }

  if (navigator.onLine !== false) {
    reverseGeocode(lat, lon).then((resolved) => {
      if (
        state.pendingTarget &&
        state.pendingTarget.lat === lat &&
        state.pendingTarget.lon === lon
      ) {
        state.pendingTarget.label = resolved;
        dom.confirmModalPlace.textContent = resolved;
      }
    });
  }
}

mapCanvas.addEventListener('pointerdown', (e) => {
  if (e.isPrimary === false) {
    cancelLongPress();
    return;
  }
  if (e.button && e.button !== 0) return;

  cancelLongPress();
  const rect = mapCanvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const clientX = e.clientX;
  const clientY = e.clientY;
  longPressOrigin = { x, y, clientX, clientY };

  longPressVisualTimer = setTimeout(() => {
    longPressVisualTimer = null;
    if (!longPressOrigin) return;
    const ring = dom.longPressRing;
    ring.style.transition = 'none';
    ring.style.transform = `translate3d(${clientX}px, ${clientY}px, 0) scale3d(1.45, 1.45, 1)`;
    requestAnimationFrame(() => {
      if (!longPressOrigin) return;
      ring.style.transition = '';
      ring.classList.add('is-active');
      ring.style.transform = `translate3d(${clientX}px, ${clientY}px, 0) scale3d(0.88, 0.88, 1)`;
    });
  }, 110);

  longPressTimer = setTimeout(() => {
    longPressTimer = null;
    if (!longPressOrigin) return;
    const lngLat = map.unproject([longPressOrigin.x, longPressOrigin.y]);
    cancelLongPress();
    openDestinationConfirm(lngLat.lat, lngLat.lng);
  }, LONG_PRESS_MS);
});

mapCanvas.addEventListener('pointermove', (e) => {
  if (!longPressOrigin || !longPressTimer) return;
  const rect = mapCanvas.getBoundingClientRect();
  const dx = e.clientX - rect.left - longPressOrigin.x;
  const dy = e.clientY - rect.top - longPressOrigin.y;
  if (Math.hypot(dx, dy) > 10) {
    cancelLongPress();
  }
});

mapCanvas.addEventListener('pointerup', cancelLongPress);
mapCanvas.addEventListener('pointercancel', cancelLongPress);
mapCanvas.addEventListener(
  'touchstart',
  (e) => {
    if (e.touches.length > 1) cancelLongPress();
  },
  { passive: true }
);

dom.btnConfirmGo.addEventListener('click', async () => {
  const target = state.pendingTarget;
  state.pendingTarget = null;
  dom.confirmModal.classList.add('hidden');
  if (!target) return;

  playTargetSetSound();
  await setDestination(target.lat, target.lon, target.label, false);
  await startTrip();
});

dom.btnConfirmSave.addEventListener('click', () => {
  if (!state.pendingTarget) return;
  playUiTickSound();
  dom.confirmViewMain.classList.add('hidden');
  dom.confirmViewSave.classList.remove('hidden');
  dom.saveNameInput.value = state.pendingTarget.label || '';
  dom.saveNameInput.focus();
});

dom.btnSaveBack.addEventListener('click', () => {
  playUiTickSound();
  showConfirmMainView();
});

dom.saveIconPicker.addEventListener('click', (e) => {
  const btn = e.target.closest('.icon-picker__btn');
  if (!btn) return;
  playUiTickSound();
  state.selectedSaveIcon = btn.dataset.icon || 'pin';
  for (const child of dom.saveIconPicker.children) {
    child.classList.toggle('is-active', child === btn);
  }
});

dom.btnSaveSubmit.addEventListener('click', () => {
  const target = state.pendingTarget;
  if (!target) return;
  const customName = dom.saveNameInput.value.trim() || target.label;

  state.savedPlaces = addSavedPlace({
    name: customName,
    icon: state.selectedSaveIcon,
    lat: target.lat,
    lon: target.lon
  });
  syncSavedPlaces();

  state.pendingTarget = null;
  dom.confirmModal.classList.add('hidden');
  playTargetSetSound();
  showGtaBanner('ТОЧКА СОХРАНЕНА', customName.toUpperCase(), 'finished');
});

dom.btnConfirmCancel.addEventListener('click', () => {
  playUiTickSound();
  state.pendingTarget = null;
  dom.confirmModal.classList.add('hidden');
});

// POI & Saved Blips Popup
let activePoiPopup = null;

function openBlipPopup(coords, categoryLabel, placeName) {
  if (activePoiPopup) {
    activePoiPopup.remove();
    activePoiPopup = null;
  }

  const cardEl = document.createElement('div');
  cardEl.className = 'poi-card';
  cardEl.innerHTML = `
    <span class="poi-card__cat">${escapeHtml(categoryLabel)}</span>
    <div class="poi-card__title">${escapeHtml(placeName)}</div>
    <button type="button" class="poi-card__btn">ПОЕХАТЬ СЮДА</button>
  `;

  cardEl.querySelector('.poi-card__btn').addEventListener('click', async () => {
    if (activePoiPopup) {
      activePoiPopup.remove();
      activePoiPopup = null;
    }
    playTargetSetSound();
    await setDestination(coords[1], coords[0], placeName, true);
  });

  const popup = new maplibregl.Popup({
    closeButton: true,
    closeOnClick: true,
    className: 'gta-poi-popup',
    offset: 16
  })
    .setLngLat(coords)
    .setDOMContent(cardEl)
    .addTo(map);

  popup.on('close', () => {
    if (activePoiPopup === popup) {
      activePoiPopup = null;
    }
  });
  activePoiPopup = popup;
}

for (const layerId of ['poi-blips', 'saved-blips']) {
  map.on('mouseenter', layerId, () => {
    map.getCanvas().style.cursor = 'pointer';
  });
  map.on('mouseleave', layerId, () => {
    map.getCanvas().style.cursor = '';
  });
}

map.on('click', (e) => {
  if (e.originalEvent?.target?.closest('.maplibregl-marker, .maplibregl-popup')) return;

  if (map.getLayer('saved-blips')) {
    const savedHits = map.queryRenderedFeatures(e.point, { layers: ['saved-blips'] });
    if (savedHits.length > 0) {
      const f = savedHits[0];
      const props = f.properties || {};
      const meta = SAVED_ICON_META[props.icon] || SAVED_ICON_META.pin;
      openBlipPopup(f.geometry.coordinates, `ИЗБРАННОЕ • ${meta.label}`, props.name || 'Точка');
      return;
    }
  }

  if (map.getLayer('poi-blips')) {
    const poiHits = map.queryRenderedFeatures(e.point, { layers: ['poi-blips'] });
    if (poiHits.length > 0) {
      const f = poiHits[0];
      const props = f.properties || {};
      const meta = getPoiCategoryMeta(props.class);
      const name = props['name:ru'] || props.name || meta.fallbackName;
      const coords =
        f.geometry?.type === 'Point' && Array.isArray(f.geometry.coordinates)
          ? f.geometry.coordinates
          : [e.lngLat.lng, e.lngLat.lat];
      openBlipPopup(coords, meta.category, name);
    }
  }
});

// Top Sheet Swipe Up/Down + Click Collapse
let sheetTouchStartY = null;
let sheetTouchCurrentY = null;

dom.hudPanel.addEventListener(
  'touchstart',
  (e) => {
    if (e.touches.length !== 1) return;
    if (e.target.closest('.search-results, input, .offline-progress')) return;
    sheetTouchStartY = e.touches[0].clientY;
    sheetTouchCurrentY = sheetTouchStartY;
  },
  { passive: true }
);

dom.hudPanel.addEventListener(
  'touchmove',
  (e) => {
    if (sheetTouchStartY === null || e.touches.length !== 1) return;
    sheetTouchCurrentY = e.touches[0].clientY;
  },
  { passive: true }
);

dom.hudPanel.addEventListener('touchend', () => {
  if (sheetTouchStartY === null || sheetTouchCurrentY === null) return;
  const deltaY = sheetTouchCurrentY - sheetTouchStartY;
  if (deltaY < -36) {
    setPanelCollapsed(true);
  } else if (deltaY > 36) {
    setPanelCollapsed(false);
  }
  sheetTouchStartY = null;
  sheetTouchCurrentY = null;
});

dom.hudHeader.addEventListener('click', (e) => {
  if (e.target === dom.btnCollapse || e.target === dom.btnSound) return;
  setPanelCollapsed(!dom.hudPanel.classList.contains('is-collapsed'));
});

dom.btnCollapse.addEventListener('click', (e) => {
  e.stopPropagation();
  playUiTickSound();
  setPanelCollapsed(!dom.hudPanel.classList.contains('is-collapsed'));
});

// Sound Toggles (header button + style submenu checkbox)
function toggleSoundSetting(nextValue) {
  setSoundEnabled(nextValue);
  updateSoundButtons();
  if (nextValue) playUiTickSound();
}

dom.btnSound.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleSoundSetting(!isSoundEnabled());
});

dom.optSound.addEventListener('change', () => {
  toggleSoundSetting(dom.optSound.checked);
});

// Compact Map Style Menu & Options
dom.btnStyleMenu.addEventListener('click', () => {
  playUiTickSound();
  const isHidden = dom.styleSubmenu.classList.toggle('hidden');
  dom.btnStyleMenu.setAttribute('aria-expanded', String(!isHidden));
});

function setMapMode(mode, persist = true) {
  state.mapMode = mode;
  dom.modeGtaBtn.classList.toggle('is-active', mode === 'gta');
  dom.modeSatBtn.classList.toggle('is-active', mode === 'satellite');
  dom.styleMenuLabel.textContent =
    mode === 'gta' ? 'СТИЛЬ КАРТЫ: GTA SA' : 'СТИЛЬ КАРТЫ: СПУТНИК';

  const isSat = mode === 'satellite';
  if (map.getLayer('satellite-layer')) {
    map.setLayoutProperty('satellite-layer', 'visibility', isSat ? 'visible' : 'none');
  }

  const roadLayers = ['road-dirt-fill', 'road-minor-fill', 'road-secondary-fill', 'road-major-fill'];
  const casingLayers = ['road-dirt-casing', 'road-minor-casing', 'road-secondary-casing', 'road-major-casing'];
  for (const id of roadLayers) {
    if (map.getLayer(id)) map.setPaintProperty(id, 'line-opacity', isSat ? 0.65 : 1);
  }
  for (const id of casingLayers) {
    if (map.getLayer(id)) map.setPaintProperty(id, 'line-opacity', isSat ? 0.72 : 1);
  }
  if (map.getLayer('building-3d')) {
    map.setPaintProperty('building-3d', 'fill-extrusion-opacity', isSat ? 0.62 : 1);
  }
  if (persist) savePrefs();
}

dom.modeGtaBtn.addEventListener('click', () => {
  playUiTickSound();
  setMapMode('gta');
});
dom.modeSatBtn.addEventListener('click', () => {
  playUiTickSound();
  setMapMode('satellite');
});

dom.optBuildings.addEventListener('change', () => {
  state.buildingsVisible = dom.optBuildings.checked;
  if (map.getLayer('building-3d')) {
    map.setLayoutProperty('building-3d', 'visibility', state.buildingsVisible ? 'visible' : 'none');
  }
  savePrefs();
});

dom.optBlips.addEventListener('change', () => {
  state.blipsVisible = dom.optBlips.checked;
  if (map.getLayer('poi-blips')) {
    map.setLayoutProperty('poi-blips', 'visibility', state.blipsVisible ? 'visible' : 'none');
  }
  savePrefs();
});

dom.optPlaces.addEventListener('change', () => {
  state.placesVisible = dom.optPlaces.checked;
  const vis = state.placesVisible ? 'visible' : 'none';
  for (const id of ['place-labels-districts', 'place-labels-city', 'peak-labels', 'water-labels']) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis);
  }
  savePrefs();
});

// 100% Offline Instant Search over pk-places.json (150ms debounce)
let searchDebounce = null;

async function runSearch() {
  const query = dom.searchInput.value.trim();
  if (!query) {
    dom.searchResults.classList.add('hidden');
    dom.searchResults.innerHTML = '';
    return;
  }

  dom.searchResults.classList.remove('hidden');

  try {
    const items = await searchOfflinePlaces(query, 10);
    dom.searchResults.innerHTML = '';

    if (items.length === 0) {
      dom.searchResults.innerHTML =
        '<li><span class="search-results__meta">Ничего не найдено в базе города</span></li>';
      return;
    }

    const frag = document.createDocumentFragment();
    for (const item of items) {
      const li = document.createElement('li');
      li.innerHTML = `
        <span class="search-results__name">${escapeHtml(item.title)}</span>
        <span class="search-results__meta">${escapeHtml(item.subtitle)}</span>
      `;
      li.addEventListener('click', () => {
        dom.searchResults.classList.add('hidden');
        dom.searchInput.value = item.title;
        dom.btnSearchClear.classList.toggle('hidden', !item.title);
        dom.searchInput.blur();
        playTargetSetSound();
        setDestination(item.lat, item.lon, item.label, true);
      });
      frag.appendChild(li);
    }
    dom.searchResults.appendChild(frag);
  } catch (err) {
    console.error(err);
    dom.searchResults.innerHTML =
      '<li><span class="search-results__meta">Ошибка локальной базы поиска</span></li>';
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

dom.searchInput.addEventListener('input', () => {
  clearTimeout(searchDebounce);
  dom.btnSearchClear.classList.toggle('hidden', !dom.searchInput.value);
  if (!dom.searchInput.value.trim()) {
    dom.searchResults.classList.add('hidden');
    dom.searchResults.innerHTML = '';
    return;
  }
  searchDebounce = setTimeout(runSearch, 150);
});

dom.btnSearchClear.addEventListener('click', () => {
  playUiTickSound();
  clearTimeout(searchDebounce);
  dom.searchInput.value = '';
  dom.btnSearchClear.classList.add('hidden');
  dom.searchResults.classList.add('hidden');
  dom.searchResults.innerHTML = '';
  dom.searchInput.focus();
});

dom.searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    clearTimeout(searchDebounce);
    runSearch();
  }
});

dom.btnSearch.addEventListener('click', () => {
  clearTimeout(searchDebounce);
  runSearch();
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-section')) {
    dom.searchResults.classList.add('hidden');
  }
});

// Route Details & Clear
dom.btnRouteDetails.addEventListener('click', () => {
  playUiTickSound();
  const isHidden = dom.routeDetailsBody.classList.toggle('hidden');
  dom.btnRouteDetails.setAttribute('aria-expanded', String(!isHidden));
});

dom.btnClear.addEventListener('click', async () => {
  playUiTickSound();
  if (state.tripActive) {
    await stopTrip();
  }
  clearDestinationAndRoute();
  setStatus('Удерживайте точку на карте (0.5 сек) или введите адрес');
});

// Bottom-Right Visual Toggle Switches
function setToggleState(btn, isOn) {
  btn.classList.toggle('is-on', isOn);
  btn.setAttribute('aria-pressed', String(isOn));
}

dom.btnGps.addEventListener('click', () => {
  playUiTickSound();
  if (state.gps.active) {
    if (Date.now() < state.manualCameraUntil) {
      clearManualCameraPause();
      centerCameraOnPlayer();
    } else if (state.tripActive) {
      stopTrip().then(() => stopGpsTracking(true));
    } else {
      stopGpsTracking(true);
    }
  } else {
    clearManualCameraPause();
    startGpsTracking();
    centerCameraOnPlayer();
  }
});

dom.btnToggleStreets.addEventListener('click', () => {
  playUiTickSound();
  state.streetLabelsVisible = !state.streetLabelsVisible;
  setToggleState(dom.btnToggleStreets, state.streetLabelsVisible);

  const visibility = state.streetLabelsVisible ? 'visible' : 'none';
  for (const layerId of ['road-labels-major', 'road-labels-streets']) {
    if (map.getLayer(layerId)) {
      map.setLayoutProperty(layerId, 'visibility', visibility);
    }
  }
  savePrefs();
});

function apply3dBuildingsHeight(is3d) {
  if (!map.getLayer('building-3d')) return;
  map.setPaintProperty(
    'building-3d',
    'fill-extrusion-height',
    is3d
      ? [
          'interpolate',
          ['linear'],
          ['zoom'],
          12,
          0,
          12.6,
          ['coalesce', ['get', 'render_height'], 12]
        ]
      : 0
  );
}

dom.btnToggle3d.addEventListener('click', () => {
  playUiTickSound();
  state.terrainEnabled = !state.terrainEnabled;
  setToggleState(dom.btnToggle3d, state.terrainEnabled);

  if (state.terrainEnabled) {
    map.setTerrain({ source: 'terrain-dem', exaggeration: 1.5 });
  } else {
    map.setTerrain(null);
  }
  apply3dBuildingsHeight(state.terrainEnabled);

  const cam = state.gps.active || state.tripActive
    ? computeDynamicCamera(state.playerPos.speedKmh, state.terrainEnabled)
    : { pitch: state.terrainEnabled ? START_PITCH : 0 };
  state.gps.lastCamPitch = cam.pitch;
  map.easeTo({ pitch: cam.pitch, duration: 480 });
  savePrefs();
});

// Auto-upgrade offline A* route to OSRM when back online
window.addEventListener('online', () => {
  if (state.pointB && state.route?.isOfflineRoad) {
    setStatus('Сеть восстановлена — обновление маршрута через OSRM...');
    calculateAndDrawRoute({ silentBanner: true, fitMap: false });
  }
});

// Offline Map Download (Petropavlovsk-Kamchatsky Grid zoom 11..15 + graphs/places)
let offlineDownloadAbort = null;

if (isOfflineMapCached()) {
  dom.btnDownloadMap.classList.add('is-cached');
  dom.btnDownloadMap.textContent = 'КАРТА В КЭШЕ ✓ (ОБНОВИТЬ)';
}

dom.btnDownloadMap.addEventListener('click', async () => {
  if (offlineDownloadAbort) {
    offlineDownloadAbort.abort();
    offlineDownloadAbort = null;
    dom.btnDownloadMap.textContent = 'СКАЧАТЬ КАРТУ ПК (ОФЛАЙН)';
    dom.offlineProgressText.textContent = 'Загрузка отменена';
    return;
  }

  playUiTickSound();
  offlineDownloadAbort = new AbortController();
  dom.offlineProgressWrap.classList.remove('hidden', 'is-done');
  dom.offlineProgressBar.style.transform = 'scaleX(0)';
  dom.offlineProgressText.textContent = 'Загрузка карты: 0%...';
  dom.btnDownloadMap.textContent = 'ОТМЕНИТЬ ЗАГРУЗКУ';

  try {
    loadRoadGraph().catch(() => {});
    loadOfflinePlaces().catch(() => {});

    await downloadPetropavlovskOfflineMap({
      signal: offlineDownloadAbort.signal,
      onProgress: (pct) => {
        dom.offlineProgressBar.style.transform = `scaleX(${pct / 100})`;
        dom.offlineProgressText.textContent =
          pct < 100 ? `Загрузка карты: ${pct}%...` : 'Карта в кэше';
      }
    });

    dom.offlineProgressWrap.classList.add('is-done');
    dom.offlineProgressText.textContent = 'Карта в кэше';
    dom.btnDownloadMap.classList.add('is-cached');
    dom.btnDownloadMap.textContent = 'КАРТА В КЭШЕ ✓ (ОБНОВИТЬ)';
    playArrivalSound();
    showGtaBanner('КАРТА В КЭШЕ', 'ГОРОД, ПОИСК И ДОРОГИ В ПАМЯТИ', 'finished');
  } catch (err) {
    if (err?.name !== 'AbortError') {
      dom.offlineProgressText.textContent = err?.message || 'Ошибка кэширования карты';
      dom.btnDownloadMap.textContent = 'СКАЧАТЬ КАРТУ ПК (ОФЛАЙН)';
    }
  } finally {
    offlineDownloadAbort = null;
  }
});
