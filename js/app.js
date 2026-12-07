/**
 * app.js — MAS Historic Map Tracer Studio Controller
 * - Pre-loaded with ONLY Case 01 (Bertram Thomas 1930–31) & Case 02 (H. St. John Philby 1932)
 *   as clean, lightweight public examples for GitHub Pages.
 * - Supports drag-and-drop of ANY custom archival map (.png/.jpg/.webp) & .GPX overlays.
 * - Georeferencing: Bounding Box, 3+ pt Affine, AND 4+ pt Thin-Plate Spline (TPS) Rubber-Sheet.
 * - Live Satellite QC Tab (Leaflet + ESRI World Imagery + calibrated archival map opacity overlay).
 * - Client-side BYOK Gemini Vision AI Assistant (Map Inspector, 1-Click Landmark GCPs, Drift QC).
 */

import {
  haversineKm,
  trackLengthKm,
  fitAffine,
  fitTPS,
  parseGpxXml,
  buildGpxXml,
  buildGeoJson,
} from "./geo-math.js";

import {
  getSavedApiKey,
  saveApiKey,
  getSavedModel,
  saveModel,
  aiAnalyzeMap,
  aiSuggestLandmarks,
  aiAuditTrace,
} from "./ai-assistant.js";

// Public GitHub Pages Demo Examples (ONLY Case 01 & Case 02)
const DEMO_MAPS = {
  case01_thomas: {
    name: "Case01_Bertram_Thomas_1930_1931",
    label: "Demo 01 — Bertram Thomas 1930–31 (RGS 1:3M)",
    src: "examples/case01_thomas_1931.jpg",
    demoGpx: "examples/case01_thomas_1931.gpx",
    lonMin: 45.00, lonMax: 61.00, latMin: 15.50, latMax: 27.00,
    desc: "Sept 1931 RGS 1:3,000,000 fold-out map (Dhufar/Salalah → Doha, 1,234.9 km, 58 days).",
  },
  case02_philby: {
    name: "Case02_Philby_1932",
    label: "Demo 02 — H. St. John Philby 1932 (RGS 1:2M)",
    src: "examples/case02_philby_1932.jpg",
    demoGpx: "examples/case02_philby_1932.gpx",
    lonMin: 45.20, lonMax: 52.00, latMin: 18.40, latMax: 26.20,
    desc: "Jan 1933 RGS 1:2,000,000 mosaic (Hufuf → Jabrin → Wabar → Shanna → As-Sulayyil, 2,128 km).",
  },
};

const LEG_COLORS = ["#10b981", "#38bdf8", "#f97316", "#ec4899", "#a855f7", "#eab308"];

// DOM refs
const canvas = document.getElementById("mapCanvas");
const ctx = canvas.getContext("2d");
const wrap = document.getElementById("canvasWrap");
const satWrap = document.getElementById("satWrap");
const hud = document.getElementById("hud");
const armedBanner = document.getElementById("armedBanner");
const toastEl = document.getElementById("toast");

// View & Editor State
let activeView = "trace"; // "trace" | "satellite"
let currentMapKey = "case01_thomas";
let currentMapName = DEMO_MAPS.case01_thomas.name;
let currentMapSrc = DEMO_MAPS.case01_thomas.src;
let img = new Image();
let imgLoaded = false;

let scale = 1.0, ox = 0, oy = 0;
let mode = "trace"; // "trace" | "wpt" | "gcp" | "pan"
let spaceDown = false, isPanning = false, dragMoved = false;
let panStartX = 0, panStartY = 0, panOx0 = 0, panOy0 = 0;

// Armed AI Landmark for 1-Click GCP Placement
let armedLandmark = null; // { name, lat, lon, idx }
let aiLandmarks = [];

// Calibration State
let cal = {
  lonMin: 45.00, lonMax: 61.00, latMin: 15.50, latMax: 27.00,
  gcps: [], // { name?, px, py, lat, lon }
  solverPref: "auto", // "auto" | "affine" | "tps"
  affine: null,
  tps: null,
};

let overlayGpx = { trks: [], wpts: [] };

let state = {
  legs: [
    { name: "Leg 1 — Main Route", color: LEG_COLORS[0], pts: [] },
    { name: "Leg 2 — Branch / Return", color: LEG_COLORS[1], pts: [] },
  ],
  activeLeg: 0,
  wpts: [],
};

// Leaflet Satellite QC state
let satMap = null;
let satLayers = { overlay: null, tracks: null, wpts: null, gcps: null, refGpx: null };

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toastEl.classList.remove("show"), 2600);
}

// ================= GEODETIC PROJECTION HELPERS =================
function activeModelType() {
  if (cal.solverPref === "tps" && cal.tps) return "tps";
  if (cal.solverPref === "affine" && cal.affine) return "affine";
  if (cal.solverPref === "auto") {
    if (cal.gcps.length >= 4 && cal.tps) return "tps";
    if (cal.gcps.length >= 3 && cal.affine) return "affine";
  }
  return "bbox";
}

function recomputeCalibration() {
  cal.affine = cal.gcps.length >= 3 ? fitAffine(cal.gcps) : null;
  cal.tps = cal.gcps.length >= 4 ? fitTPS(cal.gcps) : null;
  updateSidebar();
}

