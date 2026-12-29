'use strict';
// The playground area: words in both languages, and a style sheet that only reaches the playground.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PAGE = path.join(__dirname, '..', 'src', 'renderer');
const read = (file) => fs.readFileSync(path.join(PAGE, file), 'utf8');
const MODULES = ['js/common', 'js/playground'].flatMap((dir) => fs.readdirSync(path.join(PAGE, dir), { recursive: true })
  .map(String).filter((file) => file.endsWith('.js')).map((file) => [path.join(dir, file), read(path.join(dir, file))]));
const holes = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const css = read('css/playground.css').replace(/\/\*[\s\S]*?\*\//g, '');

/** Every class that had a rule in the stylesheets of HerkuleX Playground 1.x. */
const OLD_CLASSES = new Set(`
  actions active aging-grid art art-accent art-adapter art-axis art-battery art-box art-callout art-error
  art-flow art-horn art-hub art-limit art-move art-muted art-on-dark art-pin art-pipe art-screen art-strong
  art-tank art-text art-tiny art-volt art-water art-wire art-wrap avatar bad badge baud-group baud-label big
  brand btn btn-big btn-danger btn-primary btn-round btn-small btn-snap btn-stop builder-inputs byte bytes
  calc-emoji calc-inputs calc-out calc-row callout camera-flash card-grid card-head card-hint card-title
  care-card care-emoji care-grid center chart chart-canvas chart-toggles charts check checksum choice
  choice-emoji choice-real choice-row choice-sim color-dot color-row compact conn-dot conn-pill connect
  connect-title console-card console-log current danger dial dial-horn dial-knob dial-label dial-tick dial-track
  dial-value dial-wrap disabled empty f-cmd f-cs f-data f-header f-id f-size facts field film flag flag-box
  flag-row frame frame-actions frame-colors frame-num frame-pose frame-seconds frame-time friend-bubble
  friend-emoji friends gain-grid go grow grownup grownup-body health health-mood hero hexdump hint-bar horn-body
  horn-hole horn-hub icon-btn info inline inline-field keep lab lab-columns lab-main lab-nav lab-panel
  lab-picker lab-toolbar learn learn-card learn-code learn-head learn-lesson learn-link learn-list learn-nav
  learn-source learn-steps learn-table learn-table-wrap left legend legend-item letter letter-emoji letter-part
  link-btn major mascot mascot-antenna mascot-bulb mascot-ears mascot-eye mascot-eyes mascot-head mascot-large
  mascot-mouth mascot-tiny meter meter-bar meter-fill meter-icon meter-value meters mini-gauge mini-hub
  mini-needle mini-ring modal modal-actions modal-backdrop modal-body modal-emoji mono mood motion-bar
  motion-btn motion-emoji motion-id motion-name motion-title muted name-input narrow need need-emoji need-grid
  num-input offline offline-cover ok ok-text on packet-hex packet-out packet-say panel panel-head pick
  pick-emoji picker pin-dot pkt playbar playing port port-chip port-emoji port-list pos-col pose-row problems
  progress progress-fill quick-row radar radar-dot radar-sweep radar-wrap readout reg-input reg-table reg-wrap
  relaxed ro rx scan-status screen section-title seg seg-row select send-row serial-panel servo-card setting-row
  settings sick sim small speech speed speed-row stats step-num stepper strong switch switch-knob tab tab-emoji
  tabs teach text-input tiny tips toast toast-emoji toast-error toast-ok toast-out toast-warn toggle toolbar
  toolbar-group topbar topbar-right two-col tx verdict volt warn wheel-mode wheel-row wheel-slider wide
`.trim().split(/\s+/));

// ─── words ───────────────────────────────────────────────────
test('Korean and English have the same words with the same holes', async () => {
  const { WORDS: { ko, en } } = await import('../src/renderer/js/common/i18n.js');
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ko).sort());
  for (const key of Object.keys(ko)) {
    assert.deepEqual(holes(en[key]), holes(ko[key]), `${key} fills in the same things`);
    assert.ok(ko[key].trim() && en[key].trim(), key);
    assert.doesNotMatch(en[key], /[가-힣]/, `${key} is in English`);
  }
});

