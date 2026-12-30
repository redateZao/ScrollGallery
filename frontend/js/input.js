// input.js —— 输入手势：点击翻页配置、拖拽 / 双击 / 右键、键盘分派

// ===== 鼠标点击左/右区域翻页 =====
// 区域划分以“屏幕”为基准（#viewer 可视矩形），不与任何一张图片绑定：滚到哪张图、图占多少高度都无关心。
//   上一张区 = viewer 宽的左侧 35%；下一张区 = viewer 宽的右侧 35%（图片窄于 viewer 时两侧残留区天然并入）
//   中间 30% 按纵向再拆：上方 65% 双击→全屏、下方 35% 单击→进度条（互斥，见下方逻辑）。
//   屏幕上任何位置都可触发：图片间空隙、首张之上 / 末张之下同样响应（单击落在左/右区仍会翻页）。
// 防误触：记录 mousedown 落点，click 时若与落点位移超过阈值 → 视为拖动，不翻页。
//   这也与下方已实现的“抓取拖动滚动”共用同一阈值：拖动必然位移超阈，不会与点击翻页冲突。
const CLICK_NAV_ZONE_RATIO = 0.4;  // 左/右各自触发区占图宽的比例（想调大敏感区就改大）
const CLICK_NAV_MAX_MOVE = 6;       // 按下→松开位移超过此像素当作拖动，不触发翻页
const CLICK_NAV_MIDDLE_TOP_RATIO = 0.7; // 中间区纵向拆分点：上方 65% 归双击全屏，下方 35% 归单击进度条

// ---- 点击翻页配置：左/右区各绑定 上一张/下一张/已禁用，可在快捷键面板下拉里改 ----
// 左、右互不冲突（鼠标同时只能点一处），故允许两边选成同一个动作。
// 生效态 clickCommitted 供实际点击判定；草稿态 clickDraft 供面板编辑，点「保存」才提交。
const CLICK_NAV_KEY = 'imageviewer.clickNav';
const CLICK_NAV_OPTIONS = [
    { value: 'prev', label: '上一张' },
    { value: 'next', label: '下一张' },
    { value: 'disabled', label: '已禁用' },
];
const CLICK_NAV_DEFAULT = { left: 'prev', right: 'next', dbl: 'enabled', mid: 'bar', dragLeft: 'zoom', dragRight: 'pan', rclick: 'sidebar' };

// 双击图片中间（进入/退出全屏）的两态：已启用 / 已禁用
const CLICK_NAV_DBL_OPTIONS = [
    { value: 'enabled', label: '全屏' },
    { value: 'disabled', label: '已禁用' },
];

// 单击图片下方（中间区的下半带）的两态：进度条 / 已禁用
const CLICK_NAV_MID_OPTIONS = [
    { value: 'bar', label: '进度条' },
    { value: 'disabled', label: '已禁用' },
];

// 左键按住拖拽 / 右键按住拖拽的三态：拖动（全向拖拽，横向平移大图 + 竖向滚动页面）/ 缩放 / 已禁用。
// 两行各自独立，允许选成同一个动作（左键、右键按不同按键区分手势，无需互斥）。
const CLICK_NAV_DRAGBTN_OPTIONS = [
    { value: 'pan',      label: '拖动' },
    { value: 'zoom',     label: '缩放' },
    { value: 'disabled', label: '已禁用' },
];

// 鼠标右键的两态：侧栏开关 / 已禁用。不管选哪个都不弹系统右键菜单（固定 preventDefault），
// 「已禁用」仅指不做侧栏动作。
const CLICK_NAV_RCLICK_OPTIONS = [
    { value: 'sidebar', label: '侧栏开关' },
    { value: 'disabled', label: '已禁用' },
];