function pxToLatLon(px, py) {
  const m = activeModelType();
  if (m === "tps" && cal.tps) {
    const [lon, lat] = cal.tps.fwd.eval(px, py);
    return { lat, lon };
  }
  if (m === "affine" && cal.affine) {
    const [a, b, c, d, e, f] = cal.affine.fwd;
    return { lon: a * px + b * py + c, lat: d * px + e * py + f };
  }
  const lon = cal.lonMin + (px / img.width) * (cal.lonMax - cal.lonMin);
  const lat = cal.latMax - (py / img.height) * (cal.latMax - cal.latMin);
  return { lat, lon };
}

function latLonToPx(lat, lon) {
  const m = activeModelType();
  if (m === "tps" && cal.tps) {
    const [px, py] = cal.tps.inv.eval(lon, lat);
    return { px, py };
  }
  if (m === "affine" && cal.affine) {
    const [A, B, C, D, E, F] = cal.affine.inv;
    return { px: A * lon + B * lat + C, py: D * lon + E * lat + F };
  }
  const px = ((lon - cal.lonMin) / (cal.lonMax - cal.lonMin)) * img.width;
  const py = ((cal.latMax - lat) / (cal.latMax - cal.latMin)) * img.height;
  return { px, py };
}

function screenToImg(sx, sy) { return { px: (sx - ox) / scale, py: (sy - oy) / scale }; }
function imgToScreen(px, py) { return { sx: ox + px * scale, sy: oy + py * scale }; }

function syncBBoxInputs() {
  document.getElementById("inLonMin").value = cal.lonMin;
  document.getElementById("inLonMax").value = cal.lonMax;
  document.getElementById("inLatMin").value = cal.latMin;
  document.getElementById("inLatMax").value = cal.latMax;
}

function saveLocal() {
  try {
    localStorage.setItem("mas_gh_tracer_v1_" + currentMapKey, JSON.stringify({
      state,
      cal: { lonMin: cal.lonMin, lonMax: cal.lonMax, latMin: cal.latMin, latMax: cal.latMax, gcps: cal.gcps, solverPref: cal.solverPref },
    }));
  } catch {}
}

function loadLocal() {
  try {
    const raw = localStorage.getItem("mas_gh_tracer_v1_" + currentMapKey);
    if (!raw) return false;
    const saved = JSON.parse(raw);
    if (saved?.state?.legs) state = saved.state;
    if (saved?.cal) {
      cal.lonMin = saved.cal.lonMin ?? cal.lonMin;
      cal.lonMax = saved.cal.lonMax ?? cal.lonMax;
      cal.latMin = saved.cal.latMin ?? cal.latMin;
      cal.latMax = saved.cal.latMax ?? cal.latMax;
      cal.gcps = saved.cal.gcps || [];
      cal.solverPref = saved.cal.solverPref || "auto";
    }
    return true;
  } catch { return false; }
}

// ================= CANVAS RENDERING =================
function resize() {
  const rect = wrap.getBoundingClientRect();
  canvas.width = Math.max(1, rect.width * devicePixelRatio);
  canvas.height = Math.max(1, rect.height * devicePixelRatio);
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  draw();
}

function fitToView() {
  if (!imgLoaded) return;
  const rect = wrap.getBoundingClientRect();
  scale = Math.min(rect.width / img.width, rect.height / img.height) * 0.96;
  ox = (rect.width - img.width * scale) / 2;
  oy = (rect.height - img.height * scale) / 2;
  draw();
}

