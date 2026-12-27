"""
目录扫描模块 —— 提供文件系统浏览与图片列表接口。
对齐前端 §2 契约（见 note/前端现状记录.md）。
"""

import ctypes
import os
import re
import string
import sys
import threading
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from functools import cmp_to_key
from urllib.parse import quote

from PIL import Image

# 支持的图片扩展名（小写，含点）
IMAGE_EXTENSIONS = {'.jpg', '.jpeg', '.png', '.webp', '.gif'}


def _natural_key(name: str):
    """
    自然排序键：把文件名按「非数字段 / 数字段」交替切分，
    数字段转 int 比较（使 '2' < '10'），非数字段小写比较（大小写不敏感），
    模拟 Windows 资源管理器的排序顺序，避免字典序下 '10' 排在 '2' 前。

    re.split 带捕获组返回 [非数字, 数字, 非数字, 数字, ...]，
    奇数索引必为数字段、偶数索引必为非数字段，故各字符串同位置类型一致，
    列表比较不会因 int 与 str 混排而报错。
    """
    parts = re.split(r'(\d+)', name)
    return [int(p) if i % 2 else p.lower() for i, p in enumerate(parts)]


# —— 优先用 Windows 资源管理器同款排序函数 shlwapi!StrCmpLogicalW——
# 它同时具备：数字段自然序（与 _natural_key 等价） + 按当前 locale 的字符串序
# （中文在 zh-CN 下即拼音序），能跟资源管理器看到的前后完全对齐。
# 非 Windows / 加载失败 → 下面回退到 _natural_key（仅英文数字命名下与 Windows一致）。
_str_cmp_logical = None
if sys.platform == 'win32':
    try:
        _shlwapi = ctypes.WinDLL('shlwapi')
        _str_cmp_logical = _shlwapi.StrCmpLogicalW
        _str_cmp_logical.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p]
        _str_cmp_logical.restype = ctypes.c_int
    except (OSError, AttributeError):
        _str_cmp_logical = None


def _cmp_names(a: str, b: str) -> int:
    """两个文件名的排序比较：能用 Win32 StrCmpLogicalW 就用，失败回退到自然序 key 比较。
    返回符号即可（负/0/正），Python sort 不要求具体量级。"""
    if _str_cmp_logical is not None:
        try:
            return _str_cmp_logical(a, b)
        except Exception:
            pass   # 单次异常不影响后续，回退到自然序
    ka, kb = _natural_key(a), _natural_key(b)
    return (ka > kb) - (ka < kb)


def _get_drives() -> list[str]:
    """枚举 Windows 可用盘符，返回如 ['C:\\\\', 'D:\\\\'] 的列表。"""
    bitmask = ctypes.windll.kernel32.GetLogicalDrives()
    drives = []
    for i, letter in enumerate(string.ascii_uppercase):
        if bitmask & (1 << i):
            drives.append(f'{letter}:\\')
    return drives


def _parent_path(dir_path: str) -> str | None:
    """
    计算父路径：
    - '' (根级) → None
    - 'C:\\' (盘符根) → ''
    - 其余 → 截掉最后一段
    """
    if dir_path == '':
        return None
    norm = os.path.normpath(dir_path)   # 兼容正斜杠分隔、尾部斜杠与 '..' 段
    stripped = norm.rstrip('\\')
    # 盘符根 'C:\' 或 UNC 共享根 '\\server\share'：父级回到根级盘符列表 ''
    if (len(stripped) == 2 and stripped[1] == ':') or (stripped.startswith('\\\\') and stripped.count('\\') == 3):
        return ''
    return os.path.dirname(stripped) or ''


def _is_image_file(filename: str) -> bool:
    """判断文件名是否为支持的图片格式。"""
    _, ext = os.path.splitext(filename)
    return ext.lower() in IMAGE_EXTENSIONS


