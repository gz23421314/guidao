// 共享数据由服务端保存；浏览器只持有当前会话中的界面状态。
const API_URL = location.hostname === '47.106.104.209'
  ? 'http://47.106.104.209:8091/api/v1'
  : ['127.0.0.1', 'localhost'].includes(location.hostname)
    ? 'http://127.0.0.1:5173/api/v1'
    : 'https://project-workbench-api-20261012.xixuebin.chatgpt.site/api/v1';
const STATUS = { todo: '待办', progress: '进行中', done: '已完成' };
const PRIORITY = { high: '高优先级', medium: '中优先级', low: '低优先级' };
const COLORS = ['#e98468', '#749b84', '#7293bb', '#b99b72', '#9b88b0'];
const $ = (selector) => document.querySelector(selector);
const escapeHTML = (value = '') => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const shortName = (value) => String(value || '我').trim().slice(0, 1).toUpperCase();
const localDate = (offset = 0) => { const date = new Date(); date.setDate(date.getDate() + offset); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
const dateLabel = (value) => value ? `${Number(value.slice(5, 7))}月${Number(value.slice(8, 10))}日` : '未设置';
let data = { user: null, productLines: [], memberships: [], members: [], projects: [], tasks: [], roadmapItems: [], requirements: [], bugs: [], releases: [], releaseTasks: [], releaseBugs: [], attachments: [] };
const ui = { lineId: 'all', projectId: 'all', status: 'all', view: 'list', sort: 'due', search: '', selectedTaskId: null, mobileSidebar: false, mobileInspector: false, editor: null, adminPage: false, adminTab: 'lines' };
let toastTimer;

async function api(method = 'GET', payload) {
  const response = await fetch(API_URL, {
    method, credentials: 'include', cache: 'no-store',
    headers: method === 'POST' ? { 'Content-Type': 'application/json' } : {},
    body: method === 'POST' ? JSON.stringify(payload) : undefined,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(result.error || '请求失败，请稍后重试'); error.status = response.status; throw error; }
  return result;
}

// 附件通过独立的受保护接口传输，不把文件编码进 JSON 状态或浏览器存储。
async function uploadAttachment(entityType, entityId, file) {
  const form = new FormData();
  form.append('entityType', entityType); form.append('entityId', entityId); form.append('file', file);
  const response = await fetch(`${API_URL}/attachments`, { method: 'POST', credentials: 'include', body: form });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || '附件上传失败，请稍后重试');
  return result;
}

// 下载先走权限校验，拿到的临时 Blob URL 仅用于本次保存，随后立即释放。
async function downloadAttachment(attachment) {
  const response = await fetch(`${API_URL}/attachments?id=${encodeURIComponent(attachment.id)}`, { credentials: 'include', cache: 'no-store' });
  if (!response.ok) { const result = await response.json().catch(() => ({})); throw new Error(result.error || '附件下载失败'); }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a'); link.href = url; link.download = attachment.fileName; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function showToast(message) {
  const toast = $('#toast'); toast.textContent = message; toast.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 3500);
}
function showAuth(message = '', changePassword = false) {
  $('#authScreen').hidden = false; $('#workspace').hidden = true;
  $('#authForm').hidden = changePassword; $('#passwordForm').hidden = !changePassword;
  $('#authTitle').textContent = changePassword ? '设置你自己的密码' : '欢迎回到工作台';
  $('#authSubtitle').textContent = changePassword ? '首次登录必须更换管理员发放的初始密码。' : '登录后查看所属产品线的项目、任务与产品规划。';
  $('#authError').hidden = !message; $('#authError').textContent = message;
}
function showWorkspace() { $('#authScreen').hidden = true; $('#workspace').hidden = false; }
function lineById(id) { return data.productLines.find((line) => line.id === id); }
function projectById(id) { return data.projects.find((project) => project.id === id); }
function taskById(id) { return data.tasks.find((task) => task.id === id); }
function requirementById(id) { return data.requirements.find((item) => item.id === id); }
function bugById(id) { return data.bugs.find((item) => item.id === id); }
function canManageLine(lineId) { return data.user?.role === 'admin' || data.memberships.some((entry) => entry.userId === data.user?.id && entry.lineId === lineId && entry.role === 'manager'); }
function scopedProjects() { return data.projects.filter((project) => ui.lineId === 'all' || project.lineId === ui.lineId); }
function scopedTasks() { return data.tasks.filter((task) => (ui.lineId === 'all' || task.lineId === ui.lineId) && (ui.projectId === 'all' || task.projectId === ui.projectId)); }
function scopedParentTasks() { return scopedTasks().filter((task) => !task.parentTaskId); }
function childTasks(parentId) { return data.tasks.filter((task) => task.parentTaskId === parentId); }
function allowedProjectLines() { return data.productLines.filter((line) => canManageLine(line.id)); }

// 写入后重新读取服务器状态，避免把失败请求误显示为已保存。
async function mutate(action, payload = {}, successMessage = '已保存') {
  const result = await api('POST', { action, ...payload });
  await refresh();
  if (successMessage) showToast(successMessage);
  return result;
}
async function refresh() {
  try {
    const result = await api();
    data = { ...data, ...result };
    if (result.requiresPasswordChange) { showAuth('', true); return; }
    if (ui.lineId !== 'all' && !lineById(ui.lineId)) ui.lineId = data.productLines[0]?.id || 'all';
    if (data.user.role !== 'admin' && ui.lineId === 'all') ui.lineId = data.productLines[0]?.id || 'all';
    if (ui.projectId !== 'all' && !projectById(ui.projectId)) ui.projectId = 'all';
    if (ui.selectedTaskId && !scopedTasks().some((task) => task.id === ui.selectedTaskId)) { ui.selectedTaskId = null; ui.mobileInspector = false; }
    render(); showWorkspace(); syncAdminRoute();
  } catch (error) {
    if (error.status === 401) showAuth();
    else showAuth('暂时无法连接数据服务，请刷新页面后重试。');
  }
}