function draw() {
  const rect = wrap.getBoundingClientRect();
  ctx.clearRect(0, 0, rect.width, rect.height);
  if (!imgLoaded) {
    ctx.fillStyle = "#94a3b8";
    ctx.font = "14px sans-serif";
    ctx.fillText("Loading archival map... (or drag & drop any .png / .jpg map here)", 24, 42);
    return;
  }
  // Archival map sheet with subtle parchment elevation shadow over the topo-line drafting table
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
  ctx.shadowBlur = 24;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 8;
  ctx.drawImage(img, ox, oy, img.width * scale, img.height * scale);
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = "rgba(197, 160, 89, 0.45)";
  ctx.lineWidth = 1.2;
  ctx.strokeRect(ox, oy, img.width * scale, img.height * scale);
  ctx.restore();

  // Reference GPX overlay (dashed gold)
  if (overlayGpx.trks.length) {
    ctx.save();
    ctx.setLineDash([7, 5]);
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2.6;
    for (const trk of overlayGpx.trks) {
      if (trk.pts.length < 2) continue;
      ctx.beginPath();
      trk.pts.forEach((p, idx) => {
        const { px, py } = latLonToPx(p.lat, p.lon);
        const { sx, sy } = imgToScreen(px, py);
        if (idx === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      });
      ctx.stroke();
    }
    ctx.restore();
  }
  for (const w of overlayGpx.wpts) {
    const { px, py } = latLonToPx(w.lat, w.lon);
    const { sx, sy } = imgToScreen(px, py);
    ctx.beginPath();
    ctx.arc(sx, sy, 4, 0, Math.PI * 2);
    ctx.fillStyle = "#f59e0b";
    ctx.fill();
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // User Traced Legs
  state.legs.forEach((leg, li) => {
    if (!leg.pts.length) return;
    ctx.save();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = li === state.activeLeg ? 5.2 : 3.2;
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    ctx.beginPath();
    leg.pts.forEach((p, i) => {
      const { px, py } = latLonToPx(p.lat, p.lon);
      const { sx, sy } = imgToScreen(px, py);
      if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
    });
    ctx.stroke();

    ctx.strokeStyle = leg.color;
    ctx.lineWidth = li === state.activeLeg ? 2.9 : 1.9;
    ctx.stroke();

    leg.pts.forEach((p, i) => {
      const { px, py } = latLonToPx(p.lat, p.lon);
      const { sx, sy } = imgToScreen(px, py);
      ctx.beginPath();
      ctx.arc(sx, sy, i === leg.pts.length - 1 && li === state.activeLeg ? 4.8 : 3.0, 0, Math.PI * 2);
      ctx.fillStyle = i === 0 ? "#ffffff" : leg.color;
      ctx.fill();
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 1.2;
      ctx.stroke();
    });
    ctx.restore();
  });

  // User Named Waypoints
  state.wpts.forEach(w => {
    const { px, py } = latLonToPx(w.lat, w.lon);
    const { sx, sy } = imgToScreen(px, py);
    ctx.save();
    ctx.beginPath();
    ctx.arc(sx, sy, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = "#fbbf24";
    ctx.fill();
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.font = "bold 11px sans-serif";
    const tw = ctx.measureText(w.name).width;
    ctx.fillStyle = "rgba(15,23,42,0.88)";
    ctx.fillRect(sx + 8, sy - 9, tw + 8, 17);
    ctx.fillStyle = "#fef3c7";
    ctx.fillText(w.name, sx + 12, sy + 3);
    ctx.restore();
  });

  // GCP Calibration Crosshairs
  cal.gcps.forEach((g, idx) => {
    const { sx, sy } = imgToScreen(g.px, g.py);
    ctx.save();
    ctx.strokeStyle = "#c084fc";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sx - 9, sy); ctx.lineTo(sx + 9, sy);
    ctx.moveTo(sx, sy - 9); ctx.lineTo(sx, sy + 9);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = "#7c3aed";
    ctx.fill();
    const tag = g.name ? `G${idx + 1} ${g.name}` : `G${idx + 1}`;
    ctx.font = "bold 10.5px sans-serif";
    const tw = ctx.measureText(tag).width;
    ctx.fillStyle = "rgba(88,28,135,0.92)";
    ctx.fillRect(sx + 8, sy - 11, tw + 8, 16);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(tag, sx + 12, sy + 1);
    ctx.restore();
  });
}

// ================= SIDEBAR & UI UPDATES =================
function updateSidebar() {
  const leg = state.legs[state.activeLeg];
  document.getElementById("stLeg").textContent = leg.name;
  document.getElementById("stPts").textContent = leg.pts.length;
  document.getElementById("stKm").textContent = trackLengthKm(leg.pts).toFixed(1) + " km";
  const tot = state.legs.reduce((s, l) => s + trackLengthKm(l.pts), 0);
  document.getElementById("stTotKm").textContent = tot.toFixed(1) + " km";

  const mType = activeModelType();
  const calModeEl = document.getElementById("calMode");
  const calRmsEl = document.getElementById("calRms");
  const calStatusEl = document.getElementById("calStatus");

  if (mType === "tps" && cal.tps) {
    calModeEl.textContent = "Thin-Plate Spline (TPS)";
    calRmsEl.textContent = `${cal.gcps.length} GCPs | ${cal.tps.rmsPx.toFixed(2)} px (${cal.tps.rmsKm.toFixed(2)} km)`;
    calStatusEl.textContent = "TPS Warped";
    calStatusEl.className = "badge-ai";
  } else if (mType === "affine" && cal.affine) {
    calModeEl.textContent = "Affine Least-Squares";
    calRmsEl.textContent = `${cal.gcps.length} GCPs | ${cal.affine.rmsPx.toFixed(2)} px (${cal.affine.rmsKm.toFixed(2)} km)`;
    calStatusEl.textContent = "Affine Locked";
    calStatusEl.className = "badge-ok";
  } else {
    calModeEl.textContent = "Bounding Box";
    calRmsEl.textContent = cal.gcps.length ? `${cal.gcps.length}/3 GCPs (add ${3 - cal.gcps.length} more)` : "Rectified BBox";
    calStatusEl.textContent = "BBox Ready";
    calStatusEl.className = "badge-ok";
  }

  // Solver toggle selector
  document.getElementById("solverSelect").value = cal.solverPref;

  // GCP list
  const gcpList = document.getElementById("gcpList");
  gcpList.innerHTML = "";
  cal.gcps.forEach((g, idx) => {
    const div = document.createElement("div");
    div.className = "list-row";
    div.innerHTML = `<span><b>G${idx + 1}</b> ${g.name ? g.name + " · " : ""}${g.lat.toFixed(3)}N, ${g.lon.toFixed(3)}E</span><button class="mini-btn">×</button>`;
    div.querySelector("button").onclick = () => {
      cal.gcps.splice(idx, 1);
      recomputeCalibration();
      saveLocal();
      draw();
    };
    gcpList.appendChild(div);
  });

  // Leg list
  const legList = document.getElementById("legList");
  legList.innerHTML = "";
  state.legs.forEach((l, i) => {
    const d = document.createElement("div");
    d.className = "leg-item" + (i === state.activeLeg ? " selected" : "");
    d.innerHTML = `<span><span class="swatch" style="background:${l.color}"></span>${l.name}</span><span>${l.pts.length} pts · ${trackLengthKm(l.pts).toFixed(0)} km</span>`;
    d.onclick = () => { state.activeLeg = i; updateSidebar(); draw(); };
    legList.appendChild(d);
  });

  // Waypoint list
  document.getElementById("wptCount").textContent = state.wpts.length;
  const wptList = document.getElementById("wptList");
  wptList.innerHTML = "";
  state.wpts.forEach((w, idx) => {
    const d = document.createElement("div");
    d.className = "list-row";
    d.innerHTML = `<span><b>${w.name}</b> (${w.lat.toFixed(3)}, ${w.lon.toFixed(3)})</span><button class="mini-btn">×</button>`;
    d.querySelector("button").onclick = () => { state.wpts.splice(idx, 1); saveLocal(); updateSidebar(); draw(); };
    wptList.appendChild(d);
  });
}

function setMode(m) {
  mode = m;
  if (m !== "gcp") clearArmedLandmark();
  document.getElementById("btnTrace").className = m === "trace" ? "active" : "";
  document.getElementById("btnWpt").className = m === "wpt" ? "wpt-active" : "";
  document.getElementById("btnGcp").className = m === "gcp" ? "gcp-active" : "";
  document.getElementById("btnPan").className = m === "pan" ? "active" : "";
  wrap.style.cursor = m === "pan" ? "grab" : "crosshair";
}

function armLandmarkForGcp(lm, idx) {
  armedLandmark = { ...lm, idx };
  mode = "gcp";
  document.getElementById("btnTrace").className = "";
  document.getElementById("btnWpt").className = "";
  document.getElementById("btnGcp").className = "gcp-active";
  document.getElementById("btnPan").className = "";
  armedBanner.textContent = `Click "${lm.name}" (${lm.lat.toFixed(3)}N, ${lm.lon.toFixed(3)}E) on the map to lock GCP — Esc to cancel`;
  armedBanner.style.display = "block";
  switchMainView("trace");
}

function clearArmedLandmark() {
  armedLandmark = null;
  armedBanner.style.display = "none";
}

// ================= LEAFLET LIVE SATELLITE QC =================
function initSatMapIfNeeded() {
  if (satMap || typeof L === "undefined") return;
  satMap = L.map("satMap", { center: [21.5, 51.0], zoom: 6, zoomControl: true });

  const esriSat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
    attribution: "Esri World Imagery", maxZoom: 19,
  });
  const esriLabels = L.tileLayer("https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 19,
  });
  const osm = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "OpenStreetMap", maxZoom: 19,
  });
  const esriTopo = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}", {
    attribution: "Esri Topo", maxZoom: 19,
  });

  esriSat.addTo(satMap);
  esriLabels.addTo(satMap);
  L.control.layers({ "ESRI Satellite": esriSat, "OpenStreetMap": osm, "ESRI Topo": esriTopo }, { "Place Labels": esriLabels }, { position: "topleft" }).addTo(satMap);

  satLayers.tracks = L.layerGroup().addTo(satMap);
  satLayers.refGpx = L.layerGroup().addTo(satMap);
  satLayers.wpts = L.layerGroup().addTo(satMap);
  satLayers.gcps = L.layerGroup().addTo(satMap);
}

