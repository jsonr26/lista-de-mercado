/** Daily recipe book: builds breakfast, lunch and dinner with household portions and step-by-step cooking (pure logic, no DOM). */

import { adultEq, proteinPerMeal } from "./planner.js";

const GREENS = /espinaca|r[uú]cula|kale|berros|lechuga|hojas verdes|acelga|pepino|tomate cherry|rábano|rabano|apio/i;
const EGG_PROT = 6.3, YOGURT_PROT = 10, CHEESE_PROT = 18;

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
 * Breakfast options with per-person amounts from the household settings. A def name may be a list of alternatives (the first bought one is used).
 * @param {object} cfg Household settings.
 * @param {Function} resolve Name resolver.
 * @param {string} veg A vegetable of the day for the omelette.
 * @returns {object[]} Options {title, portions, items, steps, plate}.
 */
function breakfasts(cfg, resolve, veg) {
  const eq = adultEq(cfg);
  const WEIGHT = { p: 2, v: 1, f: 1, c: 1 };
  const choose = (n) => (Array.isArray(n) ? n.find((x) => resolve(x).state === "comprado") || n[0] : n);
  const mk = (title, raw, steps) => {
    const defs = raw.map((d) => ({ ...d, name: choose(d.name) }));
    const portions = cfg.people.map((p) => {
      const lines = defs.map((d) => ({ ...d, q: nice(d.per * factor(p, cfg), d.unit) }));
      const prot = lines.reduce((s, l) => s + (l.protG ? (l.unit === "u" ? l.q : l.q / 100) * l.protG : 0), 0);
      return { who: `${p.name} (${p.kg} kg)`, text: `${lines.map((l) => `${l.q} ${l.unit === "u" ? "u" : l.unit} de ${resolve(l.name).name}`).join(" · ")} · ≈ ${Math.round(prot)} g de proteína` };
    });
    const items = defs.map((d) => { const r = resolve(d.name); return { name: r.name, qty: nice(d.per * eq, d.unit), unit: d.unit, state: r.state }; });
    const p0 = cfg.people.find((x) => !x.child) || cfg.people[0], f0 = factor(p0, cfg);
    const roles = ["p", "c", "v", "f"].filter((r) => defs.some((d) => d.r === r));
    const tot = roles.reduce((s, r) => s + WEIGHT[r], 0);
    const grp = (r) => defs.filter((d) => d.r === r).map((d) => `${nice(d.per * f0, d.unit)} ${d.unit === "u" ? "u" : d.unit} de ${resolve(d.name).name}`).join(" + ");
    const kindOfRole = { p: "prot", c: "carb", v: "veg", f: "fat" };
    const plate = plateOf(p0.name, roles.map((r) => ({ k: kindOfRole[r], frac: WEIGHT[r] / tot, label: grp(r) })));
    return { title, portions, items, steps, plate };
  };
  const OIL = { name: ["Aceite de oliva", "Aceite soya-oliva Alkosto"], per: 5, unit: "ml", r: "f" };
  const FRUIT = ["Arándanos", "Frutos rojos mixtos congelados", "Melón", "Naranja Valencia", "Banano criollo (por kg)"];
  const CHEESE = ["Queso fresco", "Queso crema"];
  return [
    mk("Huevos revueltos con vegetales y aguacate", [
      { name: "Huevo", per: 4, unit: "u", protG: EGG_PROT, r: "p" }, { name: veg || "Espinaca", per: 40, unit: "g", r: "v" }, { name: "Aguacate", per: 0.25, unit: "u", r: "f" }, OIL,
    ], ["Lava y pica las verduras en trozos pequeños. Bate los huevos con sal y pimienta.", "Calienta una sartén antiadherente a fuego medio con el aceite y saltea las verduras 2 minutos.", "Vierte los huevos y mueve suave con una espátula 2 a 3 minutos, hasta que cuajen pero queden cremosos.", "Sirve con el aguacate en rebanadas y limón."]),
    mk("Bowl de yogur griego, fruta y huevo duro", [
      { name: "Yogur griego", per: 250, unit: "g", protG: YOGURT_PROT, r: "p" }, { name: "Huevo", per: 2, unit: "u", protG: EGG_PROT, r: "p" }, { name: FRUIT, per: 60, unit: "g", r: "v" }, { name: ["Semillas de chía", "Nueces", "Almendras"], per: 10, unit: "g", r: "f" },
    ], ["Hierve los huevos 9 a 10 minutos desde que el agua rompe el hervor; enfría en agua con hielo y pela.", "Sirve el yogur en un bowl y agrega la fruta y las semillas o nueces.", "Acompaña con los huevos duros partidos y una pizca de sal."]),
    mk("Tortilla de espinaca y queso", [
      { name: "Huevo", per: 3, unit: "u", protG: EGG_PROT, r: "p" }, { name: "Espinaca", per: 40, unit: "g", r: "v" }, { name: CHEESE, per: 40, unit: "g", protG: CHEESE_PROT, r: "p" }, OIL,
    ], ["Bate los huevos con sal y pimienta; pica la espinaca y desmenuza el queso.", "Calienta el aceite a fuego medio, agrega la espinaca 1 minuto hasta que se marchite.", "Vierte los huevos, reparte el queso y tapa 3 a 4 minutos a fuego bajo hasta que cuaje.", "Dobla la tortilla a la mitad y sirve caliente."]),
    mk("Avena cocida con yogur y fruta", [
      { name: ["Avena Alquería Cubana 180 g", "Avena"], per: 40, unit: "g", r: "c" }, { name: "Yogur griego", per: 150, unit: "g", protG: YOGURT_PROT, r: "p" }, { name: FRUIT, per: 80, unit: "g", r: "v" }, { name: ["Semillas de chía", "Nueces", "Almendras"], per: 10, unit: "g", r: "f" },
    ], ["Pon la avena en una olla con el doble de su volumen de agua y una pizca de sal.", "Cocina a fuego medio 5 a 6 minutos, moviendo, hasta que espese.", "Sirve tibia, agrega el yogur encima, la fruta picada y las semillas o nueces."]),
    mk("Mogolla integral con huevo, aguacate y tomate", [
      { name: ["Mogolla integral Alkosto", "Pan Bimbo artesano"], per: 1, unit: "u", r: "c" }, { name: "Huevo", per: 3, unit: "u", protG: EGG_PROT, r: "p" }, { name: "Tomate cherry", per: 60, unit: "g", r: "v" }, { name: "Aguacate", per: 0.25, unit: "u", r: "f" },
    ], ["Tuesta la mogolla en sartén seca 1 a 2 minutos por lado.", "Cocina los huevos en sartén antiadherente con una gota de aceite, 2 a 3 minutos, tapados, hasta que la clara cuaje.", "Machaca el aguacate con sal y limón y úntalo en la mogolla.", "Arma con los huevos y el tomate cherry partido."]),
    mk("Omelette de champiñones y queso", [
      { name: "Huevo", per: 3, unit: "u", protG: EGG_PROT, r: "p" }, { name: "Champiñones", per: 60, unit: "g", r: "v" }, { name: CHEESE, per: 30, unit: "g", protG: CHEESE_PROT, r: "p" }, OIL,
    ], ["Lamina los champiñones y saltéalos en el aceite a fuego alto 3 a 4 minutos hasta que doren; sala al final.", "Bate los huevos con pimienta y viértelos sobre los champiñones a fuego medio.", "Cuando los bordes cuajen (2 a 3 minutos) agrega el queso y dobla el omelette.", "Tapa 1 minuto y sirve caliente."]),
    mk("Kéfir con fruta, avena y semillas", [
      { name: "Kéfir", per: 250, unit: "ml", protG: 3.5, r: "p" }, { name: FRUIT, per: 80, unit: "g", r: "v" }, { name: ["Avena Alquería Cubana 180 g", "Avena"], per: 30, unit: "g", r: "c" }, { name: ["Semillas de chía", "Nueces", "Almendras"], per: 10, unit: "g", r: "f" },
    ], ["Pica la fruta en cubos pequeños.", "Sirve el kéfir en un vaso o bowl y mezcla la avena cruda; déjala remojar 5 minutos para que ablande.", "Agrega la fruta y las semillas encima y come de inmediato."]),
    mk("Huevos pericos con tomate", [
      { name: "Huevo", per: 3, unit: "u", protG: EGG_PROT, r: "p" }, { name: ["Tomate cherry", "Tomate"], per: 80, unit: "g", r: "v" }, { name: "Aguacate", per: 0.25, unit: "u", r: "f" }, OIL,
    ], ["Pica el tomate en cubos pequeños.", "Sofríe el tomate en el aceite 2 minutos a fuego medio con una pizca de sal.", "Agrega los huevos batidos y revuelve 2 a 3 minutos hasta que cuajen.", "Sirve con el aguacate en rebanadas."]),
    mk("Sándwich de pan artesano con jamón, queso y tomate", [
      { name: ["Pan Bimbo artesano"], per: 2, unit: "u", r: "c" }, { name: "Jamón", per: 40, unit: "g", protG: 17, r: "p" }, { name: CHEESE, per: 30, unit: "g", protG: CHEESE_PROT, r: "p" }, { name: ["Tomate cherry", "Tomate"], per: 60, unit: "g", r: "v" }, { name: "Aguacate", per: 0.25, unit: "u", r: "f" },
    ], ["Tuesta las rebanadas de pan en sartén seca 1 a 2 minutos por lado.", "Unta el queso crema en una rebanada y agrega el jamón y el tomate en rodajas.", "Cierra con la otra rebanada y acompaña con el aguacate en láminas."]),
    mk("Pancakes con yogur y fruta", [
      { name: "Mezcla para pancakes Alkosto", per: 50, unit: "g", r: "c" }, { name: "Huevo", per: 1, unit: "u", protG: EGG_PROT, r: "p" }, { name: "Yogur griego", per: 120, unit: "g", protG: YOGURT_PROT, r: "p" }, { name: FRUIT, per: 80, unit: "g", r: "v" },
    ], ["Mezcla los pancakes con el huevo y el líquido que indique el empaque (agua o leche) hasta que no queden grumos.", "Calienta una sartén antiadherente a fuego medio-bajo, sin aceite o con una gota.", "Vierte un cucharón por pancake; voltea cuando salgan burbujas (1 a 2 minutos) y cocina 1 minuto más.", "Sirve con el yogur y la fruta picada encima."]),
  ];
}

