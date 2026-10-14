// 单页工作台在浏览器本地保存数据，避免刷新后丢失工作进度。
const STORAGE_KEY = 'guidao-project-workbench-v1';
const STATUS = { todo: '待办', progress: '进行中', done: '已完成' };
const PRIORITY = { high: '高优先级', medium: '中优先级', low: '低优先级' };
const COLORS = ['#e98468', '#749b84', '#7293bb', '#b99b72', '#9b88b0'];
const $ = (selector) => document.querySelector(selector);
const uid = () => globalThis.crypto?.randomUUID?.() || `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const escapeHTML = (value = '') => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const localDate = (offset = 0) => { const date = new Date(); date.setDate(date.getDate() + offset); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
const dateLabel = (value) => value ? `${Number(value.slice(5, 7))}月${Number(value.slice(8, 10))}日` : '未设置';
const shortName = (value) => String(value || '我').trim().slice(0, 1).toUpperCase();

// 首次打开提供明确标识的演示内容，使项目和任务操作可以立即体验。
function createDemoData() {
  const now = new Date().toISOString();
  const projects = [
    { id: uid(), name: '产品升级计划', description: '优化产品体验与核心流程', color: COLORS[0], createdAt: now, sample: true },
    { id: uid(), name: '品牌官网', description: '新官网内容与上线准备', color: COLORS[1], createdAt: now, sample: true },
    { id: uid(), name: '客户交付', description: '客户项目里程碑与交付事项', color: COLORS[2], createdAt: now, sample: true },
  ];
  const task = (projectIndex, title, description, status, priority, offset, assignee) => ({ id: uid(), projectId: projects[projectIndex].id, title, description, status, priority, dueDate: localDate(offset), assignee, createdAt: now, updatedAt: now });
  return { demo: true, projects, tasks: [
    task(0, '梳理新版本功能范围', '整理需求边界，与团队确认本轮交付内容。', 'progress', 'high', 1, '林'),
    task(0, '完成仪表盘交互稿', '补齐列表、筛选与任务详情的主要交互状态。', 'todo', 'high', 3, '陈'),
    task(0, '回顾用户访谈记录', '提炼高频问题并更新优先级。', 'done', 'medium', -2, '周'),
    task(1, '确认首页内容结构', '确定各区块文案和页面阅读顺序。', 'progress', 'medium', 2, '许'),
    task(1, '准备案例展示素材', '收集案例截图、说明和授权信息。', 'todo', 'medium', 6, '陈'),
    task(1, '检查移动端导航', '验证小屏幕下菜单和关键按钮的可用性。', 'todo', 'low', 5, '林'),
    task(2, '交付阶段成果报告', '汇总本阶段进展、问题与下一步安排。', 'todo', 'high', 0, '周'),
    task(2, '确认下一轮评审时间', '与客户确认评审参与人和时间。', 'done', 'low', -1, '许'),
  ] };
}

// 仅接受结构正确的本地数据；损坏或旧格式数据回退到演示工作区。
function validData(data) {
  return data && Array.isArray(data.projects) && Array.isArray(data.tasks)
    && data.projects.every((project) => project && typeof project.id === 'string' && typeof project.name === 'string')
    && data.tasks.every((task) => task && typeof task.id === 'string' && typeof task.projectId === 'string' && typeof task.title === 'string');
}
function loadData() {
  try { const raw = localStorage.getItem(STORAGE_KEY); if (raw) { const parsed = JSON.parse(raw); if (validData(parsed)) { if (parsed.demo && !parsed.projects.some((project) => project.sample !== undefined)) parsed.projects.forEach((project) => { project.sample = true; }); return parsed; } } } catch { /* 损坏数据交给首次状态处理。 */ }
  const initial = createDemoData();
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(initial)); } catch { /* 私密模式可能禁用存储，当前会话仍可使用。 */ }
  return initial;
}

let data = loadData();
const ui = { projectId: 'all', status: 'all', view: 'list', sort: 'due', search: '', selectedTaskId: data.tasks[0]?.id || null, mobileSidebar: false, mobileInspector: false, editor: null };
let toastTimer;
const projectById = (id) => data.projects.find((project) => project.id === id);
const taskById = (id) => data.tasks.find((task) => task.id === id);
const scopedTasks = () => data.tasks.filter((task) => ui.projectId === 'all' || task.projectId === ui.projectId);
function saveData() {
  data.demo = data.projects.some((project) => project.sample);
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch { showToast('浏览器无法保存数据，请先导出备份'); }
  render();
}
function showToast(message) {
  const toast = $('#toast'); toast.textContent = message; toast.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 3000);
}
function projectMark(project) {
  if (!project) return '';
  const color = COLORS.includes(project.color) ? project.color : COLORS[0];
  return `<span class="task-project-mark" style="background:${color}22;color:${color}">${escapeHTML(shortName(project.name))}</span>`;
}
function dueClass(task) {
  if (!task.dueDate || task.status === 'done') return '';
  if (task.dueDate < localDate()) return 'due-overdue';
  if (task.dueDate <= localDate(2)) return 'due-soon';
  return '';
}
function visibleTasks() {
  const term = ui.search.trim().toLocaleLowerCase();
  const results = scopedTasks().filter((task) => (ui.status === 'all' || task.status === ui.status)
    && (!term || [task.title, task.description, task.assignee, projectById(task.projectId)?.name].some((item) => String(item || '').toLocaleLowerCase().includes(term))));
  const priorityOrder = { high: 0, medium: 1, low: 2 };
  return results.sort((a, b) => {
    if (ui.sort === 'updated') return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    if (ui.sort === 'priority') return (priorityOrder[a.priority] ?? 3) - (priorityOrder[b.priority] ?? 3) || String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999'));
    return String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999'));
  });
}

// 导航和概览基于当前项目范围计算，状态筛选只影响下方任务视图。
function renderNavigation() {
  $('#allCount').textContent = data.tasks.length;
  $('#overviewNav').classList.toggle('active', ui.projectId === 'all');
  $('#projectNav').innerHTML = data.projects.map((project) => `<button type="button" data-project-id="${escapeHTML(project.id)}" class="${ui.projectId === project.id ? 'active' : ''}"><span class="project-dot" style="background:${COLORS.includes(project.color) ? project.color : COLORS[0]}"></span><span class="project-name">${escapeHTML(project.name)}</span><span class="project-count">${data.tasks.filter((task) => task.projectId === project.id).length}</span></button>`).join('');
  const project = projectById(ui.projectId);
  $('#breadcrumbCurrent').textContent = project?.name || '总览';
  $('#pageEyebrow').textContent = project ? '项目视图 / PROJECT' : '工作总览 / OVERVIEW';
  $('#pageTitle').innerHTML = `${escapeHTML(project?.name || '把事情推进到下一步')}<span class="heading-period">.</span>`;
  $('#pageSubtitle').textContent = project?.description || '一个地方看清项目进度、优先级和接下来的工作。';
  $('#editProjectButton').hidden = !project;
  $('#demoNotice').hidden = !data.demo;
  $('#todayLabel').textContent = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date());
}
function renderMetrics() {
  const tasks = scopedTasks();
  const done = tasks.filter((task) => task.status === 'done').length;
  const progress = tasks.filter((task) => task.status === 'progress').length;
  const overdue = tasks.filter((task) => task.status !== 'done' && task.dueDate && task.dueDate < localDate()).length;
  const metrics = [
    ['全部任务', tasks.length, '当前项目范围', 'total', '▦'],
    ['进行中', progress, '正在推进', 'active', '◷'],
    ['已完成', done, tasks.length ? `完成率 ${Math.round(done / tasks.length * 100)}%` : '暂无任务', 'done', '✓'],
    ['已逾期', overdue, overdue ? '建议优先处理' : '没有逾期任务', 'overdue', '!'],
  ];
  $('#metrics').innerHTML = metrics.map(([label, number, note, kind, icon]) => `<article class="metric"><div class="metric-top"><span>${label}</span><span class="metric-icon ${kind}">${icon}</span></div><div class="metric-number">${number}</div><div class="metric-note">${note}</div></article>`).join('');
}
function renderFilters() {
  const tasks = scopedTasks();
  const filters = [['all', '全部'], ['todo', '待办'], ['progress', '进行中'], ['done', '已完成']];
  $('#statusFilters').innerHTML = filters.map(([key, label]) => `<button type="button" data-status-filter="${key}" class="${ui.status === key ? 'active' : ''}" aria-pressed="${ui.status === key}">${label} ${key === 'all' ? tasks.length : tasks.filter((task) => task.status === key).length}</button>`).join('');
  $('#listViewButton').classList.toggle('active', ui.view === 'list');
  $('#boardViewButton').classList.toggle('active', ui.view === 'board');
  $('#listViewButton').setAttribute('aria-pressed', String(ui.view === 'list'));
  $('#boardViewButton').setAttribute('aria-pressed', String(ui.view === 'board'));
  $('#sortSelect').value = ui.sort;
}
function renderTaskContent() {
  const tasks = visibleTasks();
  $('#visibleCount').textContent = tasks.length;
  const content = $('#taskContent');
  if (!tasks.length) {
    const hasProjects = data.projects.length > 0;
    const hasFilter = ui.status !== 'all' || ui.search.trim();
    content.innerHTML = `<div class="empty-state"><div class="empty-icon">${hasFilter ? '⌕' : '＋'}</div><h3>${hasFilter ? '没有符合条件的任务' : hasProjects ? '这个项目还没有任务' : '从第一个项目开始'}</h3><p>${hasFilter ? '调整搜索词或切换状态，看看其他任务。' : hasProjects ? '把下一件要做的事记下来，进度会从这里开始。' : '先创建项目，再把工作拆成清晰的任务。'}</p><button class="button button-primary" data-empty-action="${hasFilter ? 'clear' : hasProjects ? 'task' : 'project'}" type="button">${hasFilter ? '清除筛选' : hasProjects ? '新建任务' : '新建项目'}</button></div>`;
    return;
  }
  if (ui.view === 'board') {
    content.innerHTML = `<div class="board">${Object.entries(STATUS).map(([key, label]) => { const columnTasks = tasks.filter((task) => task.status === key); return `<section class="board-column" aria-label="${label}"><div class="board-heading"><span>${label}</span><span>${columnTasks.length}</span></div><div class="board-cards">${columnTasks.length ? columnTasks.map((task) => { const project = projectById(task.projectId); return `<button class="board-card ${ui.selectedTaskId === task.id ? 'selected' : ''}" type="button" data-task-id="${escapeHTML(task.id)}"><strong>${escapeHTML(task.title)}</strong><span class="board-project">${escapeHTML(project?.name || '未分类')}</span><span class="board-card-bottom"><span class="priority-pill ${escapeHTML(task.priority)}">${PRIORITY[task.priority] || '未设置'}</span><span class="${dueClass(task)}">${dateLabel(task.dueDate)}</span></span></button>`; }).join('') : '<div class="board-empty">暂无任务</div>'}</div></section>`; }).join('')}</div>`;
    return;
  }
  content.innerHTML = `<div class="task-table-wrap"><table class="task-table"><thead><tr><th>任务</th><th>状态</th><th>优先级</th><th>截止日期</th><th>负责人</th></tr></thead><tbody>${tasks.map((task) => { const project = projectById(task.projectId); return `<tr data-task-id="${escapeHTML(task.id)}" class="${ui.selectedTaskId === task.id ? 'selected' : ''}" tabindex="0" role="button" aria-label="查看任务：${escapeHTML(task.title)}"><td><div class="task-title">${projectMark(project)}<div class="task-title-text"><strong>${escapeHTML(task.title)}</strong><small>${escapeHTML(project?.name || '未分类')}</small></div></div></td><td><span class="status-pill ${escapeHTML(task.status)}">${STATUS[task.status] || '待办'}</span></td><td><span class="priority-pill ${escapeHTML(task.priority)}">${PRIORITY[task.priority] || '未设置'}</span></td><td class="${dueClass(task)}">${dateLabel(task.dueDate)}</td><td><span class="avatar" title="${escapeHTML(task.assignee || '未分配')}">${escapeHTML(shortName(task.assignee))}</span></td></tr>`; }).join('')}</tbody></table></div>`;
}
function renderInspector() {
  const task = taskById(ui.selectedTaskId);
  const inspector = $('#inspector');
  inspector.classList.toggle('open', ui.mobileInspector && Boolean(task));
  $('#inspectorScrim').hidden = !(ui.mobileInspector && Boolean(task));
  if (!task) { inspector.innerHTML = '<div class="inspector-header"><span class="inspector-label">任务详情 / DETAILS</span><button class="icon-button inspector-close" type="button" data-close-inspector aria-label="关闭详情">×</button></div><div class="inspector-empty"><div class="inspector-empty-icon">☷</div>选择一项任务查看详情</div>'; return; }
  const project = projectById(task.projectId);
  const progress = task.status === 'done' ? 100 : task.status === 'progress' ? 56 : 0;
  inspector.innerHTML = `<div class="inspector-header"><span class="inspector-label">任务详情 / DETAILS</span><button class="icon-button inspector-close" type="button" data-close-inspector aria-label="关闭详情">×</button></div><div class="inspector-project"><span class="project-dot" style="background:${project && COLORS.includes(project.color) ? project.color : COLORS[0]}"></span>${escapeHTML(project?.name || '未分类')}</div><h2>${escapeHTML(task.title)}</h2><p class="inspector-description">${escapeHTML(task.description || '还没有添加任务说明。')}</p><div class="inspector-rule"></div><div class="detail-row"><span>状态</span><select id="detailStatus" aria-label="更改任务状态">${Object.entries(STATUS).map(([key, value]) => `<option value="${key}" ${task.status === key ? 'selected' : ''}>${value}</option>`).join('')}</select></div><div class="detail-row"><span>优先级</span><span class="priority-pill ${escapeHTML(task.priority)}">${PRIORITY[task.priority] || '未设置'}</span></div><div class="detail-row"><span>截止日期</span><span class="${dueClass(task)}">${dateLabel(task.dueDate)}</span></div><div class="detail-row"><span>负责人</span><span>${escapeHTML(task.assignee || '未分配')}</span></div><div class="inspector-progress"><div class="inspector-progress-head"><span>当前进度</span><span>${progress}%</span></div><div class="progress-track"><span style="width:${progress}%"></span></div></div><div class="detail-note"><strong>下一步</strong>${task.status === 'done' ? '任务已完成，可以在列表中回顾结果。' : task.status === 'progress' ? '继续推进，并在完成后更新任务状态。' : '开始处理时，将状态切换为“进行中”。'}</div><div class="inspector-actions"><button class="button button-outline" type="button" data-edit-task="${escapeHTML(task.id)}">编辑任务</button>${task.status !== 'done' ? `<button class="button button-primary" type="button" data-complete-task="${escapeHTML(task.id)}">标记完成</button>` : ''}</div>`;
}
function render() { renderNavigation(); renderMetrics(); renderFilters(); renderTaskContent(); renderInspector(); }

function openSidebar(open) { ui.mobileSidebar = open; $('.sidebar').classList.toggle('open', open); $('#sidebarScrim').hidden = !open; }
function selectProject(id) { ui.projectId = id; ui.status = 'all'; ui.search = ''; ui.selectedTaskId = data.tasks.find((task) => id === 'all' || task.projectId === id)?.id || null; $('#searchInput').value = ''; openSidebar(false); ui.mobileInspector = false; render(); }
function selectTask(id) { ui.selectedTaskId = id; ui.mobileInspector = window.matchMedia('(max-width: 1060px)').matches; renderTaskContent(); renderInspector(); }
function closeInspector() { ui.mobileInspector = false; renderInspector(); }

function projectFields(project) {
  return `<div class="field full"><label for="projectName">项目名称 *</label><input id="projectName" name="name" maxlength="48" required autofocus value="${escapeHTML(project?.name || '')}" placeholder="例如：秋季产品发布" /></div><div class="field full"><label for="projectDescription">项目说明</label><textarea id="projectDescription" name="description" maxlength="240" placeholder="用一句话说明项目目标">${escapeHTML(project?.description || '')}</textarea></div><div class="field full"><label for="projectColor">项目颜色</label><select id="projectColor" name="color">${COLORS.map((color, index) => `<option value="${color}" ${project?.color === color ? 'selected' : ''}>${['珊瑚橙', '鼠尾草绿', '雾蓝', '暖沙', '淡紫'][index]}</option>`).join('')}</select></div>`;
}
function taskFields(task) {
  const defaultProject = task?.projectId || (ui.projectId !== 'all' ? ui.projectId : data.projects[0]?.id);
  return `<div class="field full"><label for="taskTitle">任务名称 *</label><input id="taskTitle" name="title" maxlength="100" required autofocus value="${escapeHTML(task?.title || '')}" placeholder="明确写出要完成的事" /></div><div class="field full"><label for="taskDescription">任务说明</label><textarea id="taskDescription" name="description" maxlength="1000" placeholder="补充完成标准或背景信息">${escapeHTML(task?.description || '')}</textarea></div><div class="field"><label for="taskProject">所属项目 *</label><select id="taskProject" name="projectId" required>${data.projects.map((project) => `<option value="${escapeHTML(project.id)}" ${project.id === defaultProject ? 'selected' : ''}>${escapeHTML(project.name)}</option>`).join('')}</select></div><div class="field"><label for="taskStatus">状态</label><select id="taskStatus" name="status">${Object.entries(STATUS).map(([key, value]) => `<option value="${key}" ${task?.status === key ? 'selected' : ''}>${value}</option>`).join('')}</select></div><div class="field"><label for="taskPriority">优先级</label><select id="taskPriority" name="priority">${Object.entries(PRIORITY).map(([key, value]) => `<option value="${key}" ${task?.priority === key || (!task && key === 'medium') ? 'selected' : ''}>${value}</option>`).join('')}</select></div><div class="field"><label for="taskDue">截止日期</label><input id="taskDue" name="dueDate" type="date" value="${escapeHTML(task?.dueDate || '')}" /></div><div class="field full"><label for="taskAssignee">负责人</label><input id="taskAssignee" name="assignee" maxlength="40" value="${escapeHTML(task?.assignee || '')}" placeholder="例如：我 / 团队成员" /></div>`;
}
function openEditor(type, id = null) {
  if (type === 'task' && data.projects.length === 0) { showToast('请先创建一个项目'); openEditor('project'); return; }
  const item = id ? (type === 'project' ? projectById(id) : taskById(id)) : null;
  ui.editor = { type, id };
  $('#dialogEyebrow').textContent = `${id ? 'EDIT' : 'NEW'} ${type === 'project' ? 'PROJECT' : 'TASK'}`;
  $('#dialogTitle').textContent = `${id ? '编辑' : '新建'}${type === 'project' ? '项目' : '任务'}`;
  $('#formFields').innerHTML = type === 'project' ? projectFields(item) : taskFields(item);
  $('#deleteItem').hidden = !id;
  $('#deleteItem').textContent = `删除${type === 'project' ? '项目' : '任务'}`;
  $('#editorDialog').showModal();
  $('#formFields [autofocus]')?.focus();
}
function closeEditor() { $('#editorDialog').close(); ui.editor = null; }
function saveEditor(event) {
  event.preventDefault();
  if (!ui.editor) return;
  const form = new FormData($('#editorForm'));
  const now = new Date().toISOString();
  if (ui.editor.type === 'project') {
    const name = String(form.get('name') || '').trim();
    if (!name) return;
    const project = ui.editor.id ? projectById(ui.editor.id) : { id: uid(), createdAt: now };
    if (!project) return;
    Object.assign(project, { name, description: String(form.get('description') || '').trim(), color: COLORS.includes(form.get('color')) ? form.get('color') : COLORS[0], sample: false });
    if (!ui.editor.id) { data.projects.push(project); ui.projectId = project.id; ui.selectedTaskId = null; }
    const wasEditing = Boolean(ui.editor.id);
    closeEditor(); saveData(); showToast(wasEditing ? '项目已更新' : '项目已创建');
    return;
  }
  const title = String(form.get('title') || '').trim();
  if (!title) return;
  const task = ui.editor.id ? taskById(ui.editor.id) : { id: uid(), createdAt: now };
  if (!task) return;
  const projectId = String(form.get('projectId') || '');
  if (!projectById(projectId)) { showToast('请选择有效的项目'); return; }
  Object.assign(task, { title, description: String(form.get('description') || '').trim(), projectId, status: STATUS[form.get('status')] ? form.get('status') : 'todo', priority: PRIORITY[form.get('priority')] ? form.get('priority') : 'medium', dueDate: String(form.get('dueDate') || ''), assignee: String(form.get('assignee') || '').trim(), updatedAt: now });
  if (!ui.editor.id) data.tasks.push(task);
  if (ui.projectId !== 'all' && ui.projectId !== projectId) ui.projectId = projectId;
  ui.selectedTaskId = task.id;
  closeEditor(); saveData(); showToast('任务已保存');
}
function deleteEditorItem() {
  if (!ui.editor?.id) return;
  const { type, id } = ui.editor;
  const project = type === 'project' ? projectById(id) : null;
  const relatedCount = project ? data.tasks.filter((task) => task.projectId === id).length : 0;
  const message = project ? `确定删除“${project.name}”及其 ${relatedCount} 项任务吗？此操作无法撤销。` : '确定删除这项任务吗？此操作无法撤销。';
  if (!confirm(message)) return;
  if (project) { data.projects = data.projects.filter((item) => item.id !== id); data.tasks = data.tasks.filter((task) => task.projectId !== id); ui.projectId = 'all'; }
  else data.tasks = data.tasks.filter((task) => task.id !== id);
  if (!taskById(ui.selectedTaskId)) ui.selectedTaskId = data.tasks[0]?.id || null;
  closeEditor(); saveData(); showToast(project ? '项目和关联任务已删除' : '任务已删除');
}

// 导出和导入由用户主动触发；导入前确认替换当前工作区。
function exportData() {
  const content = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), projects: data.projects, tasks: data.tasks }, null, 2);
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = `项目任务备份-${localDate()}.json`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000); showToast('数据备份已下载');
}
async function importData(file) {
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!validData(parsed)) throw new Error('文件格式不正确');
    const projectIds = new Set(parsed.projects.map((project) => project.id));
    if (parsed.tasks.some((task) => !projectIds.has(task.projectId))) throw new Error('任务引用了不存在的项目');
    if (!confirm(`确定导入 ${parsed.projects.length} 个项目和 ${parsed.tasks.length} 项任务吗？当前浏览器中的数据将被替换。`)) return;
    data = { demo: false, projects: parsed.projects, tasks: parsed.tasks };
    ui.projectId = 'all'; ui.status = 'all'; ui.search = ''; ui.selectedTaskId = data.tasks[0]?.id || null; $('#searchInput').value = '';
    saveData(); showToast('数据导入成功');
  } catch (error) { showToast(error.message || '导入失败，请检查文件'); }
  finally { $('#importFile').value = ''; }
}

$('#overviewNav').addEventListener('click', () => selectProject('all'));
$('#projectNav').addEventListener('click', (event) => { const button = event.target.closest('[data-project-id]'); if (button) selectProject(button.dataset.projectId); });
$('#addProjectSidebar').addEventListener('click', () => openEditor('project'));
$('#editProjectButton').addEventListener('click', () => openEditor('project', ui.projectId));
$('#newTaskTop').addEventListener('click', () => openEditor('task'));
$('#mobileMenu').addEventListener('click', () => openSidebar(true));
$('#sidebarScrim').addEventListener('click', () => openSidebar(false));
$('#inspectorScrim').addEventListener('click', closeInspector);
$('#listViewButton').addEventListener('click', () => { ui.view = 'list'; renderFilters(); renderTaskContent(); });
$('#boardViewButton').addEventListener('click', () => { ui.view = 'board'; renderFilters(); renderTaskContent(); });
$('#statusFilters').addEventListener('click', (event) => { const button = event.target.closest('[data-status-filter]'); if (button) { ui.status = button.dataset.statusFilter; renderFilters(); renderTaskContent(); } });
$('#searchInput').addEventListener('input', (event) => { ui.search = event.target.value; renderTaskContent(); });
$('#sortSelect').addEventListener('change', (event) => { ui.sort = event.target.value; renderTaskContent(); });
$('#taskContent').addEventListener('click', (event) => { const action = event.target.closest('[data-empty-action]'); if (action) { if (action.dataset.emptyAction === 'clear') { ui.status = 'all'; ui.search = ''; $('#searchInput').value = ''; render(); } else openEditor(action.dataset.emptyAction); return; } const task = event.target.closest('[data-task-id]'); if (task) selectTask(task.dataset.taskId); });
$('#taskContent').addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { const task = event.target.closest('tr[data-task-id]'); if (task) { event.preventDefault(); selectTask(task.dataset.taskId); } } });
$('#inspector').addEventListener('click', (event) => { if (event.target.closest('[data-close-inspector]')) closeInspector(); const edit = event.target.closest('[data-edit-task]'); if (edit) openEditor('task', edit.dataset.editTask); const complete = event.target.closest('[data-complete-task]'); if (complete) { const task = taskById(complete.dataset.completeTask); if (task) { task.status = 'done'; task.updatedAt = new Date().toISOString(); saveData(); showToast('任务已完成'); } } });
$('#inspector').addEventListener('change', (event) => { if (event.target.id === 'detailStatus') { const task = taskById(ui.selectedTaskId); if (task && STATUS[event.target.value]) { task.status = event.target.value; task.updatedAt = new Date().toISOString(); saveData(); showToast('任务状态已更新'); } } });
$('#editorForm').addEventListener('submit', saveEditor);
$('#closeDialog').addEventListener('click', closeEditor);
$('#cancelDialog').addEventListener('click', closeEditor);
$('#deleteItem').addEventListener('click', deleteEditorItem);
$('#editorDialog').addEventListener('close', () => { ui.editor = null; });
$('#exportButton').addEventListener('click', exportData);
$('#importButton').addEventListener('click', () => $('#importFile').click());
$('#importFile').addEventListener('change', (event) => importData(event.target.files[0]));
$('#clearDemoButton').addEventListener('click', () => { const sampleIds = new Set(data.projects.filter((project) => project.sample).map((project) => project.id)); if (!confirm(`确定清空 ${sampleIds.size} 个示例项目及其中任务吗？此操作无法撤销。`)) return; data.projects = data.projects.filter((project) => !sampleIds.has(project.id)); data.tasks = data.tasks.filter((task) => !sampleIds.has(task.projectId)); ui.projectId = 'all'; ui.selectedTaskId = data.tasks[0]?.id || null; saveData(); showToast('示例项目已清空'); });
render();
