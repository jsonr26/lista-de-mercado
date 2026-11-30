/** Daily recipe book: builds breakfast, lunch and dinner with household portions and step-by-step cooking (pure logic, no DOM). */

import { adultEq, proteinPerMeal } from "./planner.js";

const GREENS = /espinaca|r[uú]cula|kale|berros|lechuga|hojas verdes|acelga|pepino|tomate cherry|rábano|rabano|apio/i;

/**
 * Pick the cooking method from the plan's cook text.
 * @param {string} cook Text such as "Horno 190°C · limón + ajo".
 * @returns {string} One of horno, plancha, sarten, airfryer, hervido, vapor.
 */
export function methodOf(cook) {
  const t = (cook || "").toLowerCase();
  if (/air ?fryer|freidora/.test(t)) return "airfryer";
  if (/horno|hornead|asad/.test(t)) return "horno";
  if (/plancha|parrilla/.test(t)) return "plancha";
  if (/vapor/.test(t)) return "vapor";
  if (/herv|cocci[oó]n lenta|olla/.test(t)) return "hervido";
  return "sarten";
}

/**
 * Oven or air-fryer temperature written in the cook text.
 * @param {string} cook Cook text.
 * @param {number} dflt Temperature to use when none is written.
 * @returns {number} Degrees Celsius.
 */
export function tempOf(cook, dflt) {
  const m = /(\d{3})\s*°?\s*c/i.exec(cook || "");
  return m ? Number(m[1]) : dflt;
}

/**
 * Seasonings listed after the first "·" of the cook text.
 * @param {string} cook Cook text.
 * @returns {string} "limón, cúrcuma y ajo" or an empty string.
 */