function loadClickNav() {
    const cfg = { ...CLICK_NAV_DEFAULT };
    try {
        const saved = loadJSON(CLICK_NAV_KEY, null);
        if (saved && typeof saved === 'object') {
            if (CLICK_NAV_OPTIONS.some((o) => o.value === saved.left)) cfg.left = saved.left;
            if (CLICK_NAV_OPTIONS.some((o) => o.value === saved.right)) cfg.right = saved.right;
            if (CLICK_NAV_DBL_OPTIONS.some((o) => o.value === saved.dbl)) cfg.dbl = saved.dbl;
            if (CLICK_NAV_MID_OPTIONS.some((o) => o.value === saved.mid)) cfg.mid = saved.mid;
            if (CLICK_NAV_DRAGBTN_OPTIONS.some((o) => o.value === saved.dragLeft)) cfg.dragLeft = saved.dragLeft;
            if (CLICK_NAV_DRAGBTN_OPTIONS.some((o) => o.value === saved.dragRight)) cfg.dragRight = saved.dragRight;
            if (CLICK_NAV_RCLICK_OPTIONS.some((o) => o.value === saved.rclick)) cfg.rclick = saved.rclick;
        }
    } catch (e) { /* 解析失败则用默认 */ }
    return cfg;
}

function persistClickNav() {
    saveJSON(CLICK_NAV_KEY, clickCommitted);
}

let clickCommitted = loadClickNav();      // 生效态
let clickDraft = { ...clickCommitted };   // 草稿态（面板内编辑）

let clickNavDown = null; // 本次按下的视口坐标 {x, y}；仅左键记录

// ---- 长按拖拽（左键 / 右键各一次手势）：按面板「左键长按 / 右键长按」设定 = 拖动 / 缩放 / 已禁用 ----
// 手势类型由“按下的是哪个键”决定，不再依赖拖拽方向，故无需扇区判定 / 起手锁轴：
//   · 拖动(pan)：全向拖拽——水平移动平移大图（panX，仅图宽 > viewer 时有效、clampPan 夹在两边缘内），竖直移动滚动页面（scrollTop），抓图跟手；
//   · 缩放(zoom)：以实时 widthRatio 为基准、每像素 0.2% 平滑跟手，上拖放大、下拖缩小（复用 setWidthRatio 顶部锚定，画面不跳）；
//   · 已禁用(disabled)：长按拖动不做缩放 / 平移（但仍标记发生过拖拽以抑制误翻页 / 误触右键）。
// 未过 CLICK_NAV_MAX_MOVE 阈值不进入拖拽：普通点击照常走翻页；进入拖拽会置 didDragScroll（吞掉左键翻页），右键则置 didRightDrag（吞掉紧随的 contextmenu 侧栏动作）。
let dragScroll = null;      // 本次拖拽状态 {button, startX, startY, lastX, lastY, active, mode}；null 表示未按下
let didDragScroll = false;  // 本次按下发生过拖拽：左键 click 时吞掉翻页动作
let didRightDrag = false;   // 本次右键发生过拖拽：contextmenu 时吞掉侧栏开关
let zoomAnchor = null;      // 鼠标缩放锚点 {mx0(相对 viewer 左缘的按下 X), fx(图像内容比例 0=图左 1=图右)}：进入缩放手势算一次，缩放中据此钉住 panX

