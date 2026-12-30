#!/usr/bin/env node
// Тонкая обёртка гейта ktm2000: шаги и проверки — gate.steps.mjs, CLI/прогон/
// JSON — канонический движок gate-engine.mjs (ADR-023, фаза 2).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { gateEngine } from "./gate-engine.mjs";
import { buildStepCommand } from "./gate-command-core.js";

const { isMainModule, runGate } = gateEngine;
import { DATA_STEPS } from "./ci/changed-scopes.mjs";
import { checkProofCoverage, summarize } from "./proof-coverage-core.mjs";
import * as project from "./gate.steps.mjs";

export const STEPS = project.STEPS;
export const classifyCatalogDb = project.classifyCatalogDb;
export const catalogDbOutcome = project.catalogDbOutcome;

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ALL_STEPS = [...project.STEPS, project.E2E_STEP];
const TIER_ORDER = { fast: 0, full: 1, e2e: 2 };
const DATA_SKIP_REASON = "not-checked — data steps are not part of pre-push (npm run gate:data)";
const GATES_SHEET = "docs/quality/gates.md";
const PROVEN_SHEET = "docs/quality/proven-checks.json";
const GATES_BLOCK = /<!-- gates-steps:start -->([\s\S]*?)<!-- gates-steps:end -->/;

function selectSteps(steps, opts) {
  let selected;
  if (opts.only) {
    selected = steps.filter((step) => opts.only.includes(step.name));
  } else if (opts.tier === "data") {
    selected = steps.filter((step) => step.tier === "data");
  } else {
    const max = TIER_ORDER[opts.tier];
    const includeData = opts.tier === "full" || opts.tier === "e2e";
    selected = steps.filter((step) =>
      step.tier === "data" ? includeData : TIER_ORDER[step.tier] <= max,
    );
  }
  return opts.noData ? selected.filter((step) => step.tier !== "data") : selected;
}

function skippedDataFor(opts, selected) {
  if (opts.tier === "data") return [];
  const names = new Set(selected.map((step) => step.name));
  return DATA_STEPS.filter((name) => !names.has(name));
}

function dryRun(opts, selected) {
  const skippedData = skippedDataFor(opts, selected);
  const lines = [`gate --dry-run — ярус ${opts.tier} — ${selected.length} шагов`];
  for (const step of selected) lines.push(`  ${step.name} (${step.tier})`);
  for (const name of skippedData) {
    lines.push(`${name.padEnd(28)} ${"      "}  ${DATA_SKIP_REASON}`);
  }
  return lines;
}

let infraUpCache = null;
function prepareStep(step, { opts, root }) {
  if (step.file && !existsSync(path.join(root, step.file))) {
    return { missing: `нет ${step.file}` };
  }
  if (step.infra) {
    if (!infraUpCache) infraUpCache = project.probeInfra();
    if (!infraUpCache(step.infra)) {
      return {
        missing: `нет ${project.INFRA[step.infra].container}; поднять: ${project.INFRA[step.infra].hint}`,
      };
    }
  }
  if (!project.probeTool(step)) {
    return { missing: `${step.tool} не установлен локально` };
  }
  return {
    command: project.withProjectPython(buildStepCommand(step, opts.strict)),
    cwd: path.resolve(root, step.cwd || "."),
    env: { ...process.env, ...(step.env || {}) },
    timeout: step.timeout ?? 1_800_000,
    shell: true,
  };
}

function reconcile(names) {
  const sheetPath = path.join(ROOT, GATES_SHEET);
  if (!existsSync(sheetPath)) {
    return { status: "not-checked", detail: `${GATES_SHEET} не найден — сверять не с чем` };
  }
  const block = GATES_BLOCK.exec(readFileSync(sheetPath, "utf8"));
  if (!block) {
    return {
      status: "not-checked",
      detail: `в ${GATES_SHEET} нет блока <!-- gates-steps:start -->`,
    };
  }
  const listed = new Set([...block[1].matchAll(/`([a-z0-9:_-]+)`/g)].map((match) => match[1]));
  const missing = names.filter((name) => !listed.has(name));
  const extra = [...listed].filter((name) => !names.includes(name));
  if (missing.length || extra.length) {
    const parts = [];
    if (missing.length) parts.push(`в гейте, но не в листе: ${missing.join(", ")}`);
    if (extra.length) parts.push(`в листе, но не в гейте: ${extra.join(", ")}`);
    return { status: "fail", detail: parts.join("; ") };
  }
  return { status: "ok", detail: `${listed.size} шагов сверены с ${GATES_SHEET}` };
}

