// viewer.js —— 预览区核心：侧栏开关、图片条渲染与跳转、页码、悬浮滚动条、缩放平移、翻页

// ===== 侧栏展开/收缩 =====
// 图标切换由 CSS 兄弟选择器完成，JS 只负责切换状态
const sidebar = document.getElementById('sidebar');
const toggleBtn = document.getElementById('sidebar-toggle');

function toggleSidebar() {
    sidebar.classList.toggle('collapsed');
}

toggleBtn.addEventListener('click', toggleSidebar);

// ===== 图片列表加载与排版 =====
// 损坏图片占位图：frontend/damage_card.svg（4:3 纯黑底 + 内嵌 damage.png 图标 + 提示文字，按原比例渲染不拉伸）。
// 仍是图片条内普通 <img>，页码统计、跳页、翻页与缩放锚点全部按原索引工作。
const BROKEN_PLACEHOLDER_SRC = 'damage_card.svg';
const app = document.getElementById('app');
const viewer = document.getElementById('viewer');
const emptyHint = document.getElementById('empty-hint');
const emptyImage = document.getElementById('empty-image');

function renderImageStrip(items) {
    // 原地复用节点，不「删旧条插新条」：Chromium 在滚动容器内容整体替换时会把新条全部
    // 懒加载图判入加载队列，导致整夹原图全量下载（见 doc/plan/性能审计与优化方案.md §2.1）；
    // 复用旧节点仅换 src 可完全避开该触发条件（同文档 §4.2，E5/E7/E8/E9 实测验证）。
    let strip = viewer.querySelector('#image-strip');
    if (!strip) {
        strip = document.createElement('div');
        strip.id = 'image-strip';
        viewer.appendChild(strip);
    }

    const imgs = [...strip.querySelectorAll('img')];
    items.forEach((item, i) => {
        let img = imgs[i];
        if (!img) {
            img = document.createElement('img');
            img.loading = 'lazy'; // 浏览器原生懒加载
            img.draggable = false; // 禁原生“拖图片”，左键拖拽按设定执行拖动或缩放（配合 CSS user-drag:none）
            img.dataset.fallback = '';   // 运行时解码失败兜底占位标记
            // 头正常但内容截断/解码失败：原位换成损坏占位（4:3），页码与滚动位置不塌不乱
            img.addEventListener('error', () => {
                if (img.dataset.broken === '1' || img.dataset.fallback === '1') return;   // 已是占位：防异常重入
                img.dataset.fallback = '1';
                img.src = BROKEN_PLACEHOLDER_SRC;
                img.alt = '';
                img.style.aspectRatio = '4 / 3';
            });
            strip.appendChild(img);
        }
        // 名字与 URL 都相同（必为同目录同文件）时复用节点；跨目录同名文件 URL 不同必须换 src。
        // 运行时失败已兜底占位的同一张图保持占位（不重复重拉坏图闪裂图）；换项或后端 broken 标记变化则重设 src。
        const brokenFlag = item.broken ? '1' : '0';
        const sameItem = img.dataset.name === item.name && img.dataset.url === item.url;
        if (sameItem && img.dataset.fallback === '1' && !item.broken) {
            img.style.aspectRatio = '4 / 3';
            return;
        }
        if (!sameItem || img.dataset.broken !== brokenFlag) {
            img.loading = 'lazy';  // 复位：旧节点可能被跳转标记过 eager，换内容后恢复懒加载
            img.src = item.broken ? BROKEN_PLACEHOLDER_SRC : item.url;
            img.alt = item.broken ? '' : item.name;
            img.dataset.name = item.name;
            img.dataset.url = item.url;
            img.dataset.broken = brokenFlag;
            img.dataset.fallback = '';
        }
        // 宽高比始终同步：预设后未解码时高度也正确，滚动定位与缩放锚定不漂移（损坏占位统一 4:3）
        img.style.aspectRatio = brokenFlag === '1' ? '4 / 3' : `${item.width} / ${item.height}`;
    });
    for (let i = items.length; i < imgs.length; i++) imgs[i].remove(); // 新目录图更少：删尾部多余节点

    emptyHint.style.display = 'none';
    if (emptyImage) emptyImage.style.display = 'none';   // 空态提示图与文字同进同退
    viewer.classList.add('has-images');
    syncScrollUi();
}