/**
 * Snacks (onces) from what was bought: fruit and dairy on weekdays, a small treat at the weekend.
 * @param {object} cfg Household settings.
 * @param {Function} resolve Name resolver.
 * @param {number} week Week of the month (1 to 4).
 * @param {number} dayIdx Day index 0 (Mon) to 6 (Sun).
 * @param {Set<string>} used Titles used this week (updated).
 * @returns {object|null} Meal or null when nothing bought fits.
 */
function snackOf(cfg, resolve, week, dayIdx, used) {
  const eq = adultEq(cfg);
  const MILK = week % 2 ? ["Leche", "Leche en polvo Alkosto entera"] : ["Leche en polvo Alkosto entera", "Leche"];
  const FR = ["Melón", "Banano criollo (por kg)"];
  const T = (title, defs, steps, treat) => ({ title, defs, steps, treat });
  const all = [
    T("Café con leche", [{ name: "Café Oma tradicional", per: 5, unit: "g" }, { name: MILK, per: 150, unit: "ml" }], ["Prepara el café con agua caliente.", "Agrega la leche caliente (si es en polvo, disuelve 2 cucharadas en agua tibia)."]),
    T("Yogur griego con fruta", [{ name: "Yogur griego", per: 120, unit: "g" }, { name: FR, per: 150, unit: "g" }], ["Pica la fruta en cubos y ponla sobre el yogur."]),
    T("Kéfir con banano", [{ name: "Kéfir", per: 200, unit: "ml" }, { name: "Banano criollo (por kg)", per: 100, unit: "g" }], ["Licúa el kéfir con el banano 30 segundos, o sírvelos por separado."]),
    T("Tostada de pan artesano con queso crema", [{ name: "Pan Bimbo artesano", per: 1, unit: "u" }, { name: "Queso crema", per: 30, unit: "g" }], ["Tuesta el pan y úntalo con el queso crema."]),
    T("Arándanos con yogur y avena", [{ name: "Arándanos", per: 60, unit: "g" }, { name: "Yogur griego", per: 120, unit: "g" }, { name: ["Avena Alquería Cubana 180 g", "Avena"], per: 20, unit: "g" }], ["Mezcla el yogur con la avena cruda y deja reposar 3 minutos.", "Agrega los arándanos encima."]),
    T("Naranja con yogur griego", [{ name: "Naranja Valencia (malla)", per: 1, unit: "u" }, { name: "Yogur griego", per: 120, unit: "g" }], ["Pela la naranja, sepárala en gajos y sírvela con el yogur."]),
    T("Plátano dorado con queso crema", [{ name: "Plátano (paquete x3)", per: 0.5, unit: "u" }, { name: "Queso crema", per: 30, unit: "g" }], ["Pela el plátano, córtalo en rodajas y dóralo en sartén con una gota de aceite 3 minutos por lado.", "Sirve con el queso crema."]),
    T("Galletas Oreo con leche (antojo)", [{ name: "Galletas Oreo lonchera", per: 30, unit: "g" }, { name: MILK, per: 200, unit: "ml" }], ["Sirve 2 a 3 galletas con la leche. Es un antojo fuera de la fórmula del plan: porción pequeña."], true),
    T("Ponqué con café (antojo)", [{ name: "Ponqué Comapan familiar", per: 1, unit: "tajada", lab: true }, { name: "Café Oma tradicional", per: 5, unit: "g" }], ["Corta una tajada delgada por persona y acompaña con café. Es un antojo fuera de la fórmula del plan."], true),
    T("Pingüino con leche (antojo)", [{ name: "Pingüino Marinela Minix x12", per: 1, unit: "mini", lab: true }, { name: MILK, per: 200, unit: "ml" }], ["Sirve 1 mini por persona con la leche. Es un antojo fuera de la fórmula del plan."], true),
  ];
  const ok = all.filter((t) => t.defs.every((d) => resolve(Array.isArray(d.name) ? d.name.find((x) => resolve(x).state === "comprado") || d.name[0] : d.name).state === "comprado"));
  const weekend = dayIdx >= 5;
  const pool = ok.filter((t) => !!t.treat === weekend && !used.has(t.title));
  const pool2 = pool.length ? pool : ok.filter((t) => !!t.treat === weekend);
  if (!pool2.length) return null;
  const t = pool2[weekend ? ((week - 1) * 2 + (dayIdx - 5)) % pool2.length : (dayIdx === 0 ? 0 : (dayIdx + week) % pool2.length)] || pool2[0];
  used.add(t.title);
  const defs = t.defs.map((d) => ({ ...d, name: Array.isArray(d.name) ? d.name.find((x) => resolve(x).state === "comprado") || d.name[0] : d.name }));
  const portions = cfg.people.map((p) => ({ who: `${p.name} (${p.kg} kg)`, text: defs.map((d) => (d.lab ? `${d.per} ${d.unit} de ${resolve(d.name).name}` : `${nice(d.per * factor(p, cfg), d.unit)} ${d.unit === "u" ? "u" : d.unit} de ${resolve(d.name).name}`)).join(" · ") }));
  const items = defs.map((d) => { const r = resolve(d.name); return d.lab ? { name: r.name, qty: d.per * cfg.people.length, unit: d.unit, state: r.state, label: `${d.per * cfg.people.length} ${d.unit}${d.per * cfg.people.length > 1 && d.unit === "tajada" ? "s" : ""}` } : { name: r.name, qty: nice(d.per * eq, d.unit), unit: d.unit, state: r.state }; });
  return { key: "onces", name: "Onces", title: t.title, portions, items, steps: t.steps };
}

