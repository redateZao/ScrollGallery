// ===== 侧栏目录导航（真实后端 API） =====
// 单击进入子目录 / 返回上级；单击图片缩略图进入预览（调用 viewer.js 的 openImagesAt）。
// 上次所在目录通过 localStorage 记住，刷新（=重启应用）后恢复；
// 图片区始终从空状态开始，只在单击图片缩略图时切换内容。

const dirPathEl = document.getElementById('dir-path');
const dirListEl = document.getElementById('dir-list');
const thumbGridEl = document.getElementById('thumb-grid');
// 侧栏滚动容器：未固定时是 #sidebar-content；固定头部开启后滚动发生在下方的 #sidebar-scroll-body 上。
const sidebarContentEl = document.getElementById('sidebar-content');
const sidebarScrollBodyEl = document.getElementById('sidebar-scroll-body');
// 固定头部相关 DOM：面包屑与 #dir-filter-row 始终原地不动，仅第一行按钮按需移入 #sidebar-header-row 插槽
const sidebarEl = document.getElementById('sidebar');
const sidebarHeaderRowEl = document.getElementById('sidebar-header-row');
const dirPinBtn = document.getElementById('dir-pin-btn');

// 返回当前真正承担侧栏内容滚动的元素（固定态下所有 scrollTop/滚动记忆/自动滚屏统一走它）
function getSidebarScrollEl() {
    return (headerPinned && sidebarScrollBodyEl) ? sidebarScrollBodyEl : sidebarContentEl;
}

// ===== 图钉「固定」侧栏头部（持久化，重启保留） =====
const HEADER_PIN_KEY = 'imageviewer.headerPinned';
let headerPinned = loadRaw(HEADER_PIN_KEY, '0') === '1';

// 固定开启时把「其下第一个按钮」（返回上一级/返回收藏列表 .up 或筛选行 .fav-filter-row）移入头部插槽；
// 根级盘符列表没有返回行时第一行是盘符，不移动（留在下方正常滚动）。
function syncPinnedFirstRow() {
    if (!sidebarHeaderRowEl) return;
    sidebarHeaderRowEl.innerHTML = '';
    if (!headerPinned) return;
    const first = dirListEl.firstElementChild;
    if (first && (first.classList.contains('up') || first.classList.contains('fav-filter-row'))) {
        sidebarHeaderRowEl.appendChild(first);
    }
}

function applyHeaderPinned() {
    saveRaw(HEADER_PIN_KEY, headerPinned ? '1' : '0');
    if (dirPinBtn) {
        dirPinBtn.classList.toggle('pinned', headerPinned);
        dirPinBtn.setAttribute('aria-pressed', headerPinned ? 'true' : 'false');
    }
    if (!sidebarEl || !sidebarContentEl) return;

    if (headerPinned) {
        sidebarEl.classList.add('header-pinned');
        syncPinnedFirstRow();
    } else {
        // 取消固定：把插槽里的首行按钮放回 #dir-list 首位（面包屑与分段行从未移动，无需还原）
        const pinnedRow = sidebarHeaderRowEl ? sidebarHeaderRowEl.firstElementChild : null;
        if (pinnedRow) dirListEl.insertBefore(pinnedRow, dirListEl.firstChild);
        sidebarEl.classList.remove('header-pinned');
    }
    getSidebarScrollEl().scrollTop = 0;   // 切换可滚动区域后回到下方内容顶部
}

if (dirPinBtn) {
    dirPinBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        headerPinned = !headerPinned;
        applyHeaderPinned();
    });
}
applyHeaderPinned();   // 启动恢复固定状态（首次 render 会再同步第一行按钮）

// 目录滚动位置记忆：进入子目录时记下父目录当时的滚动偏移，返回父目录时精确还原到“进入点”；
// 首次访问（无记录）则回顶部。收藏清单用一个哨兵 key 纳入同一套机制。
const FAV_LIST_KEY = '__fav_list__';
const dirScrollMemory = {};
let displayedPath = null;      // 当前侧栏正在展示的视图 key（目录路径 或 收藏清单）
function captureScroll() {
    const sc = getSidebarScrollEl();
    if (displayedPath !== null && sc) dirScrollMemory[displayedPath] = sc.scrollTop;
}
function restoreScroll(key) {
    const sc = getSidebarScrollEl();
    if (!sc) return;
    const saved = dirScrollMemory[key];
    sc.scrollTop = saved !== undefined ? saved : 0;
}
// 切标签例外：把切换前的滚动位置原样带到新视图（不套用记忆、避免两页位置不同导致的跳动）；
// 其余（目录进入/返回）：有记录则精确还原到进入点，否则回顶部。
function carryOrRestore(opts, key) {
    const sc = getSidebarScrollEl();
    if (opts && opts.tabSwitch) {
        if (sc && opts.carryScroll !== undefined) sc.scrollTop = opts.carryScroll;
    } else {
        restoreScroll(key);
    }
}

const STORAGE_KEY = 'imageviewer.lastDir';
const DIR_MODE_KEY = 'imageviewer.dirMode';   // 记住上次关闭时所处的标签：'all' / 'fav'，重启后回到同一标签
const DRIVE_ROOT = ''; // 虚拟根级：盘符列表

// 「全部 / 收藏」分段按钮：记住最近渲染的目录（切回「全部」时用它还原列表）与当前过滤模式
let lastRenderedDir = null;
let dirFilterMode = 'all';   // 'all' | 'fav'（顶部哪个按钮高亮）
let viewingFavList = false;  // 当前侧栏是否正展示「收藏清单」（区别“在收藏标签下浏览某个真实目录”）
let favEntryPath = null;     // 从收藏清单进入的那个目录：在这一层“返回”应回到收藏清单而非文件系统上级
let favBrowseDir = null;     // 收藏标签当前浏览到的目录：null=显示收藏清单，路径=正在浏览该目录（切走再回来可恢复）
let favRenderToken = 0;      // 收藏清单异步渲染令牌：await 期间若又切换视图则丢弃过期结果
// 收藏预览图缓存：dirPath(小写) → 首图 thumb_url（null=无图/扫描失败占位）。仅内存，随应用重启失效
// （thumb_url 含本次运行的随机端口，落 localStorage 下次端口变化后全失效，故不持久化）。
const favPreviewCache = new Map();

// 收藏清单排序方向：true=降序（后收藏在前，默认），false=升序（先收藏在前）。持久化到 localStorage，重启不丢。
// 仅影响“显示顺序”，不改写存储数组（存储数组顺序恒为收藏先后，追加 / 就地移除）。
const FAV_SORT_KEY = 'imageviewer.favSort';
function loadFavSortDesc() {
    return loadRaw(FAV_SORT_KEY, 'desc') === 'desc';   // 无记录/异常→默认降序
}
function saveFavSortDesc(d) { saveRaw(FAV_SORT_KEY, d ? 'desc' : 'asc'); }
let favSortDesc = loadFavSortDesc();
const favSortBtn = document.getElementById('fav-sort');   // DOM 已就绪（脚本在 body 末尾），供渲染/交互引用

const FOLDER_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
</svg>`;

const UP_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <polyline points="9 14 4 9 9 4"></polyline>
    <path d="M20 20v-7a4 4 0 0 0-4-4H4"></path>
</svg>`;

// 漏斗图标（筛选按钮左侧图标）
const FILTER_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon>
</svg>`;

const DRIVE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <line x1="22" y1="12" x2="2" y2="12"></line>
    <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"></path>
    <line x1="6" y1="16" x2="6.01" y2="16"></line>
    <line x1="10" y1="16" x2="10.01" y2="16"></line>
</svg>`;

const FILE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
    <circle cx="8.5" cy="8.5" r="1.5"></circle>
    <polyline points="21 15 16 10 5 21"></polyline>
</svg>`;

// 收藏星（实心五角）：填色用 currentColor，颜色由 CSS 控制（默认灰=悬浮出现；.faved 黄=已收藏常显）
const STAR_ICON = `<svg class="dir-star" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l2.94 6.26 6.85.9-5.02 4.8 1.25 6.79L12 17.77 6.03 20.75l1.25-6.79-5.02-4.8 6.85-.9z"></path></svg>`;

// 空集符号 ∅（圆 + 斜线）：收藏目录无图片时，显示在 fav-thumb 灰框中央（stroke=currentColor，颜色/大小由 CSS 控）。
// 斜线两端略探出圆外（标准 ∅ 写法）：端点半径≈ 9.9（圆外沿≈ 9），两头各露一点。
const EMPTY_SET_ICON = `<svg class="fav-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8"></circle><line x1="5" y1="19" x2="19" y2="5"></line></svg>`;

// 收藏清单里点灰的星只变色、行暂留（标签也暂留，供直接点回黄星原样撤销）；
// 一旦列表即将重建替换旧行（切走视图/改筛选/改排序等），已取消收藏的灰星行随之真正移除，同步清掉其标签分配。
function clearUnfavRowTagsBeforeListReset() {
    const stalePaths = [];
    dirListEl.querySelectorAll('.fav-item').forEach(li => {
        if (!li.querySelector('.dir-star.faved') && li.dataset.favPath) stalePaths.push(li.dataset.favPath);
    });
    if (stalePaths.length) {
        clearDirTagsForPaths(stalePaths);
        // 灰星行真正离开屏幕即失去“原行点回撤销”资格：作废对应 favUndo，之后重新收藏按新收藏追加到末尾
        const removedKeys = new Set(stalePaths.map(p => p.toLowerCase()));
        if (favUndo && removedKeys.has(favUndo.key)) favUndo = null;
    }
}

// ===== 收藏目录（点星切换；只持久化路径，「全部」列表不受影响）=====
const FAV_KEY = 'imageviewer.favDirs';

function loadFavDirs() {
    return loadJSON(FAV_KEY, null) || [];
}
function saveFavDirs(list) {
    saveJSON(FAV_KEY, list);
}
// Windows 路径大小写不敏感：统一按小写比较，避免同目录因大小写不同被重复收藏
function isFavDir(p) { return loadFavDirs().some(x => x.toLowerCase() === p.toLowerCase()); }
// 存储数组的顺序即“收藏先后”：新收藏追加到末尾，取消则就地移除。
// 不再做“无限期按旧下标回插”：下标会随后续增删漂移，反复收藏/取消后会把目录插到错误位置。
// 但支持“紧邻一步撤销”（favUndo）：取消后紧接着点回同一个目录 → 插回原下标，与收藏清单里
// “星只变色不重渲染”的乐观视图保持一致（否则切走再切回时该目录会突然跳到首位）。
// 撤销窗口只在“紧邻的下一步、且路径相同”时有效：期间有任何其它收藏增删（新收藏/换了另一个取消）
// 都会被覆盖或作废，因此记录的下标永远指向它被删除时的真实位置，不存在漂移。
let favUndo = null;            // { key, index }：最近一次取消收藏的原位置；null=无待撤销
function toggleFavorite(p) {
    const list = loadFavDirs();
    const key = p.toLowerCase();
    const i = list.findIndex(x => x.toLowerCase() === key);
    if (i === -1) {
        if (favUndo && favUndo.key === key) {
            // 上一步刚取消的就是它 → 撤销：插回原下标（min 仅防御性兜底，正常时必在范围内）
            list.splice(Math.min(favUndo.index, list.length), 0, p);
            favUndo = null;
        } else {
            list.push(p);      // 全新收藏（或撤销窗口已失效）→ 追加到末尾
            favUndo = null;    // 新收藏作废撤销窗口
        }
        saveFavDirs(list); return true;
    }
    favUndo = { key, index: i };                  // 记录取消位置，供紧邻一步撤销；再取消别的会自动顶掉
    list.splice(i, 1); saveFavDirs(list); return false;               // 取消收藏
}
function baseName(p) {
    const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/);
    return parts[parts.length - 1] || p;
}

