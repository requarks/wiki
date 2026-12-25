import { htmlEscape } from './common.ts'
import {
  applyView,
  formatValue,
  visibleFields,
  type FieldContext,
  type FieldDef
} from './records/index.ts'

/** The records of the first view the render shows, for a reader without the app. */
const RENDER_ROW_LIMIT = 200

/**
 * A base's table as HTML: its first view's fields and records, filtered and sorted as the view has
 * them, up to `RENDER_ROW_LIMIT` rows. Every value is escaped here.
 *
 * **One render is served to everybody who may read the base**, so nothing in it may depend on what a
 * page a cell names is called or where it is: some of its readers may not read that page, or it may
 * not be published. A page cell is therefore a link by id, which answers each reader by their own
 * access when it is followed. The ORDER of the rows is held to the same: a view sorted by a page
 * field would otherwise place a hidden page among others whose names are known, and so give its own
 * away. With pages left unnamed, such a sort leaves the records in the table's order.
 *
 * @param table A table of `bases.exportDocument`'s document.
 * @param userNames Display names by user id.
 * @param pageIds The pages that exist, of those the cells name. The rest are left out.
 */
export function renderBaseTable(
  table: any,
  {
    locale,
    userNames,
    pageIds
  }: { locale: string; userNames: Record<string, string>; pageIds: ReadonlySet<string> }
): string {
  if (!table) {
    return ''
  }
  const ctx: FieldContext = {
    locale,
    nameOf: (kind, id) => (kind === 'user' ? (userNames[id] ?? '') : '')
  }
  const view = table.views[0]
  const fields: FieldDef[] = visibleFields(
    table.fields,
    view?.config ?? { fields: [] },
    table.primaryFieldId
  )
  const records = view
    ? applyView(table.records, table.fields, view.config, ctx).records
    : table.records
  const head = fields.map((f) => `<th>${htmlEscape(f.name)}</th>`).join('')
  const rows = records.slice(0, RENDER_ROW_LIMIT).map((record: any) => {
    const cells = fields.map((field) => {
      const value = record.cells[field.id]
      if (field.type === 'page' && value) {
        const links = (Array.isArray(value) ? value : [value])
          .filter((id: string) => pageIds.has(id))
          .map((id: string) => `<a href="/i/${htmlEscape(id)}">Page</a>`)
        return `<td>${links.join(', ')}</td>`
      }
      return `<td>${htmlEscape(formatValue(field, value, ctx, { plain: field.type !== 'date' }))}</td>`
    })
    return `<tr>${cells.join('')}</tr>`
  })
  const more =
    records.length > RENDER_ROW_LIMIT
      ? `<p>${htmlEscape(`${records.length - RENDER_ROW_LIMIT} more records in ${table.name}.`)}</p>`
      : ''
  return `<h2>${htmlEscape(table.name)}</h2><table><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table>${more}`
}
