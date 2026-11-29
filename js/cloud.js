/** OneDrive sync (personal data file in the app's own OneDrive folder) using OAuth2 PKCE from the browser. */

const GRAPH = "https://graph.microsoft.com/v1.0/me/drive/special/approot:/mercado.json";
const SCOPE = "Files.ReadWrite.AppFolder offline_access";

/**
 * Redirect URI = this page without query or hash (must match the Azure registration exactly).
 * @returns {string} URI.
 */
export function redirectUri() {
  return location.origin + location.pathname;
}

/**
 * Random URL-safe string.
 * @param {number} n Number of random bytes.
 * @returns {string} base64url text.
 */
function randomString(n = 32) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * PKCE code challenge for a verifier.
 * @param {string} verifier Random verifier.
 * @returns {Promise<string>} base64url SHA-256.
 */
export async function challengeOf(verifier) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(d))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Client for sign-in, token refresh and file upload/download on OneDrive. */
export class OneDrive {
  /**
   * @param {{clientId:string,tenant:string,token?:object}} cfg Saved settings (tokens included).
   * @param {(cfg:object)=>Promise<void>} save Persists the settings.
   */
  constructor(cfg, save) {
    this.cfg = cfg;
    this.save = save;
  }

  /**
   * True when sign-in was completed and a refresh token exists.
   * @returns {boolean} Connected flag.
   */
  get connected() {
    return !!(this.cfg.token && this.cfg.token.refresh);
  }

  /**
   * Start sign-in by redirecting to Microsoft (PKCE, no secret).
   * @returns {Promise<void>}
   */
  async login() {
    const verifier = randomString(48), state = randomString(16);
    localStorage.setItem("od-pkce", JSON.stringify({ verifier, state }));
    const q = new URLSearchParams({ client_id: this.cfg.clientId, response_type: "code", redirect_uri: redirectUri(), scope: SCOPE, code_challenge: await challengeOf(verifier), code_challenge_method: "S256", state, response_mode: "query" });
    location.href = `https://login.microsoftonline.com/${this.cfg.tenant || "consumers"}/oauth2/v2.0/authorize?${q}`;
  }

  /**
   * Finish sign-in if the page was opened with ?code= from Microsoft.
   * @returns {Promise<boolean|null>} true if finished, null if no code, throws on error.
   */
  async handleRedirect() {
    const p = new URLSearchParams(location.search);
    if (!p.has("code") && !p.has("error")) return null;
    const saved = JSON.parse(localStorage.getItem("od-pkce") || "null");
    history.replaceState({}, "", redirectUri());
    if (p.has("error")) throw new Error(p.get("error_description") || p.get("error"));
    if (!saved || saved.state !== p.get("state")) throw new Error("Respuesta de inicio de sesión no válida");
    localStorage.removeItem("od-pkce");
    await this.token({ grant_type: "authorization_code", code: p.get("code"), code_verifier: saved.verifier });
    return true;
  }

  /**
   * Call the token endpoint and store the result.
   * @param {object} params Grant parameters.
   * @returns {Promise<void>}
   */
  async token(params) {
    const body = new URLSearchParams({ client_id: this.cfg.clientId, redirect_uri: redirectUri(), scope: SCOPE, ...params });
    const res = await fetch(`https://login.microsoftonline.com/${this.cfg.tenant || "consumers"}/oauth2/v2.0/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error_description || j.error || "Error de Microsoft " + res.status);
    this.cfg.token = { access: j.access_token, refresh: j.refresh_token || (this.cfg.token && this.cfg.token.refresh), expires: Date.now() + (j.expires_in - 60) * 1000 };
    await this.save(this.cfg);
  }

  /**
   * Valid access token, refreshing it when needed.
   * @returns {Promise<string>} Access token.
   */
  async access() {
    if (!this.connected) throw new Error("OneDrive no conectado");
    if (Date.now() >= this.cfg.token.expires) await this.token({ grant_type: "refresh_token", refresh_token: this.cfg.token.refresh });
    return this.cfg.token.access;
  }

  /**
   * Last modified time of the remote file.
   * @returns {Promise<number|null>} Epoch ms, or null if the file does not exist yet.
   */
  async remoteTime() {
    const res = await fetch(GRAPH, { headers: { Authorization: "Bearer " + (await this.access()) } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error("OneDrive respondió " + res.status);
    return Date.parse((await res.json()).lastModifiedDateTime);
  }

  /**
   * Upload the data file (overwrites).
   * @param {object} data Backup object.
   * @returns {Promise<number>} Remote modified time (epoch ms).
   */
  async push(data) {
    const res = await fetch(GRAPH + ":/content", { method: "PUT", headers: { Authorization: "Bearer " + (await this.access()), "Content-Type": "application/json" }, body: JSON.stringify(data) });
    if (!res.ok) throw new Error("OneDrive respondió " + res.status);
    return Date.parse((await res.json()).lastModifiedDateTime);
  }

  /**
   * Download the data file.
   * @returns {Promise<object|null>} Backup object or null if none.
   */
  async pull() {
    const res = await fetch(GRAPH + ":/content", { headers: { Authorization: "Bearer " + (await this.access()) } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error("OneDrive respondió " + res.status);
    return res.json();
  }
}
