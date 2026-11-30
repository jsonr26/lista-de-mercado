/** Main controller of "Lista de mercado": state, views and user actions. */
import { Db } from "./db.js";
import { Scanner, lookupBarcode } from "./scanner.js";
import { pushBackup, pullBackup, exportFile } from "./backup.js";
import { DEFAULT_CFG, RECIPE_SLOTS, planWeek } from "./planner.js";
import { buildDay, kindOf } from "./recipebook.js";
import { suggestWeek } from "./suggest.js";
import { makePdf, makeXlsx, saveBytes } from "./export.js";
import { esc, fold, parseDec, parseMoney, parseQty, slug, fmtQty, fmtMoney, unitPrice, unitLabel, distance, today, pctChange, deltaBadge, getPosition } from "./util.js";

const APP_VERSION = "1.17.0";
const CONFLICT_RE = /jam[oó]n|roast beef|\bpan\b|granola|tocino|salchicha|embutido/i;
const DAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const CATEGORIES = ["Proteínas", "Lácteos y huevos", "Verduras", "Frutas", "Tubérculos", "Granos y cereales", "Grasas y semillas", "Condimentos", "Suplementos", "Otros"];
const NEAR_METERS = 150;

/** Application controller: loads data, draws the four tabs and handles sheets. */
class App {
  /** Create the app with empty state. */
  constructor() {
    this.db = new Db();
    this.products = [];
    this.pmap = new Map();
    this.items = [];
    this.purchases = [];
    this.stores = [];
    this.tab = "list";
    this.month = "";
    this.week = "all";
    this.filter = "pending";
    this.priceProduct = null;
    this.search = "";
    this.listSearch = "";
    this.grouped = true;
    this.waitingWorker = null;
    this.root = document.getElementById("view");
    this.ready = false;
  }

  /**
   * Choose the month shown in the list (current month if it has items, else the latest) and its current week.
   * @returns {void}
   */
  pickMonth() {
    const d = new Date();
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const months = this.months();
    this.month = months.includes(this.month) ? this.month : months.includes(ym) ? ym : months[months.length - 1] || ym;
    this.week = "all";
  }

  /**
   * Sorted months (YYYY-MM) that have list items.
   * @returns {string[]} Months.
   */
  months() {
    return [...new Set(this.items.map((i) => i.month))].sort();
  }

  /**
   * Readable month name such as "diciembre 2026".
   * @param {string} ym Month as YYYY-MM.
   * @returns {string} Label.
   */
  monthLabel(ym) {
    const [y, m] = ym.split("-").map(Number);
    const t = new Date(y, m - 1, 1).toLocaleDateString("es-CO", { month: "long", year: "numeric" });
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  /**
   * Start the app: open DB, load seed lists, draw, register updates.
   * @returns {Promise<void>}
   */
  async init() {
    await this.db.open();
    await this.refresh();
    await this.seedSubstitutes();
    await this.refresh();
    this.pickMonth();
    this.ready = true;
    document.querySelectorAll("nav button").forEach((b) => (b.onclick = () => this.go(b.dataset.tab)));
    document.getElementById("scan-btn").onclick = () => this.onScan();
    document.getElementById("sheet-bg").onclick = () => this.closeSheet();
    this.render();
    this.registerWorker();
  }

  /**
   * Import a monthly list file (products + items) chosen by the user; nothing is bundled in the app.
   * @param {object} data Parsed list JSON.
   * @returns {Promise<void>}
   */
  async importMonthly(data) {
    if (!data.items || !data.products || !data.month) throw new Error("No es un archivo de lista mensual");
    const existing = new Set((await this.db.all("products")).map((p) => p.id));
    for (const p of data.products) if (!existing.has(p.id)) await this.db.put("products", p);
    for (const it of data.items) await this.db.put("items", { ...it, month: data.month, checked: false });
    if (data.household) await this.db.put("meta", { key: "household", value: data.household });
    if (data.factors) await this.db.put("meta", { key: "factors", value: data.factors });
    this.month = data.month;
    await this.refresh();
  }

  /**
   * Import the bundled substitute groups once (creates missing products such as trucha or tilapia).
   * @returns {Promise<void>}
   */
  async seedSubstitutes() {
    const key = "seeded:data/sustitutos.json";
    if (await this.db.get("meta", key)) return;
    const data = await (await fetch("data/sustitutos.json")).json();
    const byName = new Map(this.products.map((p) => [p.name.toLowerCase(), { ...p, subs: [...(p.subs || [])] }]));
    const ids = new Set(this.products.map((p) => p.id));
    for (const g of data.groups) {
      const members = g.members.map((name) => {
        let p = byName.get(name.toLowerCase());
        if (!p) {
          let id = slug(name), n = 2;
          while (ids.has(id)) id = `${slug(name)}-${n++}`;
          ids.add(id);
          p = { id, name, category: g.category, unit: g.unit, barcode: "", aliases: [], subs: [], extra: true };
          byName.set(name.toLowerCase(), p);
        }
        return p;
      });
      for (const p of members) for (const q of members) if (p !== q && !p.subs.includes(q.id)) p.subs.push(q.id);
    }
    for (const p of byName.values()) await this.db.put("products", p);
    await this.db.put("meta", { key, value: "1" });
  }

  /**
   * Cheapest known alternative to a product (by last unit price), if clearly cheaper.
   * @param {object} p Product.
   * @returns {{p:object,price:number,pct:number}|null} Alternative or null.
   */
  cheaperAlt(p) {
    const h = this.historyOf(p.id);
    if (!h.length) return null;
    const mine = h[h.length - 1].unitPrice;
    let best = null;
    for (const id of p.subs || []) {
      const q = this.pmap.get(id), qh = q ? this.historyOf(q.id) : [];
      if (!q || !qh.length || q.unit !== p.unit) continue;
      const price = qh[qh.length - 1].unitPrice;
      if (price < mine * 0.85 && (!best || price < best.price)) best = { p: q, price, pct: pctChange(price, mine) };
    }
    return best;
  }

  /**
   * True when the latest price is well above the product's own average.
   * @param {object} p Product.
   * @returns {boolean} Whether it looks expensive today.
   */
  isExpensive(p) {
    const h = this.historyOf(p.id);
    if (h.length < 2) return false;
    const avg = h.reduce((a, x) => a + x.unitPrice, 0) / h.length;
    return h[h.length - 1].unitPrice > avg * 1.15;
  }

  /**
   * Reload all collections from the database.
   * @returns {Promise<void>}
   */
  async refresh() {
    this.products = (await this.db.all("products")).sort((a, b) => a.name.localeCompare(b.name, "es"));
    this.pmap = new Map(this.products.map((p) => [p.id, p]));
    this.items = await this.db.all("items");
    this.purchases = (await this.db.all("purchases")).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    this.stores = (await this.db.all("stores")).sort((a, b) => a.name.localeCompare(b.name, "es"));
  }

  /**
   * Switch to a tab and redraw.
   * @param {string} tab list, products, prices or settings.
   * @returns {void}
   */
  go(tab) {
    this.cookOpen = false;
    this.tab = tab;
    this.render();
    window.scrollTo(0, 0);
  }

  /**
   * Draw the active view and highlight the tab bar.
   * @returns {void}
   */
  render() {
    document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("on", b.dataset.tab === this.tab));
    const titles = { list: this.month ? "Lista · " + this.monthLabel(this.month) : "Lista", plan: this.cookOpen ? "Recetario" : "Planificar mes", products: "Productos", prices: "Precios", settings: "Ajustes" };
    document.getElementById("title").textContent = titles[this.tab];
    document.getElementById("scan-btn").hidden = !["list", "products", "prices"].includes(this.tab);
    ({ list: () => this.renderList(), plan: () => (this.cookOpen ? this.renderCook() : this.renderPlan()), products: () => this.renderProducts(), prices: () => this.renderPrices(), settings: () => this.renderSettings() })[this.tab]();
  }