function refreshSatelliteView() {
  initSatMapIfNeeded();
  if (!satMap) return;
  satMap.invalidateSize();

  // Compute image corner bounds from active calibration
  if (satLayers.overlay) { satMap.removeLayer(satLayers.overlay); satLayers.overlay = null; }
  if (imgLoaded && currentMapSrc) {
    const c1 = pxToLatLon(0, 0);
    const c2 = pxToLatLon(img.width, img.height);
    const sw = [Math.min(c1.lat, c2.lat), Math.min(c1.lon, c2.lon)];
    const ne = [Math.max(c1.lat, c2.lat), Math.max(c1.lon, c2.lon)];
    const opacity = parseFloat(document.getElementById("satOpacity").value);
    satLayers.overlay = L.imageOverlay(currentMapSrc, [sw, ne], { opacity }).addTo(satMap);
    satMap.fitBounds([sw, ne], { padding: [20, 20] });
  }

  satLayers.tracks.clearLayers();
  satLayers.refGpx.clearLayers();
  satLayers.wpts.clearLayers();
  satLayers.gcps.clearLayers();

  // Reference GPX (dashed gold)
  for (const trk of overlayGpx.trks) {
    if (trk.pts.length < 2) continue;
    L.polyline(trk.pts.map(p => [p.lat, p.lon]), { color: "#f59e0b", weight: 2.5, dashArray: "6 5", opacity: 0.9 })
      .bindPopup(`<b>Overlay:</b> ${trk.name}`)
      .addTo(satLayers.refGpx);
  }

  // User Traced Legs
  for (const leg of state.legs) {
    if (leg.pts.length < 2) continue;
    L.polyline(leg.pts.map(p => [p.lat, p.lon]), { color: "#ffffff", weight: 5, opacity: 0.85 }).addTo(satLayers.tracks);
    L.polyline(leg.pts.map(p => [p.lat, p.lon]), { color: leg.color, weight: 3 })
      .bindPopup(`<b>${leg.name}</b><br>${leg.pts.length} pts · ${trackLengthKm(leg.pts).toFixed(1)} km`)
      .addTo(satLayers.tracks);
  }

  // User Waypoints
  for (const w of state.wpts) {
    L.circleMarker([w.lat, w.lon], { radius: 6, fillColor: "#fbbf24", color: "#0f172a", weight: 1.8, fillOpacity: 1 })
      .bindPopup(`<b>${w.name}</b><br>${w.lat.toFixed(5)}N, ${w.lon.toFixed(5)}E`)
      .addTo(satLayers.wpts);
  }

  // GCP Anchors
  cal.gcps.forEach((g, idx) => {
    L.circleMarker([g.lat, g.lon], { radius: 6, fillColor: "#a855f7", color: "#ffffff", weight: 1.8, fillOpacity: 1 })
      .bindPopup(`<b>GCP ${idx + 1}${g.name ? ": " + g.name : ""}</b><br>${g.lat.toFixed(4)}N, ${g.lon.toFixed(4)}E`)
      .addTo(satLayers.gcps);
  });
}

