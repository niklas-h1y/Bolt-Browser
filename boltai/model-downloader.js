'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const MODEL_ID = 'Qwen/Qwen3-4B-Instruct-2507';
const API_ROOT = 'https://huggingface.co/api/models/';
const FILE_ROOT = 'https://huggingface.co/';
const REQUIRED_FILES = [
  'config.json',
  'generation_config.json',
  'model.safetensors.index.json',
  'tokenizer.json'
];

async function getJson(fetchImpl, url) {
  const response = await fetchImpl(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('Model metadata request failed (HTTP ' + response.status + ').');
  return response.json();
}

function safeModelPath(root, name) {
  if (typeof name !== 'string' || !name || name.includes('\\') ||
      name.startsWith('/') || name.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('Model repository returned an unsafe file path.');
  }
  const resolved = path.resolve(root, name);
  if (!resolved.startsWith(path.resolve(root) + path.sep)) {
    throw new Error('Model file path escaped the model directory.');
  }
  return resolved;
}

function requiredModelFiles(index) {
  if (!index || !index.weight_map || typeof index.weight_map !== 'object' ||
      Array.isArray(index.weight_map)) {
    throw new Error('Model weight index is malformed.');
  }
  const shards = [...new Set(Object.values(index.weight_map))];
  if (!shards.length || shards.some(name =>
    typeof name !== 'string' || !/^model-\d{5}-of-\d{5}\.safetensors$/.test(name))) {
    throw new Error('Model index contains an unsupported shard filename.');
  }
  return [...REQUIRED_FILES, ...shards];
}

async function downloadFile(fetchImpl, url, destination, metadata, onBytes) {
  const temporary = destination + '.partial';
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const response = await fetchImpl(url, { redirect: 'follow' });
  if (!response.ok || !response.body) {
    throw new Error('Model download failed for ' + path.basename(destination) +
      ' (HTTP ' + response.status + ').');
  }
  const expectedSize = Number(metadata && metadata.size);
  const hash = crypto.createHash('sha256');
  let received = 0;
  const source = Readable.fromWeb(response.body);
  const meter = new (require('node:stream').Transform)({
    transform(chunk, _encoding, callback) {
      received += chunk.length;
      hash.update(chunk);
      if (onBytes) onBytes(chunk.length);
      callback(null, chunk);
    }
  });
  try {
    await pipeline(source, meter, fs.createWriteStream(temporary, { flags: 'w' }));
    if (Number.isFinite(expectedSize) && expectedSize > 0 && received !== expectedSize) {
      throw new Error('Downloaded size mismatch for ' + path.basename(destination) + '.');
    }
    const expectedHash = metadata && metadata.lfs && metadata.lfs.oid;
    if (expectedHash && hash.digest('hex').toLowerCase() !== String(expectedHash).replace(/^sha256:/i, '').toLowerCase()) {
      throw new Error('SHA-256 verification failed for ' + path.basename(destination) + '.');
    }
    try { fs.rmSync(destination, { force: true }); } catch (_) {}
    fs.renameSync(temporary, destination);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch (_) {}
    throw error;
  }
}

function runExporter(exporterPath, tokenizerPath, outputDirectory) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [exporterPath, tokenizerPath, outputDirectory], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-8000); });
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve() :
      reject(new Error(stderr || 'Tokenizer asset export failed.')));
  });
}

