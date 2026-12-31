// @ts-check
'use strict';
/**
 * Puts everything the Android version shows into one folder: node scripts/android-bundle.js <folder>
 *
 *   index.html, css, js ...   the page as it is, only told to load studio-android.js first
 *   studio-android.js         src/android/boot.js and every module it needs (main/, core/, sim/, yaml), each in
 *                             a function of its own, with small stand-ins for Node's modules
 *   studio-files.js           what the services read from disk: robots, kits, sample dances
 *
 * android/app/build.gradle.kts runs this before every build. No bundler is needed: the modules are plain CommonJS.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const ENTRY = 'src/android/boot.js';
/** What Node or npm would give, and what takes its place on a phone. */
const STAND_INS = {
  electron: 'src/android/electron.js',
  'node:path': 'src/android/node/path.js',
  'node:events': 'src/android/node/events.js',
  'node:fs': 'src/android/node/fs.js',
  'node:fs/promises': 'src/android/node/fs-promises.js',
  buffer: 'src/android/buffer.js',
  'node:buffer': 'src/android/buffer.js',
  process: 'src/android/node/process.js',
};
const REPLACED = { 'src/sim/rosbridge-server.js': 'src/android/rosbridge-local.js' };
/** Never reached on a phone: the updater of the desktop app, and serialport, whose class comes from serial-port.js. */
const LEFT_OUT = ['src/main/updater.js', 'serialport'];
/** Read with node:fs while the app runs. */
const DATA = ['src/robots', 'src/kits', 'src/motions'];
/** What the page itself loads. */
const PAGE = [
  { dir: 'src/renderer', keep: () => true },
  { dir: 'src/core', keep: (/** @type {string} */ f) => f.endsWith('.js') },
  { dir: 'src/robots', keep: (/** @type {string} */ f) => /\.(json|yaml|stl)$/.test(f) },
  { dir: 'node_modules/blockly', keep: (/** @type {string} */ f) => /^(\w+_compressed\.js|msg\/(ko|en)\.js|media\/[\w.-]+|LICENSE)$/.test(f) },
  { dir: 'node_modules/three', keep: (/** @type {string} */ f) => /^(build\/three\.(module|core)(\.min)?\.js|LICENSE)$/.test(f) },
];

/** @param {string} dir @returns {string[]} files below it, as "a/b.js" */
const filesIn = (dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile()).map((e) => path.relative(path.join(ROOT, dir), path.join(e.parentPath, e.name)).split(path.sep).join('/')).sort();

const exists = (/** @type {string} */ file) => fs.existsSync(path.join(ROOT, file)) && fs.statSync(path.join(ROOT, file)).isFile();

/** @param {string} name as in require('…') @param {string} from the file that asks @returns {string | null} null = left out */
function resolve(name, from) {
  if (Object.hasOwn(STAND_INS, name)) return STAND_INS[/** @type {keyof typeof STAND_INS} */ (name)];
  if (LEFT_OUT.includes(name)) return null;
  if (name === 'yaml') return 'node_modules/yaml/dist/index.js';
  if (!name.startsWith('.')) throw new Error(`${from} needs ${name}, which the Android version does not have`);
  const base = path.posix.join(path.posix.dirname(from), name);
  const file = [base, `${base}.js`, `${base}/index.js`].find(exists);
  if (!file) throw new Error(`${from}: ${name} not found`);
  if (LEFT_OUT.includes(file)) return null;
  return from === REPLACED['src/sim/rosbridge-server.js'] ? file : /** @type {any} */ (REPLACED)[file] ?? file;
}

/** What Node gives every module. The two stand-ins that make Buffer and process cannot get them. */
const GIVEN = ['module', 'exports', 'require', '__filename', '__dirname', 'Buffer', 'process'];
const isGiven = (/** @type {string} */ file) => file === STAND_INS.buffer || file === STAND_INS.process;

