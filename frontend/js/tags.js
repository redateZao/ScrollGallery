// tags.js —— 标签系统：数据模型（CRUD / 上限 12 / 同名判重 / localStorage 持久化）与标签管理居中面板
// 依赖：storage.js 的 loadJSON / saveJSON（本文件在 sidebar.js 之前装载，供「创建或管理标签」按钮调用）。

const TAG_STORAGE_KEY = 'imageviewer.tags';
const TAG_MAX_COUNT = 12;   // 标签池数量上限（最多 12 个标签）

const TAG_DEFAULT_COLOR = '#7F7F7F';   // 默认标签颜色（灰）
const TAG_NAME_MAX_WEIGHT = 20;         // 标签名长度上限：英文/数字/半角符号计 1，汉字等非 ASCII 字符计 2
const TAG_NAME_TOO_LONG_MSG = '输入内容过长，内容长度应小于 10 个汉字或 20 个字符';

// 标签名显示权重：ASCII（英文/数字/符号/空格）计 1，汉字与全角字符等计 2
function tagNameWeight(str) {
    let w = 0;
    for (const ch of String(str || '')) w += ch.codePointAt(0) <= 0x7f ? 1 : 2;
    return w;
}

// 预设标签色板（10 色，5 列 × 2 行）：首行末格粉色、次行末格默认灰；文字颜色由 tagTextColor 自动适配
const TAG_PRESET_COLORS = [
    '#ED1C24', '#F7C500', '#FF7F27', '#22B14C', '#EF88BE',
    '#00A2E8', '#3F48CC', '#A349A4', '#FFFFFF', TAG_DEFAULT_COLOR,
];

