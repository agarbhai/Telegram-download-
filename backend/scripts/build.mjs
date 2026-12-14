import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');
const backendDir = path.join(rootDir, 'backend');
const websiteDir = path.join(rootDir, 'website');
const distDir = path.join(rootDir, 'dist');

function collectJsFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'temp') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(full));
    } else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) {
      results.push(full);
    }
  }
  return results;
}

const filesToCheck = [...collectJsFiles(backendDir), ...collectJsFiles(websiteDir)];
for (const file of filesToCheck) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

fs.rmSync(distDir, { recursive: true, force: true });
fs.cpSync(websiteDir, distDir, { recursive: true });

console.info(`Built TG Downloader Pro: checked ${filesToCheck.length} JS modules and packaged website -> dist/`);