/**
 * Pick a breakfast whose ingredients you bought, avoiding those already used this week; rotate otherwise.
 * @param {object[]} opts Options from breakfasts().
 * @param {number} seed Rotation seed (week and day).
 * @param {Set<string>} [used] Titles already used this week (updated).
 * @returns {object} Chosen option.
 */
function pickBreakfast(opts, seed, used = new Set()) {
  const fresh = opts.filter((o) => !used.has(o.title));
  const pool = fresh.length ? fresh : opts;
  const o = pool[seed % pool.length];
  used.add(o.title);
  return o;
}

/**
 * Build the whole recipe book page for one day.
 * @param {{plan:object,cfg:object,week:number,dayIdx:number,planWeek:number,pick:object|null,resolve:Function,daysOn:boolean}} a Inputs; `resolve(name)` returns {name,state}.
 * @returns {{day:string,title:string,meals:object[],note:string}} Day page.
 */
export function buildDay(a) {
  const page = buildDayCore(a);
  page.check = a.dayObj ? a.dayObj.check || null : null;
  if (page.meals.length) { const sn = snackOf(a.cfg, a.resolve, a.week, a.dayIdx, a.usedSn || new Set()); if (sn) page.meals.push(sn); }
  return page;
}

/**
 * Breakfast, lunch and dinner of one day (snacks are added by buildDay).
 * @param {object} a Same inputs as buildDay.
 * @returns {{day:string,title:string,meals:object[],note:string}} Day page without snacks.
 */
