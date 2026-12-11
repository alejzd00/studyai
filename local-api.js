/* StudyAI browser-only mode.
   A JavaScript copy of the Python backend's /api/ routes, used when there is
   no StudyAI server: a page opened straight from the USB (file://), or a
   static website such as GitHub Pages. It needs no Linux, no Python and no
   installation, so it works on school-managed Chromebooks.

   Differences from the server version:
   - Progress and imported decks are saved in this browser (localStorage).
     Settings → "Download progress backup" saves a copy to the USB.
   - The AI tutor answers from the study notes only (no Claude or Ollama).
   Keep this file's logic in step with app/chemistry.py, app/french.py,
   app/quiz.py and app/storage.py; tests/test_local_api.mjs compares them. */
(function (root) {
  "use strict";

  const MATERIALS = (root && root.STUDYAI_MATERIALS) || { decks: {}, topics: [], grammar: [], vocab: [] };

  class ApiError extends Error {
    constructor(message, status = 400) { super(message); this.status = status; }
  }

  /* ------------------------------------------------------------ helpers */
  const choice = arr => arr[Math.floor(Math.random() * arr.length)];
  const randint = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  const uniform = (a, b) => a + Math.random() * (b - a);
  const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
  const shuffle = arr => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };
  const sample = (arr, k) => shuffle(arr.slice()).slice(0, k);
  const sig4 = x => Number(x.toPrecision(4));
  const isClose = (a, b, rel) => Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b));
  const gcd = (a, b) => (b ? gcd(b, a % b) : Math.abs(a));

  /* ------------------------------------------------------------ chemistry */
  const ELEMENTS = {
    H: ["Hydrogen", 1.008], He: ["Helium", 4.003], Li: ["Lithium", 6.94], Be: ["Beryllium", 9.012],
    B: ["Boron", 10.81], C: ["Carbon", 12.011], N: ["Nitrogen", 14.007], O: ["Oxygen", 15.999],
    F: ["Fluorine", 18.998], Ne: ["Neon", 20.180], Na: ["Sodium", 22.990], Mg: ["Magnesium", 24.305],
    Al: ["Aluminium", 26.982], Si: ["Silicon", 28.085], P: ["Phosphorus", 30.974], S: ["Sulfur", 32.06],
    Cl: ["Chlorine", 35.45], Ar: ["Argon", 39.948], K: ["Potassium", 39.098], Ca: ["Calcium", 40.078],
    Sc: ["Scandium", 44.956], Ti: ["Titanium", 47.867], V: ["Vanadium", 50.942], Cr: ["Chromium", 51.996],
    Mn: ["Manganese", 54.938], Fe: ["Iron", 55.845], Co: ["Cobalt", 58.933], Ni: ["Nickel", 58.693],
    Cu: ["Copper", 63.546], Zn: ["Zinc", 65.38], Ga: ["Gallium", 69.723], Ge: ["Germanium", 72.630],
    As: ["Arsenic", 74.922], Se: ["Selenium", 78.971], Br: ["Bromine", 79.904], Kr: ["Krypton", 83.798],
    Rb: ["Rubidium", 85.468], Sr: ["Strontium", 87.62], Ag: ["Silver", 107.868], Sn: ["Tin", 118.710],
    I: ["Iodine", 126.904], Ba: ["Barium", 137.327], Pt: ["Platinum", 195.084], Au: ["Gold", 196.967],
    Hg: ["Mercury", 200.592], Pb: ["Lead", 207.2], U: ["Uranium", 238.029],
  };
  const AVOGADRO = 6.022e23;
  const R_GAS = 0.08206;
  const COMPOUNDS = [
    ["H2O", "water"], ["CO2", "carbon dioxide"], ["NaCl", "sodium chloride"], ["C6H12O6", "glucose"],
    ["H2SO4", "sulfuric acid"], ["CaCO3", "calcium carbonate"], ["NH3", "ammonia"], ["Ca(OH)2", "calcium hydroxide"],
    ["Al2(SO4)3", "aluminium sulfate"], ["KMnO4", "potassium permanganate"], ["C2H5OH", "ethanol"],
    ["Mg(NO3)2", "magnesium nitrate"], ["NaHCO3", "sodium bicarbonate"], ["Fe2O3", "iron(III) oxide"],
    ["CuSO4·5H2O", "copper(II) sulfate pentahydrate"],
  ];
  const EQUATIONS = [
    [["H2", "O2"], ["H2O"]], [["N2", "H2"], ["NH3"]], [["CH4", "O2"], ["CO2", "H2O"]],
    [["Fe", "O2"], ["Fe2O3"]], [["Al", "Cl2"], ["AlCl3"]], [["C3H8", "O2"], ["CO2", "H2O"]],
    [["Na", "H2O"], ["NaOH", "H2"]], [["KClO3"], ["KCl", "O2"]], [["Mg", "HCl"], ["MgCl2", "H2"]],
    [["C2H6", "O2"], ["CO2", "H2O"]], [["Zn", "HCl"], ["ZnCl2", "H2"]], [["Ca(OH)2", "HCl"], ["CaCl2", "H2O"]],
  ];
  const KINDS = {
    molar_mass: "Molar mass", grams_to_moles: "Grams → moles", moles_to_particles: "Moles → particles",
    ideal_gas: "Ideal gas law", dilution: "Dilution (M1V1 = M2V2)", ph: "pH from [H⁺]", balance: "Balancing equations",
  };

  function parseFormula(formula) {
    formula = String(formula || "").trim().replace(/ /g, "");
    if (!formula) throw new ApiError("Empty formula");
    const total = new Map();
    for (let part of formula.split(/[·.*]/)) {
      let mult = 1;
      const m = part.match(/^(\d+)(.*)$/);
      if (m) { mult = parseInt(m[1], 10); part = m[2]; }
      if (!part) throw new ApiError("Formula is missing elements");
      for (const [el, n] of parseGroup(part)) total.set(el, (total.get(el) || 0) + n * mult);
    }
    return total;
  }

  function parseGroup(text) {
    const stack = [new Map()];
    const add = (map, el, n) => map.set(el, (map.get(el) || 0) + n);
    let pos = 0;
    const readNum = () => { const n = text.slice(pos).match(/^\d+/); if (n) { pos += n[0].length; return parseInt(n[0], 10); } return 1; };
    while (pos < text.length) {
      const rest = text.slice(pos);
      let m;
      if ((m = rest.match(/^[A-Z][a-z]?/))) {
        pos += m[0].length;
        if (!(m[0] in ELEMENTS)) throw new ApiError(`Unknown element '${m[0]}'`);
        add(stack[stack.length - 1], m[0], readNum());
      } else if (rest[0] === "(") {
        pos++; stack.push(new Map());
      } else if (rest[0] === ")") {
        pos++;
        if (stack.length === 1) throw new ApiError("Unmatched ')'");
        const group = stack.pop();
        const count = readNum();
        for (const [el, c] of group) add(stack[stack.length - 1], el, c * count);
      } else if (/^\d/.test(rest)) {
        throw new ApiError("A number must follow an element or ')'");
      } else {
        throw new ApiError(`Unexpected character '${rest[0]}' in formula`);
      }
    }
    if (stack.length !== 1) throw new ApiError("Unmatched '('");
    return stack[0];
  }

  function molarMass(formula) {
    const atoms = parseFormula(formula);
    const steps = [];
    let total = 0;
    for (const [el, n] of atoms) {
      const mass = ELEMENTS[el][1];
      total += mass * n;
      steps.push(`${el}: ${n} × ${mass} g/mol = ${(mass * n).toFixed(3)} g/mol`);
    }
    steps.push(`Total = ${total.toFixed(3)} g/mol`);
    return [total, steps];
  }

  const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";
  const sup = n => String(n).replace(/\d/g, d => SUP[d]);

  function generateProblem(kind) {
    if (!(kind in KINDS)) kind = choice(Object.keys(KINDS));
    let params, prompt, units = "", hint;
    if (kind === "molar_mass") {
      const [formula, name] = choice(COMPOUNDS);
      params = { formula };
      prompt = `What is the molar mass of ${name} (${formula})?`;
      units = "g/mol"; hint = "Add up the atomic mass of every atom in the formula.";
    } else if (kind === "grams_to_moles") {
      const [formula, name] = choice(COMPOUNDS.slice(0, 12));
      const grams = round(uniform(5, 250), 1);
      params = { formula, grams };
      prompt = `How many moles are in ${grams} g of ${name} (${formula})?`;
      units = "mol"; hint = "moles = mass ÷ molar mass.";
    } else if (kind === "moles_to_particles") {
      const moles = round(uniform(0.1, 5), 2);
      const [, name] = choice(COMPOUNDS.slice(0, 8));
      params = { moles };
      prompt = `How many molecules are in ${moles} mol of ${name}? (Use scientific notation, e.g. 1.2e24)`;
      units = "molecules"; hint = "Multiply by Avogadro's number, 6.022 × 10²³.";
    } else if (kind === "ideal_gas") {
      const n = round(uniform(0.2, 4), 2), T = choice([273, 298, 310, 350, 400]), P = round(uniform(0.5, 3), 2);
      params = { n, T, P };
      prompt = `What volume does ${n} mol of an ideal gas occupy at ${T} K and ${P} atm? (R = 0.08206 L·atm/mol·K)`;
      units = "L"; hint = "Rearrange PV = nRT to V = nRT / P.";
    } else if (kind === "dilution") {
      const M1 = round(uniform(1, 12), 1), V1 = choice([10, 25, 50, 100]), V2 = V1 * choice([2, 4, 5, 10]);
      params = { M1, V1, V2 };
      prompt = `${V1} mL of ${M1} M HCl is diluted to ${V2} mL. What is the new concentration?`;
      units = "M"; hint = "M1V1 = M2V2, so M2 = M1V1 / V2.";
    } else if (kind === "ph") {
      const a = round(uniform(1, 9.9), 1), b = randint(1, 12);
      params = { a, b };
      prompt = `What is the pH of a solution with [H⁺] = ${a} × 10⁻${sup(b)} M?`;
      hint = "pH = −log₁₀[H⁺].";
    } else {
      const index = randint(0, EQUATIONS.length - 1);
      const [reac, prod] = EQUATIONS[index];
      params = { index };
      prompt = `Balance: ${reac.join(" + ")} → ${prod.join(" + ")}\nEnter the ${reac.length + prod.length} coefficients in order, separated by commas (e.g. 2,1,2).`;
      hint = "Balance one element at a time; leave H and O for last; use the smallest whole numbers.";
    }
    return { kind, title: KINDS[kind], params, prompt, units, hint };
  }

  function solve(kind, p) {
    if (kind === "molar_mass") return molarMass(p.formula);
    if (kind === "grams_to_moles") {
      const [mm] = molarMass(p.formula);
      const ans = p.grams / mm;
      return [ans, [`Molar mass of ${p.formula} = ${mm.toFixed(3)} g/mol`, `moles = ${p.grams} g ÷ ${mm.toFixed(3)} g/mol = ${sig4(ans)} mol`]];
    }
    if (kind === "moles_to_particles") {
      const ans = p.moles * AVOGADRO;
      return [ans, [`particles = ${p.moles} mol × 6.022e23 /mol = ${ans.toPrecision(4)}`]];
    }
    if (kind === "ideal_gas") {
      const ans = (p.n * R_GAS * p.T) / p.P;
      return [ans, ["V = nRT / P", `V = ${p.n} × 0.08206 × ${p.T} / ${p.P} = ${sig4(ans)} L`]];
    }
    if (kind === "dilution") {
      const ans = (p.M1 * p.V1) / p.V2;
      return [ans, ["M2 = M1V1 / V2", `M2 = ${p.M1} × ${p.V1} / ${p.V2} = ${sig4(ans)} M`]];
    }
    if (kind === "ph") {
      const ans = -Math.log10(p.a * 10 ** -p.b);
      return [ans, [`pH = −log(${p.a} × 10^-${p.b})`, `pH = ${ans.toFixed(2)}`]];
    }
    throw new ApiError(`Unknown problem kind '${kind}'`);
  }

  function parseNumber(text) {
    let s = String(text).trim().toLowerCase().replace(/,/g, "").replace(/ /g, "");
    s = s.replace("×10^", "e").replace("x10^", "e").replace("*10^", "e");
    if (!/e[-+]?\d+$/.test(s)) s = s.replace(/[a-z/]+$/, "");
    const n = Number(s);
    if (s === "" || Number.isNaN(n)) throw new ApiError("Enter a number, e.g. 18.02 or 1.2e24");
    return n;
  }

  function checkProblem(kind, params, answer) {
    if (kind === "balance") return checkBalance(Number(params.index), String(answer));
    const [expected, steps] = solve(kind, params);
    let got;
    try { got = parseNumber(answer); }
    catch (e) { return { correct: false, error: e.message, expected: round(expected, 4), steps }; }
    const ok = kind === "ph" ? Math.abs(got - expected) <= 0.02 : isClose(got, expected, 0.01);
    return { correct: ok, expected: sig4(expected), steps };
  }

  const balanceCache = new Map();
  function balance(reac, prod, limit = 12) {
    const key = reac.join("+") + ">" + prod.join("+");
    if (balanceCache.has(key)) return balanceCache.get(key).slice();
    const counts = reac.concat(prod).map(parseFormula);
    const signs = reac.map(() => 1).concat(prod.map(() => -1));
    const elements = [...new Set(counts.flatMap(c => [...c.keys()]))].sort();
    const rows = elements.map(el => counts.map((c, i) => signs[i] * (c.get(el) || 0)));
    const n = counts.length;
    let best = null;
    const combo = new Array(n).fill(1);
    const visit = (i, sum) => {
      if (best && sum >= best.reduce((a, b) => a + b, 0)) return;
      if (i === n) {
        if (rows.every(row => row.reduce((acc, r, k) => acc + r * combo[k], 0) === 0)) best = combo.slice();
        return;
      }
      for (let v = 1; v <= limit; v++) { combo[i] = v; visit(i + 1, sum + v); }
    };
    visit(0, 0);
    if (!best) throw new ApiError("Could not balance equation");
    balanceCache.set(key, best);
    return best.slice();
  }

  function isBalanced(reac, prod, coeffs) {
    const side = (species, cs) => {
      const tot = new Map();
      species.forEach((s, i) => { for (const [el, n] of parseFormula(s)) tot.set(el, (tot.get(el) || 0) + cs[i] * n); });
      return tot;
    };
    const L = side(reac, coeffs.slice(0, reac.length)), R = side(prod, coeffs.slice(reac.length));
    if (L.size !== R.size) return false;
    for (const [el, n] of L) if (R.get(el) !== n) return false;
    return true;
  }

  function checkBalance(index, answer) {
    const [reac, prod] = EQUATIONS[index];
    const species = reac.concat(prod);
    const expected = balance(reac, prod);
    const fmt = (c, s) => (c === 1 ? s : `${c}${s}`);
    const steps = [reac.map((s, i) => fmt(expected[i], s)).join(" + ") + " → " + prod.map((s, i) => fmt(expected[reac.length + i], s)).join(" + ")];
    const parts = answer.trim().split(/[,\s]+/).filter(Boolean);
    if (parts.some(p => !/^-?\d+$/.test(p))) return { correct: false, error: "Use whole numbers separated by commas", expected, steps };
    const coeffs = parts.map(Number);
    if (coeffs.length !== species.length || Math.min(...coeffs) < 1) {
      return { correct: false, error: `Enter ${species.length} positive whole numbers`, expected, steps };
    }
    let ok = isBalanced(reac, prod, coeffs);
    const result = { correct: ok, expected, steps };
    if (ok && coeffs.reduce(gcd) !== 1) { result.correct = false; result.error = "Balanced, but not in the smallest whole numbers."; }
    return result;
  }

  /* ------------------------------------------------------------ French */
  const PRONOUNS = ["je", "tu", "il/elle/on", "nous", "vous", "ils/elles"];
  const IRREGULAR = {
    "être": ["suis", "es", "est", "sommes", "êtes", "sont"], avoir: ["ai", "as", "a", "avons", "avez", "ont"],
    aller: ["vais", "vas", "va", "allons", "allez", "vont"], faire: ["fais", "fais", "fait", "faisons", "faites", "font"],
    pouvoir: ["peux", "peux", "peut", "pouvons", "pouvez", "peuvent"], vouloir: ["veux", "veux", "veut", "voulons", "voulez", "veulent"],
    venir: ["viens", "viens", "vient", "venons", "venez", "viennent"], prendre: ["prends", "prends", "prend", "prenons", "prenez", "prennent"],
    savoir: ["sais", "sais", "sait", "savons", "savez", "savent"], devoir: ["dois", "dois", "doit", "devons", "devez", "doivent"],
    dire: ["dis", "dis", "dit", "disons", "dites", "disent"], voir: ["vois", "vois", "voit", "voyons", "voyez", "voient"],
  };
  const REGULAR = {
    er: ["parler", "aimer", "regarder", "écouter", "travailler", "chanter", "danser", "jouer", "donner", "habiter"],
    ir: ["finir", "choisir", "réussir", "grandir", "remplir", "réfléchir", "obéir"],
    re: ["vendre", "attendre", "répondre", "entendre", "perdre", "descendre"],
  };
  const ENDINGS = {
    er: ["e", "es", "e", "ons", "ez", "ent"], ir: ["is", "is", "it", "issons", "issez", "issent"], re: ["s", "s", "", "ons", "ez", "ent"],
  };
  const PARTICIPLES = { "être": "été", avoir: "eu", aller: "allé", faire: "fait", pouvoir: "pu", vouloir: "voulu",
    venir: "venu", prendre: "pris", savoir: "su", devoir: "dû", dire: "dit", voir: "vu" };
  const ETRE_VERBS = new Set(["aller", "venir", "descendre"]);
  const TENSES = { present: "présent", passe_compose: "passé composé" };
  const allVerbs = () => Object.keys(IRREGULAR).concat(...Object.values(REGULAR));

  function regularParticiple(verb) {
    return { er: verb.slice(0, -2) + "é", ir: verb.slice(0, -2) + "i", re: verb.slice(0, -2) + "u" }[verb.slice(-2)];
  }

  function conjugate(verb, person, tense = "present") {
    if (tense === "passe_compose") {
      const aux = ETRE_VERBS.has(verb) ? "être" : "avoir";
      let part = PARTICIPLES[verb] || regularParticiple(verb);
      if (aux === "être" && person >= 3) part += "s";
      return `${IRREGULAR[aux][person]} ${part}`;
    }
    if (verb in IRREGULAR) return IRREGULAR[verb][person];
    const group = verb.slice(-2), stem = verb.slice(0, -2);
    if (group === "er" && person === 3) {
      if (stem.endsWith("g")) return stem + "eons";
      if (stem.endsWith("c")) return stem.slice(0, -1) + "çons";
    }
    return stem + ENDINGS[group][person];
  }

  function withPronoun(person, form) {
    const pron = PRONOUNS[person].split("/")[0];
    if (person === 0 && "aeiouéèêh".includes(form[0])) return `j'${form}`;
    return `${pron} ${form}`;
  }

  function normalize(text, stripAccents = false) {
    let t = String(text).toLowerCase().replace(/’/g, "'").split(/\s+/).filter(Boolean).join(" ");
    if (stripAccents) t = t.normalize("NFD").replace(/[̀-ͯ]/g, "");
    return t;
  }

  function conjugationExercise(tense) {
    if (!(tense in TENSES)) tense = choice(Object.keys(TENSES));
    const verb = choice(allVerbs()), person = randint(0, 5);
    let hint;
    if (tense === "passe_compose") hint = `Passé composé uses the auxiliary “${ETRE_VERBS.has(verb) ? "être" : "avoir"}” in the present + the past participle.`;
    else if (verb in IRREGULAR) hint = `“${verb}” is irregular — this one has to be memorised.`;
    else hint = `Regular -${verb.slice(-2)} verb: drop -${verb.slice(-2)} and add the present-tense endings.`;
    return { kind: "conjugation", params: { verb, person, tense }, prompt: `Conjugate “${verb}” — ${PRONOUNS[person]} (${TENSES[tense]})`, hint };
  }

  function checkConjugation(params, answer) {
    const person = Number(params.person), tense = params.tense || "present";
    const form = conjugate(params.verb, person, tense);
    const full = withPronoun(person, form);
    const accepted = new Set([normalize(form), normalize(full)]);
    for (const pron of PRONOUNS[person].split("/")) accepted.add(normalize(`${pron} ${form}`));
    const given = normalize(answer);
    if (accepted.has(given)) return { correct: true, expected: full };
    const loose = new Set([...accepted].map(a => normalize(a, true)));
    if (loose.has(normalize(given, true))) return { correct: false, accent: true, expected: full, error: "Almost! Check your accents." };
    return { correct: false, expected: full };
  }

  function vocabExercise(direction) {
    const vocab = MATERIALS.vocab;
    if (vocab.length < 4) throw new ApiError("Need at least 4 vocabulary words");
    if (direction !== "fr_en" && direction !== "en_fr") direction = choice(["fr_en", "en_fr"]);
    const index = randint(0, vocab.length - 1), item = vocab[index];
    const [qKey, aKey] = direction === "fr_en" ? ["fr", "en"] : ["en", "fr"];
    const others = vocab.filter((v, i) => i !== index && v[aKey] !== item[aKey]).map(v => v[aKey]);
    const choices = shuffle(sample(others, 3).concat(item[aKey]));
    let shown = item[qKey];
    if (direction === "fr_en" && item.gender) shown += ` (${item.gender})`;
    return { kind: "vocab", params: { index, direction }, prompt: `Translate: ${shown}`, choices, hint: `Category: ${item.category || "general"}` };
  }

  function checkVocab(params, answer) {
    const item = MATERIALS.vocab[Number(params.index)];
    if (!item) throw new ApiError("Unknown word");
    const expected = item[params.direction === "fr_en" ? "en" : "fr"];
    return { correct: normalize(answer, true) === normalize(expected, true), expected, example: item.example };
  }

  function conjugationTable(verb, tense = "present") {
    if (!allVerbs().includes(verb)) throw new ApiError("Verb not in the practice list");
    return [0, 1, 2, 3, 4, 5].map(p => withPronoun(p, conjugate(verb, p, tense)));
  }

  /* ------------------------------------------------------------ storage (this browser) */
  const DECK_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
  const store = (() => {
    try { const s = root.localStorage; s.setItem("studyai-test", "1"); s.removeItem("studyai-test"); return s; }
    catch { const mem = {}; return { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } }; }
  })();
  const readJSON = (key, fallback) => { try { return JSON.parse(store.getItem(key)) ?? fallback; } catch { return fallback; } };
  const writeJSON = (key, value) => {
    try { store.setItem(key, JSON.stringify(value)); }
    catch { throw new ApiError("This browser's storage is full. Download a progress backup, then remove old decks.", 507); }
  };

  const importedDecks = () => readJSON("studyai-decks", {});
  function allDecks() { return Object.assign({}, MATERIALS.decks, importedDecks()); }

  function getDeck(id) {
    if (!DECK_ID.test(id || "")) throw new ApiError("Invalid deck id");
    const deck = allDecks()[id];
    if (!deck) throw new ApiError("Deck not found");
    return Object.assign({ id }, deck);
  }

  function slugify(text) {
    return (text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64)) || "deck";
  }

  function saveDeck(deck) {
    if (!deck || typeof deck !== "object" || Array.isArray(deck)) throw new ApiError("Deck must be a JSON object");
    if (!String(deck.title || "").trim()) throw new ApiError("Deck needs a title");
    if (!Array.isArray(deck.cards) || !deck.cards.length) throw new ApiError("Deck needs a non-empty 'cards' list");
    if (deck.cards.length > 2000) throw new ApiError("Deck is too large (max 2000 cards)");
    deck.cards.forEach((c, i) => { if (!c || !c.front || !c.back) throw new ApiError(`Card ${i + 1} needs 'front' and 'back'`); });
    if (deck.id != null && !DECK_ID.test(String(deck.id))) throw new ApiError("Invalid deck id");
    const id = deck.id || slugify(deck.title);
    const decks = importedDecks();
    decks[id] = {
      title: String(deck.title).trim().slice(0, 120),
      subject: String(deck.subject || "general").slice(0, 40),
      cards: deck.cards.map(c => ({ front: String(c.front).trim().slice(0, 500), back: String(c.back).trim().slice(0, 1000) })),
    };
    writeJSON("studyai-decks", decks);
    return id;
  }

  function loadProgress() {
    const p = readJSON("studyai-progress", {});
    p.cards = p.cards || {};
    p.history = p.history || [];
    return p;
  }

  function recordReview(deckId, cardIndex, correct) {
    if (!DECK_ID.test(deckId || "")) throw new ApiError("Invalid deck id");
    const intervals = { 1: 0, 2: 1, 3: 3, 4: 7, 5: 14 };
    const p = loadProgress();
    const key = `${deckId}:${parseInt(cardIndex, 10)}`;
    const card = p.cards[key] || { box: 1, right: 0, wrong: 0 };
    if (correct) { card.box = Math.min(card.box + 1, 5); card.right++; } else { card.box = 1; card.wrong++; }
    card.due = Date.now() / 1000 + intervals[card.box] * 86400;
    p.cards[key] = card;
    writeJSON("studyai-progress", p);
    return card;
  }

  function recordResult(activity, score, total) {
    const p = loadProgress();
    p.history.push({ activity: String(activity).slice(0, 60), score: parseInt(score, 10) || 0, total: parseInt(total, 10) || 0, at: Math.floor(Date.now() / 1000) });
    p.history = p.history.slice(-200);
    writeJSON("studyai-progress", p);
  }

  function restoreProgress(data) {
    if (!data || typeof data !== "object" || typeof data.cards !== "object" || !Array.isArray(data.history)) {
      throw new ApiError("That isn't a StudyAI progress backup");
    }
    writeJSON("studyai-progress", { cards: data.cards, history: data.history.slice(-200) });
    return { ok: true };
  }

  /* ------------------------------------------------------------ quizzes */
  function buildQuiz(deck, n) {
    const cards = deck.cards;
    if (cards.length < 4) throw new ApiError("A quiz needs a deck with at least 4 cards");
    const picks = sample(cards.map((_, i) => i), Math.min(Math.max(n || 10, 1), cards.length));
    const questions = picks.map(idx => {
      const right = cards[idx].back;
      const pool = [...new Set(cards.filter((c, i) => i !== idx && c.back !== right).map(c => c.back))];
      return { card: idx, prompt: cards[idx].front, choices: shuffle(sample(pool, 3).concat(right)) };
    });
    return { deck: deck.id, title: deck.title || deck.id, questions };
  }

  function gradeQuiz(deck, answers) {
    const results = [];
    let score = 0;
    for (const a of answers || []) {
      const idx = parseInt(a.card, 10);
      if (!(idx >= 0 && idx < deck.cards.length)) continue;
      const expected = deck.cards[idx].back;
      const ok = String(a.answer ?? "").trim() === expected.trim();
      score += ok ? 1 : 0;
      results.push({ card: idx, correct: ok, expected, prompt: deck.cards[idx].front });
    }
    return { score, total: results.length, results };
  }

  /* ------------------------------------------------------------ offline tutor */
  const STOP = new Set(["what", "the", "how", "does", "can", "you", "explain", "and", "for", "with", "this", "that",
    "are", "why", "please", "help", "about", "mean", "is", "une", "les", "des"]);

  function tutorAnswer(messages) {
    const last = [...(messages || [])].reverse().find(m => m && m.role === "user" && String(m.content || "").trim());
    if (!last) throw new ApiError("Ask a question first");
    const question = String(last.content).slice(0, 4000);
    const parts = [];
    const mm = question.match(/(?:molar|molecular|formula) mass of\s+([A-Za-z0-9()·.]+)/i);
    if (mm) {
      try { const [, steps] = molarMass(mm[1].replace(/\.$/, "")); parts.push(`Molar mass of ${mm[1]}:\n${steps.join("\n")}`); }
      catch { /* not a formula */ }
    }
    const notes = MATERIALS.topics.map(t => ({ title: t.title, text: t.summary + "\n" + (t.key_points || []).map(p => `• ${p}`).join("\n"), keys: t.keywords || [] }))
      .concat(MATERIALS.grammar.map(g => ({ title: g.title, text: g.explanation + "\n" + (g.examples || []).map(e => `• ${e}`).join("\n"), keys: g.keywords || [] })));
    // Words of 3+ letters, plus short words that are keywords ("ph", "le", "la")
    const shortKeys = new Set(notes.flatMap(n => n.keys.map(k => k.toLowerCase())).filter(k => k.length < 3));
    const words = new Set((question.toLowerCase().match(/[a-zà-ÿ]{2,}/g) || [])
      .filter(w => !STOP.has(w) && (w.length >= 3 || shortKeys.has(w))));
    let best = null, bestScore = 0;
    for (const note of notes) {
      const hay = (note.title + " " + note.keys.join(" ")).toLowerCase(), body = note.text.toLowerCase();
      let score = 0;
      for (const w of words) { if (hay.includes(w)) score += 3; if (body.includes(w)) score += 1; }
      if (score > bestScore) { best = note; bestScore = score; }
    }
    if (best && bestScore >= 2) parts.push(`From your study notes — ${best.title}:\n${best.text}`);
    if (!parts.length) parts.push("I couldn't find that in the offline notes. Try keywords like “mole”, “ideal gas”, “pH”, “passé composé” or “articles”, or ask for the molar mass of a formula, e.g. “molar mass of H2SO4”.");
    return { mode: "offline", provider: "notes", text: "Offline tutor (browser-only mode).\n\n" + parts.join("\n\n") };
  }

  /* ------------------------------------------------------------ router */
  function route(method, path, query, body) {
    const q = query || {};
    body = body || {};
    const is = (m, p) => method === m && path === p;

    if (is("GET", "/api/health")) {
      return {
        ok: true, version: "1.0.0-browser", local: true,
        tutor: { setting: "offline", likely: "offline", claude: { sdk_installed: false, model: "" },
          ollama: { running: false, model: "", model_installed: false, models: [] }, sdk_installed: false, model: "" },
        storage: { materials: "built into this page", userdata: "this browser (download a backup to keep it safe)" },
      };
    }
    if (is("GET", "/api/decks")) {
      return { decks: Object.entries(allDecks()).map(([id, d]) => ({ id, title: d.title || id, subject: d.subject || "general", count: (d.cards || []).length })) };
    }
    if (is("POST", "/api/decks")) return { id: saveDeck(body) };
    if (method === "GET" && path.startsWith("/api/decks/")) return getDeck(decodeURIComponent(path.slice("/api/decks/".length)));

    if (is("GET", "/api/quiz")) return buildQuiz(getDeck(q.deck || ""), parseInt(q.n || "10", 10));
    if (is("POST", "/api/quiz/grade")) {
      const deck = getDeck(String(body.deck || ""));
      const result = gradeQuiz(deck, body.answers);
      recordResult(`quiz:${deck.id}`, result.score, result.total);
      return result;
    }

    if (is("GET", "/api/progress")) return loadProgress();
    if (is("POST", "/api/progress/review")) return recordReview(String(body.deck || ""), body.card || 0, !!body.correct);
    if (is("POST", "/api/progress/result")) { recordResult(body.activity || "practice", body.score, body.total); return { ok: true }; }
    if (is("POST", "/api/progress/restore")) return restoreProgress(body);

    if (is("GET", "/api/chemistry/topics")) return { topics: MATERIALS.topics, kinds: KINDS };
    if (is("GET", "/api/chemistry/problem")) return generateProblem(q.kind);
    if (is("POST", "/api/chemistry/check")) {
      if (!(body.kind in KINDS)) throw new ApiError("Unknown problem kind");
      return checkProblem(body.kind, body.params || {}, body.answer ?? "");
    }
    if (is("GET", "/api/chemistry/molar-mass")) {
      const [total, steps] = molarMass(q.formula || "");
      return { formula: q.formula, molar_mass: round(total, 3), steps };
    }

    if (is("GET", "/api/french/vocab")) return { vocab: MATERIALS.vocab };
    if (is("GET", "/api/french/grammar")) return { grammar: MATERIALS.grammar, verbs: allVerbs() };
    if (is("GET", "/api/french/exercise")) return q.kind === "vocab" ? vocabExercise(q.direction) : conjugationExercise(q.tense);
    if (is("POST", "/api/french/check")) {
      return body.kind === "vocab" ? checkVocab(body.params || {}, body.answer ?? "") : checkConjugation(body.params || {}, body.answer ?? "");
    }
    if (is("GET", "/api/french/conjugate")) {
      return { verb: q.verb, tense: q.tense || "present", forms: conjugationTable(q.verb || "", q.tense || "present") };
    }

    if (is("POST", "/api/tutor")) return tutorAnswer(body.messages);
    throw new ApiError("Not found", 404);
  }

  /* Same contract as fetch(path) to the server: resolves with the data or
     rejects with an Error carrying the server-style message. */
  function request(path, body) {
    return new Promise((resolve, reject) => {
      try {
        const url = new URL(path, "http://studyai.local");
        const query = Object.fromEntries(url.searchParams);
        const parsed = body === undefined ? undefined : JSON.parse(JSON.stringify(body));
        resolve(route(body === undefined ? "GET" : "POST", url.pathname, query, parsed));
      } catch (e) {
        reject(e instanceof ApiError ? e : new Error(e.message || "Something went wrong"));
      }
    });
  }

  const api = { request, route, ApiError,
    _internal: { parseFormula, molarMass, generateProblem, checkProblem, balance, checkBalance, parseNumber,
      conjugate, withPronoun, checkConjugation, vocabExercise, checkVocab, conjugationTable, buildQuiz, gradeQuiz,
      tutorAnswer, KINDS, EQUATIONS } };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.LocalApi = api;
})(typeof window !== "undefined" ? window : globalThis);