function dueClass(task) {
  if (!task.dueDate || task.status === 'done') return '';
  return task.dueDate < localDate() ? 'due-overdue' : task.dueDate <= localDate(2) ? 'due-soon' : '';
}
function projectMark(project) {
  if (!project) return '';
  const color = COLORS.includes(project.color) ? project.color : COLORS[0];
  return `<span class="task-project-mark" style="background:${color}22;color:${color}">${escapeHTML(shortName(project.name))}</span>`;
}
function visibleTasks() {
  const term = ui.search.trim().toLocaleLowerCase();
  const results = scopedParentTasks().filter((task) => (ui.status === 'all' || task.status === ui.status)
    && (!term || [task.title, task.description, task.assignee, projectById(task.projectId)?.name,
      requirementById(task.requirementId)?.title, bugById(task.bugId)?.title,
      ...childTasks(task.id).map((child) => child.title)].some((item) => String(item || '').toLocaleLowerCase().includes(term))));
  const order = { high: 0, medium: 1, low: 2 };
  return results.sort((a, b) => ui.sort === 'updated'
    ? String(b.updatedAt).localeCompare(String(a.updatedAt))
    : ui.sort === 'priority'
      ? (order[a.priority] ?? 3) - (order[b.priority] ?? 3) || String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999'))
      : String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999')));
}

function renderNavigation() {
  const lines = data.productLines;
  $('#lineSelect').innerHTML = `${data.user.role === 'admin' ? '<option value="all">全部产品线</option>' : ''}${lines.map((line) => `<option value="${escapeHTML(line.id)}">${escapeHTML(line.name)}</option>`).join('')}`;
  $('#lineSelect').value = ui.lineId;
  $('#currentUserName').textContent = data.user.displayName;
  $('#currentUserRole').textContent = data.user.role === 'admin' ? '全局管理员' : '团队成员';
  $('#adminButton').hidden = data.user.role !== 'admin';
  $('#addProjectSidebar').hidden = !allowedProjectLines().length;
  const projects = scopedProjects();
  $('#allCount').textContent = scopedParentTasks().length;
  $('#overviewNav').classList.toggle('active', ui.projectId === 'all' && !ui.adminPage);
  $('#projectNav').innerHTML = projects.map((project) => `<button type="button" data-project-id="${escapeHTML(project.id)}" class="${ui.projectId === project.id && !ui.adminPage ? 'active' : ''}"><span class="project-dot" style="background:${COLORS.includes(project.color) ? project.color : COLORS[0]}"></span><span class="project-name">${escapeHTML(project.name)}</span><span class="project-count">${data.tasks.filter((task) => task.projectId === project.id && !task.parentTaskId).length}</span></button>`).join('');
  const project = projectById(ui.projectId);
  $('#breadcrumbCurrent').textContent = project?.name || lineById(ui.lineId)?.name || '总览';
  $('#pageEyebrow').textContent = project ? '项目视图 / PROJECT' : '工作总览 / OVERVIEW';
  $('#pageTitle').innerHTML = `${escapeHTML(project?.name || '把事情推进到下一步')}<span class="heading-period">.</span>`;
  $('#pageSubtitle').textContent = project?.description || (lines.length ? '一个地方看清项目进度、优先级和接下来的工作。' : '等待管理员创建产品线并分配成员。');
  $('#editProjectButton').hidden = !project || !canManageLine(project.lineId);
  $('#newTaskTop').hidden = !projects.length || document.body.classList.contains('planning-mode');
  $('#demoNotice').hidden = true;
  $('#todayLabel').textContent = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date());
}
function renderMetrics() {
  const tasks = scopedParentTasks();
  const done = tasks.filter((task) => task.status === 'done').length;
  const progress = tasks.filter((task) => task.status === 'progress').length;
  const overdue = tasks.filter((task) => task.status !== 'done' && task.dueDate && task.dueDate < localDate()).length;
  const metrics = [['全部任务', tasks.length, '当前范围', 'total', '▦'], ['进行中', progress, '正在推进', 'active', '◷'], ['已完成', done, tasks.length ? `完成率 ${Math.round(done / tasks.length * 100)}%` : '暂无任务', 'done', '✓'], ['已逾期', overdue, overdue ? '建议优先处理' : '没有逾期任务', 'overdue', '!']];
  $('#metrics').innerHTML = metrics.map(([label, number, note, kind, icon]) => `<article class="metric"><div class="metric-top"><span>${label}</span><span class="metric-icon ${kind}">${icon}</span></div><div class="metric-number">${number}</div><div class="metric-note">${note}</div></article>`).join('');
}
function renderFilters() {
  const tasks = scopedParentTasks();
  $('#statusFilters').innerHTML = [['all', '全部'], ['todo', '待办'], ['progress', '进行中'], ['done', '已完成']].map(([key, label]) => `<button type="button" data-status-filter="${key}" class="${ui.status === key ? 'active' : ''}" aria-pressed="${ui.status === key}">${label} ${key === 'all' ? tasks.length : tasks.filter((task) => task.status === key).length}</button>`).join('');
  for (const view of ['list', 'board']) { const button = $(`#${view}ViewButton`); button.classList.toggle('active', ui.view === view); button.setAttribute('aria-pressed', String(ui.view === view)); }
  $('#sortSelect').value = ui.sort;
}
function renderTaskContent() {
  const tasks = visibleTasks(); $('#visibleCount').textContent = tasks.length;
  if (!tasks.length) {
    const hasProjects = scopedProjects().length > 0;
    const filtered = ui.status !== 'all' || ui.search.trim();
    $('#taskContent').innerHTML = `<div class="empty-state"><div class="empty-icon">${filtered ? '⌕' : '＋'}</div><h3>${filtered ? '没有符合条件的任务' : hasProjects ? '这个范围还没有任务' : '从第一个项目开始'}</h3><p>${filtered ? '调整搜索词或状态，看看其他任务。' : hasProjects ? '把下一件要做的事记下来。' : data.productLines.length ? '请让产品线负责人先创建项目。' : '请管理员先创建产品线。'}</p>${filtered || hasProjects || allowedProjectLines().length ? `<button class="button button-primary" data-empty-action="${filtered ? 'clear' : hasProjects ? 'task' : 'project'}" type="button">${filtered ? '清除筛选' : hasProjects ? '新建任务' : '新建项目'}</button>` : ''}</div>`;
    return;
  }
  if (ui.view === 'board') {
    $('#taskContent').innerHTML = `<div class="board">${Object.entries(STATUS).map(([key, label]) => { const column = tasks.filter((task) => task.status === key); return `<section class="board-column" aria-label="${label}"><div class="board-heading"><span>${label}</span><span>${column.length}</span></div><div class="board-cards">${column.length ? column.map((task) => `<button class="board-card ${ui.selectedTaskId === task.id ? 'selected' : ''}" type="button" data-task-id="${escapeHTML(task.id)}"><strong>${escapeHTML(task.title)}</strong><span class="board-project">${escapeHTML(projectById(task.projectId)?.name || '未分类')}${childTasks(task.id).length ? ` · ${childTasks(task.id).length} 项子任务` : ''}</span><span class="board-card-bottom"><span class="priority-pill ${escapeHTML(task.priority)}">${PRIORITY[task.priority]}</span><span class="${dueClass(task)}">${dateLabel(task.dueDate)}</span></span></button>`).join('') : '<div class="board-empty">暂无任务</div>'}</div></section>`; }).join('')}</div>`;
    return;
  }
  $('#taskContent').innerHTML = `<div class="task-table-wrap"><table class="task-table"><thead><tr><th>任务</th><th>状态</th><th>优先级</th><th>截止日期</th><th>负责人</th></tr></thead><tbody>${tasks.map((task) => `<tr data-task-id="${escapeHTML(task.id)}" class="${ui.selectedTaskId === task.id ? 'selected' : ''}" tabindex="0" role="button" aria-label="查看任务：${escapeHTML(task.title)}"><td><div class="task-title">${projectMark(projectById(task.projectId))}<div class="task-title-text"><strong>${escapeHTML(task.title)}</strong><small>${escapeHTML(projectById(task.projectId)?.name || '未分类')}${childTasks(task.id).length ? ` · ${childTasks(task.id).length} 项子任务` : ''}</small></div></div></td><td><span class="status-pill ${escapeHTML(task.status)}">${STATUS[task.status]}</span></td><td><span class="priority-pill ${escapeHTML(task.priority)}">${PRIORITY[task.priority]}</span></td><td class="${dueClass(task)}">${dateLabel(task.dueDate)}</td><td><span class="avatar" title="${escapeHTML(task.assignee || '未分配')}">${escapeHTML(shortName(task.assignee))}</span></td></tr>`).join('')}</tbody></table></div>`;
}
function renderInspector() {
  const task = scopedTasks().find((item) => item.id === ui.selectedTaskId);
  $('#inspector').hidden = !task;
  $('.main-area').classList.toggle('detail-open', Boolean(task));
  $('#inspector').classList.toggle('open', ui.mobileInspector && Boolean(task));
  $('#inspectorScrim').hidden = !(ui.mobileInspector && Boolean(task));
  if (!task) { $('#inspector').innerHTML = ''; return; }
  const project = projectById(task.projectId);
  const parent = task.parentTaskId ? taskById(task.parentTaskId) : null;
  const children = childTasks(task.id);
  const completed = children.filter((child) => child.status === 'done').length;
  const progress = children.length ? Math.round(completed / children.length * 100) : 0;
  const requirement = requirementById(task.requirementId);
  const bug = bugById(task.bugId);
  const childSection = !parent ? `<section class="subtask-section"><div class="subtask-head"><strong>子任务</strong><span>${completed}/${children.length} 已完成</span></div>${children.length ? `<div class="subtask-list">${children.map((child) => `<button type="button" class="subtask-row" data-open-subtask="${escapeHTML(child.id)}"><span class="subtask-indicator ${escapeHTML(child.status)}" aria-hidden="true">${child.status === 'done' ? '✓' : '○'}</span><span>${escapeHTML(child.title)}</span><small>${escapeHTML(STATUS[child.status])}</small></button>`).join('')}</div>` : '<p class="subtask-empty">还没有子任务，可将较大的工作拆成可执行步骤。</p>'}<button class="button button-outline subtask-add" type="button" data-add-subtask="${escapeHTML(task.id)}">＋ 拆分子任务</button></section>` : '';
  $('#inspector').innerHTML = `<div class="inspector-header"><span class="inspector-label">任务详情 / DETAILS</span><button class="icon-button inspector-close" type="button" data-close-inspector aria-label="关闭详情">×</button></div>${parent ? `<button type="button" class="parent-task-link" data-open-subtask="${escapeHTML(parent.id)}">← 返回父任务：${escapeHTML(parent.title)}</button>` : ''}<div class="inspector-project"><span class="project-dot" style="background:${project && COLORS.includes(project.color) ? project.color : COLORS[0]}"></span>${escapeHTML(project?.name || '未分类')}</div><h2>${escapeHTML(task.title)}</h2><p class="inspector-description">${escapeHTML(task.description || '还没有添加任务说明。')}</p><div class="inspector-rule"></div><div class="detail-row"><span>状态</span><select id="detailStatus" aria-label="更改任务状态">${Object.entries(STATUS).map(([key, value]) => `<option value="${key}" ${task.status === key ? 'selected' : ''}>${value}</option>`).join('')}</select></div><div class="detail-row"><span>优先级</span><span class="priority-pill ${escapeHTML(task.priority)}">${PRIORITY[task.priority]}</span></div><div class="detail-row"><span>截止日期</span><span class="${dueClass(task)}">${dateLabel(task.dueDate)}</span></div><div class="detail-row"><span>负责人</span><span>${escapeHTML(task.assignee || '未分配')}</span></div>${task.requirementId ? `<div class="detail-row"><span>关联需求</span><span class="task-link-label">${escapeHTML(requirement?.title || '已归档需求')}</span></div>` : ''}${task.bugId ? `<div class="detail-row"><span>关联 BUG</span><span class="task-link-label">${escapeHTML(bug?.title || '已归档 BUG')}</span></div>` : ''}${children.length ? `<div class="inspector-progress"><div class="inspector-progress-head"><span>子任务完成</span><span>${completed}/${children.length} · ${progress}%</span></div><div class="progress-track"><span style="width:${progress}%"></span></div></div>` : ''}${childSection}<div class="detail-note"><strong>下一步</strong>${task.status === 'done' ? '任务已完成，可以在列表中回顾结果。' : task.status === 'progress' ? '继续推进，并在完成后更新任务状态。' : '开始处理时，将状态切换为“进行中”。'}</div><div class="inspector-actions"><button class="button button-outline" type="button" data-edit-task="${escapeHTML(task.id)}">编辑任务</button>${task.status !== 'done' ? `<button class="button button-primary" type="button" data-complete-task="${escapeHTML(task.id)}">标记完成</button>` : ''}</div>`;
}
function render() { renderNavigation(); renderMetrics(); renderFilters(); renderTaskContent(); renderInspector(); window.PlanningUI?.update(data, ui.lineId, canManageLine, mutate, uploadAttachment, downloadAttachment, refresh, showToast); if (ui.adminPage) renderAdmin(); }

