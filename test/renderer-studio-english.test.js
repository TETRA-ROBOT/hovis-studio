'use strict';
// The Studio screens are written in Korean, with the Korean sentence as the key into studio-en.js.
// So nothing breaks when a sentence is new; it just stays Korean in the English app. This finds those.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const RENDERER = path.join(__dirname, '..', 'src', 'renderer');
const read = (name) => fs.readFileSync(path.join(RENDERER, name), 'utf8');
const HANGUL = /[가-힣]/;
const MODULES = ['app', 'build-tab', 'robot-tab', 'calib-tab', 'blocks', 'update', 'fleet-tab'];
/** Not shown to anybody: a pattern that recognises Korean joint names. */
const NOT_TEXT = ['/오른/'];

/** Windows imports a file by its URL only. */
const importPage = (name) => import(pathToFileURL(path.join(RENDERER, 'js', name)).href);
const load = async () => ({ ...(await importPage('tr.js')), ...(await importPage('studio-en.js')) });
const holes = (text) => [...text.matchAll(/\{(\w+)\}|%\d/g)].map((m) => m[0]).sort().join();

/** The body without comments and scripts, as text pieces between tags and as attributes. */
function pageTexts() {
  const body = read('index.html').split('<body>')[1].replace(/<!--[^]*?-->/g, '').replace(/<script[^]*?<\/script>/g, '');
  const plain = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
  const texts = body.split(/<[^>]*>/).map(plain);
  const attributes = [...body.matchAll(/(?:title|placeholder|aria-label)="([^"]*)"/g)].map((m) => plain(m[1]));
  return [...texts, ...attributes].filter((s) => HANGUL.test(s));
}

const withoutComments = (code) => code.replace(/\/\*[^]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1');

test('every Korean text of index.html has English', async () => {
  const { EN, tidy } = await load();
  assert.deepStrictEqual(pageTexts().map(tidy).filter((s) => !EN[s]), []);
});

test('every Korean sentence in the Studio modules goes through tr() and has English', async () => {
  const { EN, tidy } = await load();
  for (const name of MODULES) {
    const code = NOT_TEXT.reduce((s, x) => s.replace(x, ''), withoutComments(read(`js/${name}.js`)));
    const said = [...code.matchAll(/\btr\(\s*'((?:\\.|[^'\\])*)'/g)].map((m) => m[1]);
    assert.deepStrictEqual(said.filter((s) => !EN[tidy(s)]), [], `${name}.js: no English`);
    const rest = code.replace(/\btr\(\s*'(?:\\.|[^'\\])*'/g, '');
    assert.deepStrictEqual(rest.split('\n').filter((line) => HANGUL.test(line)).map((s) => s.trim()), [], `${name}.js: not through tr()`);
  }
});

test('nothing in a module that uses tr() has the same name and hides it', () => {
  const taken = /(?:const|let|var|function)\s+tr\b|[({,]\s*tr\s*(?:,[^()]*)?\)\s*=>|\btr\s*=>/;
  for (const name of MODULES) {
    const lines = withoutComments(read(`js/${name}.js`)).split('\n').filter((line) => !/^import /.test(line) && taken.test(line));
    assert.deepStrictEqual(lines.map((l) => l.trim()), [], `${name}.js`);
  }
});

test('Korean and English have the same holes, and no English text is Korean', async () => {
  const { EN } = await load();
  for (const [ko, en] of Object.entries(EN)) {
    assert.strictEqual(holes(en), holes(ko), ko);
    assert.ok(!HANGUL.test(en), en);
  }
});

test('no dead translations: every entry is a text of the page, a module or the main process', async () => {
  const { EN, tidy } = await load();
  const page = new Set(pageTexts().map(tidy));
  const code = tidy([...MODULES.map((name) => read(`js/${name}.js`)),
    ...['main/library', 'main/updater', 'main/studio-service', 'android/host'].map((name) => read(`../${name}.js`))].join('\n'));
  const dead = Object.keys(EN).filter((ko) => !page.has(ko) && !code.includes(`'${ko}'`) && !/축/.test(ko));
  assert.deepStrictEqual(dead, []);
});

test('tr() picks the language, fills the holes, and answers with numbers are translated too', async () => {
  const { tr, trReply, pickText } = await load();
  const { setLanguage } = await importPage('common/i18n.js');
  assert.strictEqual(tr('{n}번 프레임에 저장했어요.', { n: 3 }), '3번 프레임에 저장했어요.');
  setLanguage('en');
  try {
    assert.strictEqual(tr('{n}번 프레임에 저장했어요.', { n: 3 }), 'Saved to frame 3.');
    assert.strictEqual(tr('아직 번역이 없는 말'), '아직 번역이 없는 말');
    assert.strictEqual(trReply('서보 19/20개를 읽었어요.'), 'Read 19 of 20 servos.');
    assert.strictEqual(trReply('🎯 서보 3개의 영점을 맞췄어요. 1개는 못 했어요.'), '🎯 Corrected the zero of 3 servos. 1 did not work.');
    assert.strictEqual(trReply('7번 서보가 대답하지 않아요.'), 'Servo 7 does not answer.');
    assert.strictEqual(pickText({ ko: '풍차', en: 'Windmill' }), 'Windmill');
  } finally {
    setLanguage('ko');
  }
});
