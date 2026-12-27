import { eq, sql } from 'drizzle-orm'
import { files as f } from '../db/schema.js'

export async function storageStats(db) {
  const category = sql`CASE
    WHEN ${f.isTrashed} THEN 'trash'
    WHEN ${f.isFolder} THEN 'folders'
    WHEN ${f.mimeType} LIKE 'image/%' THEN 'images'
    WHEN ${f.mimeType} LIKE 'video/%' THEN 'videos'
    ELSE 'other' END`
  const rows = await db.select({
    category: category.as('storage_category'),
    count: sql`COUNT(*)`.mapWith(Number),
    bytes: sql`SUM(IF(${f.isFolder}, 0, ${f.sizeBytes}))`.mapWith(String),
    links: sql`SUM(IF(${f.shareToken} IS NOT NULL AND ${f.permissionState} = 'active'
      AND NOT ${f.isTrashed}, 1, 0))`.mapWith(Number),
  }).from(f).where(eq(f.inScope, true)).groupBy(sql`storage_category`)
  return {
    groups: rows.map(({ category, count, bytes }) => ({ category, count, bytes })),
    links: rows.reduce((total, row) => total + row.links, 0),
  }
}

export async function folderDetails(db, id) {
  // Only traverse active folders. UNION DISTINCT also stops cycles in stale metadata.
  const [[row]] = await db.execute(sql`
    WITH RECURSIVE tree (folder_id) AS (
      SELECT drive_file_id FROM ${f}
      WHERE drive_file_id = ${id} AND in_scope AND is_folder AND NOT is_trashed
      UNION DISTINCT
      SELECT child.drive_file_id FROM ${f} child
      JOIN tree ON child.parent_drive_id = tree.folder_id
      WHERE child.in_scope AND child.is_folder AND NOT child.is_trashed
    )
    SELECT COUNT(IF(item.parent_drive_id = ${id}, 1, NULL)) AS directCount,
           CAST(COALESCE(SUM(item.size_bytes), 0) AS CHAR) AS totalBytes
    FROM ${f} item JOIN tree ON item.parent_drive_id = tree.folder_id
    WHERE item.in_scope AND NOT item.is_folder AND NOT item.is_trashed
  `)
  return { directCount: Number(row.directCount), totalBytes: row.totalBytes }
}
