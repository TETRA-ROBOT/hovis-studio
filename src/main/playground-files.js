// @ts-check
'use strict';
/**
 * The page's preferences and the playground's motion files. Motions stay in the folder of the old
 * standalone app (Documents/HerkuleX Playground), so dances made there keep showing up.
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const { validateMotion } = require('../core/servo/motion');

const METHODS = ['loadSettings', 'saveSettings', 'saveMotion', 'openMotion', 'saveText'];
const SAMPLES = path.join(__dirname, '..', 'motions');
const MOTION_FILES = [{ name: 'Motion', extensions: ['json'] }];

/** File names stay portable: Windows forbids <>:"/\|?* in names. */
const safeFileName = (name) => String(name || 'my motion').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'motion';

class PlaygroundFiles {
  /** @param {{ host: import('./host').Host, settings: import('./settings').SettingsStore }} parts */
  constructor({ host, settings }) {
    this.host = host;
    this.settings = settings;
  }

  /** @returns {Record<string, any>} */
  loadSettings() {
    return this.settings.get('prefs', {});
  }

  /** @param {Record<string, any>} prefs all of them */
  saveSettings(prefs) {
    if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) throw Object.assign(new Error('not a set of preferences'), { code: 'bad_settings' });
    this.settings.set('prefs', prefs);
    return true;
  }

  async motionsDir() {
    const dir = path.join(this.host.paths.documents, 'HerkuleX Playground');
    await fs.mkdir(dir, { recursive: true });
    return dir;
  }

  /** @param {any} motion @returns {Promise<string | null>} the file's name, null when cancelled */
  async saveMotion(motion) {
    const clean = validateMotion(motion);
    return this.save(`${safeFileName(motion.name)}.json`, MOTION_FILES, JSON.stringify(clean, null, 2));
  }

  async openMotion() {
    const dir = await this.motionsDir();
    await seedSamples(dir);
    const [file] = await this.host.openFiles({ defaultPath: dir, filters: MOTION_FILES });
    if (!file) return null;
    return validateMotion(JSON.parse(await fs.readFile(file, 'utf8')));
  }

  /** Saves a log (packet console, check-up CSV) wherever the user picks. @param {string} defaultName @param {string} text */
  async saveText(defaultName, text) {
    const name = safeFileName(defaultName);
    const ext = path.extname(name).slice(1) || 'txt';
    return this.save(name, [{ name: ext.toUpperCase(), extensions: [ext] }], String(text ?? ''));
  }

  /** @param {string} name @param {import('./host').FileFilter[]} filters @param {string} text */
  async save(name, filters, text) {
    const file = await this.host.saveFile({ defaultPath: path.join(await this.motionsDir(), name), filters });
    if (!file) return null;
    await fs.writeFile(file, text, 'utf8');
    return path.basename(file);
  }
}

/**
 * First visit: copies the bundled sample motions so the Open dialog isn't empty.
 * Read and written rather than copyFile: in the installed app they are inside app.asar.
 * @param {string} dir
 */
async function seedSamples(dir) {
  if ((await fs.readdir(dir)).some((f) => f.endsWith('.json'))) return;
  for (const file of (await fs.readdir(SAMPLES).catch(() => [])).filter((f) => f.endsWith('.json'))) {
    await fs.readFile(path.join(SAMPLES, file)).then((data) => fs.writeFile(path.join(dir, file), data)).catch(() => undefined);
  }
}

module.exports = { PlaygroundFiles, METHODS };
