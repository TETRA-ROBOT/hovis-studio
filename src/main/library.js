// @ts-check
'use strict';
/**
 * Robot models. HOVIS robots come from a DR-SIM folder on this PC (DR-SIM is the free motion tool of
 * HYULIM A-TECH's robot division, formerly Dongbu Robot; its robot files and part meshes are not ours to redistribute, so we read them where
 * the user installed or unpacked it). The built-in virtual kits (src/kits/*.json, see core/kit.js)
 * need nothing installed. Discontinued robots (Eco Plus, Genie, GENIBO) are left out.
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseDhf } = require('../core/dhf');
const { parseDat } = require('../core/dat');
const { kitRobot } = require('../core/kit');

const KIT_DIR = path.join(__dirname, '..', 'kits');

/** Friendly names for DR-SIM's robot files. */
const KNOWN = {
  'humanoid_20.dhf': { name: 'HOVIS Lite 20축', family: 'hovis', order: 1 },
  'humanoid_19.dhf': { name: 'HOVIS Lite 19축', family: 'hovis', order: 2 },
  'humanoid_19_no_head.dhf': { name: 'HOVIS Lite 19축 (머리 없음)', family: 'hovis', order: 3 },
  'humanoid_18.dhf': { name: 'HOVIS Lite 18축', family: 'hovis', order: 4 },
  'humanoid_16.dhf': { name: 'HOVIS Lite 16축', family: 'hovis', order: 5 },
  // Discontinued: not offered any more.
  'humanoid_20_eco.dhf': { name: 'HOVIS Eco Plus 20축', family: 'hovis', order: 6, hidden: true },
  'humanoid_genie.dhf': { name: 'HOVIS Genie', family: 'hovis', order: 7, hidden: true },
  'hovis_Fighter.dhf': { name: 'HOVIS Fighter 17축', family: 'hovis', order: 8 },
  'model_5dof.dhf': { name: '5축 로봇팔', family: 'hovis', order: 20 },
  // DR-SIM's empty 32-axis template, not a robot.
  'default_robot.dhf': { name: 'default_robot', family: 'hovis', order: 99, hidden: true },
};

/**
 * Fighter ships only with DR-SIM 1.5.x (English and Japanese installers). The Korean download named
 * "ver 1.5" holds the 1.4 installer, which has HOVIS Lite but no Fighter.
 */
const FIGHTER = 'hovis_Fighter.dhf';
const FIGHTER_HINT = 'HOVIS Fighter 모델은 DR-SIM 1.5 영문판(1.5.0~1.5.3)에만 들어 있어요. 한국어 "ver 1.5" 설치 파일은 실제로 1.4 라서 Fighter 가 없어요. 영문판을 설치한 다음 📁 DR-SIM 폴더 버튼으로 그 폴더를 골라 주세요.';

/** Places DR-SIM and DR-SIM for Genie install to on Windows. */
function candidateFolders() {
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const out = [];
  for (const root of roots) {
    // Install folders still carry the old company names.
    for (const vendor of ['DST Robot', 'Dongbu Robot', 'DongbuRobot', 'Robobuilder']) {
      for (const app of ['DR-SIM', 'DR-SIM for Genie', 'DR-SIM_GENIE', 'DR-SIM Genie']) out.push(path.join(/** @type {string} */ (root), vendor, app));
    }
  }
  return out;
}

/** @param {string} dir */
function isDrsimFolder(dir) {
  try {
    return fs.existsSync(path.join(dir, 'Robot')) && fs.readdirSync(dir).some((n) => /^\d\d\.dat$/.test(n));
  } catch {
    return false;
  }
}

/** A folder the user picked may be DR-SIM itself or contain it a level or two down (an unpacked MSI). */
function findDrsimFolders(dir, depth = 3) {
  if (isDrsimFolder(dir)) return [dir];
  if (depth === 0) return [];
  let names = [];
  try {
    names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
  return names.flatMap((n) => findDrsimFolders(path.join(dir, n), depth - 1));
}

/** @param {string[]} folders */
function listRobots(folders) {
  /** @type {any[]} */
  const robots = listKits();
  const seen = new Set();
  for (const folder of folders) {
    const robotDir = path.join(folder, 'Robot');
    let files = [];
    try {
      files = fs.readdirSync(robotDir).filter((n) => n.toLowerCase().endsWith('.dhf'));
    } catch {
      continue;
    }
    for (const f of files) {
      const known = KNOWN[f];
      if (known?.hidden) continue;
      const key = known?.name || f;
      if (seen.has(key)) continue;
      seen.add(key);
      robots.push({
        id: path.join(robotDir, f), name: known?.name || f.replace(/\.dhf$/i, ''), family: 'hovis',
        source: path.basename(folder), order: known?.order ?? 30,
      });
    }
  }
  // A DR-SIM without Fighter: say where Fighter comes from instead of leaving it out silently.
  const anyHovis = robots.some((r) => r.family === 'hovis');
  if (anyHovis && !seen.has(KNOWN[FIGHTER].name)) {
    robots.push({
      id: `missing:${FIGHTER}`, name: `${KNOWN[FIGHTER].name} (DR-SIM 1.5 영문판 필요)`, family: 'hovis',
      source: '', order: KNOWN[FIGHTER].order, missing: true, hint: FIGHTER_HINT,
    });
  }
  return robots.sort((a, b) => a.order - b.order);
}

/** The built-in virtual kits, from src/kits/*.json. */
function readKits() {
  let files = [];
  try {
    files = fs.readdirSync(KIT_DIR).filter((n) => n.endsWith('.json')).sort();
  } catch {
    return [];
  }
  return files.map((f) => JSON.parse(fs.readFileSync(path.join(KIT_DIR, f), 'utf8')));
}

function listKits() {
  return readKits().map((k) => ({
    id: `kit:${k.id}`, name: k.name.ko, names: k.name, family: 'kit', source: '내장 가상 로봇', dof: k.dof, order: 100 + (k.order ?? k.dof),
  }));
}

/** @param {string} id path of a .dhf, or kit:<id> */
function loadRobot(id) {
  if (id.startsWith('kit:')) {
    const spec = readKits().find((k) => `kit:${k.id}` === id);
    if (!spec) throw new Error('unknown robot');
    return kitRobot(spec);
  }
  const dhf = parseDhf(fs.readFileSync(id));
  const folder = path.dirname(path.dirname(id));
  /** @type {Record<number, { positions: Float32Array, normals: Float32Array, color: number[] }[]>} */
  const meshes = {};
  for (const p of dhf.parts) {
    if (p.model < 4096 || meshes[p.model - 4096]) continue;
    const n = p.model - 4096;
    const file = path.join(folder, `${String(n).padStart(2, '0')}.dat`);
    try {
      meshes[n] = parseDat(fs.readFileSync(file)).map((s) => ({ positions: s.positions, normals: s.normals, color: s.diffuse }));
    } catch {
      meshes[n] = [];
    }
  }
  const known = KNOWN[path.basename(id)];
  return {
    id, name: known?.name || dhf.name, family: 'hovis', motorCount: dhf.motorCount, motors: dhf.motors,
    parts: dhf.parts, meshes, canDownload: !/5dof|default/i.test(id), floor: null,
  };
}

module.exports = { listRobots, listKits, readKits, loadRobot, candidateFolders, isDrsimFolder, findDrsimFolders };