function onDragScrollMove(e) {
    if (!dragScroll) return;
    if (e.buttons === 0) { endDragScroll(); return; } // 自愈兜底：若 mouseup 被原生拖拽等行为吞掉，键已松开时下一次移动立即收尾
    if (!dragScroll.active) {
        const dx = e.clientX - dragScroll.startX;
        const dy = e.clientY - dragScroll.startY;
        if (Math.hypot(dx, dy) <= CLICK_NAV_MAX_MOVE) return; // 未过阈：可能还是一次点击，先不动
        dragScroll.active = true;
        didDragScroll = true;
        if (dragScroll.button === 2) didRightDrag = true;     // 右键拖拽：吞掉随后的 contextmenu 侧栏动作
        viewer.classList.add('drag-scrolling');
        pauseAutoScroll();                                   // 拖拽短暂让位播放，松手自动续播
        // 进入拖拽这帧把参考点挪到当前光标处，位移从下一帧起算，
        // 避免把激活前累积的 ≤CLICK_NAV_MAX_MOVE 位移一次性补进 lastX/lastY 差里造成起手跳动。
        dragScroll.lastX = e.clientX;
        dragScroll.lastY = e.clientY;
        // 缩放手势：记下“按下那一刻”的光标 X 对应的图像内容比例 fx，作为整段手势的不动点锚（plan/鼠标锚定缩放方案.md）。
        // mx0 取按下点 startX（非当前已移动的光标），相对 viewer 左缘，故不受 viewer 位置漂移影响。
        if (dragScroll.mode === 'zoom') {
            const rect = viewer.getBoundingClientRect();
            const V = viewer.clientWidth;
            const W0 = imageWidthPx();
            const mx0 = dragScroll.startX - rect.left;   // 按下点相对 viewer 左缘：横向不动点
            const my0 = dragScroll.startY - rect.top;    // 按下点相对 viewer 顶缘：纵向不动点偏移
            zoomAnchor = { mx0, my0, fx: (mx0 - ((V - W0) / 2 + panX)) / W0 };
        } else {
            zoomAnchor = null;
        }
        return;
    }
    if (dragScroll.mode === 'disabled') return;               // 已禁用：不做缩放 / 平移（仍抑制误触）
    const stepDx = e.clientX - dragScroll.lastX;
    const stepDy = e.clientY - dragScroll.lastY;
    dragScroll.lastX = e.clientX;
    dragScroll.lastY = e.clientY;
    if (dragScroll.mode === 'pan') {
        // 全向拖拽（抓图跟手）：水平→平移大图(panX，鼠标右移→图右移)，竖直→滚动页面(scrollTop)
        panX += stepDx;                 // clampPan 限制在 [-maxPanX, maxPanX]
        clampPan();
        viewer.scrollTop -= stepDy;     // 鼠标下移→内容下移（往上翻）；抓取语义 scrollTop 随鼠标反向
        autoScrollPos = viewer.scrollTop;   // 同步播放内部位置，避免恢复播放时跳
    } else {
        // 缩放：上拖（dy<0）放大、下拖缩小；每像素 0.2%，连乘平滑跟手
        // 鼠标缩放：把纵向锚线改到按下点（zoomAnchor.my0），光标底下的内容点不再上下漂；
        // 非鼠标缩放（键盘 / 按钮）my0 缺省 0，维持原来的顶行锚定
        setWidthRatio(Math.min(Math.max(widthRatio * (1 - stepDy * 0.002), WIDTH_RATIO_MIN), maxWidthRatio()), zoomAnchor ? zoomAnchor.my0 : 0);
        // 锚定缩放：图宽变化后反解 panX，让按下点内容比例 fx 仍落在按下时的屏幕位置 mx0
        // （图宽 ≤ 盒子时 maxPanX=0、clampPan 归 0，与“绕中心”等价，行为不变）
        if (zoomAnchor) {
            const V = viewer.clientWidth;
            const W = imageWidthPx();
            panX = zoomAnchor.mx0 - (V - W) / 2 - zoomAnchor.fx * W;
            clampPan();
        }
    }
}

function endDragScroll() {
    if (dragScroll && dragScroll.active) viewer.classList.remove('drag-scrolling');
    dragScroll = null;
    zoomAnchor = null;   // 收手势清锚点，避免下次非缩放手势误用上次的 fx
    document.removeEventListener('mousemove', onDragScrollMove);
    document.removeEventListener('mouseup', endDragScroll);
    window.removeEventListener('blur', endDragScroll);
}

function beginDragScroll(e, mode) {
    if (!viewer.classList.contains('has-images')) return; // 无图可拖：不进入拖拽
    dragScroll = {
        button: e.button,
        startX: e.clientX, startY: e.clientY,
        lastX: e.clientX, lastY: e.clientY,
        active: false, mode,     // mode: 'pan' | 'zoom' | 'disabled'（由按键对应的面板设定决定）
    };
    didDragScroll = false;
    zoomAnchor = null;           // 每次按下先清锚点，进入拖拽且为缩放时再计算
    document.addEventListener('mousemove', onDragScrollMove);
    document.addEventListener('mouseup', endDragScroll);
    window.addEventListener('blur', endDragScroll);   // 按住拖拽时窗口失焦：自动结束拖拽态
}

