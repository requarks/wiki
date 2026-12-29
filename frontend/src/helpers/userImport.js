import { detectDelimiter, parseDelimited } from '@/helpers/baseClipboard'

/**
 * Reading a list of accounts out of what somebody pasted or picked, for **Import Users**: CSV, the TSV
 * a spreadsheet puts on the clipboard, a JSON array of objects, or bare addresses one to a line.
 *
 * Nothing here decides whether a row is acceptable. That is the server's to say
 * (`models/importUsers.ts`), so that a check and the import itself cannot disagree.
 */

/** What a column can be. `firstName` and `lastName` only exist here: they make up a name. */
export const USER_IMPORT_FIELDS = [
  'email',
  'name',
  'firstName',
  'lastName',
  'password',
  'groups',
  'jobTitle',
  'location',
  'pronouns',
  'locale',
  'timezone'
]

/**
 * The headers each field goes by, lowercased and stripped of everything but letters. Beyond the
 * obvious, the ones Google Workspace (`Email Address [Required]`) and Entra ID (`userPrincipalName`)
 * write in their own user exports.
 */
const HEADER_ALIASES = {
  email: ['email', 'emailaddress', 'mail', 'useremail', 'userprincipalname'],
  name: ['name', 'fullname', 'displayname'],
  firstName: ['firstname', 'givenname'],
  lastName: ['lastname', 'surname', 'familyname'],
  password: ['password'],
  groups: ['groups', 'group', 'usergroups'],
  jobTitle: ['jobtitle', 'title', 'position'],
  location: ['location', 'city', 'office', 'officelocation'],
  pronouns: ['pronouns'],
  locale: ['locale', 'language', 'preferredlanguage'],
  timezone: ['timezone', 'tz']
}

/** Letters and digits nobody misreads. No symbols, so that a spreadsheet never takes one for a formula. */
const PASSWORD_CHARS = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const PASSWORD_LENGTH = 16

/**
 * What a file holds, as text. UTF-8, or the Windows code page Excel saves a plain "CSV" in, which read
 * as UTF-8 would turn every accented name into replacement characters.
 */
export async function readUserFile(file) {
  const bytes = await file.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

function looksLikeEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+$/.test(value.trim())
}

/**
 * The columns and rows a text holds.
 *
 * @param {string} text
 * @param {boolean} [firstRowIsHeader] Whether the first row names the columns. Told from whether it holds
 *   an address when left out. Means nothing for JSON, whose keys are the names.
 * @returns {{ isJson: boolean, hasHeader: boolean, columns: string[], records: { row: number, cells: any[] }[] }}
 *   `row` is where a record is in the source, counted from 1 as a spreadsheet does
 * @throws {Error} For something that starts as JSON and is not a list of objects
 */
export function parseUserSource(text, firstRowIsHeader) {
  const source = text.trim()
  if (source.startsWith('[') || source.startsWith('{')) {
    const list = JSON.parse(source)
    if (!Array.isArray(list) || !list.every((item) => item && typeof item === 'object')) {
      throw new Error('Not a list of objects.')
    }
    const columns = [...new Set(list.flatMap((item) => Object.keys(item)))]
    return {
      isJson: true,
      hasHeader: true,
      columns,
      records: list.map((item, idx) => ({
        row: idx + 1,
        cells: columns.map((key) => item[key] ?? '')
      }))
    }
  }

  const rows = parseDelimited(text, detectDelimiter(source))
    .map((cells, idx) => ({ row: idx + 1, cells }))
    .filter(({ cells }) => cells.some((cell) => cell.trim()))
  const hasHeader = firstRowIsHeader ?? !(rows[0]?.cells ?? []).some(looksLikeEmail)
  const width = Math.max(0, ...rows.slice(0, 100).map(({ cells }) => cells.length))
  return {
    isJson: false,
    hasHeader,
    columns: Array.from({ length: width }, (_, idx) =>
      hasHeader ? (rows[0].cells[idx] ?? '').trim() : ''
    ),
    records: hasHeader ? rows.slice(1) : rows
  }
}

/**
 * Which field each column is, as far as can be told: by its header, and failing that by holding
 * addresses. In a list with no headers, the column beside the addresses is taken for the names.
 *
 * @returns {string[]} One of `USER_IMPORT_FIELDS`, or `skip`, per column
 */
export function guessUserMapping({ columns, records, hasHeader }) {
  const mapping = columns.map(() => 'skip')
  if (hasHeader) {
    columns.forEach((column, idx) => {
      const header = column
        .replace(/\[.*?\]/g, '')
        .toLowerCase()
        .replace(/[^a-z]/g, '')
      const field = USER_IMPORT_FIELDS.find((key) => HEADER_ALIASES[key].includes(header))
      if (field && !mapping.includes(field)) {
        mapping[idx] = field
      }
    })
  }
  if (!mapping.includes('email')) {
    const sample = records.slice(0, 50)
    const idx = columns.findIndex(
      (_, col) =>
        mapping[col] === 'skip' &&
        sample.filter(({ cells }) => looksLikeEmail(cells[col])).length > sample.length / 2
    )
    if (idx >= 0) {
      mapping[idx] = 'email'
    }
  }
  if (!hasHeader && columns.length > 1 && mapping.includes('email')) {
    mapping[mapping.indexOf('skip')] = 'name'
  }
  return mapping
}

/** A cell naming groups: separated by semicolons, bars or line breaks, or by commas when it has none. */
function groupsOf(cell) {
  if (Array.isArray(cell)) {
    return cell.map(String)
  }
  const text = String(cell)
  return text
    .split(/[;|\n]/.test(text) ? /[;|\n]/ : ',')
    .map((name) => name.trim())
    .filter(Boolean)
}

/**
 * The accounts described, as `POST /users/import` takes them. A field left empty is left out.
 *
 * @returns {{ row: number, user: object }[]}
 */
export function usersFromRecords(records, mapping) {
  return records.map(({ row, cells }) => {
    const values = {}
    mapping.forEach((field, idx) => {
      const cell = cells[idx] ?? ''
      if (field === 'skip' || cell === '') {
        return
      }
      if (field === 'groups') {
        values.groups = groupsOf(cell)
      } else {
        // -> A password is kept as it stands: a space may be part of it
        values[field] = field === 'password' ? String(cell) : String(cell).trim()
      }
    })
    const { firstName, lastName, ...user } = values
    user.name ||= [firstName, lastName].filter(Boolean).join(' ')
    return {
      row,
      user: Object.fromEntries(
        Object.entries({ email: '', ...user }).filter(([key, value]) => key === 'email' || value)
      )
    }
  })
}

/** A password from the browser's cryptographic generator, every character equally likely. */
export function generatePassword() {
  const limit = 256 - (256 % PASSWORD_CHARS.length)
  let password = ''
  while (password.length < PASSWORD_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(PASSWORD_LENGTH))) {
      // -> The bytes past the last whole multiple would favour the characters at the start
      if (byte < limit && password.length < PASSWORD_LENGTH) {
        password += PASSWORD_CHARS[byte % PASSWORD_CHARS.length]
      }
    }
  }
  return password
}
