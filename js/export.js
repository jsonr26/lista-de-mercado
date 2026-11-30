/** File export helpers without libraries: a text PDF writer, a minimal XLSX (zip) writer and a share/download function. */

const WIDTHS = {
  " ": 278, "!": 278, '"': 355, "#": 556, "$": 556, "%": 889, "&": 667, "'": 191, "(": 333, ")": 333, "*": 389, "+": 584, ",": 278, "-": 333, ".": 278, "/": 278,
  ":": 278, ";": 278, "<": 584, "=": 584, ">": 584, "?": 556, "@": 1015, "[": 278, "\\": 278, "]": 278, "^": 469, "_": 556, "`": 333, "{": 334, "|": 260, "}": 334, "~": 584,
};
"0123456789".split("").forEach((c) => (WIDTHS[c] = 556));
const UP = { A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611 };
const LO = { a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500 };
Object.assign(WIDTHS, UP, LO);

const REPLACE = { "✓": "(ok)", "✗": "(falta)", "≈": "~", "→": "->", "—": "-", "–": "-", "’": "'", "‘": "'", "“": '"', "”": '"', "…": "...", "•": "-", "◻": "[ ]", "⚠": "!", "°": "°", "×": "x", "·": "·" };
const ACCENT_BASE = { á: "a", é: "e", í: "i", ó: "o", ú: "u", ü: "u", ñ: "n", Á: "A", É: "E", Í: "I", Ó: "O", Ú: "U", Ü: "U", Ñ: "N" };

/**
 * Make text safe for the PDF's Latin-1 font (replaces symbols the font lacks).
 * @param {string} s Any text.
 * @returns {string} Text with only Latin-1 characters.
 */
function latin(s) {
  return Array.from(String(s)).map((ch) => (REPLACE[ch] !== undefined ? REPLACE[ch] : ch.charCodeAt(0) < 256 ? ch : "?")).join("");
}

/**
 * Width of a text in 1/1000 em using Helvetica metrics (accents count as their base letter).
 * @param {string} s Latin-1 text.
 * @param {boolean} bold Bold font (about 6% wider).
 * @returns {number} Width in 1/1000 em.
 */
function textWidth(s, bold) {
  let w = 0;
  for (const ch of s) w += WIDTHS[ch] || WIDTHS[ACCENT_BASE[ch]] || 556;
  return bold ? w * 1.06 : w;
}

/**
 * Wrap text into lines that fit a width.
 * @param {string} text Latin-1 text.
 * @param {number} size Font size in points.
 * @param {number} maxW Width in points.
 * @param {boolean} bold Bold font.
 * @returns {string[]} Lines.
 */
function wrap(text, size, maxW, bold) {
  const out = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const test = line ? line + " " + word : word;
    if (textWidth(test, bold) * size / 1000 <= maxW) line = test;
    else { if (line) out.push(line); line = word; }
  }
  if (line) out.push(line);
  return out.length ? out : [""];
}

/**
 * Escape a Latin-1 string for a PDF literal string.
 * @param {string} s Text.
 * @returns {string} Escaped text (non-ASCII as octal).
 */
function pdfStr(s) {
  return s.replace(/[\\()]/g, (c) => "\\" + c).replace(/[^\x20-\x7e]/g, (c) => "\\" + c.charCodeAt(0).toString(8).padStart(3, "0"));
}

const PLATE_COL = { carb: [0.80, 0.68, 0.48], veg: [0.56, 0.78, 0.45], prot: [0.85, 0.45, 0.35], fat: [0.97, 0.80, 0.30] };
const PLATE_NAME = { carb: "Acompañamiento", veg: "Verduras", prot: "Proteína", fat: "Grasa saludable" };

/**
 * Draw a plate seen from above: a round plate split in sectors, with the legend of what goes in each part.
 * @param {{parts:{k:string,frac:number,label:string}[],who:string}} b Plate block.
 * @param {string[][]} pages Page command lists.
 * @param {Function} getY Reads the current y.
 * @param {Function} setY Sets the current y.
 * @param {Function} newPage Starts a new page.
 * @param {number} M Page margin.
 * @param {number} W Page width.
 * @returns {void}
 */
