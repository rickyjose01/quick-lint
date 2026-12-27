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
- `format` skips files listed in `.prettierignore` and `.gitignore`.
- `report` uses `sonarqube.report` from your config.
- More issues are reported as vulnerabilities instead of code smells.
- `init` keeps your existing config files and needs a `package.json`.
- `eject` only removes what quicklint added.

**Requirements**

- Node.js 18.18 or later.
- ESLint 9.7 or later. ESLint 10 is not supported yet.
- Supported versions: Prettier 3, Husky 9, lint-staged 15-17, commitlint 19-21, typescript-eslint 8, eslint-plugin-sonarjs 3-4, eslint-plugin-react 7.35+, eslint-plugin-react-hooks 5-7, eslint-plugin-jsx-a11y 6.10+.
- New installs get eslint-plugin-sonarjs 4, which has different default rules. If your project lists version 3, it keeps working.

**Programmatic API**

- `loadConfig()` and `loadConfigFromFile()` throw on an invalid config.
- `deepMerge()` replaces arrays.
- `formatFiles()` can return `success: false`. Results include `failedFiles`.
- `removeHusky()` and `removeIdeConfigs()` only remove what quicklint added.

### Added

- `quicklint format [files...]` formats specific files, and `format --check` works with `--staged`.
- `.quicklint-state.json` records what `init` created, so that `eject` can undo exactly that.

### Fixed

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
