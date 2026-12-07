import assert from "node:assert/strict";
import test from "node:test";
import { phoneView } from "../../packages/apps/src/server/phoneView.js";

// The Builder can't see screens (the owner, 7 Dec 2026: its rebuilt Vet Nursing Practice said it added a ▾ that never
// showed, and "I can't see the screens"), so app_try answers what a 390 px phone shows of the screen it tried, top to
// bottom (D-283): each part as the control it is drawn as (chips past 6 drawn as a select, a select with the platform's
// ▾), and how strong what's behind the words is, as the save check measures it.
const PAW = (opacity) => `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Ccircle fill='%23e91e63' fill-opacity='${opacity}' cx='8' cy='8' r='6'/%3E%3C/svg%3E")`;
const TOPICS = Array.from({ length: 5 }, (_unused, index) => ({ id: String(index + 1), label: `Topic ${index + 1}`, selected: false }));

test("app_try's phone view lists a screen's parts top to bottom as the controls a phone draws, and what's behind them", () => {
  const parts = [
    { select: "topics", label: "Topics", picked: "All", bind: "state.topics", options: 23, multiple: true },
    { text: "Which drug reverses an opioid overdose?" },
    { list: "choices", items: [{ title: "Naloxone" }, { title: "Atropine" }, { title: "Adrenaline" }, { title: "Ketamine" }], total: 4, presses: [] },
    { dialog: "why", title: "Why", parts: [] },
    { chips: "levels", items: TOPICS, total: 5, presses: [] },
    { fab: "Add a question", press: "content/5/do", hidden: true }
  ];
  assert.deepEqual(phoneView(parts, `:root { background-image: ${PAW(0.05)} }`), {
    width: "390 px, top to bottom",
    parts: [
      'select "Topics": All, one line with the platform\'s ▾, its menu ticking several of 23',
      'text "Which drug reverses an opioid overdose?"',
      "list of 4: Naloxone, Atropine, Adrenaline, Ketamine",
      "5 chips: Topic 1, Topic 2, Topic 3, Topic 4, Topic 5"
    ],
    behind: "a pattern at 5% strength (6% at most)"
  });
});

test("chips past 6 are told as the select a phone draws, and a strong pattern as over the most", () => {
  const seven = Array.from({ length: 7 }, (_unused, index) => ({ id: String(index + 1), label: `Topic ${index + 1}`, selected: index === 2 }));
  assert.deepEqual(phoneView([{ chips: "topics", items: seven.slice(0, 5), total: 7, presses: [] }], `:root { background-image: ${PAW(0.12)} }`), {
    width: "390 px, top to bottom",
    parts: ["select: Topic 3, one line with the platform's ▾, its menu of 7 (chips past 6 are drawn as a select)"],
    behind: "a pattern at 12% strength (6% at most): the save check refuses it"
  });
  assert.equal(phoneView([], "").behind, "nothing");
});
