import assert from "node:assert/strict";

const base = process.env.WORKBENCH_TEST_URL || "http://127.0.0.1:5173/api/v1";
const origin = new URL(base).origin;
const initialPassword = "LocalOnly!Test1234";
const changedPassword = "LocalOnly!Changed1234";
const suffix = crypto.randomUUID().slice(0, 8);
const ownerHeader = process.env.WORKBENCH_TEST_OWNER_HEADER ? { "oai-authenticated-user-email": "seedy@sites.test" } : {};

async function call(action, payload = {}, cookie = "", extra = {}, owner = true) {
  const response = await fetch(base, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin, ...(owner ? ownerHeader : {}), ...(cookie ? { Cookie: cookie } : {}), ...extra },
    body: JSON.stringify({ action, ...payload }),
  });
  return { response, body: await response.json() };
}

async function state(cookie = "") {
  const response = await fetch(base, { headers: cookie ? { Cookie: cookie } : {} });
  return { response, body: await response.json() };
}

function sessionCookie(response) {
  const raw = response.headers.get("set-cookie");
  assert.ok(raw, "登录必须设置会话 Cookie");
  assert.match(raw, /HttpOnly/);
  assert.match(raw, /SameSite=Strict/);
  return raw.split(";")[0];
}

const guest = await state();
assert.equal(guest.response.status, 401);

const setup = await fetch(`${base}?view=setup`, { headers: { Cookie: "__sites_local_auth=1", ...ownerHeader } });
const setupBody = await setup.json();
if (!setupBody.initialized) {
  const blocked = await call("bootstrap.create", { username: "local-admin", displayName: "本地管理员", password: initialPassword }, "", {}, false);
  assert.equal(blocked.response.status, 403);
  const invalidUsername = await call("bootstrap.create", { username: "admin@example.com", displayName: "本地管理员", password: initialPassword }, "__sites_local_auth=1");
  assert.equal(invalidUsername.response.status, 400);
  assert.match(invalidUsername.body.error, /登录账号/);
  const shortPassword = await call("bootstrap.create", { username: "local-admin", displayName: "本地管理员", password: "too-short" }, "__sites_local_auth=1");
  assert.equal(shortPassword.response.status, 400);
  assert.match(shortPassword.body.error, /管理员密码/);
  const created = await call("bootstrap.create", { username: "local-admin", displayName: "本地管理员", password: initialPassword }, "__sites_local_auth=1");
  assert.equal(created.response.status, 201, JSON.stringify(created.body));
}

const wrong = await call("session.login", { username: "local-admin", password: "incorrect-password" });
assert.equal(wrong.response.status, 401);
const login = await call("session.login", { username: "local-admin", password: initialPassword });
assert.equal(login.response.status, 200, JSON.stringify(login.body));
const adminCookie = sessionCookie(login.response);

const lineNames = [`本地产品线 A ${suffix}`, `本地产品线 B ${suffix}`];
for (const name of lineNames) {
  const result = await call("line.create", { name, color: "#e98468" }, adminCookie);
  assert.equal(result.response.status, 200, JSON.stringify(result.body));
}
const adminState = await state(adminCookie);
const [lineA, lineB] = lineNames.map((name) => adminState.body.productLines.find((line) => line.name === name));
assert.ok(lineA && lineB);

const memberName = `member-${suffix}`;
const memberCreate = await call("member.create", { username: memberName, displayName: `成员 ${suffix}`, password: initialPassword, lineIds: [lineA.id], lineRole: "member" }, adminCookie);
assert.equal(memberCreate.response.status, 200, JSON.stringify(memberCreate.body));

