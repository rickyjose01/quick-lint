/**
 * Deep merge utility for combining config objects.
 * Objects are merged recursively. Arrays and other values replace the previous value.
 */
export function deepMerge<T extends object>(target: T, ...sources: Array<object | undefined>): T {
  const result = { ...target } as Record<string, unknown>;

  for (const source of sources) {
    for (const [key, value] of Object.entries(source ?? {})) {
      if (value === undefined || key === '__proto__') continue;
      const current = result[key];
      result[key] =
        isPlainObject(current) && isPlainObject(value) ? deepMerge(current, value) : value;
    }
  }

  return result as T;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
