import { env } from "cloudflare:workers";
import { allowedOrigin, currentAccount, database, json, type Account } from "@/lib/workbench-auth";

export const dynamic = "force-dynamic";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_REQUEST_BYTES = MAX_FILE_BYTES + 64 * 1024;
const ENTITY_TABLES = { roadmap: "roadmap_items", requirement: "requirements", bug: "bugs" } as const;
const FILE_TYPES: Record<string, string> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  txt: "text/plain; charset=utf-8",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

class AttachmentError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function bucket(): R2Bucket {
  if (!env.BUCKET) throw new Error("附件存储尚未连接");
  return env.BUCKET;
}

// 附件只接受三个规划对象；表名来自固定映射，不使用用户输入拼接 SQL。
async function targetLine(entityType: string, entityId: string): Promise<string> {
  const table = ENTITY_TABLES[entityType as keyof typeof ENTITY_TABLES];
  if (!table || !/^[a-f\d-]{36}$/i.test(entityId)) throw new AttachmentError(400, "附件关联对象无效");
  const row = await database().prepare(`SELECT item.line_id AS lineId FROM ${table} item
    JOIN product_lines line ON line.id = item.line_id WHERE item.id = ? AND item.archived_at IS NULL AND line.archived_at IS NULL`)
    .bind(entityId).first<{ lineId: string }>();
  if (!row) throw new AttachmentError(404, "关联记录不存在或已归档");
  return row.lineId;
}

// 上传仅允许负责人；下载允许同一产品线的成员，避免文件 URL 绕开记录权限。
async function requireLine(account: Account, lineId: string, upload: boolean): Promise<void> {
  if (account.role === "admin") return;
  const membership = await database().prepare("SELECT role FROM memberships WHERE user_id = ? AND line_id = ?")
    .bind(account.id, lineId).first<{ role: string }>();
  if (!membership || upload && membership.role !== "manager") throw new AttachmentError(403, "没有该附件的操作权限");
}

// 文件扩展名、内容签名与体积一起校验；下载一律作为附件，不信任浏览器提供的 MIME。
async function inspectFile(file: File): Promise<{ fileName: string; contentType: string }> {
  const fileName = file.name.split(/[\\/]/).pop()?.trim() || "";
  if (!fileName || fileName.length > 160 || /[\u0000-\u001f\u007f]/.test(fileName)) throw new AttachmentError(400, "附件名称无效");
  if (!file.size || file.size > MAX_FILE_BYTES) throw new AttachmentError(413, "单个附件不能超过 5 MB");
  const extension = fileName.split(".").pop()?.toLowerCase() || "";
  const contentType = FILE_TYPES[extension];
  if (!contentType) throw new AttachmentError(415, "仅支持 PDF、图片、TXT、DOCX 和 XLSX 附件");
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const ascii = new TextDecoder().decode(bytes);
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  const valid = extension === "pdf" ? ascii.startsWith("%PDF-")
    : extension === "png" ? [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)
    : ["jpg", "jpeg"].includes(extension) ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    : extension === "webp" ? ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP"
    : ["docx", "xlsx"].includes(extension) ? zip
    : !bytes.includes(0);
  if (!valid) throw new AttachmentError(415, "附件内容与文件类型不符");
  return { fileName, contentType };
}

