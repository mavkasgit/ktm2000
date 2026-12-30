// Данные шагов и проектные проверки ktm2000 (канонический движок — scripts/gate-engine.mjs).
// ADR-023/фаза 2: здесь только STEPS, classifyCatalogDb/catalogDbOutcome и
// вспомогательные функции шагов; CLI и прогон — в gate.mjs + gate-engine.mjs.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolvePython } from "./python-core.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
/**
 * Шаги `pins`, `seeds-validate`, `profile-settings-manifest` и `compose-audit`
 * зовут `python`. В смешанной сессии первым в PATH оказывается интерпретатор
 * соседнего проекта, и гейт краснел на зелёном дереве (T-384) — поэтому здесь
 * один раз резолвится `backend/.venv` проекта, а PATH остаётся запасным путём.
 */
const PYTHON = resolvePython({ root: ROOT });
const GATES_SHEET = "docs/quality/gates.md";
const PROVEN_SHEET = "docs/quality/proven-checks.json";
const GATES_BLOCK = /<!-- gates-steps:start -->([\s\S]*?)<!-- gates-steps:end -->/;

/** Прод-БД, из которой читают шаги каталога. Имя контейнера — из INFRA, чтобы
 *  проба «контейнер жив» и `psql` не расходились при `KTM_PROD_CONTAINER`. */
const PROD_CONTAINER = process.env.KTM_PROD_CONTAINER || "ktm2000-postgres-prod";
const INFRA = {
  "test-postgres": { container: "ktm2000-postgres-test", hint: "npm run test:db:up" },
  "dev-postgres": { container: "ktm2000-postgres", hint: "docker compose --env-file .env.dev -f infra/compose/docker-compose.dev.yml up -d" },
  "prod-postgres": { container: PROD_CONTAINER, hint: "docker compose --env-file .env.prod -f infra/compose/docker-compose.prod.yml up -d (прод-БД и storage живут только на dev-машине)" },
};

const PROD_DB = {
  container: INFRA["prod-postgres"].container,
  user: process.env.KTM_PROD_USER || "ktm2000_user",
  database: process.env.KTM_PROD_DB || "ktm2000_prod",
};