function switchMainView(view) {
  activeView = view;
  document.getElementById("tabViewTrace").classList.toggle("active", view === "trace");
  document.getElementById("tabViewSat").classList.toggle("active", view === "satellite");
  wrap.style.display = view === "trace" ? "block" : "none";
  satWrap.style.display = view === "satellite" ? "block" : "none";
  if (view === "satellite") {
    refreshSatelliteView();
  } else {
    resize();
  }
}

// ================= MAP & GPX LOADING =================
function loadDemoMap(key, autoLoadDemoGpx = false) {
  const m = DEMO_MAPS[key];
  if (!m) return;
  currentMapKey = key;
  currentMapName = m.name;
  currentMapSrc = m.src;
  overlayGpx = { trks: [], wpts: [] };
  cal = { lonMin: m.lonMin, lonMax: m.lonMax, latMin: m.latMin, latMax: m.latMax, gcps: [], solverPref: "auto", affine: null, tps: null };
  state = {
    legs: [
      { name: "Leg 1 — Main Route", color: LEG_COLORS[0], pts: [] },
      { name: "Leg 2 — Branch / Return", color: LEG_COLORS[1], pts: [] },
    ],
    activeLeg: 0,
    wpts: [],
  };
  loadLocal();
  syncBBoxInputs();
  recomputeCalibration();

  imgLoaded = false;
  img = new Image();
  img.onload = () => {
    imgLoaded = true;
    fitToView();
    if (activeView === "satellite") refreshSatelliteView();
  };
  img.src = m.src;

  if (autoLoadDemoGpx && m.demoGpx) {
    loadDemoGpxOverlay(m.demoGpx);
  }
}

