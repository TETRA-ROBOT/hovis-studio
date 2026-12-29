// @ts-check
'use strict';
/**
 * Settings and motion files. Paths come from Electron (userData, documents) so they resolve to
 * ~/.config/... and ~/Documents on Linux and %APPDATA% / Documents on Windows without changes.
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const { app, dialog } = require('electron');
const { validateMotion } = require('../core/servo/motion');

const METHODS = ['loadSettings', 'saveSettings', 'saveMotion', 'openMotion', 'saveText'];
const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');
const motionsDir = () => path.join(app.getPath('documents'), 'HerkuleX Playground');

async function loadSettings() {
  try {
    return JSON.parse(await fs.readFile(settingsPath(), 'utf8'));
  } catch {
    return {};
  }
}

async function saveSettings(_win, settings) {
  await fs.mkdir(path.dirname(settingsPath()), { recursive: true });
  // Write then rename so a crash mid-write never leaves a half-written settings file.
  const temp = `${settingsPath()}.tmp`;
  await fs.writeFile(temp, JSON.stringify(settings, null, 2), 'utf8');
  await fs.rename(temp, settingsPath());
  return true;
}

/** File names stay portable: Windows forbids <>:"/\|?* in names. */
const safeFileName = (name) => String(name || 'my motion').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'motion';

async function saveMotion(win, motion) {
  await fs.mkdir(motionsDir(), { recursive: true });
  const result = await dialog.showSaveDialog(win, {
    defaultPath: path.join(motionsDir(), `${safeFileName(motion?.name)}.json`),
    filters: [{ name: 'Motion', extensions: ['json'] }],
  });
  if (result.canceled || !result.filePath) return null;
  const clean = validateMotion(motion);
  await fs.writeFile(result.filePath, JSON.stringify(clean, null, 2), 'utf8');
  return path.basename(result.filePath);
}

/** First visit: copy the bundled sample motions so the Open dialog isn't empty. */
async function seedSamples() {
  await fs.mkdir(motionsDir(), { recursive: true });
  const existing = (await fs.readdir(motionsDir())).filter((f) => f.endsWith('.json'));
  if (existing.length) return;
  const bundled = path.join(__dirname, '..', '..', 'motions');
  for (const file of (await fs.readdir(bundled).catch(() => [])).filter((f) => f.endsWith('.json'))) {
    await fs.copyFile(path.join(bundled, file), path.join(motionsDir(), file)).catch(() => undefined);
  }
}

async function openMotion(win) {
  await seedSamples();
  const result = await dialog.showOpenDialog(win, {
    defaultPath: motionsDir(),
    properties: ['openFile'],
    filters: [{ name: 'Motion', extensions: ['json'] }],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  return validateMotion(JSON.parse(await fs.readFile(result.filePaths[0], 'utf8')));
}

/** Saves a log (packet console, check-up CSV) wherever the user picks. */
async function saveText(win, defaultName, text) {
  await fs.mkdir(motionsDir(), { recursive: true });
  const name = safeFileName(defaultName);
  const ext = path.extname(name).slice(1) || 'txt';
  const result = await dialog.showSaveDialog(win, {
    defaultPath: path.join(motionsDir(), name),
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
  });
  if (result.canceled || !result.filePath) return null;
  await fs.writeFile(result.filePath, String(text ?? ''), 'utf8');
  return path.basename(result.filePath);
}

module.exports = { METHODS, loadSettings, saveSettings, saveMotion, openMotion, saveText };