export function seasoningOf(cook) {
  const rest = (cook || "").split("·").slice(1).join("·");
  const parts = rest.split(/\s*\+\s*|\s*,\s*/).map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return "";
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}`;
}

/**
 * Classify a protein by name.
 * @param {string} name Protein name.
 * @returns {string} ave, pescado, marisco, molida, res, cerdo, huevo, vegetal or otra.
 */
export function kindOf(name) {
  const t = (name || "").toLowerCase();
  if (/molid/.test(t)) return "molida";
  if (/pollo|pavo|pechuga|muslo/.test(t)) return "ave";
  if (/salm[oó]n|trucha|tilapia|bacalao|merluza|at[uú]n|pescado|bagre|mojarra|robalo/.test(t)) return "pescado";
  if (/camar[oó]n|calamar|marisco|langostino/.test(t)) return "marisco";
  if (/cerdo|bondiola|lomo de cerdo|costilla/.test(t)) return "cerdo";
  if (/res|carne|roast|lomo|churrasco|solomillo/.test(t)) return "res";
  if (/huevo/.test(t)) return "huevo";
  if (/tofu|lentej|garbanzo|frijol|arveja/.test(t)) return "vegetal";
  return "otra";
}

/**
 * Cooking steps for a protein by kind and method.
 * @param {string} kind Result of kindOf.
 * @param {string} method Result of methodOf.
 * @param {number} temp Oven/air-fryer temperature.
 * @param {string} name Protein name as shown.
 * @returns {string[]} Steps.
 */
export function cookSteps(kind, method, temp, name) {
  const p = name;
  const rest = "Déjala reposar 5 minutos antes de cortar para que conserve los jugos.";
  const T = {
    ave: {
      horno: [`Precalienta el horno a ${temp} °C. Pon ${p} en una bandeja con papel para hornear, sin amontonar.`, `Hornea 20 a 25 minutos (piezas de unos 2 cm de grosor), hasta que los jugos salgan claros y el centro llegue a 74 °C.`, rest],
      airfryer: [`Precalienta la freidora de aire a ${temp} °C.`, `Cocina ${p} 14 a 16 minutos, volteando a la mitad, hasta que no quede rosado en el centro.`, rest],
      hervido: [`Cubre ${p} con agua, con cebolla y ajo. Lleva a hervor y baja el fuego.`, `Cocina tapado 15 a 18 minutos. Escurre y desmecha o corta; guarda un poco del caldo para humedecer.`],
      vapor: [`Cocina ${p} al vapor 18 a 20 minutos hasta que esté bien cocido por dentro.`, rest],
      default: [`Aplana ${p} a 1,5 cm para que se cocine parejo y caliente la sartén o plancha a fuego medio-alto con una cucharadita de aceite.`, `Cocina 6 a 7 minutos por lado; tapa el último minuto. Debe quedar dorada por fuera y sin rosado dentro.`, rest],
    },
    pescado: {
      horno: [`Precalienta el horno a ${temp} °C. Seca ${p} con papel de cocina y colócalo en la bandeja.`, `Hornea 10 a 12 minutos, hasta que se vea opaco y se desmenuce con el tenedor.`],
      vapor: [`Cocina ${p} al vapor 8 a 10 minutos, hasta que esté opaco.`],
      hervido: [`Cocina ${p} a fuego bajo en agua con limón y hierbas 8 a 10 minutos.`],
      default: [`Seca ${p} con papel de cocina (así se dora y no se pega) y calienta la sartén a fuego medio-alto con un poco de aceite.`, `Cocina 3 a 4 minutos por el primer lado (con la piel hacia abajo si tiene) y 2 a 3 minutos por el otro. Debe quedar opaco y jugoso.`],
    },
    marisco: {
      default: [`Seca ${p} muy bien. Calienta la sartén a fuego alto con un poco de aceite.`, `Saltea 2 a 3 minutos por lado, sin amontonar, hasta que estén rosados y firmes. No los pases de tiempo: se ponen gomosos.`],
    },
    molida: {
      default: [`Calienta la sartén con una cucharadita de aceite y sofríe la cebolla y el ajo picados 3 minutos.`, `Agrega ${p}, desmenuzando con la cuchara, y cocina 8 a 10 minutos hasta que pierda el color rosado y se dore.`, `Sazona y, si quieres jugosidad, añade un chorrito de agua o caldo y cocina 2 minutos más.`],
    },
    res: {
      horno: [`Saca ${p} de la nevera 20 minutos antes. Precalienta el horno a ${temp} °C.`, `Hornea 12 a 15 minutos para punto medio (más tiempo si el corte es grueso).`, rest],
      default: [`Saca ${p} de la nevera 20 minutos antes y sécalo con papel. Calienta la plancha o sartén bien caliente.`, `Sella 3 a 4 minutos por lado para punto medio (4 a 5 si lo quieres más cocido). Sala al final.`, `${rest} Corta en contra de la fibra.`],
    },
    cerdo: {
      horno: [`Precalienta el horno a ${temp} °C y pon ${p} en la bandeja.`, `Hornea 18 a 22 minutos hasta que el centro llegue a 63 °C.`, rest],
      default: [`Seca ${p} y caliéntalo en plancha o sartén a fuego medio-alto.`, `Cocina 4 a 5 minutos por lado hasta que esté dorado y sin rosado intenso en el centro.`, rest],
    },
    vegetal: {
      default: [`Escurre ${p} y sécalo bien. Dóralo en sartén con un poco de aceite 4 minutos por lado, o caliéntalo si ya está cocido.`],
    },
    otra: {
      default: [`Cocina ${p} con el método indicado ({m}) hasta que esté bien hecho por dentro.`],
    },
  };
  const group = T[kind] || T.otra;
  return (group[method] || group.default).map((s) => s.replace("{m}", method));
}

/**
 * Split vegetables into raw (leafy) and cooked groups.
 * @param {string[]} veg Vegetable names.
 * @returns {{raw:string[],cooked:string[]}} Groups.
 */
export function splitVeg(veg) {
  return { raw: veg.filter((v) => GREENS.test(v)), cooked: veg.filter((v) => !GREENS.test(v)) };
}

/**
 * Join names with commas and "y".
 * @param {string[]} a Names.
 * @returns {string} "a, b y c".
 */
function list(a) {
  return a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} y ${a[a.length - 1]}`;
}

/**
 * Round a household amount for reading (grams to 5, units to 0.5).
 * @param {number} q Amount.
 * @param {string} unit g, ml or u.
 * @returns {number} Rounded amount.
 */
export function nice(q, unit) {
  if (unit === "u") return Math.max(0.25, Math.round(q * 4) / 4);
  return Math.max(5, Math.round(q / 5) * 5);
}

