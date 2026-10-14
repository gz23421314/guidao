import { integer, primaryKey, sqliteTable, text, uniqueIndex, index, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";

// 账号密码只保存加盐哈希；首次管理员标记的唯一索引防止并发初始化。
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  username: text("username").notNull().unique(),
  displayName: text("display_name").notNull(),
  salt: text("salt").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("member"),
  mustChangePassword: integer("must_change_password").notNull().default(1),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: text("locked_until"),
  initialAdminMarker: integer("initial_admin_marker"),
  disabledAt: text("disabled_at"),
  createdAt: text("created_at").notNull(),
}, (table) => [uniqueIndex("users_initial_admin_marker_unique").on(table.initialAdminMarker)]);

export const productLines = sqliteTable("product_lines", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  description: text("description").notNull().default(""),
  color: text("color").notNull().default("#e98468"),
  createdAt: text("created_at").notNull(),
  archivedAt: text("archived_at"),
});

export const memberships = sqliteTable("memberships", {
  userId: text("user_id").notNull().references(() => users.id),
  lineId: text("line_id").notNull().references(() => productLines.id),
  role: text("role").notNull().default("member"),
}, (table) => [primaryKey({ columns: [table.userId, table.lineId] })]);

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  lineId: text("line_id").notNull().references(() => productLines.id),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  color: text("color").notNull().default("#e98468"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  archivedAt: text("archived_at"),
}, (table) => [index("projects_line_id_idx").on(table.lineId)]);

export const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id),
  parentTaskId: text("parent_task_id").references((): AnySQLiteColumn => tasks.id),
  requirementId: text("requirement_id").references(() => requirements.id),
  bugId: text("bug_id").references(() => bugs.id),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  status: text("status").notNull().default("todo"),
  priority: text("priority").notNull().default("medium"),
  dueDate: text("due_date").notNull().default(""),
  assigneeId: text("assignee_id").references(() => users.id),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  archivedAt: text("archived_at"),
}, (table) => [index("tasks_project_id_idx").on(table.projectId), index("tasks_parent_task_id_idx").on(table.parentTaskId), index("tasks_requirement_id_idx").on(table.requirementId), index("tasks_bug_id_idx").on(table.bugId)]);

// 路线图与需求直接归属产品线，避免通过可变的项目关联推断权限边界。
export const roadmapItems = sqliteTable("roadmap_items", {
  id: text("id").primaryKey(),
  lineId: text("line_id").notNull().references(() => productLines.id),
  projectId: text("project_id").references(() => projects.id),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  quarter: text("quarter").notNull(),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  status: text("status").notNull().default("planned"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  archivedAt: text("archived_at"),
}, (table) => [index("roadmap_items_line_quarter_idx").on(table.lineId, table.quarter)]);

export const requirements = sqliteTable("requirements", {
  id: text("id").primaryKey(),
  lineId: text("line_id").notNull().references(() => productLines.id),
  roadmapId: text("roadmap_id").references(() => roadmapItems.id),
  projectId: text("project_id").references(() => projects.id),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  priority: text("priority").notNull().default("medium"),
  status: text("status").notNull().default("proposed"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  archivedAt: text("archived_at"),
}, (table) => [index("requirements_line_status_idx").on(table.lineId, table.status), index("requirements_roadmap_id_idx").on(table.roadmapId)]);

// BUG 独立归属产品线；项目仅为可选关联，避免归档项目后丢失问题记录。
export const bugs = sqliteTable("bugs", {
  id: text("id").primaryKey(),
  lineId: text("line_id").notNull().references(() => productLines.id),
  projectId: text("project_id").references(() => projects.id),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  reproduction: text("reproduction").notNull().default(""),
  severity: text("severity").notNull().default("medium"),
  status: text("status").notNull().default("open"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  archivedAt: text("archived_at"),
}, (table) => [index("bugs_line_status_idx").on(table.lineId, table.status), index("bugs_project_id_idx").on(table.projectId)]);

// 发布记录与任务、BUG 分开存储，保留发布时的关联历史。
export const releases = sqliteTable("releases", {
  id: text("id").primaryKey(),
  lineId: text("line_id").notNull().references(() => productLines.id),
  version: text("version").notNull(),
  releaseDate: text("release_date").notNull(),
  notes: text("notes").notNull().default(""),
  createdBy: text("created_by").notNull().references(() => users.id),
  createdAt: text("created_at").notNull(),
}, (table) => [index("releases_line_date_idx").on(table.lineId, table.releaseDate)]);

export const releaseTasks = sqliteTable("release_tasks", {
  releaseId: text("release_id").notNull().references(() => releases.id),
  taskId: text("task_id").notNull().references(() => tasks.id),
}, (table) => [primaryKey({ columns: [table.releaseId, table.taskId] }), index("release_tasks_task_idx").on(table.taskId)]);

export const releaseBugs = sqliteTable("release_bugs", {
  releaseId: text("release_id").notNull().references(() => releases.id),
  bugId: text("bug_id").notNull().references(() => bugs.id),
}, (table) => [primaryKey({ columns: [table.releaseId, table.bugId] }), index("release_bugs_bug_idx").on(table.bugId)]);

// 附件二进制保存在私有 R2；这里只记录授权与下载所需的元数据。
export const attachments = sqliteTable("attachments", {
  id: text("id").primaryKey(),
  lineId: text("line_id").notNull().references(() => productLines.id),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  storageKey: text("storage_key").notNull().unique(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  byteSize: integer("byte_size").notNull(),
  uploadedBy: text("uploaded_by").notNull().references(() => users.id),
  createdAt: text("created_at").notNull(),
}, (table) => [index("attachments_entity_idx").on(table.entityType, table.entityId), index("attachments_line_idx").on(table.lineId)]);

export const sessions = sqliteTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [index("sessions_user_id_idx").on(table.userId)]);

export const auditEvents = sqliteTable("audit_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  actorId: text("actor_id").references(() => users.id),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  lineId: text("line_id"),
  createdAt: text("created_at").notNull(),
}, (table) => [index("audit_events_created_at_idx").on(table.createdAt)]);