function proofCoverage(names, strict) {
  const sheetPath = path.join(ROOT, PROVEN_SHEET);
  if (!existsSync(sheetPath)) {
    return {
      status: strict ? "fail" : "not-checked",
      detail: `${PROVEN_SHEET} не найден — красным не доказан ни один шаг; прогнать npm run prove-checks`,
    };
  }
  const record = JSON.parse(readFileSync(sheetPath, "utf8"));
  const result = checkProofCoverage(record, { steps: names });
  const lines = [...result.problems, ...result.warnings.map((warn) => `warn: ${warn}`)];
  const detail = [
    summarize(result),
    ...(result.uncovered.length
      ? [`нет доказательства и нет исключения: ${result.uncovered.join(", ")}`]
      : []),
    ...lines,
  ].join("; ");
  if (result.problems.length) return { status: "fail", detail };
  if (result.uncovered.length) return { status: strict ? "fail" : "warn", detail };
  if (result.warnings.length) return { status: "warn", detail };
  return { status: "ok", detail };
}

function postRun({ opts, results }) {
  const selected = results.map((result) => ({ name: result.name }));
  const skippedData = skippedDataFor(opts, selected);
  const allNames = [...new Set([...project.STEPS.map((step) => step.name), ...project.NOT_RUN.map((step) => step.name)])];
  const skipped = {
    status: "not-checked",
    detail: `--only=${opts.only ? opts.only.join(",") : "?"} — карта и покрытие сверяются только на полном прогоне`,
  };
  const reconciliation = opts.only ? skipped : reconcile(allNames);
  const coverage = opts.only ? skipped : proofCoverage(allNames, opts.strict);
  const lines = [];
  for (const name of skippedData) lines.push(`${name.padEnd(28)} ${"      "}  ${DATA_SKIP_REASON}`);
  for (const item of project.NOT_RUN) {
    lines.push(`${item.name.padEnd(28)} ${"      "}  not-run — ${item.reason}`);
  }
  lines.push(
    `${"reconcile".padEnd(28)} ${"      "}  ${reconciliation.status} — ${reconciliation.detail}`,
  );
  lines.push(
    `${"prove-coverage".padEnd(28)} ${"      "}  ${coverage.status} — ${coverage.detail}`,
  );
  const checked = results.filter((r) => r.status === "ok" || r.status === "fail").length;
  return {
    lines,
    failCount: (reconciliation.status === "fail" ? 1 : 0) + (coverage.status === "fail" ? 1 : 0),
    json: {
      data_steps: skippedData.map((name) => ({
        name,
        status: "not-checked",
        reason: DATA_SKIP_REASON,
      })),
      not_run: project.NOT_RUN.map((item) => ({ ...item })),
      reconcile: reconciliation,
      proof_coverage: coverage,
      local_coverage: `${checked}/${results.length} шагов реально проверено локально`,
    },
  };
}

function doctor() {
  const result = spawnSync(process.execPath, ["scripts/doctor.mjs"], {
    cwd: ROOT,
    stdio: "inherit",
  });
  process.exitCode = result.status ?? 1;
}

export function main() {
  return runGate({
    root: ROOT,
    steps: ALL_STEPS,
    defaultTier: "full",
    tiers: ["fast", "full", "e2e", "data"],
    tierOrder: TIER_ORDER,
    fastBudgetMs: 60_000,
    parseExtra(arg, { opts }) {
      if (arg === "--data" || arg === "data") {
        opts.tier = "data";
        opts.data = true;
        return true;
      }
      if (arg === "--no-data") {
        opts.noData = true;
        return true;
      }
      if (arg === "--all") {
        opts.tier = "e2e";
        return true;
      }
      return false;
    },
    validateOpts(opts) {
      if (opts.data && opts.noData) {
        return "--data и --no-data взаимоисключающие — выберите одно";
      }
      return null;
    },
    precheck() {
      const derived = project.STEPS.filter((step) => step.tier === "data").map((step) => step.name);
      if (derived.join(",") !== DATA_STEPS.join(",")) {
        return {
          stderr:
            `gate: data-шаги в STEPS (${derived.join(", ")}) разошлись со списком ` +
            `из scripts/ci/changed-scopes.mjs (${DATA_STEPS.join(", ")}); обнови оба`,
          code: 2,
        };
      }
      return null;
    },
    selectSteps,
    dryRun,
    prepareStep,
    postRun,
    doctor,
  });
}

if (isMainModule(import.meta.url)) {
  main().then((code) => {
    process.exitCode = code;
  });
}
