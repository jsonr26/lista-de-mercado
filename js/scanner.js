/** Barcode scanning with the camera (ZXing) and product lookup in Open Food Facts. */

/** Full-screen camera overlay that reads one barcode. */
export class Scanner {
  /** Create a scanner (nothing starts until scan() is called). */
  constructor() {
    this.reader = null;
    this.overlay = null;
  }

  /**
   * Show the camera and wait for a code, a typed code or cancel.
   * @returns {Promise<string|null>} Code text, or null if cancelled.
   */
  scan() {
    return new Promise((resolve) => {
      const ov = document.createElement("div");
      ov.className = "scanner";
      ov.innerHTML = `
        <video playsinline muted autoplay></video>
        <div class="scan-frame"></div>
        <div class="scan-msg">Apunta al código de barras</div>
        <form class="scan-manual"><input inputmode="numeric" placeholder="o escribe el código" /><button>OK</button></form>
        <button type="button" class="scan-cancel">Cancelar</button>`;
      document.body.appendChild(ov);
      this.overlay = ov;
      const finish = (code) => { this.stop(); resolve(code); };
      ov.querySelector(".scan-cancel").onclick = () => finish(null);
      ov.querySelector("form").onsubmit = (e) => {
        e.preventDefault();
        const v = ov.querySelector("input").value.trim();
        if (v) finish(v);
      };
      this.start(ov.querySelector("video"), finish, ov.querySelector(".scan-msg"));
    });
  }

  /**
   * Start the ZXing decoder on the video element.
   * @param {HTMLVideoElement} video Video element.
   * @param {(code:string)=>void} done Called with the decoded text.
   * @param {HTMLElement} msg Element for status messages.
   * @returns {Promise<void>}
   */
  async start(video, done, msg) {
    try {
      const Z = window.ZXing;
      const hints = new Map();
      hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.CODE_128]);
      this.reader = new Z.BrowserMultiFormatReader(hints, 300);
      await this.reader.decodeFromConstraints({ video: { facingMode: { ideal: "environment" } } }, video, (result) => {
        if (result) done(result.getText());
      });
    } catch (e) {
      msg.textContent = "No pude abrir la cámara. Revisa el permiso o escribe el código.";
    }
  }

  /** Stop the camera and remove the overlay. */
  stop() {
    try { this.reader && this.reader.reset(); } catch (e) { /* ignore */ }
    this.overlay && this.overlay.remove();
    this.reader = null;
    this.overlay = null;
  }
}

/**
 * Look a barcode up in Open Food Facts.
 * @param {string} code Barcode digits.
 * @returns {Promise<{name:string,quantity:string}|null>} Product info or null if unknown/offline.
 */
export async function lookupBarcode(code) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 6000);
  try {
    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,brands,quantity`;
    const res = await fetch(url, { signal: ctl.signal });
    const j = await res.json();
    if (j.status !== 1 || !j.product) return null;
    const p = j.product;
    const name = [p.product_name, p.brands && p.brands.split(",")[0]].filter(Boolean).join(" · ");
    return name ? { name, quantity: p.quantity || "" } : null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