def list_directory(dir_path: str, base_url: str = '', thumb_base_url: str | None = None) -> dict:
    """
    列出目录信息（侧栏导航用）。

    参数:
        dir_path: 目录路径；'' 表示根级（盘符列表）
        base_url: HTTP 服务基础 URL（未传 thumb_base_url 时作为回退前缀）
        thumb_base_url: 缩略图专用 HTTP 服务基础 URL；None 时回退用 base_url

    返回:
        { path, parent, dirs, images }
        - path: 当前路径（'' 表示根级）
        - parent: 父路径（根级为 None；盘符根目录为 ''）
        - dirs: 子目录名列表（已排序）；根级时为盘符名（如 'C:\\'）
        - images: 图片对象列表 [{name, thumb_url}]（已排序）
    """
    if dir_path == '':
        # 根级：返回盘符列表
        return {
            'path': '',
            'parent': None,
            'dirs': _get_drives(),
            'images': [],
        }

    # 正常目录扫描
    thumb_base = thumb_base_url if thumb_base_url is not None else base_url
    dirs = []
    images = []

    try:
        # ③-1 os.scandir 一次遍历即得类型（自带缓存 stat），省掉逐条 os.path.isdir/isfile 的额外系统调用
        with os.scandir(dir_path) as it:
            for entry in it:
                try:
                    is_dir = entry.is_dir()
                    is_file = entry.is_file()
                except OSError:
                    continue
                if is_dir:
                    dirs.append(entry.name)
                elif is_file and _is_image_file(entry.name):
                    encoded_path = quote(entry.path, safe='')
                    images.append({
                        'name': entry.name,
                        'thumb_url': f'{thumb_base}/thumb?path={encoded_path}',
                    })
    except (PermissionError, FileNotFoundError, OSError):
        # 无权限或路径不存在，返回空
        return {
            'path': dir_path,
            'parent': _parent_path(dir_path),
            'dirs': [],
            'images': [],
        }

    dirs.sort(key=cmp_to_key(_cmp_names))
    images.sort(key=cmp_to_key(lambda a, b: _cmp_names(a['name'], b['name'])))

    return {
        'path': dir_path,
        'parent': _parent_path(dir_path),
        'dirs': dirs,
        'images': images,
    }


def list_first_thumb(dir_path: str, thumb_base_url: str | None = None) -> str | None:
    """只返回目录内自然排序第 1 张图片的缩略图 URL（收藏封面 / 目录悬浮封面用）。
    只收集图片文件名排序取首个，不构造目录列表与全量图片对象、不读图片头，
    URL 生成规则与 list_directory 完全一致（可直接共用前端封面缓存）。"""
    if not dir_path:
        return None
    names = []
    try:
        with os.scandir(dir_path) as it:
            for entry in it:
                try:
                    if entry.is_file() and _is_image_file(entry.name):
                        names.append(entry.name)
                except OSError:
                    continue
    except (PermissionError, FileNotFoundError, OSError):
        return None
    if not names:
        return None
    names.sort(key=cmp_to_key(_cmp_names))
    first_path = os.path.join(dir_path, names[0])
    thumb_base = thumb_base_url if thumb_base_url is not None else ''
    return f'{thumb_base}/thumb?path={quote(first_path, safe="")}'


def _read_size(file_path: str):
    """读取图片像素尺寸（仅解析文件头，不解码全图）；EXIF 旋转 90°/270° 的图交换宽高；失败返回 None。"""
    try:
        with Image.open(file_path) as img:
            w, h = img.size
            try:
                orientation = img.getexif().get(274)
            except Exception:
                orientation = None
            if orientation in (5, 6, 7, 8):
                return (h, w)
            return (w, h)
    except Exception:
        return None


def _size_pool_size() -> int:
    """并发读尺寸的线程数：IO 密集，取 CPU 核数若干倍并封顶，避免超大目录开太多线程。"""
    return min(16, max(4, (os.cpu_count() or 4) * 2))


# —— 目录清单缓存（见 doc/plan/性能审计与优化方案.md §4.3）——
# 读全部文件头占 list_images 端到端耗时 90% 以上（300 张 59~224ms），每次点击全量重做；
# 按「目录 + 目录 mtime」缓存结果：目录内增/删/改名文件必改 mtime → 自动失效；
# 图片被原地编辑（内容变、文件名不变）时宽高元数据可能过期——看图器场景极罕见，接受。
# LRU 封顶 8 个目录防内存膨胀；js_api 在线程池并发调用，需加锁。
# base_url / thumb_base 进程内恒定（启动时分配两个随机端口），一并入 key 防异常调用串缓存或缩略图端口错配。
_LIST_CACHE_MAX = 8
_list_cache: OrderedDict[tuple, tuple[float, list[dict]]] = OrderedDict()
_list_cache_lock = threading.Lock()


# —— 在途扫描登记（single-flight 去重）——
# 预热 worker 与点击路径可能同时请求同一目录：登记后后到者等先到者扫完再查缓存，
# 同目录并发只扫一遍。与缓存共用一把锁（登记/注销都是锁内瞬时操作，扫描本身在锁外）。
class _ScanJob:
    """一次在途扫描：done 供等待者阻塞，error 供等待者同步异常。"""
    __slots__ = ('done', 'error')

    def __init__(self):
        self.done = threading.Event()
        self.error = None


