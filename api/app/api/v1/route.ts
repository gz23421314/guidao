import { allowedOrigin, clearSession, createSession, currentAccount, database, hashPassword, json, passwordValid, publicAccount, rejectCrossOrigin, runtimeSetting, verifyPassword, type Account } from "@/lib/workbench-auth";

export const dynamic = "force-dynamic";

type Payload = Record<string, unknown>;
type DbRow = Record<string, string | number | null>;

class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();
const get = (payload: Payload, key: string, max: number, required = false): string => {
  const value = typeof payload[key] === "string" ? payload[key].trim() : "";
  if (value.length > max || (required && !value)) throw new ApiError(400, `${key} 填写不正确`);
  return value;
};
const validId = (value: string) => /^[a-f\d-]{36}$/i.test(value);
const requireId = (payload: Payload, key: string): string => {
  const value = get(payload, key, 36, true);
  if (!validId(value)) throw new ApiError(400, "记录标识无效");
  return value;
};
const audit = (actorId: string, action: string, entityType: string, entityId: string, lineId: string | null = null) =>
  database().prepare("INSERT INTO audit_events (actor_id, action, entity_type, entity_id, line_id, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(actorId, action, entityType, entityId, lineId, now());

function requireAdmin(account: Account): void {
  if (account.role !== "admin") throw new ApiError(403, "仅管理员可执行此操作");
}

// 所有项目与任务读写都使用服务端成员关系校验，前端筛选不能替代授权。
async function requireLine(account: Account, lineId: string, manager = false): Promise<void> {
  if (account.role === "admin") return;
  const membership = await database().prepare("SELECT role FROM memberships WHERE user_id = ? AND line_id = ?")
    .bind(account.id, lineId).first<{ role: string }>();
  if (!membership || (manager && membership.role !== "manager")) throw new ApiError(403, "没有该产品线的操作权限");
}

async function projectRow(projectId: string): Promise<{ id: string; lineId: string; updatedAt: string } | null> {
  return await database().prepare("SELECT id, line_id AS lineId, updated_at AS updatedAt FROM projects WHERE id = ? AND archived_at IS NULL")
    .bind(projectId).first<{ id: string; lineId: string; updatedAt: string }>();
}

async function taskRow(taskId: string): Promise<{ id: string; lineId: string; projectId: string; parentTaskId: string | null; requirementId: string | null; bugId: string | null; updatedAt: string } | null> {
  return await database().prepare(`SELECT t.id, t.project_id AS projectId, t.parent_task_id AS parentTaskId,
    t.requirement_id AS requirementId, t.bug_id AS bugId, p.line_id AS lineId, t.updated_at AS updatedAt FROM tasks t
    JOIN projects p ON p.id = t.project_id WHERE t.id = ? AND t.archived_at IS NULL AND p.archived_at IS NULL`)
    .bind(taskId).first<{ id: string; lineId: string; projectId: string; parentTaskId: string | null; requirementId: string | null; bugId: string | null; updatedAt: string }>();
}

async function roadmapRow(roadmapId: string): Promise<{ id: string; lineId: string; updatedAt: string } | null> {
  return await database().prepare("SELECT id, line_id AS lineId, updated_at AS updatedAt FROM roadmap_items WHERE id = ? AND archived_at IS NULL")
    .bind(roadmapId).first<{ id: string; lineId: string; updatedAt: string }>();
}

async function requirementRow(requirementId: string): Promise<{ id: string; lineId: string; updatedAt: string } | null> {
  return await database().prepare("SELECT id, line_id AS lineId, updated_at AS updatedAt FROM requirements WHERE id = ? AND archived_at IS NULL")
    .bind(requirementId).first<{ id: string; lineId: string; updatedAt: string }>();
}

async function bugRow(bugId: string): Promise<{ id: string; lineId: string; updatedAt: string } | null> {
  return await database().prepare("SELECT id, line_id AS lineId, updated_at AS updatedAt FROM bugs WHERE id = ? AND archived_at IS NULL")
    .bind(bugId).first<{ id: string; lineId: string; updatedAt: string }>();
}

// 关联项目或路线图时再次核对产品线，防止管理员误关联或成员构造跨线 ID。
async function requirePlanningLinks(lineId: string, projectId: string | null, roadmapId: string | null = null): Promise<void> {
  if (projectId) {
    const project = await projectRow(projectId);
    if (!project || project.lineId !== lineId) throw new ApiError(400, "关联项目不属于当前产品线");
  }
  if (roadmapId) {
    const roadmap = await roadmapRow(roadmapId);
    if (!roadmap || roadmap.lineId !== lineId) throw new ApiError(400, "关联路线图目标不属于当前产品线");
  }
}

function validCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function bootstrapAllowed(request: Request): Promise<boolean> {
  const owner = runtimeSetting("BOOTSTRAP_OWNER_EMAIL").toLowerCase();
  const email = request.headers.get("oai-authenticated-user-email")?.toLowerCase();
  const local = ["127.0.0.1", "localhost"].includes(new URL(request.url).hostname);
  return Boolean(email && (owner && email === owner || local && email === "seedy@sites.test"));
}

async function setupStatus(request: Request): Promise<Response> {
  const row = await database().prepare("SELECT COUNT(*) AS total FROM users").first<{ total: number }>();
  const initialized = Number(row?.total || 0) > 0;
  return json(request, { initialized, canSetup: !initialized && await bootstrapAllowed(request) });
}

async function setupAdmin(request: Request, payload: Payload): Promise<Response> {
  if (!await bootstrapAllowed(request)) throw new ApiError(403, "仅站点拥有者可初始化管理员");
  const row = await database().prepare("SELECT COUNT(*) AS total FROM users").first<{ total: number }>();
  if (Number(row?.total || 0) > 0) throw new ApiError(409, "管理员已完成初始化");
  const username = get(payload, "username", 40, true).toLowerCase();
  const displayName = get(payload, "displayName", 60, true);
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new ApiError(400, "登录账号需为 3–40 位英文、数字或 ._-");
  if (!passwordValid(payload.password)) throw new ApiError(400, "管理员密码需为 12–128 位");
  const password = await hashPassword(payload.password);
  const userId = id();
  await database().prepare(`INSERT INTO users
    (id, username, display_name, salt, password_hash, role, must_change_password, initial_admin_marker, created_at)
    VALUES (?, ?, ?, ?, ?, 'admin', 0, 1, ?)`)
    .bind(userId, username, displayName, password.salt, password.hash, now()).run();
  return json(request, { ok: true, message: "管理员已创建，请使用新账号登录" }, 201);
}

async function login(request: Request, payload: Payload): Promise<Response> {
  const username = get(payload, "username", 40).toLowerCase();
  const password = typeof payload.password === "string" ? payload.password : "";
  if (!username || !password || password.length > 128) throw new ApiError(401, "账号或密码不正确");
  const user = await database().prepare(`SELECT id, username, display_name AS displayName, role, salt,
    password_hash AS passwordHash, failed_logins AS failedLogins, locked_until AS lockedUntil,
    must_change_password AS mustChangePassword FROM users WHERE username = ? AND disabled_at IS NULL`)
    .bind(username).first<Account & { salt: string; passwordHash: string; failedLogins: number; lockedUntil: string | null }>();
  if (!user) {
    await hashPassword(password);
    throw new ApiError(401, "账号或密码不正确");
  }
  if (user.lockedUntil && user.lockedUntil > now()) throw new ApiError(429, "尝试次数过多，请 15 分钟后重试");
  if (!await verifyPassword(password, user.salt, user.passwordHash)) {
    const failures = Number(user.failedLogins || 0) + 1;
    const lockedUntil = failures >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : null;
    await database().prepare("UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?")
      .bind(lockedUntil ? 0 : failures, lockedUntil, user.id).run();
    throw new ApiError(401, "账号或密码不正确");
  }
  await database().prepare("UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?").bind(user.id).run();
  const cookie = await createSession(request, user.id);
  return json(request, { ok: true, user: publicAccount(user) }, 200, cookie);
}

async function changePassword(request: Request, account: Account, payload: Payload): Promise<Response> {
  const currentPassword = typeof payload.currentPassword === "string" ? payload.currentPassword : "";
  if (!passwordValid(payload.newPassword)) throw new ApiError(400, "新密码至少 12 位，最多 128 位");
  const stored = await database().prepare("SELECT salt, password_hash AS passwordHash FROM users WHERE id = ?")
    .bind(account.id).first<{ salt: string; passwordHash: string }>();
  if (!stored || !await verifyPassword(currentPassword, stored.salt, stored.passwordHash)) throw new ApiError(401, "当前密码不正确");
  const password = await hashPassword(payload.newPassword);
  await database().batch([
    database().prepare("UPDATE users SET salt = ?, password_hash = ?, must_change_password = 0 WHERE id = ?")
      .bind(password.salt, password.hash, account.id),
    database().prepare("DELETE FROM sessions WHERE user_id = ?").bind(account.id),
    audit(account.id, "password.change", "user", account.id),
  ]);
  const cookie = await createSession(request, account.id);
  return json(request, { ok: true }, 200, cookie);
}

async function state(request: Request, account: Account): Promise<Response> {
  if (account.mustChangePassword) return json(request, { user: publicAccount(account), requiresPasswordChange: true });
  const db = database();
  const admin = account.role === "admin";
  const lines = admin
    ? await db.prepare("SELECT id, name, description, color, created_at AS createdAt FROM product_lines WHERE archived_at IS NULL ORDER BY name").all()
    : await db.prepare(`SELECT l.id, l.name, l.description, l.color, l.created_at AS createdAt
      FROM product_lines l JOIN memberships m ON m.line_id = l.id
      WHERE m.user_id = ? AND l.archived_at IS NULL ORDER BY l.name`).bind(account.id).all();
  const projects = admin
    ? await db.prepare(`SELECT p.id, p.line_id AS lineId, p.name, p.description, p.color, p.created_at AS createdAt, p.updated_at AS updatedAt
      FROM projects p JOIN product_lines l ON l.id = p.line_id WHERE p.archived_at IS NULL AND l.archived_at IS NULL ORDER BY p.created_at DESC`).all()
    : await db.prepare(`SELECT p.id, p.line_id AS lineId, p.name, p.description, p.color, p.created_at AS createdAt, p.updated_at AS updatedAt
      FROM projects p JOIN memberships m ON m.line_id = p.line_id JOIN product_lines l ON l.id = p.line_id
      WHERE m.user_id = ? AND p.archived_at IS NULL AND l.archived_at IS NULL ORDER BY p.created_at DESC`).bind(account.id).all();
  const taskSql = `SELECT t.id, t.project_id AS projectId, t.parent_task_id AS parentTaskId,
    t.requirement_id AS requirementId, t.bug_id AS bugId, p.line_id AS lineId, t.title, t.description, t.status, t.priority,
    t.due_date AS dueDate, t.assignee_id AS assigneeId, COALESCE(u.display_name, '') AS assignee,
    t.created_at AS createdAt, t.updated_at AS updatedAt FROM tasks t
    JOIN projects p ON p.id = t.project_id JOIN product_lines l ON l.id = p.line_id
    LEFT JOIN users u ON u.id = t.assignee_id`;
  const tasks = admin
    ? await db.prepare(`${taskSql} WHERE t.archived_at IS NULL AND p.archived_at IS NULL AND l.archived_at IS NULL ORDER BY t.updated_at DESC`).all()
    : await db.prepare(`${taskSql} JOIN memberships m ON m.line_id = p.line_id WHERE m.user_id = ? AND t.archived_at IS NULL AND p.archived_at IS NULL AND l.archived_at IS NULL ORDER BY t.updated_at DESC`).bind(account.id).all();
  const members = admin
    ? await db.prepare("SELECT id, username, display_name AS displayName, role, must_change_password AS mustChangePassword, disabled_at AS disabledAt FROM users ORDER BY created_at").all()
    : await db.prepare(`SELECT DISTINCT u.id, u.display_name AS displayName FROM users u
      JOIN memberships m ON m.user_id = u.id JOIN memberships self ON self.line_id = m.line_id
      WHERE self.user_id = ? AND u.disabled_at IS NULL ORDER BY u.display_name`).bind(account.id).all();
  const memberships = admin
    ? await db.prepare("SELECT user_id AS userId, line_id AS lineId, role FROM memberships").all()
    : await db.prepare(`SELECT m.user_id AS userId, m.line_id AS lineId, m.role FROM memberships m
      JOIN memberships self ON self.line_id = m.line_id WHERE self.user_id = ?`).bind(account.id).all();
  const roadmap = admin
    ? await db.prepare(`SELECT r.id, r.line_id AS lineId, r.project_id AS projectId, r.title, r.description, r.quarter,
      r.start_date AS startDate, r.end_date AS endDate, r.status, r.created_at AS createdAt, r.updated_at AS updatedAt
      FROM roadmap_items r JOIN product_lines l ON l.id = r.line_id
      WHERE r.archived_at IS NULL AND l.archived_at IS NULL ORDER BY r.quarter, r.start_date`).all()
    : await db.prepare(`SELECT r.id, r.line_id AS lineId, r.project_id AS projectId, r.title, r.description, r.quarter,
      r.start_date AS startDate, r.end_date AS endDate, r.status, r.created_at AS createdAt, r.updated_at AS updatedAt
      FROM roadmap_items r JOIN memberships m ON m.line_id = r.line_id JOIN product_lines l ON l.id = r.line_id
      WHERE m.user_id = ? AND r.archived_at IS NULL AND l.archived_at IS NULL ORDER BY r.quarter, r.start_date`).bind(account.id).all();
  const requirements = admin
    ? await db.prepare(`SELECT q.id, q.line_id AS lineId, q.roadmap_id AS roadmapId, q.project_id AS projectId,
      q.title, q.description, q.priority, q.status, q.created_at AS createdAt, q.updated_at AS updatedAt
      FROM requirements q JOIN product_lines l ON l.id = q.line_id
      WHERE q.archived_at IS NULL AND l.archived_at IS NULL ORDER BY q.updated_at DESC`).all()
    : await db.prepare(`SELECT q.id, q.line_id AS lineId, q.roadmap_id AS roadmapId, q.project_id AS projectId,
      q.title, q.description, q.priority, q.status, q.created_at AS createdAt, q.updated_at AS updatedAt
      FROM requirements q JOIN memberships m ON m.line_id = q.line_id JOIN product_lines l ON l.id = q.line_id
      WHERE m.user_id = ? AND q.archived_at IS NULL AND l.archived_at IS NULL ORDER BY q.updated_at DESC`).bind(account.id).all();
  const bugs = admin
    ? await db.prepare(`SELECT b.id, b.line_id AS lineId, b.project_id AS projectId, b.title, b.description,
      b.reproduction, b.severity, b.status, b.created_at AS createdAt, b.updated_at AS updatedAt
      FROM bugs b JOIN product_lines l ON l.id = b.line_id
      WHERE b.archived_at IS NULL AND l.archived_at IS NULL ORDER BY b.updated_at DESC`).all()
    : await db.prepare(`SELECT b.id, b.line_id AS lineId, b.project_id AS projectId, b.title, b.description,
      b.reproduction, b.severity, b.status, b.created_at AS createdAt, b.updated_at AS updatedAt
      FROM bugs b JOIN memberships m ON m.line_id = b.line_id JOIN product_lines l ON l.id = b.line_id
      WHERE m.user_id = ? AND b.archived_at IS NULL AND l.archived_at IS NULL ORDER BY b.updated_at DESC`).bind(account.id).all();
  const releases = admin
    ? await db.prepare(`SELECT r.id, r.line_id AS lineId, r.version, r.release_date AS releaseDate, r.notes,
      r.created_by AS createdBy, r.created_at AS createdAt FROM releases r JOIN product_lines l ON l.id = r.line_id
      WHERE l.archived_at IS NULL ORDER BY r.release_date DESC, r.created_at DESC`).all()
    : await db.prepare(`SELECT r.id, r.line_id AS lineId, r.version, r.release_date AS releaseDate, r.notes,
      r.created_by AS createdBy, r.created_at AS createdAt FROM releases r JOIN memberships m ON m.line_id = r.line_id
      JOIN product_lines l ON l.id = r.line_id WHERE m.user_id = ? AND l.archived_at IS NULL
      ORDER BY r.release_date DESC, r.created_at DESC`).bind(account.id).all();
  const releaseTasks = admin
    ? await db.prepare("SELECT rt.release_id AS releaseId, rt.task_id AS taskId, t.title, t.status FROM release_tasks rt JOIN releases r ON r.id = rt.release_id JOIN product_lines l ON l.id = r.line_id JOIN tasks t ON t.id = rt.task_id WHERE l.archived_at IS NULL").all()
    : await db.prepare("SELECT rt.release_id AS releaseId, rt.task_id AS taskId, t.title, t.status FROM release_tasks rt JOIN releases r ON r.id = rt.release_id JOIN memberships m ON m.line_id = r.line_id JOIN tasks t ON t.id = rt.task_id WHERE m.user_id = ?").bind(account.id).all();
  const releaseBugs = admin
    ? await db.prepare("SELECT rb.release_id AS releaseId, rb.bug_id AS bugId, b.title, b.status FROM release_bugs rb JOIN releases r ON r.id = rb.release_id JOIN product_lines l ON l.id = r.line_id JOIN bugs b ON b.id = rb.bug_id WHERE l.archived_at IS NULL").all()
    : await db.prepare("SELECT rb.release_id AS releaseId, rb.bug_id AS bugId, b.title, b.status FROM release_bugs rb JOIN releases r ON r.id = rb.release_id JOIN memberships m ON m.line_id = r.line_id JOIN bugs b ON b.id = rb.bug_id WHERE m.user_id = ?").bind(account.id).all();
  const attachmentSql = `SELECT a.id, a.line_id AS lineId, a.entity_type AS entityType, a.entity_id AS entityId,
    a.file_name AS fileName, a.content_type AS contentType, a.byte_size AS byteSize, a.created_at AS createdAt
    FROM attachments a JOIN product_lines l ON l.id = a.line_id
    LEFT JOIN roadmap_items r ON a.entity_type = 'roadmap' AND r.id = a.entity_id
    LEFT JOIN requirements q ON a.entity_type = 'requirement' AND q.id = a.entity_id
    LEFT JOIN bugs b ON a.entity_type = 'bug' AND b.id = a.entity_id`;
  const attachmentVisibility = `l.archived_at IS NULL AND (
    a.entity_type = 'roadmap' AND r.archived_at IS NULL AND r.id IS NOT NULL OR
    a.entity_type = 'requirement' AND q.archived_at IS NULL AND q.id IS NOT NULL OR
    a.entity_type = 'bug' AND b.archived_at IS NULL AND b.id IS NOT NULL)`;
  const attachments = admin
    ? await db.prepare(`${attachmentSql} WHERE ${attachmentVisibility} ORDER BY a.created_at`).all()
    : await db.prepare(`${attachmentSql} JOIN memberships m ON m.line_id = a.line_id
      WHERE m.user_id = ? AND ${attachmentVisibility} ORDER BY a.created_at`).bind(account.id).all();
  return json(request, { user: publicAccount(account), productLines: lines.results, projects: projects.results, tasks: tasks.results, members: members.results, memberships: memberships.results, roadmapItems: roadmap.results, requirements: requirements.results, bugs: bugs.results, releases: releases.results, releaseTasks: releaseTasks.results, releaseBugs: releaseBugs.results, attachments: attachments.results });
}

async function saveRelease(account: Account, payload: Payload): Promise<string> {
  const lineId = requireId(payload, "lineId");
  await requireLine(account, lineId, true);
  const version = get(payload, "version", 60, true);
  const releaseDate = get(payload, "releaseDate", 10, true);
  const notes = get(payload, "notes", 5000);
  if (!validCalendarDate(releaseDate)) throw new ApiError(400, "发布日期无效");
  const taskIds = Array.isArray(payload.taskIds) ? payload.taskIds : [];
  const bugIds = Array.isArray(payload.bugIds) ? payload.bugIds : [];
  if (taskIds.length > 100 || bugIds.length > 100 || [...taskIds, ...bugIds].some((value) => typeof value !== "string" || !validId(value)))
    throw new ApiError(400, "选择的任务或 BUG 无效");
  const uniqueTaskIds = [...new Set(taskIds as string[])];
  const uniqueBugIds = [...new Set(bugIds as string[])];
  for (const taskId of uniqueTaskIds) {
    const task = await taskRow(taskId);
    if (!task || task.lineId !== lineId) throw new ApiError(400, "所选任务不属于当前产品线或已归档");
  }
  for (const bugId of uniqueBugIds) {
    const bug = await bugRow(bugId);
    if (!bug || bug.lineId !== lineId) throw new ApiError(400, "所选 BUG 不属于当前产品线或已归档");
  }
  const releaseId = id();
  const timestamp = now();
  await database().batch([
    database().prepare("INSERT INTO releases (id, line_id, version, release_date, notes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(releaseId, lineId, version, releaseDate, notes, account.id, timestamp),
    ...uniqueTaskIds.map((taskId) => database().prepare("INSERT INTO release_tasks (release_id, task_id) VALUES (?, ?)").bind(releaseId, taskId)),
    ...uniqueBugIds.map((bugId) => database().prepare("INSERT INTO release_bugs (release_id, bug_id) VALUES (?, ?)").bind(releaseId, bugId)),
    audit(account.id, "release.create", "release", releaseId, lineId),
  ]);
  return releaseId;
}

async function createLine(account: Account, payload: Payload): Promise<void> {
  requireAdmin(account);
  const lineId = id();
  const name = get(payload, "name", 60, true);
  const description = get(payload, "description", 240);
  const color = get(payload, "color", 7) || "#e98468";
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new ApiError(400, "颜色格式不正确");
  await database().batch([
    database().prepare("INSERT INTO product_lines (id, name, description, color, created_at) VALUES (?, ?, ?, ?, ?)").bind(lineId, name, description, color, now()),
    audit(account.id, "line.create", "product_line", lineId, lineId),
  ]);
}

async function updateLine(account: Account, payload: Payload): Promise<void> {
  requireAdmin(account);
  const lineId = requireId(payload, "id");
  const name = get(payload, "name", 60, true);
  const description = get(payload, "description", 240);
  const color = get(payload, "color", 7) || "#e98468";
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new ApiError(400, "颜色格式不正确");
  const result = await database().prepare("UPDATE product_lines SET name = ?, description = ?, color = ? WHERE id = ? AND archived_at IS NULL")
    .bind(name, description, color, lineId).run();
  if (!result.meta.changes) throw new ApiError(404, "产品线不存在");
  await audit(account.id, "line.update", "product_line", lineId, lineId).run();
}

async function createMember(account: Account, payload: Payload): Promise<void> {
  requireAdmin(account);
  const username = get(payload, "username", 40, true).toLowerCase();
  const displayName = get(payload, "displayName", 60, true);
  if (!/^[a-z0-9._-]{3,40}$/.test(username) || !passwordValid(payload.password)) throw new ApiError(400, "账号或初始密码格式不正确；密码至少 12 位");
  const lineIds = Array.isArray(payload.lineIds) ? [...new Set(payload.lineIds)] : [];
  if (!lineIds.length || lineIds.length > 30 || lineIds.some((line) => typeof line !== "string" || !validId(line))) throw new ApiError(400, "至少选择一个产品线");
  for (const lineId of lineIds) {
    const line = await database().prepare("SELECT id FROM product_lines WHERE id = ? AND archived_at IS NULL").bind(lineId).first();
    if (!line) throw new ApiError(400, "包含无效产品线");
  }
  const password = await hashPassword(payload.password);
  const userId = id();
  const role = payload.lineRole === "manager" ? "manager" : "member";
  await database().batch([
    database().prepare(`INSERT INTO users (id, username, display_name, salt, password_hash, role, must_change_password, created_at)
      VALUES (?, ?, ?, ?, ?, 'member', 1, ?)`).bind(userId, username, displayName, password.salt, password.hash, now()),
    ...lineIds.map((lineId) => database().prepare("INSERT INTO memberships (user_id, line_id, role) VALUES (?, ?, ?)").bind(userId, lineId, role)),
    audit(account.id, "member.create", "user", userId),
  ]);
}

async function updateMember(account: Account, payload: Payload): Promise<void> {
  requireAdmin(account);
  const userId = requireId(payload, "id");
  const target = await database().prepare("SELECT role, initial_admin_marker AS marker FROM users WHERE id = ?").bind(userId).first<{ role: string; marker: number | null }>();
  if (!target) throw new ApiError(404, "成员不存在");
  if (target.role === "admin") throw new ApiError(403, "不能通过成员管理修改全局管理员");
  const displayName = get(payload, "displayName", 60, true);
  const lineIds = Array.isArray(payload.lineIds) ? [...new Set(payload.lineIds)] : [];
  if (lineIds.length > 30 || lineIds.some((line) => typeof line !== "string" || !validId(line))) throw new ApiError(400, "产品线选择无效");
  for (const lineId of lineIds) {
    const line = await database().prepare("SELECT id FROM product_lines WHERE id = ? AND archived_at IS NULL").bind(lineId).first();
    if (!line) throw new ApiError(400, "包含无效产品线");
  }
  const role = payload.lineRole === "manager" ? "manager" : "member";
  const disabledAt = payload.disabled === true ? now() : null;
  await database().batch([
    database().prepare("UPDATE users SET display_name = ?, disabled_at = ? WHERE id = ?").bind(displayName, disabledAt, userId),
    database().prepare("DELETE FROM memberships WHERE user_id = ?").bind(userId),
    ...lineIds.map((lineId) => database().prepare("INSERT INTO memberships (user_id, line_id, role) VALUES (?, ?, ?)").bind(userId, lineId, role)),
    ...(disabledAt ? [database().prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId)] : []),
    audit(account.id, "member.update", "user", userId),
  ]);
}

async function resetMemberPassword(account: Account, payload: Payload): Promise<void> {
  requireAdmin(account);
  const userId = requireId(payload, "id");
  if (!passwordValid(payload.password)) throw new ApiError(400, "初始密码至少 12 位，最多 128 位");
  const target = await database().prepare("SELECT role FROM users WHERE id = ? AND disabled_at IS NULL").bind(userId).first<{ role: string }>();
  if (!target || target.role === "admin") throw new ApiError(403, "不能重置该账号密码");
  const password = await hashPassword(payload.password);
  await database().batch([
    database().prepare("UPDATE users SET salt = ?, password_hash = ?, must_change_password = 1, failed_logins = 0, locked_until = NULL WHERE id = ?")
      .bind(password.salt, password.hash, userId),
    database().prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
    audit(account.id, "member.reset_password", "user", userId),
  ]);
}

async function saveProject(account: Account, payload: Payload): Promise<void> {
  const name = get(payload, "name", 80, true);
  const description = get(payload, "description", 500);
  const color = get(payload, "color", 7) || "#e98468";
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new ApiError(400, "颜色格式不正确");
  const projectId = typeof payload.id === "string" ? requireId(payload, "id") : id();
  const existing = typeof payload.id === "string" ? await projectRow(projectId) : null;
  if (typeof payload.id === "string" && !existing) throw new ApiError(404, "项目不存在");
  const lineId = existing?.lineId || requireId(payload, "lineId");
  await requireLine(account, lineId, true);
  if (existing) {
    const expected = get(payload, "updatedAt", 40, true);
    const result = await database().prepare(`UPDATE projects SET name = ?, description = ?, color = ?, updated_at = ?
      WHERE id = ? AND updated_at = ? AND archived_at IS NULL`).bind(name, description, color, now(), projectId, expected).run();
    if (!result.meta.changes) throw new ApiError(409, "项目已被他人修改，请刷新后重试");
  } else {
    const line = await database().prepare("SELECT id FROM product_lines WHERE id = ? AND archived_at IS NULL").bind(lineId).first();
    if (!line) throw new ApiError(404, "产品线不存在");
    const timestamp = now();
    await database().prepare(`INSERT INTO projects (id, line_id, name, description, color, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(projectId, lineId, name, description, color, timestamp, timestamp).run();
  }
  await audit(account.id, existing ? "project.update" : "project.create", "project", projectId, lineId).run();
}

async function archiveProject(account: Account, payload: Payload): Promise<void> {
  const projectId = requireId(payload, "id");
  const project = await projectRow(projectId);
  if (!project) throw new ApiError(404, "项目不存在");
  await requireLine(account, project.lineId, true);
  const expected = get(payload, "updatedAt", 40, true);
  if (project.updatedAt !== expected) throw new ApiError(409, "项目已被他人修改，请刷新后重试");
  const timestamp = now();
  await database().batch([
    database().prepare("UPDATE projects SET archived_at = ?, updated_at = ? WHERE id = ? AND archived_at IS NULL").bind(timestamp, timestamp, projectId),
    database().prepare("UPDATE tasks SET archived_at = ?, updated_at = ? WHERE project_id = ? AND archived_at IS NULL").bind(timestamp, timestamp, projectId),
    audit(account.id, "project.archive", "project", projectId, project.lineId),
  ]);
}

async function saveTask(account: Account, payload: Payload): Promise<void> {
  const title = get(payload, "title", 120, true);
  const description = get(payload, "description", 2000);
  const status = get(payload, "status", 20) || "todo";
  const priority = get(payload, "priority", 20) || "medium";
  const dueDate = get(payload, "dueDate", 10);
  if (!["todo", "progress", "done"].includes(status) || !["high", "medium", "low"].includes(priority) || dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw new ApiError(400, "任务状态、优先级或日期无效");
  const projectId = requireId(payload, "projectId");
  const project = await projectRow(projectId);
  if (!project) throw new ApiError(404, "目标项目不存在");
  await requireLine(account, project.lineId);
  const taskId = typeof payload.id === "string" ? requireId(payload, "id") : id();
  const existing = typeof payload.id === "string" ? await taskRow(taskId) : null;
  if (typeof payload.id === "string" && !existing) throw new ApiError(404, "任务不存在");
  if (existing) await requireLine(account, existing.lineId);
  const parentTaskId = payload.parentTaskId ? requireId(payload, "parentTaskId") : null;
  if (existing && parentTaskId !== existing.parentTaskId) throw new ApiError(400, "不能更改任务的父子关系");
  if (parentTaskId) {
    const parent = await taskRow(parentTaskId);
    if (!parent || parent.parentTaskId || parent.projectId !== projectId || parent.id === taskId)
      throw new ApiError(400, "子任务必须归属同一项目的顶层任务");
  }
  if (existing && existing.projectId !== projectId) {
    const children = await database().prepare("SELECT id FROM tasks WHERE parent_task_id = ? AND archived_at IS NULL LIMIT 1").bind(taskId).first();
    if (children) throw new ApiError(400, "请先处理子任务，再变更父任务所属项目");
  }
  const requirementId = payload.requirementId ? requireId(payload, "requirementId") : null;
  const bugId = payload.bugId ? requireId(payload, "bugId") : null;
  if (requirementId) {
    const requirement = await requirementRow(requirementId);
    if ((!requirement || requirement.lineId !== project.lineId) && requirementId !== existing?.requirementId)
      throw new ApiError(400, "关联需求不属于当前产品线");
    if (requirementId === existing?.requirementId && existing?.lineId !== project.lineId)
      throw new ApiError(400, "关联需求不属于当前产品线");
  }
  if (bugId) {
    const bug = await bugRow(bugId);
    if ((!bug || bug.lineId !== project.lineId) && bugId !== existing?.bugId)
      throw new ApiError(400, "关联 BUG 不属于当前产品线");
    if (bugId === existing?.bugId && existing?.lineId !== project.lineId)
      throw new ApiError(400, "关联 BUG 不属于当前产品线");
  }
  const assigneeId = typeof payload.assigneeId === "string" && payload.assigneeId ? requireId(payload, "assigneeId") : null;
  if (assigneeId) {
    const assignee = await database().prepare(`SELECT u.id FROM users u LEFT JOIN memberships m ON m.user_id = u.id AND m.line_id = ?
      WHERE u.id = ? AND u.disabled_at IS NULL AND (u.role = 'admin' OR m.user_id IS NOT NULL)`)
      .bind(project.lineId, assigneeId).first();
    if (!assignee) throw new ApiError(400, "负责人不属于目标产品线");
  }
  if (existing) {
    const expected = get(payload, "updatedAt", 40, true);
    const result = await database().prepare(`UPDATE tasks SET project_id = ?, requirement_id = ?, bug_id = ?, title = ?, description = ?, status = ?, priority = ?, due_date = ?,
      assignee_id = ?, updated_at = ? WHERE id = ? AND updated_at = ? AND archived_at IS NULL`)
      .bind(projectId, requirementId, bugId, title, description, status, priority, dueDate, assigneeId, now(), taskId, expected).run();
    if (!result.meta.changes) throw new ApiError(409, "任务已被他人修改，请刷新后重试");
  } else {
    const timestamp = now();
    await database().prepare(`INSERT INTO tasks (id, project_id, parent_task_id, requirement_id, bug_id,
      title, description, status, priority, due_date, assignee_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(taskId, projectId, parentTaskId, requirementId, bugId, title, description, status, priority, dueDate, assigneeId, timestamp, timestamp).run();
  }
  await audit(account.id, existing ? "task.update" : "task.create", "task", taskId, project.lineId).run();
}

async function archiveTask(account: Account, payload: Payload): Promise<void> {
  const taskId = requireId(payload, "id");
  const task = await taskRow(taskId);
  if (!task) throw new ApiError(404, "任务不存在");
  await requireLine(account, task.lineId);
  const expected = get(payload, "updatedAt", 40, true);
  const timestamp = now();
  // 子任务归档只在父任务本次乐观更新成功时生效，避免并发冲突时误归档。
  const results = await database().batch([
    database().prepare("UPDATE tasks SET archived_at = ?, updated_at = ? WHERE id = ? AND updated_at = ? AND archived_at IS NULL")
      .bind(timestamp, timestamp, taskId, expected),
    database().prepare(`UPDATE tasks SET archived_at = ?, updated_at = ? WHERE parent_task_id = ?
      AND archived_at IS NULL AND EXISTS (SELECT 1 FROM tasks WHERE id = ? AND archived_at = ?)`)
      .bind(timestamp, timestamp, taskId, taskId, timestamp),
  ]);
  if (!results[0].meta.changes) throw new ApiError(409, "任务已被他人修改，请刷新后重试");
  await audit(account.id, "task.archive", "task", taskId, task.lineId).run();
}

// 路线图目标的产品线创建后不可变，季度与日期共同表达计划而不强制日期落在单一季度。
async function saveRoadmap(account: Account, payload: Payload): Promise<string> {
  const roadmapId = typeof payload.id === "string" ? requireId(payload, "id") : id();
  const existing = typeof payload.id === "string" ? await roadmapRow(roadmapId) : null;
  if (typeof payload.id === "string" && !existing) throw new ApiError(404, "路线图目标不存在");
  const lineId = existing?.lineId || requireId(payload, "lineId");
  await requireLine(account, lineId, true);
  const title = get(payload, "title", 120, true);
  const description = get(payload, "description", 2000);
  const quarter = get(payload, "quarter", 7, true);
  const startDate = get(payload, "startDate", 10, true);
  const endDate = get(payload, "endDate", 10, true);
  const status = get(payload, "status", 20) || "planned";
  if (!/^20\d{2}-Q[1-4]$/.test(quarter) || !validCalendarDate(startDate) || !validCalendarDate(endDate) || startDate > endDate)
    throw new ApiError(400, "请检查目标季度和起止日期");
  if (!["planned", "active", "done", "paused"].includes(status)) throw new ApiError(400, "路线图状态无效");
  const projectId = payload.projectId ? requireId(payload, "projectId") : null;
  await requirePlanningLinks(lineId, projectId);
  const timestamp = now();
  if (existing) {
    const expected = get(payload, "updatedAt", 40, true);
    const result = await database().prepare(`UPDATE roadmap_items SET project_id = ?, title = ?, description = ?, quarter = ?,
      start_date = ?, end_date = ?, status = ?, updated_at = ? WHERE id = ? AND updated_at = ? AND archived_at IS NULL`)
      .bind(projectId, title, description, quarter, startDate, endDate, status, timestamp, roadmapId, expected).run();
    if (!result.meta.changes) throw new ApiError(409, "目标已被他人修改，请刷新后重试");
  } else {
    const line = await database().prepare("SELECT id FROM product_lines WHERE id = ? AND archived_at IS NULL").bind(lineId).first();
    if (!line) throw new ApiError(404, "产品线不存在");
    await database().prepare(`INSERT INTO roadmap_items
      (id, line_id, project_id, title, description, quarter, start_date, end_date, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(roadmapId, lineId, projectId, title, description, quarter, startDate, endDate, status, timestamp, timestamp).run();
  }
  await audit(account.id, existing ? "roadmap.update" : "roadmap.create", "roadmap_item", roadmapId, lineId).run();
  return roadmapId;
}

async function archiveRoadmap(account: Account, payload: Payload): Promise<void> {
  const roadmapId = requireId(payload, "id");
  const roadmap = await roadmapRow(roadmapId);
  if (!roadmap) throw new ApiError(404, "路线图目标不存在");
  await requireLine(account, roadmap.lineId, true);
  const expected = get(payload, "updatedAt", 40, true);
  const result = await database().prepare("UPDATE roadmap_items SET archived_at = ?, updated_at = ? WHERE id = ? AND updated_at = ? AND archived_at IS NULL")
    .bind(now(), now(), roadmapId, expected).run();
  if (!result.meta.changes) throw new ApiError(409, "目标已被他人修改，请刷新后重试");
  await audit(account.id, "roadmap.archive", "roadmap_item", roadmapId, roadmap.lineId).run();
}

// 需求可先留在待评估池，关联路线图或项目时仍需满足同一产品线约束。
async function saveRequirement(account: Account, payload: Payload): Promise<string> {
  const requirementId = typeof payload.id === "string" ? requireId(payload, "id") : id();
  const existing = typeof payload.id === "string" ? await requirementRow(requirementId) : null;
  if (typeof payload.id === "string" && !existing) throw new ApiError(404, "需求不存在");
  const lineId = existing?.lineId || requireId(payload, "lineId");
  await requireLine(account, lineId, true);
  const title = get(payload, "title", 120, true);
  const description = get(payload, "description", 3000);
  const priority = get(payload, "priority", 20) || "medium";
  const status = get(payload, "status", 20) || "proposed";
  if (!["high", "medium", "low"].includes(priority) || !["proposed", "planned", "active", "done", "rejected"].includes(status))
    throw new ApiError(400, "需求优先级或状态无效");
  const roadmapId = payload.roadmapId ? requireId(payload, "roadmapId") : null;
  const projectId = payload.projectId ? requireId(payload, "projectId") : null;
  await requirePlanningLinks(lineId, projectId, roadmapId);
  const timestamp = now();
  if (existing) {
    const expected = get(payload, "updatedAt", 40, true);
    const result = await database().prepare(`UPDATE requirements SET roadmap_id = ?, project_id = ?, title = ?, description = ?,
      priority = ?, status = ?, updated_at = ? WHERE id = ? AND updated_at = ? AND archived_at IS NULL`)
      .bind(roadmapId, projectId, title, description, priority, status, timestamp, requirementId, expected).run();
    if (!result.meta.changes) throw new ApiError(409, "需求已被他人修改，请刷新后重试");
  } else {
    const line = await database().prepare("SELECT id FROM product_lines WHERE id = ? AND archived_at IS NULL").bind(lineId).first();
    if (!line) throw new ApiError(404, "产品线不存在");
    await database().prepare(`INSERT INTO requirements
      (id, line_id, roadmap_id, project_id, title, description, priority, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(requirementId, lineId, roadmapId, projectId, title, description, priority, status, timestamp, timestamp).run();
  }
  await audit(account.id, existing ? "requirement.update" : "requirement.create", "requirement", requirementId, lineId).run();
  return requirementId;
}

async function archiveRequirement(account: Account, payload: Payload): Promise<void> {
  const requirementId = requireId(payload, "id");
  const requirement = await requirementRow(requirementId);
  if (!requirement) throw new ApiError(404, "需求不存在");
  await requireLine(account, requirement.lineId, true);
  const expected = get(payload, "updatedAt", 40, true);
  const result = await database().prepare("UPDATE requirements SET archived_at = ?, updated_at = ? WHERE id = ? AND updated_at = ? AND archived_at IS NULL")
    .bind(now(), now(), requirementId, expected).run();
  if (!result.meta.changes) throw new ApiError(409, "需求已被他人修改，请刷新后重试");
  await audit(account.id, "requirement.archive", "requirement", requirementId, requirement.lineId).run();
}

// BUG 由产品线负责人维护；项目关联可选，不能借此跨产品线访问记录。
async function saveBug(account: Account, payload: Payload): Promise<string> {
  const bugId = typeof payload.id === "string" ? requireId(payload, "id") : id();
  const existing = typeof payload.id === "string" ? await bugRow(bugId) : null;
  if (typeof payload.id === "string" && !existing) throw new ApiError(404, "BUG 不存在");
  const lineId = existing?.lineId || requireId(payload, "lineId");
  await requireLine(account, lineId, true);
  const title = get(payload, "title", 120, true);
  const description = get(payload, "description", 3000);
  const reproduction = get(payload, "reproduction", 3000);
  const severity = get(payload, "severity", 20) || "medium";
  const status = get(payload, "status", 20) || "open";
  if (!["critical", "high", "medium", "low"].includes(severity) || !["open", "triaged", "fixing", "resolved", "closed"].includes(status))
    throw new ApiError(400, "BUG 严重程度或状态无效");
  const projectId = payload.projectId ? requireId(payload, "projectId") : null;
  await requirePlanningLinks(lineId, projectId);
  const timestamp = now();
  if (existing) {
    const expected = get(payload, "updatedAt", 40, true);
    const result = await database().prepare(`UPDATE bugs SET project_id = ?, title = ?, description = ?, reproduction = ?, severity = ?, status = ?, updated_at = ?
      WHERE id = ? AND updated_at = ? AND archived_at IS NULL`)
      .bind(projectId, title, description, reproduction, severity, status, timestamp, bugId, expected).run();
    if (!result.meta.changes) throw new ApiError(409, "BUG 已被他人修改，请刷新后重试");
  } else {
    const line = await database().prepare("SELECT id FROM product_lines WHERE id = ? AND archived_at IS NULL").bind(lineId).first();
    if (!line) throw new ApiError(404, "产品线不存在");
    await database().prepare(`INSERT INTO bugs (id, line_id, project_id, title, description, reproduction, severity, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(bugId, lineId, projectId, title, description, reproduction, severity, status, timestamp, timestamp).run();
  }
  await audit(account.id, existing ? "bug.update" : "bug.create", "bug", bugId, lineId).run();
  return bugId;
}

async function archiveBug(account: Account, payload: Payload): Promise<void> {
  const bugId = requireId(payload, "id");
  const bug = await bugRow(bugId);
  if (!bug) throw new ApiError(404, "BUG 不存在");
  await requireLine(account, bug.lineId, true);
  const expected = get(payload, "updatedAt", 40, true);
  const timestamp = now();
  const result = await database().prepare("UPDATE bugs SET archived_at = ?, updated_at = ? WHERE id = ? AND updated_at = ? AND archived_at IS NULL")
    .bind(timestamp, timestamp, bugId, expected).run();
  if (!result.meta.changes) throw new ApiError(409, "BUG 已被他人修改，请刷新后重试");
  await audit(account.id, "bug.archive", "bug", bugId, bug.lineId).run();
}

async function handle(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    const origin = allowedOrigin(request);
    if (!origin) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: {
      "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Vary": "Origin",
    } });
  }
  if (request.method === "GET") {
    if (new URL(request.url).searchParams.get("view") === "setup") return setupStatus(request);
    const account = await currentAccount(request);
    if (!account) throw new ApiError(401, "请先登录");
    return state(request, account);
  }
  if (request.method !== "POST") throw new ApiError(405, "请求方式不支持");
  if (rejectCrossOrigin(request)) throw new ApiError(403, "请求来源不受信任");
  if (Number(request.headers.get("content-length") || 0) > 65_536) throw new ApiError(413, "提交内容过大");
  const payload = await request.json() as Payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new ApiError(400, "请求内容无效");
  const action = get(payload, "action", 40, true);
  if (action === "bootstrap.create") return setupAdmin(request, payload);
  if (action === "session.login") return login(request, payload);
  const account = await currentAccount(request);
  if (!account) throw new ApiError(401, "登录已过期，请重新登录");
  if (action === "session.logout") return json(request, { ok: true }, 200, await clearSession(request));
  if (action === "password.change") return changePassword(request, account, payload);
  if (account.mustChangePassword) throw new ApiError(403, "请先修改初始密码");
  let savedId: string | undefined;
  switch (action) {
    case "line.create": await createLine(account, payload); break;
    case "line.update": await updateLine(account, payload); break;
    case "member.create": await createMember(account, payload); break;
    case "member.update": await updateMember(account, payload); break;
    case "member.resetPassword": await resetMemberPassword(account, payload); break;
    case "project.save": await saveProject(account, payload); break;
    case "project.archive": await archiveProject(account, payload); break;
    case "task.save": await saveTask(account, payload); break;
    case "task.archive": await archiveTask(account, payload); break;
    case "roadmap.save": savedId = await saveRoadmap(account, payload); break;
    case "roadmap.archive": await archiveRoadmap(account, payload); break;
    case "requirement.save": savedId = await saveRequirement(account, payload); break;
    case "requirement.archive": await archiveRequirement(account, payload); break;
    case "bug.save": savedId = await saveBug(account, payload); break;
    case "bug.archive": await archiveBug(account, payload); break;
    case "release.save": savedId = await saveRelease(account, payload); break;
    default: throw new ApiError(400, "不支持的操作");
  }
  return json(request, { ok: true, ...(savedId ? { id: savedId } : {}) });
}

export async function GET(request: Request) {
  try { return await handle(request); }
  catch (error) { return errorResponse(request, error); }
}
export async function POST(request: Request) {
  try { return await handle(request); }
  catch (error) { return errorResponse(request, error); }
}
export async function OPTIONS(request: Request) {
  try { return await handle(request); }
  catch (error) { return errorResponse(request, error); }
}

function errorResponse(request: Request, error: unknown): Response {
  if (error instanceof ApiError) return json(request, { error: error.message }, error.status);
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("UNIQUE constraint")) return json(request, { error: "名称或账号已存在" }, 409);
  console.error("工作台接口处理失败", error);
  return json(request, { error: "服务暂时不可用，请稍后重试" }, 500);
}
