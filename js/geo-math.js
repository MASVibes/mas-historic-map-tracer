/**
 * geo-math.js — Pure-JS Geodetic Engine for MAS Historic Map Tracer
 * Supports:
 *   1. Bounding Box calibration (rectified archival maps)
 *   2. 3+ Point Least-Squares Affine calibration (with live RMS in px & km)
 *   3. 4+ Point Thin-Plate Spline (TPS) Rubber-Sheeting (fixes 1930s-40s dead-reckoning drift!)
 *   4. Haversine distance, GPX parser/exporter, GeoJSON exporter
 */

export function haversineKm(a, b) {
  const R = 6371.0088;
  const dLat = (b.lat - a.lat) * Math.PI / 180;
  const dLon = (b.lon - a.lon) * Math.PI / 180;
  const lat1 = a.lat * Math.PI / 180;
  const lat2 = b.lat * Math.PI / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function trackLengthKm(pts) {
  let km = 0;
  for (let i = 1; i < pts.length; i++) km += haversineKm(pts[i - 1], pts[i]);
  return km;
}

/** Solve N x N linear system Ax = b via Gaussian elimination with partial pivoting. */
export function solveLinearSystem(A_in, b_in) {
  const n = b_in.length;
  const M = A_in.map((row, i) => [...row, b_in[i]]);
  for (let i = 0; i < n; i++) {
    let piv = i;
    for (let r = i + 1; r < n; r++) {
      if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    }
    if (Math.abs(M[piv][i]) < 1e-12) return null;
    [M[i], M[piv]] = [M[piv], M[i]];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = M[r][i] / M[i][i];
      for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** Fit Least-Squares Affine from >= 3 GCPs: {px, py, lat, lon}. */
export function fitAffine(gcps) {
  if (gcps.length < 3) return null;
  const XtX = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const XtyLon = [0, 0, 0];
  const XtyLat = [0, 0, 0];
  for (const g of gcps) {
    const v = [g.px, g.py, 1];
    for (let i = 0; i < 3; i++) {
      XtyLon[i] += v[i] * g.lon;
      XtyLat[i] += v[i] * g.lat;
      for (let j = 0; j < 3; j++) XtX[i][j] += v[i] * v[j];
    }
  }
  const cLon = solveLinearSystem(XtX, XtyLon);
  const cLat = solveLinearSystem(XtX, XtyLat);
  if (!cLon || !cLat) return null;

  const [a, b, c] = cLon;
  const [d, e, f] = cLat;
  const det = a * e - b * d;
  if (Math.abs(det) < 1e-15) return null;
  const ia = e / det, ib = -b / det, id = -d / det, ie = a / det;
  const ic = -(ia * c + ib * f);
  const iff = -(id * c + ie * f);

  let sumSqPx = 0, sumSqKm = 0;
  for (const g of gcps) {
    const pLon = a * g.px + b * g.py + c;
    const pLat = d * g.px + e * g.py + f;
    sumSqKm += haversineKm({ lat: g.lat, lon: g.lon }, { lat: pLat, lon: pLon }) ** 2;
    const pPx = ia * g.lon + ib * g.lat + ic;
    const pPy = id * g.lon + ie * g.lat + iff;
    sumSqPx += (pPx - g.px) ** 2 + (pPy - g.py) ** 2;
  }
  return {
    fwd: [a, b, c, d, e, f],
    inv: [ia, ib, ic, id, ie, iff],
    rmsPx: Math.sqrt(sumSqPx / gcps.length),
    rmsKm: Math.sqrt(sumSqKm / gcps.length),
  };
}

/** Thin-Plate Spline radial basis kernel U(r) = r^2 * ln(r^2). */
function tpsU(r2) {
  return r2 < 1e-12 ? 0 : r2 * Math.log(r2);
}

/**
 * Fit 2D Thin-Plate Spline (TPS) Rubber-Sheet model from >= 4 GCPs.
 * Fits BOTH forward (px, py) -> (lon, lat) and inverse (lon, lat) -> (px, py)
 * with tiny regularization so near-collinear points remain numerically rock-solid.
 */
export function fitTPS(gcps, reg = 1e-4) {
  const n = gcps.length;
  if (n < 4) return null;

  function solveDir(srcPts, dstX, dstY) {
    const m = n + 3;
    const K = Array.from({ length: m }, () => new Array(m).fill(0));
    const bx = new Array(m).fill(0);
    const by = new Array(m).fill(0);

    // Normalize source coordinates for numerical stability
    const meanX = srcPts.reduce((s, p) => s + p[0], 0) / n;
    const meanY = srcPts.reduce((s, p) => s + p[1], 0) / n;
    const scale = Math.max(
      1e-6,
      Math.sqrt(srcPts.reduce((s, p) => s + (p[0] - meanX) ** 2 + (p[1] - meanY) ** 2, 0) / n)
    );
    const norm = srcPts.map(p => [(p[0] - meanX) / scale, (p[1] - meanY) / scale]);

    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) {
          K[i][j] = reg;
        } else {
          const dx = norm[i][0] - norm[j][0];
          const dy = norm[i][1] - norm[j][1];
          K[i][j] = tpsU(dx * dx + dy * dy);
        }
      }
      K[i][n] = 1; K[i][n + 1] = norm[i][0]; K[i][n + 2] = norm[i][1];
      K[n][i] = 1; K[n + 1][i] = norm[i][0]; K[n + 2][i] = norm[i][1];
      bx[i] = dstX[i];
      by[i] = dstY[i];
    }

    const wx = solveLinearSystem(K, bx);
    const wy = solveLinearSystem(K, by);
    if (!wx || !wy) return null;

    return {
      eval(x, y) {
        const nx = (x - meanX) / scale;
        const ny = (y - meanY) / scale;
        let ox = wx[n] + wx[n + 1] * nx + wx[n + 2] * ny;
        let oy = wy[n] + wy[n + 1] * nx + wy[n + 2] * ny;
        for (let i = 0; i < n; i++) {
          const dx = nx - norm[i][0];
          const dy = ny - norm[i][1];
          const u = tpsU(dx * dx + dy * dy);
          ox += wx[i] * u;
          oy += wy[i] * u;
        }
        return [ox, oy];
      },
    };
  }

  const fwd = solveDir(
    gcps.map(g => [g.px, g.py]),
    gcps.map(g => g.lon),
    gcps.map(g => g.lat)
  );
  const inv = solveDir(
    gcps.map(g => [g.lon, g.lat]),
    gcps.map(g => g.px),
    gcps.map(g => g.py)
  );
  if (!fwd || !inv) return null;

  // Measure residual RMS
  let sumSqPx = 0, sumSqKm = 0;
  for (const g of gcps) {
    const [pLon, pLat] = fwd.eval(g.px, g.py);
    sumSqKm += haversineKm({ lat: g.lat, lon: g.lon }, { lat: pLat, lon: pLon }) ** 2;
    const [pPx, pPy] = inv.eval(g.lon, g.lat);
    sumSqPx += (pPx - g.px) ** 2 + (pPy - g.py) ** 2;
  }
  return {
    fwd,
    inv,
    rmsPx: Math.sqrt(sumSqPx / n),
    rmsKm: Math.sqrt(sumSqKm / n),
  };
}

