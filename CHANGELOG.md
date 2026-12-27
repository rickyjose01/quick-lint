# Changelog

## 2.0.0

In beta. Until the final release, install it with `npm install --save-dev quicklint-react@next`.

### Breaking changes

**Config**

- Arrays in your config now replace the defaults instead of adding to them. `eslint.ignorePatterns` is the exception: it still adds to the defaults.
- An invalid or broken config is now an error. Before, the defaults were used.
- `eslint.extends` is removed. It never had an effect.
- Default ignore patterns now match at any depth, so a folder like `src/build/` is no longer linted.

**Commands**

- `.jsx` files are now linted, so new issues may appear.
- `check` fails when a tool crashes or a file cannot be parsed. `format` also fails on files it cannot parse.
- `lint --staged` and `format --staged` fail when git fails.
- `format` skips files listed in `.prettierignore` and `.gitignore`. `lint` skips files listed in `.gitignore`.
- Undefined variables in JavaScript files are errors. List variables that exist without an import in the new `eslint.globals` option.
- The pre-commit hook also checks `.mjs`, `.cjs`, `.mts` and `.cts` files, and formats CSS, GraphQL, MDX and JSONC files. If your config already has commands for one of these file types, set the new default pattern to `[]` so that they do not run at the same time.
- `report` uses `sonarqube.report` from your config.
- More issues are reported as vulnerabilities instead of code smells.
- `init` keeps your existing config files, needs a `package.json`, and exits with an error when packages cannot be installed.
- `eject` only removes what quicklint added.

**Requirements**

- Node.js 18.18 or later.
- ESLint 9.7 or later. ESLint 10 is not supported yet.
- Supported versions: Prettier 3, Husky 9.1+, lint-staged 15-17, commitlint 19-21, typescript-eslint 8, eslint-plugin-sonarjs 3-4, eslint-plugin-react 7.35+, eslint-plugin-react-hooks 5-7, eslint-plugin-jsx-a11y 6.10+.
- New installs get eslint-plugin-sonarjs 4, which has different default rules. If your project lists version 3, it keeps working.

**Programmatic API**

- `loadConfig()` and `loadConfigFromFile()` throw on an invalid config.
- `deepMerge()` replaces arrays.
- `formatFiles()` can return `success: false`. Results include `failedFiles`.
- `removeHusky()` and `removeIdeConfigs()` only remove what quicklint added.

### Added

- `quicklint format [files...]` formats specific files and folders, and `format --check` works with `--staged`.
- `.quicklint-state.json` records what `init` created, so that `eject` can undo exactly that.
- `init` and `eject` use the package manager of your project: npm, pnpm, Yarn or Bun.
- `lint --max-warnings <n>` and `check --max-warnings <n>`.
- `QuickLintUserConfig` type for config files, in which every option is optional.
- `require('quicklint-react')` works on Node.js versions that can load ES modules that way (20.19, 22.12 and later).
- Misspelled options and rules in your config are reported, and errors in a config file name the file and line.

### Fixed

- quicklint starts when ESLint is not installed yet, so `init` works with Yarn and with `legacy-peer-deps`.
- `init` no longer adds a `prepare` script when Husky could not be installed. It made every later install fail.
- `init` tells you when it finds another Prettier or lint-staged config, instead of adding a second one.
- Git hooks no longer use `npx`, which makes commits about a third faster.
- `init` explains how to activate the git hooks when your project is in a subfolder of the repository.
- Reports contain relative paths and are added to `.gitignore`.
- `quicklint.config.ts` is refused with an explanation instead of being ignored.
- `require()` is no longer an error in CommonJS files, or for images and fonts.
- Commit messages written in an editor are no longer rejected because of git's comment lines.
- `format --check` no longer reports every file in a Windows clone with `core.autocrlf=true`.
- `init` no longer erases VS Code settings that contain comments, resets the pre-commit hook to `npm test`, or overwrites your ESLint and Prettier configs.
- `eject` no longer deletes your own git hooks or uninstalls tools that your project already had, and `npm install` works afterwards.
- `init` installs tool versions that work together.
- `--staged` works in subfolders of a repository.
- `lintStaged.concurrent` has an effect, and git hooks skip tools that are disabled.
- The link printed by `report` works.
- `eslint --format json` output is no longer mixed with quicklint messages.
- Known vulnerabilities in dependencies.

### Upgrading from 1.x

1. Install version 2.
2. If you override an array, such as a lint-staged command list, add back any defaults you still want.
3. Run `npx quicklint init` and commit `.quicklint-state.json`. This also updates the commands in `.lintstagedrc.json`, unless you edited that file.
4. If `.husky/pre-commit` has an `npm test` line that you did not add, delete it. It came from 1.x.
5. Run `npx quicklint check` and fix any new issues.
