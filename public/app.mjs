import { normalizeChampion, ROLES } from "./src/engine.mjs";
import { foldChampion } from "./src/quick-draft.mjs";
import {
  applyAction,
  coachContext,
  createSession,
  currentStep,
  scoreboard,
  undo,
} from "./src/draft-coach.mjs";
import { indexMemory } from "./src/memory.mjs";
import { indexMethod } from "./src/method.mjs";
import { judgeDraft } from "./src/verdict.mjs";
import { cardRelations } from "./src/relations.mjs";

const $ = (selector) => document.querySelector(selector);
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ],
  );
const ROLE_LABEL = { top: "Top", jng: "Jungle", mid: "Mid", bot: "ADC", sup: "Supp" };
const FALLBACK_PATCH = "16.21.1";
let knowledge,
  coachBrain = null,
  judgeData = null,
  championAssets,
  assetPatch = FALLBACK_PATCH,
  coach = createSession("first"),
  coachQuery = "",
  coachLane = "all",
  toastTimer = null;

function toast(message) {
  $("#toast").textContent = message;
  $("#toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    $("#toast").hidden = true;
  }, 3500);
}
async function getJSON(url, optional = false) {
  try {
    const r = await fetch(url, { cache: "no-cache" });
    if (!r.ok) throw Error(`HTTP ${r.status}`);
    return await r.json();
  } catch (error) {
    if (optional) return null;
    throw error;
  }
}
function assetId(name) {
  return (
    championAssets?.champions?.find((c) => c.name === name)?.id ||
    {
      Wukong: "MonkeyKing",
      "Nunu & Willump": "Nunu",
      "Renata Glasc": "Renata",
      "K'Sante": "KSante",
      "Bel'Veth": "Belveth",
      "Cho'Gath": "Chogath",
      "Kai'Sa": "Kaisa",
      "Kha'Zix": "Khazix",
      "Kog'Maw": "KogMaw",
      "Vel'Koz": "Velkoz",
      "Rek'Sai": "RekSai",
      LeBlanc: "Leblanc",
      Fiddlesticks: "Fiddlesticks",
    }[name] ||
    name.replace(/[^a-zA-Z0-9]/g, "")
  );
}
function coachTaken() {
  return new Set([
    ...coach.bans.blue,
    ...coach.bans.red,
    ...ROLES.flatMap((role) => [coach.picks.blue[role], coach.picks.red[role]]),
  ].filter(Boolean));
}
function championImage(name, size) {
  return `<img src="https://ddragon.leagueoflegends.com/cdn/${esc(assetPatch)}/img/champion/${esc(assetId(name))}.png" alt="" width="${size}" height="${size}" loading="lazy" referrerpolicy="no-referrer">`;
}
function renderDraftSide(side, step) {
  const active = Boolean(step && step.side === side);
  // A champion picked without a role keeps its roles: it is marked flexible while it has two or more.
  const flexible = new Set(coach.log.filter((e) => e.action === "pick" && e.side === side && !e.explicit && (e.flex?.length ?? 0) >= 2).map((e) => e.champion));
  const bans = Array.from({ length: 5 }, (_, index) => {
    const name = coach.bans[side][index];
    const now = active && step.action === "ban" && coach.bans[side].length === index;
    return `<div class="ban${now ? " is-now" : ""}">${name ? championImage(name, 40) : ""}</div>`;
  }).join("");
  const picks = ROLES
    .map((role) => {
      const name = coach.picks[side][role];
      return `<div class="pick"><div class="face">${name ? championImage(name, 60) : ""}</div><div class="pick-text"><span>${ROLE_LABEL[role]}</span>${name ? `<strong>${esc(name)}</strong>` : ""}${name && flexible.has(name) ? `<span class="flex">flex</span>` : ""}</div></div>`;
    })
    .join("");
  return `<h2>${side === coach.userSide ? "Ton équipe" : "Adversaire"}</h2><div class="bans">${bans}</div>${picks}`;
}
function formatScore(value) {
  return Number(value).toLocaleString("fr-FR", { maximumFractionDigits: 1 });
}
// Every champion, best first, by the draft system's score in the state of the draft. The role
// filter gives the score in that role; a typed name is looked for among every champion.
function renderCoachGrid() {
  const query = foldChampion(coachQuery);
  const lane = coachLane === "all" ? null : coachLane;
  const done = !currentStep(coach);
  const picking = currentStep(coach)?.action === "pick";
  const taken = coachTaken();
  const board = scoreboard(coach, coachBrain, { role: query ? null : lane });
  // A typed name is looked for among every champion. Under a lane filter it takes that lane's
  // row when the champion plays there, so that a click puts it in the lane that is filtered.
  const inLane = query && lane ? new Map(scoreboard(coach, coachBrain, { role: lane }).map((row) => [row.champion, row])) : new Map();
  // The exact name first, then the names that start with it, then the others; each group by score.
  // Enter takes the first tile, so the first tile is the best of the closest names.
  const closeness = (name) => {
    const folded = foldChampion(name);
    return folded === query ? 0 : folded.startsWith(query) ? 1 : 2;
  };
  const scoreOf = (row) => (row.score === null ? -Infinity : row.score);
  const names = query
    ? board
        .filter((row) => foldChampion(row.champion).includes(query))
        .map((row) => inLane.get(row.champion) ?? row)
        .sort((a, b) => closeness(a.champion) - closeness(b.champion) || scoreOf(b) - scoreOf(a) || a.champion.localeCompare(b.champion, "fr"))
    : board;
  // The rank is the place in the list shown, among the champions that have a score.
  let scored = 0;
  const place = new Map(names.filter((row) => row.score !== null).map((row) => [row.champion, ++scored]));
  $("#coach-grid").innerHTML = names
    .map((row) => {
      const name = row.champion;
      const rank = place.get(name) ?? null;
      const blocked = done || taken.has(name) || (picking && row.score === null); // no free lane of 1% or more
      const score = row.score === null ? "" : formatScore(row.score);
      const label = [name, rank ? `rang ${rank}` : "", score ? `score ${score}` : "", row.role ? ROLE_LABEL[row.role] : ""]
        .filter(Boolean)
        .join(", ");
      const note = [row.role ? ROLE_LABEL[row.role] : "", row.duo ? `avec ${row.duo}` : row.opens ? `ouvre ${row.opens}` : ""].filter(Boolean);
      return `<button type="button" class="tile" data-champion="${esc(name)}"${lane && row.role === lane ? ` data-role="${esc(row.role)}"` : ""} aria-label="${esc(label)}"${blocked ? " disabled" : ""}><span class="tile-face">${championImage(name, 88)}${rank ? `<span class="tile-rank">${rank}</span>` : ""}${score ? `<span class="tile-score">${esc(score)}</span>` : ""}</span><span class="tile-name">${esc(name)}</span>${note.map((text) => `<span class="tile-note">${esc(text)}</span>`).join("")}</button>`;
    })
    .join("");
}
const SIDE_NAME = { blue: "l’équipe bleue", red: "l’équipe rouge" };
// Kazewa's side: his verdict on this very draft, else his arguments, else his champion cards, else his draft grid.
function kazewaOpinion(j) {
  const rate = (basis) => {
    const r = j.reliability?.[basis];
    return r ? ` Mesuré : ${Math.round(r.agreement * 100)} % d’accord avec ses vrais avis.` : "";
  };
  const says = (list) => list.slice(0, 6);
  if (j.lean.basis === "memory")
    return { side: j.lean.side, from: "Il a jugé cette même draft dans une vidéo.", reasons: says((j.kazewa.reasons ?? []).map((text) => ({ text }))) };
  if (j.lean.basis === "undecided")
    return { side: "even", from: "Il a commenté cette même draft dans une vidéo, sans choisir.", reasons: says((j.kazewa.reasons ?? []).map((text) => ({ text }))) };
  if (j.lean.basis === "arguments")
    return { side: j.lean.side, from: `D’après ce qu’il a dit de ces champions dans d’autres drafts.${rate("arguments")}`, reasons: says(j.arguments.map((a) => ({ side: a.favours, text: a.detail }))) };
  if (j.lean.basis === "cards")
    return {
      side: j.lean.side,
      from: `D’après ses fiches champion.${rate("cards")}`,
      reasons: says(j.cardReading.items.map((i) => ({
        side: i.favours,
        text: i.kind === "counter" ? `${i.other} prend le dessus sur ${i.champion}` : `${i.champion} et ${i.other} vont ${i.kind === "synergy" ? "bien" : "mal"} ensemble`,
      }))),
    };
  const t = j.theory;
  return {
    side: t && t.confidence > 0 ? t.side : "even",
    from: `D’après ses principes de draft.${rate("theory")}`,
    reasons: says((t?.reasons ?? []).filter((r) => r.points).sort((a, b) => Math.abs(b.points) - Math.abs(a.points))),
  };
}
function renderVerdict() {
  const j = judgeDraft(coach.picks, judgeData);
  const node = $("#coach-verdict");
  if (j.status !== "complete") {
    node.innerHTML = `<h2>Jugement impossible</h2><p>${esc(j.warnings?.[0] ?? "")}</p>`;
    return;
  }
  const kazewa = kazewaOpinion(j);
  const shanei = j.shanei
    ? {
        side: j.shanei.side,
        from: `Sa note : bleu ${formatScore(j.shanei.blue.score)}, rouge ${formatScore(j.shanei.red.score)}.`,
        reasons: ["blue", "red"].flatMap((side) =>
          j.shanei[side].items.filter((i) => i.kind !== "remark").slice(0, 4).map((i) => ({ side, text: i.text, mark: i.kind === "fault" ? "−" : "+" })),
        ),
      }
    : { side: "even", from: "Méthode non chargée.", reasons: [] };
  const sides = [shanei.side, kazewa.side].filter((side) => side !== "even");
  const same = sides.length > 0 && new Set(sides).size === 1;
  const best = same ? sides[0] : "even";
  const title = same ? `Meilleure draft : ${SIDE_NAME[best]}` : sides.length ? "Shanei et Kazewa ne sont pas d’accord" : "Drafts à égalité";
  const why = same
    ? sides.length === 2
      ? "Shanei et Kazewa choisissent le même côté."
      : `${shanei.side === "even" ? "Kazewa choisit ce côté ; Shanei ne départage pas" : "Shanei choisit ce côté ; Kazewa ne départage pas"}.`
    : sides.length
      ? "Chacun préfère une équipe différente."
      : "Aucun des deux ne départage les équipes.";
  const opinion = (name, o) =>
    `<article class="opinion"><h3>${name}</h3><p class="choice" data-side="${o.side}">${o.side === "even" ? "Ne départage pas" : `Préfère ${SIDE_NAME[o.side]}`}</p><p class="from">${esc(o.from)}</p><ul>${o.reasons
      .map((r) => `<li data-side="${esc(r.side ?? "")}">${r.side ? `<b>${r.side === "blue" ? "Bleu" : "Rouge"}${r.mark ? ` ${r.mark}` : ""}</b> ` : ""}${esc(r.text)}</li>`)
      .join("")}</ul></article>`;
  node.innerHTML = `<h2 data-side="${best}">${title}</h2><p>${why}</p><div class="opinions">${opinion("Shanei", shanei)}${opinion("Kazewa", kazewa)}</div><p class="from">Ce jugement note la construction des équipes. Il ne prédit pas le vainqueur de la partie.</p>`;
}
function renderCoach() {
  const step = currentStep(coach);
  for (const button of document.querySelectorAll("[data-seat]"))
    button.setAttribute("aria-pressed", String(button.dataset.seat === coach.seat));
  for (const button of document.querySelectorAll("[data-lane]"))
    button.setAttribute("aria-pressed", String(button.dataset.lane === coachLane));
  $("#coach-undo").disabled = coach.log.length === 0;
  const turn = $("#coach-turn");
  turn.dataset.side = step?.side ?? "";
  turn.textContent = step
    ? `${step.ours ? "À toi" : "À eux"} de ${step.action === "ban" ? "bannir" : "choisir"} · ${step.index + 1}/20`
    : "Draft complète";
  $("#coach-blue").innerHTML = renderDraftSide("blue", step);
  $("#coach-red").innerHTML = renderDraftSide("red", step);
  $(".filters").hidden = $("#coach-grid").hidden = !step;
  $("#coach-verdict").hidden = Boolean(step);
  if (step) renderCoachGrid();
  else renderVerdict();
}
function acceptCoachAction(champion, role) {
  const name = normalizeChampion(champion, knowledge);
  if (!name) {
    toast("Ce champion n’est pas dans le modèle.");
    return;
  }
  try {
    coach = applyAction(coach, name, role || null, coachBrain);
    coachQuery = "";
    $("#coach-search").value = "";
    $("#coach-grid").scrollTop = 0;
    renderCoach();
  } catch (error) {
    toast(error.message);
  }
}
function bindEvents() {
  $("#coach").addEventListener("click", (event) => {
    const seat = event.target.closest("[data-seat]");
    if (seat && seat.dataset.seat !== coach.seat) {
      coach = createSession(seat.dataset.seat);
      renderCoach();
    }
    const lane = event.target.closest("[data-lane]");
    if (lane) {
      coachLane = lane.dataset.lane;
      renderCoach();
    }
    const tile = event.target.closest("[data-champion]");
    if (tile && !tile.disabled) acceptCoachAction(tile.dataset.champion, tile.dataset.role || null);
  });
  $("#coach-search").addEventListener("input", (event) => {
    coachQuery = event.target.value;
    renderCoachGrid();
  });
  $("#coach-search").addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const typed = foldChampion(coachQuery);
    // An empty box validates nothing: Enter is not "take the first suggestion".
    if (!typed) return;
    const tile = $("#coach-grid button");
    const name = tile ? foldChampion(tile.dataset.champion) : "";
    if (!tile || !(name === typed || name.startsWith(typed))) {
      toast("Aucun champion ne commence par ce que tu as tapé.");
      return;
    }
    if (tile.disabled) {
      toast(`${tile.dataset.champion} n’est pas disponible pour ce tour.`);
      return;
    }
    acceptCoachAction(tile.dataset.champion, tile.dataset.role || null);
  });
  $("#coach-undo").addEventListener("click", () => {
    coach = undo(coach);
    renderCoach();
  });
}

async function init() {
  try {
    const [base, memory, config, assets, cards, data, method, draftValues, model] = await Promise.all([
      getJSON("./data/knowledge.json"),
      getJSON("./data/memory-site.json", true),
      getJSON("./config.json", true),
      getJSON("./data/champion-assets.json", true),
      getJSON("./data/champion-cards.json", true),
      getJSON("./data/coach.json", true),
      getJSON("./data/method.json", true),
      getJSON("./data/draft-values.json", true),
      getJSON("./data/model.json", true),
    ]);
    if (!base?.champions) throw Error("Les données ne peuvent pas être chargées.");
    knowledge = base;
    championAssets = assets;
    if (/^\d{1,2}\.\d{1,2}\.\d{1,2}$/.test(config?.assetPatch)) assetPatch = config.assetPatch;
    const relations = cards ? cardRelations(cards) : null;
    coachBrain = coachContext({ knowledge, memory, relations, data, method, draftValues });
    judgeData = { knowledge, memory: memory?.cases ? indexMemory(memory) : null, model, relations, method: indexMethod(method) };
    renderCoach();
    bindEvents();
  } catch (error) {
    $("#coach-turn").textContent = `Le coach n’a pas pu démarrer. ${error.message}`;
  }
}
init();
