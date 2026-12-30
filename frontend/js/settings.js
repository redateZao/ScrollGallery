// settings.js —— 设置子系统：面板 / 眼睛 / 快捷键 / 三档位 / 间距速度 / 全屏（草稿-生效-持久化三态）

// ===== 设置面板（间距/速度实时生效，localStorage 持久化） =====
const settingsBtn = document.getElementById('btn-settings');
const settingsPanel = document.getElementById('settings-panel');

settingsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    settingsPanel.classList.toggle('open');
    closePageJump();   // 需求④.3：点设置按钮时收起进度条弹窗
});

// 面板外部点击「只收面板、不触发落点动作」：与侧栏筛选 / 吊牌面板同一套 window 捕获拦截策略。
// 捕获阶段先拦下左键 mousedown（不进目录、不启动行长按拖动、不记录图片区点击起点），
// 再用 500ms 时间窗配对吞掉紧随的 click（不误进目录 / 点星 / 翻页）；再点设置按钮本身也只收起、不重新弹出。
let settingsClosedAt = 0;
window.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !settingsPanel.classList.contains('open')) return;
    if (settingsPanel.contains(e.target)) return;   // 点在面板内部：滑块、开关正常操作
    settingsClosedAt = performance.now();
    settingsPanel.classList.remove('open');
    // opacity 隐藏不会自动失焦：归还焦点，避免方向键改隐藏滑块、快捷键被 INPUT 焦点拦截
    if (settingsPanel.contains(document.activeElement)) document.activeElement.blur();
    e.preventDefault();
    e.stopPropagation();
}, true);
window.addEventListener('click', (e) => {
    if (settingsClosedAt > 0 && performance.now() - settingsClosedAt < 500) {
        settingsClosedAt = 0;
        e.preventDefault();
        e.stopPropagation();
        return;
    }
    // 兜底（如键盘触发的非鼠标 click）：面板仍开着且点在面板外 → 收面板并拦截
    if (settingsPanel.classList.contains('open') && !settingsPanel.contains(e.target)) {
        settingsPanel.classList.remove('open');
        if (settingsPanel.contains(document.activeElement)) document.activeElement.blur();
        e.preventDefault();
        e.stopPropagation();
    }
}, true);

// ===== 眼睛按钮：隐藏/显示工具栏其余按钮（可选连同页码与侧栏收起按钮一起隐藏）=====
const toolbar = document.getElementById('toolbar');
const hideExtraToggle = document.getElementById('hide-extra-toggle');

// 由“沉浸隐藏态(ui-hidden)”与“开关”共同决定 #app 的 hide-extra-ui 类，并即时刷新页码显隐
function applyHideExtraUi() {
    const on = hideExtraToggle.checked && toolbar.classList.contains('ui-hidden');
    app.classList.toggle('hide-extra-ui', on);
    updatePageIndicator();
}

// 恢复持久化的开关状态（默认关闭）
if (loadSetting('imageviewer.hideExtraUI', 0) === 1) hideExtraToggle.checked = true;

hideExtraToggle.addEventListener('change', () => {
    saveSetting('imageviewer.hideExtraUI', hideExtraToggle.checked ? 1 : 0);
    applyHideExtraUi();
});

// 抽成具名函数，供按钮点击与快捷键（默认 /）复用
function toggleUi() {
    const hidden = toolbar.classList.toggle('ui-hidden');
    if (hidden) settingsPanel.classList.remove('open'); // 隐藏时一并收起设置面板
    applyHideExtraUi();
}
document.getElementById('btn-toggle-ui').addEventListener('click', toggleUi);

// ===== 快捷键设置面板（单键改键：每个功能绑定一个按键） =====
// 约定：每个动作绑定"恰好一个按键"。普通键用物理 e.code（输入法无关）；
// 修饰键用 e.key 规范化为不分左右的 Shift/Ctrl/Alt（兼容右 Shift 被输入法合成、e.code 为空的情况）。
// 面板内为草稿态，只有点"保存"才提交为生效态并持久化到 localStorage。
const DEFAULT_SHORTCUTS = [
    { id: 'zoom-in',     action: '放大',     code: 'Comma' },
    { id: 'zoom-out',    action: '缩小',     code: 'Period' },
    { id: 'scroll-up',   action: '向上滚动', code: 'ArrowUp' },
    { id: 'scroll-down', action: '向下滚动', code: 'ArrowDown' },
    { id: 'prev',        action: '上一页',   code: 'ArrowLeft' },
    { id: 'next',        action: '下一页',   code: 'ArrowRight' },
    { id: 'fullscreen',  action: '全屏',     code: 'Enter' },
    { id: 'play',        action: '播放',     code: 'Space' },
    { id: 'sidebar',     action: '侧栏',     code: 'Shift' },
    { id: 'toggle-ui',   action: '隐藏', code: 'Slash' },
    { id: 'pan-left',    action: '左移', code: 'Semicolon' },
    { id: 'pan-right',   action: '右移', code: 'Quote' },
];

