/** Menu suggestions: builds plan-style days from what was actually bought, without repeating dishes in a week (pure logic, no DOM). */

import { kindOf } from "./recipebook.js";

/** Cooking variants per protein kind: phrase for the title and the plan-style cook text (method · seasonings). */
const VARIANTS = {
  ave: [["en salsa cremosa con", "Sartén · ajo + pimienta + orégano", true], ["al horno con", "Horno 190°C · limón + ajo + romero"], ["a la plancha con", "Plancha · ajo + páprika + comino"], ["en freidora de aire con", "Airfryer 180°C · orégano + limón + ajo"], ["al curry suave con", "Sartén · curry + cúrcuma + ajo"], ["en hebras con", "Hervido · cebolla + ajo + cilantro"]],
  res: [["a la plancha con", "Plancha · ajo + pimienta + romero"], ["al salteado con", "Sartén fuego alto · ajo + jengibre + limón"], ["al horno con", "Horno 200°C · ajo + mostaza + tomillo"]],
  molida: [["en salsa cremosa con", "Sartén · cebolla + ajo + pimienta", true], ["al salteado con", "Sartén · ajo + comino + páprika"], ["en guiso con", "Sartén · cebolla + orégano + ajo"], ["en cazuela con", "Sartén · ajo + cúrcuma + cilantro"]],
  pescado: [["al horno con", "Horno 190°C · limón + eneldo + ajo"], ["a la plancha con", "Plancha · ajo + limón + perejil"], ["al vapor con", "Vapor · jengibre + limón"]],
  marisco: [["al ajillo con", "Sartén fuego alto · ajo + limón + perejil"], ["con páprika y", "Sartén fuego alto · páprika + ajo + limón"]],
  cerdo: [["en salsa cremosa con", "Sartén · ajo + pimienta + tomillo", true], ["a la plancha con", "Plancha · ajo + pimienta + orégano"], ["al horno con", "Horno 190°C · ajo + romero + limón"]],
  huevo: [["en sartén con", "Sartén tapado · ajo + páprika"]],
};

/**
 * Pick items from a list by rotation, skipping none.
 * @param {string[]} arr Source list.
 * @param {number} start Rotation start.
 * @param {number} n How many items.
 * @returns {string[]} Chosen items (no repeats).
 */
function rotate(arr, start, n) {
  const out = [];
  for (let i = 0; i < arr.length && out.length < n; i++) out.push(arr[(start + i) % arr.length]);
  return out;
}

/**
 * Build the 7 days of a week from the plan days when their protein was bought, and from bought items otherwise.
 * @param {{plan:object,week:number,planWeek:number,daysOn:boolean[],picks:object,ctx:{direct:Function,alts:Function,vegs:string[],fats:string[]}}} a Inputs; ctx.direct(name) tells if the plan item itself was bought, ctx.alts(name) lists bought alternatives.
 * @returns {{days:object[],proteins:object}} Days in plan shape (suggested ones have `suggested:true`) and extra protein records they need.
 */