// 从「收藏」清单点击行进入该目录：只浏览内容，顶部按钮保持在「收藏」不跳回「全部」。
function openDir(path) {
    favEntryPath = path;       // 记住入口：在这一层点“返回”回收藏清单
    renderDirectory(path);     // renderDirectory 会把 viewingFavList 置 false（已在浏览真实目录）
}

// 渲染「收藏」列表：每行 [预览图] 目录名（预览图取该收藏目录自然排序首图）；异步并发拉取，空则占位文字
async function renderFavList(opts) {
    closeFavTagPanel();   // 重渲染会替换列表行，先收起可能悬在旧行上的标签面板
    closeFavFilterPanel();
    opts = opts || {};
    if (!opts.tabSwitch) captureScroll();   // 记录离开视图的滚动位置（此刻旧内容仍在，读得到）
    const token = ++favRenderToken;         // 本次渲染令牌；若 await 期间又发起别的渲染则作废
    dirRenderSeq++;                         // 同步作废可能在途的目录渲染，防止其稍后返回盖掉收藏清单
    // 按当前方向排列：降序=后收藏在前（反转存储数组），升序=先收藏在前（存储原序）。
    let favs = favSortDesc ? loadFavDirs().slice().reverse() : loadFavDirs();
    // 已生效筛选：只在收藏原主顺序上做过滤（保持相对顺序，不按标签重排）；0 匹配时走下方 .dir-empty「这里空空的」
    if (activeFilterPicked.size > 0) {
        const dirTagMap = loadDirTagsMap();
        favs = favs.filter(p => dirMatchesFilterMap(p, dirTagMap, activeFilterPicked, activeFilterMode));
    }
    // 预览图先查内存缓存（favPreviewCache），命中的秒开、无需扫描；未命中只拉首图 URL（不拉全量目录数据）。
    // 预取期间保持旧视图原样，不做“先清空→await→再填充”，避免侧栏空白导致面包屑/缩略图闪/抖一下。
    const previews = new Array(favs.length).fill(null);
    const pending = [];
    favs.forEach((p, i) => {
        const key = p.toLowerCase();
        if (favPreviewCache.has(key)) previews[i] = favPreviewCache.get(key);
        else pending.push({ i, path: p, key });
    });
    if (pending.length) {
        // 单个目录查询失败（无权限/已删除）按无图处理；限 4 路并发，避免收藏多时瞬时拉起大量桥接线程扫盘
        const results = new Array(pending.length).fill(null);
        let nextIdx = 0;
        const worker = async () => {
            while (nextIdx < pending.length) {
                const k = nextIdx++;
                try { results[k] = await MockAPI.getFirstThumb(pending[k].path) || null; }
                catch (e) { results[k] = null; }
            }
        };
        await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
        // await 期间可能已切到「全部」或进入某目录：令牌过期则丢弃，避免把收藏行插进别的视图
        if (token !== favRenderToken) return;
        results.forEach((url, k) => {
            favPreviewCache.set(pending[k].key, url);
            previews[pending[k].i] = url;
        });
    }

    // —— 以下全部同步完成，浏览器只绘制最终态，不闪不抖 ——
    viewingFavList = true;      // 正在展示收藏清单（取消收藏的行在下次重建时随灰星态一并移除）
    favEntryPath = null;        // 回到收藏清单本身，清除“从收藏进入”的上下文
    favBrowseDir = null;        // 收藏标签位置重置为“清单”
    dirPathEl.textContent = '';
    const crumb = document.createElement('span');
    crumb.className = 'dir-path-text';
    crumb.textContent = '收藏列表';
    dirPathEl.appendChild(crumb);
    clearUnfavRowTagsBeforeListReset();
    dirListEl.innerHTML = '';
    thumbGridEl.innerHTML = '';
    dirListEl.appendChild(createFavFilterRow());   // 筛选按钮固定在收藏清单第一行（位置大小与返回按钮行一致）
    if (favs.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'dir-empty';
        empty.textContent = '这里空空的';
        dirListEl.appendChild(empty);
    } else {
        for (let i = 0; i < favs.length; i++) {
            dirListEl.appendChild(createFavEntry(baseName(favs[i]), previews[i], favs[i]));
        }
    }
    if (favSortBtn) favSortBtn.classList.toggle('show', favs.length > 0);   // 仅收藏清单(非空)时显示排序按钮
    syncPinnedFirstRow();   // 固定头部开启时把第一行漏斗筛选按钮移入头部
    carryOrRestore(opts, FAV_LIST_KEY); displayedPath = FAV_LIST_KEY;   // 还原/记录收藏清单滚动位置
}

