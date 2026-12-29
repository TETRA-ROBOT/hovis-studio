// Dev launcher. The npm Electron binary has no AppArmor profile, so Ubuntu 24.04 blocks its
// sandbox; the installed .deb ships a profile and keeps the sandbox. Page content is local-only,
// context-isolated and CSP-locked either way.
const { spawn } = require('node:child_process');
const path = require('node:path');
const electron = require('electron');

const args = ['.', ...process.argv.slice(2)];
if (process.platform === 'linux') args.push('--no-sandbox');
const child = spawn(electron, args, { cwd: path.join(__dirname, '..'), stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