export const STEPS = [
  {
    name: "docs-sync",
    tier: "fast",
    command: "node scripts/check-docs.mjs",
    what: "шаг в STEPS без строки в docs/quality/gates.md или строка без шага",
  },
  {
    name: "canon-check",
    tier: "fast",
    command: "node scripts/check-canon.mjs",
    what: "канонические копии гейта разошлись с scripts/gate-canon.json (sha256)",
  },
  {
    name: "pins",
    tier: "fast",
    check: checkPins,
    // Ловит локальную машину, где PATH разошёлся с pin-файлами (.nvmrc,
    // .python-version, engines).
    what: " фактические версии языков против pin-файлов",
  },
  {
    name: "registry",
    tier: "fast",
    command: "node scripts/check-registry.mjs",
    what: " реестр инструментов против схем и закреплений",
  },
  {
    name: "freshness",
    tier: "fast",
    command: "node scripts/freshness.js",
    honorsStrict: true,
    what: " как давно смотрели в пины реестра (локально; версии апстрима — только с --online)",
  },
  {
    name: "docs-links",
    tier: "fast",
    command: "npm run check:docs",
    what: " битые ссылки и карды документации",
  },
  {
    name: "adr-index",
    tier: "fast",
    command: "npm run check:adr",
    what: " номера ADR уникальны, у каждого — Дата и Статус",
  },
  {
    name: "docs-lint",
    tier: "fast",
    // Скан всего дерева, а не staged-файлов: прогон 58 мс (2026-11-20), поэтому
    // дешевле проверять корпус целиком, чем зависеть от того, что попало в индекс.
    // rumdl ставится через mise — шаг живёт в локальном гейте и pre-push.
    command: "rumdl check .",
    tool: "rumdl",
    what: " структурные дефекты Markdown (fences без языка, списки, заголовки) и битые относительные ссылки",
  },
  {
    name: "catalog-photos",
    tier: "fast",
    // Герметично: реестр и архив фото лежат в git, БД и storage не нужны.
    // Поэтому шаг входит и в docs-скоуп pre-push, в отличие от data-шагов.
    command: "node scripts/check-catalog-photos.mjs --strict",
    what: " каждое фото и чертёж из реестра каталога есть в assets/catalog-photos",
  },
  {
    name: "catalog-register",
    tier: "data",
    // Источник прод-БД и storage есть только на dev-машине (ADR-0078).
    // Шаг зависит от чужих данных, поэтому в pre-push и gate:fast
    // не входит: без контейнера он говорит «не проверено», а не притворяется
    // защитой, которой здесь нет.
    check: () =>
      catalogCheck("python scripts/build-profile-register.py --check", "реестр профилей"),
    what: " реестр профилей не отстал от прод-БД (отпечаток БД и review.json)",
  },
  {
    name: "catalog-reviews",
    tier: "data",
    // Тот же класс данных, что у `catalog-register`.
    // Проверка рендера ловит кнопку фильтра, которая обещает карточки, но не
    // находит их по тегам (поймано вручную 2026-12-02).
    check: () =>
      catalogCheck("python scripts/build-catalog-reviews.py --check", "обзоры каталога"),
    what: " обзоры каталога: разметка ↔ карточка ↔ storage, кнопки фильтров ↔ теги",
  },
  {
    name: "typos",
    tier: "fast",
    // Скан всего дерева: 0,3 с (2026-12-01), поэтому дешевле проверять корпус
    // целиком, чем зависеть от того, что попало в индекс. Проверяется только
    // латиница (словарь typos английский); allowlist доменных слов и
    // транслитераций — `_typos.toml`, с причиной на каждую запись.
    // typos ставится через mise — шаг живёт в локальном гейте и pre-push.
    command: "typos",
    tool: "typos",
    what: " латинские опечатки во всём дереве (_typos.toml — allowlist с причиной)",
  },
  {
    name: "scripts-tests",
    tier: "fast",
    command: "npm run test:scripts",
    what: " юнит-тесты node-скриптов корня",
  },
  {
    name: "labels-check",
    tier: "fast",
    command: "npm run gen:labels:check",
    cwd: "backend",
    what: " сгенерированные подписи фронта сверены с бэкендом",
  },
  {
    name: "seeds-validate",
    tier: "fast",
    command: "python scripts/validate_seeds.py",
    cwd: "backend",
    tool: "python",
    what: " сиды справочников внутренне непротиворечивы",
  },
  {
    name: "profile-settings-manifest",
    tier: "fast",
    command: "python scripts/verify-profile-settings.py verify --strict",
    tool: "python",
    what: " манифест профилей настроек совпадает с кодом",
  },
  {
    name: "compose-audit",
    tier: "fast",
    command: "python backend/scripts/audit_compose.py --strict",
    tool: "python",
    // compose — локальный стенд.
    what: " потолки логов, healthcheck и restart-политика во всех compose-файлах",
  },
  {
    name: "osv-allowlist",
    tier: "fast",
    // Сам скан зависимостей запускается вручную (#369): находить новую CVE
    // может любой день. Блокирует решение: исключение без причины или с
    // прошедшей датой пересмотра.
    command: "node scripts/osv-allowlist.mjs --check",
    what: " датированные исключения аудита зависимостей (.github/osv-allowlist.json)",
  },
  {
    name: "test-hygiene",
    tier: "fast",
    command: "npm run test:hygiene",
    what: " в тестах нет мёртвых импортов",
  },
  {
    name: "backend-test-count",
    tier: "fast",
    command: "node scripts/test-count.js --only=backend",
    what: " pytest-набор не меньше записанного (тесты нельзя удалять молча)",
  },
  {
    name: "ruff",
    tier: "fast",
    command: "node scripts/heavy.mjs -- ruff check backend",
    tool: "ruff",
    what: " линтер backend",
  },
  {
    name: "frontend-types",
    tier: "fast",
    command: "npm run typecheck",
    cwd: "frontend",
    what: " типы продакшн-кода фронта",
  },
  {
    name: "frontend-types-e2e",
    tier: "fast",
    command: "npm run typecheck:e2e",
    cwd: "frontend",
    file: "frontend/tsconfig.e2e.json",
    what: " типы e2e-спек (без этого шага спеки проверяются только прогоном)",
  },
  {
    name: "frontend-lint",
    tier: "fast",
    command: "npm run lint:ratchet",
    what: " ESLint: архитектурные границы FSD (ошибки) и потолок предупреждений (рэтчет)",
  },
  {
    name: "modern-web",
    tier: "full",
    command: "node scripts/modern-web.mjs",
    // baseline-ратчет живёт в pre-push (фронтовый скоуп) и локальном гейте.
    what: " новые legacy-паттерны веб-платформы сверх базлайна docs/quality/modern-web-baseline.json",
  },
  {
    name: "reactuse-diff",
    tier: "fast",
    command: "node scripts/reactuse-diff.mjs",
    // Ловит новые примитивы в диффе ветки, пока агент ещё может всё поправить,
    // — это шаг pre-push.
    what: " новые ручные примитивы (matchMedia, clipboard, observers) вместо @siberiacancode/reactuse",
  },
  {
    name: "backend-tests",
    tier: "full",
    command: "npm run test:pytest",
    infra: "test-postgres",
    what: " pytest backend (создаёт свою БД)",
  },
  {
    name: "frontend-unit",
    tier: "full",
    command: "npm test -- --coverage",
    cwd: "frontend",
    what: " vitest с покрытием",
  },
  {
    name: "frontend-test-count",
    tier: "full",
    command: "node scripts/test-count.js --only=frontend",
    what: " vitest-набор не меньше записанного (минута на сбор, поэтому не в fast)",
  },
  {
    name: "frontend-build",
    tier: "full",
    // Сборка + порог в одном шаге: порог читает dist/, и без свежей сборки он
    // мерил бы вчерашний пакет. `bundle:update` — отдельная команда человека:
    // гейт порог не двигает (#364).
    command: "npm --prefix frontend run build && node scripts/bundle-size.mjs",
    what: " сборка фронта и порог начального пакета (raw + gzip из dist/index.html)",
  },
  {
    name: "dev-deps",
    tier: "full",
    command: "node scripts/check-dev-deps.js",
    honorsStrict: true,
    what: " мёртвые dev-зависимости фронтенда (зовёт git ls-files и node_modules, поэтому не в fast)",
  },
];

