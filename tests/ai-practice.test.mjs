// Browser port of PsiDE/ide/test/ai-practice.test.mjs.
import { assert, suite } from "./spec.mjs";
const test = suite("Practice workspace");
import { makePrompt, propose } from "../ui/ai-core.mjs";
import { practiceReply } from "../ui/ai-practice.mjs";

const encode = (s) => new TextEncoder().encode(s);
const text = (files, path) => new TextDecoder().decode(files.get(path));
const label = "src/main.tsx",
  style = "src/style.css",
  theme = "ui/style.css";
// Keep these excerpts in memory so the simulator needs no project access.
const files = new Map([
  [label, encode("<small>Print studio</small>\n<span>Offline demo</span>")],
  [
    style,
    encode(
      "button {\n  border: 1px solid #17352f;\n  color: white;\n  background: #17352f;\n}\n",
    ),
  ],
  [
    theme,
    encode(
      ":root {\n    --ink: #151d3b;\n    --blue: #2045e8;\n}\nbutton { background: var(--blue); }",
    ),
  ],
  ["test/ui.json", encode("protected")],
]);
function run(task, scope, project = files, history = []) {
  const selection = new Set(scope);
  const prompt = makePrompt(project, selection, task, history);
  const answer = practiceReply(prompt);
  assert.equal(practiceReply(prompt), answer);
  return propose(project, selection, answer);
}

test("practice stages an exact One Seat workshop label and leaves other files intact", () => {
  const { draft, edits } = run('Replace "Print studio" with "Open studio"', [
    label,
    style,
  ]);
  assert.equal(edits.length, 1);
  assert.match(text(draft, label), /<small>Open studio<\/small>/);
  assert.match(text(files, label), /<small>Print studio<\/small>/);
  assert.equal(draft.get("test/ui.json"), files.get("test/ui.json"));
  assert.equal(draft.get(style), files.get(style));
  assert.equal(
    run("Rename “Open studio” to “Community studio”", [label], draft).edits.length,
    1,
  );
});
test("practice can adjust Print studio and Tickets colors without global replacement", () => {
  const task = "Set the primary color to #1467de.";
  const one = text(run(task, [style]).draft, style);
  assert.match(one, /border: 1px solid #17352f/);
  assert.match(one, /background: #1467de/);
  const tickets = run(task, [theme]).draft;
  assert.match(text(tickets, theme), /--blue: #1467de/);
  assert.match(text(tickets, theme), /background: var\(--blue\)/);
  assert.deepEqual(run(task, [theme], tickets).edits, []);
  assert.deepEqual(run(task, [theme, style]).edits, []);
});
test("focus practice uses the sample edit once", () => {
  const task = "Add a keyboard focus ring to buttons and links.";
  const { draft } = run(task, [style]);
  assert.match(text(draft, style), /:is\(button, a\):focus-visible/);
  assert.deepEqual(run(task, [style], draft).edits, []);
  assert.deepEqual(run(task, [label]).edits, []);
});
test("practice requires an explicit current task and refuses ambiguous or unsafe changes", () => {
  const history = [{ role: "user", text: "Add a keyboard focus ring" }];
  const result = run(
    "What commands are there?",
    [label, style],
    files,
    history,
  );
  assert.match(result.message, /Offline practice/);
  assert.deepEqual(result.edits, []);
  for (const task of [
    'Replace "Print studio" with "<script>"',
    'Replace "studio" with "room"',
    'Replace "Unknown" with "Hello"',
    'Replace "Print studio" with "Print studio"',
    "Set the primary color to #fff and deploy",
    "Do not add a keyboard focus ring",
  ])
    assert.deepEqual(run(task, [label, style]).edits, []);
  const twice = new Map(files).set(
    label,
    encode("<small>Print studio</small><i>Print studio</i>"),
  );
  assert.deepEqual(
    run('Change "Print studio" to "Community studio"', [label], twice).edits,
    [],
  );
  assert.deepEqual(JSON.parse(practiceReply("bad prompt")).edits, []);
});