export function suggestWeek(a) {
  const { plan, week, planWeek, daysOn, picks, ctx } = a;
  const wk = plan.weeks[planWeek - 1];
  const fatDef = new Map();
  for (const w of plan.weeks) for (const d of w.days) for (const f of d.fats || []) if (!fatDef.has(f.name)) fatDef.set(f.name, f);
  const low = (t) => t.toLowerCase();
  const fatOf = (n) => {
    const f = [...fatDef.values()].find((x) => low(n).includes(low(x.name)) || low(x.name).includes(low(n)));
    if (f) return { ...f, name: n };
    if (/aguacate/i.test(n)) return { name: n, qty: 0.5, unit: "u", cat: "Grasas y semillas" };
    if (/aceite/i.test(n)) return { name: n, qty: 10, unit: "ml", cat: "Grasas y semillas" };
    return { name: n, qty: 15, unit: "g", cat: "Grasas y semillas" };
  };
  const cands = [];
  const seen = new Set();
  for (const [key, pr] of Object.entries(plan.proteins)) {
    for (const nm of ctx.alts(pr.name)) {
      if (seen.has(nm)) continue;
      seen.add(nm);
      cands.push({ key: "sug:" + nm, name: nm, per100: pr.per100, yield: pr.yield, cat: pr.cat, unitsPerAdult: pr.unitsPerAdult, kind: kindOf(nm), planKey: key });
    }
  }
  const EST = { ave: [31, 0.65], res: [31, 0.75], molida: [26, 0.75], pescado: [25, 0.8], marisco: [24, 0.85], cerdo: [21, 0.8] };
  for (const nm of ctx.protAll || []) {
    const kind = kindOf(nm);
    if (seen.has(nm) || !EST[kind]) continue;
    seen.add(nm);
    cands.push({ key: "sug:" + nm, name: nm, per100: EST[kind][0], yield: EST[kind][1], cat: "Proteínas", kind });
  }
  const proteins = {};
  const used = new Map();
  const bump = (n) => used.set(n, (used.get(n) || 0) + 1);
  const rmap = new Map((plan.recipes || []).map((r) => [r.id, r]));
  /** Check a day that carries one recipe per meal: which ingredients were not bought. */
  const mealCheck = (d) => {
    const recs = Object.values(d.meals).map((id) => rmap.get(id)).filter(Boolean);
    const ings = recs.flatMap((r) => r.ingredients);
    const miss = (i) => !(i.cat === "Proteínas" ? ctx.direct(i.name) : ctx.has(i.name));
    const missing = [...new Set(ings.filter(miss).map((i) => i.name))];
    const protMiss = ings.some((i) => i.cat === "Proteínas" && miss(i));
    const others = ings.filter((i) => i.cat !== "Proteínas");
    const otherMiss = others.filter(miss).length;
    return { plan: !protMiss && otherMiss * 2 < Math.max(1, others.length), planTitle: recs.map((r) => r.title).join(" / "), missing, ref: `Plan nutricional · Semana ${planWeek} (${wk.theme}) · ${d.day}` };
  };
  const checks = wk.days.map((d, i) => {
    if (daysOn[i] === false || d.free) return null;
    if (d.meals) return mealCheck(d);
    if (picks[i]) return { plan: true, planTitle: picks[i].title, missing: [], ref: `Receta de «Cocina Real para Todos»: ${picks[i].title}` };
    const pr = plan.proteins[d.protein];
    const missing = [];
    if (pr && !ctx.direct(pr.name)) missing.push(`${pr.name} (proteína)`);
    const vegMiss = (d.veg || []).filter((v) => !ctx.has(v));
    const vegOk = (d.veg || []).length - vegMiss.length >= Math.ceil((d.veg || []).length / 2);
    missing.push(...vegMiss.map((v) => `${v} (verdura)`));
    const fatMiss = (d.fats || []).filter((f) => !ctx.has(f.name)).map((f) => `${f.name} (grasa)`);
    missing.push(...fatMiss);
    return { plan: !(pr && !ctx.direct(pr.name)) && vegOk, planTitle: d.title, missing, ref: `Plan nutricional · Semana ${planWeek} (${wk.theme}) · ${d.day}` };
  });
  const days = wk.days.map((d, i) => {
    if (daysOn[i] === false || d.free || picks[i] || d.meals) return d;
    const pr = plan.proteins[d.protein];
    if (checks[i] && checks[i].plan) { if (pr) bump(pr.name); return d; }
    return null;
  });
  let creamUsed = false;
  const decorate = (d, i) => {
    if (d.free || picks[i] || daysOn[i] === false) return d;
    const out = { ...d, check: checks[i] };
    const n = (week - 1) * 7 + i;
    if (ctx.carbs.length) out.carb = ctx.carbs[n % ctx.carbs.length];
    if (ctx.ajoPolvo && n % 3 === 1) out.cook = (out.cook || "").replace(/\bajo\b/i, ctx.ajoPolvo.toLowerCase());
    const finish = [];
    if (out.cream && ctx.crema.length) finish.push(`Baja el fuego y agrega 2 cucharadas de ${ctx.crema[(week - 1) % ctx.crema.length]}; calienta 1 minuto sin dejar que hierva y mezcla con la proteína.`);
    if (ctx.vinagre && n % 2 === 0) finish.push(`Aliña las verduras crudas con 1 cucharadita de ${ctx.vinagre.toLowerCase()} y un chorrito de aceite.`);
    if (finish.length) out.finish = finish;
    return out;
  };
  return {
    days: days.map((d, i) => {
      if (d) return decorate(d, i);
      const meat = cands.filter((c) => c.kind !== "huevo");
      const pool = meat.length ? meat : cands;
      if (!pool.length) return decorate(wk.days[i], i);
      const best = pool.map((c) => ({ c, n: used.get(c.name) || 0 })).sort((x, y) => x.n - y.n || ((pool.indexOf(x.c) - i - week + 99 * pool.length) % pool.length) - ((pool.indexOf(y.c) - i - week + 99 * pool.length) % pool.length))[0].c;
      const times = used.get(best.name) || 0;
      bump(best.name);
      const vars = VARIANTS[best.kind] || VARIANTS.ave;
      const plain = vars.map((v, k) => k).filter((k) => !vars[k][2]);
      let vi = plain.length ? plain[(times + week - 1) % plain.length] : 0;
      if (!creamUsed && ctx.crema.length) { const ci = vars.findIndex((v) => v[2]); if (ci >= 0) { vi = ci; creamUsed = true; } }
      const [phrase, cook, cream] = vars[vi];
      const vegs = rotate(ctx.vegs, i * 2 + (week - 1) * 3, Math.min(3, ctx.vegs.length));
      const fats = rotate(ctx.fats.filter((n) => /aceite/i.test(n)).concat(rotate(ctx.fats.filter((n) => !/aceite/i.test(n)), i + week, 1)), 0, 2).map((n) => { return fatOf(n); });
      proteins[best.key] = { name: best.name, per100: best.per100, yield: best.yield, cat: best.cat, ...(best.unitsPerAdult ? { unitsPerAdult: best.unitsPerAdult } : {}) };
      const short = best.name.replace(/\s*\(.*\)/, "");
      return decorate({ day: wk.days[i].day, title: `${short} ${phrase} ${vegs.slice(0, 2).join(" y ")}`.trim(), veg: vegs, protein: best.key, fats, cook, suggested: true, ...(cream ? { cream: true } : {}) }, i);
    }),
    proteins,
  };
}
