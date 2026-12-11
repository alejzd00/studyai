/* StudyAI front end. Plain JavaScript, no build step, no external requests:
   everything talks to the local Python server at /api/. All text from the
   server or from files goes into the page with textContent, never innerHTML. */
"use strict";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) node.append(c);
  return node;
}

/* Two ways to run:
   - With the Python server (Linux, Windows, Mac): calls go to /api/ over HTTP.
   - Browser-only (school Chromebook without Linux: the page opened from the
     USB, or a static website like GitHub Pages): calls go to LocalApi, a
     JavaScript copy of the backend in local-api.js. */
let localMode = location.protocol === "file:";

async function detectServer() {
  if (localMode) return;
  try {
    const res = await fetch("/api/health", { cache: "no-store" });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error("no server");
  } catch {
    localMode = true;
  }
}

async function api(path, body) {
  if (localMode) return window.LocalApi.request(path, body);
  const opts = body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  };
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 4000);
}

const state = {
  health: null,
  decks: [],
  practiceOnly: localStorage.getItem("practiceOnly") === "1",
  chat: JSON.parse(sessionStorage.getItem("chat") || "[]"),
};

/* ---------------------------------------------------------------- navigation */
const loaders = {};
function show(view) {
  if ((view === "tutor" && state.practiceOnly) || !$(`#view-${view}`)) view = "home";
  $$(".view").forEach(v => (v.hidden = v.id !== `view-${view}`));
  $$(".nav").forEach(n => n.dataset.view === view ? n.setAttribute("aria-current", "page") : n.removeAttribute("aria-current"));
  if (location.hash !== `#${view}`) history.replaceState(null, "", `#${view}`);
  loaders[view]?.();
  $("#main").focus({ preventScroll: true });
}
$$(".nav").forEach(n => n.addEventListener("click", () => show(n.dataset.view)));
$$("[data-go]").forEach(b => b.addEventListener("click", () => show(b.dataset.go)));

function setupTabs(section) {
  const tabs = $$(".tab", section);
  tabs.forEach(tab => tab.addEventListener("click", () => {
    tabs.forEach(t => {
      const on = t === tab;
      t.setAttribute("aria-selected", on);
      $("#" + t.dataset.tab).hidden = !on;
    });
  }));
}
setupTabs($("#view-chem"));
setupTabs($("#view-french"));

/* ---------------------------------------------------------------- status */
async function checkHealth() {
  const box = $("#status");
  try {
    state.health = await api("/api/health");
    const t = state.health.tutor;
    const label = { claude: "Claude", ollama: "free local AI", offline: "offline notes" }[t.likely] || "offline notes";
    box.replaceChildren(el("span", { class: "dot on" }),
      localMode ? "Browser-only mode · Tutor: offline notes" : `Server running · Tutor: ${label}`);
    $("#restore-row").hidden = !localMode;
    $("#storage-info").textContent = `Study materials: ${state.health.storage.materials} · Progress: ${state.health.storage.userdata}`;
  } catch {
    box.replaceChildren(el("span", { class: "dot off" }), "Server not running. Start it with start.sh.");
  }
}

/* ---------------------------------------------------------------- dashboard */
loaders.home = async () => {
  try {
    const p = await api("/api/progress");
    const list = $("#history");
    const items = p.history.slice(-8).reverse();
    if (!items.length) return;
    list.replaceChildren(...items.map(h => el("li", {},
      el("span", { text: labelActivity(h.activity) }),
      el("span", { class: "muted", text: `${h.score}/${h.total} · ${new Date(h.at * 1000).toLocaleDateString()}` }))));
  } catch { /* server offline: keep placeholder */ }
};
const labelActivity = a => a.replace(/^quiz:/, "Quiz: ").replace(/^chem:/, "Chemistry: ").replace(/^french:/, "French: ");