for (const [line, name] of [[lineA, "项目 A"], [lineB, "项目 B"]]) {
  const result = await call("project.save", { lineId: line.id, name: `${name} ${suffix}`, color: "#e98468" }, adminCookie);
  assert.equal(result.response.status, 200, JSON.stringify(result.body));
}
const withProjects = await state(adminCookie);
const projectA = withProjects.body.projects.find((project) => project.name === `项目 A ${suffix}`);
const projectB = withProjects.body.projects.find((project) => project.name === `项目 B ${suffix}`);
assert.ok(projectA && projectB);
const badRoadmapLink = await call("roadmap.save", { lineId: lineA.id, projectId: projectB.id, title: "跨线目标", quarter: "2026-Q4", startDate: "2026-10-01", endDate: "2026-12-31" }, adminCookie);
assert.equal(badRoadmapLink.response.status, 400);
for (const [line, project, title] of [[lineA, projectA, "目标 A"], [lineB, projectB, "目标 B"]]) {
  const result = await call("roadmap.save", { lineId: line.id, projectId: project.id, title: `${title} ${suffix}`, quarter: "2026-Q4", startDate: "2026-10-01", endDate: "2026-12-31" }, adminCookie);
  assert.equal(result.response.status, 200, JSON.stringify(result.body));
}
const roadmapState = await state(adminCookie);
const roadmapA = roadmapState.body.roadmapItems.find((item) => item.title === `目标 A ${suffix}`);
const roadmapB = roadmapState.body.roadmapItems.find((item) => item.title === `目标 B ${suffix}`);
assert.ok(roadmapA && roadmapB);
const badRequirementLink = await call("requirement.save", { lineId: lineA.id, roadmapId: roadmapB.id, title: "跨线需求" }, adminCookie);
assert.equal(badRequirementLink.response.status, 400);
const requirementCreate = await call("requirement.save", { lineId: lineA.id, roadmapId: roadmapA.id, projectId: projectA.id, title: `需求 A ${suffix}`, priority: "high" }, adminCookie);
assert.equal(requirementCreate.response.status, 200, JSON.stringify(requirementCreate.body));
assert.match(requirementCreate.body.id, /^[a-f\d-]{36}$/i);
const requirementState = await state(adminCookie);
const requirementA = requirementState.body.requirements.find((item) => item.title === `需求 A ${suffix}`);
assert.ok(requirementA);
const crossLineBug = await call("bug.save", { lineId: lineA.id, projectId: projectB.id, title: "跨线 BUG" }, adminCookie);
assert.equal(crossLineBug.response.status, 400);
for (const [line, project, title] of [[lineA, projectA, "BUG A"], [lineB, projectB, "BUG B"]]) {
  const result = await call("bug.save", { lineId: line.id, projectId: project.id, title: `${title} ${suffix}`, severity: "high", reproduction: "打开页面后复现" }, adminCookie);
  assert.equal(result.response.status, 200, JSON.stringify(result.body));
}
const bugState = await state(adminCookie);
const bugA = bugState.body.bugs.find((item) => item.title === `BUG A ${suffix}`);
const bugB = bugState.body.bugs.find((item) => item.title === `BUG B ${suffix}`);
assert.ok(bugA && bugB);
const memberLogin = await call("session.login", { username: memberName, password: initialPassword });
assert.equal(memberLogin.response.status, 200, JSON.stringify(memberLogin.body));
const firstCookie = sessionCookie(memberLogin.response);
const firstState = await state(firstCookie);
assert.equal(firstState.body.requiresPasswordChange, true);
const changed = await call("password.change", { currentPassword: initialPassword, newPassword: changedPassword }, firstCookie);
assert.equal(changed.response.status, 200, JSON.stringify(changed.body));
const memberCookie = sessionCookie(changed.response);