_inflight: dict[tuple, _ScanJob] = {}


def _scan_images(dir_path: str, base_url: str, abort_check=None,
                 thumb_base_url: str | None = None) -> list[dict] | None:
    """
    实际扫描：scandir 筛图 → 自然排序 → 线程池读文件头尺寸 → 拼 URL。
    abort_check 非 None 时（仅预热调用）按批检查让位：命中即取消未跑的批并返回 None，
    结果作废不缓存；正常点击路径不传，走 ex.map 原逻辑，行为不变。
    url 用 base_url（原图端口），thumb_url 用 thumb_base_url（None 时回退 base_url）。
    """
    # ③-1 os.scandir 一次遍历筛出图片文件（自带类型判断，省逐条 isfile）
    try:
        with os.scandir(dir_path) as it:
            names = []
            for e in it:
                try:
                    if e.is_file() and _is_image_file(e.name):
                        names.append(e.name)
                except OSError:
                    continue
    except (PermissionError, FileNotFoundError, OSError):
        return []

    names.sort(key=cmp_to_key(_cmp_names))
    full_paths = [os.path.join(dir_path, n) for n in names]

    # ③-2 线程池并发读尺寸：Image.open 只解析文件头（IO 密集，GIL 大部分时间释放），
    #     几百张时总耗时明显缩短；ex.map 保序；读不出文件头的损坏图保留占位（broken=True）不剔除，避免页码错位
    ex = ThreadPoolExecutor(max_workers=_size_pool_size())
    try:
        if abort_check is None:
            dims = list(ex.map(_read_size, full_paths))
        else:
            dims = []
            for i in range(0, len(full_paths), _WARMUP_BATCH):
                if abort_check():
                    return None   # 取消未跑的批；由 finally 的 shutdown(wait=False) 收尾，不被 with 阻塞
                batch = [ex.submit(_read_size, p) for p in full_paths[i:i + _WARMUP_BATCH]]
                dims.extend(f.result() for f in batch)
    finally:
        # 正常路径所有 Future 均已完成，立即返回；让位中止时也不等待在跑批，避免预热让位卡在 with __exit__
        ex.shutdown(wait=False, cancel_futures=True)

    thumb_base = thumb_base_url if thumb_base_url is not None else base_url
    results = []
    for name, full_path, dim in zip(names, full_paths, dims):
        encoded_path = quote(full_path, safe='')
        item = {
            'name': name,
            'url': f'{base_url}/image?path={encoded_path}',
            'width': 400,
            'height': 300,
            'thumb_url': f'{thumb_base}/thumb?path={encoded_path}',
        }
        if dim is None:
            item['broken'] = True   # 损坏占位：前端直接显示灰色损坏块，不请求坏图 URL
        else:
            item['width'], item['height'] = dim
        results.append(item)
    return results