async function loadDemoGpxOverlay(gpxUrl) {
  try {
    const res = await fetch(gpxUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const txt = await res.text();
    overlayGpx = parseGpxXml(txt);
    draw();
    if (activeView === "satellite") refreshSatelliteView();
    showToast(`Loaded demo GPX overlay (${overlayGpx.trks.length} track(s), ${overlayGpx.wpts.length} waypoints)`);
  } catch (err) {
    showToast("Could not fetch demo GPX (use + Overlay GPX if opening via file://)");
  }
}

function loadCustomImageFile(file) {
  const reader = new FileReader();
  reader.onload = ev => {
    currentMapKey = "custom_" + file.name.replace(/[^a-z0-9]/gi, "_");
    currentMapName = file.name.replace(/\.[^.]+$/, "") + "_Traced";
    currentMapSrc = ev.target.result;
    overlayGpx = { trks: [], wpts: [] };
    cal = { lonMin: 45.0, lonMax: 58.0, latMin: 16.0, latMax: 26.0, gcps: [], solverPref: "auto", affine: null, tps: null };
    state = { legs: [{ name: "Leg 1 — Main Route", color: LEG_COLORS[0], pts: [] }], activeLeg: 0, wpts: [] };
    loadLocal();
    syncBBoxInputs();
    recomputeCalibration();
    imgLoaded = false;
    img = new Image();
    img.onload = () => {
      imgLoaded = true;
      fitToView();
      showToast(`Loaded "${file.name}" — use AI Assistant or Set GCPs (G) to calibrate!`);
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
}

// ================= POINTER & KEYBOARD INTERACTION =================
wrap.addEventListener("wheel", e => {
  e.preventDefault();
  const rect = wrap.getBoundingClientRect();
  const mx = e.clientX - rect.left, my = e.clientY - rect.top;
  const f = e.deltaY < 0 ? 1.15 : 1 / 1.15;
  const ns = Math.max(0.12, Math.min(8.0, scale * f));
  ox = mx - (mx - ox) * (ns / scale);
  oy = my - (my - oy) * (ns / scale);
  scale = ns;
  draw();
}, { passive: false });

wrap.addEventListener("contextmenu", e => e.preventDefault());

wrap.addEventListener("mousedown", e => {
  if (!imgLoaded) return;
  const rect = wrap.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  if (e.button === 2 || mode === "pan" || spaceDown) {
    isPanning = true; dragMoved = false;
    panStartX = e.clientX; panStartY = e.clientY;
    panOx0 = ox; panOy0 = oy;
    wrap.style.cursor = "grabbing";
    return;
  }
  if (e.button === 0) {
    const { px, py } = screenToImg(sx, sy);
    if (px < 0 || py < 0 || px > img.width || py > img.height) return;

    if (mode === "gcp") {
      if (armedLandmark) {
        cal.gcps.push({ name: armedLandmark.name, px, py, lat: armedLandmark.lat, lon: armedLandmark.lon });
        if (aiLandmarks[armedLandmark.idx]) aiLandmarks[armedLandmark.idx].placed = true;
        renderAiLandmarks();
        clearArmedLandmark();
        recomputeCalibration();
        saveLocal();
        draw();
        showToast(`Locked GCP: ${cal.gcps[cal.gcps.length - 1].name}`);
        return;
      }
      const cur = pxToLatLon(px, py);
      const ans = prompt("Enter known WGS84 Lat, Lon (e.g. 23.1333, 53.7667):", `${cur.lat.toFixed(4)}, ${cur.lon.toFixed(4)}`);
      if (!ans) return;
      const parts = ans.split(/[,\s]+/).map(Number).filter(v => !isNaN(v));
      if (parts.length >= 2) {
        cal.gcps.push({ px, py, lat: parts[0], lon: parts[1] });
        recomputeCalibration();
        saveLocal();
        draw();
      }
      return;
    }

    const ll = pxToLatLon(px, py);
    if (mode === "trace") {
      state.legs[state.activeLeg].pts.push(ll);
    } else if (mode === "wpt") {
      const name = prompt("Well / Camp / Station Name:", `WPT ${state.wpts.length + 1}`);
      if (name && name.trim()) state.wpts.push({ name: name.trim(), lat: ll.lat, lon: ll.lon });
    }
    saveLocal();
    updateSidebar();
    draw();
  }
});

window.addEventListener("mousemove", e => {
  if (!imgLoaded) return;
  const rect = wrap.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  if (isPanning) {
    const dx = e.clientX - panStartX, dy = e.clientY - panStartY;
    if (Math.hypot(dx, dy) > 3) dragMoved = true;
    ox = panOx0 + dx; oy = panOy0 + dy;
    draw();
    return;
  }
  const { px, py } = screenToImg(sx, sy);
  if (px >= 0 && py >= 0 && px <= img.width && py <= img.height) {
    const ll = pxToLatLon(px, py);
    hud.textContent = `Lat: ${ll.lat.toFixed(4)}°N , Lon: ${ll.lon.toFixed(4)}°E  |  Mode: ${activeModelType().toUpperCase()}  |  Zoom: ${Math.round(scale * 100)}%`;
  }
});

window.addEventListener("mouseup", () => {
  if (isPanning) {
    isPanning = false;
    wrap.style.cursor = mode === "pan" ? "grab" : "crosshair";
  }
});

window.addEventListener("keydown", e => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") return;
  if (e.code === "Escape" && armedLandmark) { clearArmedLandmark(); return; }
  if (e.code === "Space") { spaceDown = true; wrap.style.cursor = "grab"; }
  if (e.key === "z" || e.key === "Z") { state.legs[state.activeLeg].pts.pop(); saveLocal(); updateSidebar(); draw(); }
  if (e.key === "f" || e.key === "F") fitToView();
  if (e.key === "t" || e.key === "T") setMode("trace");
  if (e.key === "w" || e.key === "W") setMode("wpt");
  if (e.key === "g" || e.key === "G") setMode("gcp");
});

window.addEventListener("keyup", e => {
  if (e.code === "Space") { spaceDown = false; wrap.style.cursor = mode === "pan" ? "grab" : "crosshair"; }
});

// Drag & Drop Map or GPX
wrap.addEventListener("dragover", e => { e.preventDefault(); wrap.classList.add("dragover"); });
wrap.addEventListener("dragleave", () => wrap.classList.remove("dragover"));
wrap.addEventListener("drop", e => {
  e.preventDefault();
  wrap.classList.remove("dragover");
  const file = e.dataTransfer.files[0];
  if (!file) return;
  if (file.name.toLowerCase().endsWith(".gpx")) {
    const r = new FileReader();
    r.onload = ev => { overlayGpx = parseGpxXml(ev.target.result); draw(); showToast(`Loaded GPX overlay: ${file.name}`); };
    r.readAsText(file);
  } else if (file.type.startsWith("image/")) {
    loadCustomImageFile(file);
  }
});

// ================= AI ASSISTANT UI WIRING =================
function renderAiLandmarks() {
  const box = document.getElementById("aiLandmarkList");
  box.innerHTML = "";
  if (!aiLandmarks.length) return;
  aiLandmarks.forEach((lm, idx) => {
    const row = document.createElement("div");
    row.className = "lm-item" + (lm.placed ? " placed" : "");
    row.innerHTML = `<div><b>${lm.name}</b><div style="color:#94a3b8;font-size:10px">${Number(lm.lat).toFixed(3)}N, ${Number(lm.lon).toFixed(3)}E · ${lm.hint || ""}</div></div><button class="mini-btn">${lm.placed ? "✓" : "Place GCP"}</button>`;
    row.querySelector("button").onclick = () => armLandmarkForGcp(lm, idx);
    box.appendChild(row);
  });
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
}

// ================= WIRE CONTROLS =================
document.getElementById("mapSelect").onchange = e => loadDemoMap(e.target.value, false);
document.getElementById("btnLoadDemoGpx").onclick = () => {
  const m = DEMO_MAPS[currentMapKey];
  if (m?.demoGpx) loadDemoGpxOverlay(m.demoGpx);
  else showToast("Demo GPX is available for Demo 01 (Thomas) & Demo 02 (Philby).");
};
document.getElementById("btnLoadMap").onclick = () => document.getElementById("fileMapInput").click();
document.getElementById("fileMapInput").onchange = e => { if (e.target.files[0]) loadCustomImageFile(e.target.files[0]); };
document.getElementById("btnLoadGPX").onclick = () => document.getElementById("fileGpxInput").click();
document.getElementById("fileGpxInput").onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = ev => { overlayGpx = parseGpxXml(ev.target.result); draw(); if (activeView === "satellite") refreshSatelliteView(); showToast(`Loaded GPX overlay: ${f.name}`); };
  r.readAsText(f);
};

document.getElementById("tabViewTrace").onclick = () => switchMainView("trace");
document.getElementById("tabViewSat").onclick = () => switchMainView("satellite");
document.getElementById("satOpacity").oninput = e => {
  document.getElementById("satOpacityVal").textContent = Math.round(e.target.value * 100) + "%";
  if (satLayers.overlay) satLayers.overlay.setOpacity(parseFloat(e.target.value));
};

// Sidebar sub-tabs
document.querySelectorAll(".side-tab").forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll(".side-tab").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".side-pane").forEach(p => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.pane).classList.add("active");
  };
});

