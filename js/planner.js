/** Pure planning logic: turns an imported plan + household settings into weekly shopping quantities (no DOM, no storage). */

export const DEFAULT_CFG = {
  people: [{ name: "Adulto 1", kg: 70, child: false }, { name: "Adulto 2", kg: 70, child: false }],
  comboMeals: 3, mealsPerDay: 3, protPerKg: 1.5, vegAdultG: 200, childFactor: 0.5, extras: "",
};

/**
 * Round a quantity to a shopping-friendly step.
 * @param {number} qty Raw quantity.
 * @param {string} unit g, ml or u.
 * @returns {number} Rounded quantity (whole units, or multiples of 5).
 */
export function roundQty(qty, unit) {
  return unit === "u" ? Math.max(1, Math.ceil(qty - 1e-9)) : Math.max(5, Math.round(qty / 5) * 5);
}

/**
 * Protein grams one person needs in a single meal.
 * @param {{kg:number}} person Person with comfortable weight.
 * @param {object} cfg Household settings.
 * @returns {number} Grams of protein per meal.
 */
export function proteinPerMeal(person, cfg) {
  return (person.kg * cfg.protPerKg) / cfg.mealsPerDay;
}

/**
 * Adult-equivalents sharing a plate (children count by childFactor).
 * @param {object} cfg Household settings.
 * @returns {number} Equivalents.
 */
export function adultEq(cfg) {
  return cfg.people.reduce((s, p) => s + (p.child ? cfg.childFactor : 1), 0);
}

/**
 * Ingredients for ONE day of the plan, for the whole household.
 * @param {object} day Plan day (veg, protein key, fats, extras).
 * @param {object} plan Imported plan (needs plan.proteins).
 * @param {object} cfg Household settings.
 * @returns {Array<{name:string,qty:number,unit:string,cat:string}>} Raw (unrounded) ingredients.
 */
export function planDay(day, plan, cfg) {
  if (day.meals) {
    const rmap = new Map((plan.recipes || []).map((r) => [r.id, r]));
    return Object.values(day.meals).map((id) => rmap.get(id)).filter(Boolean).flatMap((r) => {
      const k = adultEq(cfg) / r.servings;
      return r.ingredients.map((i) => ({ name: i.name, qty: i.qty * k, unit: i.unit, cat: i.cat }));
    });
  }
  if (day.free || !day.protein) return [];
  const out = [], meals = cfg.comboMeals, eq = adultEq(cfg);
  const pr = plan.proteins[day.protein];
  if (pr) {
    if (pr.unitsPerAdult) out.push({ name: pr.name, qty: pr.unitsPerAdult * eq * meals, unit: "u", cat: pr.cat });
    else {
      const prot = cfg.people.reduce((s, p) => s + proteinPerMeal(p, cfg), 0) * meals;
      out.push({ name: pr.name, qty: prot / (pr.per100 / 100) / pr.yield, unit: "g", cat: pr.cat });
    }
  }
  const vegTotal = cfg.vegAdultG * eq * meals;
  for (const v of day.veg || []) out.push({ name: v, qty: vegTotal / day.veg.length, unit: "g", cat: "Verduras" });
  for (const f of [...(day.fats || []), ...(day.extras || [])]) out.push({ name: f.name, qty: f.qty * eq * meals, unit: f.unit, cat: f.cat });
  return out;
}

/**
 * Parse the free-text weekly extras ("Huevo, 14, u" per line).
 * @param {string} text Lines of "name, qty, unit".
 * @returns {Array<{name:string,qty:number,unit:string,cat:string}>} Extras.
 */
export function parseExtras(text) {
  return (text || "").split("\n").map((l) => l.split(",").map((x) => x.trim())).filter((a) => a[0] && Number(a[1]) > 0)
    .map((a) => ({ name: a[0], qty: Number(a[1]), unit: ["g", "ml", "u"].includes(a[2]) ? a[2] : "g", cat: "Otros" }));
}

/** Weekday indexes (0 = Monday) that get a recipe, for 0 to 3 recipes per week. */
export const RECIPE_SLOTS = [[], [2], [2, 5], [1, 3, 5]];

/**
 * Ingredients of a recipe scaled to the household (recipe servings -> adult equivalents x meals).
 * @param {{servings:number,ingredients:Array}} recipe Recipe with quantities for `servings` portions.
 * @param {object} cfg Household settings.
 * @returns {Array<{name:string,qty:number,unit:string,cat:string}>} Raw ingredients.
 */
export function planRecipe(recipe, cfg) {
  const k = (adultEq(cfg) * cfg.comboMeals) / recipe.servings;
  return recipe.ingredients.map((i) => ({ name: i.name, qty: i.qty * k, unit: i.unit, cat: i.cat }));
}

/**
 * Aggregate one plan week into shopping lines.
 * @param {object} week Plan week with 7 days.
 * @param {boolean[]} daysOn Which days are cooked at home (length 7).
 * @param {object} plan Imported plan.
 * @param {object} cfg Household settings.
 * @param {Object<number,object>} [picks] Recipe to use instead of the plan day, by weekday index.
 * @returns {Array<{name:string,qty:number,unit:string,cat:string}>} Rounded lines, one per name+unit.
 */
export function planWeek(week, daysOn, plan, cfg, picks = {}) {
  const acc = new Map();
  const add = (l) => {
    const k = l.name.toLowerCase() + "|" + l.unit;
    const cur = acc.get(k);
    if (cur) cur.qty += l.qty; else acc.set(k, { ...l });
  };
  week.days.forEach((d, i) => {
    if (daysOn[i] === false) return;
    (picks[i] ? planRecipe(picks[i], cfg) : planDay(d, plan, cfg)).forEach(add);
  });
  parseExtras(cfg.extras).forEach(add);
  return [...acc.values()].map((l) => ({ ...l, qty: roundQty(l.qty, l.unit) })).sort((a, b) => a.cat.localeCompare(b.cat, "es") || a.name.localeCompare(b.name, "es"));
}