// 标签文字色：纯白底用深灰字体；其余颜色（含金/灰/粉/橙/绿）统一用白色字体（兜底亮度规则仍保留）
function tagTextColor(hex) {
    const h = String(hex || '').replace('#', '').toLowerCase();
    if (h === 'ffffff') return '#333333';
    if (h === 'f7c500' || h === '7f7f7f' || h === 'ff7f27' || h === '22b14c' || h === 'ef88be') return '#f5f5f5';
    if (h.length !== 6) return '#f5f5f5';
    const channel = (i) => {
        const v = parseInt(h.slice(i, i + 2), 16) / 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const L = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
    return L > 0.32 ? '#262626' : '#f5f5f5';
}

// ===== 标签数据模型（独立持久化于 localStorage；后续「给目录分配标签」直接复用这几个函数） =====
// 内存缓存：所有写操作都经 saveTags / saveDirTagsMap 同步更新缓存并落盘，
// 避免逐行渲染时反复 localStorage.getItem + JSON.parse 整份数据。
let _tagsCache = null;
let _dirTagsCache = null;
function getTags() {
    if (_tagsCache) return _tagsCache;
    const raw = loadJSON(TAG_STORAGE_KEY, []);
    if (!Array.isArray(raw)) return [];
    _tagsCache = raw.filter(t => t && typeof t.name === 'string' && t.name.trim())
        .slice(0, TAG_MAX_COUNT)
        .map(t => {
            const c = typeof t.color === 'string' ? t.color : TAG_DEFAULT_COLOR;
            // 旧预设黄 #FFC90E 已替换为金色 #F7C500：已存标签一并映射为新金色，无需重建
            return { name: t.name.trim(), color: c.toLowerCase() === '#ffc90e' ? '#F7C500' : c };
        });
    return _tagsCache;
}
function saveTags(list) {
    saveJSON(TAG_STORAGE_KEY, list);
    _tagsCache = list;
}
// 同名判定：去首尾空白、忽略英文字母大小写（避免 Work / work 混淆）
function findTagByName(list, name) {
    const key = name.trim().toLowerCase();
    return list.find(t => t.name.toLowerCase() === key) || null;
}
function createTag(name, color) {
    const clean = String(name || '').trim();
    const list = getTags();
    if (!clean) return { ok: false, reason: '请输入标签名称' };
    if (tagNameWeight(clean) > TAG_NAME_MAX_WEIGHT) return { ok: false, reason: TAG_NAME_TOO_LONG_MSG };
    if (list.length >= TAG_MAX_COUNT) return { ok: false, reason: `标签数量已达上限（${TAG_MAX_COUNT} 个），无法继续创建` };
    if (findTagByName(list, clean)) return { ok: false, reason: '标签名已存在，不能重复创建' };
    list.push({ name: clean, color: color || TAG_DEFAULT_COLOR });
    saveTags(list);
    notifyTagsChanged();   // 广播标签池变动：若筛选面板正开在标签管理下方，候选标签列表立即出现新标签
    return { ok: true };
}
function deleteTag(name) {
    const target = findTagByName(getTags(), name);
    if (!target) return false;
    saveTags(getTags().filter(t => t.name !== target.name));
    // 同步从所有目录的已选标签中移除该标签，避免目录上残留标签池已不存在的孤儿标签
    const map = loadDirTagsMap();
    let changed = false;
    Object.keys(map).forEach(k => {
        const next = map[k].filter(n => n.toLowerCase() !== target.name.toLowerCase());
        if (next.length !== map[k].length) { map[k] = next; changed = true; }
    });
    if (changed) saveDirTagsMap(map);
    notifyTagsChanged();
    return true;
}

// ===== 目录 ↔ 标签 分配关系（按目录路径关联；Windows 路径大小写不敏感，统一小写键） =====
const DIR_TAGS_STORAGE_KEY = 'imageviewer.dirTags';

function dirTagsKey(path) {
    return String(path || '').toLowerCase();
}
function loadDirTagsMap() {
    if (_dirTagsCache) return _dirTagsCache;
    const raw = loadJSON(DIR_TAGS_STORAGE_KEY, {});
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const clean = {};
    Object.keys(raw).forEach(k => {
        if (Array.isArray(raw[k])) clean[k] = raw[k].filter(n => typeof n === 'string');
    });
    _dirTagsCache = clean;
    return clean;
}
function saveDirTagsMap(map) {
    saveJSON(DIR_TAGS_STORAGE_KEY, map);
    _dirTagsCache = map;
}
// 统计当前有多少个目录分配了指定标签（忽略名称大小写），供删除前二次确认检查使用
function countDirsUsingTag(name) {
    const key = String(name || '').toLowerCase();
    if (!key) return 0;
    const map = loadDirTagsMap();
    let count = 0;
    Object.keys(map).forEach(k => {
        if (map[k].some(n => n.toLowerCase() === key)) count++;
    });
    return count;
}
function notifyTagsChanged() {
    window.dispatchEvent(new CustomEvent('tagschanged'));
}
// 目录已选中的标签定义数组（按该目录添加/点选顺序返回 [{name, color}]，自动忽略已被删除的标签名）
function getTagDefsForDir(path) {
    const names = loadDirTagsMap()[dirTagsKey(path)] || [];
    if (!names.length) return [];
    const defs = getTags();
    const result = [];
    const seen = new Set();
    names.forEach(n => {
        const key = n.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        const t = defs.find(d => d.name.toLowerCase() === key);
        if (t) result.push(t);
    });
    return result;
}
// 切换目录是否拥有某标签 → 返回切换后是否拥有
function toggleTagForDir(path, name) {
    const key = dirTagsKey(path);
    const map = loadDirTagsMap();
    const arr = (map[key] || []).slice();
    const idx = arr.findIndex(n => n.toLowerCase() === name.toLowerCase());
    let has;
    if (idx === -1) { arr.push(name); has = true; }
    else { arr.splice(idx, 1); has = false; }
    if (arr.length) map[key] = arr; else delete map[key];
    saveDirTagsMap(map);
    return has;
}
// 批量清除指定目录的标签分配（灰星行真正离开收藏清单、或在「全部」列表取消收藏时调用；
// 不广播 tagschanged：标签池本身未变，且调用方正处于列表重建中，避免触发额外重渲染）
function clearDirTagsForPaths(paths) {
    const keys = new Set((paths || []).map(dirTagsKey).filter(Boolean));
    if (!keys.size) return;
    const map = loadDirTagsMap();
    let changed = false;
    keys.forEach(k => {
        if (Object.prototype.hasOwnProperty.call(map, k)) { delete map[k]; changed = true; }
    });
    if (changed) saveDirTagsMap(map);
}
// 只保留指定目录集合内的标签分配（启动兜底：清掉上次退出前未撤销的取消收藏所遗留的标签）
function pruneDirTagsToPaths(paths) {
    const keep = new Set((paths || []).map(dirTagsKey));
    const map = loadDirTagsMap();
    let changed = false;
    Object.keys(map).forEach(k => {
        if (!keep.has(k)) { delete map[k]; changed = true; }
    });
    if (changed) saveDirTagsMap(map);
}

// ===== 标签管理面板 DOM 引用 =====
const tagManagerOverlay = document.getElementById('tag-manager-overlay');
const tagListArea = document.getElementById('tag-list-area');
const tagListGrid = document.getElementById('tag-list-grid');
const tagEmptyHint = document.getElementById('tag-empty-hint');
const tagNameInput = document.getElementById('tag-name-input');
const tagColorBtn = document.getElementById('tag-color-btn');
const tagCreateBtn = document.getElementById('tag-create-btn');
const tagCreateHint = document.getElementById('tag-create-hint');

let tagDraftColor = TAG_DEFAULT_COLOR;   // 当前选中的标签颜色（初始为默认色 #7F7F7F）

// 色板小弹层（挂 body 下 fixed 定位，避免受面板 transform/overflow 影响）
const tagColorPop = document.createElement('div');
tagColorPop.id = 'tag-color-pop';
TAG_PRESET_COLORS.forEach(color => {
    const sw = document.createElement('button');
    sw.type = 'button';
    sw.className = 'tag-swatch';
    sw.style.background = color;
    sw.dataset.color = color;
    sw.addEventListener('click', (e) => {
        e.stopPropagation();
        tagDraftColor = color;
        syncTagColorBtn();
        tagColorPop.querySelectorAll('.tag-swatch').forEach(el => el.classList.toggle('selected', el.dataset.color === color));
        closeTagColorPop();
    });
    tagColorPop.appendChild(sw);
});
document.body.appendChild(tagColorPop);

function syncTagColorBtn() {
    tagColorBtn.style.background = tagDraftColor;
}

function openTagColorPop() {
    tagColorPop.querySelectorAll('.tag-swatch').forEach(el => {
        el.classList.toggle('selected', el.dataset.color.toLowerCase() === tagDraftColor.toLowerCase());
    });
    tagColorPop.classList.add('open');
    const r = tagColorBtn.getBoundingClientRect();
    const pw = tagColorPop.offsetWidth;
    const ph = tagColorPop.offsetHeight;
    // 默认弹在选色按钮下方；右缘超出视口则左移对齐，下方不够则翻上方
    let left = Math.round(r.right - pw);
    let top = Math.round(r.bottom + 6);
    if (top + ph > window.innerHeight - 8) top = Math.max(8, Math.round(r.top - ph - 6));
    tagColorPop.style.left = Math.max(8, Math.min(left, window.innerWidth - pw - 8)) + 'px';
    tagColorPop.style.top = top + 'px';
}
function closeTagColorPop() {
    tagColorPop.classList.remove('open');
}
function isTagColorPopOpen() {
    return tagColorPop.classList.contains('open');
}

tagColorBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isTagColorPopOpen()) closeTagColorPop();
    else openTagColorPop();
});