/** Parse GPX XML string into { trks: [{name, pts:[{lat,lon}]}], wpts: [{name,lat,lon}] }. */
export function parseGpxXml(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, "application/xml");
  const trks = [];
  doc.querySelectorAll("trk").forEach((t, idx) => {
    const name = t.querySelector("name")?.textContent?.trim() || `Track ${idx + 1}`;
    const pts = [];
    t.querySelectorAll("trkpt").forEach(p => {
      const lat = parseFloat(p.getAttribute("lat"));
      const lon = parseFloat(p.getAttribute("lon"));
      if (isFinite(lat) && isFinite(lon)) pts.push({ lat, lon });
    });
    if (pts.length) trks.push({ name, pts });
  });
  const wpts = [];
  doc.querySelectorAll("wpt").forEach(w => {
    const lat = parseFloat(w.getAttribute("lat"));
    const lon = parseFloat(w.getAttribute("lon"));
    const name = w.querySelector("name")?.textContent?.trim() || "WPT";
    if (isFinite(lat) && isFinite(lon)) wpts.push({ name, lat, lon });
  });
  return { trks, wpts };
}

function escXml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Build standard GPX 1.1 XML string. */
export function buildGpxXml(mapName, legs, wpts, calSummary) {
  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<gpx version="1.1" creator="MAS Historic Map Tracer — © Mukarram Ahmed Sultan (MAS)" xmlns="http://www.topografix.com/GPX/1/1">\n`;
  xml += `  <metadata>\n    <name>${escXml(mapName)}</name>\n    <desc>${escXml(calSummary)}</desc>\n    <author><name>Mukarram Ahmed Sultan (MAS) — MAS Historic Map Tracer</name></author>\n    <copyright author="Mukarram Ahmed Sultan (MAS)"><year>2026</year></copyright>\n  </metadata>\n`;
  for (const w of wpts) {
    xml += `  <wpt lat="${w.lat.toFixed(6)}" lon="${w.lon.toFixed(6)}"><name>${escXml(w.name)}</name></wpt>\n`;
  }
  for (const leg of legs) {
    if (!leg.pts.length) continue;
    xml += `  <trk>\n    <name>${escXml(leg.name)}</name>\n    <trkseg>\n`;
    for (const p of leg.pts) {
      xml += `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}"></trkpt>\n`;
    }
    xml += `    </trkseg>\n  </trk>\n`;
  }
  xml += `</gpx>\n`;
  return xml;
}

/** Build GeoJSON FeatureCollection string. */
export function buildGeoJson(legs, wpts) {
  const features = [];
  for (const leg of legs) {
    if (leg.pts.length < 2) continue;
    features.push({
      type: "Feature",
      properties: { name: leg.name, color: leg.color, length_km: Number(trackLengthKm(leg.pts).toFixed(2)) },
      geometry: { type: "LineString", coordinates: leg.pts.map(p => [Number(p.lon.toFixed(6)), Number(p.lat.toFixed(6))]) },
    });
  }
  for (const w of wpts) {
    features.push({
      type: "Feature",
      properties: { name: w.name, type: "waypoint" },
      geometry: { type: "Point", coordinates: [Number(w.lon.toFixed(6)), Number(w.lat.toFixed(6))] },
    });
  }
  return JSON.stringify({
    type: "FeatureCollection",
    metadata: {
      generator: "MAS Historic Map Tracer",
      copyright: "© 2026 Mukarram Ahmed Sultan (MAS)",
    },
    features,
  }, null, 2);
}
