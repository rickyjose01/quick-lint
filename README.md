# ⚡ quicklint

**Unified code quality orchestrator for React** — ESLint, Prettier, Husky, Commitlint & SonarQube analysis in one package with zero configuration.

---

## Why quicklint?

Managing code quality across React projects is painful:

- **Multiple packages** to install (`eslint`, `prettier`, `husky`, `@commitlint/cli`, etc.)
- **Multiple config files** (`eslint.config.js`, `.prettierrc`, `.commitlintrc`, etc.)
- **Version mismatches** across projects
- **SonarQube** requires a cloud server or VS Code plugin

quicklint solves all of this with **one install, one config file, zero overhead**.

```bash
npm install quicklint-react --save-dev
npx quicklint init
```

With another package manager, use `pnpm add -D`, `yarn add -D` or `bun add -d` instead. `init` uses the same package manager for everything else it installs.

That's it. Your project now has:

- ✅ ESLint with React + TypeScript + SonarJS rules
- ✅ JSX accessibility checks (alt text, ARIA roles, etc.)
- ✅ Prettier with opinionated defaults + format-on-save
- ✅ Husky git hooks (pre-commit lint, commit message validation)
- ✅ Lint-Staged for blazingly fast pre-commit hooks
- ✅ Commitlint with conventional commits
- ✅ SonarQube-style analysis with HTML report generation
- ✅ IDE integration (VS Code, IntelliJ, WebStorm) — linting works in real-time

---

## Quick Start

```bash
# Install
npm install quicklint-react --save-dev

# Initialize (creates config, installs deps, sets up hooks & IDE)
npx quicklint init

# Run all quality checks
npx quicklint check

# Lint only
npx quicklint lint

# Format code
npx quicklint format

# Generate SonarQube report
npx quicklint report
```

---

## Commands

| Command                              | Description                                            |
| ------------------------------------ | ------------------------------------------------------ |
| `quicklint init`                     | Scaffold config file, install deps, set up hooks & IDE |
| `quicklint lint`                     | Run ESLint + SonarJS analysis                          |
| `quicklint lint --fix`               | Auto-fix lint issues                                   |
| `quicklint lint [files...]`          | Lint specific files or folders                         |
| `quicklint lint --staged`            | Only lint staged files (for pre-commit hooks)          |
| `quicklint lint --max-warnings <n>`  | Fail when there are more than `n` warnings             |
| `quicklint format`                   | Format all files with Prettier                         |
| `quicklint format [files...]`        | Format specific files or folders                       |
| `quicklint format --staged`          | Only format staged files                               |
| `quicklint format --check`           | Check formatting without writing                       |
| `quicklint check`                    | Run all quality checks (lint + format + SonarQube)     |
| `quicklint check --max-warnings <n>` | Same, and fail when there are more than `n` warnings   |
| `quicklint report`                   | Generate SonarQube-style HTML report                   |
| `quicklint report -f json`           | Generate JSON report                                   |
| `quicklint report -f both`           | Generate both HTML and JSON                            |
| `quicklint commitlint --edit <file>` | Validate commit message (used by hooks)                |
| `quicklint eject`                    | Remove what quicklint added and uninstall the package  |

---

## Configuration

quicklint works out of the box with **zero configuration**. If you need to customize, edit the config file that `init` created (`quicklint.config.js`, or `quicklint.config.mjs` if your package is not an ES module):

```js
/** @type {import('quicklint-react').QuickLintUserConfig} */
export default {
  eslint: {
    enabled: true,
    react: true,
    typescript: true,
    rules: {
      'no-console': 'warn',
    },
    ignorePatterns: ['**/generated/'], // added to the defaults (node_modules, dist, ...)
    globals: { gtag: 'readonly' }, // variables that exist without an import
  },

  prettier: {
    semi: true,
    singleQuote: true,
    trailingComma: 'all',
    tabWidth: 2,
    printWidth: 100,
  },

  commitlint: {
    enabled: true,
    rules: {
      // Override conventional commit rules
    },
  },

  sonarqube: {
    enabled: true,
    rules: {
      // Override SonarJS rules
    },
    report: {
      format: 'html', // 'html', 'json', or 'both'
      outputDir: './reports',
    },
  },

  husky: {
    enabled: true,
    hooks: {
      'pre-commit': 'lint-staged',
      'commit-msg': 'quicklint commitlint --edit "$1"',
    },
  },

  lintStaged: {
    enabled: true,
    concurrent: true,
    config: {
      '*.{js,jsx,ts,tsx}': ['quicklint lint --fix', 'quicklint format'],
      '*.{json,md,html,yml,yaml}': ['quicklint format'],
      '*.{mjs,cjs,mts,cts}': ['quicklint lint --fix', 'quicklint format'],
      '*.{css,scss,less,jsonc,mdx,htm,graphql,gql}': ['quicklint format'],
    },
  },

  ide: {
    generateConfigs: true,
  },
};
```

Only specify what you want to override — everything else uses production-ready defaults. Objects are merged with the defaults. Arrays replace them, except for `eslint.ignorePatterns`, which adds to them.

If the config is invalid, every command stops with an error that names the option.

The config file must be JavaScript, JSON or YAML. `quicklint.config.ts` is not supported.

`quicklint lint` and `quicklint format` skip files listed in `.gitignore`. `quicklint format` also respects `.prettierignore`.

> ⚠️ **After changing Prettier, Husky, lint-staged, or IDE settings** in your quicklint config, you **must** run `npx quicklint init` again to synchronize the generated config files with your project.

> 💡 **After changing ESLint or SonarQube rules**, restart the ESLint server in your IDE (`Ctrl+Shift+P` → "ESLint: Restart ESLint Server") for the changes to take effect.