// 点击色板外任意位置收起色板（捕获阶段判断，不拦截正常点击）
window.addEventListener('mousedown', (e) => {
    if (!isTagColorPopOpen()) return;
    if (!tagColorPop.contains(e.target) && e.target !== tagColorBtn && !tagColorBtn.contains(e.target)) {
        closeTagColorPop();
    }
}, true);

// ===== 标签列表渲染与删除 =====
const TAG_CHIP_DEL_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"></line><line x1="18" y1="6" x2="6" y2="18"></line></svg>`;

function renderTagList() {
    const list = getTags();
    tagListGrid.innerHTML = '';
    tagEmptyHint.style.display = list.length ? 'none' : 'flex';
    // 列表区默认保持 3 行高度、超 3 行自然撑高（见 06-tags.css），空态提示在 3 行区域内垂直居中
    list.forEach(tag => {
        const chip = document.createElement('div');
        chip.className = 'tag-chip';
        chip.style.background = tag.color;
        chip.style.color = tagTextColor(tag.color);

        const nameEl = document.createElement('span');
        nameEl.className = 'tag-chip-name';
        nameEl.textContent = tag.name;

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'tag-chip-del';
        delBtn.setAttribute('aria-label', '删除标签');
        delBtn.innerHTML = TAG_CHIP_DEL_ICON;
        delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const usedCount = countDirsUsingTag(tag.name);
            if (usedCount > 0) {
                openTagDeleteConfirm(tag, usedCount);   // 有目录正在使用 → 先弹二次确认
                return;
            }
            deleteTag(tag.name);   // 无目录使用 → 直接删除
            renderTagList();
            refreshTagCreateHint();
        });

        chip.append(nameEl, delBtn);
        tagListGrid.appendChild(chip);
    });
}