// 单击侧栏缩略图时由 sidebar.js 调用：加载该目录图片并跳到指定图片顶部。
// 同目录点击：不彻底停播——跳转后走“暂停-自动恢复”机制（与翻页同款），
//   短暂静置后从新图片顶部继续播放；跨目录：视为内容重置，维持原样彻底停止。
let currentDirPath = null; // 主区当前展示的目录（由缩略图点击写入）

// 侧栏跳转令牌（与 pageJumpSeq 同理）：await（API/预加载）期间若又发起新跳转，只认最新那次，
// 避免旧的过期跳转在新跳转落定后才完成、把画面又滚回旧目标（含跨目录连点交错）。
let openSeq = 0;

// 预加载单张图：把目标图字节先拉进浏览器缓存，之后图片条里同 src 的 <img> 会立即 complete。
// 目的：跳转前目标图尚未下载（跨目录、或同目录跳到从未进过视口的远处懒加载图）时，
// 换内容后立刻滚过去会空一帧（闪烁）；预加载让旧内容一直显示到目标就绪，替换瞬间直接画出、不闪。
// 已缓存的近处跳转几乎瞬时 resolve，不额外等待；加载失败(onerror)也 resolve，绝不卡在旧内容上。
function preloadImage(url) {
    return new Promise((resolve) => {
        const im = new Image();
        // 游离 new Image() 默认低优先级，曾排在缩略图队列后被“饿死”；目标图是用户正要看的，提为高优先级
        im.fetchPriority = 'high';
        im.loading = 'eager';
        im.onload = () => resolve();
        im.onerror = () => resolve();
        im.src = url;
    });
}

async function openImagesAt(dirPath, imageName) {
    const seq = ++openSeq;
    if (dirPath === currentDirPath) {
        pauseAutoScroll();   // 同目录：短暂让位，跳转落定后自动续播（未播放时空转）
        // 快速路径：复用现有图片条，不调 API、不预加载、不重建
        //（重建会触发整夹下载，见 doc/plan/性能审计与优化方案.md §2.1）。
        // 目标已加载时 find+滚动+UI 刷新实测 ~1ms，完整流程 ~94ms（同文档 §4.1）。
        const target = getImageElements().find((el) => el.dataset.name === imageName);
        if (target) {
            await ensureLoadedThenScroll(target, () => seq !== openSeq);
            return;
        }
        // 目标不在当前条里（磁盘上文件被删/改名）：落入下方完整流程重查清单
    } else {
        stopAutoScroll();    // 跨目录：内容重置，彻底停止播放
    }
    const items = await MockAPI.listImages(dirPath);
    if (seq !== openSeq) return;   // 期间已发起更新的跳转（跨目录连点交错）：丢弃
    if (!items.length) return;

    // 先把「要点开的那张」预加载好再换内容：跨目录 / 同目录远跳都不再闪（目标已在缓存）。
    const targetItem = items.find((x) => x.name === imageName);
    if (targetItem && !targetItem.broken) await preloadImage(targetItem.url);   // 损坏占位为内联图，无需预加载
    if (seq !== openSeq) return;

    renderImageStrip(items);
    currentDirPath = dirPath;

    const target = getImageElements().find((el) => el.dataset.name === imageName);
    if (target) scrollImageToTop(target);   // 宽高比已预设，读布局即得正确位置，瞬移对齐视口顶部
    syncScrollUi();
}

// ===== 页码指示（预览区右上角，悬浮于图片上方） =====
// 当前位置 = 顶部已越过视口中心水平线的图片张数。
// 例：a b c…，b 的头未越过中心线→只有 a 越过→显示 1/N；
//     b 越过而 c 未越过→显示 2/N，以此类推。
const pageIndicator = document.getElementById('page-indicator');

function updatePageIndicator() {
    const imgs = getImageElements();
    if (!imgs.length || app.classList.contains('hide-extra-ui')) {
        pageIndicator.style.display = 'none';
        return;
    }
    const viewerRect = viewer.getBoundingClientRect();
    const centerY = viewerRect.top + viewerRect.height * 0.25;
    let current = 0;
    for (const img of imgs) {
        if (img.getBoundingClientRect().top < centerY) current++;
    }
    if (current < 1) current = 1;               // 首张头尚未越过中心线时仍算第 1 张
    if (current > imgs.length) current = imgs.length;
    pageIndicator.textContent = `${current}/${imgs.length}`;
    pageIndicator.style.display = 'block';
}