function drawPlate(b, pages, getY, setY, newPage, M, W) {
  const R = 52, H = R * 2 + 14;
  if (getY() - H < M) newPage();
  const top = getY(), cx = M + R + 6, cy = top - R - 6, out = pages[pages.length - 1];
  const disc = (r, col, a0, a1) => {
    const pts = [];
    const n = Math.max(6, Math.round(60 * (a1 - a0) / (2 * Math.PI)));
    if (a1 - a0 < 6.28) pts.push([cx, cy]);
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    out.push(`${col.join(" ")} rg ` + pts.map((q, i) => `${q[0].toFixed(1)} ${q[1].toFixed(1)} ${i ? "l" : "m"}`).join(" ") + " f");
  };
  disc(R, [0.88, 0.88, 0.88], 0, 6.2832);
  disc(R - 6, [1, 1, 1], 0, 6.2832);
  let a = Math.PI / 2;
  for (const p of b.parts) { const a1 = a + p.frac * 2 * Math.PI; disc(R - 9, PLATE_COL[p.k] || [0.7, 0.7, 0.7], a, a1); a = a1; }
  out.push(`1 1 1 RG 1.5 w ${cx} ${cy} m ${cx} ${(cy + R - 9).toFixed(1)} l S`);
  let ly = top - 14;
  const lx = M + 2 * R + 30;
  out.push(`BT /F2 9 Tf 0 0 0 rg ${lx} ${ly} Td (${pdfStr(latin(`Plato de ${b.who}`))}) Tj ET`);
  for (const p of b.parts) {
    ly -= 16;
    out.push(`${(PLATE_COL[p.k] || [0.7, 0.7, 0.7]).join(" ")} rg ${lx} ${ly - 2} 9 9 re f`);
    const frac = Math.abs(p.frac - 0.5) < 0.02 ? "1/2" : Math.abs(p.frac - 0.25) < 0.02 ? "1/4" : Math.abs(p.frac - 1 / 3) < 0.02 ? "1/3" : Math.round(p.frac * 100) + " %";
    const lines = wrap(latin(`${PLATE_NAME[p.k]} (${frac} del plato): ${p.label}`), 9, W - M - lx - 16, false);
    lines.forEach((ln, i) => { out.push(`BT /F1 9 Tf 0 0 0 rg ${lx + 14} ${ly - i * 11} Td (${pdfStr(ln)}) Tj ET`); });
    ly -= (lines.length - 1) * 11;
  }
  out.push("0 0 0 rg");
  setY(top - H);
}

/**
 * Draw a full-width colored banner with text (used to mark plan vs suggested recipes).
 * @param {{text:string,fill:number[]}} b Banner block.
 * @param {string[][]} pages Page command lists.
 * @param {Function} getY Reads the current y.
 * @param {Function} setY Sets the current y.
 * @param {Function} newPage Starts a new page.
 * @param {number} M Page margin.
 * @param {number} W Page width.
 * @returns {void}
 */
function drawBanner(b, pages, getY, setY, newPage, M, W) {
  const size = 9.5, lead = 12, lines = wrap(latin(b.text), size, W - 2 * M - 12, false), h = lines.length * lead + 10;
  if (getY() - h < M) newPage();
  const out = pages[pages.length - 1], y0 = getY();
  out.push(`${b.fill.join(" ")} rg ${M} ${y0 - h} ${W - 2 * M} ${h} re f`);
  lines.forEach((ln, k) => out.push(`BT /F1 ${size} Tf 0 0 0 rg ${M + 6} ${(y0 - 12 - k * lead).toFixed(1)} Td (${pdfStr(ln)}) Tj ET`));
  setY(y0 - h - 6);
}

/**
 * Draw a table (week grid) with header, borders and wrapped cell text.
 * @param {{head:string[],rows:string[][],widths:number[]}} b Grid block.
 * @param {string[][]} pages Page command lists.
 * @param {Function} getY Reads the current y.
 * @param {Function} setY Sets the current y.
 * @param {Function} newPage Starts a new page.
 * @param {number} M Page margin.
 * @param {number} W Page width.
 * @returns {void}
 */