const SHORTCUT_STORAGE_KEY = 'imageviewer.shortcuts';

// 物理 e.code -> 面板显示文本
const CODE_LABELS = {
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Enter: 'Enter', Space: 'Space', Tab: 'Tab', Escape: 'Esc',
    Comma: ',', Period: '.', Slash: '/', Minus: '-', Equal: '=',
    Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']',
    Backspace: 'Backspace', Delete: 'Del', Insert: 'Ins',
    Home: 'Home', End: 'End', PageUp: 'PgUp', PageDown: 'PgDn',
    Shift: 'Shift', Ctrl: 'Ctrl', Alt: 'Alt', Meta: 'Win',
    ControlLeft: '左 Ctrl', ControlRight: '右 Ctrl',
    AltLeft: '左 Alt', AltRight: '右 Alt',
    ShiftLeft: '左 Shift', ShiftRight: '右 Shift',
};

function codeToLabel(code) {
    if (CODE_LABELS[code]) return CODE_LABELS[code];
    let m;
    if ((m = code.match(/^Key([A-Z])$/))) return m[1];
    if ((m = code.match(/^Digit(\d)$/))) return m[1];
    if ((m = code.match(/^Numpad(\d)$/))) return 'Num' + m[1];
    if (/^F([1-9]|1[0-2])$/.test(code)) return code;
    return code;
}

// 修饰键：用 e.key 规范化为不分左右的令牌（左右 Shift/Ctrl/Alt 归一），
// 这样即使输入法把右 Shift 合成为 e.code 为空的事件，也能正确识别与显示。
const MODIFIER_KEY_NAMES = { Shift: 'Shift', Control: 'Ctrl', Alt: 'Alt', Meta: 'Meta', OS: 'Meta' };

// 由键盘事件求"按键令牌"：修饰键取规范名，普通键取物理 e.code（为空时兜底 e.key）
function keyToken(e) {
    if (MODIFIER_KEY_NAMES[e.key]) return MODIFIER_KEY_NAMES[e.key];
    return e.code || e.key || '';
}

// 兼容旧存档：把已废弃的"分左右物理码"迁移到规范单键令牌
function migrateCode(c) {
    if (c === 'ShiftLeft' || c === 'ShiftRight') return 'Shift';
    if (c === 'ControlLeft' || c === 'ControlRight') return 'Ctrl';
    if (c === 'AltLeft' || c === 'AltRight') return 'Alt';
    return c;
}

// 生效态（实际触发用）与草稿态（面板内编辑，仅"保存"后生效）
let committed = {};        // id -> code
let draft = {};            // id -> code
let codeToId = new Map();  // committed 反查：code -> id

function rebuildLookup() {
    codeToId = new Map();
    for (const [id, code] of Object.entries(committed)) codeToId.set(code, id);
}

function loadCommitted() {
    const map = {};
    DEFAULT_SHORTCUTS.forEach((s) => { map[s.id] = s.code; });
    try {
        const saved = loadJSON(SHORTCUT_STORAGE_KEY, null);
        if (saved && typeof saved === 'object') {
            for (const s of DEFAULT_SHORTCUTS) {
                const v = saved[s.id];
                // 仅接受单键令牌；忽略历史遗留的组合令牌（含 '+'），并把旧的左右物理码迁移到规范名
                if (typeof v === 'string' && v && v.indexOf('+') === -1) map[s.id] = migrateCode(v);
            }
        }
    } catch (e) { /* 解析失败则用默认 */ }
    return map;
}

function persistCommitted() {
    saveJSON(SHORTCUT_STORAGE_KEY, committed);
}

// 键盘平移步长：按一次左/右移把图推移的像素数（超盒子宽才有意义）。
// 点按（首次按下，isHold=false）走满步 KEY_PAN_STEP；长按连发（e.repeat，isHold=true）走小步 KEY_PAN_STEP_HOLD，避免越拖越快。
const KEY_PAN_STEP = 40;
const KEY_PAN_STEP_HOLD = 15;

