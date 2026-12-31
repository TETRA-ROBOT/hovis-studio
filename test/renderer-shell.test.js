'use strict';
// The page around the areas: words in both languages, and styles that stay in their own area.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PAGE = path.join(__dirname, '..', 'src', 'renderer');
const read = (file) => fs.readFileSync(path.join(PAGE, file), 'utf8');
const OWN = ['main', 'shell', 'home', 'bridge', 'app', 'remote-tab', 'robots/joints-tab', 'robots/robot-view'].map((name) => `js/${name}.js`);
const holes = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('shell, home and joint control say everything in both languages', async () => {
  const { ko, en } = await import('../src/renderer/js/words.js');
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ko).sort());
  for (const key of Object.keys(ko)) {
    assert.deepEqual(holes(en[key]), holes(ko[key]), `${key} fills in the same things`);
    assert.ok(ko[key].trim() && en[key].trim(), key);
    assert.doesNotMatch(en[key], /[가-힣]/, `${key} is in English`);
  }
});

test('every word the screens ask for exists', async () => {
  await import('../src/renderer/js/words.js');
  const { WORDS } = await import('../src/renderer/js/common/i18n.js');
  const { STEPS } = await import('../src/renderer/js/home.js');
  const asked = new Set(OWN.flatMap((file) => [...read(file).matchAll(/\bt\('([\w.]+)'/g)].map((m) => m[1])));
  assert.ok(asked.size > 80, `${asked.size} words found`);
  const shell = read('js/shell.js');
  const tabs = [...shell.matchAll(/\['(\w+)', '[^\x20-\x7f]+'\]/g)].map((m) => m[1]);
  assert.deepEqual(tabs, ['build', 'motion', 'blocks', 'robot', 'calib', 'joints', 'fleet', 'remote']);
  for (const tab of tabs) for (const kind of ['tab', 'coach']) asked.add(`${kind}.${tab}`);
  for (const s of STEPS) for (const kind of ['', '.d']) asked.add(`home.step.${s.name}${kind}`);
  for (const area of ['home', 'play', 'studio', 'robot']) asked.add(`area.${area}`);
  for (const key of asked) assert.ok(WORDS.ko[key] && WORDS.en[key], `missing word: ${key}`);
});

/** Selectors at the top level of a style sheet (what is inside { } is skipped). */
function topSelectors(css) {
  const out = [];
  let depth = 0;
  let start = 0;
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '{') { if (depth === 0) out.push(text.slice(start, i).trim()); depth += 1; }
    if (text[i] === '}') { depth -= 1; if (depth === 0) start = i + 1; }
  }
  assert.equal(depth, 0, 'every { is closed');
  return out;
}

test('the styles of an area cannot reach the others', () => {
  const allowed = { 'css/studio.css': /^\.studio$/, 'css/robots.css': /^(\.studio|#overlay \.bridge-robot.*|@media .*)$/, 'css/home.css': /^(\.home|@media .*|@keyframes home-\w+)$/ };
  for (const [file, ok] of Object.entries(allowed)) {
    for (const selector of topSelectors(read(file))) assert.match(selector, ok, `${file}: ${selector}`);
  }
});

test('the page only loads what is there, with plain relative addresses', () => {
  const html = read('index.html');
  const files = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(files.length >= 14);
  for (const file of files) assert.ok(fs.existsSync(path.join(PAGE, file)), `${file} exists`);
  assert.match(html, /Content-Security-Policy/);
  assert.doesNotMatch(html, /unsafe-eval|<script>|onclick=/);
});

test('every element the scripts look up by id is on the page or made by a script', () => {
  const html = read('index.html');
  const scripts = fs.readdirSync(path.join(PAGE, 'js')).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`).concat('js/robots/joints-tab.js');
  const source = scripts.map(read).join('\n');
  const made = new Set([...source.matchAll(/id: '([\w-]+)'/g)].map((m) => m[1]));
  for (const [, id] of source.matchAll(/\$\('([\w-]+)'\)/g)) {
    assert.ok(html.includes(`id="${id}"`) || made.has(id), `#${id}`);
  }
});
