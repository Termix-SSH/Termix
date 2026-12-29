import { readFileSync } from "node:fs";
import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import unusedImports from "eslint-plugin-unused-imports";
import tseslint from "typescript-eslint";
import { globalIgnores } from "eslint/config";
import a11y from "./scripts/a11y/eslint-names.mjs";
import limits, { LIST } from "./scripts/eslint-limits.mjs";

const overLimit = JSON.parse(
  readFileSync(new URL(LIST, import.meta.url), "utf8"),
);

// Low layers never reach up. Cycles are check-import-cycles.cjs's job.
// "@/x" or "../x": a folder beside this one, not a file named x further down.
const upTo = "^(@/|(\\.\\./)+)(ui/)?";
const barrel = {
  regex: "(^|/)main-axios(\\.js)?$",
  message: "There is no barrel. Import the file in src/ui/api/ that has it.",
};

export default tseslint.config([
  globalIgnores(["**/dist", "release", "Mobile", "coverage"]),
  { linterOptions: { reportUnusedDisableDirectives: "error" } },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactRefresh.configs.vite,
    ],
    plugins: {
      "react-hooks": reactHooks,
      "unused-imports": unusedImports,
    },
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    rules: {
      "unused-imports/no-unused-imports": "error",
      "unused-imports/no-unused-vars": [
        "error",
        {
          vars: "all",
          varsIgnorePattern: "^_",
          args: "after-used",
          argsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-unused-vars": "off",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-expressions": "warn",
      "no-empty": "warn",
      "no-control-regex": "off",
      "no-useless-assignment": "off",
      "preserve-caught-error": "off",
      "react-hooks/exhaustive-deps": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-refresh/only-export-components": "error",
    },
  },
  {
    // Built once into a bundle, never hot reloaded.
    files: ["phone-frames/**/*.tsx"],
    rules: { "react-refresh/only-export-components": "off" },
  },
  {
    // Registration files: their components are handed to the plugin host and
    // never imported, so hot reload has no export boundary to keep anyway.
    files: [
      "src/main.tsx",
      "src/ui/features/*/index.tsx",
      "src/ui/features/homepage/widgets/*.tsx",
      "src/ui/features/alerts/AlertFeedWidget.tsx",
      "src/ui/features/alerts/muted-host.tsx",
      "src/ui/features/docker/DockerWidget.tsx",
      "src/ui/features/host-metrics/MetricsChartWidget.tsx",
      "src/ui/features/host-status/OnlineHistoryCard.tsx",
      "src/ui/features/ldap/DirectoryForm.tsx",
      "src/ui/features/snippets/SnippetsWidget.tsx",
      "src/ui/shell/tabUtils.tsx",
      "src/ui/plugin-host/testing-host.tsx",
    ],
    rules: { "react-refresh/only-export-components": "off" },
  },
  {
    // Fakes and partial stubs stand in for types far too big to build here.
    files: ["**/tests/**/*.{ts,tsx}", "**/*.test.{ts,tsx}"],
    rules: { "@typescript-eslint/no-explicit-any": "off" },
  },
  {
    // A plugin fixture, built once and never hot reloaded.
    files: ["packages/plugin-sdk/tests/fixtures/**/*.tsx"],
    rules: { "react-refresh/only-export-components": "off" },
  },
  {
    // Frozen at 26.12.1 for old plugins, so it is not rewritten for lint.
    files: ["packages/plugin-kit/**/*.{ts,tsx}"],
    linterOptions: { reportUnusedDisableDirectives: "off" },
    rules: {
      "react-refresh/only-export-components": "off",
      "react-hooks/exhaustive-deps": "off",
      "@typescript-eslint/no-explicit-any": "off",
      "unused-imports/no-unused-vars": "off",
    },
  },
  {
    files: ["src/ui/**/*.tsx"],
    ignores: ["src/ui/tests/**"],
    plugins: { a11y },
    rules: { "a11y/control-name": "error" },
  },
  {
    // Split a file by what it does before it gets this long.
    files: ["src/backend/**/*.ts", "src/ui/**/*.{ts,tsx}"],
    ignores: [
      "src/backend/tests/**",
      "src/backend/database/db/schema.pg.ts",
      "src/backend/database/db/schema.mysql.ts",
    ],
    rules: { "max-lines": ["error", 1500] },
  },
  {
    // Dates and numbers follow the person's settings, not the browser's.
    files: ["src/ui/**/*.{ts,tsx}", "src/types/**/*.ts"],
    ignores: [
      "src/ui/tests/**",
      "src/ui/lib/format.ts",
      "src/types/date-format.ts",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/]",
          message:
            "Use formatDateTime, formatDate, formatTime or formatNumber from @/lib/format.",
        },
        {
          // A formatter made only to check a zone name is fine to disable.
          selector:
            ":matches(NewExpression, CallExpression)[callee.object.name='Intl'][callee.property.name=/^(DateTimeFormat|NumberFormat|RelativeTimeFormat)$/]",
          message:
            "Use @/lib/format, which follows the language and date settings.",
        },
      ],
    },
  },
  {
    // MySQL has no RETURNING clause, and drizzle's mysql-core does not expose
    // the method at all. A bare .returning() is a TypeError there, not a bad
    // query, and it only fails on the engine no test in this repo runs against.
    //
    // 175 call sites were migrated off it. This is what stops number 176.
    // Writes that need rows back go through repositories/returning.ts, which
    // picks one statement or a read-then-write transaction per dialect.
    files: ["src/backend/database/repositories/**/*.ts"],
    ignores: [
      // The two files whose job is to absorb these differences.
      "src/backend/database/repositories/returning.ts",
      "src/backend/database/repositories/mutation-result.ts",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.property.name='returning']",
          message:
            "MySQL has no RETURNING. Use insertReturning/updateReturning/deleteReturning from ./returning.js, or rowsAffected() if you only need a count. Inside a proven sqlite-only branch, disable this rule with a comment saying so.",
        },
        {
          // `||` concatenates on SQLite and Postgres. On MySQL it is logical OR
          // unless the server runs with PIPES_AS_CONCAT, so a folder path built
          // this way silently became 0. Use CONCAT, which all three agree on.
          selector:
            "TaggedTemplateExpression[tag.name='sql'] TemplateElement[value.raw=/\\|\\|/]",
          message:
            "`||` is logical OR on MySQL, not concatenation. Use CONCAT(...).",
        },
        {
          // Postgres and SQLite spell it ON CONFLICT; MySQL spells it ON
          // DUPLICATE KEY and names no columns, so drizzle's mysql-core has no
          // onConflictDoUpdate at all, another TypeError, not a bad query.
          selector: "CallExpression[callee.property.name='onConflictDoUpdate']",
          message:
            "MySQL has no ON CONFLICT. Use upsert() from ./returning.js.",
        },
        {
          // better-sqlite3 puts these on a write result; node-postgres and
          // mysql2 do not, so reading them directly yields undefined, and
          // Number(undefined) is NaN, which reaches the database as the string
          // "NaN" and fails an integer column. Three call sites did exactly
          // this and only broke on Postgres.
          selector:
            "MemberExpression[property.name=/^(lastInsertRowid|changes)$/]",
          message:
            "lastInsertRowid and changes are better-sqlite3 only. Use insertedId() or rowsAffected() from ./mutation-result.js.",
        },
      ],
    },
  },
  {
    // The list of old cases only shrinks, see scripts/eslint-limits.mjs.
    files: [
      "{src,electron,scripts}/**/*.{ts,tsx,js,cjs,mjs}",
      "packages/plugin-sdk/src/**/*.{ts,tsx}",
    ],
    ignores: ["**/tests/**", "**/*.test.*", "**/wasm/**"],
    plugins: { limits },
    rules: {
      "limits/complexity": ["error", { max: 25, list: overLimit }],
      "max-depth": ["error", 5],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: [barrel] }] },
  },
  {
    files: [
      "src/types/**/*.ts",
      "src/ui/{api,app-api,components,contexts,edit-conflict,hooks,i18n,jobs,lib,look,registry,ssh,theme,trash}/**/*.{ts,tsx}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            barrel,
            {
              regex: `${upTo}(features|plugin-host|shell|sidebar)(/|$)`,
              message:
                "A low UI layer can't import features, the plugin host or the shell. Move the shared part down or register it in src/ui/registry/.",
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      "src/backend/{audit,auth,credentials,crypto,edits,hosts,http,jobs,logging,metrics,network,notify,rbac,schedule,tls,trash,utils}/**/*.ts",
      "src/backend/database/repositories/**/*.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            barrel,
            {
              regex: `${upTo}(features/|plugins/(index|runtime|activation)(\\.js)?$)`,
              message:
                "A low backend layer can't import features or the plugin runtime. plugins/loaded.ts says what is loaded.",
            },
          ],
        },
      ],
    },
  },
]);