/**
 * Factor of a person against one adult (children eat a fraction).
 * @param {{child:boolean}} p Person.
 * @param {object} cfg Household settings.
 * @returns {number} 1 for adults, childFactor for children.
 */
function factor(p, cfg) {
  return p.child ? cfg.childFactor : 1;
}

/** Cereal or starch sides: amount per adult (dry or raw) and the cooking steps. */
const CARB_DEFS = [
  [/arroz/i, { per: 60, unit: "g", steps: (n) => [`Enjuaga ${n} hasta que el agua salga clara. Ponlo con 2 partes de agua y una pizca de sal, tapado y a fuego bajo, 35 a 40 minutos (es integral).`, "Apaga el fuego y déjalo reposar tapado 10 minutos; suelta con un tenedor."] }],
  [/quinua|quinoa/i, { per: 50, unit: "g", steps: (n) => [`Enjuaga ${n} 1 minuto en un colador fino (quita el amargor). Cocínala con 2 partes de agua y sal, tapada a fuego bajo, 15 minutos.`, "Déjala reposar tapada 5 minutos y suelta con un tenedor."] }],
  [/pasta/i, { per: 70, unit: "g", steps: (n) => [`Hierve agua con sal (1 litro por cada 100 g). Cocina ${n} 10 a 12 minutos, al dente.`, "Escurre y mezcla con un chorrito de aceite para que no se pegue."] }],
  [/arveja/i, { per: 80, unit: "g", steps: (n) => [`Hierve ${n} en agua con sal 6 a 8 minutos hasta que estén tiernas; escurre.`] }],
  [/pl[aá]tano/i, { per: 0.5, unit: "u", steps: (n) => [`Pela ${n} y córtalo en rodajas gruesas. Dóralo en sartén con una gota de aceite 3 a 4 minutos por lado (o al horno a 200 °C, 15 minutos).`] }],
];

/**
 * Definition of a carb side by product name.
 * @param {string} name Product name.
 * @returns {{per:number,unit:string,steps:Function}|null} Definition or null.
 */
export function carbDef(name) {
  const d = CARB_DEFS.find(([re]) => re.test(name || ""));
  return d ? d[1] : null;
}

/**
 * Build the plate drawing data (what share of the plate each group takes and what goes in it).
 * @param {string} who Person the amounts are for.
 * @param {{k:string,frac:number,label:string}[]} parts Groups: k is "prot", "veg" or "fat".
 * @returns {{who:string,parts:object[]}} Plate data for the PDF.
 */
function plateOf(who, parts) {
  return { who, parts: parts.filter((x) => x.label) };
}

/**
 * Per-person lines for a plate: protein, vegetables and fats.
 * @param {object} day Plan day.
 * @param {object} plan Plan (proteins).
 * @param {object} cfg Household settings.
 * @param {Function} resolve Maps a plan name to {name,state}.
 * @returns {{portions:object[],items:object[]}} Portions per person and ingredient list for ONE meal.
 */
