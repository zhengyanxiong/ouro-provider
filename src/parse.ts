/**
 * Narrow an unknown boundary value to a plain record.
 *
 * @param value - the value to inspect.
 * @returns whether the value is a non-array object.
 */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