function openSidebar(open) { ui.mobileSidebar = open; $('.sidebar').classList.toggle('open', open); $('#sidebarScrim').hidden = !open; }
function selectLine(lineId) { ui.lineId = lineId; ui.projectId = 'all'; ui.status = 'all'; ui.search = ''; $('#searchInput').value = ''; ui.selectedTaskId = null; ui.mobileInspector = false; openSidebar(false); render(); }
function selectProject(projectId) { closeAdminPage(); ui.projectId = projectId; ui.status = 'all'; ui.search = ''; $('#searchInput').value = ''; ui.selectedTaskId = null; openSidebar(false); ui.mobileInspector = false; window.PlanningUI?.show('tasks'); render(); }
function selectTask(taskId) { ui.selectedTaskId = taskId; ui.mobileInspector = matchMedia('(max-width: 1060px)').matches; renderTaskContent(); renderInspector(); }
// 回到任务管理时恢复宽列表，只有重新点选任务才展开详情。
function clearTaskSelection() { ui.selectedTaskId = null; ui.mobileInspector = false; renderTaskContent(); renderInspector(); }
window.WorkbenchUI = { clearTaskSelection };

function lineFields(line) { return `<div class="field full"><label for="lineName">产品线名称 *</label><input id="lineName" name="name" required maxlength="60" value="${escapeHTML(line?.name || '')}" placeholder="例如：企业服务" /></div><div class="field full"><label for="lineDescription">说明</label><textarea id="lineDescription" name="description" maxlength="240">${escapeHTML(line?.description || '')}</textarea></div><div class="field full"><label for="lineColor">标识颜色</label><select id="lineColor" name="color">${COLORS.map((color, index) => `<option value="${color}" ${line?.color === color ? 'selected' : ''}>${['珊瑚橙', '鼠尾草绿', '雾蓝', '暖沙', '淡紫'][index]}</option>`).join('')}</select></div>`; }
function projectFields(project) { const lines = allowedProjectLines(); const selected = project?.lineId || (ui.lineId !== 'all' ? ui.lineId : lines[0]?.id); return `<div class="field full"><label for="projectName">项目名称 *</label><input id="projectName" name="name" required maxlength="80" value="${escapeHTML(project?.name || '')}" placeholder="例如：秋季产品发布" /></div><div class="field full"><label for="projectDescription">项目说明</label><textarea id="projectDescription" name="description" maxlength="500">${escapeHTML(project?.description || '')}</textarea></div><div class="field"><label for="projectLine">所属产品线</label><select id="projectLine" name="lineId" ${project ? 'disabled' : ''}>${lines.map((line) => `<option value="${escapeHTML(line.id)}" ${line.id === selected ? 'selected' : ''}>${escapeHTML(line.name)}</option>`).join('')}</select></div><div class="field"><label for="projectColor">项目颜色</label><select id="projectColor" name="color">${COLORS.map((color, index) => `<option value="${color}" ${project?.color === color ? 'selected' : ''}>${['珊瑚橙', '鼠尾草绿', '雾蓝', '暖沙', '淡紫'][index]}</option>`).join('')}</select></div>`; }
function assigneeOptions(lineId, selected) { return `<option value="">未分配</option>${data.members.filter((member) => !member.disabledAt && (member.role === 'admin' || data.memberships.some((entry) => entry.userId === member.id && entry.lineId === lineId))).map((member) => `<option value="${escapeHTML(member.id)}" ${member.id === selected ? 'selected' : ''}>${escapeHTML(member.displayName)}</option>`).join('')}`; }
function taskLinkOptions(kind, lineId, selected) {
  const items = (kind === 'requirement' ? data.requirements : data.bugs).filter((item) => item.lineId === lineId);
  const options = items.map((item) => `<option value="${escapeHTML(item.id)}" ${item.id === selected ? 'selected' : ''}>${escapeHTML(item.title)}</option>`).join('');
  return `<option value="">不关联</option>${options}${selected && !items.some((item) => item.id === selected) ? `<option value="${escapeHTML(selected)}" selected>已归档${kind === 'requirement' ? '需求' : ' BUG'}</option>` : ''}`;
}
function taskFields(task, parent = null) {
  const projects = parent ? data.projects.filter((item) => item.id === parent.projectId) : scopedProjects();
  const selected = task?.projectId || parent?.projectId || (ui.projectId !== 'all' ? ui.projectId : projects[0]?.id);
  const project = projectById(selected);
  const parentNote = parent ? `<p class="task-parent-note field full">父任务：${escapeHTML(parent.title)} · 子任务与父任务共用所属项目</p>` : '';
  return `${parentNote}<div class="field full"><label for="taskTitle">任务名称 *</label><input id="taskTitle" name="title" required maxlength="120" value="${escapeHTML(task?.title || '')}" placeholder="明确写出要完成的事" /></div><div class="field full"><label for="taskDescription">任务说明</label><textarea id="taskDescription" name="description" maxlength="2000">${escapeHTML(task?.description || '')}</textarea></div><div class="field"><label for="taskProject">所属项目 *</label><select id="taskProject" name="projectId" required ${parent ? 'disabled' : ''}>${projects.map((item) => `<option value="${escapeHTML(item.id)}" ${item.id === selected ? 'selected' : ''}>${escapeHTML(item.name)}</option>`).join('')}</select></div><div class="field"><label for="taskStatus">状态</label><select id="taskStatus" name="status">${Object.entries(STATUS).map(([key, value]) => `<option value="${key}" ${task?.status === key ? 'selected' : ''}>${value}</option>`).join('')}</select></div><div class="field"><label for="taskPriority">优先级</label><select id="taskPriority" name="priority">${Object.entries(PRIORITY).map(([key, value]) => `<option value="${key}" ${task?.priority === key || !task && key === 'medium' ? 'selected' : ''}>${value}</option>`).join('')}</select></div><div class="field"><label for="taskDue">截止日期</label><input id="taskDue" name="dueDate" type="date" value="${escapeHTML(task?.dueDate || '')}" /></div><div class="field full"><label for="taskAssignee">负责人</label><select id="taskAssignee" name="assigneeId">${assigneeOptions(project?.lineId, task?.assigneeId)}</select></div><div class="field full"><label for="taskRequirement">关联需求</label><select id="taskRequirement" name="requirementId">${taskLinkOptions('requirement', project?.lineId, task ? task.requirementId : parent?.requirementId)}</select></div><div class="field full"><label for="taskBug">关联 BUG</label><select id="taskBug" name="bugId">${taskLinkOptions('bug', project?.lineId, task ? task.bugId : parent?.bugId)}</select></div>`;
}
function memberFields(member) { const assigned = data.memberships.filter((entry) => entry.userId === member?.id); const lineRole = assigned.some((entry) => entry.role === 'manager') ? 'manager' : 'member'; return `<div class="field"><label for="memberUsername">登录账号 *</label><input id="memberUsername" name="username" maxlength="40" pattern="[A-Za-z0-9._-]+" ${member ? 'disabled' : 'required'} value="${escapeHTML(member?.username || '')}" placeholder="例如 zhangsan" /></div><div class="field"><label for="memberName">显示名称 *</label><input id="memberName" name="displayName" maxlength="60" required value="${escapeHTML(member?.displayName || '')}" /></div>${member ? '' : '<div class="field full"><label for="memberPassword">初始密码 *（至少 12 位）</label><input id="memberPassword" name="password" type="password" minlength="12" maxlength="128" required autocomplete="new-password" /></div>'}<div class="field full"><label>授权产品线 *</label><div class="checkbox-list">${data.productLines.map((line) => `<label><input type="checkbox" name="lineIds" value="${escapeHTML(line.id)}" ${assigned.some((entry) => entry.lineId === line.id) ? 'checked' : ''} />${escapeHTML(line.name)}</label>`).join('')}</div></div><div class="field"><label for="memberRole">产品线角色</label><select id="memberRole" name="lineRole"><option value="member" ${lineRole === 'member' ? 'selected' : ''}>成员 · 可管理任务</option><option value="manager" ${lineRole === 'manager' ? 'selected' : ''}>负责人 · 可管理项目和任务</option></select></div>${member ? `<div class="field"><label for="memberDisabled">账号状态</label><select id="memberDisabled" name="disabled"><option value="false" ${!member.disabledAt ? 'selected' : ''}>正常</option><option value="true" ${member.disabledAt ? 'selected' : ''}>停用</option></select></div><p class="field-hint">重置初始密码请在成员列表中单独操作。</p>` : ''}`; }