// 动作分派：命中哪个动作就执行对应行为（统一用箭头包裹，避免定义顺序/TDZ 问题）
const ACTION_HANDLERS = {
    'zoom-in': (isHold) => zoom(1, isHold),
    'zoom-out': (isHold) => zoom(-1, isHold),
    'scroll-up': () => { pauseAutoScroll(); viewer.scrollTop -= KEY_SCROLL_STEP; },
    'scroll-down': () => { pauseAutoScroll(); viewer.scrollTop += KEY_SCROLL_STEP; },
    'prev': () => goPrev(),
    'next': () => goNext(),
    'fullscreen': () => toggleFullscreen(),
    'play': () => togglePlay(),
    'sidebar': () => toggleSidebar(),
    'toggle-ui': () => toggleUi(),
    'pan-left':  (isHold) => { panX += isHold ? KEY_PAN_STEP_HOLD : KEY_PAN_STEP; clampPan(); },   // 左移=看图片更左侧 → 图实际右移(panX 增)
    'pan-right': (isHold) => { panX -= isHold ? KEY_PAN_STEP_HOLD : KEY_PAN_STEP; clampPan(); },   // 右移反之 → 图实际左移(panX 减)
};
// 允许长按连续触发的动作；其余动作长按只触发一次，避免 toggle 抖动
// zoom-in/out 与 pan-left/right 长按连发：首次走满步、之后走小步（靠分派处传 e.repeat 区分 isHold）
const REPEATABLE_ACTIONS = new Set(['scroll-up', 'scroll-down', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right']);

// 面板元素与编辑态
const shortcutOverlay = document.getElementById('shortcut-overlay');
const shortcutPanel = document.getElementById('shortcut-panel');
const shortcutList = document.getElementById('shortcut-list');
const mouseList = document.getElementById('mouse-list');   // 右栏：鼠标点击设置的两个下拉
const keyBoxById = {};        // id -> 键位盒子元素
let editingId = null;         // 当前处于修改模式的槽 id

function renderShortcuts() {
    shortcutList.innerHTML = '';
    for (const def of DEFAULT_SHORTCUTS) {
        const li = document.createElement('li');
        li.className = 'shortcut-row';

        const action = document.createElement('span');
        action.className = 'shortcut-action';
        action.textContent = def.action;

        const leader = document.createElement('span');
        leader.className = 'shortcut-leader';

        const key = document.createElement('span');
        key.className = 'shortcut-key';
        key.textContent = codeToLabel(draft[def.id]);
        // 单击键位盒子进入修改模式；stopPropagation 避免触发面板的"点击其它位置退出"
        key.addEventListener('click', (e) => {
            e.stopPropagation();
            enterEditMode(def.id);
        });

        keyBoxById[def.id] = key;
        li.append(action, leader, key);
        shortcutList.appendChild(li);
    }

    renderClickNavRows(); // 渲染右栏「鼠标设置」循环按钮（拖拽 / 左 / 右 / 下方 / 双击 / 右键）
}

// ===== 侧栏缩略图盒子尺寸：7 档预设（快捷键面板「预览图大小」滑块驱动，点「保存」生效）=====
// 想微调各档盒子尺寸，只改下面对象的 w / h（单位 px）；档序按尺寸升序。增删档位无需改滑块，最大档与刻度数由数组长度自动推导。
const THUMB_SIZES = [
    { w: 88,  h: 120 },   // 小
    { w: 117, h: 160 },   // 较小
    { w: 154, h: 210 },   // 中（默认档）
    { w: 183, h: 250 },   // 较大
    { w: 234, h: 320 },   // 大
    { w: 271, h: 370 },   // 特大
    { w: 315, h: 430 },   // 超大
];
const SIZE_LABELS = ['小', '较小', '中', '较大', '大', '特大', '超大'];
const THUMB_STEP_KEY = 'imageviewer.thumbStep';
const THUMB_STEP_DEFAULT = 2;   // 默认「中」

// 写入某档盒子尺寸到 --thumb-w / --thumb-h
function setThumbBoxSize(step) {
    const { w, h } = THUMB_SIZES[step];
    const root = document.documentElement.style;
    root.setProperty('--thumb-w', `${w}px`);
    root.setProperty('--thumb-h', `${h}px`);
}

// 生效档（点「保存」才变更）与面板草稿；启动从持久化恢复并立即应用
// ——此行先于 sidebar.js 执行，故侧栏默认宽度会按恢复后的 --thumb-w 计算
let thumbStepCommitted = Math.min(Math.max(Math.round(loadSetting(THUMB_STEP_KEY, THUMB_STEP_DEFAULT)), 0), THUMB_SIZES.length - 1);
let thumbStepDraft = thumbStepCommitted;
setThumbBoxSize(thumbStepCommitted);

// 提交草稿 → 生效：应用盒子尺寸 + 让侧栏宽度实时重算到“刚好三列” + 持久化
function commitThumbStep() {
    thumbStepCommitted = thumbStepDraft;
    setThumbBoxSize(thumbStepCommitted);
    if (typeof window.refitSidebarWidth === 'function') window.refitSidebarWidth();
    saveSetting(THUMB_STEP_KEY, thumbStepCommitted);
}

// ===== 侧栏默认列数：0（「手动」）或 1~8（快捷键面板「预览图片列数」滑块驱动，点「保存」生效）=====
// 数字档（1~8）只改侧栏“默认宽度”公式里的列数因子（见 sidebar.js 的 refitSidebarWidth），不改盒子尺寸；与尺寸档正交。
// 「手动」档（值 0）：宽度不由列数公式算，而是用户用鼠标拖拽侧栏落定的像素值（持久化在 SIDEBAR_CUSTOM_WIDTH_KEY）。
const SIDEBAR_COLS_KEY = 'imageviewer.sidebarCols';
const SIDEBAR_CUSTOM_WIDTH_KEY = 'imageviewer.sidebarCustomWidth';   // 「手动」档记住的侧栏像素宽
const SIDEBAR_COLS_MANUAL = 0;      // 「手动」档：宽度取持久化拖拽像素值，不走列数公式
const SIDEBAR_COLS_DEFAULT = 3;
const SIDEBAR_COLS_MIN = 1;         // 数字档下限（滑块最左另多一格「手动」=0，见渲染处）
const SIDEBAR_COLS_MAX = 8;
function clampCols(n) {
    const v = Math.round(Number(n));
    if (Number.isNaN(v)) return SIDEBAR_COLS_DEFAULT;   // 非法值回退默认（注意：不能用 Number(n)||DEFAULT，那会把 0「手动」误判成默认档）
    return Math.min(Math.max(v, SIDEBAR_COLS_MANUAL), SIDEBAR_COLS_MAX);   // 允许 0（手动）~8
}
// 右侧档位文字：0 显示「手动」，1~8 显示数字
function colsLabel(n) {
    return n === SIDEBAR_COLS_MANUAL ? '手动' : String(n);
}
// 生效列数（点「保存」才变更）与面板草稿；启动从持久化恢复，并写入全局供 sidebar.js 的 refitSidebarWidth 读取
let colsCommitted = clampCols(loadSetting(SIDEBAR_COLS_KEY, SIDEBAR_COLS_DEFAULT));
let colsDraft = colsCommitted;
window.sidebarColCount = colsCommitted;   // 此行先于 sidebar.js 执行，令侧栏默认宽度按恢复后的列数计算
// 「手动」档宽度(px)：启动从持久化恢复并写入全局，供 refitSidebarWidth 在列数=0 时取用；无存储值时为 0（下方再回退按默认列数算）
window.sidebarCustomWidth = loadSetting(SIDEBAR_CUSTOM_WIDTH_KEY, 0);

// 提交草稿 → 生效：更新全局列数 + 让侧栏宽度实时重算到“刚好 N 列” + 持久化
function commitCols() {
    // 首次切到「手动」却从没拖拽过（无存储宽度）：把当前实时侧栏宽记为手动宽，避免宽度塌陷到默认
    if (colsDraft === SIDEBAR_COLS_MANUAL && !(window.sidebarCustomWidth > 0)) {
        const live = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sidebar-width'));
        if (!Number.isNaN(live)) { window.sidebarCustomWidth = Math.round(live); saveSetting(SIDEBAR_CUSTOM_WIDTH_KEY, window.sidebarCustomWidth); }
    }
    colsCommitted = colsDraft;
    window.sidebarColCount = colsCommitted;
    if (typeof window.refitSidebarWidth === 'function') window.refitSidebarWidth();
    saveSetting(SIDEBAR_COLS_KEY, colsCommitted);
}

// 鼠标拖拽侧栏落定宽度时由 sidebar.js 调用：立即进入「手动」档并持久化宽度与模式（不等点「保存」，与拖拽即时生效的直觉一致）
// 生效模式同步切到手动 → 下次打开设置面板，列数滑块自动落到「手动」档
window.applyManualSidebarWidth = function (widthPx) {
    const w = Math.round(widthPx);
    if (Number.isNaN(w) || w <= 0) return;
    window.sidebarCustomWidth = w;
    colsCommitted = SIDEBAR_COLS_MANUAL;
    window.sidebarColCount = SIDEBAR_COLS_MANUAL;
    saveSetting(SIDEBAR_CUSTOM_WIDTH_KEY, w);
    saveSetting(SIDEBAR_COLS_KEY, SIDEBAR_COLS_MANUAL);
};

// ===== 字体大小档（快捷键面板「调整字体大小」滑块驱动；点「保存」生效，持久化并恢复）=====
// 机制：所有 font-size 写成 calc(基准 + var(--font-offset))，本档只改这一个变量即可整体缩放（见 style.css :root）。
// 「中」= 基准（offset 0，即当前各字号原状）。逐档 +3px 递增：小/中/大/特大/超大 = -3/0/+3/+6/+9。
// 五档全部已接线（FONT_OFFSETS 逐档生效）；新增档位时同步扩展下方各缩放数组。
const FONT_SIZE_LABELS = ['小', '中', '大', '特大', '超大'];
const FONT_SIZE_DEFAULT = 2;      // 默认落在「大」（index 2）
const FONT_OFFSETS = [-3, 0, 3, 6, 9];   // 各档 → --font-offset(px)；小=-3、中=0、大=+3、特大=+6、超大=+9 全部已接线
const TOOL_SCALE = [1, 1, 1, 1.3, 1.5]; // 工具栏按钮缩放倍率（相对原尺寸）：小/中/大=1 原样；特大=1.3、超大=1.5
const SHORTCUT_SCALE = [1, 1, 1.1, 1.1, 1.1]; // 快捷键面板宽度额外倍率（相对本档基础宽）：小/中=1 原样；大/特大/超大=1.1（各 +10%）
const SIDE_SCALE = [1, 1, 1, 1.3, 1.6];     // 侧栏开关 + 回到顶部按钮缩放倍率（相对原尺寸）：小/中/大=1 原样；特大=1.3、超大=1.6
const SCROLL_EXTRA = [0, 0, 0, 3, 6];      // 滚动条额外宽度(px)：基准 16px，小/中/大=0 原样；特大=+3→19、超大=+6→22
const PAGE_SCALE = [1, 1, 1, 1.1, 1.2];    // 进度条轨道横向宽度缩放倍率：小/中/大=1 原样（220px）；特大=1.1→242、超大=1.2→264
const PAGE_DOWN = [0, 0, 0, 10, 20];       // 页码指示额外下移(px)：小/中/大=0 原样；特大=+10、超大=+20
const FONT_STEP_KEY = 'imageviewer.fontStep';
function clampFontStep(n) {
    return Math.min(Math.max(Math.round(Number(n) || 0), 0), FONT_SIZE_LABELS.length - 1);
}
function applyFontOffset(index) {
    document.documentElement.style.setProperty('--font-offset', `${FONT_OFFSETS[index] || 0}px`);
    document.documentElement.style.setProperty('--tool-scale', String(TOOL_SCALE[index] ?? 1));
    document.documentElement.style.setProperty('--shortcut-scale', String(SHORTCUT_SCALE[index] ?? 1));
    document.documentElement.style.setProperty('--side-scale', String(SIDE_SCALE[index] ?? 1));
    document.documentElement.style.setProperty('--scroll-extra', `${SCROLL_EXTRA[index] || 0}px`);
    document.documentElement.style.setProperty('--page-scale', String(PAGE_SCALE[index] ?? 1));
    document.documentElement.style.setProperty('--page-down', `${PAGE_DOWN[index] || 0}px`);
}
// 生效档（点「保存」才变更）与面板草稿；启动从持久化恢复并立即应用字号偏移
let fontStepCommitted = clampFontStep(loadSetting(FONT_STEP_KEY, FONT_SIZE_DEFAULT));
let fontStepDraft = fontStepCommitted;
applyFontOffset(fontStepCommitted);   // 启动即恢复上次字号档

// 提交草稿 → 生效：应用字号偏移 + 持久化
function commitFontStep() {
    fontStepCommitted = fontStepDraft;
    applyFontOffset(fontStepCommitted);
    saveSetting(FONT_STEP_KEY, fontStepCommitted);
}

// ===== 快捷键面板右栏：鼠标设置循环按钮 + 三档位滑块（渲染与接线） =====

// 档位滑块工厂：标题行 + 滑块行（轨道 + 刻度 + 右侧档位文字）。拖动只改草稿（onDraft）并更新文字，
// 点「保存」由各 commit* 生效。三个档位滑块（尺寸/列数/字号）共用，增删档位只改参数。
function makeStepSlider({ title, min, max, value, clamp, label, onDraft }) {
    const titleRow = document.createElement('li');
    titleRow.className = 'shortcut-row';
    const titleText = document.createElement('span');
    titleText.className = 'shortcut-action';
    titleText.textContent = title;
    titleRow.appendChild(titleText);

    const row = document.createElement('li');
    row.className = 'shortcut-row size-slider-row';
    const wrap = document.createElement('div');
    wrap.className = 'size-slider-wrap';
    const range = document.createElement('input');
    range.type = 'range';
    range.min = String(min);
    range.max = String(max);   // 最大档由参数推导
    range.step = '1';
    range.value = String(value);   // 反映当前草稿（打开面板时由生效值复制）
    range.className = 'size-range';
    const ticks = document.createElement('div');
    ticks.className = 'slider-ticks size-ticks';   // size-ticks：额外补上最右一档的刻度
    ticks.style.setProperty('--tick-intervals', String(max - min));   // 刻度数 = 档数减一
    wrap.append(range, ticks);
    const valueSpan = document.createElement('span');
    valueSpan.className = 'size-value';
    valueSpan.textContent = label(value);
    range.addEventListener('input', () => {
        const v = clamp(range.value);
        onDraft(v);
        valueSpan.textContent = label(v);
    });
    row.append(wrap, valueSpan);
    return [titleRow, row];
}

// 鼠标设置各行：渲染到面板右栏（#mouse-list），每行一个循环切换按钮——
// 单击左/右行按 上一张 → 下一张 → 已禁用 轮换；单击下方行按 进度条 → 已禁用 轮换；
// 双击中间行按 全屏 → 已禁用 轮换；右键单击行按 侧栏开关 → 已禁用 轮换（两态都不弹系统菜单）；
// 左键长按 / 右键长按行按 拖动 → 缩放 → 已禁用 轮换（两行独立，允许选成同一动作）。带古典引导线；仍遵循草稿态（点「保存」才生效）。
function renderClickNavRows() {
    mouseList.innerHTML = '';
    const rows = [
        ['单击图片左侧', 'left', CLICK_NAV_OPTIONS],
        ['单击图片右侧', 'right', CLICK_NAV_OPTIONS],
        ['单击图片下方', 'mid', CLICK_NAV_MID_OPTIONS],
        ['双击图片中间', 'dbl', CLICK_NAV_DBL_OPTIONS],
        ['左键按住拖拽', 'dragLeft', CLICK_NAV_DRAGBTN_OPTIONS],
        ['右键按住拖拽', 'dragRight', CLICK_NAV_DRAGBTN_OPTIONS],
        ['右键单击', 'rclick', CLICK_NAV_RCLICK_OPTIONS],
    ];
    rows.forEach(([label, side, options]) => {
        const li = document.createElement('li');
        li.className = 'shortcut-row';

        const action = document.createElement('span');
        action.className = 'shortcut-action';
        action.textContent = label;

        const leader = document.createElement('span');
        leader.className = 'shortcut-leader';

        // 循环按钮：点击推进到本行 options 的下一项（末尾回到第一项）
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'shortcut-cycle';
        btn.title = '点击切换：' + options.map((o) => o.label).join(' / ');
        btn.textContent = (options.find((o) => o.value === clickDraft[side]) || {}).label || clickDraft[side];
        // 阻止冒泡：避免触发面板「点其它位置退出编辑」以及遮罩关闭
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const i = options.findIndex((o) => o.value === clickDraft[side]);
            const next = options[(i + 1) % options.length];
            clickDraft[side] = next.value;
            btn.textContent = next.label;
        });

        li.append(action, leader, btn);
        mouseList.appendChild(li);
    });

    // 预览图大小（接线到侧栏缩略图盒子尺寸；点「保存」commitThumbStep 生效，记住并恢复）
    mouseList.append(...makeStepSlider({
        title: '调整侧栏中预览图的大小：',
        min: 0, max: THUMB_SIZES.length - 1,
        value: thumbStepDraft,
        clamp: (v) => Math.min(Math.max(Number(v), 0), SIZE_LABELS.length - 1),
        label: (v) => SIZE_LABELS[v],
        onDraft: (v) => { thumbStepDraft = v; },
    }));

    // 侧栏默认列数（接线到 refitSidebarWidth 的列数因子；点「保存」commitCols 生效）；最左一格为「手动」(=0)
    mouseList.append(...makeStepSlider({
        title: '调整侧栏预览图默认列数：',
        min: SIDEBAR_COLS_MANUAL, max: SIDEBAR_COLS_MAX,
        value: colsDraft,
        clamp: clampCols,
        label: colsLabel,
        onDraft: (v) => { colsDraft = v; },
    }));

    // 字体大小（五档：小/中/大/特大/超大；点「保存」commitFontStep 应用 --font-offset，五档全接线）
    mouseList.append(...makeStepSlider({
        title: '调整字体大小：',
        min: 0, max: FONT_SIZE_LABELS.length - 1,
        value: fontStepDraft,
        clamp: (v) => Math.min(Math.max(Number(v), 0), FONT_SIZE_LABELS.length - 1),
        label: (v) => FONT_SIZE_LABELS[v],
        onDraft: (v) => { fontStepDraft = v; },
    }));
}

