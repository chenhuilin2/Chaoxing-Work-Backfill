export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** 拟人延时：基准值上下浮动 ±40%，避免固定节奏被判定为脚本 */
export function jitterDelay(baseMs: number): number {
  const base = Math.max(0, baseMs);
  const offset = base * 0.4;
  return Math.round(base - offset + Math.random() * offset * 2);
}

export function randomBetween(min: number, max: number): number {
  return Math.round(min + Math.random() * (max - min));
}
