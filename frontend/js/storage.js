// storage.js —— 本地设置存取统一助手（Number / JSON / 原始字符串），供各模块复用

// ===== 本地设置存取（localStorage，pywebview 中同样可用，打包后依然有效） =====
function loadSetting(key, fallback) {
    try {
        const v = localStorage.getItem(key);
        if (v === null) return fallback;
        const n = Number(v);
        return Number.isFinite(n) ? n : fallback;   // 坏数据产生 NaN/Infinity 时回退默认，防后续档位表越界
    } catch (e) { return fallback; }
}

function saveSetting(key, value) {
    try { localStorage.setItem(key, String(value)); } catch (e) { /* 忽略 */ }
}

// JSON 读写：无记录/解析失败回退 fallback；写失败忽略（与原各处手写 try/catch 语义一致）
function loadJSON(key, fallback) {
    try {
        const v = localStorage.getItem(key);
        if (v === null) return fallback;
        const parsed = JSON.parse(v);
        return parsed == null ? fallback : parsed;
    } catch (e) { return fallback; }
}

function saveJSON(key, obj) {
    try { localStorage.setItem(key, JSON.stringify(obj)); } catch (e) { /* 忽略 */ }
}

// 原始字符串读写（不做 Number / JSON 转换）
function loadRaw(key, fallback) {
    try { const v = localStorage.getItem(key); return v === null ? fallback : v; } catch (e) { return fallback; }
}

function saveRaw(key, val) {
    try { localStorage.setItem(key, val); } catch (e) { /* 忽略 */ }
}
