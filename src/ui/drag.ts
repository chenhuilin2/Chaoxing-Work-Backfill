import type { PanelPosition } from '../domain/settings';

export interface DragSession {
  /** 刚刚这次指针序列是否真的拖动过（用于抑制拖动后误触发的 click） */
  wasDragged(): boolean;
  reset(): void;
}

export interface DragOptions {
  /** 按住哪个元素开始拖 */
  readonly handle: HTMLElement;
  /** 被移动的元素 */
  readonly target: HTMLElement;
  /** 是否允许拖动（读设置，实时判断） */
  readonly enabled: () => boolean;
  /** 拖完后回调，坐标已按视口夹取 */
  readonly onFinish?: (position: PanelPosition) => void;
  /** 位移小于该值视为点击，不触发移动（浮标用，避免点一下就跑） */
  readonly threshold?: number;
  /** 纵向至少保留多少像素可见；默认 48（面板留出标题栏） */
  readonly minVisibleY?: number;
  /** 拖动过程中给 target 打 data-dragging 标记（面板用来禁用选中） */
  readonly markDragging?: boolean;
}

/**
 * 指针拖拽：按住 handle 移动 target，夹在视口内。
 *
 * 与「题目导出」脚本的实现保持一致（pointerdown 记录起点 → pointermove 改 left/top →
 * pointerup 落位），额外加了两点：
 * - `threshold`：浮标本身是按钮，位移不超过阈值时不能算拖动，否则点一下就被带偏；
 * - 用 pointer capture，拖到元素外也不会丢事件。
 */
export function makeDraggable(options: DragOptions): DragSession {
  const { handle, target, enabled, onFinish, threshold = 0, minVisibleY = 48, markDragging } = options;

  let startX = 0;
  let startY = 0;
  let startLeft = 0;
  let startTop = 0;
  let pressing = false;
  let moved = false;

  const apply = (left: number, top: number): void => {
    target.style.left = `${Math.round(left)}px`;
    target.style.top = `${Math.round(top)}px`;
    target.style.right = 'auto';
    target.style.bottom = 'auto';
  };

  handle.addEventListener('pointerdown', (event) => {
    if (!enabled() || event.button !== 0) return;
    const clicked = event.target as Element | null;
    if (clicked?.closest('button, a, input, select, textarea') && clicked !== handle) return;

    const rectangle = target.getBoundingClientRect();
    pressing = true;
    moved = false;
    startX = event.clientX;
    startY = event.clientY;
    startLeft = rectangle.left;
    startTop = rectangle.top;
    try {
      handle.setPointerCapture?.(event.pointerId);
    } catch {
      // 合成事件没有活跃指针，拿不到捕获也不影响后续 move
    }
  });

  handle.addEventListener('pointermove', (event) => {
    if (!pressing) return;
    const deltaX = event.clientX - startX;
    const deltaY = event.clientY - startY;
    if (!moved) {
      if (Math.abs(deltaX) < threshold && Math.abs(deltaY) < threshold) return;
      moved = true;
      if (markDragging) target.dataset.dragging = 'true';
    }

    const width = target.offsetWidth || (threshold > 0 ? 44 : 384);
    const maxLeft = Math.max(0, (window.innerWidth || 0) - width);
    const maxTop = Math.max(0, (window.innerHeight || 0) - minVisibleY);
    const left = Math.min(maxLeft, Math.max(0, startLeft + deltaX));
    const top = Math.min(maxTop, Math.max(0, startTop + deltaY));
    apply(left, top);
    event.preventDefault();
  });

  const finish = (event: PointerEvent): void => {
    if (!pressing) return;
    pressing = false;
    if (markDragging) target.dataset.dragging = 'false';
    try {
      if (handle.hasPointerCapture?.(event.pointerId)) handle.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    if (!moved || !onFinish) return;

    // 优先用 style 上的值：与松手时的视觉位置一致；0 位移时 style 为空，回落真实矩形
    const rectangle = target.getBoundingClientRect();
    const left = Number.parseFloat(target.style.left);
    const top = Number.parseFloat(target.style.top);
    onFinish({
      left: Number.isFinite(left) ? left : rectangle.left,
      top: Number.isFinite(top) ? top : rectangle.top,
    });
  };
  handle.addEventListener('pointerup', finish);
  handle.addEventListener('pointercancel', finish);

  return {
    wasDragged: () => moved,
    reset: () => {
      moved = false;
    },
  };
}
