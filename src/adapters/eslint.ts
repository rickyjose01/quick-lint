/**
 * ESLint adapter — runs ESLint with the resolved config via Node.js API
 */
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import type { Linter } from 'eslint';
import type { QuickLintConfig, LintResult, FileResult } from '../types/index.js';
import { logger } from '../utils/logger.js';
import { getStagedFiles } from '../utils/git.js';
import { findSimilar } from '../utils/similarity.js';

const LINTABLE_FILE = /\.([cm]?[jt]s|[jt]sx)$/;

/** Images, fonts and media. React Native loads them with `require()`. */
const ASSET_IMPORT =
  '\\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico|ttf|otf|woff2?|mp3|mp4|m4a|wav|mov|webm)$';

/** `require()` is normal in CommonJS files, and is how React Native loads assets. */
const REQUIRE_CONFIG: Linter.Config[] = [
  {
    files: ['**/*.{js,jsx,cjs}'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: ['**/*.{ts,tsx}'],
    rules: { '@typescript-eslint/no-require-imports': ['error', { allow: [ASSET_IMPORT] }] },
  },
];

const JS = '{js,jsx,mjs,cjs}';
const JS_FILES = [`**/*.${JS}`];
// ESLint lints everything that a pattern matches, so these must not match data files
const TEST_FILES = [
  `**/*.{test,spec}.${JS}`,
  `**/{__tests__,__mocks__,test,tests}/**/*.${JS}`,
  `**/{jest,vitest}[.-]setup.${JS}`,
  `**/setupTests.${JS}`,
];
const CYPRESS_FILES = [`**/*.cy.${JS}`, `**/cypress/**/*.${JS}`];

/**
 * Report undefined variables in JavaScript. TypeScript finds them itself.
 *
 * It is not known where a file runs, so the globals of browsers and Node.js are all accepted.
 */
async function buildUndefinedVariablesConfig(config: QuickLintConfig): Promise<Linter.Config[]> {
  if (!config.eslint.enabled) return [];
  const { default: globals } = await import('globals');
  const configs: Linter.Config[] = [
    {
      files: JS_FILES,
      languageOptions: {
        globals: { ...globals.node, ...globals.serviceworker, __DEV__: 'readonly' },
      },
      rules: { 'no-undef': 'error' },
    },
    {
      files: TEST_FILES,
      languageOptions: { globals: { ...globals.jest, ...globals.vitest, ...globals.mocha } },
    },
    {
      files: CYPRESS_FILES,
      languageOptions: {
        globals: {
          ...globals.mocha,
          cy: 'readonly',
          Cypress: 'readonly',
          expect: 'readonly',
          assert: 'readonly',
        },
      },
    },
    { languageOptions: { globals: config.eslint.globals } },
  ];
  if (config.eslint.react) {
    configs.push({ files: JS_FILES, rules: { 'react/jsx-no-undef': 'error' } });
  }
  return configs;
}

/** Rule names in the config that do not exist. ESLint itself accepts them when they are "off". */
async function warnAboutUnknownRules(
  config: QuickLintConfig,
  flatConfig: Linter.Config[],
): Promise<void> {
  const { builtinRules } = await import('eslint/use-at-your-own-risk');
  const known = [...builtinRules.keys()];
  const prefixes = new Set<string>();
  for (const { plugins } of flatConfig) {
    for (const [prefix, plugin] of Object.entries(plugins ?? {})) {
      prefixes.add(prefix);
      known.push(...Object.keys(plugin.rules ?? {}).map((name) => `${prefix}/${name}`));
    }
  }

  const names = [
    ...Object.keys(config.eslint.rules),
    ...Object.keys(config.sonarqube.rules).map((name) =>
      name.startsWith('sonarjs/') ? name : `sonarjs/${name}`,
    ),
  ];
  for (const name of new Set(names)) {
    const prefix = name.slice(0, Math.max(0, name.lastIndexOf('/')));
    // Rules of tools that are turned off are not loaded, so they cannot be checked
    if (known.includes(name) || (prefix && !prefixes.has(prefix))) continue;
    const similar = findSimilar(name, known);
    const hint = similar ? `. Did you mean "${similar}"?` : '';
    logger.notice(`Unknown rule "${name}"${hint}`);
  }
}

/**
 * Load ESLint on demand. Not every package manager installs peer dependencies, so `init` has
 * to work without it.
 */
async function loadEslint(): Promise<typeof import('eslint').ESLint> {
  try {
    return (await import('eslint')).ESLint;
  } catch (error) {
    throw new Error('ESLint could not be loaded. Run "npx quicklint init" to install it', {
      cause: error,
    });
  }
}

/**
 * Build the TypeScript plugin configuration or just the parser.
 */
async function buildTypeScriptConfig(config: QuickLintConfig): Promise<Linter.Config[]> {
  if (!config.eslint.typescript) return [];
  const tseslint = await import('typescript-eslint');
  if (config.eslint.enabled) {
    const { recommended } = tseslint.default.configs;
    return [...(recommended as Linter.Config[]), ...REQUIRE_CONFIG];
  }
  return [
    {
      files: ['**/*.ts', '**/*.tsx'],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      languageOptions: { parser: tseslint.default.parser as any },
    },
  ];
}

/**
 * Build the React & React Hooks plugin configuration.
 */
async function buildReactConfig(config: QuickLintConfig): Promise<Linter.Config[]> {
  if (!config.eslint.enabled || !config.eslint.react) return [];

  const reactPlugin = await import('eslint-plugin-react');
  const reactHooksPlugin = await import('eslint-plugin-react-hooks');
  const configs: Linter.Config[] = [];

  configs.push({
    plugins: { react: reactPlugin.default },
    settings: { react: { version: 'detect' } },
    rules: {
      'react/react-in-jsx-scope': 'off',
      'react/prop-types': 'off',
      'react/jsx-uses-react': 'off',
      'react/jsx-no-target-blank': 'error',
      'react/jsx-key': 'error',
      'react/no-unescaped-entities': 'warn',
      'react/no-deprecated': 'warn',
      'react/no-direct-mutation-state': 'error',
      'react/no-array-index-key': 'warn',
    },
  });

  configs.push({
    plugins: { 'react-hooks': reactHooksPlugin.default },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  });

  try {
    const jsxA11yPlugin = await import('eslint-plugin-jsx-a11y');
    configs.push({
      plugins: { 'jsx-a11y': jsxA11yPlugin.default },
      rules: {
        'jsx-a11y/alt-text': 'error',
        'jsx-a11y/anchor-has-content': 'warn',
        'jsx-a11y/anchor-is-valid': 'warn',
        'jsx-a11y/aria-props': 'error',
        'jsx-a11y/aria-role': 'error',
        'jsx-a11y/aria-unsupported-elements': 'error',
        'jsx-a11y/click-events-have-key-events': 'warn',
        'jsx-a11y/heading-has-content': 'warn',
        'jsx-a11y/html-has-lang': 'warn',
        'jsx-a11y/img-redundant-alt': 'warn',
        'jsx-a11y/no-access-key': 'warn',
        'jsx-a11y/no-autofocus': 'warn',
        'jsx-a11y/no-distracting-elements': 'error',
        'jsx-a11y/role-has-required-aria-props': 'error',
        'jsx-a11y/role-supports-aria-props': 'error',
        'jsx-a11y/tabindex-no-positive': 'warn',
      },
    });
  } catch {
    // ignore
  }
  return configs;
}

/**
 * Build the ESLint flat config array from quicklint config.
 * Returns flat config objects that can be passed to ESLint({ overrideConfig }).
 */
export async function buildEslintConfig(config: QuickLintConfig): Promise<Linter.Config[]> {
  const flatConfig: Linter.Config[] = [];

  // Global ignores. The user's patterns come last, so that they can re-include files
  const gitignore = path.join(process.cwd(), '.gitignore');
  if (existsSync(gitignore)) {
    const { includeIgnoreFile } = await import('@eslint/compat');
    flatConfig.push(includeIgnoreFile(gitignore) as Linter.Config);
  }
  flatConfig.push({
    ignores: config.eslint.ignorePatterns,
  });

  // Import globals for browser environment
  const globalsModule = await import('globals');
  const globalVars = globalsModule.default;

  // Base language setup (always needed for React/TS parsing, even if only Sonar is enabled)
  flatConfig.push({
    languageOptions: {
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
      globals: {
        ...globalVars.browser,
      },
    },
  });

  // ESLint only picks up .js, .mjs and .cjs by itself. This entry adds .jsx
  flatConfig.push({ files: JS_FILES });

  // TypeScript support via typescript-eslint
  flatConfig.push(...(await buildTypeScriptConfig(config)));

  // React & React Hooks plugins
  flatConfig.push(...(await buildReactConfig(config)));

  flatConfig.push(...(await buildUndefinedVariablesConfig(config)));

  // SonarJS rules (always included when sonarqube is enabled)
  if (config.sonarqube.enabled) {
    const sonarPlugin = await import('eslint-plugin-sonarjs');
    flatConfig.push(sonarPlugin.default.configs.recommended as Linter.Config);

    // Apply SonarQube rule overrides with correct sonarjs/ prefix
    if (Object.keys(config.sonarqube.rules).length > 0) {
      const mappedSonarRules: Record<string, Linter.RuleEntry> = {};
      for (const [key, val] of Object.entries(config.sonarqube.rules)) {
        const fullKey = key.startsWith('sonarjs/') ? key : `sonarjs/${key}`;
        mappedSonarRules[fullKey] = val as Linter.RuleEntry;
      }
      flatConfig.push({
        rules: mappedSonarRules,
      });
    }
  }

  // User rule overrides (applied last so they take precedence)
  if (config.eslint.enabled && Object.keys(config.eslint.rules).length > 0) {
    flatConfig.push({
      rules: config.eslint.rules,
    });
  }

  return flatConfig;
}

/**
 * Run ESLint on the project.
 */
export async function runEslint(
  config: QuickLintConfig,
  options: {
    fix?: boolean;
    staged?: boolean;
    files?: string[];
  } = {},
): Promise<LintResult> {
  const startTime = Date.now();

  if (!config.eslint.enabled && !config.sonarqube.enabled) {
    return {
      tool: 'eslint',
      success: true,
      errorCount: 0,
      warningCount: 0,
      fixableCount: 0,
      files: [],
      duration: 0,
    };
  }

  const ESLint = await loadEslint();
  const flatConfig = await buildEslintConfig(config);
  await warnAboutUnknownRules(config, flatConfig);

  const eslint = new ESLint({
    overrideConfigFile: true,
    overrideConfig: flatConfig,
    fix: options.fix ?? false,
    cwd: process.cwd(),
    // A project without lintable files is fine, but a misspelled file name is not
    errorOnUnmatchedPattern: Boolean(options.files?.length),
    warnIgnored: false,
  });

  // Determine which files to lint
  let patterns: string[];
  if (options.files && options.files.length > 0) {
    patterns = options.files;
  } else if (options.staged) {
    patterns = getStagedFiles().filter((file) => LINTABLE_FILE.test(file));
    if (patterns.length === 0) {
      logger.info('No staged files to lint');
      return {
        tool: 'eslint',
        success: true,
        errorCount: 0,
        warningCount: 0,
        fixableCount: 0,
        files: [],
        duration: Date.now() - startTime,
      };
    }
  } else {
    patterns = ['.'];
  }

  const results = await eslint.lintFiles(patterns);

  if (options.fix) {
    await ESLint.outputFixes(results);
  }

  // Aggregate results
  let totalErrors = 0;
  let totalWarnings = 0;
  let totalFixable = 0;
  const fileResults: FileResult[] = [];

  for (const result of results) {
    totalErrors += result.errorCount;
    totalWarnings += result.warningCount;
    totalFixable += result.fixableErrorCount + result.fixableWarningCount;

    if (result.messages.length > 0) {
      fileResults.push({
        filePath: result.filePath,
        messages: result.messages.map((msg) => ({
          ruleId: msg.ruleId,
          severity: msg.severity === 2 ? ('error' as const) : ('warning' as const),
          message: msg.message,
          line: msg.line,
          column: msg.column,
          endLine: msg.endLine,
          endColumn: msg.endColumn,
          fix: msg.fix
            ? { range: msg.fix.range as [number, number], text: msg.fix.text }
            : undefined,
        })),
      });
    }
  }

  return {
    tool: 'eslint',
    success: totalErrors === 0,
    errorCount: totalErrors,
    warningCount: totalWarnings,
    fixableCount: totalFixable,
    files: fileResults,
    duration: Date.now() - startTime,
  };
}