/* ---------------------------------------------------------------- practice-only mode */
function applyPracticeOnly() {
  $("#practice-only").checked = state.practiceOnly;
  $("#practice-banner").hidden = !state.practiceOnly;
  $("#nav-tutor").hidden = state.practiceOnly;
}
$("#practice-only").addEventListener("change", e => {
  state.practiceOnly = e.target.checked;
  localStorage.setItem("practiceOnly", state.practiceOnly ? "1" : "0");
  applyPracticeOnly();
});

/* ---------------------------------------------------------------- AI tutor */
/* Minimal, safe Markdown for tutor answers: headings, bullets, **bold**,
   *italic*. Builds DOM nodes with textContent, so model output can never
   inject HTML. */
function richText(text) {
  const out = [];
  text.split("\n").forEach((raw, i) => {
    if (i) out.push("\n");
    let line = raw;
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    if (heading) return out.push(el("strong", { class: "md-h", text: heading[1].replace(/\*\*/g, "") }));
    line = line.replace(/^(\s*)[-*]\s+/, "$1• ");
    for (const part of line.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/)) {
      if (/^\*\*[^*]+\*\*$/.test(part)) out.push(el("strong", { text: part.slice(2, -2) }));
      else if (/^\*[^*\s][^*]*\*$/.test(part)) out.push(el("em", { text: part.slice(1, -1) }));
      else if (part) out.push(part);
    }
  });
  return out;
}

function renderChat() {
  const chat = $("#chat");
  if (!state.chat.length) {
    chat.replaceChildren(el("p", { class: "muted", text: "Try: “Why do we balance chemical equations?” or “When do I use être in the passé composé?”" }));
    return;
  }
  chat.replaceChildren(...state.chat.map(m => m.role === "assistant"
    ? el("div", { class: `msg assistant${m.offline ? " offline" : ""}` }, richText(m.content))
    : el("div", { class: "msg user", text: m.content })));
  chat.scrollTop = chat.scrollHeight;
}
loaders.tutor = async () => {
  await checkHealth(); // Ollama may have been started since the page loaded
  const t = state.health?.tutor;
  let text = "The local server isn't running.";
  if (localMode) text = "Browser-only mode: the tutor answers from the study notes built into StudyAI. The AI tutors (Claude or Ollama) need the full version, which runs on a computer with Python.";
  else if (t?.likely === "claude") text = `Uses Claude (${t.claude.model}). If it's unavailable, falls back to ${t.ollama.model_installed ? "the free local AI, then " : ""}your offline notes.`;
  else if (t?.likely === "ollama") text = `Uses the free local AI (${t.ollama.model}) running on this computer: no internet or account needed. Small models can make mistakes, so check calculations with the practice tools.`;
  else if (t?.ollama?.running) text = `Ollama is running, but the model “${t.ollama.model}” isn't downloaded yet. Run: bash start.sh --setup-ollama. Using offline notes meanwhile.`;
  else if (t) text = "Offline mode: answers come from the study notes on your USB. For a free AI tutor, set up Ollama (see README).";
  $("#tutor-mode").textContent = text;
  renderChat();
};
$("#tutor-form").addEventListener("submit", async e => {
  e.preventDefault();
  const input = $("#tutor-input");
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  state.chat.push({ role: "user", content: text });
  renderChat();
  const typing = el("div", { class: "msg assistant typing", text: "Thinking…" });
  $("#chat").append(typing);
  const button = $("#tutor-form button");
  button.disabled = true;
  try {
    const history = state.chat.map(({ role, content }) => ({ role, content }));
    const res = await api("/api/tutor", { messages: history, subject: $("#tutor-subject").value });
    state.chat.push({ role: "assistant", content: res.text, offline: res.mode === "offline" || res.mode === "error" });
  } catch (err) {
    state.chat.push({ role: "assistant", content: `Couldn't reach the tutor: ${err.message}`, offline: true });
  }
  button.disabled = false;
  sessionStorage.setItem("chat", JSON.stringify(state.chat.slice(-40)));
  renderChat();
  input.focus();
});
$("#tutor-input").addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#tutor-form").requestSubmit(); }
});
$("#tutor-clear").addEventListener("click", () => {
  state.chat = [];
  sessionStorage.removeItem("chat");
  renderChat();
});

