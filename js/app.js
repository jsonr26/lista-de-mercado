/** Main controller of "Lista de mercado": state, views and user actions. */
import { Db } from "./db.js";
import { Scanner, lookupBarcode } from "./scanner.js";
import { pushBackup, pullBackup, exportFile } from "./backup.js";
import { DEFAULT_CFG, planWeek } from "./planner.js";
import { OneDrive, redirectUri } from "./cloud.js";
import { esc, slug, fmtQty, fmtMoney, unitPrice, unitLabel, distance, today, pctChange, deltaBadge, getPosition } from "./util.js";

const APP_VERSION = "1.2.0";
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
    this.week = 1;
    this.dirty = false;
    this.syncTimer = null;
    this.filter = "pending";
    this.priceProduct = null;
    this.search = "";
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
    this.week = this.month === ym ? Math.min(4, Math.ceil(d.getDate() / 7)) : 1;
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
    return new Date(y, m - 1, 1).toLocaleDateString("es-CO", { month: "long", year: "numeric" });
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
    await this.startCloud();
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
    if (this.ready) this.markDirty();
  }

  /**
   * Switch to a tab and redraw.
   * @param {string} tab list, products, prices or settings.
   * @returns {void}
   */
  go(tab) {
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
    const titles = { list: this.month ? "Lista · " + this.monthLabel(this.month) : "Lista", plan: "Planificar mes", products: "Productos", prices: "Precios", settings: "Ajustes" };
    document.getElementById("title").textContent = titles[this.tab];
    document.getElementById("scan-btn").hidden = !["list", "products"].includes(this.tab);
    ({ list: () => this.renderList(), plan: () => this.renderPlan(), products: () => this.renderProducts(), prices: () => this.renderPrices(), settings: () => this.renderSettings() })[this.tab]();
  }

  /**
   * Show a short message at the bottom.
   * @param {string} msg Text.
   * @returns {void}
   */
  toast(msg) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => t.classList.remove("show"), 2800);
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
    const shown = monthItems.filter((i) => (this.week === "all" || i.week === this.week)
      && (this.filter === "all" || (this.filter === "pending" && !i.checked) || (this.filter === "flagged" && i.note)));
    const scope = monthItems.filter((i) => this.week === "all" || i.week === this.week);
    const done = scope.filter((i) => i.checked).length;
    const spent = this.purchases.filter((p) => p.month === this.month).reduce((s, p) => s + p.total, 0);
    let pending = 0;
    for (const i of scope.filter((x) => !x.checked && x.qty)) {
      const h = this.historyOf(i.productId);
      if (h.length && h[0].unit === i.unit) pending += (h[h.length - 1].unitPrice * i.qty) / (i.unit === "u" ? 1 : 1000);
    }
    const weeks = ["all", 1, 2, 3, 4].map((w) => `<button class="${this.week === w ? "on" : ""}" data-week="${w}">${w === "all" ? "Todo" : "Sem " + w}</button>`).join("");
    const filters = [["pending", "Pendientes"], ["all", "Todos"], ["flagged", "⚠ Contradice plan"]].map(([k, l]) => `<button class="${this.filter === k ? "on" : ""}" data-filter="${k}">${l}</button>`).join("");
    const groups = CATEGORIES.map((cat) => {
      const rows = shown.filter((i) => (this.pmap.get(i.productId)?.category || "Otros") === cat);
      if (!rows.length) return "";
      return `<h3>${esc(cat)}</h3>` + rows.sort((a, b) => this.pmap.get(a.productId).name.localeCompare(this.pmap.get(b.productId).name, "es")).map((i) => this.itemRow(i)).join("");
    }).join("");
    this.root.innerHTML = `
      <select id="month-sel" class="month-sel">${mopts}</select>
      <div class="seg">${weeks}</div>
      <div class="seg small">${filters}</div>
      <div class="summary"><b>${done}/${scope.length}</b> comprados · Gastado este mes: <b>${fmtMoney(spent)}</b>${pending ? ` · Pendiente aprox.: <b>${fmtMoney(pending)}</b>` : ""}</div>
      ${groups || `<p class="empty">No hay ítems con este filtro.</p>`}
      <button class="fab" id="add-item">＋ Agregar a la lista</button>`;
    document.getElementById("month-sel").onchange = (e) => { this.month = e.target.value; this.pickMonth(); this.render(); };
    this.root.querySelectorAll("[data-week]").forEach((b) => (b.onclick = () => { this.week = b.dataset.week === "all" ? "all" : Number(b.dataset.week); this.render(); }));
    this.root.querySelectorAll("[data-filter]").forEach((b) => (b.onclick = () => { this.filter = b.dataset.filter; this.render(); }));
    this.root.querySelectorAll("[data-check]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); this.toggleItem(Number(b.dataset.check)); }));
    this.root.querySelectorAll("[data-buy]").forEach((b) => (b.onclick = () => this.openBuy(this.items.find((i) => i.id === Number(b.dataset.buy)))));
    document.getElementById("add-item").onclick = () => this.openAddToList();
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
    const week = this.week === "all" ? `<span class="chip">S${i.week}</span>` : "";
    const orig = i.substituteOf ? this.pmap.get(i.substituteOf) : null;
    const alt = !i.checked ? this.cheaperAlt(p) : null;
    const tip = !i.checked && (this.isExpensive(p) || alt) ? `<div class="sub tip">💸 ${this.isExpensive(p) ? "Caro hoy" : "Hay opción más barata"}${alt ? ` · ${esc(alt.p.name)} ${fmtMoney(alt.price)}/${unitLabel(alt.p.unit)} (${Math.abs(alt.pct).toFixed(0)}% menos)` : ""}</div>` : "";
    return `<div class="row ${i.checked ? "done" : ""}">
      <button class="check" data-check="${i.id}" aria-label="marcar">${i.checked ? "✓" : ""}</button>
      <div class="grow" data-buy="${i.id}">
        <div class="name">${esc(p.name)} ${week}</div>
        <div class="sub">${esc(fmtQty(i.qty, i.unit))}${orig ? ` · <span class="swap">↔ en lugar de ${esc(orig.name)}</span>` : ""}${i.note ? ` · <span class="warn">⚠ ${esc(i.note)}</span>` : ""}</div>${tip}
      </div>
      <div class="price">${last ? fmtMoney(last.unitPrice) + "<small>/" + unitLabel(last.unit) + "</small>" : ""}</div>
    </div>`;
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
   * Sheet to register a purchase (price, quantity, store).
   * @param {object} item List item being bought.
   * @returns {Promise<void>}
   */
  async openBuy(item) {
    const p = this.pmap.get(item.productId);
    const h = this.historyOf(p.id);
    const last = h[h.length - 1];
    const qty0 = item.unit === p.unit && item.qty ? item.qty : "";
    const stores = this.stores.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
    const s = this.openSheet(`
      <h2>${esc(p.name)}</h2>
      <p class="sub">${last ? `Última vez: ${fmtMoney(last.unitPrice)}/${unitLabel(last.unit)} · ${esc(this.storeName(last.storeId))} · ${last.date}` : "Primera compra registrada"}</p>
      ${(() => { const a = this.cheaperAlt(p); return a ? `<p class="tip">💸 ${esc(a.p.name)} está a ${fmtMoney(a.price)}/${unitLabel(a.p.unit)} (${Math.abs(a.pct).toFixed(0)}% menos que ${esc(p.name)}).</p>` : ""; })()}
      <label>Cantidad comprada (${p.unit === "u" ? "unidades" : p.unit})<input id="b-qty" type="number" inputmode="decimal" min="0" value="${qty0}"></label>
      <label>Total pagado (COP)<input id="b-total" type="number" inputmode="numeric" min="0"></label>
      <div id="b-calc" class="calc"></div>
      <label>Tienda<select id="b-store"><option value="">— elegir —</option>${stores}<option value="new">＋ Nueva tienda aquí…</option></select></label>
      <input id="b-newstore" placeholder="Nombre de la nueva tienda" hidden>
      <div id="b-loc" class="sub"></div>
      <label>Fecha<input id="b-date" type="date" value="${today()}"></label>
      <div class="btns"><button class="primary" id="b-save">Guardar compra</button><button id="b-swap">↔ Sustituir</button><button id="b-scan">📷 Código</button><button class="ghost" id="b-remove">Quitar de la lista</button></div>`);
    const $ = (id) => s.querySelector(id);
    const calc = () => {
      const q = Number($("#b-qty").value), t = Number($("#b-total").value);
      if (!q || !t) { $("#b-calc").innerHTML = ""; return; }
      const up = unitPrice(t, q, p.unit);
      $("#b-calc").innerHTML = `= <b>${fmtMoney(up)}/${unitLabel(p.unit)}</b> ${last ? deltaBadge(pctChange(up, last.unitPrice)) + " vs. última" : ""}`;
    };
    $("#b-qty").oninput = calc;
    $("#b-total").oninput = calc;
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
      if (code && code === p.barcode) this.toast("✓ Es el producto correcto");
      else if (code) this.toast("Ese código no coincide con " + p.name);
    };
    $("#b-swap").onclick = () => this.openSubstitute(item);
    $("#b-remove").onclick = async () => { await this.db.del("items", item.id); await this.refresh(); this.closeSheet(); this.render(); };
    $("#b-save").onclick = async () => {
      const qty = Number($("#b-qty").value), total = Number($("#b-total").value);
      if (!(qty > 0) || !(total > 0)) return this.toast("Pon cantidad y total");
      let storeId = $("#b-store").value ? ($("#b-store").value === "new" ? "new" : Number($("#b-store").value)) : null;
      if (storeId === "new") {
        const name = $("#b-newstore").value.trim();
        if (!name) return this.toast("Escribe el nombre de la tienda");
        storeId = await this.db.put("stores", { name, lat: pos ? pos.lat : null, lng: pos ? pos.lng : null });
      }
      await this.db.put("purchases", { productId: p.id, date: $("#b-date").value || today(), storeId, qty, unit: p.unit, total, unitPrice: unitPrice(total, qty, p.unit), month: item.month, forProductId: item.substituteOf || null });
      item.checked = true;
      await this.db.put("items", item);
      await this.refresh();
      this.closeSheet();
      this.render();
      this.toast("Compra guardada");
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
      this.root.innerHTML = `<p class="sub">La app no trae ningún plan: tú lo importas desde un archivo tuyo y se guarda solo en tu teléfono (y en tu OneDrive si lo conectas).</p>${files}`;
      return bind();
    }
    const cfg = await this.getCfg();
    const people = cfg.people.map((p, i) => `<div class="row person" data-i="${i}"><input class="p-name" value="${esc(p.name)}" aria-label="nombre"><input class="p-kg" type="number" inputmode="decimal" value="${p.kg}" aria-label="kg"><label class="chk"><input class="p-child" type="checkbox" ${p.child ? "checked" : ""}>niño</label><button class="mini p-del">✕</button></div>`).join("");
    const weekOpts = (sel) => plan.weeks.map((w) => `<option value="${w.n}" ${w.n === sel ? "selected" : ""}>Plan sem ${w.n} · ${esc(w.theme)}</option>`).join("");
    this.root.innerHTML = `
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
      <label class="chk wide"><input id="g-cheap" type="checkbox"> Usar la alternativa más barata cuando ya conozca su precio</label>
      <div class="btns"><button class="primary" id="g-go">Generar lista del mes</button></div>
      ${files}`;
    bind();
    const $ = (id) => this.root.querySelector(id);
    $("#add-person").onclick = async () => { const c = this.readPlanForm(cfg); c.people.push({ name: "Persona", kg: 60, child: false }); await this.db.put("meta", { key: "cfg", value: c }); this.render(); };
    this.root.querySelectorAll(".p-del").forEach((b) => (b.onclick = async () => { const c = this.readPlanForm(cfg); c.people.splice(Number(b.closest("[data-i]").dataset.i), 1); await this.db.put("meta", { key: "cfg", value: c }); this.render(); }));
    this.root.querySelectorAll("#g-days button").forEach((b) => (b.onclick = () => b.classList.toggle("on")));
    $("#g-go").onclick = async () => {
      const c = this.readPlanForm(cfg);
      if (!c.people.length) return this.toast("Agrega al menos una persona");
      await this.db.put("meta", { key: "cfg", value: c });
      const opts = {
        month: $("#g-month").value, cheap: $("#g-cheap").checked,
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
        this.markDirty();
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
    let total = 0, swapped = 0, flagged = 0;
    for (let w = 1; w <= 4; w++) {
      if (opts.away[w - 1]) continue;
      for (const line of planWeek(plan.weeks[opts.weekMap[w - 1] - 1], opts.days, plan, cfg)) {
        let p = await this.ensureProduct(line), from;
        const alt = opts.cheap ? this.cheaperAlt(p) : null;
        if (alt) { from = p.id; p = alt.p; swapped++; }
        const note = CONFLICT_RE.test(p.name) ? "Contradice el plan: revisa" : "";
        if (note) flagged++;
        await this.db.put("items", { month: opts.month, week: w, productId: p.id, qty: line.qty, baseQty: null, unit: line.unit, note, checked: false, fromPlan: true, ...(from ? { substituteOf: from } : {}) });
        total++;
      }
    }
    await this.refresh();
    this.month = opts.month;
    this.pickMonth();
    this.tab = "list";
    this.render();
    this.toast(`Lista generada: ${total} ítems${swapped ? `, ${swapped} con alternativa más barata` : ""}${flagged ? `, ${flagged} marcados ⚠` : ""}`);
  }

  // ---------- CLOUD ----------

  /**
   * Prepare OneDrive: finish a pending sign-in and look for a newer remote copy.
   * @returns {Promise<void>}
   */
  async startCloud() {
    const cfg = (await this.db.get("meta", "onedrive"))?.value || { clientId: "", tenant: "consumers" };
    this.cloud = new OneDrive(cfg, (c) => this.db.put("meta", { key: "onedrive", value: c }));
    try {
      if (await this.cloud.handleRedirect()) { this.tab = "settings"; this.render(); this.toast("OneDrive conectado"); }
    } catch (e) { this.toast("OneDrive: " + e.message); }
    if (this.cloud.connected) {
      try {
        const remote = await this.cloud.remoteTime();
        const last = (await this.db.get("meta", "lastSync"))?.value || 0;
        if (remote && remote > last + 1000 && confirm("Hay una copia más reciente en OneDrive. ¿Cargarla ahora? Reemplaza lo que hay en este teléfono.")) await this.syncDown();
      } catch (e) { this.toast("OneDrive: vuelve a conectar (" + e.message + ")"); }
    }
  }

  /**
   * Flag local changes and schedule an automatic upload when OneDrive is connected.
   * @returns {void}
   */
  markDirty() {
    this.dirty = true;
    if (this.cloud && this.cloud.connected) {
      clearTimeout(this.syncTimer);
      this.syncTimer = setTimeout(() => this.syncUp(true), 8000);
    }
  }

  /**
   * Upload all data to OneDrive.
   * @param {boolean} silent Do not show success messages.
   * @returns {Promise<void>}
   */
  async syncUp(silent = false) {
    try {
      const t = await this.cloud.push(await this.db.exportAll());
      await this.db.put("meta", { key: "lastSync", value: t });
      this.dirty = false;
      if (!silent) this.toast("Subido a OneDrive");
    } catch (e) { this.toast("OneDrive: " + e.message); }
  }

  /**
   * Replace local data with the OneDrive copy.
   * @returns {Promise<void>}
   */
  async syncDown() {
    try {
      const data = await this.cloud.pull();
      if (!data) return this.toast("No hay copia en OneDrive todavía");
      this.ready = false;
      await this.db.importAll(data);
      await this.db.put("meta", { key: "lastSync", value: (await this.cloud.remoteTime()) || Date.now() });
      await this.refresh();
      this.ready = true;
      this.pickMonth();
      this.render();
      this.toast("Datos cargados desde OneDrive");
    } catch (e) { this.ready = true; this.toast("OneDrive: " + e.message); }
  }

  // ---------- PRODUCTS ----------

  /**
   * Draw the product catalogue with search.
   * @returns {void}
   */
  renderProducts() {
    const q = this.search.toLowerCase();
    const list = this.products.filter((p) => !q || p.name.toLowerCase().includes(q) || (p.aliases || []).some((a) => a.toLowerCase().includes(q)) || p.barcode === q);
    this.root.innerHTML = `
      <input id="search" type="search" placeholder="Buscar producto o alias…" value="${esc(this.search)}">
      ${list.map((p) => {
        const h = this.historyOf(p.id), l = h[h.length - 1];
        return `<div class="row" data-prod="${esc(p.id)}"><div class="grow"><div class="name">${esc(p.name)}</div><div class="sub">${esc(p.category)}${p.barcode ? " · 🏷 " + esc(p.barcode) : ""}</div></div><div class="price">${l ? fmtMoney(l.unitPrice) + "<small>/" + unitLabel(l.unit) + "</small>" : ""}</div></div>`;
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
      const saved = { id, name, category: s.querySelector("#p-cat").value, unit: s.querySelector("#p-unit").value, barcode: s.querySelector("#p-code").value.trim(), aliases: s.querySelector("#p-alias").value.split(",").map((x) => x.trim()).filter(Boolean), subs: p.subs || [] };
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
   * Scan a barcode and jump to the matching product or offer to create it.
   * @returns {Promise<void>}
   */
  async onScan() {
    const code = await new Scanner().scan();
    if (!code) return;
    const p = this.products.find((x) => x.barcode === code);
    if (p) {
      const item = this.items.find((i) => i.productId === p.id && i.month === this.month && !i.checked) || this.items.find((i) => i.productId === p.id && i.month === this.month);
      if (item) return this.openBuy(item);
      return this.openProduct(p);
    }
    this.toast("Código nuevo: buscando…");
    const info = await lookupBarcode(code);
    this.openProduct(null, { barcode: code, name: info ? info.name : "" });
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
      <div class="row" data-pp="${esc(p.id)}"><div class="grow"><div class="name">${esc(p.name)}</div><div class="sub">${n} compra${n > 1 ? "s" : ""} · ${esc(this.storeName(last.storeId))} · ${last.date}</div></div>
      <div class="price">${fmtMoney(last.unitPrice)}<small>/${unitLabel(last.unit)}</small><br>${prev ? deltaBadge(pctChange(last.unitPrice, prev.unitPrice)) : ""}</div></div>`).join("")
      : `<p class="empty">Aún no hay compras. Toca un ítem de la lista para registrar su precio.</p>`;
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
        return `<div class="row"><div class="grow"><div class="name">${x.date} · ${esc(this.storeName(x.storeId))}</div><div class="sub">${esc(fmtQty(x.qty, x.unit))} por ${fmtMoney(x.total)}</div></div><div class="price">${fmtMoney(x.unitPrice)}<small>/${lb}</small><br>${prev ? deltaBadge(pctChange(x.unitPrice, prev.unitPrice)) : ""}<br><button class="mini" data-delp="${x.id}">borrar</button></div></div>`;
      }).join("")}`;
    document.getElementById("back").onclick = () => { this.priceProduct = null; this.render(); };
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
      <h3>OneDrive (automático)</h3>
      <p class="sub">Guarda y sincroniza tus datos en una carpeta privada de tu OneDrive (Apps → carpeta de la app). Cada cambio se sube solo.</p>
      <label>ID de aplicación (Azure)<input id="od-id" value="${esc(this.cloud.cfg.clientId || "")}" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"></label>
      <label>Tipo de cuenta<select id="od-tenant"><option value="consumers" ${this.cloud.cfg.tenant === "consumers" ? "selected" : ""}>Personal (outlook, hotmail, live)</option><option value="organizations" ${this.cloud.cfg.tenant === "organizations" ? "selected" : ""}>Trabajo o escuela</option><option value="common" ${this.cloud.cfg.tenant === "common" ? "selected" : ""}>Ambas</option></select></label>
      <p class="sub">URI de redirección para registrar: <b>${esc(redirectUri())}</b></p>
      <p class="sub">Estado: ${this.cloud.connected ? "conectado" : "sin conectar"}${this.dirty ? " · cambios pendientes de subir" : ""}</p>
      <div class="btns"><button id="od-conn">${this.cloud.connected ? "Reconectar" : "Conectar OneDrive"}</button>${this.cloud.connected ? `<button id="od-up">Subir ahora</button><button id="od-down">Bajar ahora</button><button class="danger" id="od-off">Desconectar</button>` : ""}</div>
      <h3>Copia de seguridad</h3>
      <p class="sub">Los datos viven en este teléfono (y en OneDrive si lo conectas). Puedes exportar un archivo cuando quieras.</p>
      <div class="btns"><button id="exp">Exportar archivo</button><button id="imp">Importar archivo</button></div>
      <input id="imp-file" type="file" accept="application/json" hidden>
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
    const saveOd = async () => { this.cloud.cfg.clientId = $("#od-id").value.trim(); this.cloud.cfg.tenant = $("#od-tenant").value; await this.db.put("meta", { key: "onedrive", value: this.cloud.cfg }); };
    $("#od-conn").onclick = async () => { await saveOd(); if (!this.cloud.cfg.clientId) return this.toast("Falta el ID de aplicación"); this.cloud.login(); };
    if (this.cloud.connected) {
      $("#od-up").onclick = async () => { await saveOd(); await this.syncUp(); this.render(); };
      $("#od-down").onclick = async () => { if (confirm("Esto reemplaza los datos de este teléfono con los de OneDrive. ¿Continuar?")) await this.syncDown(); };
      $("#od-off").onclick = async () => { this.cloud.cfg.token = null; await this.db.put("meta", { key: "onedrive", value: this.cloud.cfg }); this.render(); };
    }
    $("#exp").onclick = async () => exportFile(await this.db.exportAll());
    $("#imp").onclick = () => $("#imp-file").click();
    $("#imp-file").onchange = async (e) => {
      try {
        const data = JSON.parse(await e.target.files[0].text());
        if (!confirm("Esto reemplaza los datos actuales. ¿Continuar?")) return;
        await this.db.importAll(data); await this.refresh(); this.render(); this.toast("Datos importados");
      } catch (err) { this.toast("Archivo no válido"); }
    };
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
    this.reg = await navigator.serviceWorker.register("sw.js");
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
