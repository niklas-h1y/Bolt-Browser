'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const sourceDir = path.join(root, 'boltai');
const buildDir = path.join(sourceDir, 'build');
const objectDir = path.join(buildDir, 'obj');
const sources = [
  'runner.c', 'engine.c', 'memory.c', 'attention.c', 'transformer.c',
  'model_config.c', 'tokenizer.c', 'safetensors.c', 'generation_config.c',
  'sampling.c', 'model_index.c', 'model_loader.c', 'model_runtime.c'
];

fs.mkdirSync(objectDir, { recursive: true });
const windows = process.platform === 'win32';
const output = path.join(buildDir, windows ? 'boltai-runner.exe' : 'boltai-runner');
const absoluteSources = sources.map(name => path.join(sourceDir, name));
let command;
let args;

if (windows) {
  command = process.env.CC || 'cl.exe';
  args = [
    '/nologo', '/O2', '/std:c11', '/W4', '/WX', '/TC',
    '/D_CRT_SECURE_NO_WARNINGS',
    '/Fo' + objectDir + path.sep,
    '/Fe' + output,
    ...absoluteSources
  ];
} else {
  command = process.env.CC || 'cc';
  args = [
    '-O3', '-std=c11', '-Wall', '-Wextra', '-Wpedantic', '-Werror',
    ...absoluteSources, '-lm', '-o', output
  ];
}

const result = spawnSync(command, args, {
  cwd: sourceDir,
  stdio: 'inherit',
  windowsHide: true
});
if (result.error) {
  console.error('Could not start native compiler:', result.error.message);
  process.exit(1);
}
if (result.status !== 0) process.exit(result.status || 1);
if (!fs.existsSync(output)) {
  console.error('Native compiler completed without producing the runner.');
  process.exit(1);
}
console.log('Built native BoltAI runner:', output);
