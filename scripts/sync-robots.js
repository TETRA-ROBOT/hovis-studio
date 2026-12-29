// @ts-check
'use strict';
/**
 * Brings the robot definitions of the hovis_buddy repository into the app (src/robots).
 *
 *   npm run robots:sync                       from ../hovis_buddy/robots
 *   node scripts/sync-robots.js <folder>      from somewhere else
 *   node scripts/sync-robots.js --check       changes nothing; exit code 1 when something differs
 *
 * Every definition is checked first. One broken robot stops the whole copy, so the app never gets
 * half of a change. src/robots is never edited by hand: SOURCE.json remembers what was copied and
 * test/robot-data.test.js notices when a file no longer matches.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseRobot, checkShape, RobotDefError } = require('../src/core/robot-def');

const APP = path.join(__dirname, '..');
const DEFAULT_FROM = path.join(APP, '..', 'hovis_buddy', 'robots');
const DEFAULT_TO = path.join(APP, 'src', 'robots');
const SOURCE = 'SOURCE.json';
/** Git must not change line ends here, or the sha256 of SOURCE.json no longer fits on Windows. */
const ATTRIBUTES = '.gitattributes';
const ATTRIBUTES_TEXT = '# sync-robots.js가 만들어요. 파일이 한 글자도 바뀌지 않게 해요.\n* -text\n';

/** @typedef {Map<string, Buffer>} Files path with '/' → contents */

/** @param {Buffer | string} data */
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const posix = (/** @type {string} */ p) => p.split(path.sep).join('/');
/** Same order on every computer. @param {string} a @param {string} b */
const byName = (a, b) => (a < b ? -1 : Number(a > b));

/** Every file below a folder. Links are not followed, so a robot folder brings only its own files. @param {string} dir @returns {string[]} */
function walk(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return walk(full, base);
    return e.isFile() ? [posix(path.relative(base, full))] : [];
  }).sort(byName);
}

/** Binary STL: 80 bytes of header, the number of triangles, 50 bytes each. @param {Buffer} data */
const isBinaryStl = (data) => data.length > 84 && data.length === 84 + 50 * data.readUInt32LE(80);

/**
 * Reads and checks one robot folder.
 * @param {string} dir @returns {{ files: Files, problems: string[], ignored: string[] }}
 */
function readRobot(dir) {
  const id = path.basename(dir);
  /** @type {Files} */
  const files = new Map();
  /** @type {string[]} */
  const problems = [];
  const found = walk(dir);
  const read = (/** @type {string} */ name) => {
    const data = fs.readFileSync(path.join(dir, name));
    files.set(`${id}/${name}`, data);
    return data;
  };
  if (!found.includes('robot.yaml')) return { files, problems: [`${id}: robot.yaml이 없어요.`], ignored: [] };

  let def;
  try {
    def = parseRobot(read('robot.yaml').toString('utf8'));
  } catch (err) {
    if (!(err instanceof RobotDefError)) throw err;
    return { files, problems: err.problems.map((p) => `${id}/robot.yaml: ${p.line ? `${p.line}번째 줄: ` : ''}${p.message}`), ignored: [] };
  }
  if (def.id !== id) problems.push(`${id}/robot.yaml: 폴더 이름(${id})과 로봇 id(${def.id})가 달라요. 같게 해 주세요.`);

  const used = new Set();
  if (found.includes('shape.json')) {
    let shape;
    try {
      shape = JSON.parse(read('shape.json').toString('utf8'));
    } catch (err) {
      problems.push(`${id}/shape.json: JSON으로 읽을 수 없어요 (${/** @type {Error} */ (err).message}).`);
    }
    if (shape !== undefined) {
      const wrong = checkShape(def, shape, found);
      problems.push(...wrong.map((p) => `${id}/${p.message}`));
      if (!wrong.length) for (const s of Object.values(shape.links).flat()) if (s.type === 'mesh') used.add(s.file);
    }
    for (const file of used) {
      if (!isBinaryStl(read(file))) problems.push(`${id}/${file}: 바이너리 STL 파일이 아니거나 파일이 잘렸어요.`);
    }
  }
  return { files, problems, ignored: found.filter((f) => !files.has(`${id}/${f}`)).map((f) => `${id}/${f}`) };
}

/**
 * Every robot of a `robots` folder. Empty folders and loose files are not robots.
 * @param {string} from @returns {{ files: Files, problems: string[], ignored: string[], robots: string[] }}
 */
function readRobots(from) {
  /** @type {Files} */
  const files = new Map();
  const problems = [];
  const ignored = [];
  const robots = [];
  for (const e of fs.readdirSync(from, { withFileTypes: true }).sort((a, b) => byName(a.name, b.name))) {
    const dir = path.join(from, e.name);
    if (!e.isDirectory() || e.name.startsWith('.') || !walk(dir).length) continue;
    const robot = readRobot(dir);
    robots.push(e.name);
    robot.files.forEach((data, name) => files.set(name, data));
    problems.push(...robot.problems);
    ignored.push(...robot.ignored);
  }
  if (!robots.length) problems.push(`로봇이 하나도 없어요: ${from}`);
  return { files, problems, ignored, robots };
}

/** The files of src/robots that are copies. @param {string} to @returns {Files} */
function readCopy(to) {
  if (!fs.existsSync(to)) return new Map();
  return new Map(walk(to).filter((f) => f !== SOURCE && f !== ATTRIBUTES).map((f) => [f, fs.readFileSync(path.join(to, f))]));
}

/** What SOURCE.json says: file → sha256. @param {string} to @returns {Map<string, string>} */
function readSource(to) {
  try {
    return new Map(Object.entries(JSON.parse(fs.readFileSync(path.join(to, SOURCE), 'utf8')).files));
  } catch {
    return new Map();
  }
}