// 滚动时实时更新：rAF 节流，避免每个滚动像素都全量测量各图位置
let pageIndicatorRaf = null;
viewer.addEventListener('scroll', () => {
    if (pageIndicatorRaf !== null) return;
    pageIndicatorRaf = requestAnimationFrame(() => {
        pageIndicatorRaf = null;
        syncScrollUi();
    });
}, { passive: true });

// ===== 悬浮滚动条（覆盖在图片右缘之上，不占用布局宽度）=====
// 原生 ::-webkit-scrollbar 会预留宽度（即图片放到最大时右侧的黑边），无法浮动。
// 做法：隐藏 viewer 原生滚动条（仍保留 overflow-y 滚动能力），用一个绝对定位的自定义条覆盖。
const vScrollbar = document.getElementById('vscrollbar');
const vThumb = vScrollbar.querySelector('.thumb');

function updateVScrollbar() {
    const { scrollTop, scrollHeight, clientHeight } = viewer;
    const overflow = scrollHeight - clientHeight;
    if (overflow <= 1) {                       // 内容未超出：无需滚动条，隐藏
        vScrollbar.classList.remove('active');
        return;
    }
    vScrollbar.classList.add('active');
    const trackH = vScrollbar.clientHeight;    // 轨道高（= viewer 可视高）
    const thumbH = Math.max(40, trackH * (clientHeight / scrollHeight)); // 最小保底 40px：超长目录滑块不至于过短难点
    const maxTop = trackH - thumbH;
    vThumb.style.height = `${thumbH}px`;
    vThumb.style.top = `${(scrollTop / overflow) * maxTop}px`;
}

// 统一刷新与滚动/布局相关的悬浮 UI（页码 + 悬浮滚动条）
function syncScrollUi() {
    updatePageIndicator();
    updateVScrollbar();
    // 进度条弹出时随滚动 / 布局变化实时跟随现实（拖动滑块、输入页码期间不干预，避免打架）
    if (pageJump && pageJump.classList.contains('show')
        && !pageJumpDragging && !pageJumpEditing) {
        refreshPageJumpFollow();
    }
}

// 拖动滑块：直接映射到 viewer.scrollTop（scrollTop 变动会触发 scroll 事件回报位置）
let vsbDragging = false;
let vsbStartY = 0;
let vsbStartScroll = 0;

function onVThumbDrag(e) {
    if (!vsbDragging) return;
    const trackH = vScrollbar.clientHeight;
    const maxTop = trackH - vThumb.offsetHeight;
    const overflow = viewer.scrollHeight - viewer.clientHeight;
    if (maxTop <= 0) return;
    viewer.scrollTop = vsbStartScroll + ((e.clientY - vsbStartY) / maxTop) * overflow;
}

function endVThumbDrag() {
    vsbDragging = false;
    vScrollbar.classList.remove('dragging');
    document.removeEventListener('mousemove', onVThumbDrag);
    document.removeEventListener('mouseup', endVThumbDrag);
    window.removeEventListener('blur', endVThumbDrag);
}

vThumb.addEventListener('mousedown', (e) => {
    e.preventDefault();                        // 防拖动时选中图片/起漂
    vsbDragging = true;
    vScrollbar.classList.add('dragging');
    vsbStartY = e.clientY;
    vsbStartScroll = viewer.scrollTop;
    document.addEventListener('mousemove', onVThumbDrag);
    document.addEventListener('mouseup', endVThumbDrag);
    window.addEventListener('blur', endVThumbDrag);   // 按住时窗口失焦也要收尾
});

// ===== 缩放功能 =====
const WIDTH_RATIO_DEFAULT = 3 / 7; // 默认：app 宽度的 3/7
const WIDTH_RATIO_MIN = 1 / 7;     // 最小：app 宽度的 1/7
const ZOOM_STEP = 1.05;             // 点按 / 鼠标点击的缩放倍率
const ZOOM_STEP_HOLD = 1.015;       // 键盘长按连续缩放的倍率（比点按更细，避免快速冲过头）
const ZOOM_MAX_MULT = 8;          // 放大上限：最多到 viewer 盒子宽的 8 倍（超宽部分靠横向平移查看）

let widthRatio = WIDTH_RATIO_DEFAULT;
let lastImageWidthPx = 0;           // 上一次生效的像素图宽：用于窗口/全屏 resize 改变 vw 图宽时按比例补偿 scrollTop
let panX = 0;                       // 当前横向位移(px)：与 widthRatio 一样仅会话内、不持久化