async function ensureQwen3Model(options = {}) {
  const fetchImpl = options.fetch || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('This runtime does not provide HTTPS fetch support.');
  const modelDirectory = path.resolve(options.modelDirectory || '');
  if (!options.modelDirectory) throw new TypeError('A model directory is required.');
  fs.mkdirSync(modelDirectory, { recursive: true });

  const report = typeof options.onProgress === 'function' ? options.onProgress : () => {};
  report({ status: 'checking', message: 'Checking the BoltAI model files…', percent: 0 });

  const modelInfo = await getJson(fetchImpl, API_ROOT + MODEL_ID);
  if (!modelInfo || typeof modelInfo.sha !== 'string' || !/^[a-f0-9]{40}$/i.test(modelInfo.sha)) {
    throw new Error('Hugging Face did not return a valid model revision.');
  }
  const revision = modelInfo.sha;
  const revisionMarker = safeModelPath(modelDirectory, '.boltai-model-revision');
  let previousRevision = '';
  try { previousRevision = fs.readFileSync(revisionMarker, 'utf8').trim(); } catch (_) {}
  if (previousRevision && previousRevision !== revision) {
    for (const name of fs.readdirSync(modelDirectory)) {
      if (name === '.boltai-model-revision' ||
          /^model-\d{5}-of-\d{5}\.safetensors$/.test(name) ||
          ['config.json', 'generation_config.json', 'model.safetensors.index.json',
           'tokenizer.json', 'vocab.tsv', 'merges.tsv', 'added_tokens.tsv',
           'added_tokens.json'].includes(name) || name.endsWith('.partial')) {
        try { fs.rmSync(path.join(modelDirectory, name), { recursive: true, force: true }); } catch (_) {}
      }
    }
  }
  const tree = await getJson(fetchImpl,
    API_ROOT + MODEL_ID + '/tree/' + revision + '?recursive=true&expand=true');
  if (!Array.isArray(tree)) throw new Error('Hugging Face returned an invalid model file list.');
  const metadataByPath = new Map(tree.filter(item => item && item.type === 'file' &&
    typeof item.path === 'string').map(item => [item.path, item]));

  for (const required of REQUIRED_FILES) {
    if (!metadataByPath.has(required)) throw new Error('The selected model revision is missing ' + required + '.');
  }
  if (previousRevision !== revision) {
    fs.writeFileSync(revisionMarker, revision + '\n', 'utf8');
  }
  const indexPath = safeModelPath(modelDirectory, 'model.safetensors.index.json');
  const indexMetadata = metadataByPath.get('model.safetensors.index.json');
  const indexSize = Number(indexMetadata && indexMetadata.size);
  if (!fs.existsSync(indexPath) ||
      (Number.isFinite(indexSize) && indexSize > 0 && fs.statSync(indexPath).size !== indexSize)) {
    await downloadFile(fetchImpl,
      FILE_ROOT + MODEL_ID + '/resolve/' + revision + '/model.safetensors.index.json',
      indexPath, indexMetadata);
  }
  const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  const files = requiredModelFiles(index);
  const totalBytes = files.reduce((sum, name) => {
    const item = metadataByPath.get(name);
    return sum + (item && Number.isFinite(Number(item.size)) ? Number(item.size) : 0);
  }, 0);
  let downloadedBytes = 0;
  for (const name of files) {
    const destination = safeModelPath(modelDirectory, name);
    const metadata = metadataByPath.get(name);
    if (!metadata) throw new Error('The selected model revision is missing ' + name + '.');
    const expectedSize = Number(metadata.size);
    if (fs.existsSync(destination) &&
        (!Number.isFinite(expectedSize) || fs.statSync(destination).size === expectedSize)) {
      continue;
    }
    report({
      status: 'downloading',
      message: 'Downloading ' + name + '…',
      percent: totalBytes ? Math.floor(downloadedBytes / totalBytes * 100) : 0,
      downloadedBytes,
      totalBytes
    });
    await downloadFile(fetchImpl,
      FILE_ROOT + MODEL_ID + '/resolve/' + revision + '/' +
        name.split('/').map(encodeURIComponent).join('/'),
      destination, metadata,
      amount => {
        downloadedBytes += amount;
        report({
          status: 'downloading',
          message: 'Downloading ' + name + '…',
          percent: totalBytes ? Math.min(99, Math.floor(downloadedBytes / totalBytes * 100)) : 0,
          downloadedBytes,
          totalBytes
        });
      });
  }

  const exported = ['vocab.tsv', 'merges.tsv', 'added_tokens.tsv'];
  if (!exported.every(name => fs.existsSync(safeModelPath(modelDirectory, name)))) {
    report({ status: 'preparing', message: 'Preparing the Qwen3 tokenizer…', percent: 99 });
    await runExporter(
      path.join(__dirname, '..', 'scripts', 'export-qwen-tokenizer.js'),
      safeModelPath(modelDirectory, 'tokenizer.json'),
      modelDirectory
    );
  }
  report({ status: 'ready', message: 'BoltAI model files are ready.', percent: 100 });
  return { modelDirectory, revision, files };
}

module.exports = {
  MODEL_ID,
  REQUIRED_FILES,
  safeModelPath,
  requiredModelFiles,
  ensureQwen3Model
};
