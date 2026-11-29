/** IndexedDB storage: products, list items, purchases, stores and small meta values. */

const STORES = ["products", "items", "purchases", "stores", "meta"];
const SECRET_META = ["github", "onedrive", "lastSync", "dirty"];

/**
 * Turn an IndexedDB request into a promise.
 * @param {IDBRequest} req Request to wait for.
 * @returns {Promise<*>} Request result.
 */
function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Thin promise wrapper over IndexedDB for this app. */
export class Db {
  /**
   * @param {string} name Database name.
   */
  constructor(name = "mercado") {
    this.name = name;
    this.db = null;
  }

  /**
   * Open (and create if needed) the database.
   * @returns {Promise<Db>} This instance.
   */
  open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(this.name, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        d.createObjectStore("products", { keyPath: "id" });
        d.createObjectStore("items", { keyPath: "id", autoIncrement: true });
        d.createObjectStore("purchases", { keyPath: "id", autoIncrement: true });
        d.createObjectStore("stores", { keyPath: "id", autoIncrement: true });
        d.createObjectStore("meta", { keyPath: "key" });
      };
      req.onsuccess = () => { this.db = req.result; resolve(this); };
      req.onerror = () => reject(req.error);
    });
  }

  /**
   * Object store handle for a transaction.
   * @param {string} store Store name.
   * @param {IDBTransactionMode} mode readonly or readwrite.
   * @returns {IDBObjectStore} Store.
   */
  os(store, mode = "readonly") {
    return this.db.transaction(store, mode).objectStore(store);
  }

  /**
   * Read every record of a store.
   * @param {string} store Store name.
   * @returns {Promise<Array>} Records.
   */
  all(store) { return wrap(this.os(store).getAll()); }

  /**
   * Read one record by key.
   * @param {string} store Store name.
   * @param {*} key Primary key.
   * @returns {Promise<*>} Record or undefined.
   */
  get(store, key) { return wrap(this.os(store).get(key)); }

  /**
   * Insert or update a record.
   * @param {string} store Store name.
   * @param {object} value Record.
   * @returns {Promise<*>} Key of the record.
   */
  put(store, value) { return wrap(this.os(store, "readwrite").put(value)); }

  /**
   * Delete a record by key.
   * @param {string} store Store name.
   * @param {*} key Primary key.
   * @returns {Promise<void>}
   */
  del(store, key) { return wrap(this.os(store, "readwrite").delete(key)); }

  /**
   * Remove every record of a store.
   * @param {string} store Store name.
   * @returns {Promise<void>}
   */
  clear(store) { return wrap(this.os(store, "readwrite").clear()); }

  /**
   * Dump the data stores (not meta secrets) to a plain object for backup.
   * @returns {Promise<object>} Backup object.
   */
  async exportAll() {
    const out = { app: "lista-de-mercado", version: 1, exportedAt: new Date().toISOString() };
    for (const s of ["products", "items", "purchases", "stores"]) out[s] = await this.all(s);
    out.meta = (await this.all("meta")).filter((m) => !SECRET_META.includes(m.key));
    return out;
  }

  /**
   * Replace all data with a backup object.
   * @param {object} data Backup produced by exportAll.
   * @returns {Promise<void>}
   */
  async importAll(data) {
    if (data.app !== "lista-de-mercado") throw new Error("Archivo no válido");
    const keep = (await this.all("meta")).filter((m) => SECRET_META.includes(m.key));
    for (const s of ["products", "items", "purchases", "stores", "meta"]) {
      if (s === "meta" && !data.meta) continue;
      await this.clear(s);
      for (const r of data[s] || []) if (s !== "meta" || !SECRET_META.includes(r.key)) await this.put(s, r);
    }
    for (const m of keep) await this.put("meta", m);
  }
}

export { STORES };