// 附件必须经过账号、产品线和文件内容校验；文件本体不进入 D1 状态响应。
async function uploadFile(entityType, entityId, fileName, bytes, cookie = adminCookie, requestOrigin = origin) {
  const form = new FormData();
  form.set("entityType", entityType); form.set("entityId", entityId);
  form.set("file", new Blob([bytes]), fileName);
  const response = await fetch(`${base}/attachments`, { method: "POST", headers: { Origin: requestOrigin, ...(cookie ? { Cookie: cookie } : {}) }, body: form });
  // 框架可能在应用接口前以纯文本拒绝跨源请求；仍检查状态码，成功响应必须是 JSON。
  const text = await response.text();
  const isJson = response.headers.get("content-type")?.includes("application/json");
  if (response.ok) assert.ok(isJson, "附件上传成功时必须返回 JSON");
  // 对每次被拒绝的上传检查服务可用性，覆盖匿名、跨源和无效文件的代理流清理边界。
  if (!response.ok) assert.equal((await state(adminCookie)).response.status, 200, "拒绝上传后合法会话应仍可访问");
  return { response, body: isJson ? JSON.parse(text) : { error: text } };
}
const pdfBytes = new TextEncoder().encode("%PDF-1.7\n本地测试附件");
const anonymousUpload = await uploadFile("roadmap", roadmapA.id, "计划.pdf", pdfBytes, "");
assert.equal(anonymousUpload.response.status, 401);
// 拒绝上传后验证合法会话仍可访问；完整请求边界也让本地 Worker 代理完成上传流清理。
const afterRejectedUpload = await state(adminCookie);
assert.equal(afterRejectedUpload.response.status, 200);
const memberUpload = await uploadFile("roadmap", roadmapA.id, "计划.pdf", pdfBytes, memberCookie);
assert.equal(memberUpload.response.status, 403, JSON.stringify(memberUpload.body));
const forgedUpload = await uploadFile("roadmap", roadmapA.id, "伪造.png", pdfBytes);
assert.equal(forgedUpload.response.status, 415);
const unsupportedUpload = await uploadFile("roadmap", roadmapA.id, "页面.html", pdfBytes);
assert.equal(unsupportedUpload.response.status, 415);
const crossOriginUpload = await uploadFile("roadmap", roadmapA.id, "计划.pdf", pdfBytes, adminCookie, "https://untrusted.example");
assert.equal(crossOriginUpload.response.status, 403);
const emptyUpload = await uploadFile("roadmap", roadmapA.id, "空文件.txt", new Uint8Array());
assert.equal(emptyUpload.response.status, 413);
const attachmentTargets = [["roadmap", roadmapA.id], ["requirement", requirementA.id], ["bug", bugA.id], ["bug", bugB.id]];
const uploadedAttachments = [];
for (const [entityType, entityId] of attachmentTargets) {
  const result = await uploadFile(entityType, entityId, `${entityType}-${suffix}.pdf`, pdfBytes);
  assert.equal(result.response.status, 201, JSON.stringify(result.body));
  uploadedAttachments.push(result.body.id);
}
const visibleFile = await fetch(`${base}/attachments?id=${uploadedAttachments[0]}`, { headers: { Cookie: memberCookie } });
assert.equal(visibleFile.status, 200);
assert.match(visibleFile.headers.get("content-disposition") || "", /attachment/);
assert.equal(await visibleFile.text(), new TextDecoder().decode(pdfBytes));
const privateFile = await fetch(`${base}/attachments?id=${uploadedAttachments[3]}`, { headers: { Cookie: memberCookie } });
assert.equal(privateFile.status, 403);

