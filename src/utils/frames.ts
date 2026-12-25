/**
 * 同源 iframe 文档遍历。
 *
 * 学习通的章节练习 / 章节测验是「学生学习页 → 知识卡片页 → 模块壳 → 答题页」四层
 * iframe 链，题目在最里层。面板只在最外层窗口挂一份，扫描 / 回填都要靠这里把能进得去
 * 的同源子文档逐层收集起来；跨域 iframe 读 contentDocument 会抛错，直接跳过。
 */
const MAX_FRAME_DEPTH = 5;

export function collectDocuments(root: Document = document, maxDepth = MAX_FRAME_DEPTH): Document[] {
  const out: Document[] = [];
  const seen = new Set<Document>();

  const visit = (doc: Document | null | undefined, depth: number): void => {
    if (!doc || seen.has(doc) || depth > maxDepth) return;
    seen.add(doc);
    out.push(doc);

    let frames: Element[] = [];
    try {
      frames = Array.from(doc.querySelectorAll('iframe'));
    } catch {
      return;
    }
    for (const frame of frames) {
      let child: Document | null = null;
      try {
        child = (frame as HTMLIFrameElement).contentDocument ?? null;
      } catch {
        child = null;
      }
      visit(child, depth + 1);
    }
  };

  visit(root, 0);
  return out;
}