// 提示行：默认淡灰计数；有具体原因（超长/重名/达上限且有输入）时红字提示；超长或达上限时禁用「创建」按钮
function refreshTagCreateHint(overrideMsg) {
    const count = getTags().length;
    const full = count >= TAG_MAX_COUNT;
    tagCreateHint.classList.remove('error');
    const name = tagNameInput.value.trim();
    const tooLong = tagNameWeight(name) > TAG_NAME_MAX_WEIGHT;
    tagCreateBtn.disabled = tooLong || full;
    if (overrideMsg) {
        tagCreateHint.textContent = overrideMsg;
        tagCreateHint.classList.add('error');
        return;
    }
    if (full) {
        // 达上限且输入框有文字才提示不可继续创建；输入框为空时只保留淡灰计数
        tagCreateHint.textContent = name ? `标签数量已达上限（${TAG_MAX_COUNT} 个），无法继续创建` : `已创建 ${count} / ${TAG_MAX_COUNT}`;
        tagCreateHint.classList.toggle('error', !!name);
        return;
    }
    if (tooLong) {
        tagCreateHint.textContent = TAG_NAME_TOO_LONG_MSG;
        tagCreateHint.classList.add('error');
        return;
    }
    if (name && findTagByName(getTags(), name)) {
        tagCreateHint.textContent = '标签名已存在，不能重复创建';
        tagCreateHint.classList.add('error');
        return;
    }
    tagCreateHint.textContent = `已创建 ${count} / ${TAG_MAX_COUNT}`;
}

function attemptCreateTag() {
    if (tagCreateBtn.disabled) return;   // 与按钮禁用状态一致（如回车提交时同样拦截）
    const result = createTag(tagNameInput.value, tagDraftColor);
    if (!result.ok) {
        refreshTagCreateHint(result.reason);
        return;
    }
    tagNameInput.value = '';
    renderTagList();
    refreshTagCreateHint();
}

tagCreateBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    attemptCreateTag();
});
tagNameInput.addEventListener('input', () => refreshTagCreateHint());

// ===== 面板开关与全局按键隔离 =====
function openTagManagerPanel() {
    syncTagColorBtn();
    closeTagColorPop();
    tagNameInput.value = '';
    renderTagList();
    refreshTagCreateHint();
    tagManagerOverlay.classList.add('open');
    setTimeout(() => { if (tagManagerOverlay.classList.contains('open')) tagNameInput.focus(); }, 60);
}

function closeTagManagerPanel() {
    closeTagColorPop();
    closeTagDeleteConfirm();
    tagManagerOverlay.classList.remove('open');
}

document.getElementById('tag-manager-close').addEventListener('click', (e) => {
    e.stopPropagation();
    closeTagManagerPanel();
});

// 点击遮罩空白处关闭（与快捷键面板一致）
tagManagerOverlay.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target === tagManagerOverlay) closeTagManagerPanel();
});