function openShortcutPanel() {
    draft = { ...committed }; // 每次打开都从生效态复制草稿，未保存的改动不会残留
    clickDraft = { ...clickCommitted }; // 点击翻页配置同样重置为生效态的草稿
    thumbStepDraft = thumbStepCommitted; // 预览图大小档同样重置为生效档
    colsDraft = colsCommitted; // 侧栏默认列数草稿同样重置为生效值
    fontStepDraft = fontStepCommitted; // 字体大小档草稿同样重置为生效档
    exitEditMode();
    renderShortcuts();
    shortcutOverlay.classList.add('open');
}

function closeShortcutPanel() {
    exitEditMode();
    shortcutOverlay.classList.remove('open');
}

function saveShortcuts() {
    committed = { ...draft }; // 仅"保存"时草稿才提交为生效态
    rebuildLookup();
    persistCommitted();
    clickCommitted = { ...clickDraft }; // 提交点击翻页配置并持久化
    persistClickNav();
    commitThumbStep(); // 提交预览图大小草稿档 → 应用到缩略图盒子 + 重算侧栏宽度 + 持久化
    commitCols(); // 提交列数草稿 → 更新全局列数 + 重算侧栏默认宽度 + 持久化
    commitFontStep(); // 提交字号档草稿 → 应用 --font-offset（五档全接线）+ 持久化
    closeShortcutPanel();
}