document.getElementById("btnTrace").onclick = () => setMode("trace");
document.getElementById("btnWpt").onclick = () => setMode("wpt");
document.getElementById("btnGcp").onclick = () => setMode("gcp");
document.getElementById("btnPan").onclick = () => setMode("pan");
document.getElementById("btnUndo").onclick = () => { state.legs[state.activeLeg].pts.pop(); saveLocal(); updateSidebar(); draw(); };
document.getElementById("btnFit").onclick = fitToView;
document.getElementById("btnNewLeg").onclick = () => {
  const name = prompt("New Leg Name:", `Leg ${state.legs.length + 1}`);
  if (!name) return;
  state.legs.push({ name: name.trim(), color: LEG_COLORS[state.legs.length % LEG_COLORS.length], pts: [] });
  state.activeLeg = state.legs.length - 1;
  saveLocal(); updateSidebar(); draw();
};

document.getElementById("solverSelect").onchange = e => {
  cal.solverPref = e.target.value;
  saveLocal();
  updateSidebar();
  draw();
  if (activeView === "satellite") refreshSatelliteView();
};

document.getElementById("btnApplyBBox").onclick = () => {
  cal.lonMin = parseFloat(document.getElementById("inLonMin").value);
  cal.lonMax = parseFloat(document.getElementById("inLonMax").value);
  cal.latMin = parseFloat(document.getElementById("inLatMin").value);
  cal.latMax = parseFloat(document.getElementById("inLatMax").value);
  saveLocal(); updateSidebar(); draw();
  if (activeView === "satellite") refreshSatelliteView();
  showToast("Applied Bounding Box bounds.");
};

document.getElementById("btnClearGcps").onclick = () => {
  cal.gcps = [];
  aiLandmarks.forEach(l => l.placed = false);
  renderAiLandmarks();
  recomputeCalibration();
  saveLocal(); draw();
};

document.getElementById("btnSaveCal").onclick = () => {
  const payload = { map: currentMapName, mode: activeModelType(), bounds: { lonMin: cal.lonMin, lonMax: cal.lonMax, latMin: cal.latMin, latMax: cal.latMax }, gcps: cal.gcps };
  downloadFile(currentMapName + "_calibration.json", JSON.stringify(payload, null, 2), "application/json");
};

document.getElementById("btnExportGPX").onclick = () => {
  const tot = state.legs.reduce((s, l) => s + l.pts.length, 0);
  if (!tot && !state.wpts.length) { alert("Trace at least 1 route point or drop a waypoint first!"); return; }
  const xml = buildGpxXml(currentMapName, state.legs, state.wpts, `Calibration: ${activeModelType().toUpperCase()} (${cal.gcps.length} GCPs)`);
  downloadFile(currentMapName + ".gpx", xml, "application/gpx+xml");
};