def list_images(dir_path: str, base_url: str, abort_check=None,
                thumb_base_url: str | None = None) -> list[dict] | None:
    """
    列出目录中所有图片的详细信息（主预览区用）。

    参数:
        dir_path: 目录绝对路径
        base_url: 原图 HTTP 服务基础 URL，如 'http://127.0.0.1:8080'
        abort_check: 仅预热 worker 传入的让位检查；命中时返回 None（结果作废）
        thumb_base_url: 缩略图 HTTP 服务基础 URL；None 时回退用 base_url

    返回:
        [{ name, url, width, height, thumb_url, broken? }]（按文件名排序，损坏图保留原位并带 broken=True）
        - url: 原图 HTTP 地址（base_url）
        - thumb_url: 缩略图 HTTP 地址（thumb_base_url）
        - width/height: 图片像素尺寸（损坏图给默认 400×300 占位比例）
    """
    thumb_base = thumb_base_url if thumb_base_url is not None else base_url
    cache_key = (os.path.normcase(os.path.abspath(dir_path)), base_url, thumb_base)
    while True:
        # 缓存命中：目录 mtime 未变 → 直接返回上次结果（亚毫秒，省掉全部文件头读取）。
        # mtime 在扫描前取：扫描期间目录若有变动，下次调用 stat 到新 mtime 必不命中 → 重扫，保守安全。
        try:
            dir_mtime = os.stat(dir_path).st_mtime
        except OSError:
            dir_mtime = None   # 目录不存在/无权限：不缓存，下方 scandir 同样失败返回 []
        with _list_cache_lock:
            if dir_mtime is not None:
                hit = _list_cache.get(cache_key)
                if hit is not None and hit[0] == dir_mtime:
                    _list_cache.move_to_end(cache_key)
                    return hit[1]
            job = _inflight.get(cache_key)
            if job is None:
                job = _ScanJob()
                _inflight[cache_key] = job
                owner = True
            else:
                owner = False

        if not owner:
            # 同目录已有人在扫（预热 worker 或另一次点击）：等它结束后回环重查缓存。
            # 等待期间 mtime 变了 / 预热让位作废 → 缓存不命中，下一轮自己成为扫描者，不会重复劳动。
            job.done.wait()
            if job.error is not None:
                raise job.error
            continue

        # 扫描者：实际扫描；先写缓存再注销登记并唤醒等待者——顺序不可颠倒，
        # 否则等待者醒来时缓存未写、登记已销，会成为第二个扫描者（重复劳动）
        try:
            results = _scan_images(dir_path, base_url, abort_check, thumb_base_url=thumb_base)
            if results is not None and dir_mtime is not None:
                with _list_cache_lock:
                    _list_cache[cache_key] = (dir_mtime, results)
                    _list_cache.move_to_end(cache_key)
                    while len(_list_cache) > _LIST_CACHE_MAX:
                        _list_cache.popitem(last=False)   # 淘汰最久未用目录
        except Exception as e:
            job.error = e
            raise
        finally:
            with _list_cache_lock:
                _inflight.pop(cache_key, None)
            job.done.set()
        return results   # None = 预热被让位中止：不缓存；等待者回环后自行重扫


# —— 进目录清单预热（后台预热图片清单缓存）——
# 侧栏进目录时调 warmup_list_images：后台单 worker 预跑 list_images 焐热缓存，
# 首次点图直接命中，把全量扫描成本挪进缩略图生成那段用户无感的窗口。
# 让位两层：① pending 槽只留最新目录，快速切换时旧请求直接被覆盖（未开扫即丢弃）；
# ② 扫描中途来了新目录 → 批边界（≤64 张/批）中止当前扫描，不让旧目录阻塞新目录。
# 与点击路径的去重由上面 single-flight 保证：预热没扫完就点图 → 共享同一次扫描。
_WARMUP_BATCH = 64
_warmup_lock = threading.Lock()
_warmup_pending: tuple[str, str, str] | None = None   # (dir_path, base_url, thumb_base)，只留最新，dir_path 固定索引 0
_warmup_signal = threading.Event()
_warmup_started = False


def warmup_list_images(dir_path: str, base_url: str, thumb_base_url: str | None = None) -> None:
    """登记预热请求（瞬时返回，不阻塞调用线程）：只保留最新目录，旧请求被覆盖让位。
    thumb_base_url 需与点击路径传入一致，使预热写出的缓存 thumb_url 端口与点击完全相同。"""
    if not dir_path:
        return   # 根级（盘符列表）无图可预热
    thumb_base = thumb_base_url if thumb_base_url is not None else base_url
    global _warmup_pending, _warmup_started
    with _warmup_lock:
        _warmup_pending = (dir_path, base_url, thumb_base)
        if not _warmup_started:
            _warmup_started = True
            threading.Thread(target=_warmup_worker, name='list-warmup', daemon=True).start()
    _warmup_signal.set()


def _warmup_superseded(target: str) -> bool:
    """当前预热目标是否已被更新的目录取代（同目录重复请求不算取代，扫完正好焐热缓存）。"""
    with _warmup_lock:
        return (_warmup_pending is not None
                and os.path.normcase(os.path.abspath(_warmup_pending[0]))
                != os.path.normcase(os.path.abspath(target)))


def _warmup_worker():
    """单 worker 循环：每次取最新 pending 扫描；被取代的旧请求在取出前已被覆盖丢弃。"""
    global _warmup_pending
    while True:
        _warmup_signal.wait()
        _warmup_signal.clear()
        with _warmup_lock:
            req = _warmup_pending
            _warmup_pending = None
        if req is None:
            continue
        dir_path, base_url, thumb_base = req
        try:
            list_images(dir_path, base_url, abort_check=lambda: _warmup_superseded(dir_path),
                        thumb_base_url=thumb_base)
        except Exception:
            pass   # 预热失败静默：点击路径会自行扫描，不影响功能