// 最大：图片可放大到 viewer 宽的 ZOOM_MAX_MULT 倍（clientWidth 不含滚动条）
function maxWidthRatio() {
    return viewer.clientWidth / window.innerWidth * ZOOM_MAX_MULT;
}

function applyImageWidth() {
    document.documentElement.style.setProperty('--image-width', `${widthRatio * 100}vw`);
}

// ---- 横向平移：图片放大到超出 viewer 宽时，用 --pan-x 平移 #image-strip 看被裁到两侧的像素 ----
function imageWidthPx() { return widthRatio * window.innerWidth; }                     // 单图当前像素宽
function maxPanX() { return Math.max(0, (imageWidthPx() - viewer.clientWidth) / 2); }   // 可平移半幅（居中左右各半）
function applyPan() {
    document.documentElement.style.setProperty('--pan-x', `${panX}px`);
}
function clampPan() {                            // 越界夹取并写回 CSS 变量（缩回 ≤ 盒子宽时自动归 0）
    const m = maxPanX();
    panX = Math.min(Math.max(panX, -m), m);
    applyPan();
}

// 记录锁定的内容点落在哪张图片的什么相对位置（0=图顶，1=图底）。
// my0：锚线相对视口顶部的偏移(px)。缺省 0 = 锁定在视口顶行（键盘 / 缩放按钮）；
// 鼠标拖拽缩放传入按下点的偏移，使光标底下那个内容点缩放后仍停在原地（消除纵向漂移）。
function captureAnchor(my0 = 0) {
    const viewerTop = viewer.getBoundingClientRect().top;
    const line = viewerTop + my0;
    for (const img of viewer.querySelectorAll('#image-strip img')) {
        const rect = img.getBoundingClientRect();
        if (rect.height > 0 && rect.bottom > line) {
            return { img, ratio: (line - rect.top) / rect.height, my0 };
        }
    }
    return null;
}

// 缩放后把锁定的内容点移回原来的屏幕位置（视口顶 + my0）。读 getBoundingClientRect 会强制同步重排，
// 随后立即修正 scrollTop，全部在同一帧内完成，肉眼看不到跳动
function restoreAnchor(anchor) {
    if (!anchor || !anchor.img.isConnected) return;
    const viewerTop = viewer.getBoundingClientRect().top;
    const rect = anchor.img.getBoundingClientRect();
    const line = viewerTop + (anchor.my0 || 0);
    viewer.scrollTop += (rect.top + anchor.ratio * rect.height) - line;
}

// anchorMy0：纵向锚线相对视口顶的偏移，透传给 captureAnchor/restoreAnchor；缺省 0 即顶行锚定
function setWidthRatio(next, anchorMy0 = 0) {
    const anchor = captureAnchor(anchorMy0);
    widthRatio = next;
    applyImageWidth();
    restoreAnchor(anchor);
    lastImageWidthPx = imageWidthPx();  // 手动缩放已自行锚定，同步记录值防止 ResizeObserver 重复补偿
    clampPan();               // 宽度变了→可平移范围变了→重新夹取（缩回 ≤ 盒子宽时归 0）
    autoScrollPos = viewer.scrollTop; // 缩放/侧栏联动改变滚动位置后，同步播放的内部位置
    syncScrollUi();           // 图片高度变化致各图顶部位置改变，重算页码/悬浮条
}

// 非拖拽缩放（键盘 / 工具栏 +/- 按钮）统一以 main 盒子中心为不动点：
// 盒子中心处的图像内容点缩放前后保持不动——横向随图宽等比移动 panX，纵向锚在盒子垂直中线。
function setWidthRatioCentered(next) {
    const V = viewer.clientWidth;
    const my0 = viewer.clientHeight / 2;   // 盒子垂直中线相对 viewer 顶缘
    const W0 = imageWidthPx();
    const fx = (V / 2 - ((V - W0) / 2 + panX)) / W0;   // 盒子水平中心当前对应的图像内容比例
    setWidthRatio(next, my0);
    const W = imageWidthPx();
    panX = V / 2 - (V - W) / 2 - fx * W;               // 让该比例点回到盒子水平中心
    clampPan();
}

function zoom(direction, isHold = false) {
    // 长按连发（isHold=true）用更小步长细调；点按 / 鼠标点击用满步长
    const step = isHold ? ZOOM_STEP_HOLD : ZOOM_STEP;
    const next = direction > 0 ? widthRatio * step : widthRatio / step;
    // 键盘 / 按钮缩放没有鼠标位置可依，统一以盒子中心为不动点
    setWidthRatioCentered(Math.min(Math.max(next, WIDTH_RATIO_MIN), maxWidthRatio()));
}