function buildDayCore(a) {
  const { plan, cfg, week, dayIdx, resolve } = a;
  const wk = plan.weeks[(a.planWeek || week) - 1];
  const day0 = a.dayObj || wk.days[dayIdx];
  const kid = cfg.people.some((p) => p.child);
  const note = kid ? "Porción del niño calculada con el factor de tu plan: confírmala con su pediatra." : "";
  if (a.daysOn === false) return { day: day0.day, title: "Día sin cocina en casa", meals: [], note };
  const has = (n) => resolve(n).state === "comprado";
  const day = { ...day0, veg: (day0.veg || []).filter(has), fats: (day0.fats || []).filter((f) => has(f.name)) };
  const pick = a.pick && a.pick.ingredients.every((i) => has(i.name)) ? a.pick : null;
  const none = (key, name, why) => ({ key, name, title: "Sin ingredientes comprados", portions: [], items: [], steps: [why] });
  const veg0 = day.veg.find((v) => !GREENS.test(v) || /espinaca/i.test(v)) || day.veg[0];
  const opts = breakfasts(cfg, resolve, veg0 && /espinaca|kale|acelga|champi|calabac|brócoli|brocoli|pimentón|pimenton|tomate/i.test(veg0) ? veg0 : "Espinaca").filter((o) => o.items.every((i) => i.state === "comprado"));
  const bf = opts.length ? pickBreakfast(opts, (week - 1) * 3 + dayIdx * 2, a.usedBf) : null;
  const meals = [bf ? { key: "desayuno", name: "Desayuno", title: bf.title, portions: bf.portions, items: bf.items, steps: bf.steps, plate: bf.plate } : none("desayuno", "Desayuno", "Con lo que has comprado no se completa ningún desayuno de la app (huevo, yogur o queso con verdura o fruta).")];
  if (day.free) {
    const guide = cfg.people.map((p) => ({ who: `${p.name} (${p.kg} kg)`, text: `~${Math.round(proteinPerMeal(p, cfg))} g de proteína + verduras en media porción del plato + una grasa saludable` }));
    for (const [key, name] of [["almuerzo", "Almuerzo"], ["cena", "Cena"]]) meals.push({ key, name, title: "Plato libre", portions: guide, items: [], steps: ["Día libre: arma tu plato con la fórmula del plan (proteína + verduras + grasa).", "Usa lo que tengas comprado y mantén la proteína de la tabla."] });
    return { day: day.day, title: day.title || "Plato libre", meals, note };
  }
  if (pick) {
    const k = (adultEq(cfg) * cfg.comboMeals) / pick.servings;
    const items = pick.ingredients.map((i) => { const r = resolve(i.name); return { name: r.name, qty: nice(i.qty * k, i.unit), unit: i.unit, state: r.state }; });
    const portions = cfg.people.map((p) => ({ who: `${p.name} (${p.kg} kg)`, text: `${factor(p, cfg) === 1 ? "1 porción" : `${factor(p, cfg)} porción`} de la receta (la receta rinde ${pick.servings})` }));
    const steps = recipeSteps(pick, resolve);
    const plateR = plateOf((cfg.people.find((x) => !x.child) || cfg.people[0]).name, [{ k: "veg", frac: 0.5, label: "Verduras o ensalada que acompañen" }, { k: "prot", frac: 0.25, label: `1 porción de ${pick.title}` }, { k: "fat", frac: 0.25, label: "" }]);
    meals.push({ key: "almuerzo", name: "Almuerzo", title: pick.title, portions, items, plate: plateR, batch: cfg.comboMeals, steps: [...steps, "Reserva la mitad en recipientes para la cena."] });
    meals.push({ key: "cena", name: "Cena", title: pick.title + " (porción reservada)", portions, items: [], plate: plateR, steps: ["Calienta la porción reservada 2 a 3 minutos en sartén o microondas, con un chorrito de agua.", "Acompaña con una porción de verduras frescas o ensalada."] });
    return { day: day.day, title: pick.title, meals, note };
  }
  const pr = plan.proteins[day.protein];
  if (pr && !has(pr.name)) {
    const why = `Falta la proteína de este día (${pr.name}) en tus compras.`;
    meals.push(none("almuerzo", "Almuerzo", why), none("cena", "Cena", why));
    return { day: day.day, title: day.title, meals, note };
  }
  const parts = plateParts(day, plan, cfg, resolve);
  const steps = plateSteps(day, plan, resolve);
  meals.push({ key: "almuerzo", name: "Almuerzo", title: day.title, portions: parts.portions, items: parts.items.map((i) => ({ ...i, qty: nice(i.qty * cfg.comboMeals, i.unit) })), plate: parts.plate, batch: cfg.comboMeals, steps: [...steps, "Separa la porción de la cena en recipientes y guárdala en la nevera."] });
  meals.push({ key: "cena", name: "Cena", title: day.title + " (porción reservada)", portions: parts.portions, items: [], plate: parts.plate, steps: ["Calienta la proteína 2 a 3 minutos en sartén o 1 a 2 minutos en el microondas, sin pasarla de punto.", "Sirve con las verduras recién lavadas o salteadas rápido y la grasa del plan."] });
  return { day: day.day, title: day.title, meals, note };
}