function enterEditMode(id) {
    if (editingId === id) return;
    exitEditMode();
    editingId = id;
    const box = keyBoxById[id];
    box.classList.remove('conflict');
    box.classList.add('editing');
    box.textContent = '…'; // 等待按下新键
}

function exitEditMode() {
    if (editingId === null) return;
    const box = keyBoxById[editingId];
    box.classList.remove('editing');
    box.textContent = codeToLabel(draft[editingId]); // 还原为草稿中的当前键
    editingId = null;
}

// 编辑态：按下任意键即定稿（单键模型，无需组合、无需等待松开）
function handleEditKey(e) {
    e.preventDefault();
    if (e.key === 'Escape') { exitEditMode(); return; } // Esc 取消本次编辑
    if (e.repeat) return;
    const code = keyToken(e);
    if (!code) return; // 空令牌（异常事件）不录入，避免显示空白
    // 撞键：该键已被其它动作占用 → 红框抖动，保持编辑态等待重输
    for (const [k, v] of Object.entries(draft)) {
        if (k !== editingId && v === code) { flashConflict(editingId); return; }
    }
    draft[editingId] = code;
    exitEditMode(); // 录入完成：停止闪烁并显示新键
}

function flashConflict(id) {
    const box = keyBoxById[id];
    box.classList.remove('conflict');
    void box.offsetWidth; // 强制重绘以重新触发抖动动画
    box.classList.add('conflict');
    setTimeout(() => box.classList.remove('conflict'), 400);
}

