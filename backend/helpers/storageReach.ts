/**
 * Which files a change to a site's storage configuration would put out of reach.
 *
 * A file is only ever looked for on the enabled targets storing its content type, so turning one off,
 * unticking a type or moving the large file threshold can leave files where nothing looks any more.
 * Nothing is deleted by it, but every page using them shows a missing file until it is undone.
 */

/** A target, as far as where a file is looked for is concerned. */
export interface ReachTarget {
  id: string
  isDatabase: boolean
  isEnabled: boolean
  activeTypes: readonly string[]
}

/** Files that share every answer that matters here, counted rather than listed. */
export interface ReachGroup {
  /** The content type they are under the configuration as it stands. */
  typeBefore: string
  /** The content type they would be under the new one, which a moved threshold makes different. */
  typeAfter: string
  /** Whether their bytes are in the database, which is the one copy that is known rather than assumed. */
  inDatabase: boolean
  count: number
}

export interface StorageReach {
  /** Files left with none of the targets that may be holding them. */
  unavailable: number
  /**
   * Files that lose a target holding them and keep another that may not: one enabled after they were
   * uploaded has them only if they were exported to it, and nothing records whether they were.
   */
  unverified: number
}

/**
 * Count the files a change puts out of reach.
 *
 * The database is asked about its own copy and never assumed to have one. Any other target claiming a
 * file's content type is taken to be holding it, for want of a way to know short of reading every
 * file back. A file that cannot be found today is not counted, since the change is not what lost it.
 */
export function storageReach(
  groups: readonly ReachGroup[],
  before: readonly ReachTarget[],
  after: readonly ReachTarget[]
): StorageReach {
  const reach = { unavailable: 0, unverified: 0 }
  for (const group of groups) {
    const readAfter = new Set(
      after
        .filter((target) => target.isEnabled && target.activeTypes.includes(group.typeAfter))
        .map((target) => target.id)
    )
    const holders = before.filter((target) =>
      target.isDatabase
        ? group.inDatabase && target.activeTypes.includes(group.typeBefore)
        : target.isEnabled && target.activeTypes.includes(group.typeBefore)
    )
    const kept = holders.filter((target) => readAfter.has(target.id))
    // -> A copy left in the database by an earlier change is found again once it takes the type back
    const inDatabaseAfter =
      group.inDatabase && after.some((target) => target.isDatabase && readAfter.has(target.id))
    if (kept.length === holders.length || inDatabaseAfter) {
      continue
    }
    reach[kept.length > 0 ? 'unverified' : 'unavailable'] += group.count
  }
  return reach
}
