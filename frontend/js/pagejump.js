// pagejump.js —— 进度条弹窗：跳页 / 拖动 / 手动输入 / 随主视图滚动跟随

// ===== 进度条弹窗：单击图片中间下方区弹出，接线跳页 / 拖动 / 手动输入 =====
// 触发区（中间下方 35%）与全屏区（中间上方 65%）纵向互斥，单击 / 双击各落各区，无时间歧义。
// 接线要点：
//   ① 点数字按钮进入输入态，失焦（点其它区域）才跳转，不即时跳；
//   ② 只点左右箭头翻范围不跳转，拖动滑块才跳；
//   ③ 弹出期间随主视图滚动实时跟随（页码 / 区间 / 滑块都对齐现实）；
//   ④ 收起方式：再单击底部区、单击顶部全屏区、打开设置按钮。
const pageJump = document.getElementById('page-jump');
const pageJumpCurrent = document.getElementById('page-jump-current');
const pageJumpInput = document.getElementById('page-jump-input');
const pageJumpMin = pageJump.querySelector('.page-jump-min');
const pageJumpMax = pageJump.querySelector('.page-jump-max');
const pageJumpTrack = pageJump.querySelector('.page-jump-track');
const pageJumpThumb = pageJump.querySelector('.page-jump-thumb');
const pageJumpTotal = document.getElementById('page-jump-total');
const pageJumpTicks = pageJump.querySelector('.page-jump-ticks');
const pageJumpArrowLeft = document.getElementById('page-jump-arrow-left');
const pageJumpArrowRight = document.getElementById('page-jump-arrow-right');
const PAGE_JUMP_WINDOW_SIZE = 30;   // 进度条一屏最多容纳的页数
let pageJumpWindow = 0;             // 当前显示的页区间序号（0 起）
let pageJumpEditing = false;        // 数字按钮处于输入态
let pageJumpDragging = false;       // 正在拖动滑块
let swallowPageJumpClick = false;   // 退出输入的那一下 viewer 点击：吞掉其区域动作

// 让进度条水平中心始终对齐「预览区(#viewer) 中心」：图片放大到超出盒子宽并左右平移时，
// 图片的真实显示中心会随 --pan-x 漂移（甚至漂进侧栏），若进度条跟随它就会乱跑；
// 进度条本应固定在预览区中央，故这里以 viewer 矩形中心定位（图宽 ≤ 盒子时二者重合，行为与旧版一致）。
function centerPageJumpOnImage() {
    const r = viewer.getBoundingClientRect();
    pageJump.style.left = (r.left + r.width / 2) + 'px';
}

// 读当前总页数与页码（1 起）；空目录时按 1 页占位。
function currentPageJumpInfo() {
    const imgs = getImageElements();
    const total = imgs.length || 1;
    const cur = imgs.length ? currentImageIndex(imgs) + 1 : 1;
    return { total, cur };
}

// 由 pageJumpWindow 求本区间的起止页 / 页数 / 区间上限（并夹在合法范围内）
function pageJumpWindowBounds(total) {
    const size = PAGE_JUMP_WINDOW_SIZE;
    const maxWindow = Math.max(0, Math.ceil(total / size) - 1);
    const w = Math.min(Math.max(pageJumpWindow, 0), maxWindow);
    const start = w * size + 1;
    const end = Math.min(start + size - 1, total);
    return { w, start, end, count: end - start + 1, maxWindow };
}

// 进度条跳转令牌：预加载 await 期间若又发起新跳转（拖动轨道连续跳），只认最新那次，
// 避免旧的过期跳转在新跳转之后才加载完、把画面又滚回旧目标。
let pageJumpSeq = 0;