---

## How IDE Integration Works

When you run `quicklint init`, it generates thin proxy config files and configures your editor:

| Generated File            | Purpose                                           |
| ------------------------- | ------------------------------------------------- |
| `eslint.config.mjs`       | Re-exports ESLint + SonarJS config from quicklint |
| `.prettierrc.json`        | Prettier options for the editor extension         |
| `.vscode/settings.json`   | Enables format-on-save, ESLint flat config        |
| `.vscode/extensions.json` | Recommends ESLint + Prettier extensions           |

If you already have a Prettier config, move its options to `prettier` in your quicklint config: `quicklint format` does not read `.prettierrc` files.

Your own files are never overwritten: `init` keeps existing config files, and only adds missing entries to `.vscode/` files and git hooks. What it created is recorded in `.quicklint-state.json`. Commit that file, because `eject` uses it.

The `eslint.config.mjs` proxy is intentionally short — a few lines that import from `quicklint`:

```js
import { loadConfig, buildEslintConfig } from 'quicklint-react';
const config = await loadConfig();
export default await buildEslintConfig(config);
```

This gives your IDE **real-time ESLint + SonarJS feedback** and **Prettier format-on-save** with no additional setup.

> **Tip:** These files are safe to commit if you want consistent IDE behavior across the team.

### Troubleshooting IDE Integration

**1. ESLint is crashing or not working immediately after `init`**
When you run `npx quicklint init`, it installs `quicklint-react` as a dev dependency. If your IDE was already open, the ESLint server might try to read the config before the installation finishes and crash.
**Fix:** Reload your IDE window (VS Code: `Ctrl+Shift+P` → "Developer: Reload Window" or "ESLint: Restart ESLint Server").

**2. I changed `quicklint.config.js` but the IDE behavior didn't update**
The ESLint language server caches configurations heavily for performance. It does not auto-detect changes to our custom `quicklint.config.js` file.
**Fix:** Restart the ESLint server (`Ctrl+Shift+P` → "ESLint: Restart ESLint Server") or reload your IDE window.

---

## SonarQube Analysis

quicklint includes `eslint-plugin-sonarjs` (200+ rules by SonarSource) and runs analysis locally — no server needed.

```bash
# Run analysis and generate HTML report
npx quicklint report

# The report is saved to ./reports/sonarqube-report.html
```

The report categorizes issues as:

- 🐛 **Bugs** — code that is demonstrably wrong
- 🔒 **Vulnerabilities** — security-related issues
- 🔧 **Code Smells** — maintainability issues

---

## Ejecting

If you want to remove quicklint from your project:

```bash
# Preview what will be removed
npx quicklint eject --dry-run

# Remove all config files and uninstall
npx quicklint eject

# Remove config files but keep peer dependencies installed
npx quicklint eject --keep-deps
```

This removes the quicklint config, the generated files, quicklint's commands in your git hooks, and the packages that `init` installed. Files, hooks and packages that you added yourself are kept, and so are the settings in `.vscode/`.

---

## Programmatic API

```js
import { loadConfig, runEslint, checkFormatting, runSonarAnalysis } from 'quicklint-react';

const config = await loadConfig();

// Run ESLint
const lintResult = await runEslint(config);

// Check formatting
const formatResult = await checkFormatting(config);

// SonarQube analysis
const sonarResult = await runSonarAnalysis(config);
```

---

## What's Included

| Tool                      | Version | Purpose                       |
| ------------------------- | ------- | ----------------------------- |
| ESLint                    | ^9.20   | JavaScript/TypeScript linting |
| Prettier                  | ^3.5    | Code formatting               |
| Husky                     | ^9.1    | Git hooks                     |
| Lint-Staged               | ^15.5   | Fast pre-commit formatting    |
| Commitlint                | ^19.6   | Commit message validation     |
| eslint-plugin-sonarjs     | ^4.2    | SonarQube rules (200+)        |
| eslint-plugin-react       | ^7.37   | React-specific rules          |
| eslint-plugin-react-hooks | ^5.1    | React hooks rules             |
| eslint-plugin-jsx-a11y    | ^6.0    | JSX accessibility rules       |
| typescript-eslint         | ^8.24   | TypeScript support            |

`init` installs these versions, which are tested together. Versions that your project already has are not changed.

---

## Upgrading from 1.x

The [changelog](https://github.com/rickyjose01/quick-lint/blob/main/CHANGELOG.md) lists every change. The most important ones:

- Arrays in your config now replace the defaults instead of adding to them, except for `eslint.ignorePatterns`.
- An invalid config is now an error. Before, quicklint used the defaults without failing.
- `.jsx` files are now linted, so new issues may show up.
- `check` now fails when a tool crashes or a file cannot be parsed.
- `eslint.extends` never had an effect and has been removed.
- Run `npx quicklint init` once to update the generated files and record what quicklint manages. If `.husky/pre-commit` contains an `npm test` line that you did not add, delete it: it came from 1.x.

---

## Requirements

- Node.js >= 18.18
- Git (for Husky hooks)
- ESLint 9. ESLint 10 is not supported yet, because `eslint-plugin-react` and `eslint-plugin-jsx-a11y` do not support it. Create React App 5 needs ESLint 8, so quicklint cannot be installed next to it.

### Projects in a subfolder of a git repository

Husky sets up hooks for a whole repository. If your `package.json` is in a subfolder such as `web/`, `init` creates the hooks but does not activate them, and prints the `prepare` script that does. Run it once with `npm run prepare`. The hooks then run for every commit in the repository.

---

## License

MIT