function plateParts(day, plan, cfg, resolve) {
  const pr = plan.proteins[day.protein];
  const cd = day.carb ? carbDef(day.carb) : null;
  const portions = cfg.people.map((p) => {
    const parts = [];
    if (pr) {
      if (pr.unitsPerAdult) parts.push(`${nice(pr.unitsPerAdult * factor(p, cfg), "u")} u de ${resolve(pr.name).name}`);
      else {
        const raw = proteinPerMeal(p, cfg) / (pr.per100 / 100) / pr.yield;
        parts.push(`${nice(raw, "g")} g de ${resolve(pr.name).name} (crudo)`);
      }
    }
    if ((day.veg || []).length) parts.push(`${nice(cfg.vegAdultG * factor(p, cfg), "g")} g de verduras`);
    for (const f of day.fats || []) parts.push(`${nice(f.qty * factor(p, cfg), f.unit)} ${f.unit === "u" ? "u" : f.unit} de ${resolve(f.name).name}`);
    if (cd) parts.push(`${nice(cd.per * factor(p, cfg), cd.unit)} ${cd.unit} de ${resolve(day.carb).name} (${/arroz|quinua|pasta|arveja/i.test(day.carb) ? "seco" : "crudo"})`);
    return { who: `${p.name} (${p.kg} kg)`, text: parts.join(" · ") };
  });
  const eq = adultEq(cfg), items = [];
  if (pr) {
    const r = resolve(pr.name);
    if (pr.unitsPerAdult) items.push({ name: r.name, qty: nice(pr.unitsPerAdult * eq, "u"), unit: "u", state: r.state });
    else {
      const g = cfg.people.reduce((s, p) => s + proteinPerMeal(p, cfg), 0) / (pr.per100 / 100) / pr.yield;
      items.push({ name: r.name, qty: nice(g, "g"), unit: "g", state: r.state });
    }
  }
  const veg = day.veg || [];
  for (const v of veg) { const r = resolve(v); items.push({ name: r.name, qty: nice((cfg.vegAdultG * eq) / veg.length, "g"), unit: "g", state: r.state }); }
  for (const f of day.fats || []) { const r = resolve(f.name); items.push({ name: r.name, qty: nice(f.qty * eq, f.unit), unit: f.unit, state: r.state }); }
  if (cd) { const r = resolve(day.carb); items.push({ name: r.name, qty: nice(cd.per * eq, cd.unit), unit: cd.unit, state: r.state }); }
  const p0 = cfg.people.find((x) => !x.child) || cfg.people[0], f0 = factor(p0, cfg);
  const plate = plateOf(p0.name, [
    { k: "veg", frac: cd ? 0.4 : 0.5, label: (day.veg || []).length ? `${nice(cfg.vegAdultG * f0, "g")} g de verduras: ${list((day.veg || []).map((v) => resolve(v).name))}` : "" },
    { k: "prot", frac: 0.25, label: pr ? (pr.unitsPerAdult ? `${nice(pr.unitsPerAdult * f0, "u")} u de ${resolve(pr.name).name}` : `${nice(proteinPerMeal(p0, cfg) / (pr.per100 / 100) / pr.yield, "g")} g de ${resolve(pr.name).name} (crudo)`) : "" },
    ...(cd ? [{ k: "carb", frac: 0.2, label: `${nice(cd.per * f0, cd.unit)} ${cd.unit} de ${resolve(day.carb).name}` }] : []),
    { k: "fat", frac: cd ? 0.15 : 0.25, label: (day.fats || []).map((f) => `${nice(f.qty * f0, f.unit)} ${f.unit} de ${resolve(f.name).name}`).join(" + ") },
  ]);
  return { portions, items, plate };
}

/**
 * Steps for a plan plate (protein + vegetables + fats), written for batch cooking lunch and dinner.
 * @param {object} day Plan day.
 * @param {object} plan Plan.
 * @param {Function} resolve Name resolver.
 * @returns {string[]} Steps.
 */
function plateSteps(day, plan, resolve) {
  const pr = plan.proteins[day.protein];
  const name = pr ? resolve(pr.name).name : "la proteína";
  const method = methodOf(day.cook), temp = tempOf(day.cook, method === "airfryer" ? 180 : method === "horno" ? 190 : 200);
  const kind = kindOf(pr ? pr.name : "");
  const veg = (day.veg || []).map((v) => resolve(v).name);
  const { raw, cooked } = splitVeg(veg);
  const seas = seasoningOf(day.cook);
  const cd = day.carb ? carbDef(day.carb) : null;
  const cname = day.carb ? resolve(day.carb).name : "";
  const steps = [`Prepara todo: pesa las porciones de la tabla, lava y corta ${list(veg) || "las verduras"}, y saca ${name} de la nevera 15 minutos antes.`];
  steps.push(seas ? `Sazona ${name} con ${/pimienta/i.test(seas) ? seas + " y sal" : seas + ", sal y pimienta"}. Déjalo reposar mientras se calienta el horno o la sartén.` : `Sazona ${name} con sal, pimienta y un chorrito de limón.`);
  steps.push(...cookSteps(kind, method, temp, name));
  if (cooked.length) steps.push(method === "horno" ? `Hornea ${list(cooked)} en otra bandeja con un hilo de aceite de oliva los últimos 15 a 20 minutos, hasta que estén tiernas y doradas en los bordes.` : `Saltea ${list(cooked)} en una sartén con una cucharadita de aceite de oliva 5 a 7 minutos, hasta que estén tiernas pero crujientes. Sala al final.`);
  if (raw.length) steps.push(`Lava y seca ${list(raw)}; úsalas crudas como base del plato con limón y un poco de aceite.`);
  if (cd) steps.splice(1, 0, ...cd.steps(cname));
  steps.push(...(day.finish || []));
  const fats = (day.fats || []).map((f) => resolve(f.name).name);
  steps.push(cd ? `Arma el plato: ${Math.round(0.4 * 100)} % verduras, un cuarto de proteína, un quinto de ${cname} y la grasa (${list(fats) || "la grasa del plan"}).` : `Arma el plato: la mitad de verduras, la proteína y las grasas (${list(fats) || "la grasa del plan"}).`);
  return steps;
}

