#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { processText, schemaReport } from "../src/otel-sieve.js";

function packageVersion() {
  try {
    const pkgPath = join(dirname(fileURLToPath(import.meta.url)), "..", "package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    if (typeof pkg.version === "string" && pkg.version.trim()) return pkg.version.trim();
  } catch {
    // fall through
  }
  return "0.0.0";
}

const VERSION = packageVersion();

function usage() {
  return `otel-sieve ${VERSION}

Fail-closed sanitizer and canonicalizer for GenAI OTLP JSON.

Usage:
  otel-sieve sanitize [file|-] [--report]
  otel-sieve check [file|-] [--report]
  otel-sieve schema [--json|-j]
  otel-sieve --help
  otel-sieve --version

Commands:
  sanitize  Validate, redact, and write canonical JSON (default)
  check     Validate without writing the sanitized document
  schema    Print the exact genai-strict-v1 support profile

Exit codes:
  0  Valid input
  1  Validation failed
  2  Invalid command, unreadable input, or other usage error
`;
}

function writeReport(result) {
  process.stderr.write(
    `${JSON.stringify({
      ok: result.ok,
      profile: result.profile,
      diagnostics: result.diagnostics,
      stats: result.stats
    })}\n`
  );
}

async function readInput(path) {
  if (!path || path === "-") {
    const chunks = [];
    for await (const chunk of process.stdin) {
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      throw new Error(`file not found: ${path}`);
    }
    throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);

  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(usage());
    return;
  }
  if (args.includes("--version") || args.includes("-v")) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }

  const command = args[0] && !args[0].startsWith("-") ? args.shift() : "sanitize";
  const report = args.includes("--report");
  const positional = args.filter((arg) => !arg.startsWith("-"));
  const unknownFlags = args.filter(
    (arg) =>
      arg.startsWith("-") &&
      arg !== "-" &&
      arg !== "--report" &&
      arg !== "--json" &&
      arg !== "-j"
  );

  if (command === "schema") {
    const schemaJson = args.includes("--json") || args.includes("-j");
    const schemaUnknown = args.filter(
      (arg) => arg.startsWith("-") && arg !== "--json" && arg !== "-j"
    );
    if (positional.length > 0 || schemaUnknown.length > 0) {
      throw new Error("schema accepts only --json or -j");
    }
    process.stdout.write(
      schemaJson
        ? `${JSON.stringify(schemaReport())}\n`
        : `${JSON.stringify(schemaReport(), null, 2)}\n`
    );
    return;
  }

  if (!["sanitize", "check"].includes(command)) {
    throw new Error(`Unknown command: ${command}`);
  }
  if (args.includes("--json") || args.includes("-j")) {
    throw new Error(`--json is only valid with schema (use: otel-sieve schema --json)`);
  }
  if (unknownFlags.length > 0) {
    throw new Error(`Unknown flag: ${unknownFlags[0]}`);
  }
  if (positional.length > 1) {
    throw new Error("Expected at most one input file");
  }

  const input = await readInput(positional[0]);
  const result = processText(input);
  if (!result.ok) {
    writeReport(result);
    process.exitCode = 1;
    return;
  }

  if (command === "sanitize") {
    process.stdout.write(result.output);
  }
  if (report) {
    writeReport(result);
  }
}

main().catch((error) => {
  process.stderr.write(
    `${JSON.stringify({
      ok: false,
      error: {
        code: "usage_error",
        message: error instanceof Error ? error.message : String(error)
      }
    })}\n`
  );
  process.exitCode = 2;
});