// ===== 删除标签二次确认弹窗（仅当有目录正在使用该标签时弹出） =====
const tagDeleteConfirmOverlay = document.createElement('div');
tagDeleteConfirmOverlay.id = 'tag-delete-confirm-overlay';
tagDeleteConfirmOverlay.innerHTML =
    `<div id="tag-delete-confirm-box" role="dialog" aria-modal="true" aria-label="删除标签确认">` +
        `<div class="tag-del-confirm-title">删除标签</div>` +
        `<div class="tag-del-confirm-msg"></div>` +
        `<div class="tag-del-confirm-actions">` +
            `<button type="button" class="tag-del-confirm-btn tag-del-confirm-cancel">取消</button>` +
            `<button type="button" class="tag-del-confirm-btn tag-del-confirm-ok">删除</button>` +
        `</div>` +
    `</div>`;
document.body.appendChild(tagDeleteConfirmOverlay);
const tagDeleteConfirmMsgEl = tagDeleteConfirmOverlay.querySelector('.tag-del-confirm-msg');
const tagDeleteConfirmCancelBtn = tagDeleteConfirmOverlay.querySelector('.tag-del-confirm-cancel');
const tagDeleteConfirmOkBtn = tagDeleteConfirmOverlay.querySelector('.tag-del-confirm-ok');

let pendingTagDeleteName = null;

function isTagDeleteConfirmOpen() {
    return tagDeleteConfirmOverlay.classList.contains('open');
}
function openTagDeleteConfirm(tag, usedCount) {
    pendingTagDeleteName = tag.name;
    closeTagColorPop();
    // textContent 拼接，避免标签名含 HTML 特殊字符时被解析
    tagDeleteConfirmMsgEl.textContent = `当前有 ${usedCount} 个目录正在使用标签「${tag.name}」，删除后将从这些目录上移除。确定删除吗？`;
    tagDeleteConfirmOverlay.classList.add('open');
    tagDeleteConfirmCancelBtn.focus();   // 焦点移入确认框，避免背后输入框继续打字
}
function closeTagDeleteConfirm() {
    if (!isTagDeleteConfirmOpen()) return;
    tagDeleteConfirmOverlay.classList.remove('open');
    pendingTagDeleteName = null;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
}
function runPendingTagDelete() {
    if (!pendingTagDeleteName) return;
    const name = pendingTagDeleteName;
    closeTagDeleteConfirm();
    deleteTag(name);   // 内部会清理目录分配并广播 tagschanged → 侧栏行标签与筛选条件/结果同步刷新
    renderTagList();
    refreshTagCreateHint();
}

tagDeleteConfirmCancelBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeTagDeleteConfirm();
});
tagDeleteConfirmOkBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    runPendingTagDelete();
});
tagDeleteConfirmOverlay.addEventListener('mousedown', (e) => e.stopPropagation());
tagDeleteConfirmOverlay.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target === tagDeleteConfirmOverlay) closeTagDeleteConfirm();   // 点空白遮罩 = 取消本次删除
});

// 面板打开期间：在 window 捕获阶段截住按键，阻止 input.js 的全局单键快捷键误触（翻页/侧栏/全屏等）；
// 只 stopPropagation 不 preventDefault → 输入框打字、退格、方向键完全不受影响；Esc 分层关闭色板/面板，Enter 直接创建。
window.addEventListener('keydown', (e) => {
    // 二次确认框在最上层时优先接管键盘：Esc 只关确认框（不关标签管理面板），Enter = 确认删除
    if (isTagDeleteConfirmOpen()) {
        e.stopPropagation();
        if (e.key === 'Escape') {
            e.preventDefault();
            closeTagDeleteConfirm();
        } else if (e.key === 'Enter') {
            // 焦点在按钮上交给原生点击：默认焦点在「取消」，按 Enter 应取消而不是误删
            if (document.activeElement && document.activeElement.tagName === 'BUTTON') return;
            e.preventDefault();
            runPendingTagDelete();
        }
        return;
    }
    if (!tagManagerOverlay.classList.contains('open')) return;
    e.stopPropagation();
    if (e.key === 'Escape') {
        e.preventDefault();
        if (isTagColorPopOpen()) closeTagColorPop();
        else closeTagManagerPanel();
    } else if (e.key === 'Enter' && !isTagColorPopOpen()) {
        e.preventDefault();
        attemptCreateTag();
    }
}, true);
