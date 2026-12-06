/**
 * JSON Pointer (RFC 6901), JSON Patch (RFC 6902) and JSON Merge Patch (RFC 7396), for the JSON
 * Patch tool (`ToolJsonPatch.vue`), plus the other direction: a JSON Patch turning one document into
 * another.
 *
 * Nothing here mutates what it is given. Object members are written with `defineProperty`, so a
 * member named `__proto__` is a member like any other rather than a way to swap an object's
 * prototype.
 */

export class PatchError extends Error {
  /**
   * @param {string} code A key under `tools.jsonPatch.error`.
   * @param {object} [params] Interpolated into that string.
   */
  constructor(code, params = {}) {
    super(code)
    this.code = code
    this.params = params
  }
}

const ARRAY_INDEX = /^(?:0|[1-9][0-9]*)$/

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function setMember(object, key, value) {
  Object.defineProperty(object, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true
  })
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

// POINTER

/**
 * A pointer's reference tokens. The URI fragment form (`#/a%20b`) is accepted as well as the plain
 * string form.
 *
 * @throws {PatchError} `pointerSyntax` or `pointerEscape`.
 */
export function parsePointer(pointer) {
  let str = pointer
  if (str.startsWith('#')) {
    try {
      str = decodeURIComponent(str.slice(1))
    } catch {
      throw new PatchError('pointerSyntax', { pointer })
    }
  }
  if (str === '') {
    return []
  }
  if (!str.startsWith('/')) {
    throw new PatchError('pointerSyntax', { pointer })
  }
  return str
    .slice(1)
    .split('/')
    .map((token) => {
      if (/~(?![01])/.test(token)) {
        throw new PatchError('pointerEscape', { pointer })
      }
      return token.replace(/~1/g, '/').replace(/~0/g, '~')
    })
}

/** A token as the path it was written as, for an error to point at. */
function pathOf(tokens) {
  return tokens.map((token) => `/${token.replace(/~/g, '~0').replace(/\//g, '~1')}`).join('')
}

/**
 * The value a pointer refers to.
 *
 * @throws {PatchError} `notFound` or `badIndex`, naming the path that failed.
 */
export function resolvePointer(doc, tokens) {
  let current = doc
  tokens.forEach((token, depth) => {
    const path = pathOf(tokens.slice(0, depth + 1))
    if (Array.isArray(current)) {
      if (!ARRAY_INDEX.test(token)) {
        throw new PatchError('badIndex', { path })
      }
      const index = Number(token)
      if (index >= current.length) {
        throw new PatchError('notFound', { path })
      }
      current = current[index]
    } else if (isObject(current) && Object.hasOwn(current, token)) {
      current = current[token]
    } else {
      throw new PatchError('notFound', { path })
    }
  })
  return current
}

// PATCH

/** JSON equality: objects by their members regardless of order, arrays in order, numbers by value. */
export function jsonEqual(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => jsonEqual(item, b[i]))
    )
  }
  if (isObject(a) || isObject(b)) {
    if (!isObject(a) || !isObject(b)) return false
    const keys = Object.keys(a)
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && jsonEqual(a[key], b[key]))
    )
  }
  return a === b
}

/** Add `value` at `tokens`, answering the new document (the root is replaced outright). */
function addAt(doc, tokens, value) {
  if (tokens.length === 0) {
    return value
  }
  const parent = resolvePointer(doc, tokens.slice(0, -1))
  const last = tokens.at(-1)
  const path = pathOf(tokens)
  if (Array.isArray(parent)) {
    if (last === '-') {
      parent.push(value)
    } else if (!ARRAY_INDEX.test(last) || Number(last) > parent.length) {
      throw new PatchError('badIndex', { path })
    } else {
      parent.splice(Number(last), 0, value)
    }
  } else if (isObject(parent)) {
    setMember(parent, last, value)
  } else {
    throw new PatchError('notContainer', { path: pathOf(tokens.slice(0, -1)) })
  }
  return doc
}

function removeAt(doc, tokens) {
  if (tokens.length === 0) {
    throw new PatchError('removeRoot')
  }
  resolvePointer(doc, tokens)
  const parent = resolvePointer(doc, tokens.slice(0, -1))
  const last = tokens.at(-1)
  if (Array.isArray(parent)) {
    parent.splice(Number(last), 1)
  } else {
    delete parent[last]
  }
  return doc
}

