'use strict';

// Launch the real Electron app under a temporary profile and verify that its
// BrowserWindow renderer registers with Chromium's remote debugging endpoint.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const electronPath = require('electron');
if (typeof electronPath !== 'string' || !fs.existsSync(electronPath)) {
  throw new Error('Electron executable was not installed by npm.');
}

function reservePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const port = await reservePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bolt-runtime-smoke-'));
  const child = spawn(electronPath, [
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '.'
  ], {
    cwd: process.cwd(),
    env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1', BOLTAI_SKIP_SETUP: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let output = '';
  const capture = chunk => { output = (output + chunk.toString()).slice(-12000); };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);

  const started = Date.now();
  let success = false;
  try {
    while (Date.now() - started < 60000) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`Electron exited before a window became available (code=${child.exitCode}, signal=${child.signalCode}).\n${output}`);
      }
      try {
        const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) });
        if (response.ok) {
          const targets = await response.json();
          const page = targets.find(target =>
            target.type === 'page' &&
            typeof target.url === 'string' &&
            (target.url.startsWith('file://') || target.url.startsWith('http://') || target.url.startsWith('https://'))
          );
          if (page) {
            console.log(`Electron runtime launch passed: ${page.url}`);
            success = true;
            break;
          }
        }
      } catch (_) {
        // Electron may need a few seconds to initialize Chromium and its window.
      }
      await sleep(500);
    }
    if (!success) throw new Error(`Timed out waiting for an Electron renderer target.\n${output}`);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await Promise.race([
      new Promise(resolve => child.once('exit', resolve)),
      sleep(5000)
    ]);
    // Chromium may briefly retain Windows profile handles after its process exits.
    // Node's retry options make this cleanup robust without masking launch failures.
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 12, retryDelay: 250 });
  }
}

main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