function drawGrid(b, pages, getY, setY, newPage, M, W) {
  const total = W - 2 * M, sum = b.widths.reduce((s, v) => s + v, 0), cw = b.widths.map((v) => (v / sum) * total);
  const size = 8.5, lead = 10.5, pad = 4;
  const txt = (c) => (c && typeof c === "object" ? c.text : c);
  const rowH = (cells, bold) => Math.max(...cells.map((c, i) => wrap(latin(txt(c)), size, cw[i] - 2 * pad, bold).length)) * lead + 2 * pad;
  const draw = (cells, head, bold) => {
    const h = rowH(cells, bold);
    if (getY() - h < M + 20) newPage();
    const out = pages[pages.length - 1], y0 = getY();
    let x = M;
    cells.forEach((c, i) => {
      out.push(head ? `0.18 0.49 0.2 rg ${x} ${y0 - h} ${cw[i]} ${h} re f` : c && typeof c === "object" ? `${c.fill.join(" ")} rg ${x} ${y0 - h} ${cw[i]} ${h} re f` : (i === 0 ? `0.93 0.96 0.93 rg ${x} ${y0 - h} ${cw[i]} ${h} re f` : ""));
      out.push(`0.6 0.6 0.6 RG 0.5 w ${x} ${y0 - h} ${cw[i]} ${h} re S`);
      wrap(latin(txt(c)), size, cw[i] - 2 * pad, bold).forEach((ln, k) => out.push(`BT /${bold || i === 0 ? "F2" : "F1"} ${size} Tf ${head ? "1 1 1" : "0 0 0"} rg ${(x + pad).toFixed(1)} ${(y0 - pad - size - k * lead + 1.5).toFixed(1)} Td (${pdfStr(ln)}) Tj ET`));
      x += cw[i];
    });
    out.push("0 0 0 rg");
    setY(y0 - h);
  };
  draw(b.head, true, true);
  b.rows.forEach((r) => draw(r, false, false));
}

/**
 * Build a simple multi-page A4 PDF from text blocks.
 * @param {{t:string,text?:string}[]} blocks Blocks: title, h1, h2, p, li, gap, break.
 * @param {string} title Document title (metadata).
 * @returns {Uint8Array} PDF bytes.
 */
export function makePdf(blocks, title) {
  const W = 595, H = 842, M = 48, maxW = W - 2 * M;
  const STYLE = { title: [19, true, 8], h1: [14, true, 6], h2: [11.5, true, 4], p: [10, false, 3], li: [10, false, 2], note: [9, false, 3] };
  const pages = [[]];
  let y = H - M;
  const put = (text, x, size, bold) => pages[pages.length - 1].push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${x.toFixed(1)} ${y.toFixed(1)} Td (${pdfStr(text)}) Tj ET`);
  const newPage = () => { pages.push([]); y = H - M; };
  for (const b of blocks) {
    if (b.t === "break") { newPage(); continue; }
    if (b.t === "gap") { y -= 8; continue; }
    if (b.t === "plate") { drawPlate(b, pages, () => y, (v) => { y = v; }, newPage, M, W); continue; }
    if (b.t === "banner") { drawBanner(b, pages, () => y, (v) => { y = v; }, newPage, M, W); continue; }
    if (b.t === "grid") { drawGrid(b, pages, () => y, (v) => { y = v; }, newPage, M, W); continue; }
    const [size, bold, after] = STYLE[b.t] || STYLE.p;
    const indent = b.t === "li" ? 14 : 0;
    const text = latin(b.text || "");
    const lines = wrap(text, size, maxW - indent, bold);
    const lead = size * 1.28;
    if (b.t === "h1" || b.t === "h2") { if (y - lead * 3 < M) newPage(); }
    lines.forEach((ln, i) => {
      if (y - lead < M) newPage();
      y -= lead;
      if (b.t === "li" && i === 0) put(b.n ? `${b.n}.` : "-", M + 2, size, false);
      put(ln, M + indent, size, bold);
    });
    y -= after;
  }
  const objs = [];
  const add = (s) => { objs.push(s); return objs.length; };
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add("PAGES");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const pageIds = [];
  pages.forEach((cmds, i) => {
    const total = pages.length;
    const footer = `BT /F1 8 Tf ${(W / 2 - 20).toFixed(1)} 24 Td (${pdfStr(`Página ${i + 1} de ${total}`)}) Tj ET`;
    const stream = cmds.join("\n") + "\n" + footer;
    const cid = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cid} 0 R >>`));
  });
  objs[1] = `<< /Type /Pages /Kids [${pageIds.map((n) => n + " 0 R").join(" ")}] /Count ${pageIds.length} >>`;
  const infoId = add(`<< /Title (${pdfStr(latin(title))}) /Producer (Lista de mercado) >>`);
  let out = "%PDF-1.4\n";
  const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255;
  return bytes;
}

