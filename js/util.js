/** Small pure helpers shared by the whole app (formatting, math, HTML escaping). */

/**
 * Escape a value so it is safe to insert inside HTML.
 * @param {*} s Any value.
 * @returns {string} Escaped text.
 */
export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/**
 * Build a URL-safe id from a product name.
 * @param {string} name Product name.
 * @returns {string} Slug without accents or spaces.
 */
export function slug(name) {
  return name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/**
 * Fold text for searching: lowercase and without accents.
 * @param {string} s Any text.
 * @returns {string} Normalized text.
 */
export function fold(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/**
 * Format a quantity with a friendly unit (g -> kg, ml -> L).
 * @param {number|null} qty Amount in base unit.
 * @param {string} unit One of g, ml, u, "al gusto".
 * @returns {string} Text such as "1,2 kg".
 */
export function fmtQty(qty, unit) {
  if (qty == null || unit === "al gusto") return "al gusto";
  const n = (v) => v.toLocaleString("es-CO", { maximumFractionDigits: 2 });
  if (unit === "g" && qty >= 1000) return n(qty / 1000) + " kg";
  if (unit === "ml" && qty >= 1000) return n(qty / 1000) + " L";
  return n(qty) + " " + (unit === "u" ? "u" : unit);
}

/**
 * Format a number as Colombian pesos.
 * @param {number} v Amount.
 * @returns {string} Text such as "$12.300".
 */
export function fmtMoney(v) {
  return Number(v || 0).toLocaleString("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });
}

/**
 * Price normalised to kg, L or unit so purchases are comparable.
 * @param {number} total Amount paid.
 * @param {number} qty Quantity bought in `unit`.
 * @param {string} unit g, ml or u.
 * @returns {number} Price per kg, per L or per unit.
 */
export function unitPrice(total, qty, unit) {
  return (total / qty) * (unit === "u" ? 1 : 1000);
}

/**
 * Label of the normalised unit.
 * @param {string} unit g, ml or u.
 * @returns {string} kg, L or u.
 */
export function unitLabel(unit) {
  return unit === "g" ? "kg" : unit === "ml" ? "L" : "u";
}

/**
 * Distance in metres between two coordinates (haversine).
 * @param {{lat:number,lng:number}} a First point.
 * @param {{lat:number,lng:number}} b Second point.
 * @returns {number} Metres.
 */
export function distance(a, b) {
  const r = (x) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
}

/**
 * Today's date as YYYY-MM-DD in local time.
 * @returns {string} ISO date.
 */
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Percentage change between two prices.
 * @param {number} now Latest price.
 * @param {number} before Previous price.
 * @returns {number} Percent (positive = more expensive).
 */
export function pctChange(now, before) {
  return before ? ((now - before) / before) * 100 : 0;
}

/**
 * HTML badge showing if a price went up or down.
 * @param {number} pct Percent change.
 * @returns {string} HTML snippet.
 */
export function deltaBadge(pct) {
  if (Math.abs(pct) < 0.5) return `<span class="delta same">= igual</span>`;
  return pct > 0
    ? `<span class="delta up">▲ ${pct.toFixed(0)}% más caro</span>`
    : `<span class="delta down">▼ ${Math.abs(pct).toFixed(0)}% más barato</span>`;
}

/**
 * Get the device position once.
 * @returns {Promise<{lat:number,lng:number}|null>} Position or null if denied/unavailable.
 */
export function getPosition() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  });
}

/**
 * Parse a decimal typed with comma or dot ("0,700" or "0.7").
 * @param {string} v Raw text.
 * @returns {number} Number, or 0 if invalid.
 */
export function parseDec(v) {
  const n = Number(String(v).trim().replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Parse a money amount typed with thousand separators ("26.020", "26,020" or "26020").
 * @param {string} v Raw text.
 * @returns {number} Pesos as a number, or 0 if invalid.
 */
export function parseMoney(v) {
  const s = String(v).trim();
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ""));
  return parseDec(s);
}

/**
 * Parse a quantity that may be a sum ("1,2+1,3" for two pieces weighed apart).
 * @param {string} v Raw text.
 * @returns {number} Sum of the parts, or 0 if invalid.
 */
export function parseQty(v) {
  return String(v).split("+").reduce((s, x) => s + parseDec(x), 0);
}
