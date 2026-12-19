#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

function main() {
  const input = process.argv[2];
  const outputDir = process.argv[3] || ".";
  if (!input) {
    fail("Usage: node export-qwen-tokenizer.js <tokenizer.json> [output-dir]");
    return;
  }

  const source = JSON.parse(fs.readFileSync(input, "utf8"));
  if (!source.model || source.model.type !== "BPE" ||
      !source.model.vocab || !Array.isArray(source.model.merges)) {
    fail("Expected a Hugging Face tokenizer.json with a BPE model and vocab/merges.");
    return;
  }

  fs.mkdirSync(outputDir, { recursive: true });
  const vocab = Object.entries(source.model.vocab)
    .map(([token, id]) => {
      if (!Number.isSafeInteger(id) || id < 0 || token.includes("\t") ||
          token.includes("\n") || token.includes("\r")) {
        throw new Error("Unsupported token or token ID in vocabulary.");
      }
      return [id, token];
    })
    .sort((a, b) => a[0] - b[0]);

  const seenIds = new Set();
  for (const [id] of vocab) {
    if (seenIds.has(id)) throw new Error("Duplicate token ID in vocabulary.");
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
        right.includes("\r")) {
      throw new Error("Merge token contains an unsupported control delimiter.");
    }
    return left + "\t" + right;
  });

  fs.writeFileSync(path.join(outputDir, "vocab.tsv"),
    vocab.map(([id, token]) => id + "\t" + token).join("\n") + "\n");
  fs.writeFileSync(path.join(outputDir, "merges.tsv"),
    "# exported from Hugging Face tokenizer.json\n" + mergeLines.join("\n") + "\n");

  const added = Array.isArray(source.added_tokens) ? source.added_tokens : [];
  fs.writeFileSync(path.join(outputDir, "added_tokens.json"),
    JSON.stringify(added, null, 2) + "\n");
  console.log("Exported " + vocab.length + " vocabulary entries, " +
    mergeLines.length + " merge ranks, and " + added.length + " added-token records.");
}

try {
  main();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
