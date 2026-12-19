/**
 * Fractional position keys: where a record, a field, a view or a table sits among its siblings.
 *
 * A key is a string, and siblings are ordered by comparing their keys as plain strings (code unit by
 * code unit — never with a locale collator, and in SQL with `COLLATE "C"`). A key can always be made
 * between any two others, so moving one item rewrites that item alone, and two people inserting at
 * the same spot never have to renumber anything. Equal keys are allowed — two inserts can pick the same
 * spot — and are ordered by id after the key, which every reader does ({@link comparePositioned}).
 *
 * The algorithm is David Greenspan's "Implementing Fractional Indexing", as published in
 * rocicorp/fractional-indexing (CC0): a key is a variable-length INTEGER part — its first character
 * says how many digits follow — and an optional FRACTION. Appending past the last key increments the
 * integer, so a table that grows one record at a time keeps keys of two or three characters instead
 * of growing a character every few appends, which a fraction-only scheme does.
 *
 * Shared with the browser (`@backend/records`): this file imports nothing and uses nothing but the
 * language. See `index.ts`.
 */

/** The digits, in ascending order of both value and code unit, which is what makes keys sortable. */
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

/** The integer part of the smallest key there is, which nothing can be placed before. */
const SMALLEST_INTEGER = 'A' + DIGITS[0].repeat(26)

/** The longest key accepted from a client. A key past this is rebalanced, not lengthened. */
export const MAX_POSITION_LENGTH = 255

export class PositionError extends Error {}

function integerLength(head: string): number {
  if (head >= 'a' && head <= 'z') {
    return head.charCodeAt(0) - 'a'.charCodeAt(0) + 2
  }
  if (head >= 'A' && head <= 'Z') {
    return 'Z'.charCodeAt(0) - head.charCodeAt(0) + 2
  }
  throw new PositionError(`Invalid position key head: ${head}`)
}

function integerPart(key: string): string {
  const length = integerLength(key[0])
  if (length > key.length) {
    throw new PositionError(`Invalid position key: ${key}`)
  }
  return key.slice(0, length)
}

/** Whether `key` is a well-formed position key, which is all a key arriving from a client is asked. */
export function isValidPosition(key: unknown): key is string {
  if (typeof key !== 'string' || key.length < 1 || key.length > MAX_POSITION_LENGTH) {
    return false
  }
  try {
    validateKey(key)
    return true
  } catch {
    return false
  }
}

function validateKey(key: string): void {
  if (key === SMALLEST_INTEGER) {
    throw new PositionError(`Invalid position key: ${key}`)
  }
  for (const char of key) {
    if (!DIGITS.includes(char)) {
      throw new PositionError(`Invalid position key: ${key}`)
    }
  }
  const integer = integerPart(key)
  const fraction = key.slice(integer.length)
  if (fraction.at(-1) === DIGITS[0]) {
    throw new PositionError(`Invalid position key: ${key}`)
  }
}

/** A key strictly between two fractions, either of which may be absent (`''` / null for the ends). */
function midpoint(a: string, b: string | null): string {
  if (b !== null && a >= b) {
    throw new PositionError(`${a} >= ${b}`)
  }
  if (a.at(-1) === DIGITS[0] || (b !== null && b.at(-1) === DIGITS[0])) {
    throw new PositionError('Trailing zero')
  }
  if (b !== null) {
    // -> The common prefix is kept as it is, and the midpoint is taken of what follows it
    let n = 0
    while ((a[n] ?? DIGITS[0]) === b[n]) {
      n++
    }
    if (n > 0) {
      return b.slice(0, n) + midpoint(a.slice(n), b.slice(n))
    }
  }
  const digitA = a ? DIGITS.indexOf(a[0]) : 0
  const digitB = b !== null ? DIGITS.indexOf(b[0]) : DIGITS.length
  if (digitB - digitA > 1) {
    return DIGITS[Math.round(0.5 * (digitA + digitB))]
  }
  if (b !== null && b.length > 1) {
    return b.slice(0, 1)
  }
  return DIGITS[digitA] + midpoint(a.slice(1), null)
}

function incrementInteger(x: string): string | null {
  const [head, ...digits] = x.split('')
  let carry = true
  for (let i = digits.length - 1; carry && i >= 0; i--) {
    const d = DIGITS.indexOf(digits[i]) + 1
    if (d === DIGITS.length) {
      digits[i] = DIGITS[0]
    } else {
      digits[i] = DIGITS[d]
      carry = false
    }
  }
  if (!carry) {
    return head + digits.join('')
  }
  if (head === 'Z') {
    return 'a' + DIGITS[0]
  }
  if (head === 'z') {
    return null
  }
  const nextHead = String.fromCharCode(head.charCodeAt(0) + 1)
  if (nextHead > 'a') {
    digits.push(DIGITS[0])
  } else {
    digits.pop()
  }
  return nextHead + digits.join('')
}

