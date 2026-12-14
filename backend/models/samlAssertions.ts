import { createHash } from 'node:crypto'
import { lt, sql } from 'drizzle-orm'
import { samlAssertions as samlAssertionsTable } from '../db/schema.ts'

/**
 * SAML assertions model
 *
 * The replay cache SAML Profiles §4.1.4.5 asks of a service provider: the ID of every assertion a
 * login has accepted, kept until the assertion could no longer be presented anyway. `node-saml` asks
 * it through its cache provider's `saveIfAbsentAsync`, only once the assertion's signature has
 * verified, and refuses the login when the answer is that the assertion was here already. See the
 * SAML module's `flowCache`.
 */
class SamlAssertions {
  /**
   * Remember an assertion, unless it is remembered already.
   *
   * One statement, so that of two copies of an assertion posted at the same moment — to one instance
   * or to two — exactly one is recorded. A row whose time has run out but that the purge has not
   * reached yet is taken over rather than counted as a replay: the assertion it stood for could no
   * longer be accepted, so whatever arrives under the same key now is not that assertion presented
   * again.
   *
   * @param key What `node-saml` names the assertion by: its issuer and its ID
   * @param expiresAtMs When the assertion stops being accepted, as epoch milliseconds
   * @returns `true` if it was recorded, `false` if it had been received before
   */
  async record(key: string, expiresAtMs: number): Promise<boolean> {
    const keyHash = createHash('sha256').update(key).digest('hex')
    const expiresAt = new Date(expiresAtMs)
    const rows = await WIKI.db
      .insert(samlAssertionsTable)
      .values({ keyHash, expiresAt })
      .onConflictDoUpdate({
        target: samlAssertionsTable.keyHash,
        set: { expiresAt },
        setWhere: lt(samlAssertionsTable.expiresAt, sql`now()`)
      })
      .returning({ keyHash: samlAssertionsTable.keyHash })
    return rows.length > 0
  }

  /**
   * Drop the assertions that could no longer be presented.
   *
   * @returns How many rows were dropped
   */
  async purgeExpired(): Promise<number> {
    const result = await WIKI.db
      .delete(samlAssertionsTable)
      .where(lt(samlAssertionsTable.expiresAt, sql`now()`))
    return result.rowCount ?? 0
  }
}

export const samlAssertions = new SamlAssertions()
