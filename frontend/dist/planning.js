// 产品规划独立于任务列表渲染；所有数据仍来自工作台服务端状态。
(() => {
  const $ = (selector) => document.querySelector(selector);
  const escapeHTML = (value = '') => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const roadmapStatus = { planned: '已规划', active: '推进中', done: '已完成', paused: '已暂停' };
  const requirementStatus = { proposed: '待评估', planned: '已排期', active: '开发中', done: '已完成', rejected: '暂不采纳' };
  const priorityLabels = { high: '高优先级', medium: '中优先级', low: '低优先级' };
  const bugStatus = { open: '待处理', triaged: '已确认', fixing: '修复中', resolved: '已修复', closed: '已关闭' };
  const severityLabels = { critical: '严重', high: '高', medium: '中', low: '低' };
  let view = 'tasks';
  let quarterFilter = 'all';
  let statusFilter = 'all';
  let search = '';
  let snapshot = { productLines: [], projects: [], roadmapItems: [], requirements: [], bugs: [], tasks: [], releases: [], releaseTasks: [], releaseBugs: [], attachments: [] };
  let selectedLine = 'all';
  let canManageLine = () => false;
  let mutate = null;
  let uploadAttachment = null;
  let downloadAttachment = null;
  let refreshState = null;
  let notify = null;
  let editing = null;
  let releaseFormOpen = false;
  let releaseLineId = '';

  function visibleItems(kind) {
    const items = kind === 'roadmap' ? snapshot.roadmapItems : kind === 'requirements' ? snapshot.requirements : kind === 'releases' ? snapshot.releases : snapshot.bugs;
    return (items || []).filter((item) => selectedLine === 'all' || item.lineId === selectedLine);
  }

  function lineName(lineId) { return snapshot.productLines.find((line) => line.id === lineId)?.name || '已归档产品线'; }
  function projectName(projectId) { return snapshot.projects.find((project) => project.id === projectId)?.name || '未关联项目'; }
  function roadmapName(roadmapId) { return snapshot.roadmapItems.find((item) => item.id === roadmapId)?.title || '未规划'; }
  function canCreate() { return selectedLine === 'all' ? snapshot.productLines.some((line) => canManageLine(line.id)) : canManageLine(selectedLine); }
  function periodLabel(value) { return /^20\d{2}-Q[1-4]$/.test(value) ? `${value.slice(0, 4)} 年 · 第 ${value.slice(-1)} 季度` : value; }
  function todayDate() { const date = new Date(); date.setMinutes(date.getMinutes() - date.getTimezoneOffset()); return date.toISOString().slice(0, 10); }
  function statusPill(status, labels) { return `<span class="plan-status ${escapeHTML(status)}">${escapeHTML(labels[status] || status)}</span>`; }
  function attachmentKind(kind) { return kind === 'bugs' ? 'bug' : kind === 'requirements' ? 'requirement' : 'roadmap'; }
  function attachmentsFor(kind, item) { return item ? (snapshot.attachments || []).filter((file) => file.entityType === attachmentKind(kind) && file.entityId === item.id) : []; }
  function fileSize(bytes) { return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`; }
  function attachmentList(kind, item) {
    const files = attachmentsFor(kind, item);
    return files.length ? files.map((file) => `<button class="planning-attachment" type="button" data-attachment-id="${escapeHTML(file.id)}" aria-label="下载附件：${escapeHTML(file.fileName)}"><span class="attachment-mark" aria-hidden="true">↥</span><span class="attachment-name">${escapeHTML(file.fileName)}</span><small>${fileSize(file.byteSize)}</small></button>`).join('') : '<p class="attachment-empty">暂无附件</p>';
  }

  // 任务、路线图和需求各有明确入口；切换时不重置正在查看的产品线。
  function show(nextView) {
    if (!['tasks', 'roadmap', 'requirements', 'bugs', 'releases'].includes(nextView)) return;
    if (nextView !== view) { statusFilter = 'all'; search = ''; }
    if (nextView === 'tasks' && nextView !== view) window.WorkbenchUI?.clearTaskSelection();
    view = nextView;
    document.body.classList.toggle('planning-mode', view !== 'tasks');
    $('#planningView').hidden = view === 'tasks';
    $('#newTaskTop').hidden = view !== 'tasks';
    for (const button of document.querySelectorAll('[data-planning-view]')) {
      const active = button.dataset.planningView === view;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    }
    render();
  }

  function renderFilters() {
    if (view === 'releases') {
      $('#planningFilters').innerHTML = `<span class="planning-count" id="planningCount"></span>`;
    } else if (view === 'roadmap') {
      const quarters = [...new Set(visibleItems('roadmap').map((item) => item.quarter))].sort().reverse();
      if (quarterFilter !== 'all' && !quarters.includes(quarterFilter)) quarterFilter = 'all';
      $('#planningFilters').innerHTML = `<label>目标季度 <select id="planningQuarter"><option value="all">全部季度</option>${quarters.map((quarter) => `<option value="${escapeHTML(quarter)}" ${quarterFilter === quarter ? 'selected' : ''}>${escapeHTML(periodLabel(quarter))}</option>`).join('')}</select></label><span class="planning-count" id="planningCount"></span>`;
    } else if (view === 'requirements') {
      $('#planningFilters').innerHTML = `<label>状态 <select id="planningStatus"><option value="all">全部状态</option>${Object.entries(requirementStatus).map(([key, label]) => `<option value="${key}" ${statusFilter === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label><label>查找需求 <input id="planningSearch" type="search" value="${escapeHTML(search)}" placeholder="搜索标题或说明" /></label><span class="planning-count" id="planningCount"></span>`;
    } else {
      $('#planningFilters').innerHTML = `<label>状态 <select id="planningStatus"><option value="all">全部状态</option>${Object.entries(bugStatus).map(([key, label]) => `<option value="${key}" ${statusFilter === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label><label>查找 BUG <input id="planningSearch" type="search" value="${escapeHTML(search)}" placeholder="搜索标题或现象" /></label><span class="planning-count" id="planningCount"></span>`;
    }
  }

  function emptyState(kind, filtered = false) {
    const isRoadmap = kind === 'roadmap';
    const noun = isRoadmap ? '路线图目标' : kind === 'requirements' ? '需求' : 'BUG';
    const heading = filtered ? `没有符合条件的${noun}` : `还没有${noun}`;
    const copy = filtered ? '试试调整筛选条件。' : canCreate() ? kind === 'bugs' ? '记录问题现象和复现步骤，再安排修复工作。' : `从第一个${noun}开始，让团队对下一步形成共识。` : '请联系产品线负责人添加内容。';
    return `<div class="planning-empty"><div class="planning-empty-mark">${isRoadmap ? '◇' : kind === 'requirements' ? '≡' : '!'}</div><h2>${heading}</h2><p>${copy}</p>${!filtered && canCreate() ? `<button class="button button-primary" type="button" data-planning-create>＋ 新建${kind === 'bugs' ? ' ' : ''}${isRoadmap ? '目标' : noun}</button>` : ''}</div>`;
  }

  function renderRoadmap() {
    const all = visibleItems('roadmap');
    const items = all.filter((item) => quarterFilter === 'all' || item.quarter === quarterFilter);
    $('#planningCount').textContent = `${items.length} 个目标`;
    if (!items.length) { $('#planningContent').innerHTML = emptyState('roadmap', Boolean(all.length)); return; }
    const quarters = [...new Set(items.map((item) => item.quarter))].sort().reverse();
    $('#planningContent').innerHTML = quarters.map((quarter) => {
      const group = items.filter((item) => item.quarter === quarter).sort((a, b) => a.startDate.localeCompare(b.startDate));
      return `<section class="roadmap-group" aria-label="${escapeHTML(periodLabel(quarter))}"><div class="roadmap-quarter">${escapeHTML(periodLabel(quarter))}<small>${group.length} 个目标</small></div><div class="roadmap-items">${group.map((item) => {
        const count = (snapshot.requirements || []).filter((requirement) => requirement.roadmapId === item.id).length;
        const line = snapshot.productLines.find((entry) => entry.id === item.lineId);
        return `<button class="roadmap-item" type="button" data-roadmap-id="${escapeHTML(item.id)}" aria-label="查看目标：${escapeHTML(item.title)}"><div><h3>${escapeHTML(item.title)}</h3>${item.description ? `<p>${escapeHTML(item.description)}</p>` : ''}<div class="roadmap-meta"><span>${escapeHTML(item.startDate)} — ${escapeHTML(item.endDate)}</span><span>${count} 项需求</span><span>${escapeHTML(projectName(item.projectId))}</span>${selectedLine === 'all' ? `<span class="planning-line" style="--line-color:${escapeHTML(line?.color || '#ee684d')}">${escapeHTML(lineName(item.lineId))}</span>` : ''}</div></div><div class="roadmap-side">${statusPill(item.status, roadmapStatus)}<small>查看详情 →</small></div></button>`;
      }).join('')}</div></section>`;
    }).join('');
  }

  function renderRequirements() {
    const all = visibleItems('requirements');
    const term = search.trim().toLocaleLowerCase();
    const items = all.filter((item) => (statusFilter === 'all' || item.status === statusFilter) && (!term || [item.title, item.description, roadmapName(item.roadmapId), projectName(item.projectId)].some((value) => String(value).toLocaleLowerCase().includes(term))));
    $('#planningCount').textContent = `${items.length} 项需求`;
    if (!items.length) { $('#planningContent').innerHTML = emptyState('requirements', Boolean(all.length)); return; }
    $('#planningContent').innerHTML = `<div class="requirement-list"><div class="requirement-head"><span>需求</span><span>优先级</span><span>状态</span><span>路线图目标</span><span>所属项目</span></div>${items.map((item) => `<button class="requirement-row" type="button" data-requirement-id="${escapeHTML(item.id)}" aria-label="查看需求：${escapeHTML(item.title)}"><span><strong>${escapeHTML(item.title)}</strong><small>${selectedLine === 'all' ? `${escapeHTML(lineName(item.lineId))} · ` : ''}${escapeHTML(item.description || '暂无说明')}</small></span><span><span class="priority-pill ${escapeHTML(item.priority)}">${escapeHTML(priorityLabels[item.priority] || item.priority)}</span></span><span>${statusPill(item.status, requirementStatus)}</span><span>${escapeHTML(roadmapName(item.roadmapId))}</span><span>${escapeHTML(projectName(item.projectId))}</span></button>`).join('')}</div>`;
  }

  function renderBugs() {
    const all = visibleItems('bugs');
    const term = search.trim().toLocaleLowerCase();
    const items = all.filter((item) => (statusFilter === 'all' || item.status === statusFilter)
      && (!term || [item.title, item.description, item.reproduction, projectName(item.projectId)].some((value) => String(value).toLocaleLowerCase().includes(term))));
    $('#planningCount').textContent = `${items.length} 个 BUG`;
    if (!items.length) { $('#planningContent').innerHTML = emptyState('bugs', Boolean(all.length)); return; }
    $('#planningContent').innerHTML = `<div class="requirement-list bug-list"><div class="requirement-head"><span>问题</span><span>严重程度</span><span>状态</span><span>关联任务</span><span>所属项目</span></div>${items.map((item) => `<button class="requirement-row" type="button" data-bug-id="${escapeHTML(item.id)}" aria-label="查看 BUG：${escapeHTML(item.title)}"><span><strong>${escapeHTML(item.title)}</strong><small>${selectedLine === 'all' ? `${escapeHTML(lineName(item.lineId))} · ` : ''}${escapeHTML(item.description || '暂无现象说明')}</small></span><span><span class="bug-severity ${escapeHTML(item.severity)}">${escapeHTML(severityLabels[item.severity] || item.severity)}</span></span><span>${statusPill(item.status, bugStatus)}</span><span>${(snapshot.tasks || []).filter((task) => task.bugId === item.id).length} 项任务</span><span>${escapeHTML(projectName(item.projectId))}</span></button>`).join('')}</div>`;
  }

  // 发布选择限定在可管理产品线，任务和 BUG 关联写入关系表保存发布快照。
  function renderReleases() {
    const all = visibleItems('releases');
    const writableLines = snapshot.productLines.filter((line) => canManageLine(line.id));
    const lineId = writableLines.some((line) => line.id === releaseLineId) ? releaseLineId : selectedLine !== 'all' && canManageLine(selectedLine) ? selectedLine : writableLines[0]?.id;
    const tasks = (snapshot.tasks || []).filter((task) => task.lineId === lineId);
    const bugs = (snapshot.bugs || []).filter((bug) => bug.lineId === lineId);
    $('#planningCount').textContent = `${all.length} 次发布`;
    const records = all.length ? `<div class="release-list">${all.map((release) => {
      const taskIds = (snapshot.releaseTasks || []).filter((link) => link.releaseId === release.id).map((link) => link.taskId);
      const bugIds = (snapshot.releaseBugs || []).filter((link) => link.releaseId === release.id).map((link) => link.bugId);
      const taskNames = taskIds.map((id) => snapshot.tasks.find((task) => task.id === id)?.title || (snapshot.releaseTasks || []).find((link) => link.releaseId === release.id && link.taskId === id)?.title).filter(Boolean);
      const bugNames = bugIds.map((id) => snapshot.bugs.find((bug) => bug.id === id)?.title || (snapshot.releaseBugs || []).find((link) => link.releaseId === release.id && link.bugId === id)?.title).filter(Boolean);
      return `<article class="release-card"><div class="release-card-head"><div><span class="release-version">${escapeHTML(release.version)}</span><span class="release-line">${escapeHTML(lineName(release.lineId))}</span></div><time>${escapeHTML(release.releaseDate)}</time></div>${release.notes ? `<p class="release-notes">${escapeHTML(release.notes)}</p>` : ''}<div class="release-links">${taskNames.length ? `<div><strong>任务 · ${taskNames.length}</strong><span>${taskNames.map(escapeHTML).join('、')}</span></div>` : ''}${bugNames.length ? `<div><strong>BUG · ${bugNames.length}</strong><span>${bugNames.map(escapeHTML).join('、')}</span></div>` : ''}${!taskNames.length && !bugNames.length ? '<span class="release-muted">本次未关联任务或 BUG</span>' : ''}</div></article>`;
    }).join('')}</div>` : '<div class="planning-empty"><div class="planning-empty-mark">↥</div><h2>还没有发布记录</h2><p>记录版本说明，并把本次处理的任务和 BUG 一起留档。</p></div>';
    const form = releaseFormOpen && lineId ? `<form id="releaseForm" class="release-editor"><div class="release-editor-head"><div><span class="section-kicker">NEW RELEASE</span><h2>记录一次发布</h2></div><button class="button button-quiet" type="button" data-release-cancel>取消</button></div><div class="release-fields"><label>产品线<select name="lineId" required>${writableLines.map((line) => `<option value="${escapeHTML(line.id)}" ${line.id === lineId ? 'selected' : ''}>${escapeHTML(line.name)}</option>`).join('')}</select></label><label>版本号 *<input name="version" required maxlength="60" placeholder="例如 2.4.0" /></label><label>发布日期 *<input name="releaseDate" type="date" required value="${todayDate()}" /></label><label class="release-notes-field">发布说明<textarea name="notes" maxlength="5000" placeholder="记录本次发布的主要内容"></textarea></label></div><div class="release-selection"><fieldset><legend>选择处理的任务 <span>${tasks.length} 项</span></legend>${tasks.length ? `<div class="release-checks">${tasks.map((task) => `<label><input type="checkbox" name="taskIds" value="${escapeHTML(task.id)}" /><span>${escapeHTML(task.title)}</span><small>${escapeHTML(task.status === 'done' ? '已完成' : task.status === 'progress' ? '进行中' : '待办')}</small></label>`).join('')}</div>` : '<p class="release-muted">当前产品线没有可选任务</p>'}</fieldset><fieldset><legend>选择处理的 BUG <span>${bugs.length} 个</span></legend>${bugs.length ? `<div class="release-checks">${bugs.map((bug) => `<label><input type="checkbox" name="bugIds" value="${escapeHTML(bug.id)}" /><span>${escapeHTML(bug.title)}</span><small>${escapeHTML(bug.status === 'resolved' || bug.status === 'closed' ? '已修复' : bug.status === 'fixing' ? '修复中' : '待处理')}</small></label>`).join('')}</div>` : '<p class="release-muted">当前产品线没有可选 BUG</p>'}</fieldset></div><p id="releaseFormError" class="planning-form-error" role="alert" hidden></p><div class="release-actions"><button class="button button-primary" type="submit">保存发布记录</button></div></form>` : '';
    $('#planningContent').innerHTML = `<div class="release-toolbar"><span>发布历史</span>${canCreate() ? '<button class="button button-primary" type="button" data-release-create>＋ 新建发布</button>' : ''}</div>${form}${records}`;
  }

  function render() {
    if (view === 'tasks') return;
    const isRoadmap = view === 'roadmap';
    const isRelease = view === 'releases';
    $('#planningEyebrow').textContent = isRelease ? 'RELEASE MANAGEMENT' : isRoadmap ? 'PRODUCT ROADMAP' : view === 'requirements' ? 'REQUIREMENTS' : 'ISSUE TRACKING';
    $('#planningTitle').textContent = isRelease ? '发布管理' : isRoadmap ? '产品路线图' : view === 'requirements' ? '需求管理' : 'BUG 管理';
    $('#planningSubtitle').textContent = isRelease ? '沉淀每次发布的版本说明，并关联本次处理的任务和 BUG。' : isRoadmap ? '以季度目标安排方向，用起止日期跟踪推进节奏。' : view === 'requirements' ? '把想法、排期和执行状态放在同一处。' : '记录问题现象和复现步骤，跟踪修复进展。';
    $('#planningCreate').textContent = isRoadmap ? '＋ 新建目标' : view === 'requirements' ? '＋ 新建需求' : '＋ 新建 BUG';
    $('#planningCreate').hidden = isRelease || !canCreate();
    renderFilters();
    if (isRelease) renderReleases(); else if (isRoadmap) renderRoadmap(); else if (view === 'requirements') renderRequirements(); else renderBugs();
  }

  function quarterValues(current) {
    const year = new Date().getFullYear();
    const quarters = [];
    for (let value = year - 1; value <= year + 2; value++) for (let number = 1; number <= 4; number++) quarters.push(`${value}-Q${number}`);
    if (current && !quarters.includes(current)) quarters.push(current);
    return quarters.sort().map((quarter) => `<option value="${escapeHTML(quarter)}" ${quarter === current ? 'selected' : ''}>${escapeHTML(periodLabel(quarter))}</option>`).join('');
  }

  function currentQuarter() { const date = new Date(); return `${date.getFullYear()}-Q${Math.floor(date.getMonth() / 3) + 1}`; }
  function quarterDates(quarter) { const year = Number(quarter.slice(0, 4)); const number = Number(quarter.slice(-1)); const start = new Date(Date.UTC(year, (number - 1) * 3, 1)); const end = new Date(Date.UTC(year, number * 3, 0)); return [start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)]; }
  function lineOptions(selected, editable) { return snapshot.productLines.filter((line) => !editable || canManageLine(line.id)).map((line) => `<option value="${escapeHTML(line.id)}" ${line.id === selected ? 'selected' : ''}>${escapeHTML(line.name)}</option>`).join(''); }
  function projectOptions(lineId, selected) { return `<option value="">未关联项目</option>${snapshot.projects.filter((project) => project.lineId === lineId).map((project) => `<option value="${escapeHTML(project.id)}" ${project.id === selected ? 'selected' : ''}>${escapeHTML(project.name)}</option>`).join('')}`; }
  function roadmapOptions(lineId, selected) { return `<option value="">未关联目标</option>${snapshot.roadmapItems.filter((item) => item.lineId === lineId).map((item) => `<option value="${escapeHTML(item.id)}" ${item.id === selected ? 'selected' : ''}>${escapeHTML(item.title)}</option>`).join('')}`; }

  // 编辑沿用工作台的弹窗交互；只读成员可查看，但不会出现提交或归档入口。
  function openEditor(kind, item = null) {
    const manageable = snapshot.productLines.filter((line) => canManageLine(line.id));
    const lineId = item?.lineId || (selectedLine !== 'all' && canManageLine(selectedLine) ? selectedLine : manageable[0]?.id);
    if (!lineId) return;
    const writable = canManageLine(lineId);
    editing = { kind, item, writable };
    const isRoadmap = kind === 'roadmap';
    const isBug = kind === 'bugs';
    const label = isRoadmap ? '目标' : isBug ? 'BUG' : '需求';
    $('#planningDialogEyebrow').textContent = isRoadmap ? 'PRODUCT ROADMAP' : isBug ? 'ISSUE TRACKING' : 'REQUIREMENTS';
    $('#planningDialogTitle').textContent = `${item ? writable ? '编辑' : '查看' : '新建'}${isBug ? ' ' : ''}${label}`;
    const lineField = `<div class="field full"><label for="planningLine">所属产品线 *</label><select id="planningLine" name="lineId" required ${item ? 'disabled' : ''}>${lineOptions(lineId, writable)}</select></div>`;
    const titleField = `<div class="field full"><label for="planningItemTitle">${isBug ? 'BUG ' : label}名称 *</label><input id="planningItemTitle" name="title" required maxlength="120" value="${escapeHTML(item?.title || '')}" placeholder="清楚写出${isRoadmap ? '要达成的目标' : isBug ? '发生了什么问题' : '用户问题或业务诉求'}" /></div>`;
    const descriptionField = `<div class="field full"><label for="planningDescription">${isBug ? '问题现象' : '详细说明'}</label><textarea id="planningDescription" name="description" maxlength="${isRoadmap ? 2000 : 3000}" placeholder="${isBug ? '说明实际结果与预期结果' : '补充背景、范围和判断依据'}">${escapeHTML(item?.description || '')}</textarea></div>`;
    let fields;
    if (isRoadmap) {
      const quarter = item?.quarter || currentQuarter(); const [start, end] = quarterDates(quarter);
      fields = `${lineField}${titleField}<div class="field"><label for="planningQuarterField">目标季度 *</label><select id="planningQuarterField" name="quarter" required>${quarterValues(quarter)}</select></div><div class="field"><label for="planningStatusField">状态</label><select id="planningStatusField" name="status">${Object.entries(roadmapStatus).map(([key, value]) => `<option value="${key}" ${item?.status === key ? 'selected' : ''}>${value}</option>`).join('')}</select></div><div class="field"><label for="planningStart">开始日期 *</label><input id="planningStart" name="startDate" type="date" required value="${escapeHTML(item?.startDate || start)}" /></div><div class="field"><label for="planningEnd">目标日期 *</label><input id="planningEnd" name="endDate" type="date" required value="${escapeHTML(item?.endDate || end)}" /></div><div class="field full"><label for="planningProject">关联项目</label><select id="planningProject" name="projectId">${projectOptions(lineId, item?.projectId)}</select></div>${descriptionField}`;
    } else if (isBug) {
      fields = `${lineField}${titleField}<div class="field"><label for="planningSeverity">严重程度</label><select id="planningSeverity" name="severity">${Object.entries(severityLabels).map(([key, value]) => `<option value="${key}" ${item?.severity === key || !item && key === 'medium' ? 'selected' : ''}>${value}</option>`).join('')}</select></div><div class="field"><label for="planningStatusField">状态</label><select id="planningStatusField" name="status">${Object.entries(bugStatus).map(([key, value]) => `<option value="${key}" ${item?.status === key ? 'selected' : ''}>${value}</option>`).join('')}</select></div><div class="field full"><label for="planningProject">关联项目</label><select id="planningProject" name="projectId">${projectOptions(lineId, item?.projectId)}</select></div>${descriptionField}<div class="field full"><label for="planningReproduction">复现步骤</label><textarea id="planningReproduction" name="reproduction" maxlength="3000" placeholder="按顺序写出如何复现问题">${escapeHTML(item?.reproduction || '')}</textarea></div>`;
    } else {
      fields = `${lineField}${titleField}<div class="field"><label for="planningPriority">优先级</label><select id="planningPriority" name="priority">${Object.entries(priorityLabels).map(([key, value]) => `<option value="${key}" ${item?.priority === key || !item && key === 'medium' ? 'selected' : ''}>${value}</option>`).join('')}</select></div><div class="field"><label for="planningStatusField">状态</label><select id="planningStatusField" name="status">${Object.entries(requirementStatus).map(([key, value]) => `<option value="${key}" ${item?.status === key ? 'selected' : ''}>${value}</option>`).join('')}</select></div><div class="field full"><label for="planningRoadmap">关联路线图目标</label><select id="planningRoadmap" name="roadmapId">${roadmapOptions(lineId, item?.roadmapId)}</select></div><div class="field full"><label for="planningProject">关联项目</label><select id="planningProject" name="projectId">${projectOptions(lineId, item?.projectId)}</select></div>${descriptionField}`;
    }
    const attachmentField = `<div class="field full planning-attachments"><span class="attachment-label">附件</span><div id="planningAttachmentList" class="attachment-list">${attachmentList(kind, item)}</div>${writable ? '<label for="planningFiles" class="attachment-upload-label">添加附件</label><input id="planningFiles" name="files" type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.docx,.xlsx" aria-describedby="planningFilesHelp" /><small id="planningFilesHelp" class="field-help">支持 PDF、图片、TXT、DOCX、XLSX；单个不超过 5 MB，每条记录最多 10 个。</small>' : ''}</div>`;
    $('#planningFormFields').innerHTML = fields + attachmentField;
    $('#planningFormError').hidden = true;
    $('#planningSave').hidden = !writable;
    $('#planningArchive').hidden = !item || !writable;
    $('#planningArchive').textContent = `归档${isBug ? ' ' : ''}${label}`;
    if (!writable) for (const field of $('#planningFormFields').querySelectorAll('input,select,textarea')) field.disabled = true;
    $('#planningDialog').showModal();
    if (writable) $('#planningItemTitle').focus();
  }

  function refreshLinks(lineId) {
    $('#planningProject').innerHTML = projectOptions(lineId, null);
    if (editing.kind === 'requirements') $('#planningRoadmap').innerHTML = roadmapOptions(lineId, null);
  }

  async function save(event) {
    event.preventDefault();
    if (!editing?.writable || !mutate) return;
    const { kind, item } = editing;
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    const payload = { id: item?.id, lineId: item?.lineId || values.lineId, title: values.title, description: values.description, status: values.status, projectId: values.projectId, updatedAt: item?.updatedAt };
    if (kind === 'roadmap') Object.assign(payload, { quarter: values.quarter, startDate: values.startDate, endDate: values.endDate });
    else if (kind === 'bugs') Object.assign(payload, { severity: values.severity, reproduction: values.reproduction });
    else Object.assign(payload, { priority: values.priority, roadmapId: values.roadmapId });
    const files = Array.from($('#planningFiles')?.files || []);
    if (files.length + attachmentsFor(kind, item).length > 10) { $('#planningFormError').textContent = '每条记录最多上传 10 个附件'; $('#planningFormError').hidden = false; return; }
    if (files.some((file) => file.size > 5 * 1024 * 1024)) { $('#planningFormError').textContent = '单个附件不能超过 5 MB'; $('#planningFormError').hidden = false; return; }
    if (files.some((file) => !/\.(pdf|png|jpe?g|webp|txt|docx|xlsx)$/i.test(file.name))) { $('#planningFormError').textContent = '仅支持 PDF、图片、TXT、DOCX 和 XLSX 附件'; $('#planningFormError').hidden = false; return; }
    $('#planningSave').disabled = true;
    let savedId = null;
    let uploadedCount = 0;
    try {
      const result = await mutate(`${attachmentKind(kind)}.save`, payload, '');
      savedId = result.id;
      for (const file of files) { await uploadAttachment(attachmentKind(kind), savedId, file); uploadedCount++; }
      if (files.length) await refreshState();
      $('#planningDialog').close();
      notify?.(files.length ? `内容与 ${files.length} 个附件已保存` : '内容已保存');
    } catch (error) {
      if (savedId) {
        if (uploadedCount) await refreshState();
        const collection = kind === 'roadmap' ? snapshot.roadmapItems : kind === 'bugs' ? snapshot.bugs : snapshot.requirements;
        editing.item = collection.find((entry) => entry.id === savedId) || editing.item;
        if (uploadedCount) $('#planningFiles').value = '';
        $('#planningAttachmentList').innerHTML = attachmentList(kind, editing.item);
      }
      $('#planningFormError').textContent = savedId ? `内容已保存，但附件未全部上传：${error.message || '请重试'}${uploadedCount ? '。已上传的文件不会重复上传，请重新选择剩余文件。' : ''}` : error.message || '保存失败，请稍后重试';
      $('#planningFormError').hidden = false;
    }
    finally { $('#planningSave').disabled = false; }
  }

  async function archive() {
    if (!editing?.item || !editing.writable || !mutate) return;
    const { kind, item } = editing;
    const noun = kind === 'roadmap' ? '目标' : kind === 'bugs' ? 'BUG' : '需求';
    const related = kind === 'roadmap' ? (snapshot.requirements || []).filter((requirement) => requirement.roadmapId === item.id).length : 0;
    if (!confirm(`确定归档“${item.title}”吗？${related ? `已有 ${related} 项需求会保留，但将显示为未规划。` : '归档后将不再显示。'}`)) return;
    $('#planningArchive').disabled = true;
    try { await mutate(`${kind === 'roadmap' ? 'roadmap' : kind === 'bugs' ? 'bug' : 'requirement'}.archive`, { id: item.id, updatedAt: item.updatedAt }, `${noun}已归档`); $('#planningDialog').close(); }
    catch (error) { $('#planningFormError').textContent = error.message || '归档失败，请稍后重试'; $('#planningFormError').hidden = false; }
    finally { $('#planningArchive').disabled = false; }
  }

  // 由主工作台在每次服务端状态刷新或产品线切换后同步数据。
  function update(data, lineId, permission, saveAction, uploadFile, downloadFile, refreshData, showMessage) { snapshot = data; selectedLine = lineId; canManageLine = permission; mutate = saveAction; uploadAttachment = uploadFile; downloadAttachment = downloadFile; refreshState = refreshData; notify = showMessage; render(); }

  document.querySelector('.planning-nav').addEventListener('click', (event) => { const button = event.target.closest('[data-planning-view]'); if (button) show(button.dataset.planningView); });
  $('#planningCreate').addEventListener('click', () => openEditor(view));
  $('#planningContent').addEventListener('click', (event) => {
    if (event.target.closest('[data-release-create]')) { const firstLine = snapshot.productLines.find((line) => selectedLine !== 'all' && line.id === selectedLine && canManageLine(line.id)) || snapshot.productLines.find((line) => canManageLine(line.id)); releaseLineId = firstLine?.id || ''; releaseFormOpen = true; render(); return; }
    if (event.target.closest('[data-release-cancel]')) { releaseFormOpen = false; releaseLineId = ''; render(); return; }
    if (event.target.closest('[data-planning-create]')) { openEditor(view); return; }
    const roadmap = event.target.closest('[data-roadmap-id]');
    const requirement = event.target.closest('[data-requirement-id]');
    const bug = event.target.closest('[data-bug-id]');
    if (roadmap) openEditor('roadmap', snapshot.roadmapItems.find((item) => item.id === roadmap.dataset.roadmapId));
    if (requirement) openEditor('requirements', snapshot.requirements.find((item) => item.id === requirement.dataset.requirementId));
    if (bug) openEditor('bugs', snapshot.bugs.find((item) => item.id === bug.dataset.bugId));
  });
  $('#planningContent').addEventListener('change', (event) => {
    if (event.target.closest('#releaseForm') && event.target.name === 'lineId') {
      const form = $('#releaseForm');
      const values = new FormData(form);
      const draft = { version: values.get('version'), releaseDate: values.get('releaseDate'), notes: values.get('notes') };
      releaseLineId = event.target.value;
      render();
      for (const [name, value] of Object.entries(draft)) { const field = $('#releaseForm').elements.namedItem(name); if (field) field.value = value; }
    }
  });
  $('#planningContent').addEventListener('submit', async (event) => {
    if (event.target.id !== 'releaseForm') return;
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const taskIds = values.getAll('taskIds');
    const bugIds = values.getAll('bugIds');
    const error = $('#releaseFormError');
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await mutate('release.save', { lineId: values.get('lineId'), version: values.get('version'), releaseDate: values.get('releaseDate'), notes: values.get('notes'), taskIds, bugIds }, '发布记录已保存');
      releaseFormOpen = false;
      releaseLineId = '';
      render();
    } catch (reason) { error.textContent = reason.message || '保存失败，请稍后重试'; error.hidden = false; }
    finally { button.disabled = false; }
  });
  $('#planningFilters').addEventListener('change', (event) => { if (event.target.id === 'planningQuarter') quarterFilter = event.target.value; if (event.target.id === 'planningStatus') statusFilter = event.target.value; render(); });
  $('#planningFilters').addEventListener('input', (event) => { if (event.target.id === 'planningSearch') { search = event.target.value; if (view === 'bugs') renderBugs(); else renderRequirements(); } });
  $('#planningForm').addEventListener('submit', save);
  $('#planningArchive').addEventListener('click', archive);
  $('#planningDialog').addEventListener('click', (event) => { if (event.target.closest('[data-planning-close]')) $('#planningDialog').close(); });
  $('#planningDialog').addEventListener('close', () => { editing = null; });
  $('#planningFormFields').addEventListener('change', (event) => {
    if (event.target.id === 'planningLine') refreshLinks(event.target.value);
    if (event.target.id === 'planningQuarterField' && !editing?.item) { const [start, end] = quarterDates(event.target.value); $('#planningStart').value = start; $('#planningEnd').value = end; }
  });
  $('#planningFormFields').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-attachment-id]');
    if (!button) return;
    const file = (snapshot.attachments || []).find((item) => item.id === button.dataset.attachmentId);
    if (!file) return;
    button.disabled = true;
    try { await downloadAttachment(file); }
    catch (error) { $('#planningFormError').textContent = error.message || '附件下载失败'; $('#planningFormError').hidden = false; }
    finally { button.disabled = false; }
  });
  window.PlanningUI = { show, update };
})();