async function upload(request: Request): Promise<Response> {
  if (!allowedOrigin(request)) throw new AttachmentError(403, "请求来源不受信任");
  const account = await currentAccount(request);
  if (!account) throw new AttachmentError(401, "请先登录");
  if (account.mustChangePassword) throw new AttachmentError(403, "请先修改初始密码");
  if (Number(request.headers.get("content-length") || 0) > MAX_REQUEST_BYTES) throw new AttachmentError(413, "单个附件不能超过 5 MB");
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data;")) throw new AttachmentError(415, "请使用文件上传表单");
  const form = await request.formData();
  const entityType = form.get("entityType");
  const entityId = form.get("entityId");
  const file = form.get("file");
  if (typeof entityType !== "string" || typeof entityId !== "string" || !(file instanceof File)) throw new AttachmentError(400, "请选择附件和关联记录");
  const lineId = await targetLine(entityType, entityId);
  await requireLine(account, lineId, true);
  const { fileName, contentType } = await inspectFile(file);
  const count = await database().prepare("SELECT COUNT(*) AS total FROM attachments WHERE entity_type = ? AND entity_id = ?")
    .bind(entityType, entityId).first<{ total: number }>();
  if (Number(count?.total || 0) >= 10) throw new AttachmentError(409, "每条记录最多上传 10 个附件");
  const attachmentId = crypto.randomUUID();
  const storageKey = `attachments/${attachmentId}`;
  await bucket().put(storageKey, file.stream(), { httpMetadata: { contentType } });
  try {
    await database().batch([
      database().prepare(`INSERT INTO attachments
        (id, line_id, entity_type, entity_id, storage_key, file_name, content_type, byte_size, uploaded_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(attachmentId, lineId, entityType, entityId, storageKey, fileName, contentType, file.size, account.id, new Date().toISOString()),
      database().prepare("INSERT INTO audit_events (actor_id, action, entity_type, entity_id, line_id, created_at) VALUES (?, 'attachment.upload', 'attachment', ?, ?, ?)")
        .bind(account.id, attachmentId, lineId, new Date().toISOString()),
    ]);
  } catch (error) {
    // 元数据未保存时清理本次新上传的孤立对象，不触及已有附件。
    await bucket().delete(storageKey);
    throw error;
  }
  return json(request, { ok: true, id: attachmentId, fileName }, 201);
}

async function download(request: Request): Promise<Response> {
  const account = await currentAccount(request);
  if (!account) throw new AttachmentError(401, "请先登录");
  if (account.mustChangePassword) throw new AttachmentError(403, "请先修改初始密码");
  const attachmentId = new URL(request.url).searchParams.get("id") || "";
  if (!/^[a-f\d-]{36}$/i.test(attachmentId)) throw new AttachmentError(400, "附件标识无效");
  const row = await database().prepare(`SELECT line_id AS lineId, entity_type AS entityType, entity_id AS entityId,
    storage_key AS storageKey, file_name AS fileName, content_type AS contentType FROM attachments WHERE id = ?`)
    .bind(attachmentId).first<{ lineId: string; entityType: string; entityId: string; storageKey: string; fileName: string; contentType: string }>();
  if (!row) throw new AttachmentError(404, "附件不存在");
  await requireLine(account, row.lineId, false);
  if (await targetLine(row.entityType, row.entityId) !== row.lineId) throw new AttachmentError(404, "关联记录不存在");
  const object = await bucket().get(row.storageKey);
  if (!object) throw new AttachmentError(404, "附件内容暂不可用");
  const headers = new Headers({
    "Content-Type": row.contentType,
    "Content-Disposition": `attachment; filename="attachment"; filename*=UTF-8''${encodeURIComponent(row.fileName)}`,
    "Content-Security-Policy": "sandbox",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  });
  const origin = allowedOrigin(request);
  if (origin) { headers.set("Access-Control-Allow-Origin", origin); headers.set("Access-Control-Allow-Credentials", "true"); headers.set("Vary", "Origin"); }
  return new Response(object.body, { headers });
}

function errorResponse(request: Request, error: unknown): Response {
  if (error instanceof AttachmentError) return json(request, { error: error.message }, error.status);
  console.error("附件服务处理失败", error);
  return json(request, { error: "附件服务暂不可用，请稍后重试" }, 500);
}

export async function POST(request: Request) { try { return await upload(request); } catch (error) { return errorResponse(request, error); } }
export async function GET(request: Request) { try { return await download(request); } catch (error) { return errorResponse(request, error); } }
export async function OPTIONS(request: Request) {
  const origin = allowedOrigin(request);
  if (!origin) return new Response(null, { status: 403 });
  return new Response(null, { status: 204, headers: {
    "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Vary": "Origin",
  } });
}