document.getElementById('shortcut-settings-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    settingsPanel.classList.remove('open'); // 打开快捷键面板时，设置小面板自动收起
    openShortcutPanel();
});

document.getElementById('shortcut-close').addEventListener('click', (e) => {
    e.stopPropagation();
    closeShortcutPanel();
});

// 底部按钮：保存 / 取消
document.getElementById('shortcut-save').addEventListener('click', (e) => {
    e.stopPropagation();
    saveShortcuts();
});

document.getElementById('shortcut-cancel').addEventListener('click', (e) => {
    e.stopPropagation();
    closeShortcutPanel();
});

// 点击遮罩空白处关闭
shortcutOverlay.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target === shortcutOverlay) closeShortcutPanel();
});

// 点击面板内其它位置退出当前编辑态（键位盒子自身已 stopPropagation，不会误触）
shortcutPanel.addEventListener('click', () => { exitEditMode(); });

// 初始化：载入生效态 → 复制草稿 → 建反查表 → 渲染
committed = loadCommitted();
draft = { ...committed };
rebuildLookup();
renderShortcuts();

// ===== 设置项生效 + 持久化 =====
const gapSlider = document.getElementById('gap-slider');
const speedSlider = document.getElementById('speed-slider');

function applyGap(level) {
    // 滑块值与面板数字为档位 0~20（对用户隐藏换算），每档对应 3px 实际间距
    const anchor = captureAnchor(0);   // 锁定视口顶行内容点：抵消上方各图间距变化累加的纵向位移，调整间距时画面不滚动
    document.documentElement.style.setProperty('--image-gap', `${Number(level) * 3}px`);
    document.getElementById('gap-value').textContent = level;
    if (anchor) {
        restoreAnchor(anchor);         // 内部强制同步重排后立即改 scrollTop，同帧完成无中间帧跳动
        autoScrollPos = viewer.scrollTop;   // 同步播放内部位置，播放中调整恢复播放不跳回
        syncScrollUi();
    }
}