const memberState = await state(memberCookie);
assert.ok(memberState.body.productLines.some((line) => line.id === lineA.id));
assert.ok(!memberState.body.productLines.some((line) => line.id === lineB.id));
assert.ok(!memberState.body.projects.some((project) => project.id === projectB.id));
assert.ok(memberState.body.roadmapItems.some((item) => item.id === roadmapA.id));
assert.ok(!memberState.body.roadmapItems.some((item) => item.id === roadmapB.id));
assert.ok(memberState.body.requirements.some((item) => item.title === `需求 A ${suffix}`));
assert.ok(memberState.body.bugs.some((item) => item.id === bugA.id));
assert.ok(!memberState.body.bugs.some((item) => item.id === bugB.id));
assert.ok(memberState.body.attachments.some((item) => item.id === uploadedAttachments[0]));
assert.ok(!memberState.body.attachments.some((item) => item.id === uploadedAttachments[3]));
const forbiddenRoadmap = await call("roadmap.save", { lineId: lineA.id, title: "成员目标", quarter: "2026-Q4", startDate: "2026-10-01", endDate: "2026-12-31" }, memberCookie);
assert.equal(forbiddenRoadmap.response.status, 403);
const forbiddenRequirement = await call("requirement.save", { lineId: lineB.id, title: "越权需求" }, memberCookie);
assert.equal(forbiddenRequirement.response.status, 403);
const forbiddenBug = await call("bug.save", { lineId: lineA.id, title: "成员不能维护 BUG" }, memberCookie);
assert.equal(forbiddenBug.response.status, 403);
const forbiddenProject = await call("project.save", { lineId: lineB.id, name: "越权项目" }, memberCookie);
assert.equal(forbiddenProject.response.status, 403);
const forbiddenTask = await call("task.save", { projectId: projectB.id, title: "越权任务" }, memberCookie);
assert.equal(forbiddenTask.response.status, 403);
const badTaskLink = await call("task.save", { projectId: projectA.id, bugId: bugB.id, title: "跨线关联任务" }, memberCookie);
assert.equal(badTaskLink.response.status, 400);
const allowedTask = await call("task.save", { projectId: projectA.id, requirementId: requirementA.id, bugId: bugA.id, title: `授权任务 ${suffix}` }, memberCookie);
assert.equal(allowedTask.response.status, 200, JSON.stringify(allowedTask.body));
const parentState = await state(memberCookie);
const parent = parentState.body.tasks.find((task) => task.title === `授权任务 ${suffix}`);
assert.equal(parent.requirementId, requirementA.id);
assert.equal(parent.bugId, bugA.id);
const crossProjectChild = await call("task.save", { projectId: projectB.id, parentTaskId: parent.id, title: "跨项目子任务" }, adminCookie);
assert.equal(crossProjectChild.response.status, 400);
const childCreate = await call("task.save", { projectId: projectA.id, parentTaskId: parent.id, title: `子任务 ${suffix}` }, memberCookie);
assert.equal(childCreate.response.status, 200, JSON.stringify(childCreate.body));
const childState = await state(memberCookie);
const child = childState.body.tasks.find((task) => task.title === `子任务 ${suffix}`);
assert.equal(child.parentTaskId, parent.id);
const nestedChild = await call("task.save", { projectId: projectA.id, parentTaskId: child.id, title: "不允许孙任务" }, memberCookie);
assert.equal(nestedChild.response.status, 400);
const crossLineRelease = await call("release.save", { lineId: lineA.id, version: "2.0.0", releaseDate: "2026-10-14", taskIds: [child.id], bugIds: [bugB.id] }, adminCookie);
assert.equal(crossLineRelease.response.status, 400);
const invalidReleaseDate = await call("release.save", { lineId: lineA.id, version: "2.0.0", releaseDate: "2026-02-30", taskIds: [child.id], bugIds: [bugA.id] }, adminCookie);
assert.equal(invalidReleaseDate.response.status, 400);
const forbiddenRelease = await call("release.save", { lineId: lineA.id, version: "2.0.0", releaseDate: "2026-10-14", taskIds: [child.id], bugIds: [bugA.id] }, memberCookie);
assert.equal(forbiddenRelease.response.status, 403);
const releaseCreate = await call("release.save", { lineId: lineA.id, version: `2.0.${suffix}`, releaseDate: "2026-10-14", notes: "本地发布回归记录", taskIds: [child.id], bugIds: [bugA.id] }, adminCookie);
assert.equal(releaseCreate.response.status, 200, JSON.stringify(releaseCreate.body));
const releaseState = await state(adminCookie);
assert.ok(releaseState.body.releases.some((item) => item.id === releaseCreate.body.id && item.notes === "本地发布回归记录"));
assert.ok(releaseState.body.releaseTasks.some((item) => item.releaseId === releaseCreate.body.id && item.taskId === child.id));
assert.ok(releaseState.body.releaseBugs.some((item) => item.releaseId === releaseCreate.body.id && item.bugId === bugA.id));
const memberReleaseState = await state(memberCookie);
assert.ok(memberReleaseState.body.releases.some((item) => item.id === releaseCreate.body.id));
assert.ok(!memberReleaseState.body.releases.some((item) => item.lineId === lineB.id));
const parentArchive = await call("task.archive", { id: parent.id, updatedAt: parent.updatedAt }, memberCookie);
assert.equal(parentArchive.response.status, 200, JSON.stringify(parentArchive.body));
const archivedState = await state(memberCookie);
assert.ok(!archivedState.body.tasks.some((task) => task.id === parent.id || task.id === child.id));
const archivedBug = await call("bug.archive", { id: bugA.id, updatedAt: archivedState.body.bugs.find((item) => item.id === bugA.id).updatedAt }, adminCookie);
assert.equal(archivedBug.response.status, 200);
const afterBugArchive = await state(memberCookie);
assert.ok(!afterBugArchive.body.attachments.some((item) => item.id === uploadedAttachments[2]));
const archivedFile = await fetch(`${base}/attachments?id=${uploadedAttachments[2]}`, { headers: { Cookie: memberCookie } });
assert.equal(archivedFile.status, 404);

const preflight = await fetch(base, { method: "OPTIONS", headers: { Origin: "https://untrusted.example" } });
assert.equal(preflight.status, 403);
console.log("本地冒烟测试通过：登录、产品线隔离、规划附件权限及类型、发布记录与任务/BUG 关联、BUG 管理、任务关联、子任务层级与归档、跨源拒绝。");
