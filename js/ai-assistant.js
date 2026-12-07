/**
 * ai-assistant.js — Client-Side BYOK (Bring Your Own Key) Gemini Vision Engine
 * Credentials are stored strictly in the user's own browser localStorage and sent
 * directly to Google's Generative Language REST API over HTTPS (zero backend).
 */

const KEY_STORAGE = "mas_historic_tracer_gemini_key";
const MODEL_STORAGE = "mas_historic_tracer_gemini_model";

export function getSavedApiKey() {
  return localStorage.getItem(KEY_STORAGE) || "";
}

export function saveApiKey(key) {
  const clean = (key || "").trim();
  if (clean) localStorage.setItem(KEY_STORAGE, clean);
  else localStorage.removeItem(KEY_STORAGE);
}

export function getSavedModel() {
  return localStorage.getItem(MODEL_STORAGE) || "gemini-2.5-flash";
}

export function saveModel(model) {
  localStorage.setItem(MODEL_STORAGE, model);
}

/** Downscale an HTMLImageElement to a clean JPEG base64 payload (max 1400px) for fast Gemini Vision calls. */
export function imageToJpegBase64(img, maxDim = 1400, quality = 0.84) {
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const dataUrl = c.toDataURL("image/jpeg", quality);
  return dataUrl.split(",")[1];
}

/** Call Gemini REST API directly from the browser using client credentials. */
async function callGeminiVision({ apiKey, model, prompt, imageBase64, jsonMode = true }) {
  if (!apiKey) throw new Error("Please enter your Gemini API key first (stored locally in your browser only).");

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const parts = [{ text: prompt }];
  if (imageBase64) {
    parts.push({ inline_data: { mime_type: "image/jpeg", data: imageBase64 } });
  }

  const body = {
    contents: [{ parts }],
    generationConfig: {
      temperature: 0.2,
      ...(jsonMode ? { responseMimeType: "application/json" } : {}),
    },
  };

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Gemini API error: ${msg}`);
  }

  const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("\n") || "";
  if (!text) throw new Error("Gemini returned an empty response.");
  if (!jsonMode) return text;

  try {
    return JSON.parse(text);
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error("Could not parse structured JSON from Gemini response.");
  }
}

/**
 * AI Action 1: Analyze uploaded historic map (title, year, scale, region, graticule bounds, summary).
 */
export async function aiAnalyzeMap(img, apiKey, model) {
  const b64 = imageToJpegBase64(img, 1400);
  const prompt = `You are a master historical cartographer and geodesist. Inspect this archival map image and return a strict JSON object with these exact keys:
{
  "title": "Map title or best description",
  "explorer_or_author": "Explorer, surveyor, or publisher if visible",
  "year": "Publication or expedition year if visible",
  "scale": "Map scale if visible (e.g. 1:2,000,000)",
  "region": "Geographic region",
  "bounds": {
    "lonMin": number (decimal degrees East, negative for West, covering the full image extent),
    "lonMax": number,
    "latMin": number (decimal degrees North, negative for South),
    "latMax": number
  },
  "projection_note": "Likely map projection & graticule spacing",
  "route_summary": "2-3 sentence summary of the expedition route(s) or desert features visible on this map"
}`;
  return callGeminiVision({ apiKey, model, prompt, imageBase64: b64, jsonMode: true });
}

/**
 * AI Action 2: Suggest 8-10 physical landmarks visible on the map with their modern WGS84 coordinates
 * so the user can click each landmark on the canvas for 1-click Affine or TPS GCP calibration.
 */
export async function aiSuggestLandmarks(img, apiKey, model) {
  const b64 = imageToJpegBase64(img, 1400);
  const prompt = `You are a geodesist helping a user georeference this archival map.
Identify 8 to 10 clearly labeled, unambiguous physical landmarks visible on this map (coastal towns, ports, capes, major oases, mountain peaks, or well-known historic settlements — well-distributed across the four corners and center of the map).
Return a strict JSON object:
{
  "landmarks": [
    {
      "name": "Landmark name as printed on map",
      "lat": number (accurate modern WGS84 latitude in decimal degrees),
      "lon": number (accurate modern WGS84 longitude in decimal degrees),
      "hint": "Short visual hint of where to find it on the map (e.g. 'bottom-center coast', 'top-left oasis')"
    }
  ]
}`;
  return callGeminiVision({ apiKey, model, prompt, imageBase64: b64, jsonMode: true });
}

/**
 * AI Action 3: Audit the user's current calibration, traced legs, and waypoints for dead-reckoning drift,
 * route plausibility, and missing historic wells/camps.
 */
export async function aiAuditTrace(img, apiKey, model, contextSummary) {
  const b64 = imageToJpegBase64(img, 1200);
  const prompt = `You are a historical cartography & geodesy QC reviewer.
Inspect this archival map alongside the user's current digitization summary below:
${JSON.stringify(contextSummary, null, 2)}

Provide a concise, high-value QC review in plain text (bullet points, under 220 words) covering:
1. Calibration & Geodetic Quality (is Affine sufficient or should they add 4+ GCPs and switch to Thin-Plate Spline rubber-sheeting for dead-reckoning drift?).
2. Route Completeness & Major Landmarks/Wells along the line.
3. Any notable historic vs. modern WGS84 displacement to watch out for on this sheet.`;
  return callGeminiVision({ apiKey, model, prompt, imageBase64: b64, jsonMode: false });
}
