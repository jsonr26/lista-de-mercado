/** Backup helpers: file export/import and optional copy to a private GitHub repo. */

const PATH = "backup/mercado.json";

/**
 * Encode text as base64 keeping accents.
 * @param {string} text UTF-8 text.
 * @returns {string} Base64.
 */
function toB64(text) {
  return btoa(unescape(encodeURIComponent(text)));
}

/**
 * Decode base64 into UTF-8 text.
 * @param {string} b64 Base64 (may contain newlines).
 * @returns {string} Text.
 */
function fromB64(b64) {
  return decodeURIComponent(escape(atob(b64.replace(/\n/g, ""))));
}

/**
 * Call the GitHub contents API for the backup file.
 * @param {{repo:string,token:string}} cfg Repo as owner/name and token.
 * @param {string} method HTTP method.
 * @param {object} [body] JSON body.
 * @returns {Promise<Response>} Fetch response.
 */
function api(cfg, method, body) {
  return fetch(`https://api.github.com/repos/${cfg.repo}/contents/${PATH}`, {
    method,
    headers: { Authorization: `Bearer ${cfg.token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
}

/**
 * Upload the backup JSON to GitHub (creates or updates the file).
 * @param {{repo:string,token:string}} cfg Repo and token.
 * @param {object} data Backup object.
 * @returns {Promise<void>}
 */
export async function pushBackup(cfg, data) {
  let sha;
  const cur = await api(cfg, "GET");
  if (cur.ok) sha = (await cur.json()).sha;
  else if (cur.status !== 404) throw new Error("GitHub respondió " + cur.status);
  const res = await api(cfg, "PUT", { message: "Copia de seguridad " + new Date().toISOString(), content: toB64(JSON.stringify(data)), sha });
  if (!res.ok) throw new Error("GitHub respondió " + res.status);
}

/**
 * Download the backup JSON from GitHub.
 * @param {{repo:string,token:string}} cfg Repo and token.
 * @returns {Promise<object>} Backup object.
 */
export async function pullBackup(cfg) {
  const res = await api(cfg, "GET");
  if (!res.ok) throw new Error("GitHub respondió " + res.status);
  return JSON.parse(fromB64((await res.json()).content));
}

/**
 * Save the backup as a file (share sheet on iPhone when available).
 * @param {object} data Backup object.
 * @returns {Promise<void>}
 */
export async function exportFile(data) {
  const name = `mercado-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([JSON.stringify(data)], name, { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    await navigator.share({ files: [file], title: name });
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