test('every word the screens ask for exists', async () => {
  const { WORDS } = await import('../src/renderer/js/common/i18n.js');
  const keys = Object.keys(WORDS.ko);
  const missing = [];
  let asked = 0;
  for (const [file, source] of MODULES) {
    // whole keys, also the ones handed on in lists: t('a.b'), intro('a.b'), ['a.b', 'a.c']
    for (const [, key] of source.matchAll(/'((?:nav|common|connect|scan|play|motion|card|color|problem|teach|care|settings|lab|learn|reg|err)\.[\w.]+)'/g)) {
      asked += 1;
      if (!WORDS.ko[key] || !WORDS.en[key]) missing.push(`${file}: ${key}`);
    }
    for (const [, key] of source.matchAll(/\bt\('([^']+)'/g)) if (!WORDS.ko[key]) missing.push(`${file}: t('${key}')`);
    // keys made on the spot, t(`lab.${name}`): at least one word begins (and ends) like that
    for (const [, before, after] of source.matchAll(/\bt\(`([\w.]+)\$\{[^}]+\}([\w.]*)`/g)) {
      asked += 1;
      if (!keys.some((key) => key.startsWith(before) && key.endsWith(after))) missing.push(`${file}: t(\`${before}…${after}\`)`);
    }
  }
  assert.ok(asked > 200, `${asked} words found`);
  assert.deepEqual([...new Set(missing)], []);
});

test('an error says who has the cable, and keeps the detail when nobody has a sentence for it', async () => {
  const { errorText, setLanguage } = await import('../src/renderer/js/common/i18n.js');
  const of = (code, message = code, info = undefined) => Object.assign(new Error(message), { code, info });
  for (const [lang, studio] of [['ko', /스튜디오/], ['en', /Studio/]]) {
    setLanguage(lang);
    assert.match(errorText({ code: 'port_taken' }), studio);
    assert.match(errorText(of('busy', 'busy', { owner: 'studio' })), studio);
    assert.doesNotMatch(errorText(of('busy')), studio, 'without an owner another program has the port');
    assert.match(errorText(of('port_in_use', 'x', { path: 'COM3', owner: 'studio' })), studio);
    assert.match(errorText(of('EWHAT', 'the gears are stuck')), /the gears are stuck/);
    assert.match(errorText(of('unknown', 'the gears are stuck')), /the gears are stuck/);
    assert.match(errorText({ code: 'error', detail: 'the gears are stuck' }), /the gears are stuck/);
    assert.match(errorText('the gears are stuck'), /the gears are stuck/);
    assert.match(errorText(of('EWHAT', '')), /EWHAT/);
    assert.equal(errorText('unplugged'), errorText({ code: 'unplugged' }));
    for (const nothing of [undefined, null, {}, new Error('')]) assert.match(errorText(nothing), /unknown/);
  }
  setLanguage('ko');
});

// ─── styles ──────────────────────────────────────────────────
/** Splits a style sheet into the blocks at its top level. @returns {{ selector: string, body: string }[]} */
function blocks(text) {
  const out = [];
  let depth = 0;
  let start = 0;
  let open = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '{') { if (depth === 0) open = i; depth += 1; }
    if (text[i] === '}') {
      depth -= 1;
      assert.ok(depth >= 0, 'no } too many');
      if (depth === 0) { out.push({ selector: text.slice(start, open).trim(), body: text.slice(open + 1, i) }); start = i + 1; }
    }
  }
  assert.equal(depth, 0, 'every { is closed');
  assert.equal(text.slice(start).trim(), '');
  return out;
}

test('every rule of the playground is inside .pg', () => {
  for (const { selector } of blocks(css)) assert.match(selector, /^(\.pg|@keyframes pg-[\w-]+)$/, selector);
  const inside = blocks(css).filter((b) => b.selector === '.pg').map((b) => b.body).join('\n');
  assert.doesNotMatch(inside, /:root|@keyframes|(^|[\s,{}])(html|body)\s*[,{]/, 'what belongs to the whole page stays out');
  assert.doesNotMatch(css, /100vh|position: sticky; top: 0; z-index/, 'the area is smaller than the window');
});

test('every animation that is used exists, and has a name of its own', () => {
  const made = [...css.matchAll(/@keyframes ([\w-]+)/g)].map((m) => m[1]);
  const used = [...css.matchAll(/animation(?:-name)?:\s*([\w-]+)/g)].map((m) => m[1]).filter((name) => name !== 'none');
  assert.ok(used.length > 8);
  assert.equal(new Set(made).size, made.length);
  for (const name of used) assert.ok(made.includes(name), name);
  for (const name of made) assert.ok(used.includes(name), `${name} is not used any more`);
});

test('every class of the screens that had a style still has one', () => {
  const styled = new Set([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]));
  const words = new Set(MODULES.flatMap(([, source]) => source.match(/[a-zA-Z][\w-]*/g)));
  const used = [...OLD_CLASSES].filter((name) => words.has(name));
  assert.ok(used.length > 200, `${used.length} classes`);
  // the frame around the areas draws these now
  const shell = new Set(['brand', 'sim', 'tab', 'tabs', 'topbar']);
  assert.deepEqual(used.filter((name) => !styled.has(name) && !shell.has(name)), []);
});

test('no style is left over from the old top bar', () => {
  const words = new Set(MODULES.flatMap(([, source]) => source.match(/[a-zA-Z][\w-]*/g)));
  const madeUp = /^(f|mascot|btn|toast|art|dot)-/; // `toast-${kind}`
  const unused = [...new Set([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]))].filter((name) => !words.has(name) && !madeUp.test(name) && name !== 'pg');
  assert.deepEqual(unused, []);
});