/* ---------------------------------------------------------------- shared problem UI */
function feedback(result, extra = []) {
  const ok = result.correct;
  const box = el("div", { class: `feedback ${ok ? "ok" : "no"}` },
    el("strong", { text: ok ? "Correct!" : (result.error || "Not quite.") }));
  if (!ok || result.accent) {
    const exp = Array.isArray(result.expected) ? result.expected.join(", ") : result.expected;
    box.append(el("p", { text: `Answer: ${exp}` }));
  }
  if (result.steps?.length) box.append(el("ol", {}, result.steps.map(s => el("li", { text: s }))));
  if (result.example) box.append(el("p", { class: "example", text: result.example }));
  extra.forEach(x => box.append(x));
  return box;
}

function makeCounter(id) {
  let right = 0, total = 0;
  return ok => { total++; right += ok ? 1 : 0; $(id).textContent = `${right}/${total} this session`; };
}

async function saveResult(activity, ok) {
  try { await api("/api/progress/result", { activity, score: ok ? 1 : 0, total: 1 }); } catch { /* offline */ }
}

/* ---------------------------------------------------------------- chemistry */
let chemLoaded = false;
loaders.chem = async () => {
  if (chemLoaded) return;
  try {
    const data = await api("/api/chemistry/topics");
    for (const [k, label] of Object.entries(data.kinds)) $("#chem-kind").append(el("option", { value: k, text: label }));
    $("#chem-topics").replaceChildren(...data.topics.map(t => el("details", { class: "card topic" },
      el("summary", { text: t.title }),
      el("p", { text: t.summary }),
      el("ul", {}, (t.key_points || []).map(p => el("li", { text: p }))),
      t.example ? el("p", { class: "example", text: `Example: ${t.example}` }) : null)));
    chemLoaded = true;
  } catch (err) { toast(err.message); }
};

$("#chem-new").addEventListener("click", async () => {
  const box = $("#chem-problem");
  try {
    const p = await api(`/api/chemistry/problem?kind=${encodeURIComponent($("#chem-kind").value)}`);
    const input = el("input", { type: "text", "aria-label": "Your answer", autocomplete: "off", required: "" });
    const hint = el("p", { class: "muted", hidden: "" , text: `Hint: ${p.hint}` });
    const out = el("div");
    const form = el("form", {},
      input, p.units ? el("span", { class: "muted", text: p.units }) : null,
      el("button", { class: "primary", text: "Check" }),
      el("button", { type: "button", class: "ghost", text: "Hint", onclick: () => (hint.hidden = false) }),
      el("button", { type: "button", class: "ghost", text: "Ask tutor", onclick: () => askTutor(`Help me with this chemistry problem, step by step: ${p.prompt}`, "chemistry") }));
    form.addEventListener("submit", async e => {
      e.preventDefault();
      try {
        const r = await api("/api/chemistry/check", { kind: p.kind, params: p.params, answer: input.value });
        out.replaceChildren(feedback(r));
        saveResult(`chem:${p.title}`, r.correct);
      } catch (err) { toast(err.message); }
    });
    box.replaceChildren(el("h3", { text: p.title }), el("p", { class: "prompt", text: p.prompt }), form, hint, out);
    input.focus();
  } catch (err) { toast(err.message); }
});

$("#mm-form").addEventListener("submit", async e => {
  e.preventDefault();
  const out = $("#mm-out");
  try {
    const r = await api(`/api/chemistry/molar-mass?formula=${encodeURIComponent($("#mm-input").value)}`);
    out.textContent = `${r.formula}: ${r.molar_mass} g/mol\n\n${r.steps.join("\n")}`;
  } catch (err) { out.textContent = err.message; }
  out.hidden = false;
});

function askTutor(text, subject) {
  if (state.practiceOnly) return toast("The tutor is off in practice-only mode.");
  show("tutor");
  $("#tutor-subject").value = subject;
  $("#tutor-input").value = text;
  $("#tutor-input").focus();
}

