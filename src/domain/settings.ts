export interface Settings {
  /** 每题之间的基准延时（毫秒），实际值上下浮动 40% */
  readonly delayMs: number;
  /** 已有作答的题目是否跳过 */
  readonly skipAnswered: boolean;
  /** 只预览计划，不写入页面 */
  readonly dryRun: boolean;
  /** 是否启用 AI 答题：默认关闭，需在设置页手动勾选后 AI 直连按钮才可用 */
  readonly aiEnabled: boolean;
  readonly aiEndpoint: string;
  readonly aiKey: string;
  readonly aiModel: string;
  /** AI 直连每批题数 */
  readonly aiBatch: number;
  /** 是否允许按住标题栏拖动面板 */
  readonly enableDrag: boolean;
  /** 是否记住上次拖动后的位置 */
  readonly rememberPanelPosition: boolean;
}

/** 面板左上角坐标（视口 CSS px） */
export interface PanelPosition {
  readonly left: number;
  readonly top: number;
}