/**
 * Проверки, которые не запускаются автоматически в общем гейте. Причина не
 * лень: `alembic upgrade head` на dev-БД меняет базу живого стенда владельца, а
 * дрейф миграций обязан проверяться на клоне стенда — за этим #379.
 * Гейт печатает каждую строкой `not-run`, чтобы зелёный итог не читался как
 * «проверено всё» (#351, критерий д).
 */
const NOT_RUN = [
  {
    name: "alembic-drift",
    reason: "накатывает миграции на dev-БД живого стенда; локально — после #379 (клон стенда)",
  },
  {
    name: "e2e-smoke",
    reason: "берёт слот машинного семафора и свой стенд; отдельный ярус `npm run gate:e2e`",
  },
];

const E2E_STEP = {
  name: "e2e-smoke",
  tier: "e2e",
  command: "npm --prefix frontend run test:e2e:smoke -- --retries=0",
  infra: "test-postgres",
  what: " Playwright smoke на своём клоне базы",
  // e2e-контракт: Playwright при непустом CI включает retries: 2 и прячет флейки.
  env: { CI: "" },
};

/**
 * `data` — не ярус и не следующий шаг после `full`: это класс шагов на прод-БД.
 * `fast` и pre-push его не берут; `full` и `e2e` добавляют, потому что
 * `catalogCheck` сам честно вернёт `not-checked` без живого стенда. Отдельный
 * `--data` оставляет только эти шаги.
 */
const TIER_ORDER = { fast: 0, full: 1, e2e: 2 };