// 鼠标长按连续缩放（无系统自动重复，用定时器模拟键盘手感）：
// 按下即刻先走一个满步（等价一次单击）；停顿 MOUSE_HOLD_DELAY 后
// 以 ZOOM_STEP_HOLD 小步连发；松开、移出按钮或窗口失焦即停。
const MOUSE_HOLD_DELAY = 500;    // 起步延迟(ms)：按下到开始连发之间，对齐键盘 e.repeat 的起步停顿
const MOUSE_HOLD_INTERVAL = 50;  // 连发间隔(ms)：起步后每 50ms 走一小步

function bindZoomHold(btn, direction) {
    let delayTimer = null;   // 起步延迟计时器
    let repeatTimer = null;  // 连发定时器
    const stop = () => {
        clearTimeout(delayTimer);
        clearInterval(repeatTimer);
        delayTimer = repeatTimer = null;
    };
    btn.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;  // 仅左键
        e.preventDefault();          // 防选中/防系统默认拖选
        zoom(direction);             // 按下即刻走满步，与单击一致
        delayTimer = setTimeout(() => {
            repeatTimer = setInterval(() => zoom(direction, true), MOUSE_HOLD_INTERVAL);
        }, MOUSE_HOLD_DELAY);
    });
    // 松开、移出按钮、窗口失焦都要停：避免“按住后松手在别处”导致停不下来
    btn.addEventListener('mouseup', stop);
    btn.addEventListener('mouseleave', stop);
    window.addEventListener('blur', stop);
}

bindZoomHold(document.getElementById('btn-zoom-in'), 1);
bindZoomHold(document.getElementById('btn-zoom-out'), -1);

// 窗口 resize 或侧栏收放导致 viewer 变窄时，自动收回到不超出 viewer
new ResizeObserver(() => {
    const max = maxWidthRatio();
    if (widthRatio > max) {
        setWidthRatio(max);   // 内部已按锚点恢复并更新 lastImageWidthPx，下方不会再重复补偿
    }
    // 图宽按 vw 设定：窗口拖拽/进出全屏改变 innerWidth 时，每张图高度与图宽同比例缩放，
    // scrollTop 若保持旧像素值就会偏移画面。按比例补偿 scrollTop（动态扣除图片条顶部内边距，当前为 0），
    // 各步中间尺寸的比例乘法可连乘叠加，多次 resize 后仍精确对应总缩放比、无累积漂移。
    const curW = imageWidthPx();
    if (lastImageWidthPx > 0 && Math.abs(curW - lastImageWidthPx) > 0.5) {
        const k = curW / lastImageWidthPx;
        const strip = viewer.querySelector('#image-strip');
        const padTop = strip ? (parseFloat(getComputedStyle(strip).paddingTop) || 0) : 0;
        viewer.scrollTop = (viewer.scrollTop - padTop) * k + padTop;
        autoScrollPos = viewer.scrollTop;   // 播放中同步内部位置，避免恢复播放时跳回
    }
    lastImageWidthPx = curW;
    clampPan();   // viewer 变窄会缩小可平移半幅（maxPanX）：即便没触发缩放也要重夹 panX，避免残留越界偏移
    syncScrollUi(); // viewer 尺寸变化致中心水平线移动（窗口缩放 / 侧栏收放），重算页码/悬浮条
}).observe(viewer);

applyImageWidth();
lastImageWidthPx = imageWidthPx();
clampPan();   // 初始 maxPanX=0，确保 --pan-x 落定为 0

// ===== 上一张 / 下一张翻页 =====
function getImageElements() {
    return [...viewer.querySelectorAll('#image-strip img')];
}

// 播放中点上一页时的“逃逸”阈值：当前页顶上被盒子顶遮挡的高度 < 自身高度×此比例时，
// 视为你刚翻页落定、只是被播放推出了一小截 → 不再重演本图顶部，而是一键退到上上一页。
// （遮挡恰好从 0 开始增长，取很小的值即可覆盖“刚漂移”场景；想更宽松调大、更保守调小）
const PREV_AUTO_ESCAPE_RATIO = 0.10;

// 视口顶部当前落在第几张图上（容差 1px 避免浮点误差）
function currentImageIndex(imgs) {
    const viewerTop = viewer.getBoundingClientRect().top;
    for (let i = 0; i < imgs.length; i++) {
        if (imgs[i].getBoundingClientRect().bottom > viewerTop + 1) return i;
    }
    return imgs.length - 1;
}

