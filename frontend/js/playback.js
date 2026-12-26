// playback.js —— 自动滚动播放：速度、手动操作短暂让位与自动恢复

// ===== 自动滚动（播放） =====
let autoScrollSpeed = 40; // 滚动速度：像素/秒（设置面板可调，localStorage 持久化）

const playBtn = document.getElementById('btn-play');
let autoScrollId = null;
let lastTimestamp = 0;
// 浮点滚动位置：浏览器 scrollTop 会取整，低速播放时小数增量会丢失，
// 因此用 JS 变量累积真实位置，每帧整体赋值
let autoScrollPos = 0;
// 手动操作暂停机制：滚轮/↑↓/翻页触发后暂停播放一小段（见 MANUAL_SCROLL_PAUSE_MS），期间无新输入则自动恢复；
// 连续操作会不断重置计时，不会操作到一半突然恢复
let pausedByManualScroll = false;
let manualScrollTimer = null;
const MANUAL_SCROLL_PAUSE_MS = 300;

function isAutoScrolling() {
    return autoScrollId !== null;
}

function autoScrollStep(timestamp) {
    if (pausedByManualScroll) return; // 暂停期间不做任何事，等待恢复
    if (!lastTimestamp) lastTimestamp = timestamp;
    const dt = (timestamp - lastTimestamp) / 1000; // 距上一帧的秒数
    lastTimestamp = timestamp;

    autoScrollPos += autoScrollSpeed * dt;
    viewer.scrollTop = autoScrollPos;

    // 到达底部时停止
    if (viewer.scrollTop + viewer.clientHeight >= viewer.scrollHeight - 1) {
        stopAutoScroll();
        return;
    }
    autoScrollId = requestAnimationFrame(autoScrollStep);
}

function startAutoScroll() {
    if (isAutoScrolling()) return;
    autoScrollPos = viewer.scrollTop; // 从当前位置开始
    lastTimestamp = 0;
    autoScrollId = requestAnimationFrame(autoScrollStep);
    playBtn.classList.add('playing');
}

function stopAutoScroll() {
    // 显式停止时清掉待恢复计时，避免停止后又被自动恢复
    clearTimeout(manualScrollTimer);
    manualScrollTimer = null;
    pausedByManualScroll = false;
    if (!isAutoScrolling()) return;
    cancelAnimationFrame(autoScrollId);
    autoScrollId = null;
    playBtn.classList.remove('playing');
}

// 手动操作（滚轮/↑↓/翻页）时短暂暂停播放，一小段后自动恢复
function pauseAutoScroll() {
    if (!isAutoScrolling()) return;
    pausedByManualScroll = true;
    clearTimeout(manualScrollTimer);
    manualScrollTimer = setTimeout(() => {
        manualScrollTimer = null;
        if (!isAutoScrolling()) { pausedByManualScroll = false; return; }
        pausedByManualScroll = false;
        // 在恢复时才同步内部位置：此刻手动滚动已稳定，viewer.scrollTop 是真实最终位置。
        // （若在暂停时同步，wheel 事件触发瞬间浏览器尚未应用本次滚动量，autoScrollPos 会慢一拍，导致恢复时跳一下）
        autoScrollPos = viewer.scrollTop;
        lastTimestamp = 0; // 重置帧计时，避免把暂停的 1 秒当成 dt 一次性跳过
        autoScrollId = requestAnimationFrame(autoScrollStep);
    }, MANUAL_SCROLL_PAUSE_MS);
}

function togglePlay() {
    isAutoScrolling() ? stopAutoScroll() : startAutoScroll();
}

playBtn.addEventListener('click', togglePlay);

viewer.addEventListener('wheel', pauseAutoScroll, { passive: true }); // 滚轮固定为内容滚动：原生滚动 + 短暂让位播放