/** @param {Files} files @returns {Map<string, string>} */
const hashes = (files) => new Map([...files].map(([name, data]) => [name, sha256(data)]));

/**
 * What has to change to get from `have` to `want`.
 * @param {Map<string, string>} want file → sha256 @param {Map<string, string>} have
 */
function differences(want, have) {
  return [
    ...[...want.keys()].filter((f) => !have.has(f)).map((file) => ({ file, what: 'missing' })),
    ...[...want.keys()].filter((f) => have.has(f) && have.get(f) !== want.get(f)).map((file) => ({ file, what: 'changed' })),
    ...[...have.keys()].filter((f) => !want.has(f)).map((file) => ({ file, what: 'extra' })),
  ].sort((a, b) => byName(a.file, b.file));
}

/** Written next to its place and renamed, so a running app never reads half a file. @param {string} file @param {Buffer | string} data */
function writeFile(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, data);
  fs.renameSync(temp, file);
}

/** Folders that became empty. @param {string} dir */
function removeEmpty(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const sub = path.join(dir, e.name);
    removeEmpty(sub);
    if (!fs.readdirSync(sub).length) fs.rmdirSync(sub);
  }
}

/**
 * @param {{ from?: string, to?: string }} [options]
 * @returns {{ problems: string[], ignored: string[], robots: string[], changes: { file: string, what: string }[] }} problems: nothing was copied
 */
function sync({ from = DEFAULT_FROM, to = DEFAULT_TO } = {}) {
  const { files, problems, ignored, robots } = readRobots(from);
  if (problems.length) return { problems, ignored, robots, changes: [] };
  const want = hashes(files);
  const changes = differences(want, hashes(readCopy(to)));
  for (const { file, what } of changes) {
    if (what === 'extra') fs.rmSync(path.join(to, file));
    else writeFile(path.join(to, file), /** @type {Buffer} */ (files.get(file)));
  }
  if (fs.existsSync(to)) removeEmpty(to);
  writeFile(path.join(to, ATTRIBUTES), ATTRIBUTES_TEXT);
  // Last, so a copy that was cut off in the middle does not look finished.
  writeFile(path.join(to, SOURCE), `${JSON.stringify({
    note: 'scripts/sync-robots.js가 만든 파일이에요. 이 폴더는 손으로 고치지 말고 hovis_buddy/robots를 고친 뒤 npm run robots:sync를 실행해 주세요.',
    // Relative, so nobody's folder names end up in the repository.
    from: posix(path.relative(APP, path.resolve(from))) || '.',
    files: Object.fromEntries([...want].sort((a, b) => byName(a[0], b[0]))),
  }, null, 2)}\n`);
  return { problems: [], ignored, robots, changes };
}

/**
 * Compares without changing anything. Without the hovis_buddy folder (somebody who only has the app)
 * the copies are still compared with SOURCE.json.
 * @param {{ from?: string | null, to?: string }} [options] from null: only SOURCE.json
 * @returns {{ problems: string[], changes: { file: string, what: string }[] }}
 */
function check({ from = DEFAULT_FROM, to = DEFAULT_TO } = {}) {
  const have = hashes(readCopy(to));
  const changes = differences(readSource(to), have).map((c) => ({ ...c, what: `${c.what} (${SOURCE})` }));
  if (from === null) return { problems: [], changes };
  const { files, problems } = readRobots(from);
  return { problems, changes: [...changes, ...differences(hashes(files), have)] };
}

function main(/** @type {string[]} */ args) {
  const unknown = args.filter((a) => a.startsWith('-') && a !== '--check');
  const folders = args.filter((a) => !a.startsWith('-'));
  if (unknown.length || folders.length > 1) {
    console.error('사용법: node scripts/sync-robots.js [--check] [로봇 폴더]');
    return 2;
  }
  const onlyCheck = args.includes('--check');
  const from = folders[0] ? path.resolve(folders[0]) : DEFAULT_FROM;
  const there = fs.existsSync(from) && fs.statSync(from).isDirectory();
  if (!there && (folders[0] || !onlyCheck)) {
    console.error(`로봇 폴더를 찾을 수 없어요: ${from}`);
    return 2;
  }
  const words = /** @type {Record<string, string>} */ ({ missing: '새 파일', changed: '바뀜', extra: '없어짐' });
  const say = (/** @type {string} */ what) => what.replace(/^\w+/, (w) => words[w]);
  if (onlyCheck) {
    if (!there) console.log(`${from} 폴더가 없어서 ${SOURCE}하고만 비교해요.`);
    const { problems, changes } = check({ from: there ? from : null });
    problems.forEach((p) => console.error(`- ${p}`));
    changes.forEach((c) => console.error(`${say(c.what)}: ${c.file}`));
    if (problems.length || changes.length) {
      console.error('앱의 로봇 파일이 원본과 달라요. npm run robots:sync를 실행해 주세요.');
      return 1;
    }
    console.log('앱의 로봇 파일이 원본과 같아요.');
    return 0;
  }
  const { problems, ignored, robots, changes } = sync({ from });
  if (problems.length) {
    problems.forEach((p) => console.error(`- ${p}`));
    console.error(`고칠 곳이 ${problems.length}군데 있어서 아무것도 복사하지 않았어요.`);
    return 1;
  }
  changes.forEach((c) => console.log(`${say(c.what)}: ${c.file}`));
  ignored.forEach((f) => console.log(`쓰지 않는 파일이라 복사하지 않았어요: ${f}`));
  console.log(`로봇 ${robots.length}개 (${robots.join(', ')}): ${changes.length ? `파일 ${changes.length}개를 바꿨어요.` : '바뀐 것이 없어요.'}`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { SOURCE, DEFAULT_FROM, DEFAULT_TO, readRobots, sync, check };
