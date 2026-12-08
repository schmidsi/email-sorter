/** The first value that occurs more than once, or undefined. */
export function findDuplicate<T>(values: readonly T[]): T | undefined {
  return values.find((value, i) => values.indexOf(value) !== i);
}
