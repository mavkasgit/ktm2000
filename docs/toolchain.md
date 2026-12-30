# Тулчейн: чем проверяется и где закреплено

Сводка «какими инструментами и где мы проверяем» — одно место вместо разбросанных
строк в `AGENTS.md` и `docs/testing-guide.md`.

Таблица между маркерами **генерируется из `tools.json`**:

- пересобрать — `npm run toolchain:write`;
- проверить расхождение — `npm run check:registry` (краснеет, если документ
  отстал от реестра либо если строку внутри маркеров поправили руками).

Что значат колонки: «чем» и «закреплено где» — название инструмента и файл, где
стоит его версия; «где исполняется» — стадии (commit, push, gate, manual);
«блокирует» — ненулевой ли у проверки выход; «последний обзор» — дата, когда
запись сверяли с действительностью (порог актуальности — пункт 3 в
`docs/quality/criteria.md`).

Чего этот список не говорит: умеет ли проверка падать (см.
`docs/quality/gates.md`), почему отвергнуты другие инструменты
(`docs/quality/not-adopted.md`) и то, что наличие инструмента в списке ещё не
значит, что он ловит нужную вам ошибку.

<!-- tools:start -->
| id | чем | закреплено где | версия | где исполняется | блокирует | последний обзор |
| --- | --- | --- | --- | --- | --- | --- |
| `ajv` | Ajv (ajv-validator/ajv) | `package.json` | `^8.20.0` | gate | да | 2026-11-03 |
| `alembic` | Alembic (sqlalchemy-org/alembic) | `backend/requirements.txt` | `>=1.20.1` | manual | да | 2026-11-03 |
| `commitlint` | commitlint (conventional-changelog/commitlint) | `mise.toml` | `21.2.4` | commit | да | 2026-11-20 |
| `concurrently` | concurrently (open-cli-tools/concurrently) | `package.json` | `^10.1.0` | manual | нет | 2026-12-09 |
| `coverage` | coverage.py (coveragepy/coveragepy) | `backend/requirements-dev.txt` | `7.18.0` | manual | нет | 2026-12-09 |
| `eslint` | ESLint (eslint/eslint) | `frontend/package.json` | `^10.17.0` | gate | да | 2026-12-09 |
| `lefthook` | Lefthook (evilmartians/lefthook) | `package.json` | `^2.3.2` | commit, push | да | 2026-12-09 |
| `mise` | mise-en-place (jdx/mise) | `mise.toml` | `2026.10.12` | manual | нет | 2026-11-03 |
| `node` | Node.js (nodejs/node) | `mise.toml` | `26.13.0` | gate | да | 2026-11-09 |
| `npm` | npm (npm/cli) | `package.json` | `>=11` | gate | да | 2026-11-09 |
| `osv-scanner` | osv-scanner (google/osv-scanner) | `mise.toml` | `2.7.0` | manual | нет | 2026-11-18 |
| `playwright` | Playwright (microsoft/playwright) | `frontend/package.json` | `^1.66.1` | gate | да | 2026-12-09 |
| `postgres` | PostgreSQL (postgres/postgres) | `infra/compose` | `15-alpine` | gate, manual | да | 2026-11-03 |
| `pytest` | pytest (pytest-dev/pytest) | `backend/requirements-dev.txt` | `9.2.0` | gate | да | 2026-11-09 |
| `pytest-asyncio` | pytest-asyncio (pytest-dev/pytest-asyncio) | `backend/requirements-dev.txt` | `1.5.0` | gate | да | 2026-12-09 |
| `pytest-testmon` | pytest-testmon (tarpas/pytest-testmon) | `backend/requirements-dev.txt` | `2.4.2` | manual | нет | 2026-12-09 |
| `pytest-xdist` | pytest-xdist (pytest-dev/pytest-xdist) | `backend/requirements-dev.txt` | `3.9.0` | gate | да | 2026-11-03 |
| `python` | Python (python/cpython) | `mise.toml` | `3.14.10` | gate | да | 2026-11-09 |
| `ruff` | Ruff (astral-sh/ruff) | `backend/requirements-dev.txt` | `0.17.8` | gate | да | 2026-12-09 |
| `rumdl` | rumdl (rvben/rumdl) | `mise.toml` | `0.3.2` | gate | да | 2026-11-20 |
| `typescript` | TypeScript (microsoft/TypeScript) | `frontend/package.json` | `^5.9.3` | commit, gate | да | 2026-11-09 |
| `typos` | typos (crate-ci/typos) | `mise.toml` | `1.52.0` | gate | да | 2026-12-01 |
| `vitest` | Vitest (vitest-dev/vitest) | `frontend/package.json` | `^5.1.0` | gate | да | 2026-11-09 |
| `vitest-coverage-v8` | @vitest/coverage-v8 (vitest-dev/vitest) | `frontend/package.json` | `^5.1.2` | gate | да | 2026-12-09 |
<!-- tools:end -->