function shell(command, cwd, env) {
  const result = spawnSync(command, {
    cwd: join(ROOT, cwd || "."),
    encoding: "utf8",
    shell: true,
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
  const stdout = result.stdout || "";
  const stderr = result.stderr || "";
  return { code: result.status ?? 1, out: `${stdout}${stderr}`, stdout, stderr, error: result.error };
}

/** Путь в командной строке: кавычки только там, где в пути есть пробел. */
function quotePath(path) {
  return /\s/.test(path) ? `"${path}"` : path;
}

/**
 * Команда шага, начинающаяся с `python`, идёт через интерпретатор проекта.
 * Подстановка префиксная: `npm run …` и `node …` шаги не затрагиваются, а для
 * шагов, где python зовётся внутри npm-скрипта, он резолвится там же, где
 * объявлен (например, `backend-test-count` — в `scripts/test-count.js`).
 */
function withProjectPython(command) {
  return command.replace(/^python(?=\s|$)/, quotePath(PYTHON.exe));
}

/** Чем гейт запускает python — видно в шапке, а не догадкой о PATH. */
function pythonLabel() {
  return PYTHON.source === "venv" ? "backend/.venv" : `${PYTHON.exe} (PATH)`;
}

function tail(text, lines = 15) {
  const all = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  return all.slice(-lines).join("\n");
}

function git(...args) {
  const r = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}

function probeInfra() {
  const names = new Set(
    (shell("docker ps --format \"{{.Names}}\"", ".", {}).out || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean),
  );
  return (key) => names.has(INFRA[key].container);
}

function probeTool(step) {
  if (!step.tool) return true;
  const tool = step.tool === "python" ? quotePath(PYTHON.exe) : step.tool;
  return shell(`${tool} --version`, ".", {}).code === 0;
}

/** Версия языка живёт в pin-файле; `engines` в package.json обязан с ним совпадать. */
const PINNED = [
  { label: "node", file: ".nvmrc", command: "node -v" },
  { label: "python", file: ".python-version", command: `${quotePath(PYTHON.exe)} -V` },
];

/**
 * Чистое правило состояний прод-БД: только `migrated` разрешает реальный прогон.
 * Вынесено из проб, чтобы «пустая база — не красное» проверялось тестом, а не
 * только руками на одной машине.
 */
export function classifyCatalogDb({
  containerPresent,
  tablesCount,
  productsPresent,
  alembicVersion,
  codeHead,
}) {
  if (!containerPresent) {
    return {
      state: "absent",
      detail: "нет ktm2000-postgres-prod (прод-БД и storage живут на dev-машине)",
    };
  }
  if (tablesCount === 0) {
    return {
      state: "empty",
      detail: `база ${PROD_DB.database} пуста: в public 0 таблиц (миграции не накатаны)`,
    };
  }
  if (!productsPresent) {
    return {
      state: "unmigrated",
      detail: `база ${PROD_DB.database} не мигрирована: в public ${tablesCount} таблиц, но нет products`,
    };
  }
  // Схема обязана быть на головной миграции репозитория: иначе шаги каталога
  // читают несуществующие колонки (087+) и сверяются со старым срезом данных —
  // это «база не мигрирована», а не дефект каталога.
  if (codeHead && alembicVersion && alembicVersion !== codeHead) {
    return {
      state: "stale",
      detail: `база ${PROD_DB.database} не мигрирована до головы: alembic ${alembicVersion}, в коде ${codeHead}`,
    };
  }
  return { state: "migrated", detail: `база ${PROD_DB.database} мигрирована` };
}

/** Head-ревизии из `backend/alembic/versions` без запуска alembic. */
function repoAlembicHeads(root = ROOT) {
  const dir = join(root, "backend", "alembic", "versions");
  if (!existsSync(dir)) return null;
  const revisions = new Set();
  const revises = new Set();
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".py")).sort()) {
    const text = readFileSync(join(dir, name), "utf8");
    const revision = /^revision[^=]*=\s*["']([^"']+)["']/m.exec(text)?.[1];
    if (!revision) continue;
    revisions.add(revision);
    const down = /^down_revision[^=]*=\s*(.+)$/m.exec(text)?.[1] ?? "";
    for (const match of down.matchAll(/["']([^"']+)["']/g)) revises.add(match[1]);
  }
  const heads = [...revisions].filter((revision) => !revises.has(revision));
  return heads.length ? heads.join(",") : null;
}