function openEditor(type, id = null, parentTaskId = null) {
  if (['line', 'member'].includes(type)) { openAdminEditor(type, id); return; }
  if (type === 'task' && !scopedProjects().length) { showToast('请先创建项目'); return; }
  if (type === 'project' && !allowedProjectLines().length) { showToast('当前账号没有创建项目的权限'); return; }
  if (type === 'member' && !data.productLines.length) { showToast('请先创建产品线'); return; }
  const item = id ? ({ task: taskById, project: projectById, line: lineById, member: (key) => data.members.find((member) => member.id === key) }[type]?.(id)) : null;
  if (id && !item) { showToast('记录已不存在，请刷新后重试'); return; }
  const parent = type === 'task' ? taskById(item?.parentTaskId || parentTaskId) : null;
  if (parentTaskId && (!parent || parent.parentTaskId)) { showToast('只能拆分顶层任务'); return; }
  ui.editor = { type, id, parentTaskId: parent?.id || null };
  const label = { task: '任务', project: '项目', line: '产品线', member: '成员' }[type];
  $('#dialogEyebrow').textContent = `${id ? 'EDIT' : 'NEW'} ${type.toUpperCase()}`;
  $('#dialogTitle').textContent = `${id ? '编辑' : '新建'}${parent ? '子' : ''}${label}`;
  $('#formFields').innerHTML = (type === 'task' ? taskFields(item, parent) : ({ project: projectFields, line: lineFields, member: memberFields }[type])(item)) + '<p id="editorError" class="auth-error field full" role="alert" hidden></p>';
  $('#deleteItem').hidden = !id || !['task', 'project'].includes(type);
  $('#deleteItem').textContent = `归档${label}`;
  $('#editorDialog').showModal(); $('#formFields input, #formFields select')?.focus();
}
function closeEditor() { if (['line', 'member', 'reset'].includes(ui.editor?.type)) { $('#adminEditor').hidden = true; $('#adminLayout').classList.remove('editing'); $('#adminEditorForm').reset(); $('#adminEditorFields').innerHTML = ''; } else $('#editorDialog').close(); ui.editor = null; }
async function saveEditor(event) {
  event.preventDefault(); if (!ui.editor) return;
  const formElement = event.currentTarget;
  const form = new FormData(formElement); const { type, id, parentTaskId } = ui.editor;
  const values = Object.fromEntries(form.entries());
  const submit = formElement.querySelector('button[type="submit"]');
  submit.disabled = true;
  formElement.querySelector('[role="alert"]').hidden = true;
  try {
    if (type === 'line') await mutate(id ? 'line.update' : 'line.create', { id, name: values.name, description: values.description, color: values.color }, '产品线已保存');
    if (type === 'member') await mutate(id ? 'member.update' : 'member.create', { id, username: values.username, displayName: values.displayName, password: values.password, lineIds: form.getAll('lineIds'), lineRole: values.lineRole, disabled: values.disabled === 'true' }, '成员已保存');
    if (type === 'reset') await mutate('member.resetPassword', { id, password: values.password }, '密码已重置，请安全地告知成员');
    if (type === 'project') { const project = id ? projectById(id) : null; await mutate('project.save', { id, lineId: project?.lineId || values.lineId, name: values.name, description: values.description, color: values.color, updatedAt: project?.updatedAt }, '项目已保存'); }
    if (type === 'task') { const task = id ? taskById(id) : null; await mutate('task.save', { id, parentTaskId, title: values.title, description: values.description, projectId: values.projectId || taskById(parentTaskId)?.projectId, status: values.status, priority: values.priority, dueDate: values.dueDate, assigneeId: values.assigneeId, requirementId: values.requirementId, bugId: values.bugId, updatedAt: task?.updatedAt }, parentTaskId ? '子任务已保存' : '任务已保存'); }
    closeEditor();
  } catch (error) { const target = formElement.querySelector('[role="alert"]'); target.textContent = error.message || '保存失败'; target.hidden = false; }
  finally { submit.disabled = false; }
}
async function archiveEditorItem() {
  if (!ui.editor?.id) return;
  const { type, id } = ui.editor;
  const item = type === 'project' ? projectById(id) : taskById(id);
  const count = type === 'project' ? data.tasks.filter((task) => task.projectId === id).length : childTasks(id).length;
  if (!confirm(type === 'project' ? `确定归档“${item.name}”及其 ${count} 项任务吗？归档后将不再显示。` : `确定归档任务“${item.title}”吗？${count ? `其 ${count} 项子任务也会一并归档。` : '归档后将不再显示。'}`)) return;
  try { await mutate(`${type}.archive`, { id, updatedAt: item.updatedAt }, '已归档'); closeEditor(); }
  catch (error) { const target = $('#editorError'); target.textContent = error.message || '归档失败'; target.hidden = false; }
}