document.getElementById("btnExportGeoJSON").onclick = () => {
  downloadFile(currentMapName + ".geojson", buildGeoJson(state.legs, state.wpts), "application/geo+json");
};

document.getElementById("btnClear").onclick = () => {
  if (!confirm("Clear all traced legs and waypoints for this map?")) return;
  state.legs.forEach(l => l.pts = []);
  state.wpts = [];
  saveLocal(); updateSidebar(); draw();
};

// AI Credentials & Actions
const apiKeyInput = document.getElementById("inApiKey");
const modelSelect = document.getElementById("inAiModel");
apiKeyInput.value = getSavedApiKey();
modelSelect.value = getSavedModel();

document.getElementById("btnSaveKey").onclick = () => {
  saveApiKey(apiKeyInput.value);
  saveModel(modelSelect.value);
  showToast(apiKeyInput.value.trim() ? "Gemini API key saved locally in browser." : "API key cleared.");
};

document.getElementById("btnClearKey").onclick = () => {
  apiKeyInput.value = "";
  saveApiKey("");
  showToast("Gemini API key removed from browser storage.");
};

document.getElementById("btnAiAnalyze").onclick = async () => {
  if (!imgLoaded) return;
  const btn = document.getElementById("btnAiAnalyze");
  const out = document.getElementById("aiOutput");
  btn.disabled = true;
  out.textContent = "Analyzing archival map with Gemini Vision...";
  try {
    saveApiKey(apiKeyInput.value);
    saveModel(modelSelect.value);
    const res = await aiAnalyzeMap(img, apiKeyInput.value.trim(), modelSelect.value);
    out.textContent =
      `Title: ${res.title || "—"}\n` +
      `Author/Explorer: ${res.explorer_or_author || "—"} (${res.year || "—"})\n` +
      `Scale: ${res.scale || "—"} | Region: ${res.region || "—"}\n` +
      `Projection: ${res.projection_note || "—"}\n` +
      `Est. Bounds: ${res.bounds?.lonMin}°E–${res.bounds?.lonMax}°E, ${res.bounds?.latMin}°N–${res.bounds?.latMax}°N\n\n` +
      `${res.route_summary || ""}`;
    if (res.bounds && isFinite(res.bounds.lonMin) && isFinite(res.bounds.lonMax)) {
      const applyBtn = document.getElementById("btnApplyAiBounds");
      applyBtn.style.display = "inline-block";
      applyBtn.onclick = () => {
        cal.lonMin = Number(res.bounds.lonMin);
        cal.lonMax = Number(res.bounds.lonMax);
        cal.latMin = Number(res.bounds.latMin);
        cal.latMax = Number(res.bounds.latMax);
        syncBBoxInputs();
        saveLocal(); updateSidebar(); draw();
        showToast("Applied AI-estimated map bounds!");
      };
    }
  } catch (err) {
    out.textContent = "Error: " + err.message;
  } finally {
    btn.disabled = false;
  }
};

document.getElementById("btnAiLandmarks").onclick = async () => {
  if (!imgLoaded) return;
  const btn = document.getElementById("btnAiLandmarks");
  const out = document.getElementById("aiOutput");
  btn.disabled = true;
  out.textContent = "Identifying physical landmarks & WGS84 coordinates with Gemini Vision...";
  try {
    saveApiKey(apiKeyInput.value);
    saveModel(modelSelect.value);
    const res = await aiSuggestLandmarks(img, apiKeyInput.value.trim(), modelSelect.value);
    aiLandmarks = (res.landmarks || []).map(l => ({ ...l, placed: false }));
    renderAiLandmarks();
    out.textContent = `Found ${aiLandmarks.length} landmarks! Click "Place GCP" next to any landmark below, then click its location on the map. (3+ GCPs = Affine, 4+ GCPs = Thin-Plate Spline!)`;
  } catch (err) {
    out.textContent = "Error: " + err.message;
  } finally {
    btn.disabled = false;
  }
};

document.getElementById("btnAiAudit").onclick = async () => {
  if (!imgLoaded) return;
  const btn = document.getElementById("btnAiAudit");
  const out = document.getElementById("aiOutput");
  btn.disabled = true;
  out.textContent = "Auditing calibration & traced route with Gemini Vision...";
  try {
    saveApiKey(apiKeyInput.value);
    saveModel(modelSelect.value);
    const summary = {
      map: currentMapName,
      calibration_mode: activeModelType(),
      gcp_count: cal.gcps.length,
      gcps: cal.gcps.map(g => ({ name: g.name, lat: g.lat, lon: g.lon })),
      legs: state.legs.map(l => ({ name: l.name, points: l.pts.length, length_km: Number(trackLengthKm(l.pts).toFixed(1)) })),
      waypoints: state.wpts,
    };
    const report = await aiAuditTrace(img, apiKeyInput.value.trim(), modelSelect.value, summary);
    out.textContent = report;
  } catch (err) {
    out.textContent = "Error: " + err.message;
  } finally {
    btn.disabled = false;
  }
};

window.addEventListener("resize", resize);
resize();
loadDemoMap("case01_thomas", true);