// 跳到指定页（1 起）：越界自动夹到 [1, 总数]（<1→首页，>共→末页），复用翻页同款定位。
// 与侧栏跳转同理：目标图若尚未下载（懒加载、从没进过视口）则先预加载再滚，否则滚过去会空一帧闪烁；
// 已缓存的近跳不额外等待，保持即时。
async function jumpToPage(page) {
    const imgs = getImageElements();
    if (!imgs.length) return;
    const idx = Math.min(Math.max(Math.round(page), 1), imgs.length) - 1;
    const target = imgs[idx];
    pauseAutoScroll();                 // 跳转短暂让位播放，停手后从新图顶部自动续播
    const seq = ++pageJumpSeq;
    await ensureLoadedThenScroll(target, () => seq !== pageJumpSeq);
}

// 按当前区间渲染：两端数字=本区间首/末页，刻度数=本区间页数，
// 滑块=当前页在本区间内的比例位置，箭头=到首/末区间时置灰禁用。
function renderPageJump() {
    const { total, cur } = currentPageJumpInfo();
    const b = pageJumpWindowBounds(total);
    pageJumpWindow = b.w;

    pageJumpTotal.textContent = total;
    pageJumpCurrent.textContent = cur;
    pageJumpMin.textContent = b.start;
    pageJumpMax.textContent = b.end;
    pageJumpTicks.style.setProperty('--tick-intervals', Math.max(1, b.count - 1));

    // 滑块位置：当前页落在本区间内按比例放；落在区间外则贴最近一端
    let pos;
    if (cur < b.start) pos = 0;
    else if (cur > b.end) pos = 100;
    else pos = b.count > 1 ? ((cur - b.start) / (b.count - 1)) * 100 : 0;
    pageJumpThumb.style.left = pos + '%';

    // 箭头禁用态：第一区间禁左、最后区间禁右
    pageJumpArrowLeft.disabled = b.w <= 0;
    pageJumpArrowRight.disabled = b.w >= b.maxWindow;
}

// 弹出期间随主视图滚动跟随：区间自动切到当前页所在段，页码 / 滑块 / 位置一并对齐现实
function refreshPageJumpFollow() {
    const { cur } = currentPageJumpInfo();
    pageJumpWindow = Math.floor((cur - 1) / PAGE_JUMP_WINDOW_SIZE);
    renderPageJump();
    centerPageJumpOnImage();
}

function openPageJump() {
    exitPageJumpEdit(false);
    refreshPageJumpFollow();   // 打开即定位到当前页所在区间
    pageJump.classList.add('show');
}

function closePageJump() {
    exitPageJumpEdit(false);
    pageJump.classList.remove('show');
}

// ---- 数字按钮：点击进入输入态，失焦 / 回车才跳转（点其它区域即退出编辑并跳）----
function enterPageJumpEdit() {
    if (pageJumpEditing) return;
    pageJumpEditing = true;
    pageJumpInput.value = String(pageJumpCurrent.textContent);
    pageJumpCurrent.style.display = 'none';
    pageJumpInput.style.display = 'inline-block';
    pageJumpInput.focus();
    pageJumpInput.select();
}

function exitPageJumpEdit(commit) {
    if (!pageJumpEditing) return;
    const txt = pageJumpInput.value.trim();
    pageJumpEditing = false;
    pageJumpInput.style.display = 'none';
    pageJumpCurrent.style.display = '';
    if (commit) {
        const n = parseInt(txt, 10);
        if (!Number.isNaN(n)) jumpToPage(n);   // 越界夹取；非法输入不跳
    }
}

pageJumpCurrent.addEventListener('click', (e) => {
    e.stopPropagation();
    enterPageJumpEdit();
});
pageJumpInput.addEventListener('blur', () => exitPageJumpEdit(true));  // 点其它区域失焦 → 退出编辑并跳转
pageJumpInput.addEventListener('keydown', (e) => {
    e.stopPropagation();                       // 输入数字/回车/空格不要被全局快捷键抢走
    if (e.key === 'Enter') { e.preventDefault(); exitPageJumpEdit(true); }
    else if (e.key === 'Escape') { e.preventDefault(); exitPageJumpEdit(false); } // Esc 取消本次输入，不跳
});