function decrementInteger(x: string): string | null {
  const [head, ...digits] = x.split('')
  let borrow = true
  for (let i = digits.length - 1; borrow && i >= 0; i--) {
    const d = DIGITS.indexOf(digits[i]) - 1
    if (d === -1) {
      digits[i] = DIGITS.at(-1)!
    } else {
      digits[i] = DIGITS[d]
      borrow = false
    }
  }
  if (!borrow) {
    return head + digits.join('')
  }
  if (head === 'a') {
    return 'Z' + DIGITS.at(-1)
  }
  if (head === 'A') {
    return null
  }
  const nextHead = String.fromCharCode(head.charCodeAt(0) - 1)
  if (nextHead < 'Z') {
    digits.push(DIGITS.at(-1)!)
  } else {
    digits.pop()
  }
  return nextHead + digits.join('')
}

/**
 * A key that sorts after `a` and before `b`. Null for `a` means "at the start", null for `b` "at the
 * end", and both null "the first key of an empty list".
 *
 * Equal neighbours — two items that landed on the same key — have no key between them; the caller
 * asks with the next DIFFERENT key instead (`positionAfter` / `positionBefore` do).
 */
export function positionBetween(a: string | null, b: string | null): string {
  if (a !== null) {
    validateKey(a)
  }
  if (b !== null) {
    validateKey(b)
  }
  if (a !== null && b !== null && a >= b) {
    throw new PositionError(`${a} >= ${b}`)
  }
  if (a === null) {
    if (b === null) {
      return 'a' + DIGITS[0]
    }
    const ib = integerPart(b)
    const fb = b.slice(ib.length)
    if (ib === SMALLEST_INTEGER) {
      return ib + midpoint('', fb)
    }
    if (ib < b) {
      return ib
    }
    const decremented = decrementInteger(ib)
    if (decremented === null) {
      throw new PositionError('Cannot place a key before the smallest one')
    }
    return decremented
  }
  if (b === null) {
    const ia = integerPart(a)
    const fa = a.slice(ia.length)
    const incremented = incrementInteger(ia)
    return incremented === null ? ia + midpoint(fa, null) : incremented
  }
  const ia = integerPart(a)
  const fa = a.slice(ia.length)
  const ib = integerPart(b)
  const fb = b.slice(ib.length)
  if (ia === ib) {
    return ia + midpoint(fa, fb)
  }
  const incremented = incrementInteger(ia)
  if (incremented === null) {
    throw new PositionError('Cannot increment past the largest key')
  }
  if (incremented < b) {
    return incremented
  }
  return ia + midpoint(fa, null)
}

/**
 * `n` keys in ascending order, all between `a` and `b` — for a paste or an import adding many records
 * at once. Between two bounds they are spread by halving, so the keys stay short however many there
 * are; at an open end they are consecutive integers, which stay short anyway.
 */
export function positionsBetween(a: string | null, b: string | null, n: number): string[] {
  if (n <= 0) {
    return []
  }
  if (n === 1) {
    return [positionBetween(a, b)]
  }
  if (b === null) {
    let current = positionBetween(a, b)
    const result = [current]
    for (let i = 0; i < n - 1; i++) {
      current = positionBetween(current, b)
      result.push(current)
    }
    return result
  }
  if (a === null) {
    let current = positionBetween(a, b)
    const result = [current]
    for (let i = 0; i < n - 1; i++) {
      current = positionBetween(a, current)
      result.push(current)
    }
    return result.reverse()
  }
  const mid = Math.floor(n / 2)
  const middle = positionBetween(a, b)
  return [...positionsBetween(a, middle, mid), middle, ...positionsBetween(middle, b, n - mid - 1)]
}

/** Something with a place among its siblings. */
export interface Positioned {
  id: string
  position: string
}

/** The one order every reader puts siblings in: by key, code unit by code unit, then by id. */
export function comparePositioned(a: Positioned, b: Positioned): number {
  if (a.position !== b.position) {
    return a.position < b.position ? -1 : 1
  }
  if (a.id === b.id) {
    return 0
  }
  return a.id < b.id ? -1 : 1
}

/**
 * A key for an item placed straight after `index` in `sorted` (-1 for the very start), stepping over
 * any neighbours that share a key with the one before it so that a key always exists.
 */
export function positionAt(sorted: Positioned[], index: number): string {
  const before = index >= 0 ? (sorted[index]?.position ?? null) : null
  let after: string | null = null
  for (let i = index + 1; i < sorted.length; i++) {
    if (before === null || sorted[i].position > before) {
      after = sorted[i].position
      break
    }
  }
  return positionBetween(before, after)
}