viewer.addEventListener('mousedown', (e) => {
    // 左键：记录按下点供 click 判定翻页，并按「左键长按」设定挂上拖拽手势
    if (e.button === 0) {
        clickNavDown = { x: e.clientX, y: e.clientY };
        // 正在输入页码时，这次按下即“点其它区域退出编辑”：失焦会提交跳转，标记吞掉紧随的 click 区域动作
        swallowPageJumpClick = pageJumpEditing;
        beginDragScroll(e, clickCommitted.dragLeft); // 不能在这里 preventDefault，否则会阻止输入框失焦提交
    } else if (e.button === 2) {
        didRightDrag = false;   // 每次右键按下先复位，供 contextmenu 判定“刚才是拖拽还是纯点击”
        beginDragScroll(e, clickCommitted.dragRight); // 右键长按拖拽手势（拖动 / 缩放 / 已禁用）
    }
});
// 拦截图片区一切原生 HTML5 拖放（如从间隙或边缘触发原生图片拖拽）：禁掉原生拖拽会话并同步结束自定义拖拽，
// 避免原生拖拽接管鼠标流导致 mouseup 丢失、松手后画面仍随鼠标缩放
viewer.addEventListener('dragstart', (e) => {
    e.preventDefault();
    endDragScroll();
});

viewer.addEventListener('click', (e) => {
    if (e.button !== 0) return;                      // 仅响应鼠标左键
    // 设置小面板弹出时：这一击仅用于收起面板（document 全局监听会自动关闭），
    // 不触发图片区左/中/右三个快捷点击动作（翻页 / 进度条）；同时清干净拖动遗留态。
    if (settingsPanel.classList.contains('open')) { didDragScroll = false; clickNavDown = null; return; }
    // 退出页码输入的那一下点击：跳转已由失焦完成，这里吞掉，避免又触发一次翻页 / 收起
    if (swallowPageJumpClick) { swallowPageJumpClick = false; return; }
    // 本次发生过抓取拖动：即使命回原点附近也吞掉，避免被当成点击而误翻页
    if (didDragScroll) { didDragScroll = false; clickNavDown = null; return; } // 本次发生过拖拽：吞掉点击
    if (clickNavDown) {
        const dx = e.clientX - clickNavDown.x;
        const dy = e.clientY - clickNavDown.y;
        clickNavDown = null;
        if (Math.hypot(dx, dy) > CLICK_NAV_MAX_MOVE) return; // 位移过大→拖动，不翻页
    }
    // 区域以屏幕（viewer 可视矩形）为基准划分，不与具体图片绑定：滚到哪张图都能触发
    const x = e.clientX, y = e.clientY;
    const r = viewer.getBoundingClientRect();
    // 命中左/右区 → 按配置分派动作；「禁用」或中间区都无翻页动作
    const action = (x <= r.left + r.width * CLICK_NAV_ZONE_RATIO) ? clickCommitted.left
                 : (x >= r.right - r.width * CLICK_NAV_ZONE_RATIO) ? clickCommitted.right
                 : null;
    if (action === 'prev') goPrev();
    else if (action === 'next') goNext();
    // 中间区（左右之外）：已弹出→单击顶部或底部都收起（顶部=全屏区，需求④）；
    //   未弹出→仅单击底部 35% 才弹出，顶部留给双击全屏
    else if (pageJump.classList.contains('show')) closePageJump();
    else if (y >= r.top + r.height * CLICK_NAV_MIDDLE_TOP_RATIO && clickCommitted.mid === 'bar'
             && viewer.classList.contains('has-images')) openPageJump(); // 空态（无图片）不弹进度条
});

// ===== 鼠标双击图片中间上方区：进入/退出全屏 =====
// 区域同样以屏幕（viewer 可视矩形）为基准：中间 30% 宽的上方 65%；仅当面板「鼠标双击图片中间」= 全屏时生效。
viewer.addEventListener('dblclick', (e) => {
    if (e.button !== 0) return;                        // 仅响应鼠标左键
    if (clickCommitted.dbl !== 'enabled') return;      // 已禁用：双击无动作
    if (!viewer.classList.contains('has-images')) return; // 空态（无图片）：不触发全屏
    const r = viewer.getBoundingClientRect();
    const x = e.clientX, y = e.clientY;
    const inLeft = x <= r.left + r.width * CLICK_NAV_ZONE_RATIO;
    const inRight = x >= r.right - r.width * CLICK_NAV_ZONE_RATIO;
    if (inLeft || inRight) return;                     // 只认中间区，左右区留给单击翻页
    if (y >= r.top + r.height * CLICK_NAV_MIDDLE_TOP_RATIO) return; // 落在下方 35%（进度条区）：双击无动作
    toggleFullscreen();                                // 上方 65%：双击进入/退出全屏
});