/* ---------------------------------------------------------------- French */
let frLoaded = false;
const vocabCount = makeCounter("#fr-vocab-score");
const conjCount = makeCounter("#fr-conj-score");
let lastInput = null;
document.addEventListener("focusin", e => { if (e.target.matches("input[type=text], textarea")) lastInput = e.target; });
$$(".key").forEach(k => k.addEventListener("click", () => {
  if (!lastInput) return;
  const { selectionStart: s, selectionEnd: end, value } = lastInput;
  lastInput.value = value.slice(0, s) + k.textContent + value.slice(end);
  lastInput.focus();
  lastInput.setSelectionRange(s + 1, s + 1);
}));

loaders.french = async () => {
  if (frLoaded) return;
  try {
    const g = await api("/api/french/grammar");
    $("#fr-grammar").replaceChildren(...g.grammar.map(t => el("details", { class: "card topic" },
      el("summary", { text: t.title }),
      el("p", { text: t.explanation }),
      el("ul", {}, (t.examples || []).map(x => el("li", { text: x }))),
      t.watch_out ? el("p", { class: "example", text: `Watch out: ${t.watch_out}` }) : null)));
    $("#fr-verb").replaceChildren(...g.verbs.map(v => el("option", { text: v })));
    frLoaded = true;
  } catch (err) { toast(err.message); }
};

$("#fr-vocab-new").addEventListener("click", async () => {
  const box = $("#fr-vocab-q");
  try {
    const ex = await api(`/api/french/exercise?kind=vocab&direction=${$("#fr-dir").value}`);
    const out = el("div");
    const choices = el("div", { class: "choices" });
    let answered = false;
    for (const c of ex.choices) {
      choices.append(el("button", { type: "button", text: c, onclick: async ev => {
        if (answered) return;
        answered = true;
        const r = await api("/api/french/check", { kind: "vocab", params: ex.params, answer: c });
        ev.target.classList.add(r.correct ? "right" : "wrong");
        $$("button", choices).forEach(b => { if (b.textContent === r.expected) b.classList.add("right"); });
        out.replaceChildren(feedback(r));
        vocabCount(r.correct);
        saveResult("french:Vocabulary", r.correct);
      } }));
    }
    box.replaceChildren(el("p", { class: "prompt", text: ex.prompt }), choices, el("p", { class: "muted", text: ex.hint }), out);
    choices.firstChild.focus();
  } catch (err) { toast(err.message); }
});

$("#fr-conj-new").addEventListener("click", async () => {
  const box = $("#fr-conj-q");
  try {
    const ex = await api(`/api/french/exercise?kind=conjugation&tense=${$("#fr-tense").value}`);
    const input = el("input", { type: "text", "aria-label": "Your answer", autocomplete: "off", autocapitalize: "off", spellcheck: "false", required: "" });
    const out = el("div");
    const form = el("form", {}, input, el("button", { class: "primary", text: "Check" }));
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const r = await api("/api/french/check", { kind: "conjugation", params: ex.params, answer: input.value });
      out.replaceChildren(feedback(r));
      conjCount(r.correct);
      saveResult("french:Conjugation", r.correct);
    });
    box.replaceChildren(el("p", { class: "prompt", text: ex.prompt }), form, el("p", { class: "muted", text: ex.hint }), out);
    input.focus();
  } catch (err) { toast(err.message); }
});

$("#fr-table-form").addEventListener("submit", async e => {
  e.preventDefault();
  const verb = $("#fr-verb").value;
  const tables = await Promise.all(["present", "passe_compose"].map(t =>
    api(`/api/french/conjugate?verb=${encodeURIComponent(verb)}&tense=${t}`)));
  $("#fr-table").replaceChildren(el("div", { class: "card" },
    el("h3", { text: verb }),
    el("table", {}, el("tr", {}, el("td", { class: "muted", text: "Présent" }), el("td", { class: "muted", text: "Passé composé" })),
      tables[0].forms.map((f, i) => el("tr", {}, el("td", { text: f }), el("td", { text: tables[1].forms[i] }))))));
});

