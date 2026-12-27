/**
 * Config validation schema
 */
import { isPlainObject } from '../utils/merge.js';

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

/**
 * Checks by section and option. Options that are not listed are not checked, so that new
 * Prettier options keep working.
 */
const SCHEMA: Record<string, Record<string, Check>> = {
  eslint: {
    enabled: boolean,
    rules: object,
    ignorePatterns: stringArray,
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

export function validateConfig(config: unknown): ValidationResult {
  if (!isPlainObject(config)) {
    return { valid: false, errors: ['Config must be an object'], warnings: [] };
  }

  const errors: string[] = [];
  const warnings: string[] = [];

  for (const [name, section] of Object.entries(config)) {
    if (Object.hasOwn(SCHEMA, name)) {
      errors.push(...getSectionErrors(name, section, SCHEMA[name]));
    } else {
      warnings.push(`"${name}" is not a quicklint option and is ignored`);
    }
  }

  if (getOption(config, 'eslint.extends') !== undefined) {
    warnings.push('eslint.extends has no effect and can be removed');
  }

  return { valid: errors.length === 0, errors, warnings };
}
