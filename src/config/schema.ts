/**
 * Config validation schema
 */
import { isPlainObject } from '../utils/merge.js';
import { findSimilar } from '../utils/similarity.js';

interface Check {
  expected: string;
  test: (value: unknown) => boolean;
}

const boolean: Check = { expected: 'true or false', test: (v) => typeof v === 'boolean' };
const string: Check = { expected: 'a string', test: (v) => typeof v === 'string' };
const number: Check = { expected: 'a number', test: (v) => typeof v === 'number' };
const object: Check = { expected: 'an object', test: isPlainObject };

const isStringArray = (v: unknown): boolean =>
  Array.isArray(v) && v.every((item) => typeof item === 'string');

const stringArray: Check = { expected: 'an array of strings', test: isStringArray };

function oneOf(...values: string[]): Check {
  return {
    expected: `one of: ${values.join(', ')}`,
    test: (v) => typeof v === 'string' && values.includes(v),
  };
}

function recordOf(expected: string, test: (value: unknown) => boolean): Check {
  return { expected, test: (v) => isPlainObject(v) && Object.values(v).every(test) };
}

/** Prettier options that are not checked, but can be misspelled. */
const PRETTIER_OPTIONS = [
  'arrowParens',
  'bracketSameLine',
  'bracketSpacing',
  'embeddedLanguageFormatting',
  'experimentalOperatorPosition',
  'experimentalTernaries',
  'htmlWhitespaceSensitivity',
  'jsxSingleQuote',
  'objectWrap',
  'plugins',
  'proseWrap',
  'quoteProps',
  'singleAttributePerLine',
  'useTabs',
  'vueIndentScriptAndStyle',
];

/** Checks by section and option. */
const SCHEMA: Record<string, Record<string, Check>> = {
  eslint: {
    enabled: boolean,
    rules: object,
    ignorePatterns: stringArray,
    globals: recordOf(
      "an object of 'readonly', 'writable' or 'off'",
      (v) => typeof v === 'boolean' || ['readonly', 'writable', 'off'].includes(String(v)),
    ),
    react: boolean,
    typescript: boolean,
  },
  prettier: {
    enabled: boolean,
    semi: boolean,
    singleQuote: boolean,
    trailingComma: oneOf('all', 'es5', 'none'),
    tabWidth: number,
    printWidth: number,
    endOfLine: oneOf('lf', 'crlf', 'cr', 'auto'),
  },
  commitlint: {
    enabled: boolean,
    extends: stringArray,
    rules: object,
  },
  sonarqube: {
    enabled: boolean,
    rules: object,
    report: object,
    'report.format': oneOf('html', 'json', 'both'),
    'report.outputDir': string,
  },
  lintStaged: {
    enabled: boolean,
    concurrent: boolean,
    config: recordOf(
      'an object of commands (strings or arrays of strings)',
      (v) => typeof v === 'string' || isStringArray(v),
    ),
  },
  husky: {
    enabled: boolean,
    hooks: recordOf('an object of commands (strings)', (v) => typeof v === 'string'),
  },
  ide: {
    generateConfigs: boolean,
  },
};

function getOption(section: Record<string, unknown>, option: string): unknown {
  return option
    .split('.')
    .reduce<unknown>((value, key) => (isPlainObject(value) ? value[key] : undefined), section);
}

export interface ValidationResult {
  valid: boolean;
  /** Problems that make the config unusable. */
  errors: string[];
  /** Settings that have no effect. */
  warnings: string[];
}

function getSectionErrors(name: string, section: unknown, checks: Record<string, Check>): string[] {
  if (section === undefined) return [];
  if (!isPlainObject(section)) return [`${name} must be an object`];

  return Object.entries(checks)
    .filter(([option, check]) => {
      const value = getOption(section, option);
      return value !== undefined && !check.test(value);
    })
    .map(([option, check]) => `${name}.${option} must be ${check.expected}`);
}

function describeUnknown(name: string, similar: string | undefined): string {
  const hint = similar ? `. Did you mean "${similar}"?` : '';
  return `"${name}" is not a quicklint option and is ignored${hint}`;
}

/** Warn about options that do not exist. */
function getUnknownOptions(name: string, section: unknown): string[] {
  if (!isPlainObject(section)) return [];
  const known = Object.keys(SCHEMA[name]);
  const names = Object.entries(section).flatMap(([key, value]) => {
    // Options such as "report.format" are listed with their path
    const isGroup = known.some((option) => option.startsWith(`${key}.`)) && isPlainObject(value);
    return isGroup ? [key, ...Object.keys(value).map((child) => `${key}.${child}`)] : [key];
  });

  const isPrettier = name === 'prettier';
  const candidates = isPrettier ? [...known, ...PRETTIER_OPTIONS] : known;
  return (
    names
      .filter((option) => !candidates.includes(option) && `${name}.${option}` !== 'eslint.extends')
      .map((option) => ({ option, similar: findSimilar(option, candidates) }))
      // Prettier passes unknown options on to plugins, so only mention likely mistakes
      .filter(({ similar }) => similar ?? !isPrettier)
      .map(({ option, similar }) => describeUnknown(`${name}.${option}`, similar))
  );
}

export function validateConfig(config: unknown): ValidationResult {
  if (!isPlainObject(config)) {
    return { valid: false, errors: ['Config must be an object'], warnings: [] };
  }

  const errors: string[] = [];
  const warnings: string[] = [];

  for (const [name, section] of Object.entries(config)) {
    if (Object.hasOwn(SCHEMA, name)) {
      errors.push(...getSectionErrors(name, section, SCHEMA[name]));
      warnings.push(...getUnknownOptions(name, section));
    } else {
      warnings.push(describeUnknown(name, findSimilar(name, Object.keys(SCHEMA))));
    }
  }

  if (getOption(config, 'eslint.extends') !== undefined) {
    warnings.push('eslint.extends has no effect and can be removed');
  }

  return { valid: errors.length === 0, errors, warnings };
}