/* ---------------------------------------------------------------- decks */
async function loadDecks(selectId) {
  state.decks = (await api("/api/decks")).decks;
  for (const id of ["#deck-select", "#quiz-deck"]) {
    const sel = $(id);
    const prev = sel.value;
    sel.replaceChildren(...state.decks.map(d => el("option", { value: d.id, text: `${d.title} (${d.count})` })));
    if (selectId) sel.value = selectId; else if (prev) sel.value = prev;
  }
}

/* Import a deck file chosen from the USB (Files app). Accepts our JSON format
   or a two-column CSV/TSV: front,back */
$("#deck-file").addEventListener("change", async e => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  if (file.size > 2_000_000) return toast("That file is too large (2 MB max).");
  try {
    const text = await file.text();
    const title = file.name.replace(/\.[^.]+$/, "");
    const deck = file.name.toLowerCase().endsWith(".json") ? JSON.parse(text) : { title, cards: parseCsv(text) };
    deck.title ||= title;
    const { id } = await api("/api/decks", deck);
    await loadDecks(id);
    startFlash();
    toast(`Imported “${deck.title}” (${deck.cards.length} cards) to the USB.`);
  } catch (err) { toast(`Import failed: ${err.message}`); }
});

function parseCsv(text) {
  const rows = [];
  const delim = text.includes("\t") ? "\t" : ",";
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = [];
    let cur = "", quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { if (quoted && line[i + 1] === '"') { cur += '"'; i++; } else quoted = !quoted; }
      else if (ch === delim && !quoted) { cells.push(cur); cur = ""; }
      else cur += ch;
    }
    cells.push(cur);
    if (cells.length >= 2 && cells[0].trim() && cells[1].trim()) rows.push({ front: cells[0].trim(), back: cells[1].trim() });
  }
  if (rows.length && /^front$/i.test(rows[0].front)) rows.shift(); // header row
  if (!rows.length) throw new Error("No cards found. Use two columns: front,back");
  return rows;
}

/* ---------------------------------------------------------------- flashcards */
const flash = { deck: null, queue: [], pos: 0, back: false };
loaders.cards = async () => {
  try { await loadDecks(); if (!flash.deck) startFlash(); } catch (err) { toast(err.message); }
};
$("#deck-select").addEventListener("change", startFlash);
$("#due-only").addEventListener("change", startFlash);

async function startFlash() {
  const id = $("#deck-select").value;
  if (!id) return;
  const [deck, progress] = await Promise.all([api(`/api/decks/${id}`), api("/api/progress")]);
  const now = Date.now() / 1000;
  let order = deck.cards.map((_, i) => i).sort(() => Math.random() - 0.5);
  if ($("#due-only").checked) {
    const info = i => progress.cards[`${id}:${i}`];
    const due = order.filter(i => !info(i) || info(i).due <= now);
    const later = order.filter(i => info(i) && info(i).due > now);
    order = due.length ? due : later;
  }
  Object.assign(flash, { deck, queue: order, pos: 0, back: false });
  renderFlash();
}

function renderFlash() {
  const { deck, queue, pos, back } = flash;
  const box = $("#flash");
  if (!deck) return;
  if (pos >= queue.length) {
    $("#flash-face").textContent = "Deck complete! 🎉";
    $("#flash-hint").textContent = "Pick another deck or reload this one.";
    $("#flash-actions").hidden = true;
    $("#flash-count").textContent = "";
    box.classList.remove("back");
    return;
  }
  const card = deck.cards[queue[pos]];
  box.classList.toggle("back", back);
  $("#flash-face").textContent = back ? card.back : card.front;
  $("#flash-hint").textContent = back ? "Did you know it?" : "Click or press Space to flip";
  $("#flash-actions").hidden = !back;
  $("#flash-count").textContent = `Card ${pos + 1} of ${queue.length}`;
}

