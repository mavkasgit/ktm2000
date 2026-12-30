#!/usr/bin/env node
// Локальные пробники ktm2000 для канонического prove-checks (harness#18):
// каждый вносит одно реальное нарушение, гоняет `gate --only=<шаг>`, ждёт
// узнаваемый красный выход и откатывает дерево. Сами правила прогона, журнала
// и форматов — в scripts/prove-checks.mjs (канон), здесь только данные.

const DEAD_PACKAGE = ["_probe374", "mertvyj", "package"].join("_");

/**
 * Опечатка для пробника тоже собирается из кусков: её литерал в этом файле
 * шаг `typos` находил бы у себя и краснел на чистом дереве.
 */
const PROBE_TYPO = ["te", "h"].join("");

/**
 * `via` — команду шага не выбираем: всегда `gate --only=<шаг>`, чтобы краснел
 * именно гейт. Исключение — шаги, которым нужен strict (warn-only по умолчанию).
 */
export const PROBES = [
  {
    step: "pins",
    mutate: [{ path: ".nvmrc", to: "1.0\n" }],
    expect: /nvmrc|node/i,
    note: "приписанный Node, которого нет на машине",
  },
  {
    step: "registry",
    // Версию берём по id, а не строкой `"version": "0.16.9"`: литерал версии в
    // пробнике устаревает вместе с пином, и пробник молча перестаёт применяться
    // (ровно это случилось после подъёма ruff до 0.17.4 — мутация не находилась).
    mutateJson: [
      {
        path: "tools.json",
        apply: (doc) => {
          doc.tools.find((tool) => tool.id === "rumdl").version = "0.0.0";
        },
      },
    ],
    expect: /rumdl: «0\.0\.0» не найдено|«0\.0\.0» не найдено/,
    note: "версия rumdl в реестре расходится с пином mise.toml — гейт запускал бы не тот линтер, что записан",
  },
  {
    step: "registry",
    // Правка внутри маркеров, а не в колонке версии: любая ручная правка
    // сгенерированной таблицы обязана покраснеть, а строка с id стабильна.
    mutate: [
      {
        path: "docs/toolchain.md",
        from: "| Ruff (astral-sh/ruff) |",
        to: "| Ruff (astral-sh/ruff), поправлено руками |",
      },
    ],
    expect: /отстал от|пересобрать/i,
    note: "сгенерированный тулчейн поправили руками — сверка с реестром обязана покраснеть",
  },
  {
    step: "freshness",
    args: "--strict",
    mutate: [{ path: "tools.json", from: '"pinned_in": "mise.toml"', to: '"pinned_in": "mise-probe357.toml"' }],
    expect: /закреплён в .*probe357/,
    note: "реестр ссылается на несуществующее закрепление; без --strict шаг не блокирует",
  },
  {
    step: "docs-links",
    mutate: [{ path: "docs/quality/hooks.md", from: "## Установка и проверка", to: "## Установка и проверка\n\n[ушедший документ](../no/such/doc.md)\n" }],
    expect: /бит[ыю]/i,
    note: "битая относительная ссылка в документе волны",
  },
  {
    step: "docs-lint",
    write: [
      {
        path: "_probe357_docs_lint.md",
        content: "# Пробник #357\n\nТекст.\n\n```\nбез языка\n```\n",
      },
    ],
    expect: /MD040/i,
    note: "новый Markdown с fence без языка: rumdl отдаёт MD040 и exit 1",
  },
  {
    step: "typos",
    write: [
      {
        path: "_probe357_typos.md",
        content: `# Пробник #357\n\nЛатинская опечатка: ${PROBE_TYPO}.\n`,
      },
    ],
    expect: new RegExp(PROBE_TYPO, "i"),
    note: "новый файл с латинской опечаткой: typos печатает её и отдаёт exit 2",
  },
  {
    step: "adr-index",
    write: [
      {
        path: "docs/adr/0067-probe-number-dubl.md",
        content: '# ADR-0067: Пробник коллизии номеров\n\nДата: 2026-11-03. Статус: принято.\n\n## Контекст\n\nВременный файл: воспроизводит коллизию #390 (два файла с одним номером). Пробник удаляется вместе с прогоном.\n',
      },
    ],
    expect: /дубль номера ADR-0067/,
    note: "второй файл с занятым номером — проверка обязана назвать оба",
  },
  {
    step: "scripts-tests",
    write: [
      {
        path: "scripts/_probe357.test.js",
        content: 'const test = require("node:test");\nconst assert = require("node:assert/strict");\ntest("пробник #357 обязан упасть", () => {\n  assert.equal(1, 2);\n});\n',
      },
    ],
    expect: /fail|1 test failed|✖/i,
    note: "тест с ровно неверным ожиданием",
  },
  {
    step: "labels-check",
    mutate: [{ path: "frontend/src/shared/lib/generated-labels.ts", from: "export const", to: "export const _PROBE357 = 1;\nexport const" }],
    expect: /stale|FAIL/i,
    note: "сгенерированный файл правится руками — сверка обязана покраснеть",
  },
  {
    step: "seeds-validate",
    mutate: [{ path: "backend/app/seeds/route_rule_profiles.py", from: '"route_sections": ["RAW_STOCK"', to: '"route_sections": ["_PROBE357_SECTION"' }],
    expect: /unknown section '_PROBE357_SECTION'/i,
    note: "маршрутный профиль ссылается на участок, которого нет в справочнике",
  },
  {
    step: "profile-settings-manifest",
    mutate: [
      {
        path: "scripts/profile-settings-manifest.json",
        from: '"frontend/src/modules/user-settings/types.ts": "a65d1b90',
        to: '"frontend/src/modules/user-settings/types.ts": "0000dead',
      },
    ],
    expect: /types\.ts|расхожд|stale|измен/i,
    note: "хеш одного файла в манифесте подменён — сверка обязана его назвать",
  },
  {
    step: "compose-audit",
    mutate: [{ path: "infra/compose/docker-compose.dev.yml", from: 'max-size: "20m"', to: 'max-size: "500m"' }],
    expect: /logging|потолок|НЕТ/i,
    note: "потолок лога задран с 20m до 500m — аудит обязан это увидеть",
  },
  {
    step: "osv-allowlist",
    mutate: [
      {
        path: ".github/osv-allowlist.json",
        to: '{\n  "entries": [\n    {\n      "id": "GHSA-probe-3640",\n      "package": "probe@1.0.0",\n      "reason": "пробник",\n      "review_by": "2020-01-01"\n    }\n  ]\n}\n',
      },
    ],
    expect: /просрочено/i,
    note: "исключение аудита с прошедшей датой пересмотра — шаг обязан назвать id и срок (#369)",
  },
  {
    step: "frontend-build",
    mutate: [
      {
        // Псевдоним обязателен: страница уже объявлена в Router через lazyPage,
        // и импорт без псевдонима — не «рост пакета», а конфликт объявлений.
        path: "frontend/src/app/Router.tsx",
        from: "const BackupsPage = lazyPage(",
        to: 'import { RawMaterialsPage as _Probe364Page } from "../features/references/pages/RawMaterialsPage"\nconst BackupsPage = lazyPage(',
      },
      {
        path: "frontend/src/app/Router.tsx",
        from: 'element: <ProtectedRoute allowedRoles={["admin"]}><BackupsPage /></ProtectedRoute>,',
        to: 'element: <ProtectedRoute allowedRoles={["admin"]}><_Probe364Page /></ProtectedRoute>,',
      },
    ],
    expect: /начальный пакет вырос/i,
    note: "статический импорт страницы и её элемент в роутере возвращают раздел в начальный пакет — порог обязан покраснеть (#364)",
  },
  {
    step: "ruff",
    write: [{ path: "backend/_probe357.py", content: 'def broken():\n    return undefined_name_357 + 1\n' }],
    expect: /F821|undefined_name_357/i,
    note: "ссылка на несуществующее имя",
  },
  {
    step: "frontend-types",
    write: [{ path: "frontend/src/_probe357.ts", content: 'export const n: number = "строка вместо числа";\n' }],
    expect: /_probe357|TS\d+/i,
    note: "присваивание строки числу",
  },
  {
    step: "frontend-types-e2e",
    write: [
      {
        path: "frontend/e2e/_probe357.spec.ts",
        content: 'import { test } from "@playwright/test";\n\ntest("пробник #357", async ({ page }) => {\n  const wrong: number = page;\n  void wrong;\n});\n',
      },
    ],
    expect: /_probe357|TS\d+/i,
    note: "страница присвоена числу в e2e-спеке",
  },
  {
    step: "frontend-lint",
    write: [{ path: "frontend/src/_probe357.tsx", content: 'export const Bad = () => {\n  return <div>{\n};\n' }],
    expect: /ошибок ESLint: [1-9]|упал фатально/i,
    note: "незакрытый JSX — ошибка ESLint (тот же класс, что нарушения boundaries) обязана покраснеть, а не утонуть в рэтчете; гейт отдаёт хвост вывода, поэтому сверяем строку с числом ошибок",
  },
  {
    step: "frontend-lint",
    write: [
      {
        path: "frontend/src/_probe372_useeffect_dep.tsx",
        content:
          'import { useEffect, useState } from "react";\n\nexport function Probe372() {\n  const [value] = useState(0);\n  useEffect(() => {\n    void value;\n  }, []);\n  return null;\n}\n',
      },
    ],
    expect: /при потолке 0|файл новый/i,
    note: "новый файл с предупреждением exhaustive-deps — рэтчет обязан назвать файл и потолок 0, а не пропустить рост (#372); тот же шаг краснеет на ошибках (границы FSD)",
  },
  {
    step: "backend-test-count",
    mutate: [
      {
        path: "scripts/test-count-baseline.json",
        to: '{\n  "sources": {\n    "backend": {\n      "collector": "pytest --collect-only -q",\n      "total": 999999,\n      "by_file": {\n        "tests/_probe358_нет_такого_файла.py": 999999\n      }\n    }\n  },\n  "updated": "2026-11-03"\n}\n',
      },
    ],
    expect: /собрано меньше минимума/,
    note: "в baseline записано тестов больше, чем собрано — рэтчет обязан покраснеть (заниженный минимум зелёный — это критерий (в), он покрыт npm run test:scripts)",
  },
  {
    step: "dev-deps",
    args: "--strict",
    // Пакет дописывается в devDependencies по структуре: литерал
    // `"@playwright/test": "^1.60.0"` уехал вместе с обновлением версии, и
    // пробник перестал применяться.
    mutateJson: [
      {
        path: "frontend/package.json",
        apply: (doc) => {
          doc.devDependencies[DEAD_PACKAGE] = "^1.0.0";
        },
      },
    ],
    expect: new RegExp(`${DEAD_PACKAGE}.*не названы`, "s"),
    note: "в devDependencies появляется пакет, который никто не зовёт: проверка обязана назвать его и показать охват просмотра",
  },
  {
    step: "frontend-test-count",
    heavy: true,
    mutate: [
      {
        path: "scripts/test-count-baseline.json",
        to: '{\n  "sources": {\n    "frontend": {\n      "collector": "vitest list",\n      "total": 999999,\n      "by_file": {\n        "src/_probe358_нет_такого_файла.test.ts": 999999\n      }\n    }\n  },\n  "updated": "2026-11-03"\n}\n',
      },
    ],
    expect: /собрано меньше минимума/,
    note: "минимум vitest-набора завышен — рэтчет красный (сбор списка занимает минуту)",
  },
  {
    step: "backend-tests",
    heavy: true,
    write: [
      {
        path: "backend/tests/test_probe357.py",
        content: '"""Пробник #357: проваленное утверждение в основном наборе."""\n\n\ndef test_probe_357_must_fail():\n    assert 1 == 2, "пробник #357 обязан упасть"\n',
      },
    ],
    expect: /1 failed|FAILED test_probe357|assert/i,
    note: "assert False в обычном pytest-файле (полный прогон — минуты)",
  },
  {
    step: "frontend-unit",
    heavy: true,
    write: [
      {
        path: "frontend/src/_probe357.test.ts",
        content: 'import { describe, expect, test } from "vitest";\n\ndescribe("пробник #357", () => {\n  test("обязан упасть", () => {\n    expect(1).toBe(2);\n  });\n});\n',
      },
    ],
    expect: /_probe357|1 failed|FAIL/i,
    note: "vitest с неверным ожиданием (весь набор — минута-две)",
  },
  {
    step: "modern-web",
    write: [
      {
        path: "frontend/src/_probe_mwg.tsx",
        content: 'export function ProbeMwg() {\n  return <input onKeyDown={(e) => { if (e.key === "Enter") save() }} />\n}\n',
      },
    ],
    expect: /новых находок/i,
    note: "Enter-обработчик без isComposing — новая находка сверх базлайна",
  },
  {
    step: "reactuse-diff",
    write: [
      {
        path: "frontend/src/_probe_reactuse.ts",
        content: "export const probe = window.matchMedia('(max-width: 1px)')\n",
      },
    ],
    expect: /ручных примитивов/i,
    note: "новый локальный matchMedia вместо useMediaQuery из ReactUse",
  },
  {
    step: "catalog-photos",
    mutate: [
      {
        path: "docs/catalog/ktm-profile-register.json",
        from: '"photo_full": "products/033_205_full.jpg"',
        to: '"photo_full": "products/_probe357_missing.jpg"',
      },
    ],
    expect: /_probe357_missing|нет в архиве|НЕТ В АРХИВЕ/i,
    note: "реестр ссылается на файл, которого нет в архиве фото и чертежей",
  },
  {
    step: "catalog-register",
    // Генератор снова помечает размер источником «name» — проверка обязана
    // назвать это догадкой из имени, а не измерением (GLOSSARY → «Габарит
    // профиля»).
    mutate: [
      {
        path: "scripts/build-profile-register.py",
        from: '"linear_source": size_source,',
        to: '"linear_source": "name",',
      },
    ],
    expect: /из имени артикула/i,
    note: "генератор снова пишет размер из имени артикула",
    skip_if_no_container: "ktm2000-postgres-prod",
    skip_if_db_unmigrated: {
      container: "ktm2000-postgres-prod",
      user: "ktm2000_user",
      database: "ktm2000_prod",
      migrationsDir: "backend/alembic/versions",
    },
    skip_reason: "нет мигрированной прод-БД: шаг каталога честно not-checked",
  },
  {
    step: "catalog-reviews",
    // Карточки теряют тег раздела (ровно баг 2026-12-02): кнопка обещает 41 и
    // 58 карточек, а фильтр не находит ни одной.
    mutate: [
      {
        path: "scripts/reviews/lengths.py",
        from: '"perim_none" if item["perimeter"] is None else "perim_weak",',
        to: '"perimeter" if item["perimeter"] is None else "perimeter",',
      },
    ],
    expect: /обещает|не находит|тегом раздела/i,
    note: "теги карточек разошлись с кнопками фильтра — проверка рендера краснеет",
    skip_if_no_container: "ktm2000-postgres-prod",
    skip_if_db_unmigrated: {
      container: "ktm2000-postgres-prod",
      user: "ktm2000_user",
      database: "ktm2000_prod",
      migrationsDir: "backend/alembic/versions",
    },
    skip_reason: "нет мигрированной прод-БД: шаг каталога честно not-checked",
  },

  {
    step: "docs-sync",
    mutate: [
      {
        path: "docs/quality/gates.md",
        from: "| `docs-sync` |",
        to: "| `docs-sync-broken` |",
      },
    ],
    expect: /docs-sync.*не в карте|docs-sync-broken/i,
    note: "шаг переименован только в карте защит — docs-sync обязан покраснеть",
  },
  {
    step: "canon-check",
    mutate: [
      {
        path: "scripts/check-docs.mjs",
        from: "#!/usr/bin/env node",
        to: "#!/usr/bin/env node\n// proof: каноническая копия изменена вручную",
      },
    ],
    expect: /sha256 не совпадает|канонический файл изменён/i,
    note: "ручная правка канонической копии scripts/check-docs.mjs расходится с scripts/gate-canon.json",
  },
];

