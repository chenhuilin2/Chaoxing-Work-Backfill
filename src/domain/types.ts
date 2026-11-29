/** 页面题型。与学习通 qtype / typeName 一一对应，但用语义名，避免各版本数字含义漂移。 */
export type QuestionKind = 'single' | 'multiple' | 'judge' | 'blank' | 'essay';

export const QUESTION_KIND_LABELS: Readonly<Record<QuestionKind, string>> = {
  single: '单选',
  multiple: '多选',
  judge: '判断',
  blank: '填空',
  essay: '简答',
};

export interface ChoiceOption {
  /** 选项字母 A/B/C/D */
  readonly key: string;
  /** 选项正文（已做字体解码） */
  readonly text: string;
  /** 选项可点击元素（li / .answerBg / label） */
  readonly element: HTMLElement;
}

export interface BlankSlot {
  /** 第几空，1 起 */
  readonly index: number;
  /** 空位容器，用于定位该空自己的「保存」按钮 */
  readonly holder: HTMLElement | null;
  readonly input: HTMLInputElement | HTMLTextAreaElement | null;
  readonly editable: HTMLElement | null;
  /** UEditor 编辑器 id（学习通考试页每个空一个富文本编辑器） */
  readonly editorId: string;
  /** 学习通空位 dataId，如 8887247431 */
  readonly dataId: string;
}

export interface EssaySlot {
  readonly holder: HTMLElement | null;
  readonly textarea: HTMLTextAreaElement | null;
  readonly editable: HTMLElement | null;
  readonly editorId: string;
  readonly dataId: string;
}

/** 页面上的一道题：既是回填目标，也带着回读校验所需的引用 */
export interface QuestionTarget {
  readonly id: string;
  readonly qid: string;
  readonly number: number | null;
  readonly kind: QuestionKind;
  readonly kindLabel: string;
  /** 已解码、已剥离题号与题型标记的题干纯文本 */
  readonly stem: string;
  /** 题干归一化指纹（用于题库匹配） */
  readonly stemKey: string;
  readonly options: readonly ChoiceOption[];
  readonly blanks: readonly BlankSlot[];
  readonly essay: EssaySlot | null;
  readonly container: HTMLElement;
  /** 当前页面上已有的作答（选项字母 / 填空文本），用于「跳过已答」 */
  readonly existingAnswer: string;
  /** 是否具备回填条件（找到可点击选项 / 可写入控件） */
  readonly fillable: boolean;
}

export interface AnswerItem {
  readonly number: number | null;
  readonly qid: string;
  readonly kind: QuestionKind | null;
  /** 统一后的答案文本：选择题是字母（AC），判断题 TRUE/FALSE，填空用 ｜ 分隔多空 */
  readonly answer: string;
  readonly stem: string;
  readonly analysis: string;
  /** 来源标记：json / txt / csv / ai */
  readonly source: string;
}

export interface AnswerBank {
  readonly title: string;
  readonly items: readonly AnswerItem[];
  readonly warnings: readonly string[];
}

export type MatchStrategy = 'qid' | 'number' | 'stem' | 'order' | 'none';

export type PlanStatus = 'ready' | 'missing' | 'skip-filled' | 'unsupported';

export interface FillPlan {
  readonly target: QuestionTarget;
  readonly answer: AnswerItem | null;
  readonly strategy: MatchStrategy;
  readonly status: PlanStatus;
  /** 选择题目标字母（升序） */
  readonly keys: readonly string[];
  /** 填空题各空文本 */
  readonly values: readonly string[];
  /** 简答题文本 */
  readonly text: string;
  readonly note: string;
}

export interface FillResult {
  readonly targetId: string;
  readonly qid: string;
  readonly number: number | null;
  readonly ok: boolean;
  readonly expected: string;
  readonly actual: string;
  readonly message: string;
}