// 让指定图片的顶部对齐 viewer 顶部
function scrollImageToTop(img) {
    const viewerTop = viewer.getBoundingClientRect().top;
    const target = viewer.scrollTop + (img.getBoundingClientRect().top - viewerTop);
    viewer.scrollTo({ top: target, behavior: 'instant' });
}

// 跳转通用收尾：目标未加载则 eager + 预加载；令牌过期或节点已移除则放弃；
// 否则瞬移对齐视口顶部并刷新悬浮 UI。jumpToPage 与 openImagesAt 快速路径共用
// （原两处同款代码收敛，见 doc/plan/代码结构审计与清晰化方案.md §4.2d）。
async function ensureLoadedThenScroll(target, isStale) {
    if (!(target.complete && target.naturalWidth > 0)) {
        target.loading = 'eager';      // 取消懒加载：配合预加载好的字节，滚入即出
        await preloadImage(target.src);
        if (isStale()) return false;   // 期间已发起更新的跳转：丢弃这次过期滚动
        if (!target.isConnected) return false;
    }
    scrollImageToTop(target);
    syncScrollUi();
    return true;
}

function goNext() {
    pauseAutoScroll(); // 翻页短暂让位播放，停手后从新图片顶部自动恢复（未播放时为空转）
    const imgs = getImageElements();
    if (!imgs.length) return;
    const i = currentImageIndex(imgs);
    if (i + 1 < imgs.length) scrollImageToTop(imgs[i + 1]);
}

function goPrev() {
    pauseAutoScroll(); // 翻页短暂让位播放，停手后从新图片顶部自动恢复（未播放时为空转）
    const imgs = getImageElements();
    if (!imgs.length) return;
    const i = currentImageIndex(imgs);
    const viewerTop = viewer.getBoundingClientRect().top;
    const rect = imgs[i].getBoundingClientRect();
    // 若正停留在某张图的中部，先回到这张图自己的顶部，再按一次才去上一张
    const midImage = rect.top < viewerTop - 1;
    // 仅播放中：被遮挡不足 10% → 视为刚翻页落定被播放推出的一小截，
    // 直接退到上上一页，打破“吸附回本图顶→播放又推走”的原地打转
    const autoEscape = isAutoScrolling() && midImage
        && (viewerTop - rect.top) < rect.height * PREV_AUTO_ESCAPE_RATIO;
    const target = (midImage && !autoEscape) ? i : i - 1;
    if (target >= 0) scrollImageToTop(imgs[target]);
}

// ---- 长按连发工具：立即触发一次，HOLD_DELAY 后进入 HOLD_INTERVAL 周期触发；返回停止函数 ----
// 键盘 next/prev 与工具栏「上一页 / 下一页」按钮共用。未到 HOLD_DELAY 就松手 = 只触发 1 次，等价原来的单击。
const HOLD_DELAY = 400;      // 长按多少 ms 后进入连发
const HOLD_INTERVAL = 120;   // 连发后每次间隔(ms)，约 8 次/秒
function startHoldRepeat(fn) {
    fn();
    let intervalId = null;
    const delayId = setTimeout(() => { intervalId = setInterval(fn, HOLD_INTERVAL); }, HOLD_DELAY);
    return function stop() {
        clearTimeout(delayId);
        if (intervalId !== null) clearInterval(intervalId);
    };
}

// 「上一页 / 下一页」按钮：mousedown 立即翻一张并起长按连发；收尾挂 document 上的 mouseup
//（而非按钮：按住后把手移出按钮再松开也能可靠停住）。
[['btn-prev', goPrev], ['btn-next', goNext]].forEach(([btnId, fn]) => {
    const btn = document.getElementById(btnId);
    btn.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();                 // 防聚焦按钮 / 选文字，并抑制随后的 click（避免翻两张）
        btn.classList.add('holding');       // 连发按压态视觉反馈（.holding 可选样式）
        const stop = startHoldRepeat(fn);
        const end = () => {
            stop();
            btn.classList.remove('holding');
            document.removeEventListener('mouseup', end);
            window.removeEventListener('blur', end);
        };
        document.addEventListener('mouseup', end);
        window.addEventListener('blur', end);   // 按住时 Alt-Tab/失焦导致 mouseup 丢失：立即停止连发翻页
    });
});