const CRC_TABLE = (() => {
  const t = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t.push(c >>> 0); }
  return t;
})();

/**
 * CRC-32 of bytes (needed by the zip format).
 * @param {Uint8Array} bytes Data.
 * @returns {number} Unsigned CRC.
 */
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Build an uncompressed zip file.
 * @param {{name:string,data:Uint8Array}[]} files Files to store.
 * @returns {Uint8Array} Zip bytes.
 */
export function makeZip(files) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  const u16 = (v) => [v & 255, (v >> 8) & 255], u32 = (v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data);
    const head = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(f.data.length), ...u32(f.data.length), ...u16(name.length), ...u16(0), ...name]);
    parts.push(head, f.data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(f.data.length), ...u32(f.data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name]));
    offset += head.length + f.data.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(offset), ...u16(0)]);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let pos = 0;
  for (const p of all) { out.set(p, pos); pos += p.length; }
  return out;
}

/**
 * Escape text for XML and drop control characters.
 * @param {string} s Text.
 * @returns {string} Safe XML text.
 */
function xml(s) {
  return String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Column letter for a zero-based index (0 -> A).
 * @param {number} i Column index.
 * @returns {string} Letters.
 */
function colName(i) {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/**
 * Build an .xlsx workbook (real Excel file) from rows of text and numbers.
 * @param {{name:string,rows:Array<Array<string|number>>,widths?:number[]}[]} sheets Sheets; first row is the bold header.
 * @returns {Uint8Array} XLSX bytes.
 */
export function makeXlsx(sheets) {
  const enc = new TextEncoder();
  const f = (name, text) => ({ name, data: enc.encode(text) });
  const names = sheets.map((s, i) => xml(s.name.replace(/[\[\]:*?/\\]/g, " ").slice(0, 31) || `Hoja${i + 1}`));
  const files = [
    f("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`),
    f("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    f("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    f("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    f("xl/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF2E7D32"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFCCE3FA"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2B3"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="4" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`),
  ];
  sheets.forEach((s, si) => {
    const cols = (s.widths || []).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("");
    const rows = s.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
      const ref = colName(ci) + (ri + 1), cell = v && typeof v === "object" ? v : null, st = ri === 0 ? 1 : cell ? (cell.fill === "blue" ? 3 : 4) : 2;
      if (cell) v = cell.text;
      return typeof v === "number" && Number.isFinite(v) ? `<c r="${ref}" s="${st}"><v>${v}</v></c>` : `<c r="${ref}" s="${st}" t="inlineStr"><is><t xml:space="preserve">${xml(v ?? "")}</t></is></c>`;
    }).join("")}</row>`).join("");
    files.push(f(`xl/worksheets/sheet${si + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols ? `<cols>${cols}</cols>` : ""}<sheetData>${rows}</sheetData></worksheet>`));
  });
  return makeZip(files);
}

/**
 * Share a file with the phone's share sheet (Save to Files, WhatsApp...) or download it.
 * @param {Uint8Array} bytes File content.
 * @param {string} name File name.
 * @param {string} type MIME type.
 * @returns {Promise<void>}
 */
export async function saveBytes(bytes, name, type) {
  const file = new File([bytes], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e && e.name === "AbortError") return; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
