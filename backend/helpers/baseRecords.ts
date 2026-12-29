import { sql, type SQL } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'
import { baseRecords as baseRecordsTable, baseTables as baseTablesTable } from '../db/schema.ts'

/**
 * The SQL condition for a base's record being there: it exists, and neither it nor its table is in the
 * base's trash. What is kept beside a record rather than in it — its comments, the notifications about
 * them — asks this, since a record deleted keeps its row for a restore.
 *
 * @param recordId A uuid, as a column or an expression
 */
export function liveRecordCondition(recordId: PgColumn | SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM ${baseRecordsTable} live_record
    JOIN ${baseTablesTable} live_table ON live_table.id = live_record."tableId"
    WHERE live_record.id = ${recordId}
      AND live_record."deletedAt" IS NULL AND live_table."deletedAt" IS NULL
  )`
}
