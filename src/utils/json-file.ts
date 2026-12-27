/**
 * Helpers for reading and editing JSON files that belong to the host project.
 *
 * VS Code settings and similar files are JSONC: comments and trailing commas are
 * allowed. They are edited in place so that the user's formatting survives.
 */
import { promises as fs } from 'node:fs';
import { applyEdits, modify, parse, type JSONPath, type ParseError } from 'jsonc-parser';
import { buildPrettierConfig } from '../adapters/prettier.js';
import type { QuickLintConfig } from '../types/index.js';

export type JsonObject = Record<string, unknown>;

export interface JsonEdit {
  path: JSONPath;
  /** `undefined` removes the property. */
  value: unknown;
  /** Append to an array instead of setting a property. */
  append?: boolean;
}

/** Read a text file, or return `null` when it does not exist. Other errors are thrown. */
export async function readTextIfExists(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Parse JSON with comments. Returns `null` when the text is not a valid JSON object. */
export function parseJsonObject(text: string): JsonObject | null {
  const errors: ParseError[] = [];
  const value: unknown = parse(text, errors, { allowTrailingComma: true });
  if (errors.length > 0) return null;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as JsonObject;
}

/** Apply edits to JSON text, leaving comments and untouched properties as they are. */
export function editJson(text: string, edits: JsonEdit[]): string {
  const indent = /^([ \t]+)\S/m.exec(text)?.[1] ?? '  ';
  const usesTabs = indent.startsWith('\t');
  const formattingOptions = {
    insertSpaces: !usesTabs,
    tabSize: usesTabs ? 1 : indent.length,
    eol: text.includes('\r\n') ? '\r\n' : '\n',
  };

  return edits.reduce(
    (current, { path, value, append }) =>
      applyEdits(
        current,
        modify(current, path, value, { formattingOptions, isArrayInsertion: append ?? false }),
      ),
    text,
  );
}

/**
 * Serialize JSON the way Prettier would, so that generated files pass `quicklint format --check`.
 */
export async function stringifyJson(value: unknown, config: QuickLintConfig): Promise<string> {
  const plain = `${JSON.stringify(value, null, 2)}\n`;
  if (!config.prettier.enabled) return plain;

  try {
    const prettier = await import('prettier');
    return await prettier.format(plain, { ...buildPrettierConfig(config), parser: 'json' });
  } catch {
    // Prettier is optional here: unformatted JSON is still valid
    return plain;
  }
}