/**
 * Generic steps for a Cocina Real style recipe from its ingredients.
 * @param {{title:string,cook:string,ingredients:Array}} r Recipe.
 * @param {Function} resolve Name resolver.
 * @returns {string[]} Steps.
 */
function recipeSteps(r, resolve) {
  const ing = r.ingredients.map((i) => ({ ...i, n: resolve(i.name).name }));
  const by = (re) => ing.filter((i) => re.test(i.name));
  const base = by(/cebolla|ajo|tomate|pimentón|pimenton|zanahoria|apio/i).map((i) => i.n);
  const prot = ing.filter((i) => i.cat === "Proteínas").map((i) => i.n);
  const grains = ing.filter((i) => i.cat === "Granos y cereales").map((i) => i.n);
  const veg = ing.filter((i) => i.cat === "Verduras" && !/cebolla|tomate|zanahoria|apio/i.test(i.name)).map((i) => i.n);
  const steps = [`Pesa los ingredientes (ver lista) y pica ${list(base) || "los vegetales del sofrito"}.`];
  steps.push(`Calienta aceite en una olla o sartén honda a fuego medio y sofríe ${list(base) || "la base"} 3 a 4 minutos.`);
  if (prot.length) steps.push(`Agrega ${list(prot)} y cocina hasta que cambie de color y esté sellado.`);
  if (grains.length) steps.push(`Añade ${list(grains)} con agua o caldo suficiente para cubrir y cocina${r.cook ? ` (${r.cook})` : " hasta que esté tierno"}.`);
  if (veg.length) steps.push(`Incorpora ${list(veg)} y cocina 5 a 8 minutos más, hasta que estén tiernas.`);
  steps.push("Prueba y ajusta de sal y pimienta. Sirve caliente.");
  return steps;
}

/**
 * Build a day whose plan gives a different recipe for breakfast, lunch and dinner.
 * @param {object} a Same inputs as buildDay.
 * @param {object} day Plan day with `meals: {desayuno, almuerzo, cena}` recipe ids.
 * @param {string} note Page note.
 * @param {object|null} check Plan check of the day.
 * @returns {{day:string,title:string,meals:object[],note:string,check:object|null}} Day page.
 */
function mealDay(a, day, note, check) {
  const { plan, cfg, resolve } = a;
  const rmap = new Map((plan.recipes || []).map((r) => [r.id, r]));
  const SLOTS = [["desayuno", "Desayuno", "primera comida, entre 7 y 9 am"], ["almuerzo", "Almuerzo", ""], ["cena", "Cena", "última comida, antes de las 7 pm"]];
  const meals = SLOTS.map(([key, name, time]) => {
    const r = rmap.get(day.meals[key]);
    if (!r) return { key, name, time, title: "Sin receta en el plan", portions: [], items: [], steps: ["El plan no trae receta para esta comida."] };
    const k = adultEq(cfg) / r.servings;
    const items = r.ingredients.map((i) => { const x = resolve(i.name); return { name: x.name, qty: nice(i.qty * k, i.unit), unit: i.unit, state: x.state }; });
    const portions = cfg.people.map((p) => ({ who: `${p.name} (${p.kg} kg)`, text: `${factor(p, cfg) === 1 ? "1 porción" : `${factor(p, cfg)} porción`} de la receta` }));
    const plate = plateOf((cfg.people.find((x) => !x.child) || cfg.people[0]).name, [{ k: "veg", frac: 0.5, label: "Verduras o ensalada que acompañen" }, { k: "prot", frac: 0.25, label: `1 porción de ${r.title}` }]);
    return { key, name, time, title: r.title, portions, items, plate, steps: r.steps && r.steps.length ? r.steps : recipeSteps(r, resolve) };
  });
  return { day: day.day, title: day.title, meals, note, check };
}

