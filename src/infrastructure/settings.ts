import type { PanelPosition, Settings } from '../domain/settings';
import { STORAGE_PREFIX } from '../app-config';

export type { Settings, PanelPosition };

export const DEFAULT_SETTINGS: Settings = {
  delayMs: 1200,
  skipAnswered: true,
  dryRun: false,
  aiEnabled: false,
  aiEndpoint: 'https://api.deepseek.com/v1/chat/completions',
  aiKey: '',
  aiModel: 'deepseek-chat',
  aiBatch: 12,
  enableDrag: true,
  rememberPanelPosition: true,
};

const STORAGE_KEY = `${STORAGE_PREFIX}settings`;
const PANEL_POSITION_KEY = `${STORAGE_PREFIX}panel-position`;
const LAUNCHER_POSITION_KEY = `${STORAGE_PREFIX}launcher-position`;

function readRaw(): Partial<Settings> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Partial<Settings>) : {};
  } catch {
    return {};
  }
}

export function loadSettings(): Settings {
  const raw = readRaw();
  return {
    delayMs: clampNumber(raw.delayMs, 200, 20000, DEFAULT_SETTINGS.delayMs),
    skipAnswered: typeof raw.skipAnswered === 'boolean' ? raw.skipAnswered : DEFAULT_SETTINGS.skipAnswered,
    dryRun: typeof raw.dryRun === 'boolean' ? raw.dryRun : DEFAULT_SETTINGS.dryRun,
    aiEnabled: typeof raw.aiEnabled === 'boolean' ? raw.aiEnabled : DEFAULT_SETTINGS.aiEnabled,
    aiEndpoint: typeof raw.aiEndpoint === 'string' && raw.aiEndpoint ? raw.aiEndpoint : DEFAULT_SETTINGS.aiEndpoint,
    aiKey: typeof raw.aiKey === 'string' ? raw.aiKey : '',
    aiModel: typeof raw.aiModel === 'string' && raw.aiModel ? raw.aiModel : DEFAULT_SETTINGS.aiModel,
    aiBatch: clampNumber(raw.aiBatch, 1, 50, DEFAULT_SETTINGS.aiBatch),
    enableDrag: typeof raw.enableDrag === 'boolean' ? raw.enableDrag : DEFAULT_SETTINGS.enableDrag,
    rememberPanelPosition:
      typeof raw.rememberPanelPosition === 'boolean'
        ? raw.rememberPanelPosition
        : DEFAULT_SETTINGS.rememberPanelPosition,
  };
}

export function saveSettings(next: Partial<Settings>): Settings {
  const merged = { ...loadSettings(), ...next };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // 隐私模式下 localStorage 可能不可写，配置只在本次生效
  }
  return merged;
}

/** 读取某个位置记录；没有记录或数据损坏时返回 null */
function readPosition(key: string): PanelPosition | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const { left, top } = parsed as { left?: unknown; top?: unknown };
    if (typeof left !== 'number' || typeof top !== 'number') return null;
    if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
    return { left, top };
  } catch {
    return null;
  }
}

function writePosition(key: string, position: PanelPosition): void {
  try {
    localStorage.setItem(
      key,
      JSON.stringify({ left: Math.round(position.left), top: Math.round(position.top) }),
    );
  } catch {
    // 存不下就只在本次会话里生效
  }
}

function dropPosition(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

/** 面板（展开后的大窗）位置 */
export function loadPanelPosition(): PanelPosition | null {
  return readPosition(PANEL_POSITION_KEY);
}

export function savePanelPosition(position: PanelPosition): void {
  writePosition(PANEL_POSITION_KEY, position);
}

export function clearPanelPosition(): void {
  dropPosition(PANEL_POSITION_KEY);
}

/** 入口浮标位置：单独记，拖了浮标不该影响面板展开的位置 */
export function loadLauncherPosition(): PanelPosition | null {
  return readPosition(LAUNCHER_POSITION_KEY);
}

export function saveLauncherPosition(position: PanelPosition): void {
  writePosition(LAUNCHER_POSITION_KEY, position);
}

export function clearLauncherPosition(): void {
  dropPosition(LAUNCHER_POSITION_KEY);
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, Math.round(numeric)));
}