// 管理功能放入主内容区，复用工作台导航和数据刷新，不叠加管理弹窗。
function ensureAdminPage() {
  const page = document.createElement('section'); page.id = 'adminView'; page.className = 'admin-view'; page.hidden = true;
  page.setAttribute('aria-labelledby', 'adminPageTitle');
  page.innerHTML = `<header class="admin-head"><div><div class="section-kicker">团队设置</div><h1 id="adminPageTitle" tabindex="-1">产品线与成员</h1><p>管理产品线、团队成员和访问权限。</p></div><button class="button button-outline" type="button" data-close-admin>返回任务管理</button></header><nav class="admin-tabs" aria-label="管理视图"><button type="button" data-admin-tab="lines">产品线 <span id="adminLineCount"></span></button><button type="button" data-admin-tab="members">成员 <span id="adminMemberCount"></span></button></nav><div id="adminLayout" class="admin-layout"><section class="admin-panel"><div class="admin-panel-head"><h2 id="adminListTitle">产品线</h2><button id="adminCreate" class="button button-primary" type="button">＋ 新建产品线</button></div><div id="adminLines" class="admin-list"></div><div id="adminMembers" class="admin-list" hidden></div></section><aside id="adminEditor" class="admin-editor" aria-labelledby="adminEditorTitle" hidden><form id="adminEditorForm"><h2 id="adminEditorTitle"></h2><div id="adminEditorFields" class="form-fields"></div><p id="adminEditorError" class="auth-error" role="alert" hidden></p><div class="dialog-actions"><span class="dialog-spacer"></span><button class="button button-outline" type="button" data-cancel-admin-editor>取消</button><button id="adminSave" class="button button-primary" type="submit">保存</button></div></form></aside></div>`;
  $('.content').append(page);
}

