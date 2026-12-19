/**
 * Bring what the rest of the wiki holds of the bases edited lately up to date — their search text and
 * render, the links their page cells make, their freshness, and their copy in every storage target.
 * See `bases.exportDue`, which decides which are due: quiet for two minutes, or not exported for thirty
 * while edits keep coming.
 */
export async function task(): Promise<void> {
  try {
    const exported = await WIKI.models.bases.exportDue()
    if (exported > 0) {
      WIKI.logger.info(`Exported ${exported} base(s): [ COMPLETED ]`)
    }
  } catch (err: any) {
    WIKI.logger.error('Exporting bases: [ FAILED ]')
    WIKI.logger.error(err.message)
    throw err
  }
}
