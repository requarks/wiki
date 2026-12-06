/**
 * Unix file modes, for the Chmod Calculator (`ToolChmod.vue`).
 *
 * A mode is a plain Number from 0 to 0o7777: the nine permission bits and, above them, setuid
 * (0o4000), setgid (0o2000) and sticky (0o1000). Everything here goes between that number and the
 * ways people write it -- octal, as `chmod 755` takes it, and symbolic, as `ls -l` prints it.
 */

/** The three classes, highest bits first, with the special bit each one carries in `ls -l`. */
export const CLASSES = [
  { id: 'owner', who: 'u', shift: 6, special: 0o4000, mark: 's' },
  { id: 'group', who: 'g', shift: 3, special: 0o2000, mark: 's' },
  { id: 'others', who: 'o', shift: 0, special: 0o1000, mark: 't' }
]

/** The three permissions within a class, as bits of its octal digit. */
export const PERMISSIONS = [
  { id: 'read', letter: 'r', bit: 4 },
  { id: 'write', letter: 'w', bit: 2 },
  { id: 'execute', letter: 'x', bit: 1 }
]

export const SPECIALS = [
  { id: 'setuid', bit: 0o4000 },
  { id: 'setgid', bit: 0o2000 },
  { id: 'sticky', bit: 0o1000 }
]

export const MAX_MODE = 0o7777

/*
  Octal as chmod reads it: up to four digits, right-aligned, so `7` is 0007 and `755` is 0755. A
  fifth digit is accepted only as a leading zero (GNU's `00755`), and `0o` as JavaScript writes it.
*/
const OCTAL = /^(?:0o)?([0-7]{1,4}|0[0-7]{4})$/i

/*
  Symbolic as `ls -l` prints it: nine characters, optionally after the file type (`-`, `d`, `l`, …)
  and before the marker some systems append for an ACL or extended attributes (`+`, `.`, `@`).
*/
const SYMBOLIC = /^[-dlcbpsD]?([r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-])[+.@]?$/

/** The mode written in `text`, octal or symbolic, or null when it is neither. */
export function parseMode(text) {
  const str = text.trim()
  const octal = OCTAL.exec(str)
  if (octal) {
    return Number.parseInt(octal[1], 8)
  }
  const symbolic = SYMBOLIC.exec(str)
  return symbolic ? fromSymbolic(symbolic[1]) : null
}

function fromSymbolic(chars) {
  let mode = 0
  CLASSES.forEach((cls, index) => {
    const [r, w, x] = chars.slice(index * 3, index * 3 + 3)
    if (r === 'r') mode |= 4 << cls.shift
    if (w === 'w') mode |= 2 << cls.shift
    // -> Lowercase s/t is the special bit over execute, uppercase the special bit without it
    if (x === 'x' || x === cls.mark) mode |= 1 << cls.shift
    if (x === cls.mark || x === cls.mark.toUpperCase()) mode |= cls.special
  })
  return mode
}

/** Octal, three digits, or four when a special bit is set -- as one would type it after `chmod`. */
export function toOctal(mode) {
  return mode.toString(8).padStart(mode > 0o777 ? 4 : 3, '0')
}

/** The nine characters `ls -l` prints after the file type, e.g. `rwxr-xr-x` or `rwsr-x--T`. */
export function toSymbolic(mode) {
  return CLASSES.map((cls) => {
    const digit = (mode >> cls.shift) & 7
    const r = digit & 4 ? 'r' : '-'
    const w = digit & 2 ? 'w' : '-'
    let x = digit & 1 ? 'x' : '-'
    if (mode & cls.special) {
      x = digit & 1 ? cls.mark : cls.mark.toUpperCase()
    }
    return r + w + x
  }).join('')
}

/**
 * The mode as chmod's symbolic operand, which sets every class outright: `u=rwx,g=rx,o=rx`.
 * Special bits ride with their class (`u=rwxs`, `o=rwxt`), which chmod accepts the same way.
 */
export function toChmodSymbolic(mode) {
  return CLASSES.map((cls) => {
    const digit = (mode >> cls.shift) & 7
    const letters = PERMISSIONS.filter((perm) => digit & perm.bit)
      .map((perm) => perm.letter)
      .join('')
    return `${cls.who}=${letters}${mode & cls.special ? cls.mark : ''}`
  }).join(',')
}