// 收藏行：复用 dir-item（悬浮/定位/黄星），加 fav-item 覆盖成「预览图 + 垂直居中名字」。
// 长按/单击整行 → 拖动重排 或 进入该目录（见 makeFavDraggable）；点右侧星占位区 → 切换收藏。
function createFavEntry(name, previewUrl, path) {
    const li = document.createElement('li');
    li.className = 'dir-item fav-item';
    li.dataset.favPath = path;      // 拖动重排时据此读回每行对应的收藏路径

    const thumb = document.createElement('div');
    thumb.className = 'fav-thumb';
    if (previewUrl) {
        const img = document.createElement('img');
        img.loading = 'lazy';
        img.decoding = 'async';
        img.alt = '';
        img.src = previewUrl;
        img.addEventListener('error', () => { img.remove(); thumb.innerHTML = EMPTY_SET_ICON; });   // 加载失败 → 也回退成空集图标
        thumb.appendChild(img);
    } else {
        thumb.innerHTML = EMPTY_SET_ICON;   // 目录无图片 → 灰底中央显示空集(∅)图标
    }
    li.appendChild(thumb);

    // 中部容器：固定 5 行行高（与预览图等高）。无标签时名字最多 5 行居中；有标签时名字最多 4 行、标签钉在第 5 行
    const body = document.createElement('div');
    body.className = 'fav-body';
    const textWrap = document.createElement('div');
    textWrap.className = 'fav-text-wrap';
    const span = document.createElement('span');
    span.className = 'dir-name';
    span.textContent = name;
    textWrap.appendChild(span);
    const tagsRow = document.createElement('div');
    tagsRow.className = 'fav-item-tags';
    body.append(textWrap, tagsRow);
    li.appendChild(body);

    // 右侧竖列：上方黄星点击框（取消收藏入口）+ 正下方三点按钮（纯展示）。
    // 黄星点击挂在 .fav-star-slot 整个点击框上，框内空白均可点，星本体居中且尺寸不变。
    const sideCol = document.createElement('div');
    sideCol.className = 'fav-side-col';

    const slot = document.createElement('span');
    slot.className = 'fav-star-slot';
    slot.innerHTML = STAR_ICON;
    const star = slot.querySelector('.dir-star');
    star.classList.add('faved');
    slot.addEventListener('mousedown', (e) => e.stopPropagation());   // 星点击框不发起长按拖动
    slot.addEventListener('click', (e) => {
        e.stopPropagation();
        const nowFaved = toggleFavorite(path);        // 黄→灰同时从收藏数据移除；灰→黄重新加入（可撤销）
        star.classList.toggle('faved', nowFaved);     // 只翻转颜色（黄/灰），不重渲染 → 行与滚动位置都不动
    });
    sideCol.appendChild(slot);

    // 标签「吊牌」按钮：位于目录右下角、星星点击框正下方；无边框、灰色线性吊牌图标（36px 高点击框）。
    // 点击弹出标签选择迷你面板；仍需拦截 mousedown/click 冒泡，避免误触行拖拽或松开进入目录。
    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'fav-more-btn';
    moreBtn.setAttribute('aria-label', '选择标签');
    moreBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r="1.5" fill="currentColor" stroke="none"/></svg>`;
    moreBtn.addEventListener('mousedown', (e) => e.stopPropagation());
    moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleFavTagPanel(li, moreBtn);
    });
    sideCol.appendChild(moreBtn);

    li.appendChild(sideCol);

    syncFavEntryTags(li);          // 按已保存的标签分配渲染第 5 行标签（无标签则保持原 5 行文字布局）
    makeFavDraggable(li, path);   // 长按拖动重排；未满长按阈值的短按 = 进入目录
    return li;
}

// 把目录当前拥有的标签渲染到该行的第 5 行（标签纯展示无叉号；颜色/字色与标签管理一致）
function syncFavEntryTags(li) {
    const body = li.querySelector('.fav-body');
    const row = li.querySelector('.fav-item-tags');
    if (!body || !row) return;
    const tags = getTagDefsForDir(li.dataset.favPath);
    row.innerHTML = '';
    body.classList.toggle('has-tags', tags.length > 0);
    tags.forEach(t => {
        const chip = document.createElement('span');
        chip.className = 'fav-item-tag-chip';
        chip.style.background = t.color;
        chip.style.color = tagTextColor(t.color);
        chip.textContent = t.name;
        row.appendChild(chip);
    });
    scheduleFavTagChipLayout(row);
}

// ===== 标签 chip「水位线」截断（目录行第 5 行标签 + 漏斗筛选按钮已选标签共用）：优先截最长标签，短标签保持完整原宽 =====
// 求统一宽度上限 T，各 chip 宽 = min(原宽, T)：原宽 ≤ T 的短标签完全不截断，仅超过 T 的长标签省略号截断；
// 空间继续收窄时 T 随之降低，只有当所有标签都被压到同一上限时才一起变短。
let favTagLayoutRaf = null;
let favTagLayoutAll = false;
const pendingFavTagRows = new Set();   // 存放标签行容器（.fav-item-tags 或 .fav-filter-row-chips）

function computeFavTagChipCap(widths, availW) {
    const n = widths.length;
    if (!n) return Infinity;
    if (availW <= 0) return 0;
    const sorted = widths.slice().sort((a, b) => a - b);
    let fixedSum = 0;
    for (let i = 0; i < n; i++) {
        const rest = n - i;
        if (fixedSum + sorted[i] * rest >= availW) {
            return Math.max(0, Math.floor((availW - fixedSum) / rest));
        }
        fixedSum += sorted[i];
    }
    return Infinity;   // 全部按原宽即可放下
}

function flushFavTagChipLayout() {
    favTagLayoutRaf = null;
    let rows;
    if (favTagLayoutAll) {
        // 全量重算覆盖 #sidebar 下所有标签行（含筛选行在普通列表与固定头部插槽之间切换后的位置）
        rows = Array.from(document.querySelectorAll('#sidebar .fav-item-tags, #sidebar .fav-filter-row-chips'));
        favTagLayoutAll = false;
    } else {
        rows = Array.from(pendingFavTagRows).filter(r => r.isConnected);
    }
    pendingFavTagRows.clear();
    const tagRows = rows.filter(r => r.children.length && r.clientWidth > 0);
    if (!tagRows.length) return;
    // 同一帧内先批量清上限再批量读原宽（只强制一次布局），随后只写回新上限；绘制前完成，不会闪出未截断状态
    tagRows.forEach(r => r.style.removeProperty('--tag-chip-max-w'));
    const gaps = tagRows.map(r => parseFloat(getComputedStyle(r).columnGap) || 0);
    const measured = tagRows.map((r, i) => ({
        row: r,
        gap: gaps[i],
        avail: r.clientWidth,
        widths: Array.from(r.children).map(c => c.getBoundingClientRect().width),
    }));
    measured.forEach(({ row, gap, avail, widths }) => {
        const cap = computeFavTagChipCap(widths, avail - gap * (widths.length - 1) - 0.5);
        row.style.setProperty('--tag-chip-max-w', Number.isFinite(cap) ? cap + 'px' : 'none');
    });
}

function scheduleFavTagChipLayout(rowContainer) {
    if (rowContainer) pendingFavTagRows.add(rowContainer);
    else favTagLayoutAll = true;
    if (favTagLayoutRaf === null) favTagLayoutRaf = requestAnimationFrame(flushFavTagChipLayout);
}

// 标签池变动（如删除标签）时同步刷新：目录行第 5 行标签、已生效/草稿筛选条件、漏斗标签回显与筛选结果
function refreshAllFavRowTags() {
    const hadActiveFilter = activeFilterPicked.size > 0;
    getTagDefsListOrdered(activeFilterPicked);   // 清理已生效筛选里已被删除的标签名（删光则 size=0，自动回到默认「所有」）
    saveActiveFilterState();                     // 清理后的生效条件同步落库，重启后不会残留已删标签
    getTagDefsListOrdered(filterPicked);         // 同步清理面板草稿集合，避免残留已删名字在交集模式下导致误配
    if (viewingFavList) {
        // 删除前或删除后有生效筛选：重算筛选结果列表并刷新漏斗 chip（删光后自动恢复显示全部收藏）
        if (hadActiveFilter || activeFilterPicked.size > 0) {
            renderFavList();
        } else {
            syncFilterRowChips(null, activeFilterPicked);
        }
    }
    dirListEl.querySelectorAll('.fav-item').forEach(syncFavEntryTags);
    // 筛选面板开着时（如压在标签管理面板下方）同步刷新候选标签，并按草稿集合同步漏斗回显 chip（放在最后避免被 renderFavList 覆盖）
    if (favFilterPanel.classList.contains('open')) renderFavFilterPanelList();
}
window.addEventListener('tagschanged', refreshAllFavRowTags);
// 侧栏拖拽调宽 / 手动或列数档调宽（改根上 --sidebar-width）与字号档变化（改根上 --font-offset）统一触发重算
new MutationObserver(() => scheduleFavTagChipLayout()).observe(document.documentElement, {
    attributes: true, attributeFilter: ['style'],
});
// 窗口缩放、滚动条槽位变化等导致列表实际可用宽变化时兜底重算
if (window.ResizeObserver) {
    const favTagResizeObserver = new ResizeObserver(() => scheduleFavTagChipLayout());
    favTagResizeObserver.observe(dirListEl);
    if (sidebarHeaderRowEl) favTagResizeObserver.observe(sidebarHeaderRowEl);   // 固定/取消固定切换插槽时筛选行可用宽同步重算
}

// ===== 收藏清单「标签筛选」行按钮 + 筛选迷你面板（仅未进入任何目录的收藏清单显示） =====
// 行结构与「返回上一级目录」一致（#dir-list 内的 li.dir-item），整行可点：左漏斗图标，右侧实时显示已选标签（默认「所有」）。
// 筛选条件分两份：
//   activeFilterPicked / activeFilterMode = 已生效条件（持久化到 localStorage，重启后仍恢复同一筛选结果），决定收藏列表显示什么；
//   filterPicked / draftFilterMode         = 面板草稿条件（仅内存），面板内勾选与模式切换先改草稿，仅点「确认」才写入已生效条件。
const FAV_FILTER_KEY = 'imageviewer.favFilter';
function saveActiveFilterState() {
    saveJSON(FAV_FILTER_KEY, { tags: Array.from(activeFilterPicked), mode: activeFilterMode });
}
const savedFavFilter = (() => {
    const raw = loadJSON(FAV_FILTER_KEY, null);
    if (!raw || typeof raw !== 'object') return { tags: [], mode: 'or' };
    return {
        tags: Array.isArray(raw.tags) ? raw.tags.filter(n => typeof n === 'string' && n.trim()) : [],
        mode: raw.mode === 'and' ? 'and' : 'or',
    };
})();
const activeFilterPicked = new Set(savedFavFilter.tags);
let activeFilterMode = savedFavFilter.mode;  // 'or'=并集（任一标签命中即可），'and'=交集（须同时具备全部勾选标签）
let filterPicked = new Set(activeFilterPicked);
let draftFilterMode = activeFilterMode;
// 启动即剔除持久化条件里已被删除的标签名（如上次退出后数据有变动），保证恢复结果与当前标签池一致
getTagDefsListOrdered(activeFilterPicked);
filterPicked = new Set(activeFilterPicked);

// 把已生效条件同步进草稿（打开面板、或放弃本次修改时调用）
function resetFilterDraftFromActive() {
    filterPicked = new Set(activeFilterPicked);
    draftFilterMode = activeFilterMode;
}

// 判断目录是否命中给定筛选条件（pickedSet 为空恒 true；'and' 要求全部包含，'or' 要求至少一个包含）
function dirMatchesFilterMap(path, dirTagMap, pickedSet, mode) {
    if (pickedSet.size === 0) return true;
    const owned = (dirTagMap[dirTagsKey(path)] || []).map(n => n.toLowerCase());
    const wanted = Array.from(pickedSet).map(n => n.toLowerCase());
    return mode === 'and'
        ? wanted.every(w => owned.includes(w))
        : wanted.some(w => owned.includes(w));
}

// 把重排后的可见路径顺序填回完整收藏显示序列中「可见项原本占据的槽位」（方案二：槽位填回法）：
// 隐藏项位置与相对顺序完全不变、绝不丢收藏；可见项相对顺序严格等于拖动结果；再转回存储数组序保存。
function mergeVisibleOrderIntoFavs(visNewPaths) {
    const fullDisplay = favSortDesc ? loadFavDirs().slice().reverse() : loadFavDirs();
    const storeKeys = new Set(fullDisplay.map(p => p.toLowerCase()));
    const validVis = visNewPaths.filter(p => storeKeys.has(p.toLowerCase())); // 排除拖动前刚取消收藏的残留行
    const visKeys = new Set(validVis.map(p => p.toLowerCase()));
    const slots = [];
    fullDisplay.forEach((p, i) => { if (visKeys.has(p.toLowerCase())) slots.push(i); });
    const merged = fullDisplay.slice();
    const n = Math.min(slots.length, validVis.length);
    for (let k = 0; k < n; k++) merged[slots[k]] = validVis[k];
    return favSortDesc ? merged.reverse() : merged;
}

function createFavFilterRow() {
    const li = document.createElement('li');
    li.className = 'dir-item fav-filter-row';
    li.setAttribute('role', 'button');
    li.setAttribute('aria-label', '筛选标签');
    li.innerHTML = FILTER_ICON;

    const chips = document.createElement('span');
    chips.className = 'fav-filter-row-chips';
    li.appendChild(chips);
    syncFilterRowChips(li);

    li.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleFavFilterPanel(li);
    });
    return li;
}

// 把指定标签集合显示到漏斗按钮后面（默认展示已生效条件；面板开着时传入草稿集合做实时预览，未选则显示默认「所有」）
function syncFilterRowChips(rowEl, pickedSet) {
    // 漏斗行可能在 #dir-list 内（未固定）也可能在固定头部 #sidebar-header 内（已固定），统一在 #sidebar 范围查找
    const row = rowEl || document.querySelector('#sidebar .fav-filter-row');
    if (!row) return;
    const box = row.querySelector('.fav-filter-row-chips');
    if (!box) return;
    const defs = getTagDefsListOrdered(pickedSet || activeFilterPicked);
    box.innerHTML = '';
    if (!defs.length) {
        const chip = document.createElement('span');
        chip.className = 'fav-filter-row-chip';
        chip.style.setProperty('--tag-bg', '#7F7F7F');
        chip.style.setProperty('--tag-fg', '#ffffff');
        chip.textContent = '所有';
        box.appendChild(chip);
        scheduleFavTagChipLayout(box);
        return;
    }
    defs.forEach(t => {
        const chip = document.createElement('span');
        chip.className = 'fav-filter-row-chip';
        chip.style.setProperty('--tag-bg', t.color);
        chip.style.setProperty('--tag-fg', tagTextColor(t.color));
        chip.textContent = t.name;
        box.appendChild(chip);
    });
    scheduleFavTagChipLayout(box);
}
// 按筛选面板顺序（未定制过则为共享标签池顺序）返回已选中的标签定义数组，同时顺手清理已不存在的标签名
function getTagDefsListOrdered(pickedSet) {
    const tags = getOrderedTagsForPanel('filter');
    const validLower = new Set(tags.map(t => t.name.toLowerCase()));
    Array.from(pickedSet).forEach(n => {
        if (!validLower.has(n.toLowerCase())) pickedSet.delete(n);
    });
    return tags.filter(t => Array.from(pickedSet).some(n => n.toLowerCase() === t.name.toLowerCase()));
}

// 筛选迷你面板：单例挂 #app 下 fixed 定位，避免被侧栏 overflow 裁剪；左缘优先对齐漏斗行左缘，右缘受视口钳制防出窗
const favFilterPanel = document.createElement('div');
favFilterPanel.id = 'fav-filter-panel';
favFilterPanel.innerHTML = `<div class="fav-filter-grid"></div>` +
    `<div class="fav-filter-actions">` +
        `<button type="button" class="fav-filter-manage-btn">管理或创建标签</button>` +
        `<button type="button" class="fav-filter-mode-btn"></button>` +
        `<button type="button" class="fav-filter-confirm-btn">确认</button>` +
    `</div>`;
document.getElementById('app').appendChild(favFilterPanel);
const favFilterListEl = favFilterPanel.querySelector('.fav-filter-grid');
const favFilterModeBtn = favFilterPanel.querySelector('.fav-filter-mode-btn');

// 匹配模式按钮图标（两个交叠圆：并集整体着色、交集仅重叠透镜实心）
const FILTER_MODE_OR_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="9.2" cy="12" r="5.8" fill="currentColor" fill-opacity="0.28"/><circle cx="14.8" cy="12" r="5.8" fill="currentColor" fill-opacity="0.28"/></svg>`;
const FILTER_MODE_AND_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="8.5" cy="12" r="5.5"/><circle cx="15.5" cy="12" r="5.5"/><path d="M12 7.76 A5.5 5.5 0 0 1 12 16.24 A5.5 5.5 0 0 1 12 7.76 Z" fill="currentColor" stroke="none"/></svg>`;

function syncFilterModeBtn() {
    const isAnd = draftFilterMode === 'and';
    favFilterModeBtn.innerHTML = (isAnd ? FILTER_MODE_AND_ICON : FILTER_MODE_OR_ICON) +
        `<span>${isAnd ? '交集' : '并集'}</span>`;
    favFilterModeBtn.title = isAnd ? '当前：交集（须同时具备所有勾选标签），点击切换为并集'
                                  : '当前：并集（含任一勾选标签即可），点击切换为交集';
}

// 非确认关闭（点外部 / Esc / 滚动 / 切视图 / 再点漏斗行等）：放弃草稿，恢复显示已生效条件的标签 chip，不改列表
function closeFavFilterPanel() {
    const wasOpen = favFilterPanel.classList.contains('open');
    favFilterPanel.classList.remove('open');
    const row = document.querySelector('#sidebar .fav-filter-row.open');
    if (row) row.classList.remove('open');
    if (wasOpen) {
        resetFilterDraftFromActive();
        syncFilterRowChips(null, activeFilterPicked);
    }
}

// 构造一个可选标签项（沿用 .fav-tag-pick 的选中变暗 + 右侧白勾样式；count>0 时附带右侧计数圆）
function buildFilterPick(bg, fg, name, onToggle, count = 0) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'fav-tag-pick';
    setTagChipColors(item, bg, fg);

    const label = document.createElement('span');
    label.className = 'fav-tag-pick-name';
    label.textContent = name;
    item.appendChild(label);

    // 计数圆（仅真实标签传入 count>0 时创建）：未选中时显示在原对勾位置；选中后由 CSS 切换为对勾
    if (count > 0) {
        item.classList.add('has-count');
        item.style.setProperty('--tag-count-bg', mixHexWith(bg, '#000000', 0.45));   // 比标签底色暗 45% 的黑混合色
        const badge = document.createElement('span');
        badge.className = 'fav-tag-count';
        badge.textContent = count > 99 ? '99+' : String(count);
        item.appendChild(badge);
    }

    const check = document.createElement('span');
    check.className = 'fav-tag-check';
    check.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
    item.appendChild(check);

    item.addEventListener('click', (e) => {
        e.stopPropagation();
        onToggle(item);
    });
    return item;
}

// 渲染筛选面板列表：第一个固定为「所有」（白字灰底），后面是用户创建的真实标签（3 列网格）
// 选择状态变化实时同步面板内高亮与漏斗按钮后的标签组
function renderFavFilterPanelList() {
    getTagDefsListOrdered(filterPicked);   // 清理已删除的标签名
    favFilterListEl.innerHTML = '';

    const syncAllSelected = () => {
        const allItem = favFilterListEl.querySelector('.fav-filter-all-item');
        if (allItem) allItem.classList.toggle('selected', filterPicked.size === 0);
        syncFilterRowChips(null, filterPicked);   // 面板开着时漏斗后实时预览草稿，点确认后才真正筛选
    };

    const allItem = buildFilterPick('#7F7F7F', '#ffffff', '所有', () => {
        filterPicked.clear();              // 点「所有」= 清空筛选条件回到默认全部
        favFilterListEl.querySelectorAll('.fav-tag-pick').forEach(el => el.classList.remove('selected'));
        allItem.classList.add('selected');
        syncAllSelected();
    });
    allItem.classList.add('fav-filter-all-item');
    allItem.classList.toggle('selected', filterPicked.size === 0);
    favFilterListEl.appendChild(allItem);

    const pickedLower = new Set(Array.from(filterPicked).map(n => n.toLowerCase()));
    getOrderedTagsForPanel('filter').forEach(t => {
        const item = buildFilterPick(t.color, tagTextColor(t.color), t.name, (el) => {
            const existed = Array.from(filterPicked).find(n => n.toLowerCase() === t.name.toLowerCase());
            if (existed !== undefined) filterPicked.delete(existed);
            else filterPicked.add(t.name);
            el.classList.toggle('selected', existed === undefined);
            syncAllSelected();             // 同步「所有」项选中态（空集自动变「所有」）并即时回显按钮行
        }, countDirsUsingTag(t.name));
        item.classList.toggle('selected', pickedLower.has(t.name.toLowerCase()));
        favFilterListEl.appendChild(item);
    });
}

function toggleFavFilterPanel(rowEl) {
    if (favFilterPanel.classList.contains('open')) {
        closeFavFilterPanel();
        return;
    }
    closeFavTagPanel();               // 与三点迷你面板互斥，不叠放两个面板
    resetFilterDraftFromActive();     // 每次打开以已生效条件作为草稿起点（上次未确认的修改不会残留）
    syncFilterModeBtn();
    renderFavFilterPanelList();

    const rowRect = rowEl.getBoundingClientRect();
    favFilterPanel.style.top = '0px';
    favFilterPanel.classList.add('open');
    rowEl.classList.add('open');

    // 左缘优先对齐筛选行左缘（漏斗图标正下方）：侧栏很宽时面板也不会远离漏斗飘到右侧。
    // 侧栏较窄导致右侧放不下时，由右边界钳制把面板往左推回窗口内，任何宽度下都不出窗。
    const panelW = favFilterPanel.offsetWidth;
    let left = Math.round(rowRect.left);
    left = Math.max(8, Math.min(left, window.innerWidth - panelW - 8));
    favFilterPanel.style.left = left + 'px';

    const panelH = favFilterPanel.offsetHeight;
    let top = Math.round(rowRect.bottom + 4);
    if (top + panelH > window.innerHeight - 8) {
        const above = Math.round(rowRect.top - panelH - 4);
        top = above >= 8 ? above : Math.max(8, window.innerHeight - panelH - 8);
    }
    favFilterPanel.style.top = top + 'px';
}

favFilterPanel.addEventListener('mousedown', (e) => e.stopPropagation());
favFilterPanel.addEventListener('click', (e) => e.stopPropagation());
// 模式切换按钮：在并集 / 交集之间来回切换（只改草稿模式，点确认才生效）
favFilterModeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    draftFilterMode = draftFilterMode === 'or' ? 'and' : 'or';
    syncFilterModeBtn();
});

// 「管理标签」入口：先收起筛选面板，再弹出居中的标签管理面板（与三点面板「创建或管理标签」行为一致）
favFilterPanel.querySelector('.fav-filter-manage-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    closeFavFilterPanel();
    openTagManagerPanel();
});

// 「确认」按钮：唯一触发筛选的入口——把草稿写入已生效条件、收起面板并重新过滤渲染收藏列表
favFilterPanel.querySelector('.fav-filter-confirm-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    activeFilterPicked.clear();
    filterPicked.forEach(n => activeFilterPicked.add(n));
    activeFilterMode = draftFilterMode;
    saveActiveFilterState();          // 持久化已生效筛选条件与并/交集模式，下次启动恢复同一结果
    closeFavFilterPanel();
    if (viewingFavList) renderFavList();   // 重渲染内保持滚动位置；0 匹配自动显示「这里空空的」且保留第一行漏斗按钮
});

// 外部点击「只收面板、不触发落点动作」（与三点面板同一套 window 捕获拦截策略）
let favFilterClosedAt = 0;
window.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !favFilterPanel.classList.contains('open')) return;
    if (favFilterPanel.contains(e.target)) return;
    if (e.target.closest && e.target.closest('#tag-manager-overlay, #tag-delete-confirm-overlay, #tag-color-pop')) return;
    favFilterClosedAt = performance.now();
    closeFavFilterPanel();
    e.preventDefault();
    e.stopPropagation();
}, true);
window.addEventListener('click', (e) => {
    if (e.target && e.target.closest && e.target.closest('#tag-manager-overlay, #tag-delete-confirm-overlay, #tag-color-pop')) return;
    if (favFilterClosedAt > 0 && performance.now() - favFilterClosedAt < 500) {
        favFilterClosedAt = 0;
        e.preventDefault();
        e.stopPropagation();
        return;
    }
    if (favFilterPanel.classList.contains('open') && !favFilterPanel.contains(e.target)) {
        closeFavFilterPanel();
        e.preventDefault();
        e.stopPropagation();
    }
}, true);
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && favFilterPanel.classList.contains('open')) closeFavFilterPanel();
});
if (sidebarContentEl) sidebarContentEl.addEventListener('scroll', closeFavFilterPanel, { passive: true });
if (sidebarScrollBodyEl) sidebarScrollBodyEl.addEventListener('scroll', closeFavFilterPanel, { passive: true });
window.addEventListener('resize', closeFavFilterPanel);
(function watchSidebarCollapseForFilterPanel() {
    const sidebarEl = document.getElementById('sidebar');
    if (!sidebarEl) return;
    new MutationObserver(() => {
        if (sidebarEl.classList.contains('collapsed')) closeFavFilterPanel();
    }).observe(sidebarEl, { attributes: true, attributeFilter: ['class'] });
})();

// ===== 收藏行三点「选择标签」迷你弹出面板 =====
// 单例面板挂在 #app 下（fixed 定位），避开 #sidebar 的 overflow:hidden 与 #sidebar-content 的滚动裁剪。
// 位置：面板右边缘对齐目录行（li）右边缘；顶边在三点按钮下方，落在按钮的左下方。
// 列出标签池中已创建的真实标签（彩色 chip、尾部无叉号），点击即切换当前目录是否贴该标签；无标签显示空态。
const favTagPanel = document.createElement('div');
favTagPanel.id = 'fav-tag-panel';
favTagPanel.innerHTML = `<div class="fav-tag-list"></div>` +
    `<button type="button" class="fav-tag-manage-btn">创建或管理标签</button>`;
document.getElementById('app').appendChild(favTagPanel);
const favTagListEl = favTagPanel.querySelector('.fav-tag-list');

// 两处迷你面板各自拖动排序（方案 C：手动拖过即独立保存，不回写共享顺序，也不影响其它面板与目录已贴标签顺序）
const syncFunnelChipsAfterTagReorder = () => {
    syncFilterRowChips(null, favFilterPanel.classList.contains('open') ? filterPicked : activeFilterPicked);
};
attachTagDragSort(favTagListEl, '.fav-tag-pick', el => el.querySelector('.fav-tag-pick-name').textContent, {
    scrollEl: favTagListEl,
    floatingClass: 'tag-floating-pick',
    onCommitOrder: names => savePanelTagOrder('pick', names),
});
attachTagDragSort(favFilterListEl, '.fav-tag-pick:not(.fav-filter-all-item)', el => el.querySelector('.fav-tag-pick-name').textContent, {
    scrollEl: favFilterListEl,
    floatingClass: 'tag-floating-filter',
    onCommitOrder: names => savePanelTagOrder('filter', names),
    onAfterReorder: syncFunnelChipsAfterTagReorder,
});

// 两个 hex 颜色按 ratio 比例混合 target 色（纯 JS 预计算，避免 CSS color-mix 触发 IDE 样式检查报错）
function mixHexWith(hex, targetHex, ratio) {
    const parse = h => {
        const s = String(h || '').replace('#', '');
        return s.length === 6 ? [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16)) : null;
    };
    const a = parse(hex), b = parse(targetHex);
    if (!a || !b) return hex;
    const ch = a.map((v, i) => Math.max(0, Math.min(255, Math.round(v * (1 - ratio) + b[i] * ratio))));
    return '#' + ch.map(v => v.toString(16).padStart(2, '0')).join('');
}
// 给标签 chip 写入基础色及 hover/选中变暗所需的预算色变量（CSS 仅引用变量，无需 color-mix/filter）
function setTagChipColors(el, bg, fg) {
    el.style.setProperty('--tag-bg', bg);
    el.style.setProperty('--tag-fg', fg);
    el.style.setProperty('--tag-bg-hover', mixHexWith(bg, '#ffffff', 0.10));
    el.style.setProperty('--tag-bg-dim', mixHexWith(bg, '#000000', 0.40));
    el.style.setProperty('--tag-fg-dim', mixHexWith(fg, '#000000', 0.40));
}

// 按吊牌面板自身顺序（未定制过则为共享标签池顺序）渲染可选项（path = 当前行目录路径）
function renderFavTagPanelList(rowEl) {
    const path = rowEl.dataset.favPath;
    const tags = getOrderedTagsForPanel('pick');
    favTagListEl.innerHTML = '';
    if (!tags.length) {
        const empty = document.createElement('div');
        empty.className = 'fav-tag-empty';
        empty.textContent = '尚未创建任何标签';
        favTagListEl.appendChild(empty);
        return;
    }
    const selectedLower = getTagDefsForDir(path).map(t => t.name.toLowerCase());
    tags.forEach(t => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'fav-tag-pick' + (selectedLower.includes(t.name.toLowerCase()) ? ' selected' : '');
        setTagChipColors(item, t.color, tagTextColor(t.color));

        const label = document.createElement('span');
        label.className = 'fav-tag-pick-name';
        label.textContent = t.name;
        item.appendChild(label);

        // 右侧白色对勾：仅选中态可见，绝对定位在标签内部右侧（不占流式宽度，选中不撑宽标签、文字省略号让位）
        const check = document.createElement('span');
        check.className = 'fav-tag-check';
        check.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
        item.appendChild(check);

        item.addEventListener('click', (e) => {
            e.stopPropagation();
            const nowHas = toggleTagForDir(path, t.name);   // 持久化切换目录 ↔ 标签关系
            item.classList.toggle('selected', nowHas);      // 选中描边反馈
            syncFavEntryTags(rowEl);                        // 目录行第 5 行实时更新显示，面板保持打开可连续选
        });
        favTagListEl.appendChild(item);
    });
}

let favTagPanelRow = null;   // 当前面板锚定的目录行 li
let favTagPanelBtn = null;   // 当前触发面板的那个三点按钮

function closeFavTagPanel() {
    favTagPanel.classList.remove('open');
    if (favTagPanelBtn) favTagPanelBtn.classList.remove('open');
    favTagPanelRow = null;
    favTagPanelBtn = null;
}

function toggleFavTagPanel(rowEl, btnEl) {
    // 再次点击同一行的三点按钮：收起
    if (favTagPanel.classList.contains('open') && favTagPanelRow === rowEl) {
        closeFavTagPanel();
        return;
    }
    favTagPanelRow = rowEl;
    if (favTagPanelBtn) favTagPanelBtn.classList.remove('open');
    favTagPanelBtn = btnEl;
    btnEl.classList.add('open');
    renderFavTagPanelList(rowEl);   // 先渲染真实标签列表再量高度定位，保证面板高度准确

    const rowRect = rowEl.getBoundingClientRect();
    const btnRect = btnEl.getBoundingClientRect();
    const panelW = favTagPanel.offsetWidth;
    const panelH = favTagPanel.offsetHeight;

    // 右缘对齐目录行右缘 → 面板主体自然落在三点按钮左侧（左下方）
    let left = Math.round(rowRect.right - panelW);
    let top = Math.round(btnRect.bottom + 4);
    // 兜底防出屏：仅当点在窗口最底部、下方放不下时才翻到按钮上方；左缘也不越出视口
    if (top + panelH > window.innerHeight - 8) {
        const above = Math.round(btnRect.top - panelH - 4);
        top = above >= 8 ? above : Math.max(8, window.innerHeight - panelH - 8);
    }
    left = Math.max(8, left);
    favTagPanel.style.left = left + 'px';
    favTagPanel.style.top = top + 'px';
    favTagPanel.classList.add('open');
}

// 面板内部点击不外泄（不触发 document 外部关闭，也不冒泡到行/全局）
favTagPanel.addEventListener('mousedown', (e) => e.stopPropagation());
favTagPanel.addEventListener('click', (e) => e.stopPropagation());
// 标签项事件在 renderFavTagPanelList 中按个绑定（面板内部 mousedown/click 均已拦冒泡）
// 「创建或管理标签」：先收起三点迷你面板，再弹出屏幕居中的「标签管理」面板
favTagPanel.querySelector('.fav-tag-manage-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    closeFavTagPanel();
    openTagManagerPanel();
});

// 面板外部点击「只收面板、不触发落点动作」：在 window 捕获阶段（早于一切目标监听器）
// 拦下左键 mousedown 并关闭面板；紧随这次按下产生的 click（mouseup 后几十 ms 才派发，故用 500ms 时间窗配对）
// 也在捕获阶段吞掉，从而不会误进入目录 / 切换标签 / 点星 / 翻页，也不会启动行的长按拖动计时。
let favTagClosedAt = 0;
window.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !favTagPanel.classList.contains('open')) return;
    if (favTagPanel.contains(e.target)) return;   // 点在面板内部：正常放行
    if (e.target.closest && e.target.closest('#tag-manager-overlay, #tag-delete-confirm-overlay, #tag-color-pop')) return;
    favTagClosedAt = performance.now();
    closeFavTagPanel();
    e.preventDefault();
    e.stopPropagation();
}, true);
window.addEventListener('click', (e) => {
    if (e.target && e.target.closest && e.target.closest('#tag-manager-overlay, #tag-delete-confirm-overlay, #tag-color-pop')) return;
    if (favTagClosedAt > 0 && performance.now() - favTagClosedAt < 500) {
        favTagClosedAt = 0;
        e.preventDefault();
        e.stopPropagation();
        return;
    }
    // 兜底（如键盘触发的非鼠标 click）：面板仍开着且点在面板外 → 收面板并拦截
    if (favTagPanel.classList.contains('open') && !favTagPanel.contains(e.target)) {
        closeFavTagPanel();
        e.preventDefault();
        e.stopPropagation();
    }
}, true);
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && favTagPanel.classList.contains('open')) closeFavTagPanel();
});
if (sidebarContentEl) sidebarContentEl.addEventListener('scroll', closeFavTagPanel, { passive: true });
if (sidebarScrollBodyEl) sidebarScrollBodyEl.addEventListener('scroll', closeFavTagPanel, { passive: true });
window.addEventListener('resize', closeFavTagPanel);
// 侧栏收起（含快捷键收起）时收起面板
(function watchSidebarCollapseForTagPanel() {
    const sidebarEl = document.getElementById('sidebar');
    if (!sidebarEl) return;
    new MutationObserver(() => {
        if (sidebarEl.classList.contains('collapsed')) closeFavTagPanel();
    }).observe(sidebarEl, { attributes: true, attributeFilter: ['class'] });
})();

// ===== 收藏清单「长按拖动重排」 =====
// 交互链：按下整行 → 满 FAV_DRAG_DELAY = “拾起”：原行高亮留槽（拾起后再移动鼠标也不中断），
// 同时一个半透明幽灵行（原行克隆：只显示 3 行高、无星星、字号不变）跟随鼠标，光标变 grabbing；
// 移动 → 白线实时指示松手会落进哪条缝（含被拖行自己的上/下缝：落在自身缝 = 回原位，不产生改动）；
// 拖到列表上/下边缘附近自动滚动，方便把行拖到当前屏幕之外的位置（收藏清单很长时尤需）；
// 松手：白线在有效位 → 重排并持久化 + 重渲染，否则取消；未满阈值就松开 → 照常进入目录（原单击）。
// 导航不再依赖原生 click（mousedown 已 preventDefault 禁掉原生图片拖拽），由 mouseup 手动判定。
// 降序显示是存储数组的镜像：全部先在“视觉顺序”里算，最后一步反转映射回存储数组。
const FAV_DRAG_DELAY = 200;   // 长按多少 ms 拾起该行
const FAV_SCROLL_EDGE = 184;          // 拖到距滚动容器上/下边缘多少 px 内触发自动滚动（越靠近边缘越快）
const FAV_SCROLL_MAX_SPEED = 3000;   // 贴到最边缘（或拖出容器边界）时的最大滚动速度 px/s
let favDragRow = null;        // 当前被拖的 li（同一时刻至多一个拖拽）

function makeFavDraggable(li, path) {
    li.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || favDragRow) return;
        e.preventDefault();                       // 禁原生图片拖拽/文字选中；导航改由下方 mouseup 判定
        const startY = e.clientY;                 // 按下纵坐标（拾起时供初始定位参考）
        let lastY = startY;                       // 最近一次鼠标纵坐标（自动滚动时据此重画白线）
        let picked = false;                       // 是否已长按“拾起”
        let lineEl = null;                        // 插入白线（拾起时才创建）
        let ghostEl = null;                       // 跟鼠标的半透明克隆行（拾起时创建）
        let ghostOY = 0;                          // 幽灵行纵向抓取偏移（自身半高，使其垂直居中于指针）
        let insertAt = -1;                        // 白线指向的视觉插入位（-1 = 尚未画线）
        let scrollRaf = null;                     // 自动滚动 rAF 句柄

        const timer = setTimeout(() => {
            picked = true;
            favDragRow = li;
            // 先克隆再给原行加高亮态：幽灵保持正常外观（靠 CSS 压到 3 行高、隐星）；挂 body 下固定定位跟手
            const r = li.getBoundingClientRect();
            ghostEl = li.cloneNode(true);
            ghostEl.removeAttribute('style');
            ghostEl.classList.add('fav-drag-ghost');
            ghostEl.style.width = Math.round(r.width * 0.7) + 'px';   // 迷你目录宽=侧栏(行)宽的 70%
            ghostEl.style.left = Math.round(r.left + r.width * 0.15) + 'px';   // 水平居中于行（两侧各留 15%）：沿侧栏中心竖线上下移动
            document.body.appendChild(ghostEl);
            // 幽灵行已被 CSS 压成 3 行高（比原行矮）：纵向抓取偏移取自身半高，使其垂直居中于指针
            ghostOY = ghostEl.getBoundingClientRect().height / 2;
            li.classList.add('fav-dragging');     // 原行高亮：此行正被抓起
            document.body.style.userSelect = 'none';
            document.body.style.cursor = 'grabbing';
            positionGhost(lastY);
            lineEl = document.createElement('div');
            lineEl.className = 'fav-drop-line';
            dirListEl.appendChild(lineEl);
            startFavEdgeScroll();
        }, FAV_DRAG_DELAY);

        function positionGhost(y) {
            if (!ghostEl) return;
            ghostEl.style.top = (y - ghostOY) + 'px';   // left 已在拾起时钉死，只上下移动
        }
        function onMove(ev) {
            lastY = ev.clientY;
            // 拾起前移动不再取消长按：长按过程中手抖/小幅移动仍应正常进入拖动态
            if (!picked) return;
            positionGhost(ev.clientY);
            updateLine(ev.clientY);
        }
        // 自动滚动：越靠近滚动容器上/下边缘速度越快（平方曲线平滑加速），按真实帧间隔 dt 计步（与屏幕刷新率无关）；
        // 指针不动、内容在动，故滚动后需按最后一次的 clientY 重算白线
        // 返回带符号速度 px/s：负值向上滚、正值向下滚、0 不滚；拖出容器上/下边界外 t 钳制为 1 保持满速
        function computeEdgeSpeed(clientY) {
            const sc = getSidebarScrollEl();
            if (!sc) return 0;
            const rect = sc.getBoundingClientRect();
            let t = 0, sign = 0;
            if (clientY < rect.top + FAV_SCROLL_EDGE) {
                t = (rect.top + FAV_SCROLL_EDGE - clientY) / FAV_SCROLL_EDGE;
                sign = -1;
            } else if (clientY > rect.bottom - FAV_SCROLL_EDGE) {
                t = (clientY - (rect.bottom - FAV_SCROLL_EDGE)) / FAV_SCROLL_EDGE;
                sign = 1;
            }
            if (!sign) return 0;
            t = Math.max(0, Math.min(1, t));
            const k = 0.15 * t + 0.85 * t * t;   // 外圈慢速便于微调，贴近边缘迅速加速到满速
            return sign * FAV_SCROLL_MAX_SPEED * k;
        }
        let lastScrollTs = 0;
        function scrollStep(ts) {
            if (!picked) { scrollRaf = null; return; }
            const dt = lastScrollTs ? Math.min(64, Math.max(0, ts - lastScrollTs)) / 1000 : 0.016;
            lastScrollTs = ts;
            const speed = computeEdgeSpeed(lastY);   // 每帧按当前指针位置重算速度，停在边缘不动也能持续加速
            const sc = getSidebarScrollEl();
            if (speed !== 0 && sc) {
                const before = sc.scrollTop;
                sc.scrollTop += speed * dt;
                if (sc.scrollTop !== before) updateLine(lastY);   // 内容真动了才重画线
            }
            scrollRaf = requestAnimationFrame(scrollStep);
        }
        function startFavEdgeScroll() {
            if (scrollRaf == null) {
                lastScrollTs = 0;
                scrollRaf = requestAnimationFrame(scrollStep);
            }
        }
        function stopFavEdgeScroll() { if (scrollRaf != null) { cancelAnimationFrame(scrollRaf); scrollRaf = null; } }
        function onUp(ev) {
            clearTimeout(timer);
            stopFavEdgeScroll();
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            window.removeEventListener('blur', onUp);
            if (picked) {
                if (insertAt >= 0) commitDrop();
                if (lineEl) lineEl.remove();
                if (ghostEl) ghostEl.remove();
                li.classList.remove('fav-dragging');
                document.body.style.userSelect = '';
                document.body.style.cursor = '';
                favDragRow = null;
                return;
            }
            // 未拾起即松开：仍在行内 → 进入目录（等价原单击）；blur 兜底时坐标缺失，自然不进
            const r = li.getBoundingClientRect();
            if (ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) openDir(path);
        }
        // 按鼠标 Y 与各行的垂直中线比较，得出“落在哪两行之间”；所有缝隙（含自身上/下缝）都画线，
        // 保证拖动全程反馈连续；落在自身缝等于回原位，由 commitDrop 判无效不改数据
        function updateLine(clientY) {
            insertAt = -1;
            lineEl.style.display = 'none';
            if (!li.isConnected) return;                    // 视图已切换（异常态）：不画线
            const rows = Array.from(dirListEl.querySelectorAll('.fav-item'));
            const from = rows.indexOf(li);
            if (from === -1 || rows.length < 2) return;     // 行已被外部移除 / 只有一行：无可重排
            let at = rows.length;                           // 默认落在最后一行之下
            for (let k = 0; k < rows.length; k++) {
                const r = rows[k].getBoundingClientRect();
                if (clientY < r.top + r.height / 2) { at = k; break; }
            }
            const cont = dirListEl.getBoundingClientRect();
            let y;
            if (at === 0) y = rows[0].getBoundingClientRect().top;
            else if (at === rows.length) y = rows[rows.length - 1].getBoundingClientRect().bottom;
            else y = (rows[at - 1].getBoundingClientRect().bottom + rows[at].getBoundingClientRect().top) / 2;
            insertAt = at;
            lineEl.style.top = Math.round(y - cont.top) + 'px';
            lineEl.style.display = 'block';
        }
        // 白线位置是“含被拖行”的视觉插入位：先摘自己、按 to>from 修正下标，再插回；
        // 降序显示时再把视觉顺序反转回存储数组序。重排使旧撤销下标失效 → favUndo 作废。
        function commitDrop() {
            const rows = Array.from(dirListEl.querySelectorAll('.fav-item'));
            const from = rows.indexOf(li);
            if (from === -1) return;
            if (insertAt === from || insertAt === from + 1) return;   // 落在自身缝：回原位，不写数据不重渲染
            const vis = rows.map(r => r.dataset.favPath);
            const moved = vis.splice(from, 1)[0];
            vis.splice(insertAt > from ? insertAt - 1 : insertAt, 0, moved);
            // 筛选生效时 DOM 只有可见子集，绝不能直接覆盖收藏数组（会删掉未匹配收藏）：用槽位填回合并写回
            saveFavDirs(activeFilterPicked.size > 0 ? mergeVisibleOrderIntoFavs(vis)
                : (favSortDesc ? vis.reverse() : vis));
            favUndo = null;
            renderFavList();   // 重渲染（滚动位置由既有 capture/restore 机制保持）
        }

        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
        window.addEventListener('blur', onUp);    // 失焦兜底：拖到一半切窗口也能收尾
    });
}

// 目录渲染序号：快速切换目录或切到收藏清单时作废在途的目录渲染结果与预热（与 favRenderToken 互相作废）
let dirRenderSeq = 0;

async function renderDirectory(dirPath, opts) {
    closeFavTagPanel();   // 视图切换/重渲染前收起标签弹出面板
    opts = opts || {};
    const renderSeq = ++dirRenderSeq;
    if (!opts.tabSwitch) captureScroll();   // 切标签例外：不记录离开位置、不套用记忆
    favRenderToken++;               // 作废可能在途的收藏预取，避免它 await 回来后串画面
    let info;
    try {
        info = await MockAPI.listDirectory(dirPath);
    } catch (e) {
        return;   // 桥接/扫描异常：保留当前画面，不产生未处理的 Promise rejection
    }
    if (renderSeq !== dirRenderSeq) return;   // await 期间已切到别的目录或收藏清单：过期结果直接丢弃

    // 清单预热：进目录即后台预热图片详情缓存（fire-and-forget，不阻塞渲染），首次点图直接命中
    if (info.images.length) MockAPI.warmupImages(info.path);

    dirPathEl.textContent = '';
    const pathSpan = document.createElement('span');
    pathSpan.className = 'dir-path-text';
    pathSpan.textContent = info.path === DRIVE_ROOT ? '此电脑' : info.path;
    dirPathEl.appendChild(pathSpan);
    clearUnfavRowTagsBeforeListReset();
    dirListEl.innerHTML = '';
    thumbGridEl.innerHTML = '';

    // 返回上一级（根级即盘符列表时没有上一级）；
    // 若当前正是“从收藏清单进入”的那个目录（且处于收藏标签），返回按钮改为回收藏清单。
    if (dirFilterMode === 'fav' && favEntryPath !== null && info.path === favEntryPath) {
        // 额外加专属类 back-to-fav 以便单独调间距（保留 up 供固定头部首行识别；普通返回上一级仍是纯 up）
        dirListEl.appendChild(createEntry('返回收藏列表', UP_ICON, 'up back-to-fav', () => renderFavList(), null));
    } else if (info.parent !== null) {
        // 当前目录下没有其它子目录（下方直接是缩略图区）时加 no-subdirs 补 8px 底部间距；有子目录则保持原紧凑间距
        const upType = info.dirs.length === 0 ? 'up no-subdirs' : 'up';
        dirListEl.appendChild(createEntry('返回上一级目录', UP_ICON, upType, () => renderDirectory(info.parent), null));
    }

    // 子目录（根级时为盘符，用硬盘图标）
    const isDriveRoot = info.path === DRIVE_ROOT;
    const favSet = new Set(loadFavDirs().map(p => p.toLowerCase()));   // 本次渲染只解析一次收藏表，避免逐行 JSON.parse
    for (const name of info.dirs) {
        const fullPath = isDriveRoot ? name : joinPath(info.path, name);
        const type = isDriveRoot ? 'drive' : 'dir';
        const icon = isDriveRoot ? DRIVE_ICON : FOLDER_ICON;
        dirListEl.appendChild(createEntry(name, icon, type, () => renderDirectory(fullPath), null, isDriveRoot ? null : fullPath, favSet));
    }

    // 图片文件：缩略图网格（固定盒子 + 正下方序号）；单击进入预览并定位到该图。
    // 名字统一显示为自然序序号 1/2/3…（仅显示，真实文件名不变，点击仍按真实名打开）。
    info.images.forEach((img, i) => {
        thumbGridEl.appendChild(createThumbItem(img.name, img.thumb_url, info.path, i + 1));
    });

    // 记住浏览位置：收藏标签下记到 favBrowseDir（切走再回来恢复该目录）；
    // 全部标签下记到 lastRenderedDir + 持久化 STORAGE_KEY（重启恢复）。两者互不污染。
    if (dirFilterMode === 'fav') {
        favBrowseDir = info.path;
    } else {
        saveRaw(STORAGE_KEY, info.path);   // file:// 下异常由助手忽略
        lastRenderedDir = info.path;
    }
    viewingFavList = false;        // renderDirectory 渲染的是真实目录内容，不再是收藏清单
    closeFavFilterPanel();         // 进入任何目录（含收藏目录/全部目录）后筛选按钮已移除，收起其面板
    // 还原滚动位置：切标签=原样带走切换前位置(不跳)；目录导航=有记录回到进入点，否则回顶部
    if (favSortBtn) favSortBtn.classList.remove('show');   // 浏览真实目录（含「全部」）时隐藏排序按钮
    syncPinnedFirstRow();   // 固定头部开启时把返回上一级/返回收藏列表按钮移入头部
    carryOrRestore(opts, info.path); displayedPath = info.path;
}

function joinPath(parent, name) {
    return parent.endsWith('\\') ? parent + name : `${parent}\\${name}`;
}

function createEntry(name, iconSvg, type, onClick, onDblClick, favKey, favSet) {
    const li = document.createElement('li');
    li.className = `dir-item ${type}`;
    li.innerHTML = iconSvg;
    const span = document.createElement('span');
    span.className = 'dir-name';
    span.textContent = name; // 不用 innerHTML，防路径中的特殊字符
    li.appendChild(span);
    if (type === 'dir' && favKey) {
        li.dataset.dirPath = favKey;   // 记录完整路径供悬浮首图预览查询（不影响星点击闭包）
        // 普通目录行右侧收藏星：默认隐藏、悬浮显灰；已收藏则加 .faved（黄色常驻）。
        // 点星 stopPropagation → 只切换收藏、不进入目录；点行其它处才导航。
        li.insertAdjacentHTML('beforeend', STAR_ICON);
        const star = li.querySelector('.dir-star');
        if (favSet ? favSet.has(favKey.toLowerCase()) : isFavDir(favKey)) star.classList.add('faved');
        star.addEventListener('click', (e) => {
            e.stopPropagation();
            const nowFaved = toggleFavorite(favKey);
            star.classList.toggle('faved', nowFaved);        // 黄星常驻 / 取消即时更新
            // 普通目录列表无“灰星行暂留待撤销”语境，取消收藏即清掉该目录的标签分配
            if (!nowFaved) clearDirTagsForPaths([favKey]);
            if (viewingFavList) renderFavList();
        });
    }
    if (onClick) li.addEventListener('click', onClick);
    if (onDblClick) li.addEventListener('dblclick', onDblClick);
    return li;
}

// 图片缩略图格子：固定盒子内放预览图（object-fit:contain 使长图顶高、宽图顶两侧），盒子正下方显示自然序序号（1/2/3…，非真实文件名）。
// 缩略图由后端 /thumb 路由提供（长边≤600px JPEG q80）。displayIndex 缺省时回退显示真实名（兼容其它调用）。
// 单击即进入预览（与目录“单击进入”一致），按真实名定位。
// 损坏缩略图内容：黑底盒子内居中放 damage.png 小图标（原比例），不附文字；已处理过的盒子不重复插入
function showBrokenThumb(box) {
    if (box.classList.contains('thumb-broken')) return;
    box.classList.add('thumb-broken');
    const icon = document.createElement('img');
    icon.className = 'broken-icon';
    icon.src = 'damage.png';
    icon.alt = '';
    box.replaceChildren(icon);
}

function createThumbItem(name, thumbUrl, dirPath, displayIndex) {
    const item = document.createElement('div');
    item.className = 'thumb-item';

    const box = document.createElement('div');
    box.className = 'thumb-box';
    if (thumbUrl) {
        const img = document.createElement('img');
        img.loading = 'lazy';    // 只加载滚进视口的缩略图
        img.decoding = 'async';  // 解码不阻塞主线程
        img.alt = '';            // 置空：不显示悬停提示（不弹出真实文件名）
        img.src = thumbUrl;
        img.addEventListener('error', () => {
            // 损坏/缩略图生成失败：原位换成黑底小图标占位，不留空白盒、不重复重试
            showBrokenThumb(box);
        });
        box.appendChild(img);
    } else {
        showBrokenThumb(box);
    }

    const label = document.createElement('span');
    label.className = 'thumb-name';
    label.textContent = displayIndex !== undefined ? displayIndex : name;  // 只显示序号；无序号(其它调用)回退真实名

    item.append(box, label);
    item.addEventListener('click', () => openImagesAt(dirPath, name));
    return item;
}

// ===== 「全部 / 收藏」分段按钮切换 =====
// 全部：显示当前目录列表（用最近渲染路径还原）；收藏：列出已收藏目录（空则占位文字）。
function setDirFilter(mode) {
    dirFilterMode = mode;
    saveRaw(DIR_MODE_KEY, mode);   // 持久化当前标签，重启后还原
    document.querySelectorAll('#dir-filter .dir-filter-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.filter === mode);
    });
    // 「全部/收藏」按钮切换例外：不套用两页各自的滚动记忆（避免位置不同来回跳），
    // 直接把切换前的滚动位置原样带到新视图（内容更短时由浏览器自然钳制）。
    const carryScroll = getSidebarScrollEl() ? getSidebarScrollEl().scrollTop : 0;
    const tabOpts = { tabSwitch: true, carryScroll };
    if (mode === 'fav') {
        // 收藏：若上次在收藏里打开了某目录则恢复它，否则显示收藏清单
        if (favBrowseDir !== null) renderDirectory(favBrowseDir, tabOpts);
        else renderFavList(tabOpts);
    } else {
        // 全部：还原全部标签的目录；启动首次目录尚未回来时（lastRenderedDir 仍为 null）回退持久化上次目录
        renderDirectory(lastRenderedDir !== null ? lastRenderedDir : loadRaw(STORAGE_KEY, DRIVE_ROOT), tabOpts);
    }
}

(function initDirFilter() {
    document.querySelectorAll('#dir-filter .dir-filter-btn').forEach(btn => {
        btn.addEventListener('click', () => setDirFilter(btn.dataset.filter));
    });
})();

// 启动：恢复上次目录（默认盘符列表），图片区保持“还未选择任何图片”
// pywebview 的 js_api 在页面加载后才注入，必须等待 pywebviewready 事件
function initSidebar() {
    // 启动兜底：上次退出前若有已取消收藏但未及清理的目录，清掉其残留标签分配（仅保留当前仍收藏的目录）
    pruneDirTagsToPaths(loadFavDirs());
    // 恢复上次关闭时所处的标签（全部/收藏）；默认「全部」。
    const savedMode = loadRaw(DIR_MODE_KEY, 'all') === 'fav' ? 'fav' : 'all';
    if (savedMode === 'fav') {
        dirFilterMode = 'fav';
        // 预备「全部」标签的还原目标：启动即进收藏时 lastRenderedDir 仍为初始 null，会让「全部」按钮
        // 因 `else if (lastRenderedDir !== null)` 不成立而无反应；这里从持久化的上次目录补上，保证切回可用。
        lastRenderedDir = loadRaw(STORAGE_KEY, DRIVE_ROOT);
        document.querySelectorAll('#dir-filter .dir-filter-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.filter === 'fav');
        });
        renderFavList();          // 显示收藏清单（favBrowseDir 不持久化，启动回到清单本身）
        return;
    }
    const initialDir = loadRaw(STORAGE_KEY, DRIVE_ROOT);
    renderDirectory(initialDir);
}

if (window.pywebview) {
    // 已就绪（页面加载较慢时可能已注入）
    initSidebar();
} else {
    window.addEventListener('pywebviewready', initSidebar, { once: true });
}

// ===== 侧栏默认宽度：按缩略图盒子宽 × 列数算“刚好容纳 N 列” =====
// 公式：默认宽 = thumb-w × 列数 + (列数-3)×gap + 62。其中 62 = 左右 padding + 2 条列间距 + 纵向滚动条 + 少量余量（列数=3 时与旧版逐像素一致）。
// 列数取 window.sidebarColCount（settings.js 启动恢复 + 点「保存」更新），取不到回退 3。
// 算完写回内联 --sidebar-width；CSS :root 里的 --sidebar-width 仅作取不到 thumb-w 时的回退值。
// 全局函数：启动调一次；settings.js 切换缩略图尺寸档 / 列数（点「保存」）后也调它，让侧栏宽度实时跟随重算。
function refitSidebarWidth() {
    const cols = window.sidebarColCount | 0;   // 生效列数：0=手动，1~8=数字档
    const maxW = document.getElementById('app').clientWidth * 0.5;   // 上限取 app 宽的 50%（与拖拽同基准）
    const minW = sidebarMinWidthPx();          // 下限：thumb-w + 55（与拖拽侧栏同一最小宽公式）
    // 「手动」档：宽度直接用拖拽落定并持久化的像素值（不走列数公式）；钳到 [minW, maxW]；无有效存储值时回退按默认列数算
    if (cols === 0 && window.sidebarCustomWidth > 0) {
        document.documentElement.style.setProperty('--sidebar-width', `${Math.max(minW, Math.min(window.sidebarCustomWidth, maxW))}px`);
        return;
    }
    const thumbW = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--thumb-w'));
    if (isNaN(thumbW)) return;                        // 取不到就沿用 CSS :root 里的回退值
    const n = cols || 3;                              // 数字列数（1~8），异常回退 3
    const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--thumb-gap')) || 3;
    const width = thumbW * n + (n - 3) * gap + 62;   // n=3 时退化为旧公式 thumbW*3 + 62
    document.documentElement.style.setProperty('--sidebar-width', `${Math.min(width, maxW)}px`);
}
// 侧栏最小宽度：thumb-w + 55（盒子宽 + padding38 + 进度条16 + 1px 微调），按当前 --thumb-w 实时取值；取不到回退 175
function sidebarMinWidthPx() {
    const tw = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--thumb-w'));
    return isNaN(tw) ? 175 : tw + 55;
}
refitSidebarWidth();   // 启动算一次（settings.js 已先行把 --thumb-w 恢复为持久化档位）

// ===== 侧栏宽度可拖拽调节 =====
// 只改写根上的 --sidebar-width（工具栏/页码/悬浮滚动条/图片区都引用它，会自动跟随）。
// 拖拽落定（宽度确有变化）时调 window.applyManualSidebarWidth：记为「手动」档并持久化，重启后仍是这个宽度。
(function initSidebarResizer() {
    const resizer = document.getElementById('sidebar-resizer');
    const sidebar = document.getElementById('sidebar');
    const appEl = document.getElementById('app');
    if (!resizer) return;

    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const readWidth = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sidebar-width'));
    const DRAG_EPSILON = 2;   // px：落定时宽度变化小于此阈值视为“纯点击把手/手抖”，不落库、不切手动档
    let dragging = false;
    let dragStartWidth = NaN;   // 本次拖拽起始宽（保留 NaN 语义，不用 0 兜底，否则读不到宽度时纯点击会误判为“拖过”）
    let dragStartX = 0;         // 本次拖拽按下时的鼠标 X（增量式映射的基准，避免起始跳变）

    resizer.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;                         // 仅左键可调宽：屏蔽右键/中键（本应用已屏蔽系统右键菜单，右键拖把手会误落库）
        if (sidebar.classList.contains('collapsed')) return; // 收起态不可调
        dragging = true;
        dragStartWidth = readWidth();
        dragStartX = e.clientX;
        appEl.classList.add('resizing');                    // 关闭过渡，拖动跟手
        document.body.style.userSelect = 'none';            // 防拖动时选中文字/图片
        e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
        if (!dragging) return;
        const appW = appEl.clientWidth;
        // 侧栏靠右：新宽 = 起始宽 + 鼠标左移量（增量式，以按下点为基准）；钳到 [最小宽, app 宽×0.5]
        // 增量式可避免“边界钉到光标”导致的起始跳变（把手偏离真边界 4~16px，绝对映射会让侧栏先向右缩一点）
        const w = clamp(dragStartWidth + (dragStartX - e.clientX), sidebarMinWidthPx(), appW * 0.5);
        document.documentElement.style.setProperty('--sidebar-width', w + 'px');
    });

    const finishDrag = () => {
        if (!dragging) return;
        dragging = false;
        appEl.classList.remove('resizing');
        document.body.style.userSelect = '';
        // 宽度确有“超过阈值”的变化才算拖过：落定为手动档并持久化（纯点击/手抖不动则不改模式、不落库）
        const w = readWidth();
        if (!Number.isNaN(w) && !Number.isNaN(dragStartWidth) && Math.abs(w - dragStartWidth) >= DRAG_EPSILON
            && typeof window.applyManualSidebarWidth === 'function') {
            window.applyManualSidebarWidth(w);
        }
    };
    window.addEventListener('mouseup', finishDrag);
    window.addEventListener('blur', finishDrag);   // 按住时切窗丢失 mouseup：同样收尾清拖拽态与文本禁选

    // 窗口缩放：手动档按新上限重算（能放下就回到记忆宽、放不下才夹），数字档仅临时夹取当前宽（均不覆盖已存的手动宽）
    window.addEventListener('resize', () => {
        if (sidebar.classList.contains('collapsed')) return;
        if ((window.sidebarColCount | 0) === 0 && window.sidebarCustomWidth > 0) {
            refitSidebarWidth();   // 手动档：从存储宽重新钳取，修复“窗口变窄被夹→再变宽不回弹”
            return;
        }
        const appW = appEl.clientWidth;
        const currentW = readWidth();
        if (isNaN(currentW)) return; // 取不到数值则不处理（--sidebar-width 始终为普通 px，parseFloat 可解析）
        const clamped = clamp(currentW, sidebarMinWidthPx(), appW * 0.5);
        if (clamped !== currentW) {
            document.documentElement.style.setProperty('--sidebar-width', clamped + 'px');
        }
    });
})();

// ===== 侧栏“回到顶部” =====
// 滚动容器未固定时是 #sidebar-content，固定头部时是 #sidebar-scroll-body。
// 原生 behavior:'smooth' 时长随距离变长（几万像素接近 1~2s）；改为 rAF 按真实经过时间推进的固定 350ms 缓动动画，
// 耗时与目录图片数无关，掉帧只会减少中间帧而不会在半路拖长。重复点击从当前位置重新起算。
(function initBackToTop() {
    const btn = document.getElementById('back-to-top');
    if (!btn) return;
    const DURATION_MS = 350;
    let rafId = null;

    btn.addEventListener('click', () => {
        const sc = getSidebarScrollEl();
        if (!sc) return;
        if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
        const startTop = sc.scrollTop;
        if (startTop <= 0) return;
        const startTime = performance.now();

        function step(now) {
            const t = Math.min(1, (now - startTime) / DURATION_MS);
            // easeInOutCubic：首尾柔和起步减速，避免超长距离 easeOut 首帧瞬移几千像素
            const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
            sc.scrollTo({ top: startTop * (1 - ease), behavior: 'instant' });
            if (t < 1) rafId = requestAnimationFrame(step);
            else rafId = null;
        }
        rafId = requestAnimationFrame(step);
    });
})();

// ===== 收藏清单「排序方向」切换（仅收藏清单出现）=====
// 点击在升序(先收藏在前)/降序(后收藏在前，默认)间切换；方向持久化到 localStorage，重启不丢。
(function initFavSort() {
    if (!favSortBtn) return;
    const paint = () => favSortBtn.classList.toggle('fav-sort-desc', favSortDesc);   // 按方向切图标
    paint();                                        // 启动先渲染当前方向图标
    favSortBtn.addEventListener('click', () => {
        favSortDesc = !favSortDesc;
        saveFavSortDesc(favSortDesc);
        paint();
        if (viewingFavList) renderFavList();         // 正展示收藏清单 → 立即按新方向重排（captureScroll 会保住滚动位置）
    });
})();

// ===== 目录名 / 面包屑自定义悬浮提示 =====
// - 面包屑：完整路径，仅文字被截断时弹出（纯文字）。
// - 收藏行 / 非「全部」视图下的目录行：完整目录名，仅文字被截断时弹出（纯文字）。
// - 「全部」列表的普通目录行：整行（含图标/上下边缘/右侧空白）悬停即生效，「名字被截断」或「目录内有首图」弹出；有首图时文字左侧带 3 行高的迷你封面。
//   首图 URL 走轻量接口 MockAPI.getFirstThumb（只取自然序首图 URL），并复用收藏列表的 favPreviewCache；
//   等鼠标停留满 350ms 仍在该行才发起查询（划过不停留零请求），查好后一次成型出框，避免带图/不带图中途跳宽。
// 单例挂 document.body + position:fixed，不受侧栏 overflow 裁剪；放在侧栏左缘外侧（主预览区一侧），不遮上下相邻目录。
(function initSidebarTextTooltip() {
    const sidebarEl = document.getElementById('sidebar');
    if (!sidebarEl) return;

    const tip = document.createElement('div');
    tip.id = 'sg-dir-tooltip';
    const thumbBox = document.createElement('div');
    thumbBox.className = 'sg-tip-thumb';
    const textSpan = document.createElement('span');
    textSpan.className = 'sg-tip-text';
    tip.append(thumbBox, textSpan);
    document.body.appendChild(tip);

    const DELAY_MS = 350;
    const previewInflight = new Map();   // 路径小写 key → 在途 Promise，避免重复并发扫同一目录
    let activeEl = null;        // 当前正在计时/等待或已展示的目标元素
    let shown = false;
    let timer = null;
    let reqSeq = 0;             // 异步序号：切目标/隐藏后旧异步回调作废

    function findTarget(node) {
        if (!node || !node.closest || !sidebarEl.contains(node)) return null;
        // 「全部」普通目录行：落在整行任意位置（图标、上下边缘、右侧空白）都算悬浮该行，文字仍取 .dir-name 供展示
        const anyRow = node.closest('.dir-item');
        if (anyRow && canHaveCoverPreview(anyRow)) {
            const nameEl = anyRow.querySelector('.dir-name');
            return nameEl ? { el: nameEl, row: anyRow } : null;
        }
        // 收藏目录行：悬在封面图（.fav-thumb）或名字文字上均取该行名字作提示；右侧星星/吊牌按钮与标签行不触发
        if (anyRow && anyRow.classList.contains('fav-item')) {
            const nameEl = anyRow.querySelector('.dir-name');
            if (nameEl && (node.closest('.fav-thumb') || node.closest('.dir-name'))) return { el: nameEl, row: anyRow };
            return null;
        }
        const el = node.closest('.dir-name, .dir-path-text');
        if (!el || !sidebarEl.contains(el)) return null;
        if (el.classList.contains('dir-path-text')) {
            return el.closest('#dir-path') ? { el, row: null } : null;
        }
        const row = el.closest('.dir-item');
        if (!row || row.classList.contains('up') || row.classList.contains('fav-filter-row')) return null;
        return { el, row };
    }

    function isTruncated(el) {
        return el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2;
    }

    function canHaveCoverPreview(row) {
        return dirFilterMode === 'all' && !row.classList.contains('fav-item')
            && row.classList.contains('dir') && !!row.dataset.dirPath;
    }

    // 复用收藏封面缓存 favPreviewCache（key 为路径小写，value 为 thumb_url 或 null=无图）
    function getDirPreviewUrl(path) {
        const key = path.toLowerCase();
        if (favPreviewCache.has(key)) return Promise.resolve(favPreviewCache.get(key));
        if (previewInflight.has(key)) return previewInflight.get(key);
        const p = MockAPI.getFirstThumb(path)
            .then(url => {
                url = url || null;
                favPreviewCache.set(key, url);
                return url;
            })
            .catch(() => {
                favPreviewCache.set(key, null);   // 无权限/目录已删除：记为无图，本次会话不反复扫
                return null;
            })
            .finally(() => previewInflight.delete(key));
        previewInflight.set(key, p);
        return p;
    }

    function cancelTimer() {
        if (timer !== null) { clearTimeout(timer); timer = null; }
    }

    function hideTip() {
        cancelTimer();
        reqSeq++;
        activeEl = null;
        shown = false;
        tip.style.display = 'none';
    }

    function positionTip(el) {
        const sideRect = sidebarEl.getBoundingClientRect();
        const availW = Math.max(120, Math.min(420, sideRect.left - 16, window.innerWidth - 16));
        tip.style.maxWidth = availW + 'px';

        // 先移到视口外测量真实宽高，量完一次性写到目标位置，避免闪烁
        tip.style.left = '-9999px';
        tip.style.top = '0px';
        tip.style.display = 'flex';
        const tipW = tip.offsetWidth;
        const tipH = tip.offsetHeight;
        const refRect = (el.closest('.dir-item') || el).getBoundingClientRect();
        const left = Math.max(8, Math.round(sideRect.left - 8 - tipW));
        // 与所在目录行垂直居中：卡片带封面比单行目录高时不往下坠；超高卡片钳在视口内
        const centerTop = Math.round(refRect.top + (refRect.height - tipH) / 2);
        const top = Math.max(8, Math.min(centerTop, window.innerHeight - tipH - 8));
        tip.style.left = left + 'px';
        tip.style.top = top + 'px';
    }

    function renderTip(el, thumbUrl) {
        const hasThumb = !!thumbUrl;
        tip.classList.toggle('has-thumb', hasThumb);
        textSpan.textContent = el.textContent || '';

        // 缩略图槽位宽高由 CSS 固定：先填 src 再量盒子，文本位置不等图片解码完才跳变
        thumbBox.innerHTML = '';
        if (hasThumb) {
            const img = document.createElement('img');
            img.decoding = 'async';
            img.alt = '';
            img.src = thumbUrl;
            img.addEventListener('error', () => {
                // 首图加载失败：撤掉封面改纯文字重排（若名字未截断则直接收起）
                if (!tip.classList.contains('has-thumb')) return;
                tip.classList.remove('has-thumb');
                thumbBox.innerHTML = '';
                if (activeEl === el) {
                    if (!isTruncated(el)) hideTip();
                    else positionTip(el);
                }
            });
            thumbBox.appendChild(img);
        }

        positionTip(el);
        shown = true;
    }

    function scheduleShow(el, row) {
        if (activeEl === el && (timer !== null || shown)) return;   // 同一目标上移动不重置计时
        hideTip();
        if (!el) return;

        activeEl = el;
        const seq = reqSeq;
        const dirPath = (row && canHaveCoverPreview(row)) ? row.dataset.dirPath : null;
        const hoverTarget = dirPath ? row : el;   // 「全部」普通目录行按整行 hover 判定，其余仍按文字 hover 判定

        if (!dirPath) {
            // 面包屑 / 非「全部」视图：仅文字截断才出纯文字提示；收藏行在封面图与文字间移动都算停留
            const isFavRow = !!(row && row.classList.contains('fav-item'));
            const isHovering = () => isFavRow
                ? !!(row.querySelector('.fav-thumb:hover') || el.matches(':hover'))
                : hoverTarget.matches(':hover');
            timer = setTimeout(() => {
                timer = null;
                if (seq !== reqSeq || activeEl !== el) return;
                if (!el.isConnected || !isHovering()) { hideTip(); return; }
                if (sidebarEl.classList.contains('collapsed') || document.querySelector('.fav-drag-ghost')) { hideTip(); return; }
                if (!isTruncated(el)) { hideTip(); return; }
                renderTip(el, null);
            }, DELAY_MS);
            return;
        }

        // 「全部」普通目录行：先等 350ms 确认停留再查首图（复用收藏封面缓存），查好后若有图或名字截断则一次成型出框
        timer = setTimeout(() => {
            timer = null;
            if (seq !== reqSeq || activeEl !== el) return;
            if (!el.isConnected || !hoverTarget.matches(':hover')) { hideTip(); return; }
            if (sidebarEl.classList.contains('collapsed') || document.querySelector('.fav-drag-ghost')) { hideTip(); return; }
            getDirPreviewUrl(dirPath).then(thumbUrl => {
                if (seq !== reqSeq || activeEl !== el) return;
                if (!el.isConnected || !hoverTarget.matches(':hover')) { hideTip(); return; }
                if (sidebarEl.classList.contains('collapsed') || document.querySelector('.fav-drag-ghost')) { hideTip(); return; }
                if (!thumbUrl && !isTruncated(el)) { hideTip(); return; }   // 目录无图且名字完整 → 不弹
                renderTip(el, thumbUrl || null);
            });
        }, DELAY_MS);
    }

    sidebarEl.addEventListener('mousemove', (e) => {
        if (e.buttons !== 0) { hideTip(); return; }   // 按住鼠标（拖拽调宽/长按拖收藏行）不弹也不留提示
        const t = findTarget(e.target);
        scheduleShow(t ? t.el : null, t ? t.row : null);
    });
    sidebarEl.addEventListener('mouseleave', hideTip);
    // 滚动、按下鼠标、窗口缩放、侧栏收起时立即收起提示，避免悬空错位
    window.addEventListener('scroll', hideTip, { capture: true, passive: true });
    window.addEventListener('mousedown', hideTip, true);
    window.addEventListener('resize', hideTip);
    window.addEventListener('blur', hideTip);
    new MutationObserver(() => {
        if (sidebarEl.classList.contains('collapsed')) hideTip();
    }).observe(sidebarEl, { attributes: true, attributeFilter: ['class'] });
})();