// ===== 鼠标右键：开关侧栏（可在面板改为“已禁用”）=====
// 不论设定为何，都固定拦截浏览器 / WebView 的默认右键小菜单；「已禁用」只是不做侧栏动作。
// 绑在 #app（同时涵盖 #viewer 与 #sidebar）：两侧区域右键都能开关侧栏，不再只在图片区生效。
// 与左键交互无冲突：mousedown / click / dblclick 都仅响应 e.button === 0，右键不会误触翻页与拖动。
app.addEventListener('contextmenu', (e) => {
    e.preventDefault();   // 不弹默认菜单（与设定无关，始终屏蔽）
    // 快捷键面板（模态）打开时：仅屏蔽菜单，不改侧栏，避免正在改键 / 改鼠标设定时误触
    if (shortcutOverlay.classList.contains('open')) return;
    // 刚完成一次右键拖拽：这次 contextmenu 是拖拽副产物，吞掉侧栏开关（didRightDrag 留待下次右键按下复位）
    if (didRightDrag) return;
    if (clickCommitted.rclick === 'sidebar') toggleSidebar();   // 已禁用：右键无动作
});

// ===== 键盘绑定（单键：keydown 时用 keyToken(e) 求令牌后查表触发） =====
const KEY_SCROLL_STEP = 30; // ↑↓ 微调步长（像素）

// 键盘 next/prev 的长按连发：不进 REPEATABLE（屏蔽 OS 系统键重复、避免连翻失控），
// 改用自定节奏的 startHoldRepeat（与工具栏按钮同款）。id → 停止函数。
const HOLD_REPEATABLE = new Set(['next', 'prev']);
const holdStopById = {};

document.addEventListener('keydown', (e) => {
    // 1) 改键编辑态：按下即录入（单键定稿），仅"保存"后才真正生效
    if (editingId !== null) { handleEditKey(e); return; }

    // 2) 面板打开但未编辑：Esc 关闭面板，其余按键一律拦截，避免误触发背后功能
    if (shortcutOverlay.classList.contains('open')) {
        e.preventDefault();
        if (e.key === 'Escape') closeShortcutPanel();
        return;
    }

    // 2.5) Esc 退出全屏（原生全屏模式下无浏览器自动处理，需手动退出）
    if (e.key === 'Escape' && exitFullscreenIfActive()) return;

    // 3) 普通浏览：焦点在滑块等输入控件时，按键留给控件自身
    if (e.target.tagName === 'INPUT') return;

    const id = codeToId.get(keyToken(e));
    if (!id || !ACTION_HANDLERS[id]) return;

    // next / prev：走自定节奏的长按连发（首次按下起手、松手在 keyup 停；屏蔽 OS 重复键）
    if (HOLD_REPEATABLE.has(id)) {
        e.preventDefault();
        if (e.repeat) return;                       // 重复交给定时器驱动
        if (!holdStopById[id])                      // 已在手则不叠加
            holdStopById[id] = startHoldRepeat(() => ACTION_HANDLERS[id](false));
        return;
    }

    // toggle 类动作长按只触发一次；滚动类允许长按连续触发
    if (e.repeat && !REPEATABLE_ACTIONS.has(id)) return;

    e.preventDefault();
    // 传 e.repeat：长按重复时 zoom 走小步长（isHold），首次按下为 false 走满步；其余动作忽略此参
    ACTION_HANDLERS[id](e.repeat);
});

// 松手 / 窗口失焦 → 停掉对应动作的长按连发
document.addEventListener('keyup', (e) => {
    const id = codeToId.get(keyToken(e));
    if (id && holdStopById[id]) { holdStopById[id](); delete holdStopById[id]; }
});
window.addEventListener('blur', () => {
    for (const id of Object.keys(holdStopById)) { holdStopById[id](); delete holdStopById[id]; }
});
