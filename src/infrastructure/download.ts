/**
 * 让浏览器下载一段文本。
 *
 * 走 Blob + `a[download]`，不依赖 GM_download（那需要额外的 @grant 与 @connect，
 * 与「尽量少要权限」的原则冲突）。返回 false 表示当前环境不支持，
 * 调用方可以退回复制到剪贴板。
 */
export function downloadText(filename: string, text: string, mime = 'application/json;charset=utf-8'): boolean {
  try {
    if (typeof URL?.createObjectURL !== 'function') return false;
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);

    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();

    // 立刻 revoke 会让部分浏览器取消下载，留一点时间
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    return true;
  } catch {
    return false;
  }
}
