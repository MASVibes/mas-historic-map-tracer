<p align="center">
  <img alt="MAS Historic Map Tracer" src="https://raw.githubusercontent.com/MASVibes/MASVibes/main/assets/repo-header-tracer.png" width="100%" />
</p>

# MAS Historic Map Tracer

**Zero-Backend, AI-Assisted Archival Map Georeferencer, Thin-Plate Spline Rubber-Sheeter, Live Satellite QC & GPX Digitizer — Built for GitHub Pages.**

Created by **Mukarram Ahmed Sultan (MAS)** for digitizing historic expedition maps, desert crossings, and vintage cartography into accurate modern WGS84 `.GPX` and `.GeoJSON` tracks directly in the browser.

---

## Features at a Glance

- **100% Static & Zero-Backend:** Pure HTML5, CSS3, and ES6 JavaScript — runs free on GitHub Pages with zero servers, zero build step, and zero maintenance.
- **Pre-Loaded Public Demo Examples (Case 01 & Case 02):**
  1. **Demo 01 — Bertram Thomas (1930–31):** Royal Geographical Society `1:3,000,000` Dhufar → Doha crossing (`1,234.9 km`, 58 days) + verified `.GPX` overlay.
  2. **Demo 02 — H. St. John Philby (1932):** Royal Geographical Society `1:2,000,000` Hufuf → Jabrin → Wabar → Shanna → As-Sulayyil crossing (`2,128 km`, 67 days) + verified `.GPX` overlay.
- **Pure-JavaScript Geodetic Engine (`js/geo-math.js`):**
  - **Bounding Box** calibration for pre-rectified maps.
  - **3+ Point Least-Squares Affine** calibration with live RMS error (`px` and `km`).
  - **4+ Point Thin-Plate Spline (TPS) Rubber-Sheeting** (`r² ln(r)` solver in-browser) to correct 1930s–40s compass dead-reckoning drift against modern WGS84 landmarks.
- **Live Satellite QC Tab (Leaflet + ESRI World Imagery):**
  - Project your calibrated archival map, traced legs, named wells/camps, and GCP anchors directly over **ESRI World Imagery**, **OpenStreetMap**, or **ESRI Topo** with a `0–100%` opacity slider.
- **Optional Client-Side BYOK AI Assistant (`js/ai-assistant.js`):**
  - Bring Your Own **Google Gemini API Key** (`gemini-2.5-flash` or `gemini-2.5-pro`).
  - **Privacy First:** Your API key is stored *strictly* in your browser's `localStorage` and sent directly to Google's HTTPS API — no server ever sees your key or your maps.
  - Manual georeferencing, TPS warping, Satellite QC, and GPX/GeoJSON export work **100% without an API key**.
- **1-Click Export:** `.GPX` (Garmin BaseCamp / Gaia GPS ready), `.GeoJSON`, and Calibration `.JSON` — with built-in local auto-save.

---

## Step-by-Step User Guide

### 1. Explore the Built-In Public Demos
1. Open the app — **Demo 01 (Bertram Thomas 1930–31)** loads automatically with its verified `.GPX` track overlaid in dashed gold.
2. Switch to **Demo 02 (H. St. John Philby 1932)** in the top dropdown and click **`Demo GPX`** to inspect his 67-day crossing.
3. Click the **`Live Satellite QC`** tab in the top toolbar and drag the **Archival Map Opacity** slider (`0–100%`) to verify how the vintage RGS sheet aligns over live ESRI satellite imagery.

### 2. Upload Your Own Historic Map
1. Drag & drop any `.png`, `.jpg`, or `.webp` map scan directly onto the topographic drafting canvas (or click **`+ Load Map`**).
2. Optional: Drag & drop any existing `.gpx` track (or click **`+ Overlay GPX`**) for visual comparison.

### 3. Georeference Your Map (Manual or AI-Assisted)
- **Option 1 — AI-Assisted 1-Click GCPs (Fastest):**
  1. Open the **`AI Assist`** sidebar tab.
  2. Paste your Google Gemini API key (free keys available at [Google AI Studio](https://aistudio.google.com/apikey)) and click **`Save Key Locally`**.
  3. Click **`1. AI Analyze Map & Bounds`** → click **`Apply AI-Estimated Bounds`** for an instant rough Bounding Box.
  4. Click **`2. AI Suggest Landmarks (1-Click GCPs)`** → Gemini returns 8–10 visible physical landmarks with their modern WGS84 coordinates.
  5. Click **`Place GCP`** next to any landmark, then click that landmark's exact spot on the map canvas.
  6. Once you place **3 GCPs**, the engine locks **Least-Squares Affine**; at **4+ GCPs**, it automatically upgrades to **Thin-Plate Spline (TPS) Rubber-Sheeting** to correct historical dead-reckoning distortion!
- **Option 2 — Manual Georeferencing (No API Key Required):**
  1. Open the **`Georef / TPS`** sidebar tab.
  2. Either enter known `Lon Min / Lon Max / Lat Min / Lat Max` and click **`Apply BBox`**, OR press **`G`** (`Set GCPs`) and click 3+ known graticule intersections or physical landmarks on the map, entering their `Lat, Lon`.

### 4. Trace Multi-Leg Routes & Named Wells / Camps
1. Press **`T`** (`Trace`) and left-click along the historic route line to place clean vertices (scroll/pinch to zoom up to `800%`; Right-Drag or hold **`Space` + Drag** to pan smoothly while tracing).
2. Click **`+ Leg`** to separate outbound, branch, and return legs with distinct colors.
3. Press **`W`** (`Waypoint`) and click any well, oasis, or historic camp to drop a named marker.
4. Press **`Z`** at any time to undo the last vertex, or **`F`** to fit the map back to screen.

### 5. QC & Export
1. Switch to the **`Live Satellite QC`** tab to verify your traced track and archival map alignment against modern coastlines, wadis, oases, and dunes.
2. Optional: Click **`3. AI Audit Trace & Drift QC`** in the **`AI Assist`** tab for a geodetic review.
3. Click **`Export .GPX`** (ready for Garmin BaseCamp, Gaia GPS, or Google Earth), **`GeoJSON`**, or **`Save JSON`** (in the `Georef / TPS` tab) to archive your calibration points.

---

## Keyboard Shortcuts

| Key / Action | Function |
| :--- | :--- |
| **`T`** | Trace route vertices |
| **`W`** | Drop named Well / Camp waypoint |
| **`G`** | Place Ground Control Point (GCP) |
| **`Z`** | Undo last route vertex |
| **`F`** | Fit map to window |
| **`Space` + Drag** or **Right-Drag** | Pan while tracing |
| **Scroll / Pinch** | Zoom (`12%` – `800%`) |
| **`Esc`** | Cancel armed AI landmark placement |

---

## Publishing to GitHub Pages

See [DEPLOY_TO_GITHUB.md](DEPLOY_TO_GITHUB.md) for the exact step-by-step GitHub Pages deployment checklist.

---

## Copyright & License

© 2026 **Mukarram Ahmed Sultan (MAS)**. Released under the **MIT License** (see [LICENSE](LICENSE)).  
Demo archival maps are public-domain Royal Geographical Society (*The Geographical Journal*, 1931 & 1933) historical cartography.