/** Replace in place, so that an object member keeps its position rather than moving to the end. */
function replaceAt(doc, tokens, value) {
  resolvePointer(doc, tokens)
  if (tokens.length === 0) {
    return value
  }
  const parent = resolvePointer(doc, tokens.slice(0, -1))
  const last = tokens.at(-1)
  if (Array.isArray(parent)) {
    parent[Number(last)] = value
  } else {
    setMember(parent, last, value)
  }
  return doc
}

function member(op, name, index) {
  if (!Object.hasOwn(op, name)) {
    throw new PatchError('missingMember', { index, member: name })
  }
  return op[name]
}

function pointerMember(op, name, index) {
  const pointer = member(op, name, index)
  if (typeof pointer !== 'string') {
    throw new PatchError('missingMember', { index, member: name })
  }
  return parsePointer(pointer)
}

/**
 * A JSON Patch applied, all or nothing: an operation that fails leaves no change behind, and the
 * error says which one (by its index in the patch) and why.
 *
 * @throws {PatchError} With `params.index` set to the failing operation's index.
 */
export function applyPatch(doc, patch) {
  if (!Array.isArray(patch)) {
    throw new PatchError('patchNotArray')
  }
  let result = clone(doc)
  patch.forEach((op, index) => {
    try {
      if (!isObject(op)) {
        throw new PatchError('opNotObject', { index })
      }
      const path = pointerMember(op, 'path', index)
      switch (op.op) {
        case 'add':
          result = addAt(result, path, clone(member(op, 'value', index)))
          break
        case 'remove':
          result = removeAt(result, path)
          break
        case 'replace':
          result = replaceAt(result, path, clone(member(op, 'value', index)))
          break
        case 'move': {
          const from = pointerMember(op, 'from', index)
          // -> A location may not be moved into one of its own children
          if (path.length > from.length && from.every((token, i) => token === path[i])) {
            throw new PatchError('moveIntoChild', { index })
          }
          const value = resolvePointer(result, from)
          if (from.length !== path.length || from.some((token, i) => token !== path[i])) {
            result = addAt(removeAt(result, from), path, value)
          }
          break
        }
        case 'copy': {
          const from = pointerMember(op, 'from', index)
          result = addAt(result, path, clone(resolvePointer(result, from)))
          break
        }
        case 'test':
          if (!jsonEqual(resolvePointer(result, path), member(op, 'value', index))) {
            throw new PatchError('testFailed', { index, path: op.path })
          }
          break
        default:
          throw new PatchError('unknownOp', { index, op: String(op.op ?? '') })
      }
    } catch (err) {
      if (err instanceof PatchError) {
        err.params = { ...err.params, index }
      }
      throw err
    }
  })
  return result
}

// MERGE PATCH

/** RFC 7396 §2, as its pseudocode reads: an object merges member by member, `null` removes, anything else replaces. */
export function applyMergePatch(target, patch) {
  if (!isObject(patch)) {
    return clone(patch)
  }
  const result = isObject(target) ? clone(target) : {}
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      delete result[key]
    } else {
      setMember(
        result,
        key,
        applyMergePatch(Object.hasOwn(result, key) ? result[key] : undefined, value)
      )
    }
  }
  return result
}

// DIFF

/**
 * A JSON Patch turning `from` into `to`. Simple rather than minimal: objects are compared member by
 * member, arrays index by index with what is past the shorter one's end removed from the back or
 * appended, and anything else that differs is replaced.
 */
export function diffToPatch(from, to, tokens = []) {
  if (jsonEqual(from, to)) {
    return []
  }
  const path = pathOf(tokens)
  if (isObject(from) && isObject(to)) {
    const ops = []
    for (const key of Object.keys(from)) {
      if (!Object.hasOwn(to, key)) {
        ops.push({ op: 'remove', path: pathOf([...tokens, key]) })
      }
    }
    for (const [key, value] of Object.entries(to)) {
      if (Object.hasOwn(from, key)) {
        ops.push(...diffToPatch(from[key], value, [...tokens, key]))
      } else {
        ops.push({ op: 'add', path: pathOf([...tokens, key]), value })
      }
    }
    return ops
  }
  if (Array.isArray(from) && Array.isArray(to)) {
    const ops = []
    const common = Math.min(from.length, to.length)
    for (let i = 0; i < common; i++) {
      ops.push(...diffToPatch(from[i], to[i], [...tokens, String(i)]))
    }
    for (let i = from.length - 1; i >= common; i--) {
      ops.push({ op: 'remove', path: pathOf([...tokens, String(i)]) })
    }
    for (let i = common; i < to.length; i++) {
      ops.push({ op: 'add', path: pathOf([...tokens, '-']), value: to[i] })
    }
    return ops
  }
  return [{ op: 'replace', path, value: to }]
}
