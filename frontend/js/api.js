// ===== 真实后端 API 桥接 =====
// 通过 pywebview js_api 调用 Python 后端。
// 保留 MockAPI 变量名，各模块（viewer.js / sidebar.js 等）调用代码无需修改。

const MockAPI = {
    /**
     * 列出目录中的图片详情（主预览区用）。
     * 返回 [{ name, url, width, height, thumb_url }]（按文件名排序）。
     */
    async listImages(dirPath) {
        return await window.pywebview.api.list_images(dirPath);
    },

    /**
     * 列出目录信息（侧栏导航用）。
     * dirPath 传 '' 表示根级（盘符列表）。
     * 返回 { path, parent, dirs, images: [{name, thumb_url}] }
     */
    async listDirectory(dirPath) {
        return await window.pywebview.api.list_directory(dirPath);
    },

    /**
     * 只取目录自然排序首图的缩略图 URL（收藏封面/悬浮封面用）。
     * 返回字符串 URL 或 null（无图），避免完整 listDirectory 的全量回传。
     */
    async getFirstThumb(dirPath) {
        return await window.pywebview.api.get_first_thumb(dirPath);
    },

    /**
     * 预热目录的图片清单缓存（侧栏进目录时后台调用，fire-and-forget）。
     * 使首次点图直接命中后端缓存，消除全量扫描延迟；失败静默（点击路径会自行扫描）。
     */
    warmupImages(dirPath) {
        try {
            const p = window.pywebview.api.warmup_images(dirPath);
            if (p && p.catch) p.catch(() => {});
        } catch (e) { /* 桥接未就绪等异常不影响侧栏渲染 */ }
    },
};