function applySpeed(value) {
    autoScrollSpeed = Number(value); // 播放中也能实时生效（每帧读取）
    document.getElementById('speed-value').textContent = value;
}

gapSlider.addEventListener('input', (e) => {
    applyGap(e.target.value);
    saveSetting('imageviewer.imageGap', e.target.value);
});

speedSlider.addEventListener('input', (e) => {
    applySpeed(e.target.value);
    saveSetting('imageviewer.scrollSpeed', e.target.value);
});

// 启动时恢复上次设置（滑块位置与实际效果同步）
const savedGap = loadSetting('imageviewer.imageGap', 4);   // 默认 4 档（12px）
const savedSpeed = loadSetting('imageviewer.scrollSpeed', 40);
gapSlider.value = savedGap;   // 浏览器按 min/max/step 自动钳到 0~20 整数档位
speedSlider.value = savedSpeed;
applyGap(gapSlider.value);    // 取钳制后的档位值，保证滑块位置、数字与实际间距一致
applySpeed(savedSpeed);

// ===== 全屏模式 =====
// pywebview 环境下使用原生窗口全屏（WebView2 中 DOM Fullscreen API 受限）；
// 浏览器环境回退到 DOM Fullscreen API（便于前端独立调试）。
let isNativeFullscreen = false;