// ---- 拖动滑块：按刻度逐页吸附（一跳一跳），拖动时图片实时跟随跳转；点轨道任意处也直接跳到对应页 ----
let dragTrackRect = null, dragStart = 1, dragCount = 1, dragPage = 1;

// 由轨道内某横向位置求对应页（落在 [start,end] 内，吸附到整页）
function pageAtTrackX(clientX, rect, start, count) {
    let p = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
    p = Math.min(Math.max(p, 0), 1);
    return start + Math.round(p * (count - 1));
}

// 把滑块回写到某页对应的刻度位置（拖动时不走平滑过渡，随刻度一跳一跳）
function snapThumbToPage(page) {
    const pct = dragCount > 1 ? ((page - dragStart) / (dragCount - 1)) * 100 : 0;
    pageJumpThumb.style.transition = 'none';     // 关掉可能的平滑动画，保证是“跳”而不是“滑”
    pageJumpThumb.style.left = pct + '%';
}

function onThumbDragMove(e) {
    if (!pageJumpDragging) return;
    const page = pageAtTrackX(e.clientX, dragTrackRect, dragStart, dragCount); // 吸附到整页
    if (page === dragPage) return;                 // 仍在同一刻度内：不动、不重复跳
    dragPage = page;
    snapThumbToPage(page);
    pageJumpCurrent.textContent = page;          // 拖动时“第 xx 页”随目标页实时更新（拖拽期间跳过了自动跟随刷新，这里手动同步）
    jumpToPage(page);                             // 拖动即时跳转图片（高速跳转会有轻微闪烁，符合预期）
}

function endThumbDrag() {
    if (!pageJumpDragging) return;
    pageJumpDragging = false;
    document.removeEventListener('mousemove', onThumbDragMove);
    document.removeEventListener('mouseup', endThumbDrag);
    window.removeEventListener('blur', endThumbDrag);
}

// 按下轨道任意处即进入拖动（与原生 <input type=range> 行为一致：支持点击、拖动、点击后不松手继续拖）：
//   · 按滑块本身：以其当前刻度为起点，不产生初始跳转，直接跟手；
//   · 按轨道空白 / 刻度：落点先即时吸附跳转，随后不松手继续拖也照样跟手。
pageJumpTrack.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();                        // 防选中文字 / 起漂
    const b = pageJumpWindowBounds(currentPageJumpInfo().total);
    dragTrackRect = pageJumpTrack.getBoundingClientRect();
    dragStart = b.start;
    dragCount = b.count;
    if (pageJumpThumb.contains(e.target)) {
        // 按在滑块上：反推其当前页为起点，未真正拖动就松手等价无变化
        const pct = parseFloat(pageJumpThumb.style.left) || 0;
        dragPage = dragStart + Math.round((pct / 100) * (dragCount - 1));
    } else {
        // 按在轨道空白 / 刻度：落点即时跳转，再进入拖动
        dragPage = pageAtTrackX(e.clientX, dragTrackRect, dragStart, dragCount);
        snapThumbToPage(dragPage);
        pageJumpCurrent.textContent = dragPage;
        jumpToPage(dragPage);
    }
    pageJumpDragging = true;
    document.addEventListener('mousemove', onThumbDragMove);
    document.addEventListener('mouseup', endThumbDrag);
    window.addEventListener('blur', endThumbDrag);   // 按住时窗口失焦：收尾防拖动残留
});

// ---- 左右箭头：仅翻动进度条显示的页区间，不触发跳转（需求②）----
pageJumpArrowLeft.addEventListener('click', (e) => {
    e.stopPropagation();
    if (pageJumpWindow > 0) { pageJumpWindow--; renderPageJump(); }
});
pageJumpArrowRight.addEventListener('click', (e) => {
    e.stopPropagation();
    const { maxWindow } = pageJumpWindowBounds(currentPageJumpInfo().total);
    if (pageJumpWindow < maxWindow) { pageJumpWindow++; renderPageJump(); }
});