function flip() { if (flash.deck && flash.pos < flash.queue.length) { flash.back = !flash.back; renderFlash(); } }
async function grade(correct) {
  if (!flash.back) return;
  const card = flash.queue[flash.pos];
  try { await api("/api/progress/review", { deck: flash.deck.id, card, correct }); } catch (err) { toast(err.message); }
  if (!correct) flash.queue.push(card); // see it again this session
  flash.pos++;
  flash.back = false;
  renderFlash();
}
$("#flash").addEventListener("click", flip);
$("#flash-right").addEventListener("click", () => grade(true));
$("#flash-wrong").addEventListener("click", () => grade(false));
document.addEventListener("keydown", e => {
  if ($("#view-cards").hidden || e.target.matches("input, textarea, select")) return;
  if (e.key === " ") { e.preventDefault(); flip(); }
  if (e.key === "1") grade(false);
  if (e.key === "2") grade(true);
});

/* ---------------------------------------------------------------- quizzes */
loaders.quiz = async () => { try { await loadDecks(); } catch (err) { toast(err.message); } };
$("#quiz-start").addEventListener("click", async () => {
  try {
    const q = await api(`/api/quiz?deck=${encodeURIComponent($("#quiz-deck").value)}&n=${$("#quiz-n").value}`);
    const form = $("#quiz-form");
    $("#quiz-result").replaceChildren();
    form.replaceChildren(...q.questions.map((item, n) => el("div", { class: "q", "data-card": item.card },
      el("fieldset", {}, el("legend", { text: `${n + 1}. ${item.prompt}` }),
        item.choices.map(c => el("label", {}, el("input", { type: "radio", name: `q${n}`, value: c, required: "" }), c))))),
      el("button", { class: "primary", text: "Submit answers" }));
    form.dataset.deck = q.deck;
    form.querySelector("input").focus();
  } catch (err) { toast(err.message); }
});
$("#quiz-form").addEventListener("submit", async e => {
  e.preventDefault();
  const form = e.target;
  const blocks = $$(".q", form);
  const answers = blocks.map((b, n) => ({ card: +b.dataset.card, answer: form.elements[`q${n}`].value }));
  try {
    const r = await api("/api/quiz/grade", { deck: form.dataset.deck, answers });
    r.results.forEach((res, i) => {
      blocks[i].classList.add(res.correct ? "right" : "wrong");
      if (!res.correct) blocks[i].querySelector("fieldset").append(el("p", { class: "muted", text: `Answer: ${res.expected}` }));
    });
    $$("input", form).forEach(i => (i.disabled = true));
    form.querySelector("button").hidden = true;
    const pct = Math.round((100 * r.score) / r.total);
    $("#quiz-result").replaceChildren(el("div", { class: "card" },
      el("h2", { text: `Score: ${r.score}/${r.total} (${pct}%)` }),
      el("p", { class: "muted", text: pct >= 80 ? "Great work. Try a bigger quiz next." : "Review the cards you missed in Flashcards, then try again." })));
    $("#quiz-result").scrollIntoView({ behavior: "smooth" });
  } catch (err) { toast(err.message); }
});

/* ---------------------------------------------------------------- settings */
$("#export-progress").addEventListener("click", async () => {
  try {
    const data = await api("/api/progress");
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = el("a", { href: URL.createObjectURL(blob), download: `studyai-progress-${new Date().toISOString().slice(0, 10)}.json` });
    a.click();
    URL.revokeObjectURL(a.href);
  } catch (err) { toast(err.message); }
});

$("#restore-file").addEventListener("change", async e => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    await api("/api/progress/restore", JSON.parse(await file.text()));
    toast("Progress restored.");
    loaders.home();
  } catch (err) { toast(`Restore failed: ${err.message}`); }
});

/* ---------------------------------------------------------------- start */
applyPracticeOnly();
detectServer().then(checkHealth).then(() => show(location.hash.slice(1) || "home"));
// Service workers (offline caching, app install) need http(s); a page opened
// from a file can't use them, and doesn't need them: it's already offline.
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
