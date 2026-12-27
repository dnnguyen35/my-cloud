import { sql } from 'drizzle-orm'
import {
  mysqlTable,
  bigint,
  varchar,
  boolean,
  datetime,
  tinyint,
  mysqlEnum,
  json,
  text,
  char,
  index,
  check,
  customType,
} from 'drizzle-orm/mysql-core'

const large = (name) => bigint(name, { mode: 'bigint', unsigned: true })
const binary = (name, length, charset = 'ascii') =>
  customType({
    dataType: () => `varchar(${length}) CHARACTER SET ${charset} COLLATE ${charset}_bin`,
  })(name)
const created = (name) =>
  datetime(name)
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`)

export const appUsers = mysqlTable(
  'app_users',
  {
    id: large('id').autoincrement().primaryKey(),
    email: binary('email', 254, 'utf8mb4').notNull().unique(),
    googleSub: binary('google_sub', 255).unique(),
    role: mysqlEnum('role', ['admin', 'member']).notNull().default('member'),
    drivePermissionId: varchar('drive_permission_id', { length: 255 }),
    driveAccessState: mysqlEnum('drive_access_state', [
      'pending',
      'granted',
      'revoking',
      'revoked',
      'review',
    ])
      .notNull()
      .default('pending'),
    status: mysqlEnum('status', ['active', 'blocked', 'removed']).notNull().default('active'),
    adminSlot: tinyint('admin_slot')
      .generatedAlwaysAs(sql`CASE WHEN role='admin' THEN 1 ELSE NULL END`, { mode: 'stored' })
      .unique(),
    authVersion: large('auth_version')
      .notNull()
      .default(sql`1`),
    recentItems: json('recent_items'),
    createdAt: created('created_at'),
  },
  (t) => [check('active_admin', sql`${t.role} <> 'admin' OR ${t.status}='active'`)],
)

export const files = mysqlTable(
  'files',
  {
    id: bigint('id', { mode: 'bigint' }).autoincrement().primaryKey(),
    driveFileId: binary('drive_file_id', 128).notNull().unique(),
    parentDriveId: binary('parent_drive_id', 128),
    name: varchar('name', { length: 255 }).notNull(),
    searchName: varchar('search_name', { length: 512 }).notNull(),
    fileExt: varchar('file_ext', { length: 255 }),
    mimeType: varchar('mime_type', { length: 255 }).notNull(),
    isFolder: boolean('is_folder').notNull().default(false),
    sizeBytes: bigint('size_bytes', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    isTrashed: boolean('is_trashed').notNull().default(false),
    isStarred: boolean('is_starred').notNull().default(false),
    shareToken: binary('share_token', 32).unique(),
    albumSourceId: binary('album_source_id', 128),
    appPermissionId: varchar('app_permission_id', { length: 255 }),
    permissionState: varchar('permission_state', { length: 24 }).notNull().default('private'),
    shareJob: json('share_job'),
    autoShareNew: boolean('auto_share_new').notNull().default(false),
    lastOpenedAt: datetime('last_opened_at'),
    uploadedAt: datetime('uploaded_at'),
    folderColor: char('folder_color', { length: 7 }),
    coverDriveId: binary('cover_drive_id', 128),
    md5Checksum: char('md5_checksum', { length: 32 }),
    inScope: boolean('in_scope').notNull().default(true),
    createdAt: created('created_at'),
  },
  (t) => [
    index('idx_extension').on(t.inScope, t.isTrashed, t.fileExt),
    index('idx_duplicates').on(t.md5Checksum, t.sizeBytes),
    index('idx_album').on(t.albumSourceId, t.permissionState),
    index('idx_pending').on(t.permissionState),
    index('idx_parent_active').on(t.isTrashed, t.parentDriveId, t.isFolder, t.createdAt),
  ],
)
export const syncState = mysqlTable('sync_state', {
  id: tinyint('id').primaryKey(),
  drivePageToken: text('drive_page_token'),
  scanProgress: json('scan_progress'),
  operationProgress: json('operation_progress'),
  thumbMonth: char('thumb_month', { length: 7 }),
  thumbBytes: large('thumb_bytes')
    .notNull()
    .default(sql`0`),
  updatedAt: created('updated_at'),
})