/** @param {{ allowMissing?: string[] }} [options] allowMissing: packages that may be absent (tests without node_modules) */
function bundle({ allowMissing = [] } = {}) {
  /** @type {Map<string, { code: string, names: Record<string, string | null> }>} */
  const modules = new Map();
  const queue = [ENTRY, STAND_INS.buffer, STAND_INS.process]; // the last two are given to every module
  while (queue.length) {
    const file = /** @type {string} */ (queue.pop());
    if (modules.has(file)) continue;
    const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
    /** @type {Record<string, string | null>} */
    const names = {};
    for (const [, name] of code.replace(/^\s*(\/\/|\*|\/\*).*$/gm, '').matchAll(/\brequire\('([^']+)'\)/g)) {
      const found = allowMissing.includes(name) ? null : resolve(name, file);
      names[name] = found;
      if (found) queue.push(found);
    }
    modules.set(file, { code, names });
  }
  const parts = [...modules].sort(([a], [b]) => (a < b ? -1 : 1)).map(([file, { code, names }]) => (
    `define(${JSON.stringify(file)}, ${JSON.stringify(names)}, function (${GIVEN.slice(0, isGiven(file) ? 3 : undefined).join(', ')}) {\n${code}\n});\n`));
  return `(function () {
'use strict';
var defined = {};
var loaded = {};
function define(file, names, run) { defined[file] = { names: names, run: run }; }
function load(file) {
  if (loaded[file]) return loaded[file].exports;
  var module = loaded[file] = { exports: {} };
  var it = defined[file];
  var require = function (name) {
    var target = it.names[name];
    if (!target) throw Object.assign(new Error("Cannot find module '" + name + "'"), { code: 'MODULE_NOT_FOUND' });
    return load(target);
  };
  if (it.run.length === 3) it.run.call(module.exports, module, module.exports, require);
  else {
    it.run.call(module.exports, module, module.exports, require, '/app/' + file, '/app/' + file.replace(/\\/[^/]*$/, ''),
      load(${JSON.stringify(STAND_INS.buffer)}).Buffer, load(${JSON.stringify(STAND_INS.process)}));
  }
  return module.exports;
}
${parts.join('')}load(${JSON.stringify(ENTRY)});
})();
`;
}

/** @returns {string} */
function dataFiles() {
  /** @type {Record<string, string>} */
  const files = {};
  for (const dir of DATA) {
    for (const name of filesIn(dir)) {
      const bytes = fs.readFileSync(path.join(ROOT, dir, name));
      files[`${dir}/${name}`] = /\.(json|yaml)$/.test(name) ? `text:${bytes.toString('utf8')}` : `base64:${bytes.toString('base64')}`;
    }
  }
  return `globalThis.HovisBundleFiles = ${JSON.stringify(files)};\n`;
}

/** The page of the desktop app: same policy, two more scripts, and told about the size of a phone. @param {string} html */
function phonePage(html) {
  const at = html.indexOf('<script');
  if (at < 0) throw new Error('index.html has no script');
  const extra = ['<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<link rel="stylesheet" href="css/phone.css">', '<script src="studio-files.js"></script>', '<script src="studio-android.js"></script>'];
  return `${html.slice(0, at)}${extra.join('\n  ')}\n  ${html.slice(at)}`;
}

/** @param {string} out an empty or old folder; everything in it is replaced */
function build(out) {
  fs.rmSync(out, { recursive: true, force: true });
  for (const { dir, keep } of PAGE) {
    for (const name of filesIn(dir).filter(keep)) {
      const to = path.join(out, dir, name);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(ROOT, dir, name), to);
    }
  }
  const page = path.join(out, 'src', 'renderer');
  fs.writeFileSync(path.join(page, 'index.html'), phonePage(fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8')));
  fs.writeFileSync(path.join(page, 'studio-files.js'), dataFiles());
  fs.writeFileSync(path.join(page, 'studio-android.js'), bundle());
}

if (require.main === module) {
  const out = process.argv[2];
  if (!out) {
    console.error('node scripts/android-bundle.js <folder>');
    process.exit(1);
  }
  build(path.resolve(out));
}

module.exports = { build, bundle, dataFiles, phonePage };
