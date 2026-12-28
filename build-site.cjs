'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = __dirname;
const dist = path.join(root, 'dist');
const sha = process.env.VERCEL_GIT_COMMIT_SHA ||
  execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();

if (!/^[a-f0-9]{40}$/i.test(sha)) {
  throw new Error('Cannot determine the Git commit for the Bread Lab build.');
}
const build = sha.slice(0, 12);
const source = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function replaceOnce(text, marker, replacement) {
  if (text.split(marker).length !== 2) {
    throw new Error(`Expected exactly one Bread Lab build marker: ${marker}`);
  }
  return text.replace(marker, replacement);
}

const stamped = replaceOnce(
  replaceOnce(source, 'id="app-build">Build local', `id="app-build">Build ${build}`),
  './bake-mode.js?v=local',
  `./bake-mode.js?v=${build}`
);

fs.mkdirSync(dist, { recursive: true });
for (const name of ['supabase-config.js', 'bake-mode.js', 'bake-push.js', 'bake.webmanifest']) {
  fs.copyFileSync(path.join(root, name), path.join(dist, name));
}
fs.writeFileSync(path.join(dist, 'index.html'), stamped, 'utf8');
console.log(`Bread Lab build ${build}`);