// 开关：进入全屏时自动收起侧栏（仅进入时触发一次；退出全屏不受影响）；持久化并恢复
const collapseFsToggle = document.getElementById('collapse-fullscreen-toggle');
if (loadSetting('imageviewer.collapseOnFullscreen', 0) === 1) collapseFsToggle.checked = true;
collapseFsToggle.addEventListener('change', () => {
    saveSetting('imageviewer.collapseOnFullscreen', collapseFsToggle.checked ? 1 : 0);
});

// 开关：退出全屏时自动展开侧栏（仅退出时触发一次；进入全屏不受影响）；持久化并恢复
const expandFsToggle = document.getElementById('expand-exitfullscreen-toggle');
if (loadSetting('imageviewer.expandOnExitFullscreen', 0) === 1) expandFsToggle.checked = true;
expandFsToggle.addEventListener('change', () => {
    saveSetting('imageviewer.expandOnExitFullscreen', expandFsToggle.checked ? 1 : 0);
});

// 进入全屏的一次性行为：开关开启且侧栏未收起时才收起（已收起则不动作）
function onEnterFullscreen() {
    if (collapseFsToggle.checked && !sidebar.classList.contains('collapsed')) {
        toggleSidebar();
    }
}

// 退出全屏的一次性行为：开关开启且侧栏处于收起态时才展开（已展开则不动作）
function onExitFullscreen() {
    if (expandFsToggle.checked && sidebar.classList.contains('collapsed')) {
        toggleSidebar();
    }
}

function toggleFullscreen() {
    if (window.pywebview && window.pywebview.api) {
        // pywebview 原生全屏
        isNativeFullscreen = !isNativeFullscreen;
        window.pywebview.api.toggle_fullscreen();
        if (isNativeFullscreen) onEnterFullscreen();   // 翻转为“进入”
        else onExitFullscreen();                        // 翻转为“退出”
    } else {
        // 浏览器回退：DOM Fullscreen API
        if (document.fullscreenElement) {
            document.exitFullscreen();                 // 退出
            onExitFullscreen();
        } else {
            document.getElementById('app').requestFullscreen();
            onEnterFullscreen();                       // 进入
        }
    }
}

function exitFullscreenIfActive() {
    if (isNativeFullscreen) {
        isNativeFullscreen = false;
        window.pywebview.api.toggle_fullscreen();
        onExitFullscreen();                            // Esc 退出原生全屏
        return true;
    }
    if (document.fullscreenElement) {
        document.exitFullscreen();
        onExitFullscreen();                            // Esc 退出 DOM 全屏
        return true;
    }
    return false;
}

document.getElementById('btn-fullscreen').addEventListener('click', toggleFullscreen);