/**
 * Build the whole recipe book page for one day: three meals (the plan says 3 meals a day, no snacks), each one a plate of the day's combination.
 * @param {{plan:object,cfg:object,week:number,dayIdx:number,planWeek:number,pick:object|null,resolve:Function,daysOn:boolean,dayObj?:object}} a Inputs; `resolve(name)` returns {name,state}.
 * @returns {{day:string,title:string,meals:object[],note:string,check:object|null}} Day page.
 */
export function buildDay(a) {
  const { plan, cfg, week, dayIdx, resolve } = a;
  const wk = plan.weeks[(a.planWeek || week) - 1];
  const day0 = a.dayObj || wk.days[dayIdx];
  const kid = cfg.people.some((p) => p.child);
  const note = kid ? "Porción del niño calculada con el factor de tu plan: confírmala con su pediatra." : "";
  const check = a.dayObj ? a.dayObj.check || null : null;
  if (a.daysOn === false) return { day: day0.day, title: "Día sin cocina en casa", meals: [], note, check };
  if (day0.meals) return mealDay(a, day0, note, check);
  const has = (n) => resolve(n).state === "comprado";
  const day = { ...day0, veg: (day0.veg || []).filter(has), fats: (day0.fats || []).filter((f) => has(f.name)) };
  const pick = a.pick && a.pick.ingredients.every((i) => has(i.name)) ? a.pick : null;
  const SLOTS = [["desayuno", "Desayuno", "primera comida, entre 7 y 9 am"], ["almuerzo", "Almuerzo", ""], ["cena", "Cena", "última comida, antes de las 7 pm"]];
  const none = (why) => SLOTS.map(([key, name, time]) => ({ key, name, time, title: "Sin ingredientes comprados", portions: [], items: [], steps: [why] }));
  if (day.free) {
    const guide = cfg.people.map((p) => ({ who: `${p.name} (${p.kg} kg)`, text: `~${Math.round(proteinPerMeal(p, cfg))} g de proteína + la mitad del plato de verduras + una grasa saludable` }));
    return { day: day.day, title: day.title || "Plato libre", meals: SLOTS.map(([key, name, time]) => ({ key, name, time, title: "Plato libre", portions: guide, items: [], steps: ["Día libre: arma tu plato con la fórmula del plan (proteína + la mitad de verduras + grasa).", "Usa lo que tengas comprado y mantén la proteína de la tabla."] })), note, check };
  }
  const pr = plan.proteins[day.protein];
  if (pr && !has(pr.name)) return { day: day.day, title: day.title, meals: none(`Falta la proteína de este día (${pr.name}) en tus compras.`), note, check };
  const parts = plateParts(day, plan, cfg, resolve);
  const steps = plateSteps(day, plan, resolve);
  const meals = SLOTS.map(([key, name, time]) => ({ key, name, time, title: day.title, portions: parts.portions, items: parts.items, plate: parts.plate, steps }));
  if (pick) {
    const k = adultEq(cfg) / pick.servings;
    const items = pick.ingredients.map((i) => { const r = resolve(i.name); return { name: r.name, qty: nice(i.qty * k, i.unit), unit: i.unit, state: r.state }; });
    const portions = cfg.people.map((p) => ({ who: `${p.name} (${p.kg} kg)`, text: `${factor(p, cfg) === 1 ? "1 porción" : `${factor(p, cfg)} porción`} de la receta (la receta rinde ${pick.servings})` }));
    const plate = plateOf((cfg.people.find((x) => !x.child) || cfg.people[0]).name, [{ k: "veg", frac: 0.5, label: "Verduras o ensalada que acompañen" }, { k: "prot", frac: 0.25, label: `1 porción de ${pick.title}` }]);
    meals[1] = { key: "almuerzo", name: "Almuerzo", time: "", title: pick.title, portions, items, plate, steps: recipeSteps(pick, resolve) };
  }
  return { day: day.day, title: day.title, meals, note, check };
}
