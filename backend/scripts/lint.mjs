import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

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

const jsFiles = [
  ...collectJsFiles(path.join(rootDir, 'backend')),
  ...collectJsFiles(path.join(rootDir, 'website')),
];

for (const file of jsFiles) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

const jsonFiles = [
  path.join(rootDir, 'metadata.json'),
  path.join(rootDir, 'package.json'),
  path.join(rootDir, 'backend', 'package.json'),
  path.join(rootDir, 'website', 'manifest.json'),
];

for (const jf of jsonFiles) {
  JSON.parse(fs.readFileSync(jf, 'utf8'));
}

console.info(`Lint passed: ${jsFiles.length} JS files and ${jsonFiles.length} JSON manifests verified.`);