  /**
   * Show a short message at the bottom.
   * @param {string} msg Text.
   * @param {{label:string,fn:Function}|null} [action] Optional button (e.g. Deshacer).
   * @returns {void}
   */
  toast(msg, action = null) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.classList.toggle("act", !!action);
    if (action) {
      const b = document.createElement("button");
      b.textContent = action.label;
      b.onclick = () => { t.classList.remove("show"); action.fn(); };
      t.append(" ", b);
    }
    t.classList.add("show");
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => t.classList.remove("show"), action ? 7000 : 2800);
  }

  /**
   * Open the bottom sheet with some HTML.
   * @param {string} html Sheet content.
   * @returns {HTMLElement} The sheet element.
   */
  openSheet(html) {
    const s = document.getElementById("sheet");
    s.innerHTML = html;
    s.classList.add("open");
    document.getElementById("sheet-bg").classList.add("open");
    return s;
  }

  /**
   * Close the bottom sheet.
   * @returns {void}
   */
  closeSheet() {
    document.getElementById("sheet").classList.remove("open");
    document.getElementById("sheet-bg").classList.remove("open");
  }

  /**
   * Latest purchases of a product, oldest first.
   * @param {string} productId Product id.
   * @returns {Array} Purchases.
   */
  historyOf(productId) {
    return this.purchases.filter((p) => p.productId === productId);
  }

  // ---------- LIST ----------

  /**
   * Draw the monthly shopping list with week tabs and filters.
   * @returns {void}
   */
  renderList() {
    const monthItems = this.items.filter((i) => i.month === this.month);
    if (!this.items.length) {
      this.root.innerHTML = `<p class="empty">Aún no hay lista.<br>Ve a <b>Plan</b> para importar tu plan y generar la lista del mes, o importar una lista ya hecha.</p><button id="to-plan" class="primary-btn">Ir a Plan</button>`;
      document.getElementById("to-plan").onclick = () => this.go("plan");
      return;
    }
    const mopts = this.months().map((m) => `<option value="${m}" ${m === this.month ? "selected" : ""}>${this.monthLabel(m)}</option>`).join("");
    const q = fold(this.listSearch.trim());
    const matches = (i) => {
      const p = this.pmap.get(i.productId);
      return fold([p.name, p.category, ...(p.aliases || []), i.note].join(" ")).includes(q) || this.hasCode(p, q);
    };
    const shown = q ? monthItems.filter(matches) : monthItems.filter((i) => (this.week === "all" || i.week === this.week)
      && (this.filter === "all" || (this.filter === "pending" && !i.checked) || (this.filter === "flagged" && i.note)));
    const scope = monthItems.filter((i) => this.week === "all" || i.week === this.week);
    const done = scope.filter((i) => i.checked).length;
    const spent = this.purchases.filter((p) => p.month === this.month && !p.quote).reduce((s, p) => s + p.total, 0);
    let pending = 0;
    for (const i of scope.filter((x) => !x.checked && x.qty)) {
      const h = this.historyOf(i.productId);
      if (h.length && h[0].unit === i.unit) pending += (h[h.length - 1].unitPrice * i.qty) / (i.unit === "u" ? 1 : 1000);
    }
    const weeks = ["all", 1, 2, 3, 4].map((w) => `<button class="${this.week === w ? "on" : ""}" data-week="${w}">${w === "all" ? "Todo" : "Sem " + w}</button>`).join("");
    const filters = [["pending", "Pendientes"], ["all", "Todos"], ["flagged", "⚠ Contradice plan"]].map(([k, l]) => `<button class="${this.filter === k ? "on" : ""}" data-filter="${k}">${l}</button>`).join("");
    const byName = (a, b) => this.pmap.get(a.productId).name.localeCompare(this.pmap.get(b.productId).name, "es");
    const groups = CATEGORIES.map((cat) => {
      const rows = shown.filter((i) => (this.pmap.get(i.productId)?.category || "Otros") === cat);
      if (!rows.length) return "";
      const head = `<h3>${esc(cat)}${this.grouped ? ` <small class="sub">· ${esc(this.totalsText(rows))}</small>` : ""}</h3>`;
      if (!this.grouped) return head + rows.sort(byName).map((i) => this.itemRow(i)).join("");
      return head + this.groupItems(rows).sort((a, b) => a.p.name.localeCompare(b.p.name, "es")).map((g) => this.groupRow(g)).join("");
    }).join("");
    this.root.innerHTML = `
      <input id="list-search" type="search" placeholder="Buscar en la lista…" value="${esc(this.listSearch)}">
      <select id="month-sel" class="month-sel">${mopts}</select>
      <div class="seg">${weeks}</div>
      <div class="seg small">${filters}</div>
      ${q ? `<p class="sub">Buscando en todo el mes (${shown.length} resultado${shown.length === 1 ? "" : "s"}) · <a href="#" id="clear-search">limpiar</a></p>` : ""}
      <div class="seg small"><button class="${this.grouped ? "on" : ""}" id="grp-toggle">${this.grouped ? "✓ Agrupado por producto" : "Agrupar por producto"}</button></div>
      <div class="summary">🧺 Total ${q ? "de la búsqueda" : "mostrado"}: <b>${esc(this.totalsText(shown) || "—")}</b></div>
      <div class="summary"><b>${done}/${scope.length}</b> comprados · Gastado este mes: <b>${fmtMoney(spent)}</b>${pending ? ` · Pendiente aprox.: <b>${fmtMoney(pending)}</b>` : ""}</div>
      ${groups || `<p class="empty">No hay ítems con este filtro.</p>`}
      <button class="fab" id="add-item">＋ Agregar a la lista</button>`;
    const box = document.getElementById("list-search");
    box.oninput = () => { this.listSearch = box.value; const pos = box.selectionStart; this.renderList(); const n = document.getElementById("list-search"); n.focus(); n.setSelectionRange(pos, pos); };
    const clr = document.getElementById("clear-search");
    if (clr) clr.onclick = (e) => { e.preventDefault(); this.listSearch = ""; this.renderList(); };
    document.getElementById("month-sel").onchange = (e) => { this.month = e.target.value; this.pickMonth(); this.render(); };
    this.root.querySelectorAll("[data-week]").forEach((b) => (b.onclick = () => { this.week = b.dataset.week === "all" ? "all" : Number(b.dataset.week); this.render(); }));
    this.root.querySelectorAll("[data-filter]").forEach((b) => (b.onclick = () => { this.filter = b.dataset.filter; this.render(); }));
    this.root.querySelectorAll("[data-check]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); this.toggleItem(Number(b.dataset.check)); }));
    this.root.querySelectorAll("[data-buy]").forEach((b) => (b.onclick = () => this.openBuy(this.items.find((i) => i.id === Number(b.dataset.buy)))));
    document.getElementById("grp-toggle").onclick = () => { this.grouped = !this.grouped; this.render(); };
    this.root.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); this.removeItems([this.items.find((i) => i.id === Number(b.dataset.rm))]); }));
    this.root.querySelectorAll("[data-grm]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); this.removeItems(this.itemsOfGroup(b.dataset.grm)); }));
    this.root.querySelectorAll("[data-gcheck]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); this.toggleGroup(b.dataset.gcheck); }));
    this.root.querySelectorAll("[data-gbuy]").forEach((b) => (b.onclick = () => this.openGroup(b.dataset.gbuy)));
    document.getElementById("add-item").onclick = () => this.openAddToList();
  }

  /**
   * Sum item quantities by unit and format them (kg, L, unidades).
   * @param {object[]} items List items.
   * @returns {string} Text such as "12,4 kg · 3 L · 20 u".
   */
  totalsText(items) {
    const sum = { g: 0, ml: 0, u: 0 };
    for (const i of items) if (i.qty && sum[i.unit] != null) sum[i.unit] += i.qty;
    return ["g", "ml", "u"].filter((u) => sum[u] > 0).map((u) => fmtQty(sum[u], u)).join(" · ");
  }

  /**
   * Group list items by product and unit, summing quantities.
   * @param {object[]} items List items.
   * @returns {object[]} Groups {key, p, unit, items, qty, weeks}.
   */
  groupItems(items) {
    const map = new Map();
    for (const i of items) {
      const key = `${i.productId}|${i.unit}`;
      if (!map.has(key)) map.set(key, { key, p: this.pmap.get(i.productId), unit: i.unit, items: [], qty: 0, weeks: new Set() });
      const g = map.get(key);
      g.items.push(i); g.qty += i.qty || 0; g.weeks.add(i.week);
    }
    return [...map.values()];
  }

  /**
   * HTML of one grouped row (a product summed across weeks).
   * @param {object} g Group from groupItems.
   * @returns {string} HTML.
   */
  groupRow(g) {
    const all = g.items.every((i) => i.checked);
    const h = this.historyOf(g.p.id), last = h[h.length - 1];
    const weeks = [...g.weeks].sort().map((w) => `S${w}`).join(" ");
    const notes = g.items.some((i) => i.note) ? ` · <span class="warn">⚠ ${esc(g.items.find((i) => i.note).note)}</span>` : "";
    return `<div class="row ${all ? "done" : ""}">
      <button class="check" data-gcheck="${esc(g.key)}" aria-label="marcar">${all ? "✓" : ""}</button>
      <div class="grow" data-gbuy="${esc(g.key)}">
        <div class="name">${esc(g.p.name)} <span class="chip">${weeks}</span></div>
        <div class="sub"><b>${esc(fmtQty(g.qty, g.unit))}</b> en total${g.items.length > 1 ? ` (${g.items.length} entradas)` : ""}${notes}</div>
      </div>
      <div class="price">${last ? fmtMoney(last.unitPrice) + "<small>/" + unitLabel(last.unit) + "</small>" : ""}</div>
      <button class="x" data-grm="${esc(g.key)}" aria-label="quitar de la lista">✕</button>
    </div>`;
  }

  /**
   * Items of a group key among the currently shown list.
   * @param {string} key Group key "productId|unit".
   * @returns {object[]} Matching items of the selected month (and week if set).
   */
  itemsOfGroup(key) {
    return this.items.filter((i) => i.month === this.month && `${i.productId}|${i.unit}` === key
      && (this.listSearch.trim() || this.week === "all" || i.week === this.week));
  }

  /**
   * Tick or untick every item of a group.
   * @param {string} key Group key.
   * @returns {Promise<void>}
   */
  async toggleGroup(key) {
    const its = this.itemsOfGroup(key);
    const val = !its.every((i) => i.checked);
    for (const i of its) { i.checked = val; await this.db.put("items", i); }
    this.render();
  }

  /**
   * Open the purchase sheet for a whole group (pending quantity summed).
   * @param {string} key Group key.
   * @returns {void}
   */
  openGroup(key) {
    const its = this.itemsOfGroup(key);
    const pend = its.filter((i) => !i.checked);
    const base = pend[0] || its[0];
    this.openBuy({ ...base, qty: (pend.length ? pend : its).reduce((s, i) => s + (i.qty || 0), 0) }, pend.length ? pend : its, base);
  }

  /**
   * HTML of one list row.
   * @param {object} i List item.
   * @returns {string} HTML.
   */
  itemRow(i) {
    const p = this.pmap.get(i.productId);
    const h = this.historyOf(p.id);
    const last = h[h.length - 1];
    const week = this.week === "all" || this.listSearch.trim() ? `<span class="chip">S${i.week}</span>` : "";
    const orig = i.substituteOf ? this.pmap.get(i.substituteOf) : null;
    const alt = !i.checked ? this.cheaperAlt(p) : null;
    const tip = !i.checked && (this.isExpensive(p) || alt) ? `<div class="sub tip">💸 ${this.isExpensive(p) ? "Caro hoy" : "Hay opción más barata"}${alt ? ` · ${esc(alt.p.name)} ${fmtMoney(alt.price)}/${unitLabel(alt.p.unit)} (${Math.abs(alt.pct).toFixed(0)}% menos)` : ""}</div>` : "";
    return `<div class="row ${i.checked ? "done" : ""}">
      <button class="check" data-check="${i.id}" aria-label="marcar">${i.checked ? "✓" : ""}</button>
      <div class="grow" data-buy="${i.id}">
        <div class="name">${esc(p.name)} ${week}</div>
        <div class="sub">${esc(fmtQty(i.qty, i.unit))}${orig ? ` · <span class="swap">↔ en lugar de ${esc(orig.name)}</span>` : ""}${i.note ? ` · <span class="warn">⚠ ${esc(i.note)}</span>` : ""}</div>${tip}
      </div>
      <div class="price">${last ? fmtMoney(last.total) + "<br><small>" + esc(fmtQty(last.qty, last.unit)) + " · " + fmtMoney(last.unitPrice) + "/" + unitLabel(last.unit) + "</small>" : ""}</div>
      <button class="x" data-rm="${i.id}" aria-label="quitar de la lista">✕</button>
    </div>`;
  }

  /**
   * Remove items from the shopping list with a short "Deshacer" window.
   * @param {object[]} items List items to remove.
   * @returns {Promise<void>}
   */
  async removeItems(items) {
    items = items.filter(Boolean);
    if (!items.length) return;
    const name = this.pmap.get(items[0].productId)?.name || "ítem";
    for (const it of items) await this.db.del("items", it.id);
    await this.refresh();
    this.render();
    this.toast(`Quitado: ${name}${items.length > 1 ? ` (${items.length})` : ""}`, {
      label: "Deshacer",
      fn: async () => { for (const it of items) await this.db.put("items", it); await this.refresh(); this.render(); },
    });
  }

  /**
   * Tick or untick a list item without registering a price.
   * @param {number} id Item id.
   * @returns {Promise<void>}
   */
  async toggleItem(id) {
    const it = this.items.find((i) => i.id === id);
    it.checked = !it.checked;
    await this.db.put("items", it);
    this.render();
  }

  /**
   * HTML of the quantity inputs: amount of each unit, unit selector and how many units.
   * @param {object} p Product.
   * @param {number|string} baseQty Quantity in base unit (g, ml, u) or "".
   * @param {number} [count] How many units/packs were bought.
   * @returns {string} HTML.
   */
  qtyField(p, baseQty, count = 1) {
    const big = p.unit === "g" ? ["kg", "g"] : p.unit === "ml" ? ["L", "ml"] : null;
    if (!big) return `<label>Cantidad comprada (unidades)<input id="b-qty" type="text" inputmode="decimal" value="${baseQty || ""}"><input id="b-unit" type="hidden" value="1"><input id="b-count" type="hidden" value="1"></label>`;
    const shown = baseQty === "" ? "" : baseQty / 1000;
    return `<label>Cantidad de cada unidad <small class="sub">(puedes sumar: 1,2+1,3)</small><div class="qty-row"><input id="b-qty" type="text" inputmode="decimal" placeholder="ej. 0,7" value="${String(shown).replace(".", ",")}">
      <select id="b-unit"><option value="1000" selected>${big[0]}</option><option value="1">${big[1]}</option></select></div></label>
      <label>¿Cuántas unidades o paquetes?<input id="b-count" type="text" inputmode="numeric" value="${count}"></label>`;
  }

  /**
   * Number of units/packs typed in the quantity form.
   * @param {Element} root Sheet element.
   * @returns {number} Whole number, at least 1.
   */
  readCount(root) {
    const el = root.querySelector("#b-count");
    return Math.max(1, Math.round(parseDec(el ? el.value : 1)) || 1);
  }

  /**
   * Read the total quantity in base units (g, ml, u): amount of each x units.
   * @param {Element} root Sheet element.
   * @returns {number} Total quantity in base unit.
   */
  readQty(root) {
    return parseQty(root.querySelector("#b-qty").value) * Number(root.querySelector("#b-unit").value) * this.readCount(root);
  }

  /**
   * HTML of the price inputs: list price, discount (% or $) and total paid.
   * @param {string} k Id prefix ("b" or "n").
   * @param {object} [v] Prefill {list, discount, total}.
   * @returns {string} HTML.
   */
  moneyFields(k, v = {}) {
    return `<label>Precio sin descuento (opcional)<input id="${k}-list" type="text" inputmode="numeric" placeholder="ej. 35400" value="${v.list || ""}"></label>
      <label>Descuento (opcional)<div class="qty-row"><input id="${k}-disc" type="text" inputmode="decimal" placeholder="ej. 20" value="${v.discount || ""}"><select id="${k}-dtype"><option value="pct">%</option><option value="amt" ${v.discount ? "selected" : ""}>$</option></select></div></label>
      <label>Total pagado (COP)<input id="${k}-total" type="text" inputmode="numeric" placeholder="ej. 28500" value="${v.total || ""}"></label>`;
  }

  /**
   * Link list price, discount and total so the total (or the discount) fills itself.
   * @param {Element} root Sheet element.
   * @param {string} k Id prefix.
   * @param {Function} onChange Called after any change.
   * @returns {void}
   */
  wireMoney(root, k, onChange) {
    const g = (x) => root.querySelector(`#${k}-${x}`);
    const fromDiscount = () => {
      const L = parseMoney(g("list").value), d = parseDec(g("disc").value);
      const amt = g("dtype").value === "pct" ? (L * d) / 100 : d;
      if (L > 0 && amt > 0) g("total").value = String(Math.round(L - amt));
      onChange();
    };
    ["list", "disc"].forEach((x) => (g(x).oninput = fromDiscount));
    g("dtype").onchange = fromDiscount;
    g("total").oninput = () => {
      const L = parseMoney(g("list").value), t = parseMoney(g("total").value);
      if (L > 0 && t > 0 && t <= L) { g("dtype").value = "amt"; g("disc").value = String(Math.round(L - t)); }
      onChange();
    };
  }

  /**
   * Read total paid and the discount implied by the list price.
   * @param {Element} root Sheet element.
   * @param {string} k Id prefix.
   * @returns {{total:number,list:number|null,discount:number}} Money values.
   */
  readMoney(root, k) {
    const total = parseMoney(root.querySelector(`#${k}-total`).value), list = parseMoney(root.querySelector(`#${k}-list`).value);
    return list > total && total > 0 ? { total, list, discount: list - total } : { total, list: null, discount: 0 };
  }

  /**
   * Purchase fields for discount and unit count (only when they apply).
   * @param {{list:number|null,discount:number}} m Money from readMoney.
   * @param {number} count Units bought.
   * @returns {object} Fields to spread into the purchase.
   */
  extras(m, count) {
    return { ...(m.discount > 0 ? { listTotal: m.list, discount: m.discount } : {}), ...(count > 1 ? { count } : {}) };
  }

  /**
   * Text for a purchase line: "2 × 1,2 kg = 2,4 kg por $65.000 (−20%)".
   * @param {object} x Purchase.
   * @returns {string} Plain text.
   */
  purchaseText(x) {
    const each = x.count > 1 ? `${x.count} × ${fmtQty(x.qty / x.count, x.unit)} = ` : "";
    const off = x.discount ? ` · desc. ${+((x.discount / x.listTotal) * 100).toFixed(1)}% (ahorro ${fmtMoney(x.discount)})` : "";
    return `${each}${fmtQty(x.qty, x.unit)} por ${fmtMoney(x.total)}${off}`;
  }

  /**
   * Summary line shown while typing (total, unit price, discount).
   * @param {object} p Product (for unit).
   * @param {number} q Total quantity in base unit.
   * @param {{total:number,list:number|null,discount:number}} m Money.
   * @returns {string} HTML.
   */
  calcLine(p, q, m) {
    if (!q || !m.total) return "";
    const off = m.discount ? ` · descuento ${+((m.discount / m.list) * 100).toFixed(1)}% (ahorras ${fmtMoney(m.discount)})` : "";
    return `Pagas <b>${fmtMoney(m.total)}</b> por ${esc(fmtQty(q, p.unit))} = <b>${fmtMoney(unitPrice(m.total, q, p.unit))}/${unitLabel(p.unit)}</b>${off}`;
  }

  /**
   * Sheet to edit a saved purchase (quantity, total, store, date).
   * @param {object} pu Purchase record.
   * @returns {void}
   */
  openEditPurchase(pu) {
    const p = this.pmap.get(pu.productId);
    const stores = this.stores.map((st) => `<option value="${st.id}" ${st.id === pu.storeId ? "selected" : ""}>${esc(st.name)}</option>`).join("");
    const s = this.openSheet(`
      <h2>Editar compra · ${esc(p.name)}</h2>
      ${this.qtyField(p, pu.qty / (pu.count || 1), pu.count || 1)}
      ${this.moneyFields("b", { list: pu.listTotal, discount: pu.discount, total: pu.total })}
      <div id="b-calc" class="calc"></div>
      <label>Tienda<select id="b-store"><option value="">— sin tienda —</option>${stores}</select></label>
      <label>Fecha<input id="b-date" type="date" value="${pu.date}"></label>
      <div class="btns"><button class="primary" id="b-save">Guardar cambios</button><button class="ghost" id="b-del">Borrar compra</button></div>`);
    const $ = (id) => s.querySelector(id);
    const calc = () => {
      $("#b-calc").innerHTML = this.calcLine(p, this.readQty(s), this.readMoney(s, "b"));
    };
    this.wireMoney(s, "b", calc);
    ["#b-qty", "#b-count"].forEach((id) => ($(id).oninput = calc));
    $("#b-unit").onchange = calc;
    calc();
    $("#b-del").onclick = async () => { await this.db.del("purchases", pu.id); await this.refresh(); this.closeSheet(); this.render(); };
    $("#b-save").onclick = async () => {
      const qty = this.readQty(s), m = this.readMoney(s, "b"), total = m.total;
      if (!(qty > 0) || !(total > 0)) return this.toast("Pon cantidad y total");
      const date = $("#b-date").value || pu.date;
      const { listTotal, discount, count, ...rest } = pu;
      await this.db.put("purchases", { ...rest, ...this.extras(m, this.readCount(s)), qty, total, unitPrice: unitPrice(total, qty, p.unit), date, storeId: $("#b-store").value ? Number($("#b-store").value) : null });
      await this.refresh();
      this.closeSheet();
      this.render();
      this.toast("Compra actualizada");
    };
  }

  /**
   * Sheet to register a purchase (price, quantity, store).
   * @param {object} item List item being bought (or a merged group item).
   * @param {object[]|null} [siblings] Items marked bought together (group).
   * @param {object|null} [real] Real item used for substitution (group).
   * @returns {Promise<void>}
   */
  async openBuy(item, siblings = null, real = null) {
    const p = this.pmap.get(item.productId);
    const h = this.historyOf(p.id);
    const last = h[h.length - 1];
    const qty0 = item.unit === p.unit && item.qty ? item.qty : "";
    const stores = this.stores.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
    const s = this.openSheet(`
      <h2>${item.quote ? "Registrar precio · " : ""}${esc(p.name)}</h2>
      ${item.quote ? `<p class="sub">Solo guarda el precio para comparar: no entra a la lista ni cuenta como gasto.</p>` : ""}
      <p class="sub">${last ? `Última vez: ${fmtMoney(last.unitPrice)}/${unitLabel(last.unit)} · ${esc(this.storeName(last.storeId))} · ${last.date}` : "Primera compra registrada"}</p>
      ${(() => { const a = this.cheaperAlt(p); return a ? `<p class="tip">💸 ${esc(a.p.name)} está a ${fmtMoney(a.price)}/${unitLabel(a.p.unit)} (${Math.abs(a.pct).toFixed(0)}% menos que ${esc(p.name)}).</p>` : ""; })()}
      ${this.qtyField(p, qty0)}
      ${this.moneyFields("b")}
      <div id="b-calc" class="calc"></div>
      <label>Tienda<select id="b-store"><option value="">— elegir —</option>${stores}<option value="new">＋ Nueva tienda aquí…</option></select></label>
      <input id="b-newstore" placeholder="Nombre de la nueva tienda" hidden>
      <div id="b-loc" class="sub"></div>
      <label>Fecha<input id="b-date" type="date" value="${today()}"></label>
      <div class="btns"><button class="primary" id="b-save">${item.quote ? "Guardar precio" : "Guardar compra"}</button>${item.quote ? "" : `<button id="b-swap">↔ Sustituir</button>`}<button id="b-scan">📷 Código</button>${item.quote ? "" : `<button class="ghost" id="b-remove">Quitar de la lista</button>`}</div>`);
    const $ = (id) => s.querySelector(id);
    const calc = () => {
      const q = this.readQty(s), m = this.readMoney(s, "b");
      if (!q || !m.total) { $("#b-calc").innerHTML = ""; return; }
      const up = unitPrice(m.total, q, p.unit);
      $("#b-calc").innerHTML = this.calcLine(p, q, m) + (last ? " " + deltaBadge(pctChange(up, last.unitPrice)) + " vs. última" : "");
    };
    this.wireMoney(s, "b", calc);
    $("#b-qty").oninput = calc;
    $("#b-count").oninput = calc;
    $("#b-unit").onchange = calc;
    $("#b-store").onchange = () => ($("#b-newstore").hidden = $("#b-store").value !== "new");
    let pos = null;
    getPosition().then((pp) => {
      pos = pp;
      if (!pp) { $("#b-loc").textContent = "Ubicación no disponible (puedes elegir la tienda a mano)."; return; }
      const near = this.stores.filter((st) => st.lat != null).map((st) => ({ st, d: distance(pp, st) })).sort((a, b) => a.d - b.d)[0];
      if (near && near.d <= NEAR_METERS && !$("#b-store").value) {
        $("#b-store").value = String(near.st.id);
        $("#b-loc").textContent = `📍 Detecté ${near.st.name} (a ${Math.round(near.d)} m)`;
      } else $("#b-loc").textContent = "📍 Ubicación lista: si es una tienda nueva, elige “Nueva tienda aquí”.";
    });
    $("#b-scan").onclick = async () => {
      const code = await new Scanner().scan();
      if (code && this.hasCode(p, code)) this.toast("✓ Es el producto correcto");
      else if (code) this.toast("Ese código no coincide con " + p.name);
    };
    if (!item.quote) $("#b-swap").onclick = () => this.openSubstitute(real || item);
    if (!item.quote) $("#b-remove").onclick = async () => { for (const it of (siblings || [item])) await this.db.del("items", it.id); await this.refresh(); this.closeSheet(); this.render(); };
    $("#b-save").onclick = async () => {
      const qty = this.readQty(s), m = this.readMoney(s, "b"), total = m.total;
      if (!(qty > 0) || !(total > 0)) return this.toast("Pon cantidad y total");
      let storeId = $("#b-store").value ? ($("#b-store").value === "new" ? "new" : Number($("#b-store").value)) : null;
      if (storeId === "new") {
        const name = $("#b-newstore").value.trim();
        if (!name) return this.toast("Escribe el nombre de la tienda");
        storeId = await this.db.put("stores", { name, lat: pos ? pos.lat : null, lng: pos ? pos.lng : null });
      }
      await this.db.put("purchases", { productId: p.id, date: $("#b-date").value || today(), storeId, qty, unit: p.unit, total, unitPrice: unitPrice(total, qty, p.unit), month: item.month, forProductId: item.substituteOf || null, ...this.extras(m, this.readCount(s)), ...(item.quote ? { quote: true } : {}) });
      for (const it of (siblings || [item])) { it.checked = true; await this.db.put("items", it); }
      await this.refresh();
      this.closeSheet();
      this.render();
      this.toast(item.quote ? "Precio guardado" : "Compra guardada");
    };
  }

  /**
   * Sheet to replace a list item by another product (e.g. trucha -> tilapia), cheapest first.
   * @param {object} item List item to substitute.
   * @returns {void}
   */
  openSubstitute(item) {
    const cur = this.pmap.get(item.productId);
    const orig = this.pmap.get(item.substituteOf || item.productId);
    const ids = new Set([orig.id, ...(orig.subs || []), ...(cur.subs || [])]);
    ids.delete(item.productId);
    const curLast = this.historyOf(cur.id).slice(-1)[0];
    const rows = [...ids].map((id) => this.pmap.get(id)).filter(Boolean).map((q) => ({ q, last: this.historyOf(q.id).slice(-1)[0] }))
      .sort((a, b) => (a.last ? a.last.unitPrice : Infinity) - (b.last ? b.last.unitPrice : Infinity));
    const others = this.products.filter((q) => q.id !== item.productId && !ids.has(q.id)).map((q) => `<option value="${esc(q.id)}">${esc(q.name)}</option>`).join("");
    const s = this.openSheet(`
      <h2>Sustituir ${esc(cur.name)}</h2>
      <p class="sub">${curLast ? `Ahora: ${fmtMoney(curLast.unitPrice)}/${unitLabel(curLast.unit)}. ` : ""}Ordenadas de la más barata conocida a la más cara.</p>
      ${rows.map(({ q, last }) => `<div class="row" data-sub="${esc(q.id)}"><div class="grow"><div class="name">${esc(q.name)}${q.id === orig.id ? ` <span class="chip">original</span>` : ""}</div>
        <div class="sub">${last ? "Última: " + esc(this.storeName(last.storeId)) + " · " + last.date : "Sin precio registrado aún"}</div></div>
        <div class="price">${last ? fmtMoney(last.unitPrice) + "<small>/" + unitLabel(last.unit) + "</small>" + (curLast && q.unit === cur.unit ? "<br>" + deltaBadge(pctChange(last.unitPrice, curLast.unitPrice)) : "") : ""}</div></div>`).join("") || `<p class="empty">No hay sustitutos definidos. Agrégalos en el producto o elige otro abajo.</p>`}
      <label>Otro producto<select id="s-other"><option value="">— elegir —</option>${others}</select></label>`);
    const pick = async (id) => {
      const q = this.pmap.get(id);
      item.substituteOf = q.id === orig.id ? undefined : orig.id;
      if (q.unit !== item.unit) item.qty = null;
      item.productId = q.id;
      item.unit = q.unit;
      await this.db.put("items", item);
      await this.refresh();
      this.render();
      this.openBuy(item);
    };
    s.querySelectorAll("[data-sub]").forEach((r) => (r.onclick = () => pick(r.dataset.sub)));
    s.querySelector("#s-other").onchange = (e) => e.target.value && pick(e.target.value);
  }

  /**
   * Name of a store by id.
   * @param {number|null} id Store id.
   * @returns {string} Store name or "sin tienda".
   */
  storeName(id) {
    return this.stores.find((s) => s.id === id)?.name || "sin tienda";
  }

  /**
   * Sheet to add a product to the current week of the list.
   * @returns {void}
   */
  openAddToList() {
    const opts = this.products.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("");
    const s = this.openSheet(`
      <h2>Agregar a la lista</h2>
      <label>Producto<select id="a-prod">${opts}</select></label>
      <label>Cantidad<input id="a-qty" type="number" inputmode="decimal"></label>
      <label>Semana<select id="a-week">${[1, 2, 3, 4].map((w) => `<option ${w === (this.week === "all" ? 1 : this.week) ? "selected" : ""}>${w}</option>`).join("")}</select></label>
      <div class="btns"><button class="primary" id="a-save">Agregar</button><button id="a-new">Producto nuevo…</button></div>`);
    s.querySelector("#a-new").onclick = () => this.openProduct(null);
    s.querySelector("#a-save").onclick = async () => {
      const p = this.pmap.get(s.querySelector("#a-prod").value);
      await this.db.put("items", { month: this.month, week: Number(s.querySelector("#a-week").value), productId: p.id, qty: Number(s.querySelector("#a-qty").value) || null, baseQty: null, unit: p.unit, note: "", checked: false });
      await this.refresh();
      this.closeSheet();
      this.render();
    };
  }

  // ---------- PLAN ----------

  /**
   * Household and generator settings (saved ones over the defaults).
   * @returns {Promise<object>} Settings.
   */
  async getCfg() {
    return { ...DEFAULT_CFG, ...((await this.db.get("meta", "cfg"))?.value || {}) };
  }

  /**
   * Month after today as YYYY-MM (default for the generator).
   * @returns {string} Next month.
   */
  nextMonth() {
    const d = new Date();
    d.setMonth(d.getMonth() + 1, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }

  /**
   * Draw the planner: import the plan, set up the household and generate a month list.
   * @returns {Promise<void>}
   */
  async renderPlan() {
    const plan = (await this.db.get("meta", "plan"))?.value;
    const files = `<h3>Archivos</h3>
      <div class="btns"><button id="imp-plan">${plan ? "Reemplazar plan" : "Importar plan (.json)"}</button><button id="imp-list">Importar lista mensual (.json)</button>${plan ? `<button class="danger" id="del-plan">Quitar plan</button>` : ""}</div>
      <input id="plan-file" type="file" accept="application/json" hidden><input id="list-file" type="file" accept="application/json" hidden>`;
    const bind = () => {
      const $ = (id) => this.root.querySelector(id);
      $("#imp-plan").onclick = () => $("#plan-file").click();
      $("#imp-list").onclick = () => $("#list-file").click();
      $("#plan-file").onchange = (e) => this.importFile(e, "plan");
      $("#list-file").onchange = (e) => this.importFile(e, "list");
      if ($("#del-plan")) $("#del-plan").onclick = async () => { if (confirm("¿Quitar el plan importado de este teléfono?")) { await this.db.del("meta", "plan"); this.render(); } };
    };
    if (!plan) {
      this.root.innerHTML = `<p class="sub">La app no trae ningún plan: tú lo importas desde un archivo tuyo y se guarda solo en tu teléfono.</p>${files}`;
      return bind();
    }
    const cfg = await this.getCfg();
    const people = cfg.people.map((p, i) => `<div class="row person" data-i="${i}"><input class="p-name" value="${esc(p.name)}" aria-label="nombre"><input class="p-kg" type="number" inputmode="decimal" value="${p.kg}" aria-label="kg"><label class="chk"><input class="p-child" type="checkbox" ${p.child ? "checked" : ""}>niño</label><button class="mini p-del">✕</button></div>`).join("");
    const weekOpts = (sel) => plan.weeks.map((w) => `<option value="${w.n}" ${w.n === sel ? "selected" : ""}>Plan sem ${w.n} · ${esc(w.theme)}</option>`).join("");
    this.root.innerHTML = `
      <div class="btns"><button class="primary" id="open-cook">📖 Recetario del mes (PDF / Excel)</button></div>
      <h3>Hogar</h3>
      <p class="sub">Nombre, peso cómodo (kg) y si es niño. La proteína por comida sale de kg × ${cfg.protPerKg} ÷ ${cfg.mealsPerDay}, como indica el plan. Para el niño confirma las porciones con su pediatra.</p>
      ${people}<button id="add-person">＋ Persona</button>
      <label>Comidas al día que siguen el plato del plan<select id="c-meals">${[1, 2, 3].map((n) => `<option ${n === cfg.comboMeals ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <label>Verdura por adulto y comida (g)<input id="c-veg" type="number" value="${cfg.vegAdultG}"></label>
      <label>Porción del niño frente a un adulto (0.3 a 1)<input id="c-child" type="number" step="0.1" value="${cfg.childFactor}"></label>
      <label>Extras de cada semana (una línea: nombre, cantidad, g/ml/u)<textarea id="c-extras" rows="4" placeholder="Huevo, 12, u&#10;Yogur griego, 500, g">${esc(cfg.extras)}</textarea></label>
      <h3>Generar el mes</h3>
      <label>Mes<input id="g-month" type="month" value="${this.nextMonth()}"></label>
      ${[1, 2, 3, 4].map((w) => `<div class="row"><div class="grow"><div class="name">Semana ${w} del mes</div><select class="g-week" data-w="${w}">${weekOpts(w)}</select></div><label class="chk"><input class="g-away" data-w="${w}" type="checkbox">fuera de casa</label></div>`).join("")}
      <p class="sub">Días que cocinas en casa:</p>
      <div class="seg small" id="g-days">${DAYS.map((d, i) => `<button class="on" data-d="${i}">${d}</button>`).join("")}</div>
      ${plan.recipes && plan.recipes.filter((r) => !r.planMeal).length ? `<label>Recetas del plan económico por semana (${plan.recipes.filter((r) => !r.planMeal).length} disponibles)<select id="g-rec">${[0, 1, 2, 3].map((n) => `<option ${n === 1 ? "selected" : ""}>${n}</option>`).join("")}</select></label>` : ""}
      <label class="chk wide"><input id="g-cheap" type="checkbox"> Usar la alternativa más barata cuando ya conozca su precio</label>
      <div class="btns"><button class="primary" id="g-go">Generar lista del mes</button></div>
      ${files}`;
    bind();
    const $ = (id) => this.root.querySelector(id);
    $("#open-cook").onclick = () => { this.cookOpen = true; this.render(); };
    $("#add-person").onclick = async () => { const c = this.readPlanForm(cfg); c.people.push({ name: "Persona", kg: 60, child: false }); await this.db.put("meta", { key: "cfg", value: c }); this.render(); };
    this.root.querySelectorAll(".p-del").forEach((b) => (b.onclick = async () => { const c = this.readPlanForm(cfg); c.people.splice(Number(b.closest("[data-i]").dataset.i), 1); await this.db.put("meta", { key: "cfg", value: c }); this.render(); }));
    this.root.querySelectorAll("#g-days button").forEach((b) => (b.onclick = () => b.classList.toggle("on")));
    $("#g-go").onclick = async () => {
      const c = this.readPlanForm(cfg);
      if (!c.people.length) return this.toast("Agrega al menos una persona");
      await this.db.put("meta", { key: "cfg", value: c });
      const opts = {
        month: $("#g-month").value, cheap: $("#g-cheap").checked, recipesPerWeek: $("#g-rec") ? Number($("#g-rec").value) : 0,
        weekMap: [...this.root.querySelectorAll(".g-week")].map((x) => Number(x.value)),
        away: [...this.root.querySelectorAll(".g-away")].map((x) => x.checked),
        days: [...this.root.querySelectorAll("#g-days button")].map((x) => x.classList.contains("on")),
      };
      if (!opts.month) return this.toast("Elige el mes");
      await this.generateMonth(plan, c, opts);
    };
  }

  /**
   * Read the household fields of the planner form.
   * @param {object} base Settings to start from.
   * @returns {object} Updated settings.
   */
  readPlanForm(base) {
    const $ = (id) => this.root.querySelector(id);
    return {
      ...base,
      people: [...this.root.querySelectorAll(".person")].map((r) => ({ name: r.querySelector(".p-name").value.trim() || "Persona", kg: Number(r.querySelector(".p-kg").value) || 60, child: r.querySelector(".p-child").checked })),
      comboMeals: Number($("#c-meals").value), vegAdultG: Number($("#c-veg").value) || 200,
      childFactor: Math.min(1, Math.max(0.1, Number($("#c-child").value) || 0.5)), extras: $("#c-extras").value,
    };
  }

  /**
   * Import a plan or monthly list file chosen by the user.
   * @param {Event} e Change event of the file input.
   * @param {string} kind "plan" or "list".
   * @returns {Promise<void>}
   */
  async importFile(e, kind) {
    try {
      const data = JSON.parse(await e.target.files[0].text());
      if (kind === "plan") {
        if (data.schema !== "mercado-plan-v1") throw new Error("No es un archivo de plan");
        await this.db.put("meta", { key: "plan", value: data });
        if (data.config && !(await this.db.get("meta", "cfg"))) await this.db.put("meta", { key: "cfg", value: { ...DEFAULT_CFG, ...data.config } });
        this.toast("Plan importado");
      } else {
        await this.importMonthly(data);
        this.pickMonth();
        this.toast("Lista importada");
      }
      this.render();
    } catch (err) { this.toast("Archivo no válido: " + err.message); }
  }

  /**
   * Find a product by name or create it.
   * @param {{name:string,unit:string,cat:string}} line Plan line.
   * @returns {Promise<object>} Product.
   */
  async ensureProduct(line) {
    const key = slug(line.name);
    const found = this.products.find((p) => slug(p.name) === key || p.id === key || (p.aliases || []).some((a) => slug(a) === key));
    if (found) return found;
    const p = { id: this.uniqueId(key), name: line.name, category: CATEGORIES.includes(line.cat) ? line.cat : "Otros", unit: line.unit, barcode: "", aliases: [], subs: [] };
    await this.db.put("products", p);
    this.products.push(p);
    this.pmap.set(p.id, p);
    return p;
  }

  /**
   * Create the shopping list of a month from the plan, replacing unbought generated items of that month.
   * @param {object} plan Imported plan.
   * @param {object} cfg Household settings.
   * @param {{month:string,cheap:boolean,weekMap:number[],away:boolean[],days:boolean[]}} opts Generator options.
   * @returns {Promise<void>}
   */
  async generateMonth(plan, cfg, opts) {
    const old = this.items.filter((i) => i.month === opts.month && i.fromPlan && !i.checked);
    if (old.length && !confirm(`Ya hay una lista generada para ${this.monthLabel(opts.month)}. ¿Reemplazar los ${old.length} ítems sin comprar?`)) return;
    for (const i of old) await this.db.del("items", i.id);
    let total = 0, swapped = 0, flagged = 0, cursor = 0, used = 0;
    const menu = { key: "menu-" + opts.month, value: { weekMap: opts.weekMap, away: opts.away, days: opts.days, picks: {} } };
    const recipes = (plan.recipes || []).filter((r) => !r.planMeal);
    for (let w = 1; w <= 4; w++) {
      if (opts.away[w - 1]) continue;
      const picks = {};
      if (recipes.length) for (const slot of RECIPE_SLOTS[opts.recipesPerWeek || 0]) if (opts.days[slot] && !plan.weeks[opts.weekMap[w - 1] - 1].days[slot].meals) { picks[slot] = recipes[cursor++ % recipes.length]; used++; }
      menu.value.picks[w] = Object.fromEntries(Object.entries(picks).map(([k, r]) => [k, r.id]));
      for (const line of planWeek(plan.weeks[opts.weekMap[w - 1] - 1], opts.days, plan, cfg, picks)) {
        let p = await this.ensureProduct(line), from;
        const alt = opts.cheap ? this.cheaperAlt(p) : null;
        if (alt) { from = p.id; p = alt.p; swapped++; }
        const note = CONFLICT_RE.test(p.name) ? "Contradice el plan: revisa" : "";
        if (note) flagged++;
        await this.db.put("items", { month: opts.month, week: w, productId: p.id, qty: line.qty, baseQty: null, unit: line.unit, note, checked: false, fromPlan: true, ...(from ? { substituteOf: from } : {}) });
        total++;
      }
    }
    await this.db.put("meta", menu);
    await this.refresh();
    this.month = opts.month;
    this.pickMonth();
    this.tab = "list";
    this.render();
    this.toast(`Lista generada: ${total} ítems${used ? `, ${used} recetas` : ""}${swapped ? `, ${swapped} con alternativa más barata` : ""}${flagged ? `, ${flagged} marcados ⚠` : ""}`);
  }

  // ---------- RECIPE BOOK ----------

  /**
   * Build the name resolver that tells if an ingredient was bought, is on the list or is missing.
   * @param {string} month List month "YYYY-MM".
   * @returns {(name:string)=>{name:string,state:string}} Resolver for the recipe book.
   */
  cookResolver(month) {
    const bought = new Set(this.purchases.filter((p) => !p.quote && p.month === month && !this.outOfPlan(this.pmap.get(p.productId)?.name)).flatMap((p) => [p.productId, p.forProductId].filter(Boolean)));
    const listed = new Map();
    for (const i of this.items.filter((x) => x.month === month)) listed.set(i.substituteOf || i.productId, i.productId);
    const words = (t) => fold(t).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !["del", "las", "los", "por"].includes(w)).map((w) => (w.length > 4 ? w.replace(/(es|s)$/, "") : w));
    const find = (name) => {
      const n = fold(name), tk = words(name);
      return this.products.find((p) => fold(p.name) === n || (p.aliases || []).some((a) => fold(a) === n))
        || this.products.find((p) => fold(p.name).includes(n) || n.includes(fold(p.name)))
        || (tk.length ? this.products.find((p) => { const pw = words(p.name); return tk.every((w) => pw.includes(w)); }) : null);
    };
    const equiv = (p) => (p.category !== "Proteínas" ? null : this.products.find((q) => q.id !== p.id && bought.has(q.id) && kindOf(q.name) === kindOf(p.name) && words(q.name).some((w) => words(p.name).includes(w))) || null);
    const resolve = (name) => {
      const p = find(name);
      if (!p) return { name, state: "falta" };
      if (bought.has(p.id)) return { name: p.name, state: "comprado" };
      const subs = (p.subs || []).filter((id) => bought.has(id));
      const sub = subs.find((id) => kindOf(this.pmap.get(id)?.name) === kindOf(p.name)) || (p.category === "Proteínas" ? null : subs[0]);
      if (sub) return { name: this.pmap.get(sub).name, state: "comprado" };
      const eq = equiv(p);
      if (!sub && eq) return { name: eq.name, state: "comprado" };
      const used = this.pmap.get(listed.get(p.id)) || p;
      if (bought.has(used.id) && (p.category !== "Proteínas" || used.id === p.id)) return { name: used.name, state: "comprado" };
      return { name: used.name, state: listed.has(p.id) ? "en lista" : "falta" };
    };
    resolve.direct = (name) => { const p = find(name); return !!p && (bought.has(p.id) || !!equiv(p) || (p.subs || []).some((id) => bought.has(id) && kindOf(this.pmap.get(id)?.name) === kindOf(p.name))); };
    resolve.alts = (name) => { const p = find(name); if (!p) return []; return [p.id, ...(p.subs || []), equiv(p)?.id].filter((id) => id && bought.has(id) && (p.category !== "Proteínas" || this.pmap.get(id)?.category === "Proteínas")).map((id) => this.pmap.get(id)?.name).filter(Boolean); };
    resolve.boughtOf = (cat) => this.products.filter((p) => p.category === cat && bought.has(p.id)).map((p) => p.name);
    return resolve;
  }

  /**
   * Tell why a product is outside the nutrition plan (empty when it is allowed).
   * @param {string} name Product name.
   * @returns {string} Reason, or an empty string.
   */
  outOfPlan(name) {
    const n = fold(name || "");
    if (/oreo|ponque|pinguino|pancake|galleta|mogolla|pan bimbo|^pan |leche|crema de leche|queso crema|kefir|avena|jamon|soya/.test(n)) return "El plan no lo incluye: excluye harinas y pan, azúcar, snacks, embutidos, lácteos procesados y aceites de soya.";
    if (/arroz|quinua|pasta|arveja|platano/.test(n)) return "No está en la fórmula del plan (mitad verduras, proteína y grasa).";
    return "";
  }

  /**
   * One line telling if the day follows the plan or uses a suggested dish, and what was missing.
   * @param {object} page Day page.
   * @returns {string} HTML paragraph (empty if no check).
   */
  checkLine(page) {
    if (page.check) page.check.cls = page.check.plan ? "origin-plan" : "origin-sug";
    const c = page.check;
    if (!c) return "";
    const miss = c.missing.length ? ` Faltó: ${c.missing.join(", ")}.` : "";
    return c.plan
      ? `<p class="origin origin-plan"><b>🔵 Según el plan</b><br>${esc(c.ref)}${esc(miss)}</p>`
      : `<p class="origin origin-sug"><b>🟡 Receta sugerida</b> (faltaron ingredientes del plan)<br>${esc(c.ref)}. Tu plan pedía «${esc(c.planTitle)}».${esc(miss)}</p>`;
  }

  /**
   * Build every day of a month's recipe book from the saved menu, the plan and the purchases.
   * @param {object} plan Imported plan.
   * @param {object} cfg Household settings.
   * @param {string} month List month.
   * @returns {Promise<{week:number,idx:number,page:object}[]>} Day pages, 4 weeks x 7 days.
   */
  async cookPages(plan, cfg, month) {
    const menu = (await this.db.get("meta", "menu-" + month))?.value || { weekMap: [1, 2, 3, 4], away: [], days: [], picks: {} };
    const resolve = this.cookResolver(month);
    const rmap = new Map((plan.recipes || []).map((r) => [r.id, r]));
    const out = [];
    const plainName = (n) => n.replace(/\s*\(.*\)/, "");
    const vegs = [...new Set(resolve.boughtOf("Verduras").filter((n) => !/cebolla|ajo|tomate$|papa/i.test(n)).map(plainName))];
    const fats = [...new Set(resolve.boughtOf("Grasas y semillas"))];
    const carbs = [];
    const named = (re) => resolve.boughtOf("Condimentos").concat(resolve.boughtOf("Lácteos y huevos")).find((n) => re.test(n)) || null;
    const crema = [];
    const ctxBase = { has: (n) => resolve(n).state === "comprado", direct: resolve.direct, alts: resolve.alts, vegs, fats, carbs, crema, protAll: resolve.boughtOf("Proteínas"), vinagre: named(/balsámico/i), ajoPolvo: named(/ajo en polvo/i) };
    for (let w = 1; w <= 4; w++) {
      if (menu.away[w - 1]) continue;
      const planWeek = menu.weekMap[w - 1] || w;
      const picks = {};
      for (let i = 0; i < 7; i++) { const r = rmap.get((menu.picks[w] || {})[i]); if (r && !(plan.weeks[planWeek - 1].days[i] || {}).meals && r.ingredients.every((x) => resolve(x.name).state === "comprado")) picks[i] = r; }
      const sg = suggestWeek({ plan, week: w, planWeek, daysOn: menu.days, picks, ctx: ctxBase });
      const plan2 = { ...plan, proteins: { ...plan.proteins, ...sg.proteins } };
            for (let i = 0; i < 7; i++) out.push({ week: w, idx: i, page: buildDay({ plan: plan2, cfg, week: w, dayIdx: i, planWeek, pick: picks[i] || null, resolve, daysOn: menu.days[i] !== false, dayObj: sg.days[i] }) });
    }
    return out;
  }

  /**
   * Draw the recipe book: pick week and day, read the three meals and export to PDF or Excel.
   * @returns {Promise<void>}
   */
  async renderCook() {
    const plan = (await this.db.get("meta", "plan"))?.value;
    if (!plan) { this.cookOpen = false; return this.renderPlan(); }
    const cfg = await this.getCfg();
    const month = this.month || this.nextMonth();
    const pages = await this.cookPages(plan, cfg, month);
    this.cookAll = pages;
    if (!pages.length) { this.root.innerHTML = `<p class="empty">No hay semanas con cocina en casa en este mes.</p><div class="btns"><button id="cook-back">← Planificar</button></div>`; this.root.querySelector("#cook-back").onclick = () => { this.cookOpen = false; this.render(); }; return; }
    this.cookWeek = pages.some((p) => p.week === this.cookWeek) ? this.cookWeek : pages[0].week;
    this.cookDay = this.cookDay ?? 0;
    const weeks = [...new Set(pages.map((p) => p.week))];
    const cur = pages.find((p) => p.week === this.cookWeek && p.idx === this.cookDay) || pages.find((p) => p.week === this.cookWeek);
    const chip = (st) => `<span class="chip ${st === "comprado" ? "ok" : ""}">${st === "comprado" ? "✓ comprado" : st === "en lista" ? "pendiente" : "no está en la lista"}</span>`;
    const meals = cur.page.meals.map((m) => `
      <h3>${esc(m.name)}${m.time ? ` (${esc(m.time)})` : ""} · ${esc(m.title)}</h3>
      ${m.portions.map((x) => `<div class="sub">${esc(x.who)}: ${esc(x.text)}</div>`).join("")}
      ${m.items.length ? `<p class="sub">Ingredientes:</p>${m.items.map((i) => `<div class="row"><div class="grow">${esc(i.name)}${chip(i.state)}</div><div class="price">${esc(i.label || fmtQty(Number(i.qty), i.unit))}</div></div>`).join("")}` : ""}
      <ol class="steps">${m.steps.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>`).join("");
    this.root.innerHTML = `
      <div class="btns"><button id="cook-back">← Planificar</button></div>
      <p class="sub">Mes ${esc(this.monthLabel(month))}. Según tu plan: 3 comidas al día, sin snacks (primera comida entre 7 y 9 am, última antes de las 7 pm). Cada comida lleva la combinación del día con la proteína del día ÷ 3. Solo usa lo comprado este mes; los pasos son una guía general.</p>
      <div class="seg small" id="ck-weeks">${weeks.map((w) => `<button class="${w === this.cookWeek ? "on" : ""}" data-w="${w}">Sem ${w}</button>`).join("")}</div>
      <div class="seg small" id="ck-days">${DAYS.map((d, i) => `<button class="${i === cur.idx ? "on" : ""}" data-d="${i}">${d}</button>`).join("")}</div>
      <h2>${esc(cur.page.day)} · ${esc(cur.page.title)}</h2>
      ${this.checkLine(cur.page)}
      ${meals || `<p class="empty">Este día no se cocina en casa.</p>`}
      ${cur.page.note ? `<p class="sub">⚠ ${esc(cur.page.note)}</p>` : ""}
      <h3>Exportar</h3>
      <label>Qué incluir<select id="ck-scope"><option value="day">Solo este día</option><option value="week">Esta semana</option><option value="month">Todo el mes</option></select></label>
      <div class="btns"><button class="primary" id="ck-pdf">PDF</button><button id="ck-xlsx">Excel</button></div>`;
    const $ = (id) => this.root.querySelector(id);
    $("#cook-back").onclick = () => { this.cookOpen = false; this.render(); };
    this.root.querySelectorAll("#ck-weeks button").forEach((b) => (b.onclick = () => { this.cookWeek = Number(b.dataset.w); this.renderCook(); }));
    this.root.querySelectorAll("#ck-days button").forEach((b) => (b.onclick = () => { this.cookDay = Number(b.dataset.d); this.renderCook(); }));
    const chosen = () => { const sc = $("#ck-scope").value; return pages.filter((p) => sc === "month" || (p.week === this.cookWeek && (sc === "week" || p.idx === cur.idx))); };
    const label = () => `recetario-${month}-${$("#ck-scope").value === "month" ? "mes" : $("#ck-scope").value === "week" ? "sem" + this.cookWeek : "sem" + this.cookWeek + "-" + DAYS[cur.idx]}`;
    $("#ck-pdf").onclick = () => this.exportCook(chosen(), month, label(), "pdf");
    $("#ck-xlsx").onclick = () => this.exportCook(chosen(), month, label(), "xlsx");
  }

  /**
   * Rows that compare each day with the plan: followed or replaced, and what was missing.
   * @param {{week:number,page:object}[]} list Day pages.
   * @returns {string[][]} Rows [week and day, plan dish, result, missing].
   */
  planCheck(list) {
    return list.filter((d) => d.page.check).map((d) => [`S${d.week} ${d.page.day}`, d.page.check.planTitle, { text: d.page.check.plan ? "Según el plan" : "Sugerida", fill: d.page.check.plan ? [0.80, 0.89, 0.98] : [1, 0.95, 0.70], tag: d.page.check.plan ? "blue" : "yellow" }, d.page.check.missing.join(", ") || "-"]);
  }

  /**
   * Tell, for every food bought this month, how many days it is used in the recipe book.
   * @param {{week:number,idx:number,page:object}[]} pages All day pages of the month.
   * @param {string} month List month.
   * @returns {string[][]} Rows [product, days used, first use or reason].
   */
  coverage(pages, month) {
    const text = pages.map((d) => ({ d, t: fold(d.page.meals.map((m) => [m.title, ...m.portions.map((x) => x.text), ...m.items.map((i) => i.name), ...m.steps].join(" ")).join(" ")) }));
    const alias = { "sal refisal": /\bsal\b/, "pimienta molida alkosto": /pimienta/, "ajo nacional": /\bajo\b/, "vinagre balsamico": /balsamico/ };
    const ids = [...new Set(this.purchases.filter((p) => !p.quote && p.month === month).map((p) => p.productId))];
    const rows = [];
    for (const id of ids) {
      const p = this.pmap.get(id);
      if (!p) continue;
      if (/bolsa|esponja|fibra|paquete de|^ox/i.test(p.name) || p.category === "Suplementos") { rows.push([p.name, "0", "No es un alimento de cocina o no se identifica (revisa qué es)."]); continue; }
      const why = this.outOfPlan(p.name);
      if (why) { rows.push([p.name, "0", why]); continue; }
      const re = alias[fold(p.name)];
      const hits = text.filter((x) => (re ? re.test(x.t) : x.t.includes(fold(p.name))));
      const first = hits[0];
      const lost = /caf[eé]/i.test(p.name) ? "Se toma como bebida: negro, sin azúcar ni leche (lo permite el plan)." : p.category === "Frutas" ? "No está en las combinaciones del plan, y el plan no permite picar entre comidas." : "No entró en el menú.";
      rows.push([p.name, String(hits.length), first ? `Primera vez: semana ${first.d.week}, ${first.d.page.day}` : lost]);
    }
    return rows.sort((a, b) => Number(a[1]) - Number(b[1]) || a[0].localeCompare(b[0], "es"));
  }

  /**
   * Export day pages as a PDF or Excel file.
   * @param {{week:number,idx:number,page:object}[]} list Pages to export.
   * @param {string} month List month.
   * @param {string} name File name without extension.
   * @param {string} kind "pdf" or "xlsx".
   * @returns {Promise<void>}
   */
  async exportCook(list, month, name, kind) {
    const stLabel = (s) => (s === "comprado" ? "Comprado" : s === "en lista" ? "Pendiente" : "No está en la lista");
    if (kind === "pdf") {
      const blocks = [{ t: "title", text: `Recetario ${this.monthLabel(month)}` }];
      const weeks = [...new Set(list.map((d) => d.week))];
      weeks.forEach((w, wi) => {
        blocks.push({ t: "h1", text: `Semana ${w}: menú de la semana` });
        if (wi === 0) blocks.push({ t: "banner", fill: [0.80, 0.89, 0.98], text: "AZUL = según el plan (receta o combinación de tu plan nutricional)" }, { t: "banner", fill: [1, 0.95, 0.70], text: "AMARILLO = receta sugerida porque faltaron ingredientes del plato del plan" });
        const cell = (m) => (m ? m.title.replace(" (porción reservada)", " (reserva)") : "-");
        const star = (d, k) => (d.page.check && !d.page.check.plan ? " *" : "");
        blocks.push({ t: "grid", head: ["Día", "Desayuno", "Almuerzo", "Cena"], widths: [52, 150, 150, 150], rows: list.filter((d) => d.week === w).map((d) => [d.page.day, ...["desayuno", "almuerzo", "cena"].map((k) => (d.page.meals.length ? { text: cell(d.page.meals.find((m) => m.key === k)) + star(d, k), fill: d.page.check && !d.page.check.plan ? [1, 0.95, 0.70] : [0.80, 0.89, 0.98] } : "Fuera de casa"))]) });
        blocks.push({ t: "gap" });
      });
      blocks.push({ t: "note", text: "Plan: 3 comidas al día, sin snacks; primera comida entre 7 y 9 am y última antes de las 7 pm. Solo incluye ingredientes ya comprados. * = receta sugerida porque faltaban ingredientes del plato de tu plan." });
      blocks.push({ t: "h1", text: "Validación contra tu plan" }, { t: "grid", head: ["Día", "Plato del plan", "Resultado", "Faltante"], widths: [60, 170, 80, 190], rows: this.planCheck(list) });
      list.forEach((d) => {
        blocks.push({ t: "break" });
        blocks.push({ t: "h1", text: `Semana ${d.week} · ${d.page.day}: ${d.page.title}` });
        if (d.page.check) blocks.push({ t: "banner", fill: d.page.check.plan ? [0.80, 0.89, 0.98] : [1, 0.95, 0.70], text: d.page.check.plan ? `SEGÚN EL PLAN - ${d.page.check.ref}${d.page.check.missing.length ? `. Faltó (se omite): ${d.page.check.missing.join(", ")}` : ""}` : `RECETA SUGERIDA (faltaron ingredientes) - ${d.page.check.ref}. Tu plan pedía: ${d.page.check.planTitle}. Faltó: ${d.page.check.missing.join(", ") || "ingredientes"}` });
        if (!d.page.meals.length) blocks.push({ t: "p", text: "Día sin cocina en casa." });
        for (const m of d.page.meals) {
          blocks.push({ t: "h2", text: `${m.name}${m.time ? ` (${m.time})` : ""}: ${m.title}` });
          if (m.plate) blocks.push({ t: "plate", parts: m.plate.parts, who: m.plate.who });
          m.portions.forEach((x) => blocks.push({ t: "p", text: `${x.who}: ${x.text}` }));
          if (m.items.length) { blocks.push({ t: "p", text: `Ingredientes:` }); m.items.forEach((i) => blocks.push({ t: "li", text: `${i.name}: ${i.label || fmtQty(Number(i.qty), i.unit)}` })); }
          m.steps.forEach((t, k) => blocks.push({ t: "li", n: k + 1, text: t }));
          blocks.push({ t: "gap" });
        }
        if (d.page.note) blocks.push({ t: "note", text: d.page.note });
      });
      const cov = this.coverage(this.cookAll || list, month);
      blocks.push({ t: "break" }, { t: "h1", text: "Lo que compraste y dónde se usa" }, { t: "grid", head: ["Producto", "Días", "Detalle"], widths: [200, 40, 260], rows: cov });
      return saveBytes(makePdf(blocks, `Recetario ${month}`), name + ".pdf", "application/pdf");
    }
    const sum = [["Semana", "Día", "Comida", "Origen", "Plato", "Porciones"]], ing = [["Semana", "Día", "Comida", "Ingrediente", "Cantidad", "Estado"]], stp = [["Semana", "Día", "Comida", "Paso", "Instrucción"]];
    for (const d of list) for (const m of d.page.meals) {
      sum.push([d.week, d.page.day, m.name, d.page.check ? { text: d.page.check.plan ? "Según el plan" : "Sugerida", fill: d.page.check.plan ? "blue" : "yellow" } : "", m.title, m.portions.map((x) => `${x.who}: ${x.text}`).join(" | ")]);
      m.items.forEach((i) => ing.push([d.week, d.page.day, m.name, i.name, i.label || fmtQty(Number(i.qty), i.unit), stLabel(i.state)]));
      m.steps.forEach((t, k) => stp.push([d.week, d.page.day, m.name, k + 1, t]));
    }
    return saveBytes(makeXlsx([{ name: "Resumen", rows: sum, widths: [9, 12, 12, 16, 38, 70] }, { name: "Ingredientes", rows: ing, widths: [9, 12, 12, 32, 14, 20] }, { name: "Pasos", rows: stp, widths: [9, 12, 12, 7, 90] }, { name: "Validación", rows: [["Día", "Plato del plan", "Resultado", "Faltante"], ...this.planCheck(list).map((r) => [r[0], r[1], { text: r[2].text, fill: r[2].tag }, r[3]])], widths: [14, 40, 16, 60] }, { name: "Cobertura", rows: [["Producto", "Días usado", "Detalle"], ...this.coverage(this.cookAll || list, month)], widths: [40, 12, 60] }]), name + ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  }

  // ---------- PRODUCTS ----------

  /**
   * Draw the product catalogue with search.
   * @returns {void}
   */
  renderProducts() {
    const q = fold(this.search.trim());
    const list = this.products.filter((p) => !q || fold(p.name).includes(q) || (p.aliases || []).some((a) => fold(a).includes(q)) || this.hasCode(p, q));
    this.root.innerHTML = `
      <input id="search" type="search" placeholder="Buscar producto o alias…" value="${esc(this.search)}">
      ${list.map((p) => {
        const h = this.historyOf(p.id), l = h[h.length - 1];
        return `<div class="row" data-prod="${esc(p.id)}"><div class="grow"><div class="name">${esc(p.name)}</div><div class="sub">${esc(p.category)}${p.barcode ? " · 🏷 " + esc(p.barcode) : ""}${(p.codes || []).length ? " (+" + p.codes.length + ")" : ""}</div></div><div class="price">${l ? fmtMoney(l.unitPrice) + "<small>/" + unitLabel(l.unit) + "</small>" : ""}</div></div>`;
      }).join("") || `<p class="empty">Sin resultados.</p>`}
      <button class="fab" id="new-prod">＋ Producto nuevo</button>`;
    const input = document.getElementById("search");
    input.oninput = () => { this.search = input.value; const pos = input.selectionStart; this.renderProducts(); const n = document.getElementById("search"); n.focus(); n.setSelectionRange(pos, pos); };
    this.root.querySelectorAll("[data-prod]").forEach((r) => (r.onclick = () => this.openProduct(this.pmap.get(r.dataset.prod))));
    document.getElementById("new-prod").onclick = () => this.openProduct(null);
  }

  /**
   * Sheet to create or edit a product (name, category, unit, barcode, aliases).
   * @param {object|null} product Existing product, or null for a new one.
   * @param {object} [prefill] Values for a new product (e.g. from a scan).
   * @returns {void}
   */
  openProduct(product, prefill = {}) {
    const p = product || { name: "", category: "Otros", unit: "g", barcode: "", aliases: [], ...prefill };
    const s = this.openSheet(`
      <h2>${product ? "Editar producto" : "Producto nuevo"}</h2>
      <label>Nombre<input id="p-name" value="${esc(p.name)}"></label>
      <label>Categoría<select id="p-cat">${CATEGORIES.map((c) => `<option ${c === p.category ? "selected" : ""}>${c}</option>`).join("")}</select></label>
      <label>Se compra por<select id="p-unit"><option value="g" ${p.unit === "g" ? "selected" : ""}>peso (g / kg)</option><option value="ml" ${p.unit === "ml" ? "selected" : ""}>volumen (ml / L)</option><option value="u" ${p.unit === "u" ? "selected" : ""}>unidades</option></select></label>
      <label>Código de barras<div class="inline"><input id="p-code" inputmode="numeric" value="${esc(p.barcode)}"><button type="button" id="p-scan">📷</button></div></label>
      <label>Sustitutos (nombres separados por coma)<input id="p-subs" value="${esc((p.subs || []).map((id) => this.pmap.get(id)?.name).filter(Boolean).join(", "))}" placeholder="Ej: Tilapia, Trucha"></label>
      <label>Alias (separados por coma)<input id="p-alias" value="${esc((p.aliases || []).join(", "))}"></label>
      <div class="btns"><button class="primary" id="p-save">Guardar</button>${product ? `<button id="p-prices">Ver precios</button><button class="danger" id="p-del">Borrar</button>` : ""}</div>`);
    s.querySelector("#p-scan").onclick = async () => {
      const code = await new Scanner().scan();
      if (!code) return;
      s.querySelector("#p-code").value = code;
      if (!s.querySelector("#p-name").value) {
        const info = await lookupBarcode(code);
        if (info) s.querySelector("#p-name").value = info.name;
        else this.toast("No lo encontré en línea: escribe el nombre");
      }
    };
    s.querySelector("#p-save").onclick = async () => {
      const name = s.querySelector("#p-name").value.trim();
      if (!name) return this.toast("Falta el nombre");
      const id = product ? product.id : this.uniqueId(slug(name));
      const saved = { id, name, category: s.querySelector("#p-cat").value, unit: s.querySelector("#p-unit").value, barcode: s.querySelector("#p-code").value.trim(), aliases: s.querySelector("#p-alias").value.split(",").map((x) => x.trim()).filter(Boolean), subs: p.subs || [], codes: p.codes || [] };
      await this.db.put("products", saved);
      await this.linkSubstitutes(saved, s.querySelector("#p-subs").value);
      await this.refresh();
      this.closeSheet();
      this.render();
      this.toast("Producto guardado");
    };
    if (product) {
      s.querySelector("#p-prices").onclick = () => { this.priceProduct = product.id; this.closeSheet(); this.go("prices"); };
      s.querySelector("#p-del").onclick = () => this.confirmDeleteProduct(product);
    }
  }

  /**
   * Set the substitutes of a product from a comma list of names (creating unknown ones) and link them both ways.
   * @param {object} p Saved product.
   * @param {string} text Names separated by commas.
   * @returns {Promise<void>}
   */
  async linkSubstitutes(p, text) {
    await this.refresh();
    const names = text.split(",").map((x) => x.trim()).filter(Boolean);
    const ids = [];
    for (const name of names) {
      let q = this.products.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!q) {
        q = { id: this.uniqueId(slug(name)), name, category: p.category, unit: p.unit, barcode: "", aliases: [], subs: [] };
        await this.db.put("products", q);
        await this.refresh();
      }
      if (q.id !== p.id) ids.push(q.id);
    }
    const removed = (p.subs || []).filter((id) => !ids.includes(id));
    for (const id of removed) { const q = this.pmap.get(id); if (q) await this.db.put("products", { ...q, subs: (q.subs || []).filter((x) => x !== p.id) }); }
    for (const id of ids) { const q = this.pmap.get(id); if (!(q.subs || []).includes(p.id)) await this.db.put("products", { ...q, subs: [...(q.subs || []), p.id] }); }
    await this.db.put("products", { ...this.pmap.get(p.id), subs: ids });
  }

  /**
   * Make a product id that does not exist yet.
   * @param {string} base Slug candidate.
   * @returns {string} Unique id.
   */
  uniqueId(base) {
    let id = base || "producto", n = 2;
    while (this.pmap.has(id)) id = `${base}-${n++}`;
    return id;
  }

  /**
   * Ask before deleting a product with its list items and price history.
   * @param {object} product Product to delete.
   * @returns {void}
   */
  confirmDeleteProduct(product) {
    const n = this.historyOf(product.id).length;
    const s = this.openSheet(`<h2>¿Borrar ${esc(product.name)}?</h2><p>Se quita de la lista${n ? ` y se borran sus ${n} compras del historial` : ""}. No se puede deshacer.</p>
      <div class="btns"><button class="danger" id="d-yes">Sí, borrar</button><button id="d-no">Cancelar</button></div>`);
    s.querySelector("#d-no").onclick = () => this.closeSheet();
    s.querySelector("#d-yes").onclick = async () => {
      for (const i of this.items.filter((x) => x.productId === product.id)) await this.db.del("items", i.id);
      for (const h of this.historyOf(product.id)) await this.db.del("purchases", h.id);
      await this.db.del("products", product.id);
      for (const q of this.products.filter((x) => (x.subs || []).includes(product.id))) await this.db.put("products", { ...q, subs: q.subs.filter((id) => id !== product.id) });
      await this.refresh();
      this.closeSheet();
      this.render();
    };
  }

  /**
   * Open the price-only sheet for a product (not tied to the shopping list).
   * @param {object} p Product.
   * @returns {Promise<void>}
   */
  quoteFor(p) {
    return this.openBuy({ productId: p.id, qty: null, unit: p.unit, month: this.month, quote: true });
  }

  /**
   * Sheet to pick a product (search by name) and record a price just to keep or compare.
   * @returns {void}
   */
  openQuote() {
    const s = this.openSheet(`
      <h2>Registrar un precio</h2>
      <p class="sub">Para guardar cuánto vale algo (o verlo en otra tienda) sin comprarlo. También puedes usar 📷 arriba para escanear.</p>
      <input id="q-search" type="search" placeholder="Buscar producto…" autocomplete="off">
      <div id="q-list"></div>
      <div class="btns"><button id="q-new">＋ Producto nuevo</button></div>`);
    const paint = () => {
      const q = fold(s.querySelector("#q-search").value.trim());
      const list = this.products.filter((p) => !q || fold(p.name).includes(q) || (p.aliases || []).some((x) => fold(x).includes(q))).slice(0, 30);
      s.querySelector("#q-list").innerHTML = list.map((p) => `<div class="row" data-q="${esc(p.id)}"><div class="grow"><div class="name">${esc(p.name)}</div><div class="sub">${esc(p.category)}</div></div></div>`).join("") || `<p class="empty">Sin resultados.</p>`;
      s.querySelectorAll("[data-q]").forEach((r) => (r.onclick = () => { this.closeSheet(); this.quoteFor(this.pmap.get(r.dataset.q)); }));
    };
    s.querySelector("#q-search").oninput = paint;
    s.querySelector("#q-new").onclick = () => { const name = s.querySelector("#q-search").value.trim(); this.closeSheet(); this.openProduct(null, { name }); };
    paint();
  }

  /**
   * Scan a barcode: open the known product to buy/quote it, or the new-code sheet.
   * @returns {Promise<void>}
   */
  async onScan() {
    const code = await new Scanner().scan();
    if (!code) return;
    const p = this.products.find((x) => this.hasCode(x, code));
    if (p) {
      const item = this.items.find((i) => i.productId === p.id && i.month === this.month && !i.checked);
      if (item && this.tab !== "prices") return this.openBuy(item);
      return this.openBuy({ productId: p.id, qty: null, unit: p.unit, month: this.month, quote: this.tab === "prices" }, []);
    }
    this.toast("Código nuevo: buscando…");
    const info = await lookupBarcode(code);
    this.openNewCode(code, info);
  }

  /**
   * True if a product has this barcode (main code or an extra one).
   * @param {object} p Product.
   * @param {string} code Barcode text.
   * @returns {boolean} Match.
   */
  hasCode(p, code) {
    return !!code && (p.barcode === code || (p.codes || []).includes(code));
  }

  /**
   * Sheet for an unknown barcode: create a new product, link it to an existing
   * product (other brand/size) or register it as a substitute, plus quantity and price.
   * @param {string} code Scanned barcode.
   * @param {{name:string,quantity:string}|null} info Open Food Facts data, if any.
   * @returns {void}
   */
  openNewCode(code, info) {
    const UNITS = [["u", "unidades", 1, "u"], ["g", "kg", 1000, "g"], ["g", "g", 1, "g"], ["ml", "L", 1000, "ml"], ["ml", "ml", 1, "ml"]];
    const stores = this.stores.map((st) => `<option value="${st.id}">${esc(st.name)}</option>`).join("");
    const s = this.openSheet(`
      <h2>Código nuevo</h2>
      <p class="sub">🏷 ${esc(code)}${info ? "" : " · no lo encontré en línea, escribe el nombre"}</p>
      <div class="seg small" id="n-mode"><button data-m="new" class="on">Producto nuevo</button><button data-m="same">Misma cosa, otra marca</button><button data-m="sub">Sustituto de…</button></div>
      <p class="sub" id="n-help"></p>
      <label id="n-name-l">Nombre<input id="n-name" value="${esc(info ? info.name : "")}" placeholder="Ej: Leche Alquería 1 L"></label>
      <div id="n-ex-box" hidden><label>Producto existente<input id="n-ex-q" type="search" placeholder="Buscar…" autocomplete="off"></label><div id="n-ex-list"></div></div>
      <label id="n-cat-l">Categoría<select id="n-cat">${CATEGORIES.map((c) => `<option>${c}</option>`).join("")}</select></label>
      <label>Cantidad<div class="qty-row"><input id="n-qty" type="text" inputmode="decimal" placeholder="${info && info.quantity ? esc(info.quantity) : "ej. 1"}"><select id="n-unit"></select></div></label>
      <label id="n-count-l">¿Cuántas unidades o paquetes?<input id="n-count" type="text" inputmode="numeric" value="1"></label>
      ${this.moneyFields("n")}
      <div id="n-calc" class="calc"></div>
      <label>Tienda<select id="n-store"><option value="">— elegir —</option>${stores}<option value="new">＋ Nueva tienda aquí…</option></select></label>
      <input id="n-newstore" placeholder="Nombre de la nueva tienda" hidden>
      <div id="n-loc" class="sub"></div>
      <label class="chk wide"><input type="checkbox" id="n-quote" ${this.tab === "prices" ? "checked" : ""}> Solo guardar el precio (no es compra)</label>
      <div class="btns"><button class="primary" id="n-save">Guardar</button><button class="ghost" id="n-cancel">Cancelar</button></div>`);
    const $ = (q) => s.querySelector(q);
    let mode = "new", target = null, pos = null;
    const HELP = { new: "Se crea un producto con este código.", same: "El código se suma a un producto que ya tienes; comparten historial de precios.", sub: "Se crea un producto aparte, enlazado como sustituto del que elijas." };
    const fillUnits = () => {
      const fam = mode !== "new" && target ? target.unit : null;
      const opts = UNITS.filter((u) => !fam || u[0] === fam);
      const prev = $("#n-unit").value;
      $("#n-unit").innerHTML = opts.map((u) => `<option value="${u[0]}|${u[2]}">${u[1]}</option>`).join("");
      if (opts.some((u) => `${u[0]}|${u[2]}` === prev)) $("#n-unit").value = prev;
    };
    const calc = () => {
      const [fam, f] = $("#n-unit").value.split("|");
      $("#n-count-l").hidden = fam === "u";
      const cnt = fam === "u" ? 1 : Math.max(1, Math.round(parseDec($("#n-count").value)) || 1);
      $("#n-calc").innerHTML = this.calcLine({ unit: fam }, parseQty($("#n-qty").value) * Number(f) * cnt, this.readMoney(s, "n"));
    };
    const paintList = () => {
      const q = fold($("#n-ex-q").value.trim());
      const list = this.products.filter((p) => !q || fold(p.name).includes(q) || (p.aliases || []).some((x) => fold(x).includes(q))).slice(0, 20);
      $("#n-ex-list").innerHTML = list.map((p) => `<div class="row ${target && target.id === p.id ? "picked" : ""}" data-ex="${esc(p.id)}"><div class="grow"><div class="name">${esc(p.name)}</div><div class="sub">${esc(p.category)} · ${p.unit === "g" ? "peso" : p.unit === "ml" ? "volumen" : "unidades"}</div></div>${target && target.id === p.id ? "<b>✓</b>" : ""}</div>`).join("") || `<p class="empty">Sin resultados.</p>`;
      s.querySelectorAll("[data-ex]").forEach((r) => (r.onclick = () => { target = this.pmap.get(r.dataset.ex); $("#n-cat").value = target.category; fillUnits(); paintList(); calc(); }));
    };
    const setMode = (m) => {
      mode = m;
      s.querySelectorAll("#n-mode button").forEach((b) => b.classList.toggle("on", b.dataset.m === m));
      $("#n-help").textContent = HELP[m];
      $("#n-ex-box").hidden = m === "new";
      $("#n-name-l").hidden = m === "same";
      $("#n-cat-l").hidden = m === "same";
      fillUnits(); paintList(); calc();
    };
    s.querySelectorAll("#n-mode button").forEach((b) => (b.onclick = () => setMode(b.dataset.m)));
    $("#n-ex-q").oninput = paintList;
    this.wireMoney(s, "n", calc);
    ["#n-qty", "#n-count"].forEach((id) => ($(id).oninput = calc));
    $("#n-unit").onchange = calc;
    $("#n-store").onchange = () => ($("#n-newstore").hidden = $("#n-store").value !== "new");
    $("#n-cancel").onclick = () => this.closeSheet();
    getPosition().then((pp) => {
      pos = pp;
      if (!pp) { $("#n-loc").textContent = "Ubicación no disponible (elige la tienda a mano)."; return; }
      const near = this.stores.filter((st) => st.lat != null).map((st) => ({ st, d: distance(pp, st) })).sort((x, y) => x.d - y.d)[0];
      if (near && near.d <= NEAR_METERS && !$("#n-store").value) { $("#n-store").value = String(near.st.id); $("#n-loc").textContent = `📍 Detecté ${near.st.name} (a ${Math.round(near.d)} m)`; }
      else $("#n-loc").textContent = "📍 Ubicación lista: si es tienda nueva, elige “Nueva tienda aquí”.";
    });
    setMode("new");
    $("#n-save").onclick = async () => {
      const [fam, f] = $("#n-unit").value.split("|");
      const cnt = fam === "u" ? 1 : Math.max(1, Math.round(parseDec($("#n-count").value)) || 1);
      const qty = parseQty($("#n-qty").value) * Number(f) * cnt, m = this.readMoney(s, "n"), total = m.total;
      if (mode !== "new" && !target) return this.toast("Elige el producto existente");
      if (mode !== "same" && !$("#n-name").value.trim()) return this.toast("Falta el nombre");
      if (!(qty > 0) || !(total > 0)) return this.toast("Pon cantidad y precio");
      let storeId = $("#n-store").value ? ($("#n-store").value === "new" ? "new" : Number($("#n-store").value)) : null;
      if (storeId === "new") {
        const name = $("#n-newstore").value.trim();
        if (!name) return this.toast("Escribe el nombre de la tienda");
        storeId = await this.db.put("stores", { name, lat: pos ? pos.lat : null, lng: pos ? pos.lng : null });
      }
      const name = $("#n-name").value.trim();
      let p;
      if (mode === "same") {
        p = { ...target, aliases: [...(target.aliases || [])], codes: [...(target.codes || [])] };
        if (!p.barcode) p.barcode = code; else if (!p.codes.includes(code)) p.codes.push(code);
        if (info && info.name && !p.aliases.includes(info.name) && info.name !== p.name) p.aliases.push(info.name);
      } else {
        p = { id: this.uniqueId(slug(name)), name, category: $("#n-cat").value, unit: fam, barcode: code, aliases: [], subs: mode === "sub" ? [target.id] : [], codes: [] };
      }
      await this.db.put("products", p);
      if (mode === "sub") await this.db.put("products", { ...target, subs: [...new Set([...(target.subs || []), p.id])] });
      const isQuote = $("#n-quote").checked;
      await this.db.put("purchases", { productId: p.id, date: today(), storeId, qty, unit: p.unit, total, unitPrice: unitPrice(total, qty, p.unit), month: this.month, forProductId: mode === "sub" ? target.id : null, ...this.extras(m, cnt), ...(isQuote ? { quote: true } : {}) });
      if (!isQuote && mode !== "new") {
        const it = this.items.find((x) => x.productId === target.id && x.month === this.month && !x.checked);
        if (it) {
          if (mode === "sub") { it.substituteOf = it.substituteOf || target.id; it.productId = p.id; it.unit = p.unit; it.qty = null; }
          it.checked = true;
          await this.db.put("items", it);
        }
      }
      await this.refresh();
      this.closeSheet();
      this.render();
      this.toast(isQuote ? "Precio guardado" : "Compra guardada");
    };
  }

  // ---------- PRICES ----------

  /**
   * Draw price history: overview of changes, or the detail of one product.
   * @returns {void}
   */
  renderPrices() {
    if (this.priceProduct) return this.renderPriceDetail();
    const bought = this.products.filter((p) => this.historyOf(p.id).length).map((p) => {
      const h = this.historyOf(p.id);
      return { p, last: h[h.length - 1], prev: h[h.length - 2], n: h.length };
    }).sort((a, b) => b.last.date.localeCompare(a.last.date));
    this.root.innerHTML = bought.length ? bought.map(({ p, last, prev, n }) => `
      <div class="row" data-pp="${esc(p.id)}"><div class="grow"><div class="name">${esc(p.name)}</div><div class="sub">${n} registro${n > 1 ? "s" : ""} · ${last.quote ? "cotización · " : ""}${esc(this.storeName(last.storeId))} · ${last.date}</div></div>
      <div class="price">${fmtMoney(last.total)}<br><small>${esc(fmtQty(last.qty, last.unit))} · ${fmtMoney(last.unitPrice)}/${unitLabel(last.unit)}</small><br>${prev ? deltaBadge(pctChange(last.unitPrice, prev.unitPrice)) : ""}</div></div>`).join("")
      : `<p class="empty">Aún no hay precios. Toca un ítem de la lista para registrar su compra, o usa el botón de abajo para guardar un precio.</p>`;
    this.root.insertAdjacentHTML("beforeend", `<button class="fab" id="add-quote">＋ Registrar precio</button>`);
    document.getElementById("add-quote").onclick = () => this.openQuote();
    this.root.querySelectorAll("[data-pp]").forEach((r) => (r.onclick = () => { this.priceProduct = r.dataset.pp; this.render(); }));
  }

  /**
   * Draw the price history detail for the selected product.
   * @returns {void}
   */
  renderPriceDetail() {
    const p = this.pmap.get(this.priceProduct);
    const h = this.historyOf(p.id);
    const ups = h.map((x) => x.unitPrice);
    const avg = ups.reduce((a, b) => a + b, 0) / (ups.length || 1);
    const byStore = new Map();
    h.forEach((x) => { const k = this.storeName(x.storeId); byStore.set(k, [...(byStore.get(k) || []), x.unitPrice]); });
    const stores = [...byStore].map(([k, v]) => [k, v.reduce((a, b) => a + b, 0) / v.length]).sort((a, b) => a[1] - b[1]);
    const lb = unitLabel(p.unit);
    this.root.innerHTML = `
      <button class="ghost" id="back">← Todos</button>
      <h2>${esc(p.name)}</h2>
      ${this.sparkline(ups)}
      <div class="summary">Promedio <b>${fmtMoney(avg)}/${lb}</b> · Mínimo <b>${fmtMoney(Math.min(...ups))}</b> · Máximo <b>${fmtMoney(Math.max(...ups))}</b></div>
      ${stores.length > 1 ? `<div class="summary">Más barata en promedio: <b>${esc(stores[0][0])}</b> (${fmtMoney(stores[0][1])}/${lb})</div>` : ""}
      ${(p.subs || []).map((id) => this.pmap.get(id)).filter((q) => q && this.historyOf(q.id).length).map((q) => { const l = this.historyOf(q.id).slice(-1)[0]; return `<div class="summary">↔ ${esc(q.name)}: <b>${fmtMoney(l.unitPrice)}/${unitLabel(l.unit)}</b> ${q.unit === p.unit ? deltaBadge(pctChange(l.unitPrice, h[h.length - 1].unitPrice)) + " vs " + esc(p.name) : ""}</div>`; }).join("")}
      ${h.slice().reverse().map((x, idx, arr) => {
        const prev = arr[idx + 1];
        return `<div class="row"><div class="grow"><div class="name">${x.date} · ${esc(this.storeName(x.storeId))}${x.quote ? ` <span class="chip">cotización</span>` : ""}</div><div class="sub">${esc(this.purchaseText(x))}</div></div><div class="price">${fmtMoney(x.unitPrice)}<small>/${lb}</small><br>${prev ? deltaBadge(pctChange(x.unitPrice, prev.unitPrice)) : ""}<br><button class="mini" data-editp="${x.id}">editar</button> <button class="mini" data-delp="${x.id}">borrar</button></div></div>`;
      }).join("")}`;
    document.getElementById("back").onclick = () => { this.priceProduct = null; this.render(); };
    this.root.querySelectorAll("[data-editp]").forEach((b) => (b.onclick = () => this.openEditPurchase(this.purchases.find((x) => x.id === Number(b.dataset.editp)))));
    this.root.querySelectorAll("[data-delp]").forEach((b) => (b.onclick = async () => { await this.db.del("purchases", Number(b.dataset.delp)); await this.refresh(); this.render(); }));
  }

  /**
   * SVG line chart of unit prices over time.
   * @param {number[]} vals Prices, oldest first.
   * @returns {string} SVG markup.
   */
  sparkline(vals) {
    if (vals.length < 2) return `<p class="sub">Con una segunda compra verás la tendencia.</p>`;
    const w = 320, h = 90, pad = 8, min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
    const pts = vals.map((v, i) => [pad + (i * (w - 2 * pad)) / (vals.length - 1), h - pad - ((v - min) / span) * (h - 2 * pad)]);
    return `<svg viewBox="0 0 ${w} ${h}" class="spark" role="img" aria-label="Tendencia de precio"><polyline fill="none" stroke="var(--green)" stroke-width="2.5" points="${pts.map((q) => q.join(",")).join(" ")}"/>${pts.map((q) => `<circle cx="${q[0]}" cy="${q[1]}" r="3.5" fill="var(--green)"/>`).join("")}</svg>`;
  }

  /**
   * Import a purchases file (schema mercado-compras-v1): preview, optional replace, then load it.
   * @param {File} file JSON file with receipt lines.
   * @returns {Promise<void>}
   */
  async importReceipts(file) {
    let data;
    try { data = JSON.parse(await file.text()); } catch (err) { return this.toast("Archivo no válido"); }
    if (data.schema !== "mercado-compras-v1" || !Array.isArray(data.lines)) return this.toast("No es un archivo de compras");
    const dates = [...new Set(data.lines.map((l) => l.date))].sort();
    const stores = [...new Set(data.lines.map((l) => l.store))];
    const dup = this.purchases.filter((p) => dates.includes(p.date)).length;
    const s = this.openSheet(`
      <h2>Importar compras</h2>
      <p class="sub">${data.lines.length} líneas · ${esc(stores.join(" y "))} · ${esc(dates.join(", "))}</p>
      <label>Compras que ya tienes<select id="r-mode"><option value="dates">Reemplazar las de esas fechas (${dup})</option><option value="all">Reemplazar todas (${this.purchases.length})</option><option value="add">Dejarlas y solo agregar</option></select></label>
      <div class="btns"><button class="primary" id="r-go">Importar</button><button class="ghost" id="r-cancel">Cancelar</button></div>`);
    s.querySelector("#r-cancel").onclick = () => this.closeSheet();
    s.querySelector("#r-go").onclick = async () => {
      const mode = s.querySelector("#r-mode").value;
      const res = await this.applyReceipts(data, mode);
      this.closeSheet();
      this.render();
      this.toast(`Importado: ${res.lines} compras, ${res.created} productos nuevos, ${res.linked} vinculados`);
    };
  }

  /**
   * Load receipt lines: delete old purchases if asked, create stores/products/codes, add purchases.
   * @param {object} data Parsed purchases file.
   * @param {string} mode "dates", "all" or "add" (what to do with existing purchases).
   * @returns {Promise<{lines:number,created:number,linked:number}>} Counts.
   */
  async applyReceipts(data, mode) {
    const dates = new Set(data.lines.map((l) => l.date));
    for (const p of this.purchases.filter((x) => mode === "all" || (mode === "dates" && dates.has(x.date)))) await this.db.del("purchases", p.id);
    const storeIds = new Map();
    for (const name of new Set(data.lines.map((l) => l.store))) {
      const st = this.stores.find((x) => fold(x.name) === fold(name));
      storeIds.set(name, st ? st.id : await this.db.put("stores", { name, lat: null, lng: null }));
    }
    const prods = new Map(this.products.map((p) => [p.id, { ...p }]));
    const byName = (n) => [...prods.values()].find((p) => fold(p.name) === fold(n));
    const isCode = (c) => c && c.length >= 8 && !/^24\d{5}0{6}$/.test(c);
    const made = new Set(), linked = new Set(), touched = new Set();
    const pendingSubs = [];
    for (const l of data.lines) {
      let p = (l.match && byName(l.match)) || byName(l.product.name);
      if (p && p.unit !== l.product.unit) p = null;
      if (p) { if (!made.has(p.id)) linked.add(p.id); }
      else {
        const name = l.product.name;
        let id = slug(name), n = 2;
        while (prods.has(id)) id = `${slug(name)}-${n++}`;
        p = { id, name, category: l.product.category, unit: l.product.unit, barcode: "", aliases: [], subs: [], codes: [] };
        prods.set(id, p); made.add(id);
        for (const sn of l.product.subs || []) pendingSubs.push([id, sn]);
      }
      if (isCode(l.code)) {
        if (!p.barcode) p.barcode = l.code;
        else if (p.barcode !== l.code && !(p.codes || []).includes(l.code)) p.codes = [...(p.codes || []), l.code];
      }
      if (l.receipt && fold(l.receipt) !== fold(p.name) && !(p.aliases || []).some((x) => fold(x) === fold(l.receipt))) p.aliases = [...(p.aliases || []), l.receipt];
      touched.add(p.id);
      await this.db.put("purchases", { productId: p.id, date: l.date, storeId: storeIds.get(l.store), qty: l.qty, unit: p.unit, total: l.total, unitPrice: unitPrice(l.total, l.qty, p.unit), month: data.month || l.date.slice(0, 7), forProductId: null,
        ...(l.discount > 0 ? { listTotal: l.listTotal, discount: l.discount } : {}), ...(l.count > 1 ? { count: l.count } : {}) });
    }
    for (const [id, sn] of pendingSubs) {
      const q = byName(sn), p = prods.get(id);
      if (q && q.id !== id) { p.subs = [...new Set([...(p.subs || []), q.id])]; q.subs = [...new Set([...(q.subs || []), id])]; touched.add(q.id); }
    }
    for (const id of touched) await this.db.put("products", prods.get(id));
    for (const id of linked) {
      const it = this.items.find((x) => x.productId === id && x.month === (data.month || "") && !x.checked);
      if (it) { it.checked = true; await this.db.put("items", it); }
    }
    await this.refresh();
    return { lines: data.lines.length, created: made.size, linked: linked.size };
  }

  // ---------- SETTINGS ----------

  /**
   * Draw settings: portions, stores, backup and updates.
   * @returns {Promise<void>}
   */
  async renderSettings() {
    const factors = (await this.db.get("meta", "factors"))?.value || { Proteínas: 2.9, default: 2.0 };
    const household = (await this.db.get("meta", "household"))?.value || "";
    const gh = (await this.db.get("meta", "github"))?.value || { repo: "", token: "" };
    this.root.innerHTML = `
      <h3>Porciones del hogar</h3>
      <p class="sub">${esc(household)}. La lista base equivale a ~1 persona de 60 kg; estos factores la escalan (estimación editable).</p>
      <label>Factor proteínas<input id="f-prot" type="number" step="0.1" value="${factors["Proteínas"]}"></label>
      <label>Factor resto<input id="f-rest" type="number" step="0.1" value="${factors.default}"></label>
      <button id="f-apply">Recalcular cantidades pendientes</button>
      <h3>Tiendas</h3>
      ${this.stores.map((s) => `<div class="row"><div class="grow"><div class="name">${esc(s.name)}</div><div class="sub">${s.lat != null ? "📍 con ubicación" : "sin ubicación"}</div></div><button class="mini" data-rn="${s.id}">renombrar</button><button class="mini" data-ds="${s.id}">borrar</button></div>`).join("") || `<p class="sub">Se crean al registrar una compra.</p>`}
      <button id="add-store">＋ Tienda en mi ubicación actual</button>
      <h3>Copia de seguridad</h3>
      <p class="sub">Tus datos viven solo en este teléfono. Exporta un archivo de vez en cuando y guárdalo en Archivos (iCloud, Drive u OneDrive).</p>
      <div class="btns"><button id="exp">Exportar archivo</button><button id="imp">Importar archivo</button></div>
      <input id="imp-file" type="file" accept="application/json" hidden>
      <h3>Compras de recibos</h3>
      <p class="sub">Importa un archivo de compras (recibos ya transcritos): crea los productos y códigos que falten y registra cada compra con su descuento y cantidades.</p>
      <div class="btns"><button id="rec-imp">Importar compras</button></div>
      <input id="rec-file" type="file" accept="application/json" hidden>
      <label>Repo privado para copia (usuario/repo)<input id="g-repo" value="${esc(gh.repo)}" placeholder="jsonr26/mercado-datos"></label>
      <label>Token de GitHub (permiso Contents solo en ese repo)<input id="g-token" type="password" value="${esc(gh.token)}"></label>
      <div class="btns"><button id="g-push">Subir copia</button><button id="g-pull">Restaurar de GitHub</button></div>
      <h3>Aplicación</h3>
      <p class="sub">Versión ${APP_VERSION}</p>
      <div class="btns"><button id="upd">Buscar actualización</button><button class="danger" id="wipe">Borrar todos los datos</button></div>`;
    const $ = (id) => this.root.querySelector(id);
    $("#f-apply").onclick = () => this.applyFactors(Number($("#f-prot").value), Number($("#f-rest").value));
    $("#add-store").onclick = async () => {
      const pos = await getPosition();
      const name = prompt("Nombre de la tienda");
      if (!name) return;
      await this.db.put("stores", { name, lat: pos?.lat ?? null, lng: pos?.lng ?? null });
      await this.refresh(); this.render();
    };
    this.root.querySelectorAll("[data-rn]").forEach((b) => (b.onclick = async () => {
      const st = this.stores.find((x) => x.id === Number(b.dataset.rn));
      const name = prompt("Nuevo nombre", st.name);
      if (name) { st.name = name; await this.db.put("stores", st); await this.refresh(); this.render(); }
    }));
    this.root.querySelectorAll("[data-ds]").forEach((b) => (b.onclick = async () => {
      if (!confirm("¿Borrar esta tienda? Las compras quedarán como “sin tienda”.")) return;
      await this.db.del("stores", Number(b.dataset.ds)); await this.refresh(); this.render();
    }));
    $("#exp").onclick = async () => exportFile(await this.db.exportAll());
    $("#imp").onclick = () => $("#imp-file").click();
    $("#imp-file").onchange = async (e) => {
      try {
        const data = JSON.parse(await e.target.files[0].text());
        if (!confirm("Esto reemplaza los datos actuales. ¿Continuar?")) return;
        await this.db.importAll(data); await this.refresh(); this.render(); this.toast("Datos importados");
      } catch (err) { this.toast("Archivo no válido"); }
    };
    $("#rec-imp").onclick = () => $("#rec-file").click();
    $("#rec-file").onchange = (e) => { if (e.target.files[0]) this.importReceipts(e.target.files[0]); e.target.value = ""; };
    const saveGh = async () => { const v = { repo: $("#g-repo").value.trim(), token: $("#g-token").value.trim() }; await this.db.put("meta", { key: "github", value: v }); return v; };
    $("#g-push").onclick = async () => {
      try { await pushBackup(await saveGh(), await this.db.exportAll()); this.toast("Copia subida a GitHub"); } catch (err) { this.toast("No se pudo: " + err.message); }
    };
    $("#g-pull").onclick = async () => {
      try {
        const data = await pullBackup(await saveGh());
        if (!confirm("Esto reemplaza los datos actuales. ¿Continuar?")) return;
        await this.db.importAll(data); await this.refresh(); this.render(); this.toast("Datos restaurados");
      } catch (err) { this.toast("No se pudo: " + err.message); }
    };
    $("#upd").onclick = () => this.checkUpdate(true);
    $("#wipe").onclick = async () => {
      if (!confirm("¿Borrar TODOS los datos de la app en este teléfono?")) return;
      for (const s of ["products", "items", "purchases", "stores", "meta"]) await this.db.clear(s);
      await this.refresh(); this.month = ""; this.pickMonth(); this.render();
    };
  }

  /**
   * Recompute pending quantities from the base list using new household factors.
   * @param {number} fProt Factor for proteins.
   * @param {number} fRest Factor for everything else.
   * @returns {Promise<void>}
   */
  async applyFactors(fProt, fRest) {
    if (!(fProt > 0) || !(fRest > 0)) return this.toast("Factores inválidos");
    for (const i of this.items.filter((x) => x.baseQty && !x.checked)) {
      const f = this.pmap.get(i.productId)?.category === "Proteínas" ? fProt : fRest;
      i.qty = i.unit === "u" ? Math.max(1, Math.round(i.baseQty * f)) : Math.round((i.baseQty * f) / 5) * 5 || 5;
      await this.db.put("items", i);
    }
    await this.db.put("meta", { key: "factors", value: { "Proteínas": fProt, default: fRest } });
    await this.refresh();
    this.toast("Cantidades recalculadas");
  }

  // ---------- UPDATES ----------

  /**
   * Register the service worker and show a banner when a new version is ready.
   * @returns {Promise<void>}
   */
  async registerWorker() {
    if (!("serviceWorker" in navigator)) return;
    this.reg = await navigator.serviceWorker.register("sw.js", { updateViaCache: "none" });
    this.reg.update().catch(() => {});
    const onWaiting = (w) => { this.waitingWorker = w; document.getElementById("update-bar").hidden = false; };
    if (this.reg.waiting) onWaiting(this.reg.waiting);
    this.reg.addEventListener("updatefound", () => {
      const w = this.reg.installing;
      w.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) onWaiting(w); });
    });
    document.getElementById("update-btn").onclick = () => this.waitingWorker && this.waitingWorker.postMessage("SKIP_WAITING");
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController) location.reload(); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) this.reg.update(); });
  }

  /**
   * Ask the browser to look for a new version.
   * @param {boolean} verbose Show a message when nothing new.
   * @returns {Promise<void>}
   */
  async checkUpdate(verbose) {
    if (!this.reg) return this.toast("Sin service worker");
    await this.reg.update();
    if (verbose && !this.reg.waiting && !this.reg.installing) this.toast("Ya tienes la última versión");
  }
}

window.app = new App();
window.app.init().catch((e) => { document.getElementById("view").innerHTML = `<p class="empty">Error al iniciar: ${esc(e.message)}</p>`; });
