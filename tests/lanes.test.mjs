import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LANES } from "../src/lanes.mjs?live";
import { reseat } from "../src/seating.mjs";
import { lanesFromRates } from "../scripts/update-lanes.mjs";

test("a lane counts from one percent, most played first", () => {
  assert.deepEqual(lanesFromRates({ A: { top: 1, jng: 0.99, mid: 98.01 } }), { A: ["mid", "top"] });
});

test("every known champion has at least one real lane in the live table", () => {
  const { champions } = JSON.parse(readFileSync(new URL("../data/knowledge.json", import.meta.url), "utf8"));
  for (const name of Object.keys(champions)) {
    assert.ok(LANES[name]?.length >= 1, name);
    assert.ok(LANES[name].every((lane) => ["top", "jng", "mid", "bot", "sup"].includes(lane)), name);
  }
});

test("a role is freed through a chain of moves, and refused when no arrangement exists", () => {
  const lanes = { A: ["top", "jng"], B: ["jng", "sup"] };
  assert.deepEqual(reseat({ top: "A", jng: "B" }, (n) => lanes[n], "top"), { top: null, jng: "A", sup: "B" });
  assert.equal(reseat({ top: "A", jng: "B", sup: "C" }, (n) => lanes[n] ?? ["sup"], "top"), null);
});