// 哈希地址让管理页面可刷新，并由浏览器历史恢复当前页签。
function showAdminPage(section = 'lines', updateAddress = true) {
  if (data.user?.role !== 'admin') return;
  const opening = !ui.adminPage || ui.adminTab !== section;
  if (ui.adminTab !== section && ['line', 'member', 'reset'].includes(ui.editor?.type)) closeEditor();
  ui.adminPage = true; ui.adminTab = section;
  document.body.classList.add('admin-mode'); $('#adminView').hidden = false;
  $('#adminButton').classList.add('active'); $('#adminButton').setAttribute('aria-current', 'page');
  openSidebar(false); clearTaskSelection(); renderAdmin();
  $('#overviewNav').classList.remove('active');
  for (const button of document.querySelectorAll('[data-project-id]')) button.classList.remove('active');
  if (updateAddress && location.hash !== `#team-${section}`) location.hash = `team-${section}`;
  if (opening) { $('#adminPageTitle').focus({ preventScroll: true }); $('#adminPageTitle').scrollIntoView({ block: 'start' }); }
}

// 离开管理页时清除表单和导航状态，避免成员信息留在其他工作视图。
function closeAdminPage(updateAddress = true) {
  if (!ui.adminPage) return;
  if (['line', 'member', 'reset'].includes(ui.editor?.type)) closeEditor();
  ui.adminPage = false; document.body.classList.remove('admin-mode'); $('#adminView').hidden = true;
  $('#adminButton').classList.remove('active'); $('#adminButton').removeAttribute('aria-current');
  if (updateAddress && /^#team-(lines|members)$/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
}

// 身份由服务端读取后再恢复管理地址，普通成员不能凭地址打开管理页。
function syncAdminRoute() {
  if (!data.user) return;
  const match = location.hash.match(/^#team-(lines|members)$/);
  if (match && data.user.role === 'admin') showAdminPage(match[1], false);
  else if (ui.adminPage) { closeAdminPage(false); window.PlanningUI?.show('tasks'); render(); }
}

// 列表刷新不重建编辑表单，确保失败或刷新后用户输入仍被保留。
function renderAdmin() {
  if (data.user?.role !== 'admin') { closeAdminPage(); return; }
  const members = data.members.filter(member => member.role !== 'admin');
  const isLines = ui.adminTab === 'lines';
  $('#breadcrumbCurrent').textContent = '产品线与成员';
  $('#adminLineCount').textContent = data.productLines.length; $('#adminMemberCount').textContent = members.length;
  $('#adminListTitle').textContent = isLines ? '产品线' : '团队成员';
  $('#adminCreate').textContent = isLines ? '＋ 新建产品线' : '＋ 新建成员';
  $('#adminCreate').disabled = !isLines && !data.productLines.length;
  $('#adminLines').hidden = !isLines; $('#adminMembers').hidden = isLines;
  for (const button of document.querySelectorAll('[data-admin-tab]')) {
    const active = button.dataset.adminTab === ui.adminTab;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  }
  $('#adminLines').innerHTML = data.productLines.length ? data.productLines.map(line => `<button class="admin-item" type="button" data-line-id="${escapeHTML(line.id)}" aria-label="编辑产品线：${escapeHTML(line.name)}"><span class="admin-record"><strong>${escapeHTML(line.name)}</strong><small>${escapeHTML(line.description || '暂无说明')}</small></span><span class="admin-record-meta">${data.projects.filter(project => project.lineId === line.id).length} 个项目 · ${data.memberships.filter(entry => entry.lineId === line.id).length} 位成员</span><span class="admin-edit-label">编辑 →</span></button>`).join('') : '<p class="admin-empty">还没有产品线，先新建一个。</p>';
  $('#adminMembers').innerHTML = members.length ? members.map(member => `<div class="admin-item"><button class="admin-record member-record" type="button" data-member-id="${escapeHTML(member.id)}" aria-label="编辑成员：${escapeHTML(member.displayName)}"><strong>${escapeHTML(member.displayName)}</strong><small>${escapeHTML(member.username)} · ${member.disabledAt ? '已停用' : '正常'} · ${data.memberships.filter(entry => entry.userId === member.id).length} 条产品线</small></button><button class="button button-outline" type="button" data-reset-member="${escapeHTML(member.id)}" aria-label="重置${escapeHTML(member.displayName)}的密码">重置密码</button></div>`).join('') : '<p class="admin-empty">还没有成员。创建成员后分配产品线。</p>';
}

// 新建、编辑和重置均在页面表单中完成，密码重置通过显式勾选确认影响。
function openAdminEditor(type, id = null) {
  if (data.user?.role !== 'admin') return;
  if (type === 'member' && !data.productLines.length) { showToast('请先创建产品线'); return; }
  const item = id ? (type === 'line' ? lineById(id) : data.members.find(member => member.id === id && member.role !== 'admin')) : null;
  if (id && !item) { showToast('记录已不存在，请刷新后重试'); return; }
  showAdminPage(type === 'line' ? 'lines' : 'members');
  ui.editor = { type, id }; $('#adminEditor').hidden = false; $('#adminLayout').classList.add('editing');
  $('#adminEditorTitle').textContent = type === 'reset' ? `重置 ${item.displayName} 的密码` : `${id ? '编辑' : '新建'}${type === 'line' ? '产品线' : '成员'}`;
  $('#adminEditorFields').innerHTML = type === 'reset' ? `<div class="field full"><label for="adminResetPassword">新的初始密码 *</label><input id="adminResetPassword" type="password" name="password" minlength="12" maxlength="128" autocomplete="new-password" required /><small class="field-help">至少 12 位，请通过安全渠道告知成员。</small></div><label class="admin-reset-confirm field full"><input type="checkbox" required />我确认重置密码，原有登录会话将失效，成员下次登录须改密。</label>` : type === 'line' ? lineFields(item) : memberFields(item);
  $('#adminEditorError').hidden = true; $('#adminSave').textContent = type === 'reset' ? '确认重置密码' : '保存';
  $('#adminEditorFields input:not(:disabled), #adminEditorFields select')?.focus();
}

function exportData() {
  const content = JSON.stringify({ exportedAt: new Date().toISOString(), productLines: data.productLines, projects: data.projects, tasks: data.tasks, roadmapItems: data.roadmapItems, requirements: data.requirements, bugs: data.bugs, releases: data.releases, releaseTasks: data.releaseTasks, releaseBugs: data.releaseBugs, attachmentMetadata: data.attachments }, null, 2);
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = `项目任务备份-${localDate()}.json`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000); showToast('当前可见数据已导出，不含附件文件');
}

$('#authForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const formElement = event.currentTarget; const form = new FormData(formElement);
  $('#authError').hidden = true;
  try { const result = await api('POST', { action: 'session.login', username: form.get('username'), password: form.get('password') }); formElement.reset(); if (result.user.mustChangePassword) showAuth('', true); else await refresh(); }
  catch (error) { showAuth(error.message || '登录失败'); }
});
$('#passwordForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const formElement = event.currentTarget; const form = new FormData(formElement);
  if (form.get('newPassword') !== form.get('confirmPassword')) { showAuth('两次输入的新密码不一致', true); return; }
  try { await api('POST', { action: 'password.change', currentPassword: form.get('currentPassword'), newPassword: form.get('newPassword') }); formElement.reset(); await refresh(); }
  catch (error) { showAuth(error.message || '修改密码失败', true); }
});
$('#logoutButton').addEventListener('click', async () => { try { await api('POST', { action: 'session.logout' }); } catch { /* 即使服务暂时不可用也清除当前界面数据。 */ } closeAdminPage(); data = { user: null, productLines: [], memberships: [], members: [], projects: [], tasks: [], roadmapItems: [], requirements: [], bugs: [], releases: [], releaseTasks: [], releaseBugs: [], attachments: [] }; ui.selectedTaskId = null; ui.mobileInspector = false; window.PlanningUI?.show('tasks'); showAuth(); });
$('#lineSelect').addEventListener('change', (event) => selectLine(event.target.value));
$('#overviewNav').addEventListener('click', () => selectProject('all'));
$('#projectNav').addEventListener('click', (event) => { const button = event.target.closest('[data-project-id]'); if (button) selectProject(button.dataset.projectId); });
$('#addProjectSidebar').addEventListener('click', () => openEditor('project'));
$('#editProjectButton').addEventListener('click', () => openEditor('project', ui.projectId));
$('#newTaskTop').addEventListener('click', () => openEditor('task'));
$('#mobileMenu').addEventListener('click', () => openSidebar(true));
$('#sidebarScrim').addEventListener('click', () => openSidebar(false));
$('#inspectorScrim').addEventListener('click', () => { ui.mobileInspector = false; ui.selectedTaskId = null; renderTaskContent(); renderInspector(); });
$('#listViewButton').addEventListener('click', () => { ui.view = 'list'; renderFilters(); renderTaskContent(); });
$('#boardViewButton').addEventListener('click', () => { ui.view = 'board'; renderFilters(); renderTaskContent(); });
$('#statusFilters').addEventListener('click', (event) => { const button = event.target.closest('[data-status-filter]'); if (button) { ui.status = button.dataset.statusFilter; renderFilters(); renderTaskContent(); } });
$('#searchInput').addEventListener('input', (event) => { ui.search = event.target.value; renderTaskContent(); });
$('#sortSelect').addEventListener('change', (event) => { ui.sort = event.target.value; renderTaskContent(); });
$('#taskContent').addEventListener('click', (event) => { const action = event.target.closest('[data-empty-action]'); if (action) { if (action.dataset.emptyAction === 'clear') { ui.status = 'all'; ui.search = ''; $('#searchInput').value = ''; render(); } else openEditor(action.dataset.emptyAction); return; } const task = event.target.closest('[data-task-id]'); if (task) selectTask(task.dataset.taskId); });
$('#taskContent').addEventListener('keydown', (event) => { if (['Enter', ' '].includes(event.key)) { const task = event.target.closest('tr[data-task-id]'); if (task) { event.preventDefault(); selectTask(task.dataset.taskId); } } });
$('#inspector').addEventListener('click', async (event) => { if (event.target.closest('[data-close-inspector]')) { ui.mobileInspector = false; ui.selectedTaskId = null; renderTaskContent(); renderInspector(); return; } const open = event.target.closest('[data-open-subtask]'); if (open) selectTask(open.dataset.openSubtask); const add = event.target.closest('[data-add-subtask]'); if (add) openEditor('task', null, add.dataset.addSubtask); const edit = event.target.closest('[data-edit-task]'); if (edit) openEditor('task', edit.dataset.editTask); const complete = event.target.closest('[data-complete-task]'); if (complete) { const task = taskById(complete.dataset.completeTask); if (task) try { await mutate('task.save', { ...task, status: 'done', updatedAt: task.updatedAt }, '任务已完成'); } catch (error) { showToast(error.message || '更新失败'); } } });
$('#inspector').addEventListener('change', async (event) => { if (event.target.id === 'detailStatus') { const task = taskById(ui.selectedTaskId); if (task) try { await mutate('task.save', { ...task, status: event.target.value, updatedAt: task.updatedAt }, '状态已更新'); } catch (error) { showToast(error.message || '更新失败'); renderInspector(); } } });
$('#editorForm').addEventListener('submit', saveEditor);
$('#closeDialog').addEventListener('click', closeEditor);
$('#cancelDialog').addEventListener('click', closeEditor);
$('#deleteItem').addEventListener('click', archiveEditorItem);
$('#editorDialog').addEventListener('close', () => { ui.editor = null; });
$('#formFields').addEventListener('change', (event) => { if (event.target.id === 'taskProject') { const project = projectById(event.target.value); $('#taskAssignee').innerHTML = assigneeOptions(project?.lineId, null); $('#taskRequirement').innerHTML = taskLinkOptions('requirement', project?.lineId, null); $('#taskBug').innerHTML = taskLinkOptions('bug', project?.lineId, null); } });
$('#exportButton').addEventListener('click', exportData);
$('#adminButton').addEventListener('click', () => showAdminPage());
ensureAdminPage();
$('#adminEditorForm').addEventListener('submit', saveEditor);
window.addEventListener('hashchange', syncAdminRoute);
$('#adminView').addEventListener('click', event => {
  if (event.target.closest('[data-close-admin]')) selectProject('all');
  if (event.target.closest('[data-cancel-admin-editor]')) closeEditor();
  const tab = event.target.closest('[data-admin-tab]'); if (tab) showAdminPage(tab.dataset.adminTab);
  if (event.target.closest('#adminCreate')) openAdminEditor(ui.adminTab === 'lines' ? 'line' : 'member');
  const line = event.target.closest('[data-line-id]'); if (line) openAdminEditor('line', line.dataset.lineId);
  const member = event.target.closest('[data-member-id]'); if (member) openAdminEditor('member', member.dataset.memberId);
  const reset = event.target.closest('[data-reset-member]'); if (reset) openAdminEditor('reset', reset.dataset.resetMember);
});
refresh();