function probeProdDatabase() {
  if (!probeInfra()("prod-postgres")) {
    return classifyCatalogDb({ containerPresent: false, tablesCount: 0, productsPresent: false });
  }
  const psql = (sql) =>
    shell(
      `docker exec ${PROD_DB.container} psql -U ${PROD_DB.user} -d ${PROD_DB.database} -A -t -c "${sql}"`,
      ".",
      {},
    );
  const tables = psql("select count(*) from information_schema.tables where table_schema='public'");
  if (tables.code !== 0) {
    return {
      state: "unreadable",
      detail: `psql в ${PROD_DB.container} не ответил: ${tail(tables.out, 3) || "нет вывода"}`,
    };
  }
  const count = Number(tables.out.trim());
  if (!Number.isInteger(count)) {
    return { state: "unreadable", detail: `не разобрать число таблиц в public: ${tables.out.trim()}` };
  }
  if (count === 0) {
    return classifyCatalogDb({ containerPresent: true, tablesCount: 0, productsPresent: false });
  }
  const products = psql("select to_regclass('public.products') is not null");
  if (products.code !== 0) {
    return {
      state: "unreadable",
      detail: `psql в ${PROD_DB.container} не ответил на пробу products: ${tail(products.out, 3) || "нет вывода"}`,
    };
  }
  const versions = psql("select version_num from alembic_version order by version_num");
  if (versions.code !== 0) {
    return {
      state: "unreadable",
      detail: `psql в ${PROD_DB.container} не ответил на пробу alembic_version: ${tail(versions.out, 3) || "нет вывода"}`,
    };
  }
  return classifyCatalogDb({
    containerPresent: true,
    tablesCount: count,
    productsPresent: products.out.trim() === "t",
    alembicVersion: versions.out.trim() || "abs",
    codeHead: repoAlembicHeads(),
  });
}

/**
 * Реестр профилей и обзоры каталога собираются из прод-БД и storage: их нет ни
 * ни в чистом клоне (ADR-0078). Поэтому шаг честно различает три состояния:
 *
 *   нет контейнера          -> not-checked (стенда на этой машине нет);
 *   есть, но база пустая /
 *     не мигрирована        -> not-checked (public пуст или нет products);
 *   мигрированная БД        -> реальный прогон: код 0 — ok, иначе fail.
 *
 * `not-checked` — не «зелёный»: в выводе он так и написан, а `--strict` на нём
 * не краснеет. Иначе отсутствие общего стенда заставляло бы обходить pre-push.
 */
/**
 * Отображение состояния БД в статус шага: всё, кроме `migrated`, — not-checked.
 * `null` означает «можно запускать реальную проверку».
 */
export function catalogDbOutcome(db) {
  if (db.state !== "migrated") {
    return { status: "not-checked", detail: `не проверено: ${db.detail}` };
  }
  return null;
}

function catalogCheck(command, label) {
  const db = probeProdDatabase();
  const precheck = catalogDbOutcome(db);
  if (precheck) return precheck;
  const { code, out, error } = shell(withProjectPython(command), ".", {});
  if (error) return { status: "fail", detail: String(error.message) };
  return code === 0
    ? { status: "ok", detail: `${label}: совпадает с прод-БД` }
    : { status: "fail", detail: `${label}: код ${code}\n${tail(out)}` };
}

function checkPins() {
  const seen = [];
  const bad = [];
  let nodePin = null;
  for (const pin of PINNED) {
    const path = join(ROOT, pin.file);
    if (!existsSync(path)) {
      bad.push(`${pin.file} отсутствует`);
      continue;
    }
    const want = readFileSync(path, "utf8").trim();
    const out = shell(pin.command, ".", {}).out || "";
    const actual = (/\d+\.\d+\.\d+/.exec(out) || [])[0];
    if (!actual) {
      bad.push(`${pin.label}: ${pin.command} не вернул версию`);
      continue;
    }
    if (actual !== want && !actual.startsWith(`${want}.`)) {
      bad.push(`${pin.label} ${actual}, в ${pin.file} закреплено ${want}`);
      continue;
    }
    seen.push(`${pin.label} ${actual} (${pin.file} = ${want})`);
    if (pin.label === "node") nodePin = want;
  }
  if (nodePin) {
    const engines = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).engines || {}).node;
    if (!engines) {
      bad.push("package.json: engines.node нет, а .nvmrc есть — два места разъезжаются");
    } else {
      const min = (/(\d+)/.exec(engines) || [])[1];
      if (min !== nodePin) bad.push(`engines.node ${engines} против .nvmrc ${nodePin}`);
    }
  }
  return { ok: !bad.length, detail: bad.length ? bad.join("; ") : seen.join(", ") };
}

// Список data-шагов один на весь гейт — `scripts/ci/changed-scopes.mjs`:
// pre-push, `gate:data` и ярусы `STEPS` не должны разъезжаться. Расхождение —
// ошибка конфигурации, а не «предупреждение».

export {
  NOT_RUN,
  E2E_STEP,
  INFRA,
  PYTHON,
  pythonLabel,
  probeInfra,
  probeTool,
  withProjectPython,
  shell,
  tail,
  repoAlembicHeads,
};
