#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");

function exportQwenTokenizer(input, outputDir = ".") {
  if (!input) throw new TypeError("Tokenizer JSON path is required.");
  const source = JSON.parse(fs.readFileSync(input, "utf8"));
  if (!source.model || source.model.type !== "BPE" ||
      !source.model.vocab || !Array.isArray(source.model.merges)) {
    throw new Error("Expected a Hugging Face tokenizer.json with a BPE model and vocab/merges.");
  }

  fs.mkdirSync(outputDir, { recursive: true });
  const added = Array.isArray(source.added_tokens) ? source.added_tokens : [];
  const vocabByToken = new Map(Object.entries(source.model.vocab));
  const idToToken = new Map();
  for (const [token, id] of vocabByToken) {
    if (!Number.isSafeInteger(id) || id < 0 || token.includes("\t") ||
        token.includes("\n") || token.includes("\r")) {
      throw new Error("Unsupported token or token ID in vocabulary.");
    }
    if (idToToken.has(id) && idToToken.get(id) !== token) {
      throw new Error("Duplicate token ID in vocabulary.");
    }
    idToToken.set(id, token);
  }

  const addedLines = [];
  for (const item of added) {
    if (!item || typeof item.content !== "string" ||
        !Number.isSafeInteger(item.id) || item.id < 0 ||
        item.content.includes("\t") || item.content.includes("\n") ||
        item.content.includes("\r")) {
      throw new Error("Unsupported added-token entry.");
    }
    const existingTokenId = vocabByToken.get(item.content);
    const existingIdToken = idToToken.get(item.id);
    if (existingTokenId !== undefined && existingTokenId !== item.id) {
      throw new Error("Added token conflicts with an existing vocabulary token.");
    }
    if (existingIdToken !== undefined && existingIdToken !== item.content) {
      throw new Error("Added token ID conflicts with an existing vocabulary entry.");
    }
    vocabByToken.set(item.content, item.id);
    idToToken.set(item.id, item.content);
    addedLines.push(item.id + "\t" + item.content);
  }

  const vocab = Array.from(vocabByToken, ([token, id]) => [id, token])
    .sort((a, b) => a[0] - b[0]);
  const seenIds = new Set();
  for (const [id] of vocab) {
    if (seenIds.has(id)) throw new Error("Duplicate token ID in combined vocabulary.");
    seenIds.add(id);
  }

  const mergeLines = source.model.merges.map((merge) => {
    let left;
    let right;
    if (Array.isArray(merge) && merge.length === 2) {
      [left, right] = merge;
    } else if (typeof merge === "string") {
      const separator = merge.indexOf(" ");
      if (separator <= 0 || separator === merge.length - 1) {
        throw new Error("Malformed BPE merge entry.");
      }
      left = merge.slice(0, separator);
      right = merge.slice(separator + 1);
    } else {
      throw new Error("Unsupported BPE merge entry.");
    }
    if (left.includes("\t") || right.includes("\t") ||
        left.includes("\n") || right.includes("\n") ||
        left.includes("\r") || right.includes("\r")) {
      throw new Error("Merge token contains an unsupported control delimiter.");
    }
    return left + "\t" + right;
  });

  fs.writeFileSync(path.join(outputDir, "vocab.tsv"),
    vocab.map(([id, token]) => id + "\t" + token).join("\n") + "\n");
  fs.writeFileSync(path.join(outputDir, "merges.tsv"),
    "# exported from Hugging Face tokenizer.json\n" + mergeLines.join("\n") + "\n");
  fs.writeFileSync(path.join(outputDir, "added_tokens.tsv"),
    "# added token ID<TAB>literal content\n" + addedLines.join("\n") + "\n");
  fs.writeFileSync(path.join(outputDir, "added_tokens.json"),
    JSON.stringify(added, null, 2) + "\n");

  const result = {
    vocabularyCount: vocab.length,
    mergeCount: mergeLines.length,
    addedTokenCount: added.length
  };
  console.log("Exported " + result.vocabularyCount + " vocabulary entries, " +
    result.mergeCount + " merge ranks, and " + result.addedTokenCount + " added-token records.");
  return result;
}

function main() {
  const input = process.argv[2];
  const outputDir = process.argv[3] || ".";
  if (!input) {
    console.error("Usage: node export-qwen-tokenizer.js <tokenizer.json> [output-dir]");
    process.exitCode = 1;
    return;
  }
  try {
    exportQwenTokenizer(input, outputDir);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = { exportQwenTokenizer };
