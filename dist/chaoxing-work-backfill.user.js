// ==UserScript==
// @name         超星学习通 答案回填助手
// @namespace    https://github.com/chenhuilin2/chaoxing-work-backfill
// @version      1.6.6
// @description  在学习通作业/考试/章节测验答题页自动回填答案：粘贴答案、导入题库在本地完成；章节练习解析页自动读取正确答案到粘贴区，重做后一键回填；可选大模型直连（仅向白名单接口发送题目）
// @author       huilin
// @license      GPL-3.0-only
// @icon         https://pan-yz.chaoxing.com/favicon.ico
// @match        *://chaoxing.com/*
// @match        *://*.chaoxing.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setClipboard
// @grant        unsafeWindow
// @connect      api.deepseek.com
// @connect      api.openai.com
// @connect      api.moonshot.cn
// @connect      dashscope.aliyuncs.com
// @connect      open.bigmodel.cn
// @connect      api.siliconflow.cn
// @connect      api.groq.com
// @connect      api.mistral.ai
// @connect      generativelanguage.googleapis.com
// @connect      localhost
// @connect      127.0.0.1
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';
  const modules = new Map();

  function normalizePath(value) {
    const output = [];
    for (const segment of value.split('/')) {
      if (!segment || segment === '.') continue;
      if (segment === '..') output.pop();
      else output.push(segment);
    }
    return output.join('/');
  }

  function resolveRequest(parent, request) {
    if (!request.startsWith('.')) return request;
    const base = parent.includes('/') ? parent.slice(0, parent.lastIndexOf('/') + 1) : '';
    return normalizePath(base + request);
  }

  function define(name, dependencies, factory) {
    modules.set(name, { dependencies, factory, exports: {}, initialized: false, initializing: false });
  }

  function load(name) {
    const record = modules.get(name);
    if (!record) throw new Error('[Chaoxing Work Backfill] Missing module: ' + name);
    if (record.initialized) return record.exports;
    if (record.initializing) return record.exports;

    record.initializing = true;
    const module = { exports: record.exports };
    const localRequire = (request) => load(resolveRequest(name, request));
    const args = record.dependencies.map((dependency) => {
      if (dependency === 'require') return localRequire;
      if (dependency === 'exports') return record.exports;
      if (dependency === 'module') return module;
      return load(resolveRequest(name, dependency));
    });
    const returned = record.factory.apply(undefined, args);
    record.exports = returned !== undefined ? returned : module.exports;
    record.initialized = true;
    record.initializing = false;
    return record.exports;
  }

  define("app-config", ["require", "exports"], function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.STORAGE_PREFIX = exports.UI_HOST_ID = exports.APP_VERSION = exports.APP_NAME = void 0;
    exports.APP_NAME = '学习通答案回填';
    exports.APP_VERSION = '1.6.6';
    exports.UI_HOST_ID = 'chaoxing-work-backfill-root';
    exports.STORAGE_PREFIX = 'cwb:';
});
define("domain/types", ["require", "exports"], function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.QUESTION_KIND_LABELS = void 0;
    exports.QUESTION_KIND_LABELS = {
        single: '单选',
        multiple: '多选',
        judge: '判断',
        blank: '填空',
        essay: '简答',
    };
});
define("domain/settings", ["require", "exports"], function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
});
define("utils/text", ["require", "exports"], function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.normalizeWhitespace = normalizeWhitespace;
    exports.normalizeInlineWhitespace = normalizeInlineWhitespace;
    exports.normalizeStem = normalizeStem;
    exports.normalizeAnswerText = normalizeAnswerText;
    exports.sanitizeFilename = sanitizeFilename;
    exports.humanizeError = humanizeError;
    exports.truncate = truncate;
    function normalizeWhitespace(value) {
        return value
            .replace(/\u00a0/g, ' ')
            .replace(/[\t\r\f ]+/g, ' ')
            .replace(/ *\n */g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
    }
    function normalizeInlineWhitespace(value) {
        return value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    }
    /**
     * 题干归一化：只保留文字与数字，抹平空格、标点、全半角差异。
     *
     * 匹配题库时两边分别来自「页面（可能被字体混淆、含 HTML 残留）」与「用户题库文本」，
     * 只要保留语义字符，标点差异不应影响命中。
     */
    function normalizeStem(value) {
        return value
            .replace(/\u00a0/g, ' ')
            .replace(/【[^】]{0,12}】/gu, ' ')
            .replace(/[(（]\s*(?:单选题|多选题|判断题|填空题|简答题|单项选择题|多项选择题)[^)）]*[)）]/gu, ' ')
            .toLowerCase()
            .replace(/[^\p{Script=Han}\p{L}\p{N}]/gu, '');
    }
    /** 答案归一化：去掉「正确答案：」等标签，保留字母/中文/数字，统一大写 */
    function normalizeAnswerText(value) {
        return normalizeInlineWhitespace(value)
            .replace(/^(?:正确答案|参考答案|标准答案|答案|我的答案|你的答案|学生答案)\s*[:：]?\s*/u, '')
            .replace(/[，、,;；\s]+/gu, '')
            .toUpperCase();
    }
    function sanitizeFilename(value, fallback = '学习通答案') {
        const sanitized = normalizeInlineWhitespace(value)
            .replace(/[\\/:*?"<>|]/g, '_')
            .replace(/[. ]+$/g, '')
            .slice(0, 120);
        return sanitized || fallback;
    }
    function humanizeError(error) {
        if (error instanceof Error && error.message)
            return error.message;
        return typeof error === 'string' ? error : '发生未知错误';
    }
    function truncate(value, max) {
        if (value.length <= max)
            return value;
        return `${value.slice(0, Math.max(0, max - 1))}…`;
    }
});
define("utils/dom", ["require", "exports", "utils/text"], function (require, exports, text_1) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.isElement = isElement;
    exports.queryAll = queryAll;
    exports.firstMatch = firstMatch;
    exports.textOf = textOf;
    exports.parseLeadingNumber = parseLeadingNumber;
    exports.closestAny = closestAny;
    exports.isHidden = isHidden;
    exports.extractNumericId = extractNumericId;
    function isElement(node) {
        return typeof node === 'object' && node !== null && node.nodeType === 1;
    }
    function queryAll(root, selector) {
        try {
            return Array.from(root.querySelectorAll(selector));
        }
        catch {
            return [];
        }
    }
    function firstMatch(root, selectors) {
        for (const selector of selectors) {
            const element = queryAll(root, selector)[0];
            if (element)
                return element;
        }
        return null;
    }
    /** 元素及其自身的文本（去空白），用于题干/选项等短文本读取 */
    function textOf(node) {
        if (!node)
            return '';
        return (0, text_1.normalizeInlineWhitespace)(node.textContent ?? '');
    }
    /** 题号：优先「12.」「12、」，其次纯数字 */
    function parseLeadingNumber(text) {
        const matched = (0, text_1.normalizeInlineWhitespace)(text).match(/^\s*(\d{1,3})\s*(?:[.、．)）]|$)/u);
        if (!matched?.[1])
            return null;
        const value = Number.parseInt(matched[1], 10);
        return Number.isFinite(value) ? value : null;
    }
    function closestAny(element, selectors) {
        if (!element)
            return null;
        for (const selector of selectors) {
            try {
                const matched = element.closest(selector);
                if (matched)
                    return matched;
            }
            catch {
                // 选择器不合法时跳过，不影响其余候选
            }
        }
        return null;
    }
    /** 元素是否被显式隐藏（内联 display:none / hidden 属性），用于排除答题卡的隐藏模板 */
    function isHidden(element) {
        if (element.hidden)
            return true;
        const style = element.getAttribute('style') ?? '';
        return /display\s*:\s*none/iu.test(style);
    }
    /** 取元素上的数字 id（qid / dataId），要求至少 4 位，避免读到题号「1」 */
    function extractNumericId(raw) {
        const matched = (raw ?? '').match(/\d{4,}/u);
        return matched?.[0] ?? '';
    }
});
define("extractors/kind", ["require", "exports", "utils/text", "utils/dom"], function (require, exports, text_2, dom_1) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.QUESTION_CONTAINER_SELECTORS = void 0;
    exports.detectKindFromText = detectKindFromText;
    exports.detectKindFromNumber = detectKindFromNumber;
    exports.detectKindFromLabel = detectKindFromLabel;
    exports.readGroupHeading = readGroupHeading;
    exports.resolveKind = resolveKind;
    exports.parseNumberFromTitle = parseNumberFromTitle;
    /** 学习通历史数字题型（input[name="type<qid>"] / .TiMu[data]） */
    const NUMERIC_KINDS = {
        '0': 'single',
        '1': 'multiple',
        '2': 'blank',
        '3': 'judge',
        '4': 'essay',
        // 18 为口语题、26 为写作题，界面上都按简答处理；24 为选词填空，按填空处理
        '18': 'essay',
        '24': 'blank',
        '26': 'essay',
        // 9 / 10 在页面 syncAnswer 里和 2（填空）走同一条 answerEditor<qid><i> 同步路径
        '9': 'blank',
        '10': 'blank',
    };
    const KIND_PATTERNS = [
        [/(?:多选|多项选择|不定项)/u, 'multiple'],
        [/(?:单选|单项选择|选择题)/u, 'single'],
        [/(?:填空|选词填空|完形填空)/u, 'blank'],
        [/(?:判断|是非)/u, 'judge'],
        [/(?:简答|问答|论述|名词解释|材料分析|计算题|主观题|写作|口语|实验)/u, 'essay'],
    ];
    function detectKindFromText(...values) {
        const text = (0, text_2.normalizeInlineWhitespace)(values.filter(Boolean).join(' '));
        if (!text)
            return null;
        for (const [pattern, kind] of KIND_PATTERNS) {
            if (pattern.test(text))
                return kind;
        }
        return null;
    }
    function detectKindFromNumber(value) {
        const key = (0, text_2.normalizeInlineWhitespace)(value ?? '');
        if (!key)
            return null;
        return NUMERIC_KINDS[key] ?? null;
    }
    /** 题号常常自带题型标注：`1. (单选题, 1.0分)` */
    function detectKindFromLabel(label) {
        return detectKindFromText(label);
    }
    function readHiddenValue(container, selector) {
        const input = container.querySelector(selector);
        return (0, text_2.normalizeInlineWhitespace)(input?.value ?? '');
    }
    /**
     * 向上 / 向前找最近的题型分组标题。
     *
     * 答题页把「一. 单选题（共4题）」渲染成与题目块同级的 `h3.newTestType`；试卷页用
     * `h2.type_tit` 且包在 `.mark_table` 里。两者都在题目块的**前面**，所以先看前兄弟，
     * 再逐层向上找，命中即止。
     */
    function readGroupHeading(container) {
        let node = container;
        for (let depth = 0; node && depth < 5; depth += 1) {
            let sibling = node.previousElementSibling;
            for (let step = 0; sibling && step < 12; step += 1) {
                if (sibling.matches('.newTestType, .type_tit, .mark_item > .type_tit')) {
                    const text = (0, dom_1.textOf)(sibling);
                    if (text)
                        return text;
                }
                sibling = sibling.previousElementSibling;
            }
            node = node.parentElement;
        }
        return '';
    }
    /**
     * 判定题型，按「最权威 → 最兜底」的顺序：
     *
     * 1. 隐藏域 `typeName<qid>`（服务端渲染，几乎不会错）
     * 2. 隐藏域 `type<qid>` 的数字题型
     * 3. 题干里的 `【单选题】` / 题号后的 `(单选题, 1.0分)`
     * 4. `.TiMu[data]` 的数字（作业页把 qtype 挂在容器上）
     * 5. 分组标题
     * 6. 从控件反推（radio/checkbox/输入框）
     *
     * 第 1、2 步都要求名字里带 qid，避免读到别的题的隐藏域。
     */
    function resolveKind(container, qid) {
        const candidates = [];
        if (qid) {
            candidates.push({
                value: readHiddenValue(container, `input[name="typeName${qid}"]`),
                source: 'typeName',
                kind: detectKindFromText(readHiddenValue(container, `input[name="typeName${qid}"]`)),
            });
            // 作业页（实验题那一类）没有 typeXxx，只有 answertypeXxx；数字口径与 typeXxx 一致
            const numeric = readHiddenValue(container, `input[name="type${qid}"]`) ||
                readHiddenValue(container, `input[name="answertype${qid}"]`);
            candidates.push({ value: numeric, source: 'type', kind: detectKindFromNumber(numeric) });
        }
        const markerText = [
            (0, dom_1.textOf)(container.querySelector('.newZy_TItle')),
            (0, dom_1.textOf)(container.querySelector('.colorShallow')),
            (0, dom_1.textOf)(container.querySelector('.question-type')),
            (0, dom_1.textOf)(container.querySelector('.type_tit')),
        ]
            .filter(Boolean)
            .join(' ');
        candidates.push({ value: markerText, source: 'marker', kind: detectKindFromText(markerText) });
        const timu = container.matches('.TiMu') ? container : container.querySelector('.TiMu');
        const timuData = timu?.getAttribute('data') ?? '';
        candidates.push({
            value: timuData,
            source: 'timu-data',
            kind: detectKindFromNumber(timuData),
        });
        const heading = readGroupHeading(container);
        candidates.push({ value: heading, source: 'heading', kind: detectKindFromText(heading) });
        for (const candidate of candidates) {
            if (candidate.kind) {
                // type / answertype / timu-data 存的是数字编码，直接当标签会显示成「简答题 · 4」；
                // 有可读标注就取标注，没有就留空，让标签只显示题型本名
                const numericSource = candidate.source === 'type' || candidate.source === 'timu-data';
                const label = numericSource ? markerText || heading : candidate.value || heading;
                return { kind: candidate.kind, label, source: candidate.source };
            }
        }
        // 兜底：从控件形态反推
        if ((0, dom_1.queryAll)(container, 'input[type="checkbox"]').length > 0) {
            return { kind: 'multiple', label: '多选', source: 'dom' };
        }
        if ((0, dom_1.queryAll)(container, 'input[type="radio"]').length > 0) {
            return { kind: 'single', label: '单选', source: 'dom' };
        }
        const optionTexts = (0, dom_1.queryAll)(container, '.answerBg, .Zy_ulTop > li, li[role="radio"], li[role="checkbox"]')
            .map((option) => (0, dom_1.textOf)(option))
            .filter(Boolean);
        if (optionTexts.length === 2 &&
            optionTexts.every((text) => /(?:正确|错误|对|错|√|×|true|false)/iu.test(text))) {
            return { kind: 'judge', label: '判断', source: 'dom' };
        }
        if ((0, dom_1.queryAll)(container, 'textarea, [contenteditable="true"], input[type="text"]').length > 0) {
            // 没有题型标注又有输入框：题干短、单空按填空，多行按简答
            const editable = container.querySelector('textarea, [contenteditable="true"]');
            if (editable)
                return { kind: 'essay', label: '简答', source: 'dom' };
            return { kind: 'blank', label: '填空', source: 'dom' };
        }
        return { kind: 'single', label: '单选', source: 'fallback' };
    }
    /** 页面上是否出现了「可作答」的题目容器（用于判断是否挂载面板） */
    exports.QUESTION_CONTAINER_SELECTORS = [
        '.singleQuesId',
        '.questionLi',
        '.TiMu.newTiMu',
        '.TiMu',
    ];
    function parseNumberFromTitle(container) {
        const index = container.querySelector('i.fl, .mark_name > i, .index, .question-index');
        const fromIndex = (0, dom_1.parseLeadingNumber)((0, dom_1.textOf)(index));
        if (fromIndex !== null)
            return fromIndex;
        return (0, dom_1.parseLeadingNumber)((0, dom_1.textOf)(container.querySelector('.Zy_TItle, .mark_name')));
    }
});
define("extractors/cxsecret-table", ["require", "exports"], function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.CXSECRET_GLYPH_TABLE_B64 = void 0;
    /**
     * font-cxsecret 字形哈希解码表（自动生成，请勿手工编辑）
     *
     * 生成命令：python tools/gen-cxsecret-table.py --pkl <dir>
     *           python tools/gen-cxsecret-table.py --font <byte-compatible.ttf>
     * 数据源：(pkl 便利路径)
     *
     * 布局：每条 6 字节 = [sha1(glyph bytes)[:4]][真实汉字 BMP 码位 2 字节大端]，按哈希键升序。
     * 覆盖：U+4E00–U+9FA5 共 20902 字，4 字节键经生成器校验无冲突。
     *
     * 说明：本表是对字体字形数据计算得到的「哈希 → 码位」事实性索引，不含任何字体轮廓数据
     * 或第三方源代码。上游字形数据来自 Source Han Sans（SIL OFL 1.1，Adobe）。
     */
    exports.CXSECRET_GLYPH_TABLE_B64 = `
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
A+RNkIpoA+Rk7FhiA+c743GkA+emf3W1A+e55XXHA+4x+IGVA/HmYIIvA/J31GDpA/KD51hRA/RDyWiwA/TtyVTSA/bJolXzA/h0
fZACA/h5+p3kA/jR7pMzA/zxmofKBAJQa1p3BALGeIfOBARX35TKBAgxqJUABArDxHkXBAuu8WUxBA2Pb1ChBBDKtI0hBBG473a8
BBJKX2gRBBaEiFrkBBbfr4P4BBfIUp27BBhYF1jNBBzYoW6lBB6S9XWBBCDmY4WABCNxEG5vBCQzuoGqBC5673P0BDykFpUeBEfq
tI40BE9AOWC7BFWG0ZLfBFpr1lBLBF3KXptcBF97m4LJBGhQpnOWBG1WT22hBHSxc5FcBHacomtTBHdW3JkaBHoiV3pZBHtdapSJ
BHtfOGxbBHxD71X2BICOoV97BINbqHm+BIO57VOeBITtdIWxBIZV9GwlBIjByXADBJZv8pdBBJctBlwOBJuYAmklBJ4bJXngBKBd
SHFbBKCu9Gf1BKIG509fBKiJPE+7BKk/uYmuBKmnU5KdBKpRhlMLBLEzG5m0BLE3WoXCBLxQclaIBMNUM3mqBMdGYmkcBMd7T1Nz
BMfk3pbLBMf/RZS1BMkqP1WbBM1uPU6OBNLusmEkBNh/am+yBN6XYW8TBOSGGmDkBOjkPHEeBO+N9357BPLF75SSBPVVsIcvBPWl
T4/MBPirPV2wBP0KJpXoBQC2C3XrBQIJFH7tBQJjSH5wBQNb95hyBQPN/G84BQd9d52pBQf8V5vTBQq4tH9GBQuPR09iBQ2DzXoD
BQ69+neOBRCB+J0BBRIZOJSYBRIxSZshBRYv7pL1BRjN+YS8BRvKiXusBR9Na2uSBSCOI1bXBSCPpJx/BSMavJ49BSYsN5KwBSgM
r1dABSgd5pGoBSoP95vSBSvhWWjXBS1QM2uVBS4e+GZKBTefq5PgBThO92rqBThn9od1BTs6XIz3BT8uT1WvBUFGGIcHBUM7WWpf
BUdW5plFBUlPTVMfBUtF0ld7BU2PN2dwBU9S1VqABVAUKo/EBVEfFX6dBVKsn5M3BVk1j1A/BVlRt3K0BVnyopULBVvFp44XBV6y
vWmBBWO/1Ze5BWiXmZmHBWpkEl1SBW3jKnVOBW+M415/BXCsiZ6uBXb4m3rUBYGGt4F3BYGyhFW8BYQhiGawBYU6yFTeBYd6sJfN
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
K7ryYYIRK7x7G3wCK7/sxGZqK8SYjX1dK8a9IX5OK8pbpp5jK8tSIJaNK83yqVFdK872VZRdK9JDD5HZK9m0XYpEK9rnzF/XK+IP
tmq6K+Ktg4XOK+OmlYAmK+Y2tX0RK+wFzZ6YK/YRN5SxK/o9yFb0LABvcJ0uLALsPJy/LAn4uW7JLA5M5ohiLA851mI0LBMILnAm
LBfPv3NeLBl+mWP+LBsBimr1LBtAzWgHLB3ajGCqLCCc2YoxLCRnQ2J9LCuit1bRLDDOIlazLDDhUJafLDUImlqRLDd3LFdgLDq+
cF+fLDtryZNSLDxM8nWfLDzx1mTXLD3jLFwZLD5HA1L2LD9v/HE2LEYkbJoaLEauH3glLEcqF4ONLEeVVJWYLEl2Nlu4LE3SO59u
LFAec3NULFB2UJN7LFCgPJ1wLFDXHZ05LFNai4eYLFzVKXoLLF7fh10pLF+02HETLGKJA1KiLGUEJlkGLGZ61pScLGfK7k5JLGiw
Kn+tLGz9FE6bLHMTDXB2LHOYT3soLHc5C2zsLHfNVXEiLHmY/YXiLHmbIIjKLHpSK5edLH6EvJ+dLIc4/Jf5LIoepZbMLI9dIleq
LJC5nI9ZLJE7FVGFLJaybo3ZLJfDg5tWLJlVP4XoLJzGq4ZmLJ8c/31YLKNxC4vdLKRIdIg5LKYEB3vNLKfciHhWLKu6sn8eLLCR
DIEULLzu9GydLMRHAFBHLMYrxFYcLNEHEpruLNNWUJkxLNQYBXmILNaBDFSvLNbiU5JyLNcL0I6NLNx/BU/kLOOS5VmZLOTs+4oF
LOZmXW9nLOkjEmYbLOz/uY9mLO97uXxDLPAIG3L+LPPZi2nlLPTkBZOaLPXsn2eDLPa7r3SrLPdcO4hYLPhOSoKaLP+J1l1lLQbR
1GNRLQfSMJPbLQq9iHa/LQtlT58nLQzZOFZ8LRHNJVWtLRX1+12HLRaEV2LuLRaVin8vLRcykHQyLRkLCFBELRupXmB9LRveWFZ4
LR3G9WjjLR/IOoHyLSNLbZTHLSyk5JbYLTC5n2y5LTEObYP/LTK6iW3jLTRRK1H3LTewc3F0LTlUtIUPLTtFEpN0LUHkE5gLLUas
i5fJLUa+En12LUtW/lfYLU02Hm1aLU1kKoJuLU5zTnaqLVaOBY2+LVhel2tILVytFogHLV2UdZLsLV9kP5h1LWJF5VUVLWJvAnKz
LWQ2OJfmLWjpgIIVLYJA1FrPLYK9+1ISLYWLfpE4LYrcBmMsLZQkgJVFLZbGEnOoLZkcBJ2fLZmjY5oHLZniaF0NLZwL7FrsLZ2Q
9lkRLZ3R6mGmLaHKy5W8LaaT3pjYLah27lA2LalAdFCWLatxXGFgLazG1p9RLbEnA1BkLboxlm0QLcMcyY7DLcMyPZGXLcaIl2Gd
Lcr54mReLc3dZFGiLc36Dl2BLc7BFlWfLc9cy2/4Lc/PIV5iLdPy44OmLdRrAG2VLdTeoWuCLdWAYZIyLdXc4ZmhLdaKjpLMLdnL
TVhBLdux8WLDLd3a93kQLd/wXXdhLeFTuGysLeNltZipLeOCkWF1Leb5elFWLecZTZimLedCp3m4LeqO5WqCLex0fn8ULe3In5IW
LfWwSmO0Lfhq+JU5Lfz+zI8rLf4w+mQtLgHlUYcILgMOM4asLgj0p19iLg59PI7OLhPebFRoLhWhlpKjLhcbm16XLhjYdHrRLhsE
j4H0Lhw38pS0LiZs+omGLifOmpGMLiml+p93LiqvdnxsLituSILNLi4BQoDsLjB9CHOvLjJ4ilGoLjLqiYT4LjQSOpM2LjW52G8S
LjY223odLjnhaGLGLjq2856JLj/iqoC4Lkf0HoQ0Lk4JlJ9eLlH+/V9TLlXQjplwLlXV5lDkLllNxpdWLlmZJU6dLlySml5VLmV6
qnK+LmfRQIPnLmtelHDXLm6ekYInLm6mupbhLnVl8nEpLngfBI46LnyzN5yILn94tIjALoFYBJsSLoL6j5H0LoPJy56CLoQFyVTi
LoYjZVRGLogqPHYvLotn3FcaLpSm4WVULpYT9lmaLpzJoJP1Lpzzol8VLp113nuWLp2LYFzcLp/p5ICJLqGp2Y1lLqM3SE5RLqr+
uoFaLq/UQYHdLrP4NHIbLrlQv3SXLr+lvXgqLsQztI32Lsd7DJYXLsfFslocLsjeoowtLswtelYOLs2S/40QLtERM5oVLtLXh33i
LtRaxFJ9LtXC1ZHzLtmgK4jXLuAWO3H6LuGPDpjeLuHYxFgoLuY6e5+lLugTc40CLukxp5YjLukzcXQoLuttlX7ALu5TeofXLvA5
44hvLvMju1zyLvO3xU71LvRgYVNkLvhDdo1+Lvhs4IFGLvlcemsVLvqtdVqCLv69XYuELv/RzZQ5LwSNXY8gLwiKd55uLwi1EHxU
Lws0ZFQuLxZx+GIMLxbATHdZLxl3E1e1LxsDg1paLyQq/GVNLyeuElvrLyfYvoSbLyo71mjpLys3zpPKLzD4yVYkLzGiBFE7LzgU
7V0lLzly+lXcLzwJcoVQLz0JCk/KLz9IFFrbL0G39F5EL0HkuG3AL0MxCISwL0Q49IiPL0ToT4W1L0bLQ5mBL0xWO2YVL00LYpBy
L02Q3ZZ7L1COhWmWL1UZWGKNL1eO81ZRL1ejtp8HL1hECnstL18neJT4L2AJ825rL2HhD1nAL2hJnn1/L2rKNZC/L2zKGFE2L3BT
LG2aL3U0rXqzL39xoZ9rL4EPbn/xL4Fx640NL4Wr/4+lL4X1Clq2L4ZOQnq8L4awR3VIL5C+wIN0L5WvRU+ML5ZY0ngwL5auWpVZ
L5nTQYp4L5nwvGrTL5+ZpXeHL6PT/mjSL6b/hnchL63bdn7CL63slGXFL7BTJ2g3L7gKxpI3L79UFVhnL8RWLX+dL8WUOo5CL8r2
ho3dL80eDnKCL8/nFFbEL9NbMpLpL9hY54NpL9sQ84w1L913uWhmL99/QZhRL9+qsInBL+jxqXlDL+uMOFUlL/Jbr5GeL/WZv3sO
L/tBRVKCL//rs3PZMAOu7F4pMAidtVt/MA/sRJerMBIwqXjpMBRLxGW9MBYjcW3kMBuVmlurMCA391k5MCSKb2qZMCfjGGXPMCmO
K2zvMCnueofBMDZe947vMDfxcJZiMDjseJIEMD9E01x2MEAHNJ2aMEPsHk8qMEQwqHyOMESarHMXMEXvKF07MEhkFFyAMEkP+V85
MEuCUFBqME3Nm1LfMFARBnUdMFfIWpB2MFlVdJ50MGNQNn03MGi1dHhLMGqrypARMGsaYFu2MGvH+opdMG7ztWLJMHLEvFu+MHaw
umsGMHk15WaCMHoX7Gw/MHvDuo2wMIHDJIhIMINWypABMIwac2akMJMmJZzbMJU1bo0yMJVxDFl5MJYEipfkMJf+4XvOMJiJOJlN
MJlHWGdoMJtcPY/qMKJVmF5oMKRWLmSxMKR2SZURMKyY5GgsMK6OUnNoMK9Om13lMK/eG4jZMLAQxVq1MLIa0m8QMLIpuYqHMLKC
bXgfMLX7lXTsMLehWJoTMLoldFxyMLv+KlqvML25R1FQML6Aw3QaML7ssFz9ML7uYWfxML8TBW6HMMBpWmZ6MMLkDImDMMt7Vmd3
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
OAjiYoCWOAomCFLyOAp7ZX/ROAzCznUHOBPjN1DGOBSZA1PsOBblT5WROBwEpmhTOCMUgG9JOC6neVI5ODA45WATODF7RYFeODGe
kIqIODIWQ3P6ODdVlZS8ODjGQVjbODmxl1D4ODnbyn/XODuz/Z10OD6uBFQpOELJ0HeaOEQVdmyCOEYA33iPOEmmtlWBOEtEsoci
OE1kxIBdOE7knHZiOE/JKH8HOFOggY9jOFgr82ChOGSkP5ZoOGXKxJ9cOGhiNokrOGjCcIePOGnB1JKfOGolZmtMOGyEnGjJOIMN
2Y72OIMnenyyOINoBnu2OIqv7WPGOJRbdIXUOJwN6ZtkOKMQO1m+OKQU0F5GOKiYc3VDOKpRylugOLIYo3qwOLeNcozzOLh8V5Hj
OL9CPlVfOMSmb5UPOMbSCoJtOMrrf4V4OMsCaplSOMwj1mJBONiI12P3ONixnnAqONrqtFLZONysEY9xON8IC2BEOOMPT1uaOOcQ
p3zJOOdnG1JCOOefd1S0OOrcnFTGOPHjJYcKOPNHpWDZOPjA8WZROPkH+VQ/OP0aZJaxOP06H4xAOQBYkE+oOQOa+HlZOQTqY1qY
OQlHhJCkOQwRBXOSORBmFV04ORHgvmUqORRBMo2GORrUzHaMOR0GlHvYOSEvMGHuOSLJJ3ulOSN2fGxEOSZhzochOSzMf3VgOS0C
lJkVOTTYNmF3OTc2kmuYOTdRa5o/OTe8NH7gOTnRTW7mOTpyhmi2OTze+m+TOT4w2Gt0OT+aI57WOUZK+5QKOUsbLIbAOU48VW9s
OU6ulpGQOU7j/2IVOVfIV1VCOVgRxVBCOVliupFqOVmUs2N/OVrFBIf1OVujAXMLOVx9L1AKOV3INWw8OV4lJYaiOWXgd4pbOWet
MJiaOWhZDHx5OWtCm1YYOWtl15VQOWulyXGBOXKX4In9OXNY3IjcOXW9Vmo9OXgjb3lwOXiOAZrTOXj7o1qfOXn/B1ghOX279pKy
OX3BKJ0EOYOmJpkjOYYyr4juOYZmLICCOYmpZnFAOYsx3pewOYtkzm1MOYx8SWQdOZJOaIfFOZ+D8ZkiOaHu8VwVOaJm3FJaOapN
z2UDOarOZ3UhOa25X5xlOa3cYWbCObXxgk79ObqwNXyRObtQClExOcKxXk91OcV9iYFZOdM/mFwxOdaKgm8yOdo4S4LhOeBTZmnL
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
WpPCSFDFWpVarpmTWps7mpG3WpwzSZMvWpyGGV5HWqZb935EWqdSnF8iWrfCwW8vWsIrhJ58WsL5M1QIWsPIiJQ4WsiEcU4+Wswx
BpzMWs3pZ3+9WtMZSpP+WtRC9YsNWtt4J3v7Wt/fSpQvWuI1h4pHWucM3ZncWuxXfH5iWvG0n3GiWvKhm3BTWvK1zFGCWvUSonuM
WvY7zU5xWvfN2JIZWvobYpo1WwAjolc5WwhW1pt/Wwm7rYdtWwz5x430Ww0TUXDAWw2TeJEzWw5755GKWw/NgFQeWxE4iV+pWxF3
zVs1Wxh+65oGWxicb1ABWxlhUnZAWxrRYYdoWx4eRViYWx5rIVYdWyW8kY09WyoR7odNWypcRlK+WyuJQozQWzJjNWPkWzNc8Wf7
WzWE8HUKWzcjF3YaWzkJAWEBWzxh0pnZWz3hKpqIW0KU82TbW0S9+JVhW0Ub9IFcW0knc3jmW1Ad/FKUW1FLcIYRW1k8lGNtW1+h
fGfkW2HLa4N9W2LI3JqwW2PGonQiW2SJm26iW2WycXAcW21oqZf6W28qLmKzW2+Sop8XW2/3gIJVW3PU8VpdW4PrupJvW4TVnITZ
W4ZySXRqW4aWJY5hW41tL53jW45BvV3xW5OLxVeMW5eYT3AnW5vcvGciW6GHplDjW6Xe91khW6Yp3nIXW6Z0k3zzW6tiRHF8W62T
wYsRW66gSmpxW7Ck/V7PW7E/ZIjnW7JrM3ffW7gEBVoFW7+Qwl76W8MdG2q9W8SWlGo4W8gyPVIWW8j1YmaWW8m+VmPLW8r+6GlH
W8spbo2xW890JG09W9Fg2ZuWW9LmcWm6W9Nq4GYNW9epS3RBW+cXzWH8W+ktvVcjW+0qUWicW/OS/465W/VAvl2jW/Yb4mQRXAIY
Jo+UXANmw2GlXAOSYXc+XA2NgHb+XA3wF4WfXA+XO5tyXBNpc3kxXBRXuYibXB7lJIEdXB8uGW3BXCZYPm7BXCeaTHkjXCoLhI/x
XC7+RZGpXDjSjFYvXEEoemCxXEGOqV1ZXEHWPHsMXE7X0pVdXFhHbWUWXFpk0VjUXF9PEWbpXF+x51dqXGBhQIGuXG3C6HCjXHJy
jl6ZXHQUSH1pXIhANWCaXIsocoizXIzN7288XI+iJ2/VXJE96ZPuXJGo048+XJHjOVIIXJQhOHiXXJYdqoAnXJmP6YWbXJyZS2Nr
XJy2hGxSXJ/U6259XKE8PlTlXKMkV4/9XKVD02C8XKbaiWPZXLPjl4SLXMFn758OXMIs/GPdXMXcEph6XMiDtZXbXMmdx4Z3XMpB
6nrlXNqckZaRXNzUCYuqXOoqgoYXXO3rB3Q7XO7RNZF1XO8DzlfhXO+FgmoMXPT7uYiGXPatGJvaXPehz3N1XP1Nd597XP/XTX61
XQMfrHJcXQPbuJv0XQglVFHjXQmMBGrMXQpSlYA3XQp6RHNNXRBLjVGSXRRobpG/XRYzLoDEXSq312TDXSsMrXI0XSwpCWa5XSzq
tX1vXTdGlHTUXTuHiV7dXT4TvJlQXT+bmVAZXT/6B5sHXUFUMWRNXUGwZ15jXUQBi5d2XUVnG3F2XUj3G11aXU1BKVHfXU5SPX1l
XU7262iAXVF5K4VRXVZo/IXLXVcU24NmXVu/EH+IXWKEeFztXWP7N4LBXWkFOVWWXWutHIgeXXKzG1VjXXN6r3LIXXaDYYUuXX+W
FHosXYA6OIZDXYTRG06SXYVfiJp4XYdmlJMwXYfZrnRMXYjXmmwbXYppFZHBXY76fGMyXZOo1lw/XZaXklxAXZymGGC9XaQSBonm
XaXAzlW0XaX2aWpMXakTrGVIXalTXIDfXa3zjnWNXa5VsWyDXa7Mx1bZXbBwBmUTXbfWh2GqXbpq+4alXb/9s1OdXcDQYW1XXcPK
zJcJXch9iVdmXcniqVMTXcwGU5eKXdK3qmw4Xdb9dGI8XdlHUotXXdxB02V6Xdx7X1u/Xd7YD39gXeAcPV6cXeCbYn2DXeFHj4Mi
XeiUDFgVXe2x3pSOXe278X6+XfLeG4jPXfQadY6fXfRzUYISXfZUCGnzXfeUFZcqXfka+WJOXfnoDlA9XfuK/I61Xf85qnGvXgEW
YIeZXgPPSFJhXgSDsVb1XgTPIHMJXgYyi1LwXgZW6ZVEXgpC5oZ5XgwC1o6HXgy17m6fXg5ACImqXhHf8psLXhHhkoJlXhMX2G/q
XhTsUXImXhcdcnKFXhexjJhcXhmQnXXKXhmn8mf6Xh429XY5XiqTsITjXjCHHXZDXjkHqmloXjx+YGZkXj+L3mH7XkLdkljiXklS
alioXkvpV12CXlCbK5FrXlcEtFlOXlcQem8MXl4nNYEBXl8qcJ6IXmAFJXZ1XmRk02KWXmohx1AeXmuEkmUPXm3dq2FKXm4o0FNy
Xm66LJavXnG3TWI6XnPN/WCIXnP6TmktXnRw5G2yXnqn7JL0Xn5V552ZXoEVpWkkXoVpy1w3XoWKHZnnXoXsSZ07XossWZGkXow8
/mD5Xo44zpN1XpBR/l5aXpb3S1BJXpt82ZK3Xp93gZ9hXqFOd1+oXqQwS4rMXqbr3H/2XqdjXWMTXqkR2XYiXqunP3TuXqxp7ZRH
Xq5Gc1LYXq7MgZLVXrbaynWaXrcCC3ZLXrcwTHcmXrdFfE/9Xrg7VHVCXrg+Zn94XrkCLpRhXrmCXZw7XroUWWFJXr3JTXCvXsAI
5mh7XsQAu11fXsX5Vl1JXs0SsmAOXs3NzoyzXtMah5QuXtQ964eWXtVTim8DXticjXKQXtv+EVWjXt6BVE+dXt+7Q5mRXuD3pIpf
XuD841QYXuHDjZFVXuNotXJGXuPosZ+NXuWboW3gXus/0GLvXutPFY1rXu2Ov4HVXu4NHYagXvIAxZ6pXvuNTHQGXvumBm2+Xv8d
X3CoXv+XxmJqXwAyz2nqXwDaWItuXwHC54BaXwWLm23nXwh2x2r0Xwp4b1n1XxTmsFbIXxqRTlF+XxtxeprFXx+7foo5XyRVgHKb
XyTGr23yXyVy3le4Xyli+XFpXyoaiWz/XyshH3suXyuPRZkdXyw7QFq3XzMk52MoXzhablUQXzyr62l1Xz8H8WWYX0LZWn5mX0RT
xJp3X0Vra4ceX0lSz5HGX000olB9X1M+m3oYX1eQJYvgX1puhlsYX15jbmY1X2Bt5pEIX2FSvYMyX2Vh32g+X2W1N1vJX3DCX3rv
X3LJYVCMX3VnrJY/X36CzIpJX4Es+IJHX4QwZHbbX4aCaXZIX4n/mYUqX46t0or3X48qsVziX4/na2mpX5GDYGUJX5VQs3iQX5Z7
Q26VX5xV61I8X6WW05djX6sYA2qjX7ehOpbiX7iKz3D1X7lyQ2WGX7u/vWTVX7wtoHByX72AsIXgX8dQ6XT0X8kkRmSIX8mgtHYH
X85GpZh/X882UFq4X9Gx9WtyX9NFf4pWX9tgPlm8X9unPnziX+ZLMXcPX+oo2FlQX+wmxnbPX/K1EJ9oX/QrxF7wX/t4lHm0YAg7
hVZ6YAocTHljYAulUV4hYAzed2fYYA3lCF5QYBBX8VWSYBDtZGFcYBO8TVOnYB2jqH6gYB7p4nJJYB73OZZwYB/LTpvIYCJu0ZKp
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
Y5f/AIH4Y5xfFnGdY54HA3hJY6O815UgY6PXw3CCY6qpOmOvY6rgXXvoY6zrKlInY6zxU4xJY67kXZI9Y6/8O26QY7NDEZRNY7Pi
MFXmY7iKPmTNY8HlRXKhY8KpV2/NY8L1fW91Y8Ow6J0PY8Sf2p82Y8qcqpjMY8xzopJ/Y84pOJorY8/8Q1+eY9GChWf5Y9KfQHOu
Y9f5bHOjY9rSS1zEY9yyM5yhY92q0G3QY94Ivl2xY954yFC1Y+VCgGV1Y+o4bF3VY+sV5J2/Y+2B0o9lY+20HnH7Y+44lFXOY/Ei
xnq2Y/UQk1qsY/XOd4OXY/Z3cIMxY/hn7G30Y/sJ5IQEY/xVfpBlY/9EpVH+ZADkFVnvZAIJbnU3ZAYaj47uZAe20E+ZZAvuzlje
ZAxeLIdLZA8ginIEZA+DH3Q8ZBLj34cxZBdIEnZZZBnF6Z7gZCDO0pvcZCM23m0dZCajRXLXZCpRf3AlZCzYvIH+ZC8+koVSZDN6
8XyzZDV/e25yZDdiOn6jZEBa7o+yZERe84hWZEo7qnAeZEy9jZEMZE1DQ1YhZFbyRI/YZFiUnlwIZFoXbGQgZGEmpokzZGtFVmsa
ZGuFa3yoZHFq0IW4ZHNHLHcLZHTeCX3QZHWpVF8ZZHmItpHIZH60anZoZIDya2xeZILEjI41ZIOWyZCOZIcbQHQxZIshEm/8ZJLh
k1HgZJR/QGgmZJovs3NvZJxDWotbZKD3+VL9ZKdeEHnEZLHKNU8kZLH4slRQZLr6P59kZLy034iRZL4QBWSNZMEjHYtNZMfeGIGx
ZM4+bmTMZNEbmXAKZNQ0dpLYZNVv/41qZNnZ8lKgZNxn0JgwZODbxpW+ZOMMe1BwZORPrk4RZOTO+oevZOltNljWZO1aJHPuZO2a
vnF3ZO58FphiZO84fJ5hZPAAjofVZPKcdXQMZPNSHFjfZPPH+1AcZPR7NIpTZPbJSnOsZQSOc4i9ZQScL1SAZQTG/Y5MZQjCDHI5
ZQrbrIeeZQulMn5HZQ5LAJx9ZRwDn36qZSainF4QZSoejXphZSqbtIkgZSyPZZObZS3X9VonZTLuL4EOZTs3eZpmZU2qI1L8ZU21
T1k0ZU3TtZTlZU6Nr4YhZVZAYH7JZVdKymx4ZV5XEXW4ZWG8XpIaZWhejlnJZWrHxV21ZW9+RJJuZXCMWoo9ZXEtGV9IZXYrwmWL
ZXe75o7SZXfHc4OZZXf8MWYOZXxi4o9dZX87KHgZZYAKYVt+ZYwcXFfbZZnmXGfFZaGJsHgLZaLdbIfkZaS4TV+GZaiqzWuJZait
elgdZapSOWHEZas232x9Za5yJoyVZa7MZo08ZbLMFVV4ZbbBO07qZbicBY3aZc5+iVzUZdELvY+eZdFBkZc3ZdOZ508CZdSoRYBr
ZdWqBX/KZdcHGG0UZddsk3UaZderu1qBZd96P4k2ZeQNH1GzZejGklJZZekCHnA9ZeyYDFrIZe8uFHNEZfCxk3o7ZfIU84tJZfPi
RnjiZfQGBGcZZff8E2uvZfhi9Zl3Zf2XLpgUZgH2hGY7ZgRFQHJHZgby11bbZgomG1arZg2eCmsPZhI5B2+qZhKvGnkHZhNjgW5+
ZhUjN2s+ZhZY7k+wZhZ2qpRyZhdtXWi7Zhp6zGquZiJQTYaJZiRV9olcZicEj1RpZihpvU+AZirK+JJcZiw34YCNZix6yX0jZi/y
mk+sZjDuq4QyZjQj3ontZjT+ZF5cZjnnklwGZjx8Z4rsZkfuSWa+ZkvH65rYZlb1Gp17ZlgrY5Z1Zl2d4183ZmUVQZHyZmZdJlRD
Zmmr64F5ZmsdC2aeZmuOdm6LZnXSAnLGZnePlYEXZn8fT2UcZoZO35auZocMFHVLZosQuYPJZo4XZWvtZo+INmJiZo+cGX5GZpDl
g3yaZpHr/ldFZpU7FpBSZppXyG7PZp3ghHojZp7LtWe+Zp75m5EKZqL8kX7iZqY4ZJd8ZqmQgW5JZq7vnoqZZq8FyHXkZrKKbXvl
ZrLln1JxZrOYAHHnZrQ4XI6LZrRwy3FmZrk+d2EzZrpGelG7ZsRB+5R0ZsWCL21KZsedtn8xZsoXGI+pZszJJ2BgZszKpYV/ZtCv
DGFfZtGPq5qGZtG69GSLZtKAG1eLZtMR8FagZta5ZGtGZtccTJMYZttgl3NuZuCzAoMJZuHdIYkAZuLSBXo6Zu1COnGlZu7j7lnG
ZvHXL5XGZvPAqV7aZvWn6JHaZvhwnpMEZvqVoGfdZwH4/ICEZwYpGYssZwiwy35pZwmXIm0wZwn1sXUDZwtqOoi2ZxFVbmWmZxfk
xmMbZx1cSpEJZyOvlJpEZyPKWJ32ZyRuJmD7ZylwGWqxZyl5h47RZyy90Z4IZzCePluBZzGQVWXNZzMF3X2OZzMhdGUzZzPbPlWR
ZzShKnWGZz1/VlLWZz3TOn9NZz8MMYgLZz/D5olLZ0FAmoe+Z0Fnu37+Z0V6GZMRZ0Wf8InvZ0WutZI/Z0n9DGKBZ0rFW4jqZ0wP
yZwSZ1BwG5CsZ1VyU3WgZ1bPHFzKZ1eHplejZ1mSUlVEZ1qdVpMJZ1wYR2RWZ14qDZdwZ2ObpVHdZ2QgwlMRZ2WpUnqVZ2d8zFQn
Z2eK9Y74Z2tLOGW8Z3Ur7ohBZ3Vy21EzZ3YX+J67Z3ZDVVzWZ3cbF31hZ4gbkHPbZ4nFlWZTZ4qfTGl3Z4s4gYNhZ4zfc2jzZ5CN
dJtCZ5JxF1mxZ5LbV2nXZ5eb35POZ6L9e3w6Z6NzSnUPZ6jBmmTgZ6unKo7YZ7GlHZDwZ7NtuHysZ7QK2k5yZ7iqlnrDZ7tDSWvN
Z772SFwjZ8OuT1JMZ8tz91cKZ86f9XDrZ8+rJZ5UZ9AhUn1OZ9Pg4ovkZ9hgr2jmZ9l+WGsvZ9wAnVOQZ95LdX+GZ+AdgZ+ZZ+La
TF0kZ+UiB2ttZ+ZjTVCHZ+oc0lqpZ/MmqYuPZ/SbZ1J2Z/d7v1VLZ/iqDW5eZ/qv8naTaAFQXFMGaAGIk1fraAZNE4BQaAf53IMO
aBA+ZpNfaBCqZnlPaBS0xYhqaBiiYpebaBp1t3qtaB4bnoZyaB7Jh5X6aDKCDmduaDisN5zRaDplz3mUaDxN5XFYaD/5RIUcaEdI
3WbJaEn5VX2JaEvUMXLkaE/Tio9AaFD432MraFH/lVJlaFe1k07BaFfmUHTLaF0XN5CraF54/YgOaGftJ1A+aGquEXRTaHG8CokI
aHIDpoTiaHPiLJ4LaHiPuZaHaI7qCmJoaI+HeJnKaJXpbWT5aJiAXIafaJna+poZaJvIupKHaJ2proAuaKB4eXCFaKTf+Y39aKff
xJxjaKkO+ZBsaKuRaH9oaK4vvnYpaLIQJk+FaLR8vnIpaLarbYNraLclKoJbaLpA2oy/aLwWT4akaL6lVZA+aL8VS27+aL+TeV/0
aMs3gowMaMvMFWheaMzJgnPFaNXxrmghaNZWIoQ5aNk5snSLaNuBJYk8aN4D/1TCaOAKZ3ceaOBRwlvhaODHOo5FaOMyLm6xaOfF
SpsoaOqXApc5aOtTsI1paO4IpY2paPGhHV8LaPNpMGHmaPWRwmyyaPm7anqjaPrCoXebaQXZ4mayaQwP7mJFaRMOAJfFaRYTJGgc
aRY4imrtaRjkgG40aRlDen9maRnCHVwKaRrX+pMSaR/UZHqEaSDVIYN4aSgbGlfVaSsKnVLSaSw6Cl5MaS77UpImaS8FOmzQaTJl
H4pnaTRGGoetaTlW5289aT8LlZ+HaT+vw1yUaUCTNmdjaUIAmndKaUceyJZZaUeRhYypaUt87WjBaUyFRmlRaU64rFWzaU7tzJTi
aVROuH4/aVYpMGplaVa5012caVpIb1R+aVzEWHzNaV6TtnZwaV7jT3xHaWB7z3f5aWGolVgqaWRlKXtYaWcH8oSeaWreU3RwaWyk
x1w+aWy+yIKcaWzw6Z0FaW/KmmHXaXBQZXeQaXE5ImliaXSGyXs8aXY7p0/naX0WalMpaX9kFWWgaX+KPIp8aX/AiIFpaYQAhHr7
aYeAm1wsaZF1OlcoaZKoclmlaZaEMnJWaZkIHIqNaZ0ntVnFaaDV2pwXaaK+ElAUaarapnH+aa4zr5aqaa/dQGDXabBT9XQrabHj
qFi9abnCtHDJabxTTZ3Dab5Hq3CIab63WpG2acISR1TEac30pJ3padMH9HaHadVZLV7Madb6pW/QadnBk5OuadqK2Go7adskvFDo
adtV2ngzad+VSYCnaeHmgIhoaeWK2XGOaebKfpuLaei68YQlaerbHWxXaeylPWNSafMLiXNKafSCcGhOaf9654ySagDw+1Vragkc
PmLEagrdhnvyagyLnF4aag3LPVgnahmiRoqoah2icFUxaiJtcoHNaiMsGoiEaiS7QnsCaiVLhG2gaiZsXW6/aiiBFYOWairZrpU7
airhx4HaaixKopVjai7UTV+0ai8cCYFxajJ9nVOTajYjLHQjakKFb3PQakY5JFfZaknj8pwPak0yX53UalMy/V55alg46YdPallJ
QV+4alp2DpOJal9nX3LRamBiCYgsamM5Al7JamR5TFQyamTcNJe9amanipysamr85GJuam1Ugogbam4hM5NDam4rXVFKanJ865ld
anL2R5zHanVU0k7janYW0XewanlDgGyaanqu3F5qansxOobMan1iDn4SaoQavlxxaoYRXGaLaonNnJ6eaoqSYWIBaovPVFHAao5o
LGkwao82IG1Dao+xHYYvapAIW3+HapnB9GENapnP4HXNappvrnrsapxaYoLtap0CA5N4ap592Zq+ap68NHncaqUf2XsbaqffVmLf
aqfqY19Raqvvd3wTaqyfGptaaq2QgmmCarPjTlDZarV3a2rxardPYVPfarhA64KiarikkVPKarkon3Abar1xOGN4asZyJXbtaspp
z1zVasw1G393as2VMZ4patKquY+iatj4vVnpatoZc1LuauY+PpiKavDMUn9MavG05Yl7av00eVBsav/w1YJ3awhQZl78awmlwY4A
awqD+HP4awt8Wo/zaw3VuFwfaw4XJ42Jaw/qd50UaxQRCpJnaxQrs37OaxWSX3V0axuUU5d7ax1lCG87aya0TnOYaykcO2zSayks
7Xw3ayvrP3jyazCTv4ZEazD2hY3bazMSLW+aazXN33SsazzTNXgeazzqSIF9a0Hwe5pSa0KPZlama0R765ina0S+ClE+a0WDmIYZ
a0a7i1gHa0ecz2D2a0fY03yKa0pPkG9Pa0stmk5Ha019dpEsa0/2plTja1FXWn02a1w41WO6a2LGtX1ja2Nho5Q9a2bu5lb2a2cG
2lywa23HEF+6a3Rb6IIAa3Uwgo0Ba3vWVJtva4A8TFE/a4fa0VHba4qjuVSda4rUoXbaa42+1HdDa46abYPMa5BXH2hNa5JLQmLO
a5VO/3Rha5it3mVRa5rnnVo6a5w44Yfca57sCFU1a6HBAXPaa6HDJIWJa6VHdWOba6pBuITla7ERk1EBa7JTWmSea7vQ1Zmma770
CmsWa79DQ3ORa8PRP5NPa8WUAZfVa8aewF+Ra8mSzIMza9bxElpqa9gbyZg+a+VEop5fa/LEZFnsa/QkHWjga/i3h3Mqa/mJbmdO
bAW97oC/bAZTBZyWbBdOEWjMbCHVhnB5bCHYomm0bCHc1n1ibCNi2oqJbCo7FIMnbCv3BWNPbDcyP2dqbDj7954NbDw/D3nobEGn
1IrRbELMaHZlbEYVRo7kbE0jpk7HbE+Gmo2ObFHBbWJMbFvE6V+ZbFyICHeebGFq5FD0bGMSg1AobGMdjli8bGPrN5NcbGnEgHXd
bGra6GzibGsw7X3lbGyweJBjbG4A+3pSbHGBbHZ6bHL2U5CSbHOR7Yx6bHhjwJYgbHmyPW1SbHpEU2fubHt78pa5bHzxzWkPbIBU
vW9ebIeY9JF3bIjVxoREbIrzp5mjbI0IgpGfbJMoOWkdbJP8O3GnbJRaEmPhbJYwGY3cbJiVOo2rbJoMkInhbJq+/k7ZbJtZn2Pp
bJtm8WIabJ2fkXOrbKUKR1CKbK21e4CMbLAGfJRcbLEssFicbLMSP5J3bLcrEHDibLdYE4NIbLtc3VJ0bLx42m8XbL62rXxtbL+g
21yTbMJQZ4O3bMM4fpIHbMlMWZ2cbNHW3lllbNb1qpUhbNgBrlqtbNiqFmFIbNnd1FMbbOGvcFbibOV1Mm1YbO2O9XFibPKuzW25
bPSUDXVfbPZwEJkTbPdFTn9UbPnLnGG1bP5r3oYsbP6tpHlgbP7rDZknbQCOj2INbQKXPIIwbQaaXWIfbQ2HiYp0bRMQ+12MbRcy
ZWKYbRm/wJc/bRom7ZI8bRqLvF1ubR2p/YPWbSEeKpkHbSYFQZTzbSjoPYJDbSy5q1bmbTXGs5s5bTZ96HgpbTcA7mvibTdw4pE2
bTsQElGLbT45yoI1bUBNCXwebUD2rHfTbUu7MZfpbVITApRZbVQQEpivbVodznkrbVska1vebVyQc2bwbV7QFX67bV/2x4wibWRd
t42kbWWyp3tGbWvVwoEWbXBTso0RbXORsp76bXWtsW+NbXwX42VtbX1a5X2WbYE3tnf/bYZic04jbYnNxVIpbYzhe5FxbY3qhoCw
bY5LKpcHbZAZnJVDbZBtPJfgbZM3oHMVbZawEX/DbZp7JoJwbZv6BZdXbaHuXGmvbaIgBJuCbaK5J4bebaYsNX/nbaiAzHHcbawL
NFOwbbQKd3v4bbhXypwQbbxORG5Ebb/9OHQPbcQvf3Onbcs8encwbczi4VYXbc0bD3Y/bdAXQoU7bdpdcF7LbduyX2qBbd4hapdu
beJH3JYvbeLZA5FibeQFv3ICbeRLkIf7benPm5R9bewnlVRnbe3oM1Z7be5jeXK6bfF2OXc/bfLb323PbfPPYpRVbgDmLGXpbgJV
7YUvbgWHvHbXbgcQWIbUbgw4FH7rbhBlVnrabhHqcU8lbhQUV54dbhdm0l3Wbh8dhVaMbiHTI5k9biKyoHesbiit3Jb7bimLv2CQ
bisWD0+fbi8I9V9BbjU8EHI1bjdTD1RybjgWUplXbjkXcGxqbjrl45cUbjvp8nrSbjwlM3mdbj5UM1n4bkRZuHWnbkq2s1QPbky9
rpNJbk2Fh3Sxbk8ytotkblPzAllvblR0ElHPblZn9oO8bla1P39lblmqsYwQblnNZYUzbluH8V65bluaJWtDbl4qf4C5bmALfG/p
bmSHqJ2EbmhemWfLbm0ovVf7bm6AipRbbm6zxIcmbnDGkIj4bnOCVXeNbngw/Gm3bn5qWlclboMSSWRCboZtV2J2bozHKlblbpIk
cpwnbpPAT3mZbpqc8XnXbp+jIngJbqJ15H30bqW5jFXCbqYQZGCtbqfBzpaGbqwwhl4lbrImZXujbrOXJHlnbrQuVoqLbrebq4Ck
briHLpqobsFEMHT4bsF0BnEKbsKm+V6SbsL8ppribsOHpm6cbsYDb5zpbsiaBp3TbtF0c1cAbtHqC5L5btMIKIZhbtvg/53HbuK9
5nCPbuMNGJjtbuMszomzbuhOdp5/bunNE37qbus52mM1buw2PlGKbuyA1Ftcbvcoj1tBbvn1pGMpbvo66WsFbv2Jp1T1bv+umWn2
bwOphJ2jbwczlmmKbw2MeJJ9bxbmdlQlbxn39YOSbxo/12G8bxqpL2kLbx5R3oGHbx/DxGItbyaR/HmBbyh4MJ8Kbynd9IF2byx8
CYNQbzAhImOYbzKLoY2RbzSyy38LbzTIKHltbz36aoPob0BxqWQcb0Wecoktb0eTUWMRb0zzcHTpb09bVoNEb1DrY3vcb1ENT2Da
b1I/Im9zb1Lqn5WAb1aQn3b1b1bw2Hw+b2ANz3Kgb2qNuYxxb3bLIIjab3gd1Gitb3pOmGQJb4Gf/3e9b4XxxGDFb4wh8Znkb4yx
PosMb43FYpIDb5TKRpuKb5gS34jhb5h1O1e2b5tqnYAEb5zn1E6Rb5z6wXL2b6SWMpxBb6jm/YmIb6qDF55sb6zqTmzGb6+D5nld
b7Fewk4Mb7HGFE4ib7nzgIGhb7vrIZYQb7yLK2wSb8CjhWzWb8URzIoIb81YBoD1b87/J2Y6b9NB71peb9bO2H9vb9uCM1o5b+It
p5kLb+Yyk1DBb+jmZm0nb+5wpH6Nb/KBxmxlb/OnBJYyb/ccsVFab/fanV94b/5FwYb3b/+xQ5NrcAkEmZGxcA8xD5bscA/ZWlds
cBbK24f+cBbiyWt+cBczoZXYcBhX1nFRcBoFW4bDcCImkm5ScCXNMlBicCjn1XBGcCqbn4/dcDFMeF1xcDbcH5GAcDe8xlu0cDin
eZeCcDsExF+YcD97I1mEcEOOOJt9cESdsZg8cEXjGF0FcEccmGkucEkL03XPcEmIs5xOcEmsRlygcEtkfGcEcE2eMIaUcFQ6UVQU
cF+6CZfycF/5CI3DcGHcD5SbcGJ1FHLdcGK4EmQ1cGNG/5elcGeDO13NcGgoGYrrcHP2BF3HcH2bi4+GcH3BcoEkcIECNlAXcIKd
iWIRcINIw21ncI3cf05hcJD6nnWpcJW4A08EcJqZCYancKO7d4n+cKSZF2BLcKjmlZ7acKmtZ4AdcKquhnAScLP3qFkicLUTE4Q3
cLV35VMPcLkBJI8mcLlBnV2ucLlpkYHicL2e+pPrcNBPJ1fdcNJ7tJ3LcNchtW4FcNf/6G1AcNoacmuFcNyW65LQcN2XwZ0kcOq7
iXQVcOxjZZAOcO4zw3h7cO8rYWqrcPA5DJWmcPPULU8DcPQN/22ncPRmapNBcPgSxVfGcPw9aY8HcQE93J7vcQWhaYi6cQWv9Ir2
cQslnYiDcQtCgW98cRdYMmWhcRqTaIKbcRrIR3UUcRwdJHhccR4SV2BYcR5U5ljccR+bFYrLcSg6snQmcSmyWZ0lcS+mHFeocTCD
0VbkcTKosljDcTWKy3nRcTWrAlV5cTzzmn0PcUGmxGv+cUaCHU9JcUb7nVjEcUe2hISRcUutiYPgcVA4MXUbcVKN73PBcVL+knHL
cVOtGnPPcVQXHVzNcVQqVFc9cVzoPmoYcV/f11N6cWCRrYltcWKvGYNTcWPFmFREcWT8tormcWVUMYr1cWdgO1SHcW/mIWiscXnj
uYyOcXukZlGXcX002F/McX9clWlQcYCk8G3IcYEl4JaScYHpi2+ucYK1P5KMcYK6l3wfcYOqyZLNcYPA1YbOcYfKj4LUcYxvwIlH
cY2ofJfTcY3Tj4m4cY7ksW7LcZKUh1zZcZsUME4CcZ19a2MMcaCJpVckcaE2tG1xcaIAcXLUcac7x1dScagtaHCtcaoFN4HUcbIN
7V+icbuYT14VccCIr4v0ccTyoJPMccdRYpQIccnZO2P/ccvgCVf6ccytHY5Wcc4GQmsjcc/vo3T1cdTrjVshcdVktIdDcdpqrXhT
ceGrQVhbceWXvGr7ceiKjk4qcfF6TpbtcfIRzXSbcfONw2HIcfaIjVWecfbgXHPccfoP73m1cgJBfGprcgMyUJVxcgZvVU6Bcgca
l09PcgeC+1/jcgf8339CcgzQfp7zcg+S3lgDchMApX8cchvjFViwch/pCJh0ciKiNZH6ciPMZJsqciYu2oR9cim3gW23ciokLJ6y
cixOvpL6cjELbIKpcjQPC2SgcjQQR4tFcjuNcJNpckZyvVaPckbKsWlcckfDnWCYckvTXXnwck8Pk3BVclG/+JCjclL+dVrVclU0
OI4JclWHImvPclkhrGRQcmUG1VopcmfOTZcIcmhCmn0NcmovyFVHcnNrR5YPcn0Px1ZccoUOZE63coYT8YlfcofZbYXBcovfGG3O
co0diWW1co4VbJ8WcpJlXFRMcp2UjFyJcqM6O2HvcqgzImaKcqk8g3h+cqvMolkDcq++NGVvcrAcQ48BcrWSWGZ3cr58ZntrcsbG
xk8zcsf98VX5csjvvGS5cslgs5MPctH9ZnLgctkhmlsEcuSGdWvJcudtfJbrcuxpQoCvcu6WcXPNcvC4cIjVcvHZZVLxcvO0SpLo
cvSfzl93cviXf1kqcvk5wXTWcvtut3GTcvx85ok9cvyIQ3TlcweTHp8gcw0XjHPCcxpBtGQqcyMUhIY9cyQsnF5Ccyqe1ZcEcyx2
B4dbcy9fBYkSczIvyY6/czOZz1i6czR6LJAwczj8MYK2czoAk5oYcz/YfpeNc0MAjIHwc0Nf+E98c0TY+WYXc0fAHl+Pc1FE7Ff/
c1Q8Oo3Tc1WJPYBpc1ZDXX1wc1nUVVduc10kHX0Vc17YOIi5c18rFH8Nc2GaB5TMc2VPnorcc2WB6mQFc2aLs4ofc2q6ZZdPc3E7
0G0Cc3MjwXJFc3crYpzUc3kHGmYoc3vk7Yhbc4BJAn2yc4N44lMjc4YR+I3Jc4bmsJO0c4lshm3sc4vwHGxvc4xkQo+Ic4+UyX9F
c5KfB3occ5RcL5qtc5aYemHgc5blvouTc5eyn1hGc5hBCGylc5tb7W47c581GX0Sc6C2jWS9c6EUm33qc6GDbFrec6JqEHumc6Q0
q4Dwc6l58nbic69BynSWc7ZhD4qbc7pVSpIsc7zdeFXJc78dYXgEc8EeI1pbc8INF1ujc8RQSnHkc8ds63A8c8nGd2S1c8w5W1Fo
c850Hp3Jc8/2N5Wuc9aOfngYc9lBLoNic9vVg37Vc9wGA04/c+SAL2rkc+TtaZcoc+bV/IfWc+53GFCEc+7nIHF9c+8cZW76c/RA
nI8Tc/caTF+Lc/m73E/Xc/oLjngSdAIWX37LdATeu5FsdAZQFokDdAZi1VeddAfaLIJQdAribJTTdAtDe3/MdBRMFnq/dBZHil8F
dBZPUYsedBjLdXYmdBwrhWKIdB91T2zOdCCJs4IkdCF/5lP5dCG5bp1ldCG/rlo/dCZa9VpydCZ8O2yjdCohYYpYdCp3yZZydCw9
+Y6VdC28yVEydC6ImXCsdC/whnxWdDB5rIQjdDltJmS7dEFIkJLddEFj5oxydEIalVFudEKYbWK+dEcI3VsPdEmFZZ6TdEpsAFMa
dEyFBZHRdFCD5ZxLdFF5mJLZdFNNioSrdFbrnZ4bdFlKdomTdF33oXY8dGAwGU4ldGKKTlFNdGM3DGqydGQQ74kKdGhjjX3kdGmZ
PXnqdGmqt3OEdG73j3SkdHE68W5udHIvhYgBdHaEN5xydHgLJlEUdHooLU+udH0yWFuPdH6yg5JHdIJlGFOzdIPW2HxQdItIRZ2y
dIz/21qDdI/3/V6DdJwv6Vd4dJ0BvXrydKNzR2jtdKOBNWlZdKdWRYRQdKmJKFqrdLXkspAGdLhBdJOVdMBJinwjdMBfLl9NdMjY
HlTFdMkeWpBcdMsKPZGudNJfi16WdNlY4WEKdNrZR3y8dN33HVi4dN8aiGtfdODQDFjZdOQ0WnPydOTGalgBdOgfeWBZdOq1b3D3
dOv2cJgDdPIecI8ZdPQGEHBIdPdGMZdGdPk9B2oydP2DDp22dP2UAWPmdQ9lqmt7dRwx4VLidRxOS3yCdRy541zYdR0l8IrYdR17
Z2BVdSLqXpjrdSV67I7idSjr4XcFdS76FmD0dS8I9ZlhdTAaSV1GdTHfGn5udTNK/mt8dTc1KH6EdTgY3ID2dTxDvF2tdT0XWXF6
dT/XvF3AdULQDo/0dUREqZXzdUjcCk4PdUmaUn9edU/W63jBdVUfJmFNdVnUgYukdVngS5GcdVpfMZjgdVsrfYNgdV1xMGYJdWUC
WJpcdWg9mYg1dWmxaIgGdW1VAGG/dW+D7I4udXCZBZgFdXMRw42gdXOneHHydXXq0VKAdXtNmnt1dXvB25XkdYAmE2SKdYL6gYog
dYN3a2LwdYUYmoyrdYxpy5PddY43YIE4dZU6+IUsdZVWxZHOdZ201JnXdZ3W7GWvdaCbzmF0daEThU+PdaWJlFJ3daaSGVhpdagt
pZ7dda3/rJdfdbQpLGo8dba2ZnC2dboOc2NWdbpgjl1ydc7t/W2kddVAi5p0ddXdY5IYddbYtWIKddf6zF6MddoAZ5Wsddt8M4N7
dd3L3Yywdd3iTU5Edd6w442VdeEhwXwndeK1OHbBdeSp72rOdek555hFdemD/HkUdfK+n1qedfilOp+BdfvjzlYVdf+zUlZbdgXc
1GMYdhEXUU7idhIAiHnTdhPW+l+ndhPsi2medhR/uZbTdhpvDVrFdhxlEH/wdiSR0pCldioGFE8hdi7Gl5oxdi7REoeAdjLb2U6H
djTiZXAydja92lWpdjbu+G5ndjnH4pBedjwhF2A5dkXu5VSXdkwyunxgdlr2KIUWdmG6CIT2dmIDuXlydmPwBHdjdmQUtVyKdmYL
rG3cdmfwLmhddmuxPY9DdmwRKmIJdmxE+0+1dm8nHlMOdnk9apbldn1FP5f1dn42+29/doWiu1MNdoZJQk7MdomtaWtOdonpEZpY
doryFnpxdotEvIN1dox+eFtodpA9X5jvdpSjIndXdpWO7pyFdpZGLXsBdpf115Rxdpq9OFaXdpwBb1m5dp1vPoD+dqkc/Za1dqk1
0Y5ddqzhcWltdq6/0Jnhdq9nnptsdrWd7oEPdrjLjVrydrmbrWEDdrsQ0Je8dr6i2Iomdr91ZG0YdstVQ145dsumNZA/dswcnYJZ
dtA6i5KodtTpfmlCdtUlA4gadtq/4pvidtt451VKdt5GbGTYdt82h4kidt9rY5SDdt/u0mUeduGUIFpQduHMyJttdubmYHWXduvX
IHmhdu01d4gPdvDSKYVZdvW+z30KdvY9uF5ZdvepS4d3dvfpkZzrdvm43mOBdv+X2Y/LdwnmLlizdwxTipu7dxIrAE62dxJNi51X
dxrfQlTUdyLtOWdrdy1+ZGKSdzRIzV17d0NR6l8Ad0OvnVLod1Gq1Vlad1Lq6lEod1MFCoEYd1PmM5x6d1pEa38Id1zgJl0vd18W
6IMUd198B4AAd2KSpZBYd2OSC1dVd2XcpIKMd2i/w4dAd2lP52rld2uJ0JECd2u+hWHTd2xN32D+d2ymRZLwd3P6YnBld3VRLVza
d3Z4009qd3bJTX0kd3q445Pid4Ef2Fnud4a3RlkNd4j0sGfOd5Rze5vZd5bJeHxPd5ggxYTgd5i4l5zcd5qovHZNd5xT43Q9d5yu
aGPsd54tZloWd6aKu2Idd6l9q4Kqd6p7j4OId7HGVYXJd7L7qk7Ld7OrtoaRd7idpIL+d7vaNY5Id7wklX1nd79Qznjkd8DKTGtB
d8JpQVXTd8SGNX08d8XGQ5kCd8afZI5wd8md+o8qd8vvhm6Ud8yrAHtWd9g732jdd9mLLo17d9vJWZ3od+Cnl2yOd+VvMmKrd+na
U3i7d++CNU8jd/iNc5LSd/+2k1CCeADOOJ+ReALiIYoUeAXU4ngjeAaWI4VzeActclT6eAkQPVdLeBGSt5PLeBU9vo4qeBo9v2Ac
eBuTr50seB2G3V1UeB39OJoReB6RvJozeCGdXnK4eCMHd2+AeCjF+GdReC6g5JfAeC7Oq3NPeDFAw2QreDGN1JeieDJrgomyeDYt
IU61eDZADm1seDd3T3o1eD43k37keEPRS5EEeElii2Z4eFDcN5GjeFKeSF1QeFRuY38jeFk40GekeFwF+HjceF2WOnu/eGU5wXkN
eGfDkFireGqjNWZ8eG1o52SAeHNOK2zTeHQiYFWDeHSAXlFZeHb7coFSeHv/ql8BeH3mkm8xeIAoBGMceIDOKFM+eIMZNZzieIzP
Gl3KeI0TmF/TeI9z3HwreI+Jq2U/eJPL9m6TeJZrBJTneJq7plGseJzIo2JVeKbWh2cpeKqxXWoheKx4m1jYeK0iTonLeK3yNFTV
eK4HMlH7eLFXCYA/eLHKo0/YeLlCI4YTeLtLeZ0xeLxDCVQoeMAb4E6LeMA6d2c+eMgb/H1JeMxe64NWeMyRqlVQeNQskpHWeNZw
mIn1eNgxhJwTeNoVhmgAeNunYnGqeNxSB3+yeN5C65l7eN+vnlzneOfEjF60eOjdTWjGeOrrsHeYeOwwOFbteO+GsGleePC0MYE5
ePDVdm9TePdbLlbcePgnd2lheP562lwTeP+SrZUSeQS0T5s9eQbock6ZeQiGbIcteQnH2G2qeQvxuVdPeRBWj2VpeRBdl4S6eREo
VoASeRPK4oVDeRUJdJoLeRbpaYQDeRtNRGXLeSEtJJ2leSPv7GbgeScVQGgSeSntaYIzeSoaoIiCeSyjVHkkeTPKoG/BeTW+bFOR
eTYWdZdHeT5D3ZSkeUE5H2eReURzJU7KeUd15ppoeUexzXL1eUn8QojfeUu3sJFweU7yyokUeU+DoorBeVBG636SeVO3iHhteVO6
80/JeVPU8HlGeVYBqVvceVasE4/yeVcmBIiJeVjH1oKFeVkW6nZdeVmN2F4zeVw8rHofeV4opmYxeWDJ6pqSeWFaY3yWeWJj/VxX
eWMkKpXteWMkL1YQeWogrmdxeWr5E48YeWytaXCweXDcwleweXRHF1IXeXt1+ZxPeXuZ+52AeYAl9YQXeYIq0mgJeYc1hZMaeYmI
Ym10eY1HeWJLeY6m2ZGDeZKewH8OeZfMl1d6eZo+pnuUeZp8OnIxeZr6ZYxbeZxozZpeeaR8r5M/eazypZ5qea3WWXLVea6/Nnsq
ebSHNnZsebuVx2gvecLFSZQUecLZQGsnecfqzJXeecqY+pzGec6EKJnWec9NgFWVedJyLZZuedZKIV99edgdgn5Med/sFoSMeeu+
cHM5ee9RBFQgefWTfnGcefcWwG9Yef6QdJucef8/A2g/ef/xzZcwegTC7W3zegZMSJnyeglHpYOKeg2l0k7ceg7irptoehLLsnRN
ehbmx16EehgdvY/ieh9+m1DHeiEdwFleeiMYjWi1eiYMN2UIeiyVmZpLeje03J0rejlrQYUkejvR2YYFej8Jr2wjekJKyooZekw0
dWG4ek9wTXfxelYHInzMelYd9psnelZgW4i3elc/CYbGelf0rphHeltCf5D6eludM2Lbel2PCYoAel+vq5FgemDj8nP8emYqwp0e
emnnjVy/emu6MVIHenCS2JN/enPpUpgTenXlCo9penou2YkOen63KJYwen+XnYO/eoVoxZJ7eos2ZFAOeoxEaIRSeox6loV8epNz
On3HepbXTWOXepgoGWEvepyo0ng4ep7GOH9wep99kZcrep/jK0+0eqEzalU3eqMaK20reqXeepzZeqgfMoBWeqmcXViIeqyDP11m
eq1Wj2+teq/cNIk5erJSoXXgerJq33anerMqRn6AerY0goTDer017pC4esOeGZhLesecvVU4esvzwme1etFsQp6qetGtZ2kZetb+
XHiSeteMa2BBetmeqV+DetxINZ3+et0UxGT7euK8eFJzeunbB3cZeuvDd5RRevC9PY24evV6PoM4evlEBJbRevqijodsevxZ1pFz
ev8AKJxRewEkr5XnewHb2GrCewJLsJV+ewNzpZocewuduFStewyVjZMjexWdFXhpexi8Elj+ex/7Hm1deyN0hVlxeyQnLmJAeynA
xk5Cey2ZTI0Mey5lQW3Cey50A3pUey9F1W1ce0Ho/H2be0PGj4lxe0WSxZiue0Xajldje0d04WnAe0uL2JBNe1Eb1HkIe1JyNnyp
e1VLi1UEe1Zh+4xte1i8bYCze1qRVI6De1sS3Z1Se17YNHN9e2ZQjGL8e2cGCXx1e2g842wYe2g9YGoXe2tURlBAe3EdgYvGe3FP
eFMqe3PIr3fke3VgpH/he3rr8F/Pe3tdU4p/e3vUymbke3wLEobke3yXYZJde4WBeVUYe4+1Z5YIe5PKS2E5e5pYP5RQe5w3PJbP
e50Krpr9e6GXnF7ve6JT5541e6TWdpwie6kFMGLje6pSfIRfe6q583cKe6sHN3TNe7DuFHEve7O3m1rGe7Uzo5u+e7q0XJC9e8X1
XnXae8+0/XEze9ZMZJMse9gb61cBe9jE3nAGe+Pz2FP9e+Wgl52he+WoPn1Pe+/Axldpe/Cc55Foe/JdhJYte/O1B5rAe/T9fnk/
fAFGPmK0fAJ84Xa0fALha1P3fAOls3y/fAWgvn7QfAa5R4p6fAo+t07WfA9I93wpfBCve37MfBFmrFCIfBGDfHdJfBO8fHMwfBfx
fZxefBlFP2+vfBnXvV9efBsGw55KfBtBKV+JfB+i7J2CfCbMJGNHfCnBDYj7fCorGoRRfCqyK06pfCsbjWBWfC3dQGLAfDgS+YDd
fDgmNpppfDgo6WeTfDhZ9ogwfDjMcGUsfDk/P5KkfDnHlnpLfD1fbFNffD6b8GSjfD8VIITvfD9Mv5LyfEei+piwfExU/lQJfE63
UHkgfFEJuHwOfFMHuVHFfFUFIlaYfFn7b4ZlfFqdPpjXfG1Na4zZfG3fIXWwfHSCao3LfHmqSlrwfHogK1CUfHviGGAGfHyVs2+S
fH0puYaXfIBMwHFNfICp3mgMfIPLj0/7fIXwPnXbfIpYUZWafIr3mVEYfIttKoE9fJCYx48ufJCckp1tfJPtQJvOfJYDBG70fJgw
PJWefJkKN3ILfKM+9oXkfKN5dlbzfKd+5l8WfKfLmlqbfKo3BGuEfLNJJ5pzfLQH83ZHfLaa3YVMfLlTY1JbfMXj/VRFfNBpVowO
fNfMHYQ9fNtnLIHnfN74u1yNfOFKopn7fOPfzol8fOanPVs5fObgwmw1fOoff3otfOrcdpVHfO5J5VHxfPJws2mcfPirSpBZfPxm
U5DjfP+TyXAtfQpjVWK9fQpy2FpJfQyDTYNYfRM5nJx1fRbWimGhfR8/lGArfSODJ3T/fSkEMU86fSlzzHTbfSx8sE7SfS1Phnrd
fTCFboYVfTF7ZJm3fTRCs395fT70+1F4fUb/t2M0fUguFHuJfUzIQ5gBfU4Ud09NfVAjOVnifVGWxmOafVL6ApzOfVd2hlI4fVh9
6ml6fVqLu5k5fV8zyl1jfV9G+Y1AfV/DdoBTfV/Y3lSWfWHNAI7pfWSYIIEsfWS9z3GsfXOkp2wDfXeROWCmfXifBWvufXisfZsb
fXsprnurfXt/s2UBfXu8G16pfYo1X2jOfY7MoWdsfZE55FIkfZW5JnYrfZcA8HNtfZiA+39WfZx+4ZPwfZ4NjGLnfZ8C9ZgdfaQK
0mMifaS5CICpfae3kFgyfa0ZDo8vfa2HBJtUfa4pAH6Kfa7AX12yfa+Sc2CBfbiLo583fbsL3HLjfb2ZooZFfcWRuGg0fctZ85Lb
fcwNx35Tfc1UTGpkfc/fSlJwfd1BUV/LfeKoqXdvffO1OoElffSJbnlKffTB2pdAffktsF6iffoaf5YsffrrMmb2ffuctGxhff7L
amzqfgLDmXeXfgeotn4Hfggbo1njfg1wf1wRfhTRGV9DfiCHhlorfiOQKlZ/fib8+3JBfirbzH4Wfi6E2FkbfjCrDHTPfjIi8IOA
fjRc11N+fjjpJn8/fj15N2J8fj7nAGS4fkLidoWzfkR3zoNjfkTYM13TfkoiyYR6fkxfDlYlfkz8Y1Dpfk3kbp3nfk8moF28flIf
h37WflQVGGCuflgqkWH9fmLdDlMhfmMc3Ikdfmz84YJIfm4Y8Jo9fnBL8YNwfnJZJ5KFfnN1GVr6fnSRjlGqfnZScZW1fnbSRmNu
fnk5LlGxfnlp31WPfozcqJNvfpw82YuRfqAka1OgfqE8rJBffq1ENJbpfrGkjIk6frRSoYZvfr5MUYj1fr+d6pgRfsYzdnF7fshn
G1v1fspAn4yufs4Bx2BAfs605XeUftDTJX0rftOWjVCOftXH5myZftg262Tnft7znZhXft+JC2VAfuB0/5a0futQoXG6fu2iOZMO
fu6RimfWfvEvGW+nfvPa9YsGfvd0NFwwfviNgFhSfv1HrlIrfv22ZFnVfwHE1VbMfwISAJDnfwYjf4nzfwkiVmVOfwmOqlEqfwzu
f3A+fw96vZLTfxMQTH3IfxTwgZs8fxd0DoLefxkTlnC+fx+BwpCDfyBPvYp9fyFKLFlffyNgMVcgfymff2GWfyyfhY1MfyzguY6Y
fzGEOVpEfznGiVc/fzuZ7Yi/fz0kaFfyf0VKi5WNf0ecNGLPf0i8BHynf0lAgGaZf0vEfZ9Kf1HKeVGMf1K134oCf1o6OX5zf107
dFUAf2ctyGOif2tu3JTsf2wKCn88f3BKJHZmf3Ta3VO1f3T+GV+yf3Xz+nBbf3hhcFmif4AhgmSaf4pQyILnf4qvl1akf4rmiVWa
f4uRDp7Xf47JhHw2f5A+xU6zf5hXxoNRf5jqr1Tof5mAb3KVf6f26F5zf6im+GaHf6oHTJa6f65Qq3QKf66ByI9cf7ZA4npHf79x
CFC4f8bLo1obf8fP+1vFf8gccFlqf80hUm75f82FQIXKf823i1mGf9ArCZvef9Z85XNJf9h3eWKMf9pyZ2Ccf9uyQYvYf9xTklIU
f+PY6V86f+o1bHlSf+pKP1vNf+5eiJj1f+8d5ZYzf/FqemlIf/NeMXdnf/Q6GY55f/SuSoBGf/W2CGTLf/YfWmFsf/rhRXzmf/04
kFBff/3TgnhQgAAFOVk+gASC83CKgAr9j24MgA2eyZBxgA7B6Vf+gBNtj1OSgBnkVYTQgBpch2XtgBy+lVR4gCjGBVjlgDTruIzI
gDddEljKgD5gjX9OgD53r3XSgD6ZS04ygEK1f04egELaEVwrgEd6jZRwgE1/M2stgFCSxnMlgFIjvoBYgFKrT2p2gFQ3e5NkgFTG
3pMggFWg4XxngFi6B5lcgFlwW2QTgFrAt0+HgGBCSWGOgGYOenh8gG08ylL1gG+H4XmPgHCx2WUNgHNSy5isgHtuEZKKgHx/qlRc
gH1lFI1UgH6oVZ0/gIDF+FfFgIKLTFzMgIpBolHwgJLqsXfpgJXeFpsjgKGSwm+dgK++HI3AgLxFgHMMgLyUnGwOgMGlh5VvgMH3
hImMgMtB+5RWgNGB64+9gNGSV2C0gNG3I3pigNI+YoNbgNKNvn+DgNTm+pRDgNUQymEJgNxDm4R0gN22k1wagOAxlZI0gOB41IP8
gOFGa4YmgOFlqI3PgOL28YH3gOQBunLcgOSO0HWQgOZNaXfngOZdy4K0gOgTEpAxgPHVbWipgPgJDW7ZgPiCbpl/gPvqXl1zgP31
b5UYgQMgbpW5gQSd8Fb8gQTrRk5YgQc8uX3CgRtsBW5CgSQ+e4ACgSpRxGIDgSrSm4h+gS106mWBgTK+lm/ZgTi8WGgagTvMiFQE
gUHrn3xygUYQt4dpgUgCD4KOgUnMdV82gVEdRlZYgVG1VmDOgVQgLYzqgVg8dFGwgVhvqXYwgViHmWN5gVpVFYIOgVwtRmhHgWDx
THxAgWV40Va1gWjMzk+kgWjuzVGIgWn74mkegWpr61ivgWwoepTvgW+UDHSzgXEylW5cgXaC7F4RgXlfR5DHgXzdMonrgX8EXV4y
gYBjaJwsgYHkL54zgYPnvJFMgYZzLW9pgYuCuXqXgZHnm1/UgZNrjHkBgZdb4ZDXgZmq3Zx4gZn1YFLPgZoJTof0gaKMm2YAgaRM
Hp+igaaH2Y2Lgacwo3wBga7BEVbHgbau1ZORgbyAynTngcLI9pktgcm5XncfgdqNo5r2gd4ZM3Z5gd4p9naxgd8l3lY9geXBxljq
ged2T4yFge9p22ySgfEE+nllgfcHF2i9gfeRtniIgfj37HcEgf65W11cggL+qIWKggNZKpzqggPMCpITggSeJ1V3ggWfPGtmgghi
cmbmggk1jYWOggnsFnRFghKGJJzWghUT3Wtngh2y9o/rgh7YPofUgiEqDY3EgiMcs3i4giWJuHt3gibdEHPdgiqTLHW/giwi4mEI
gjFonU6sgjT3WlDegjYB5W9rgjYZOI50gjsgaFgWgj+rNZiTgkJTp5WzgkcUTVcfgkwECW2Tglkn7mx1glnfJHZqgl5lNlSlgmIp
zJPagmJB6E7QgmJYk1iNgmQ2XnhGgmyc132MgnFT3Z1CgnRg5omFgnTc73QZgnVMKJ4Xgn9y05UBgoHj0JqJgoTpT2Azgoz6y5HJ
go5Z3FKmgpBWpoeggpStXJoCgpUyi3J0gpmfTIlJgpqefZDKgpualmvLgp5BRlYmgp/zao9Qgqe8dF6kgqxXLk8Hgq1IJXVQgrP6
RZmPgrVKjYY3grgd5n2RgrhC2536grshymi+gr4oUZZXgr/BvGQGgsQx+J53gsWZ9X/0gsf4Al3vgslA738Fgsnrg1LkgtGcJpHh
gtty1HhlgtxhVIdwgt35BHoJgt5qq24LguJvvYHTgubMmXs6gugWI40qgupkaXhhgvHfVYybgvLU93CngvOe61x4gvSBTVI/gvVG
XFmAgvVzdGbrgvaKCpDLgv8gMXSIgwwjoptYgxZqVZf/gxwuM5ddgyW54VTKgygStXoOgyj5qXHTgylDD4U0gymb7ZS6gypAGFGR
gyz0qYtngy/9d3eZgzFbFF/kgzUq2J33gzrH524Hgz6h5os2gz7qAlBpg0gIS1Dig0mxTm5Gg0oh73KPg0pft3yBg04EqJWUg1Oy
aVJIg1kS54Vqg1wvc3HPg13WqYWNg2RqWW8pg2kz0WC5g2laKWbng2vgCpnjg22S6WXng3FJDYLwg3KP9Vyzg3QJ7HFwg3q2aJcf
g34YpWlNg4XhF4bZg4X5kpzsg41DdE6jg48s+JRXg5ImpF9Cg5UDyHNcg5hs75szg5pkhXS+g56jnHAYg5/rsoMLg6YbLol4g6gv
gIPNg6jAFGGCg6kxIpXIg6qVP152g6w/h3iag68VbHYSg7Xv4o/Cg7mHeHnIg8Cj0W+zg8MmL3cUg8UcDIf8g8dxoH+rg8yaOlta
g9Lt8IK7g9NqRHpJg9UZAnBwg9VTQV/zg9bfeGOtg9hJi46Og+kjlHmyg+nUIWpRg+5xkI0Lg/0664oMhAGTUpcMhAIT+m/IhAQ8
m2AAhAYz0F2fhAyiRIjohAzAeJuqhA/GL5AJhBP8oHsjhBSnTWh9hBS44pTNhBVapHhEhBZWmoKChCJL+WU0hCO4JVB0hCYSvGAf
hCYiM3HYhCwVr452hDNtNoYEhDOPh1/rhDTKV40DhDbGpF3FhDhWrnT2hEEpxYbbhEMke37zhENG4mhKhEbfu40uhEr7oVYZhEww
FWjihE3AoJNEhFAPZZGHhFGJiY5ghFb+YpwvhFpXEZ6mhFxJz3TohF8/kFw2hGHZanFJhGcaXnEPhGc6lGgnhHPd7l/whHPiSJkQ
hHiIDFNDhICEdJJwhIFqc28ghIUGj5uihIZxi1AyhIgRO1cqhIoAzZAvhIuRjl2OhI1a0pvMhI4BQn2mhI8oc1mRhJC9bFA8hJOV
pXtVhJeLqGW2hJgr01g7hKCm31fchKjdApychK6EeW2lhLFdC5q4hLaSU1ImhLj2v1KshLj+8WbLhLyjpGz9hL9YJVMwhMCua5N6
hMYdhmNshMbJM4vIhNTk6FHehNaVc3M1hNd0WGxNhN15DnrChN55pndwhOQkZ3WzhOXHUE6qhOkF5WV0hOx58oj6hO03eJQohPH7
b1mPhPWMA5e/hP+M/3U0hQP1MFO/hQljFG8lhRYPqIeUhR57Cpz8hSLq0GF4hSRxDpYchSXg45WwhSk9IGPihSqfpnOAhSwlb4rW
hSycL2+PhS6aMo0EhTPUdGy1hThP4J15hT1alZpMhT5hvFBQhT60hG4XhUCxwotchUFX4JenhUfk4oYlhU7ZeX9shVUGNXjvhVb0
gYq4hV5LdXRVhWFCHoUxhWHKH5NIhWIuRoxPhWKMbVSUhWLWnptDhWNdu3ONhWgeLIUfhWpMhE4bhXDEzXxbhXIKmIKrhXMkTXcS
hXNf04OGhXP+8WDRhXhNo5o6hXmrSm7VhYPzzn4ohYth5WIvhY2lSHCOhY4yWk9thZNwiFR6hZz6l2O3havy55xDhbNClogfhbap
fp2whcN4iZW6hcPJs3bghc1z+ovRhdOT7mW5hduLWl4nhd1bT1Tshd2D82WFhd3xSH9XheGkHVqVheHBwmpqheKTUoWCheTUlVeU
heeCT20lheimRVTXhei3tmBThfQEHFSihffmNG8AhfkZZ4j3hfpcp2Nihf37q4GMhgEyIm6BhgO2VXPRhgR8v3qshgWEe4Skhgcy
sWhShgj9x5efhgoIRk5ohgw2G04chg/YQ3BqhhKVX1kchhO3vIgFhhVjHFLvhhjlG18Yhhp1PIvchhzXGJ6ohh4+W13GhiJvOYrn
hiMNv5L8hiQVEJvYhihAO2kyhilSvp3vhi7Lj4Jshi+7+HV7hjA1CXCLhjL6GHEyhjtScI+XhjthF5IthjxNNF3khj1FP5IBhj9t
PVH6hkDg9FUWhkd6pYHQhknMwV1khkv1zXnHhlFLaHmlhlRen1/FhlpTdE9whmVOH512hmZZ/JIrhmbsXV1phmtvuGSohnGb+3X1
hnIjlJGmhnXhd1hChoSS14Ykhobuu1VshocCDXprhop0nWfHho628Z8QhpbXjZiehpowZYx2hqAy3Z+khqKmsZ1ZhqPIulQVhqSQ
0WLdhqTdSHdihqe3r5+OhrMFbl7/hrQQRXP/hrVF3of3hrqgLHRshr78DYTthsRc8mkIhsdlal/vhssAxXXzhs+B85vfhtF4VIjG
hthXK0/xhtiI+JaWht1MWYqQhuKdYIIGhuRGHVEEhuasCVmohvZv5GYnhv1XxY3fhv25eWljhv78uleKhwAIs5NghwBdO3E3hwcK
Um02hwiRWFPchwkcNF9KhxR0qWvehxsn8pX+hxwyslgChyCVe3SmhyGhQU8mhyMCTGCehybtam3qhyun+VixhzC51nJwhzkFKo0S
hzsz7nYgh0SSD1x7h0fOnHQeh0yy0YGth1CsQZpdh1Idy56Nh1Jc3WkFh1PoD5RCh1Su63T9h1mx1ZTeh18cgFNKh184629yh193
Ok8Ph2Th9FRah2gbkFaJh3DclXUqh3MAO40mh3UCUGTph3Xl/Gj2h3X5i2aMh3bSv4vFh3rx8ok0h3uSClJdh340LGxsh4FwlIRe
h4GbtYmeh4gpgoKmh4nuI2ECh5J+wY06h5Oh7lYfh5U29mGxh5ZLTG7Mh5txMYNLh51ukX5Ph6F7Gozyh6S5e3sIh6Txv40Wh6US
Y3/th6YqE4TUh6ZcBYgMh6eEp3XZh6uxsHrgh64yjGBPh7FGGFP7h7KE22dHh7TOAJVyh7YMZXNQh7bcY3seh8Qr3YHCh8uHfIA8
h9AxEFO6h9QU7V7gh9XfZ1AYh+Ij34d2h+RA6ogYh+RSp1DJh+SkIJJ2h+gVe12rh+7yj5d0h/Cs34xjh/TNZ4Loh/XGeFmmh/Y1
HHk+h/hq6pZ8h/mZ5Hh0h/motZKZiApxLJBriBIcaJISiB2cbn1xiCl4qV0EiC2psWoHiDJ6c5R2iDLnQ4b0iDULUW5kiDU1A3HR
iDoTgWX5iD05HmOwiD94w3fQiEQxmpTxiEm9tlTyiFBG/ZP3iFCs307XiFLBLWmziFhsZYfviF+XymxriF+kVF+9iGRhYpqEiGSA
+mdliGkZQVybiGlCkmMAiGnFl3jJiGvwyYuyiG+pOVMoiHD7XXmViHKi0IxdiHaUy3qKiHgVx5xriHjgmmj4iHlb21Y2iHzPP5rj
iH2mRIawiH9VNVkSiINhWnUJiIWi2l1CiIYOkXZ2iIglQ2fMiIlj/V7jiI41k4HBiI6jF2F9iJb3C547iJlvJoBAiKFlenyAiKUC
aIATiKXRqVkkiKl7HWGNiK25IX6hiK79IGKOiK8O9mbRiLTeQIRYiLT3lW6ZiLdkKItjiLgYFYj/iLyKH1VOiMc1I3fziMxBa2Mz
iM8jwX6RiNbaU4c5iNd1h403iNe1nZ4JiNhzPJPciN/bQ1nBiOAZYWAIiODWOViliOskzouIiOt6+GFiiO3rqm4liPS2RYNtiPfB
C4hRiPt6DWzbiPyWNokfiP28AFxciP6a6oBliQhk1JvsiQk2CmogiQqGypvCiQtBmJmoiQ/jlZ9JiQ/k/FmDiRhO0pwciRm9LlHz
iRsr8XooiSg7G2rmiSr2SJ2WiStNnnuXiStjnpUfiTGZi1DLiTM/MZAIiTviA07/iTvyj35IiTz4NlAHiUK1nX0ciUX8P2+jiUYH
X2oEiUuf0H5RiUz3G42yiU5Ud3ZziU9K34dHiVUN2o/piVWB+myBiVWbaVoaiVrfN4cliV4C4YuGiWMd8YjgiWchVZ+DiWh0T23o
iWoEaoGEiWx7t5jfiWy2G06CiW7bVIstiXIQtIMTiXQV8mkgiXRAiZ6hiXUFE3nMiXhMsHLoiXqocl0DiXy0I4zCiYB6a3lriYDq
1Wj9iZgcKXRciZjuJZetiZlnpVNSiZ/DOZ2oiaZ0sFSjiaey05YFia0cm1zpia4YI2ytibIqyWMuibJvZ04KibOX+1z8ibVdfoXP
ibeQjZ2Tibl2LYaxibpirHjAicHx0IWVicKVHJMficYIyZplidjVWHHridrGz3zaidsWFH0oidunZJVkid8fbFsdiec/qH4AiegG
eJrkie0WsHveifSPJpNzifWQkZSlifW7wFlyif2lPFF3if5oVXftif8IelvWigPRn4NNigXE3Fx0igyjq5vhig1pXZVCig5i5Ypx
ig99MFlmihGDRn3sihORYGS/ihzyfFJuih1tp4J/iiR9BmXMiiZ9hFnIijBGVJOcijIT05cdijmN2VWCijtVPE9miju8zHm3ij32
XpPSij7Qrpkgij/+wJk1ikA6wZOLikB3GnJoikNpXHUgikkdzoEtik3xlGmjik7PM454ik9/b0/8ilIHuGWcilQ0UIWjilrG65PG
il8PIYb9imZxB1dhimg+Foruimhh8lTNimv9SY9bim17/n4lim30FXvGinpGfngvioIb9XB9ioclqlrHiof25YIaiohpWXikiopr
JZxGiovkLlemipSMeJGripXVHI6aipbBLptOipxiy1eiipyHNGuDiqto+Fbwiq3HeXfiiq6H85i2ireSOF5Jirpn0pLcirqJG1uF
ir0JtY5jisCq63CNisRF5WZOissBz3T5is+TDYwPitH5iZNwitMqipaPitOGq383iuL+enJdiueNH4FYiumpvmPDiuoqH2xkiu0e
PYPwivPa8Xo+iwnXmZqCiwwoUmwLiwyRlYVGiw0YnXimixpj9mWRixyZ7F02iyh3YVp2iy1k/oXRiy+naF4NizaHoZVJizo1SZrt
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
kkZuaGJRkkyI3ZHnkk7L+k+5klbeWoW+kldWYHB4klen6pkWkljAHFbrklkAZGOyklqFC4ENklqyFp4MklyLq3uNkmBcTpQdkmcU
plIokm3YpmbNknBogluvknm6T4M2knq0A3Fskn07elAMkoczjXrzkoijx37DkouJr5Rokou3AWZekovXdnDYko0VYmfcko6fFGtc
kpATP3ZykpApdoGekpRk/58hkpTw0FwokqT3NIN5kqiWy1p+kqt0GHePkq1cfng0krN+mX7GkrRiOWVGkrVaz5egkrZTbYbiksLV
IJ0wksM/R5h2ksPQ207Nks6bZl2KktAsLlQBkthLUJzNktkJBHj3ktlv/Ga8kt31O4QRkuARkWqGkuO0yWbWkuWE+YXukuygxZLK
kvR7Hprfkvnj1GwVkv/Bo5klkwJh8WLNkwKJC3N7kwKTD5vvkwb94XH5kweJHZD+kwjFbombkwybzHdSkxXE5JLqkxxL/o//kxzN
JYf9kyMv0WRskyshCXfRkzDE6HNqkzY+BZ7AkznM+4dZkzokqG6dk0CH44hfk0Y0TE9Gk0aB5GB6k0uKY2Y4k00z1Hetk08C5YcD
k1cWyZjAk1pe+IVfk113zm/Ck2DiUGvak2XU3mROk2p4B4Fsk2vIQVidk3AtaIDNk3KMdIxok3QD92aSk3QfFJfLk3ieam44k31u
7JCPk4GSeWptk4KiNF08k4bJM57ek4f+y3WRk4sjUFkLk431o1GNk4717lQ2k4+E12KKk5PO6GF7k5ZCHk7Uk5ZhOJM7k5o78WiQ
k5tdxFpAk53f61wnk6B33I9yk6KsLlR0k6WGx4RNk6xH8p7Gk69hxlTfk6+R0m4Rk7C6K3xuk7NiQ5ywk7SVm4RXk7ZU+YXFk7gb
P2W3k7hPBnD0k7uk4JaZk77GLXHQk78FHpkYk8O5hHAZk8VBnoSQk8cSC4qWk8nPfltqk8qm5YJok8yHPopkk88tK169k8+fu5SZ
k8+zTow7k9JsdIuok9OTN4g/k9Ps3pYLk9iThVgwk92uvI+Bk+G6t4bFk+SArYjIk+cml1iGk+cuf42jk+0E0JX5k+6BwV9bk+76
TXFIk/GMKnoBk/InsWwHk/QTuHE+k/iC0mzok/zGjYFVk/6+D3falAAsWVaZlAFe+Y1alAQ7zmsQlAST3IAYlAZ/FFzAlBOFg2d/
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
maM+e3iYmaO2uU92maZ4G3bcma2Om35rma7WWoPZmbPSOoR2mbZeTGYymbmmpFRkmbm5OV4Ombxx/3POmb4ui5DvmcPdlnXVmdEb
6k/jmdJO4G+RmdN/IZAomdPhv2rwmddvt2NQmdh19oqlmdplKWmnmdtCXHKomeCrVGPOmeGhw2mJmeNYTIXxmeY7hU5SmecHqXDf
mej3D2clmexTeYz1me1JIV6YmfCBqYLfmfcXOJrImfgZIV4KmfryclfCmfzcjpY7mgFUUVTBmgJlL07+mgLs72BcmgNHJmA7mgN/
LlP/mgVLX4cqmghID4jmmglbMG8rmgoqU20OmgtAs2TBmgtl3ohVmg8oUGOgmhEIzX3PmhVUlVWsmhk1M1R7mhsbeYpMmiERiGu9
miVYio9rmijMKlPHmiqa3Jg1mi01DI4rmi+QBFB8mjDQtoJfmjgKaGaTmjiPClxPmj+0eJXHmkJPgYtKmkoUYVo7mkyxwFwCmk08
BZUamk4ej4Vimk6QmVYimk9WLWE4mk/g1lbymlKoSZTBmlR5WHdemlWRPY+jmlX/hGPEmlhLDXZbmlnziFjrmloEE2bhmlq6AHoT
mlznkHCQml5m+IWvml/nuo1cmmZVrIgJmmegfHHbmmskqFtdmm8NKJn2mnNRP4mKmnUVZJlnmnU/aZ5FmnqAJoZ6mnrt5oRHmn1r
o1Kvmn/cc1KXmoPAf5ZWmoRWjl64moV0G2/ymottG3VFmo7hvISUmpImL218mpJFboijmpJzoI/ImpL82XbxmpnkyU9umpo4hWym
mpv8/GTdmpylKni1mp1tvGpAmp2R1malmqZ6kWQNmqqUip+EmqvHzImLmq+Ln5AVmrAwSWy0mrMUi5tPmrSVEHvBmsGneX/SmsJB
nYMams3gKItGms+SpmqfmtInCmcSmtXXu1zumtaZwk7TmtpVqXsRmtv4xYQnmt3TKo59mt8C1HuGmuiB7FaxmulJNlhAmuzZC2WD
mvZYuIXmmvZnq2Ormvev034Vmvsjr3zvmv9DxVD+mwPvJ2wtmwhp0Hw7mxA8+mRcmxFGg3G1mxhhwoiNmxnWyliWmxoxInELmyCO
cWHfmyJ8R5tFmyuaXWqzmy4BiWAimzG9DHAfmzq+tnUrm0uULYq+m1PkXJ37m1Z9/Zpxm1253Yc+m2Bv85y+m2NloJV/m2XiG3ir
m2YDqXfem2YR+Igtm2bML2VJm2ifxIlsm258sVV7m3F33ZJ4m3ZG6E+Em3gb4YEKm30eungDm4JgWnkwm4XND5BJm4sPH1r1m5Lp
737Um5kIR1UZm55dGX3tm56cGWNem6OxdJE9m6Sm1mIjm6V3n22Gm6d8I58um6pNL3dfm6rn8p9Xm63d2WC/m7I0/5WXm7NJ0Jf+
m7VJ/Zpam7VSGGWIm7eWEmdVm7tWKGeQm7wqzVCBm70hT2okm8Hb22pim8UPg1wdm8r/8p2Pm9DmWZeOm9HuJnd3m9WFhljMm9uo
d5Zxm9wT5ngMm9xcUmKZm92M62Cjm9/w54Wpm+h7VZWIm/QNYpfIm/X+c4N8nACQ/WdWnAEst2AtnAifPo0ZnApOgZwgnBDIqZ8M
nBEArIGYnBRh9YOinBltUIoPnBn04lpjnB3PJmTFnCYfdWOGnCoaXU8snCpCwoSBnC6W1XUxnDCOzlAhnDV4gWZtnDf/t3kznDuB
Wm1TnD1XEH4ZnD/k1prnnEEtzVPInEM4fVBSnESWwnV5nElv8Fd9nE2YLXHunE2rAIocnE6jcVZ0nFXfGoXlnFarxWQ4nFba23mY
nFoEtHS2nFtu1Z9HnGP3mmwdnGfDKJjBnGoXHo4DnGvNF2z3nGzR4WcQnG0Ru3xGnHHRZGt5nHaa2k9onH859ILQnISgjV8/nIeu
p07pnIe6A50InIlgM5g/nI6Rt5lGnJOLUVwEnJP6h4wanJmrCGEanJ4Wa28fnJ4694nTnKH6XJk7nKhi312+nK6rVoI8nLE8yG5N
nLOcF4d6nLfdQWRXnLvAtIKnnL1642bVnL8m/mQynMU7YHLxnMbCDIQ7nMu8xlSFnM6ge2rbnNViWoVbnNWlPGYMnNg/3FjAnNm7
RFVFnN/4T2s4nODlV48AnPBmDY9SnPSfr3mAnPVaGIGDnPoPEHlvnP113lXknP3SeVQsnQAdJm7xnQ+YTnGUnRSkX4xunRrOfYMR
nRs/t17ynR6PdGfwnR+ec1j4nSANwYDZnSAtQlVunSJHY04JnSgPQXY2nSpqflbGnSuyZ3FZnSyizp8InS0ivp0AnS546FdHnTDC
rV3enTHhEGZbnTH0h5PEnTH36VtjnTJ3eoZNnTKhN20cnTPb0X2LnTxsuV9vnTza0JQBnT4jM1bKnUJEzJdanUJ1mXtnnUMzdlUu
nURt2XYunUa4LYTcnUj8mJiqnUrQR1/5nUyemXLZnVBRmH0WnVPJ/VRVnVc5OInknVfQr5CUnVgxJVe6nWSZ3GE6nWa5SIa+nWi6
xFOvnWrOlmEinXGyQpxdnXI3RWTqnXLMW2E2nXft3XaZnXmuJGavnX1f6m5anYOfcVPonYT7uHi/nZfqxFrQnaIiQpThnaWQ2lnK
nadkmFqhnak6umwwnalo0oG8nazZaZ0onbEy2HA1nbLEdIh/nbZBdX1RnbckDJVtnbg5y2APnbojRlQjnb77r5n1ndBJz46JndN4
2GDzndqs9WYHndzoU4gNnd6BhX9IneDyAorAneHQkY+tneSB3k+3nebBtVtOnetJqmDSnewSoIVLnfd3yF4Wnfkub5ylnflqLVEh
nfxJ55U8nf4JfYpFngJzv2VgngjEoJPQngpnUX4rng0AqWdKng11v0/Ong23VpD1ng+h+lkInhFVJ4k3nhKejIN6nhLoeYGTnhyh
IZHtnh5TS5BQniFsmYxVniMuaIbxniNg/WyFnisnepSmnjB0Ro5vnjE2VFKEnjH6jp+GnjKn/153njoU6JeynjuNQ3DxnkJTbV3g
nkKMSojLnksv8YMWnkvvDmZ2nk/oj3WMnk/z0I3MnlHuc4gxnljKD4ucnl2R8pd3nl7jYoG3nmCZj4mUnmIxZZo3nnE9EVv/nnKE
CH8knnPoYWlYnngUqk6gnn9h8Z2bnoLQYYpRnoX0SHvdnogSA5nunohXwZAenpJWRmwenpeUd048np7+VHa6np+ZZIZonqBFapVn
nqMdxHjFnqWWhJ5QnqeZkoJPnqlYjmyHnq5zu3qPnq54Xnx6nrRmYJO7nrVlJpT/nrXfIn2unrrjmGrRnr0rBU9CnsToJnJAnsqm
DnDnns5yjHy4ntORU1VBntRR5pTwntvnBXuBnt9DGWYvnt+lk3MgnufFTFCznuii75minumtiX5Nnuw46JH1nvDsJIKxnvVU/p3g
nvb0+ZT0nvwp3IsSnv8AombjnwEPGmt3nwWoB5DynwX9j4YHnweEv2EGnwiOkYrznwjQGVTunwzGRpXvnw2RuHmmnxA+64urnxGA
9Wx8nx11d2XUnx+5Xo1CnyBvvWrHnyPZ1HJqnyQGcHXqnyVBaVb4nyWIDnhenymMGIF+ny0YgGKtny/J/GC2nzKRCGYtnzdCDmQ+
nzorNHtRnz3LYlSRnz/m8YeXn0D/mGxVn0Kh8E6kn0SsXHGjn0cd/VcQn0dXl4USn0sfbGXAn05UIFRCn06qWHxrn07T2GAan1Aa
2G+Bn1D7BY5sn1SiqU8rn1lJT55tn2LNJ1ehn2WO15t8n2XvnFPLn2btLGG3n2iww37Kn2j0I3g8n3AG8J3En3Gq31MAn3kvxFbN
n34QWmkmn4D9glrvn4ekhINnn4966Jfwn4/R3Gown5FVYIsUn5T6Tnzwn50EtHUmn57N6XBfn6NYblwgn6SuMpvgn6cPumVVn6fP
Amgxn6kOEm94n61+e5Dsn7O00G16n7RJ0mCsn7cTVmhRn7frDZEdn7hzB38tn7tq14oqn7wbA2p7n71M9W4Kn75P4Hejn8KAHIra
n8P95lhMn8olIXTXn8sUto1Kn8vAd0/vn8wztYGnn9Bd/WsLn9D56oj0n9QLhZFkn91h8nnjn938eIGmn+Pmxpt+n+QnEGRdn+bL
xoPKn+mZRWyfn+x4HHiEn+1DWVJAn/B9pHV8n/OPhU5Zn/Q5Bpkwn/c1OHbun/lRcZ8Ln/0XZlByn/1GbY9On/1PDXOwn/5OG1CF
n/7OOVFhn/9/pHLDoAMTVG4JoAcYI4J1oBny6FAGoBqnKn8uoBxUi3WxoB2pIoOuoB2xoU8goB8cEl5RoCMBg4CVoCtog4mXoC7Y
HYuloDFIVppioDMy9mxdoDUanV7hoDbPw3gsoDcApoduoDcm7Fy4oDejXp8joDfacFMloDzXTVkZoD/RO3xYoEfxymBzoElFb5hw
oEl8U4P5oE112I3KoFR3eJFZoF3TtowDoF7cpHAFoGJmz2pgoGU91pGOoGtcdGOmoG5vNnG5oG8BN5QyoHGt5GinoHHLS5qsoHLn
MVqSoHMp+JMHoHPhvYx5oHYzW5EhoH5ilpOOoIAPSXghoIN1WWZ0oInxv437oIxU0ou5oJNDrpXEoJYymI5ioJdXc3GzoJeJymoi
oJuowoLPoJ1qmYYdoJ6XX5Q1oKJIEntgoKKm/osJoKX5nmbAoKbaUXd2oKgBFWCOoK4dGW6moK/hpmtJoLJ4y51LoLS9vY9aoLYe
6YisoLdzxoB+oLeK5mjeoLlAQ4nQoLl2VnuPoLuJsoWdoL1xe2ehoL3YyYYSoL55RGy3oL6wmYPSoMWBsnGfoMb0N4TdoMpXNpr0
oNfViWCMoNhTn06woNlhwFouoNsslGAvoN66qWCNoN/4rVKboOIYTl7foOTP55pPoOTlKpStoOU36XWuoOdObWvyoOfNEpCRoOgM
uovaoOquSJQZoPJOG4HtoPJlkptwoPrsvJdFoP0Z357OoP6I4ZEboQBXLXcToQDj51BDoQJbSYTGoQLl8FucoQTOznTCoQrk71XV
oQ0L6Hp2oRI3CI2moRKItnSMoRd4eGVToRspCXLsoRwM3XtCoR7yFFv3oSUKpnVxoSnEn5dYoS7azYLvoTM98nX/oTa4nXSaoURK
jpEVoUTmWYfToUbWXHKroUeRxYg7oUxuJpzvoU7WVG0+oU8+KZ+PoVP7BYAqoWGJUIURoWWMkXOBoWkE73o9oWxycmpZoW9NO4MF
oXMEaY/SoXgbOXR7oYXir1lnoYhSoIRioYi4jZrCoY0daVcpoZIXe3aXoZO6NmieoZQh506WoZYt3oUYoZZd11T9oZo3mH5ooZuL
gJ7YoZ/Tb4MooakfWlU5oan5fI5HoatOC4ThoavX6X86oa9Z9Z9GobF491ASobKKfXcCobTf35LiobXWM1XZoboisI6WocCmd4ad
ocDC7HBeocmPdZ8CodCR72+XodIhb4L7odJYZJCuodacAo4codhhK1hIoeHcS3uyoePPWZQhoePaBmeroeY2VWjToecdlJJDoerp
SYIXofOtamdDofO2LX0CofZxy1+jofef7lUkofj1H36wofpp9G+QofwXJW/rofx7+pnqof5l4plfof7hHXTJogGzMVOJogXC5G6t
ogZkJIiOogaW/pxUogevu4wHogjBQ5XiohJWnXNxohxbf1F8oiGm8H8AoiIA2IiqoiKZIpAdoiOTk4lRoiWBUouLoinWd1u7oir/
5FR8oi6gNF1vojBgKWJ6ojHIQWD3ojJtb1sSojWpr3dNojXvz5Q6ojbe1FoMojg4C28jojoQwX+2ojpO22GfojsuJ0+nojyO8mwp
okKgwIwcokfsrGdUok+VtogVolJNCE8Moleb/4Lxolse43t4ol5+eI+/omTD7JKJomfK8XuhomjpwI+Mom2ZCIgXom8c1VzkonJ4
X4kGonrpm1O7on7SfYTJoot994vQopFm5XrBopPTCYNPopdLnnUzopepf2RvopqXqoy5opti312aoqSZ/H1IoqiikFH9oq0G1Wbx
orE33X6/orPOulSmorbX3mqEormv7VXLorwnHXkuoryZGVHTosIqTpTqosK9GYbnosQEW1LAoskc+pMAos8ukp1kotTFK4GXotUo
dIO5otojfGDBot1Pw2K6ouCTsWi0ouQ9GXProuX6IHubouvf9H/movL6LE5wovgr7pq9ovoEulaRovxmg5PCov5/loAiowm9dHtl
ow20KI4QoxMZbl7poxOTF50SoxRuGGQ5oxdHEpx5oxdLd2Baoxm/K5Qioxu5x4ChoxvU8JXdoxxTaVpGoxzm2ZJ6ox6p7ZROox/6
aFsfoyACsnfHoyZVR2/boyolLYKGoyvsCma7oyvws2qVozdAwF6BozhsdWNNozmMAXCYoz0mho0Vo0PGd1Syo0S8s29Io0qudGiI
o0vk/HdIo1BTBXwNo1GEUZ71o1dmDGLIo1kBOmuqo1t2lpxJo2SD33S8o2yUB33No20p+msdo21TVJG+o22GQZJEo27zwYJNo3n6
S1Mro4LbF15Fo4UhkZwyo4baWpBVo4qHD4eVo4qjKWBoo4te/4GJo5ianE+9o5rVcIe2o570mGKqo6XSnk+8o6Xa3XiAo6Yc8Yli
o6dS+Vcso6e0l2Kvo6n+eG6Wo7MjW2yko7YoKlhQo7cCLGs6o7gDLpgOo74PE2Tmo8Ae1IbEo8InV24Uo8cOjJkZo80Oq2dAo9CV
WZqNo9TrO59po9Wc15xto9cf7VKro965BXiFo+Lm42iTo+qnQlSQo++lzJR5o/J1poO+o/Tf2oVmo/iLWGDfo/6/qGkDo/+QpIiA
pAiZN4KXpAmlhH+EpA3hSGAHpA9dC4cppBMGnZlspBPR053spBVmuWmIpBWLkIrFpCXomXpjpCbFjnZ+pCvN+5X7pC80uHdmpDSD
FppqpDUPMFxUpDjc5poQpDv06WMqpD2qb5JmpD417XX+pEL4lINqpEMOuFOspEMvWWLUpEaolHA0pEbqXGhnpEwHs1uQpEyqSo76
pE646pzmpE8s5WtApE9ujZpbpFDcz4uxpFG0ZVUCpFoFdJpGpFzdw1KQpF0sOVC8pGN9p5fKpGSBZWc1pGWiDZPfpGfLQnfhpGn+
mpO1pG5W914CpHCVxJxEpHGEk4EMpHzx8FW4pH4bnniupH9NmZP9pH+HLodzpIAU4XTOpILLNYvEpIlVsoNspIyh2nTmpJM9FF1h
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
qetC9JTJqexWP3xXqe00UWgUqe2TrGJ1qfEdkXA2qfW63WXzqfgwWHsvqfj6IIRaqfxClFPhqf1b1lLbqf3GaIumqgThdmGnqgjF
a5dpqg5hCJazqg9MzZMWqhIOgXh6qhteJViDqh71KVI7qiAQ4WpHqiDMG41HqiHIVoT5qiZihonoqikly26YqimG8Y5zqitvE2oF
qivdVWSlqizquHPDqiz0GXINqjAew2mAqjGf8XI4qjKMXWxQqjmskFcCqj5zqZNuqkGCiYAsqkL+OJxYqkNeZI+xqkO21HZtqkUl
LVhyqk8rNWKhqlN7rZChqlS+foGAqlWt4XCdqlYcFnNdqlZ49XFtql+K12RnqmLwX21EqmPJSoo1qmf76o21qmpo3k8cqnD4pGa3
qnGIjGR+qnWitm2JqnY2VluAqn1lg4dIqn48joq9qoKMq5FtqobA+ZPlqoc/L3D9qok7qmvXqo5geWMOqo9Dx3z0qo9Mbo0lqpAz
wYQtqpFUMXAJqpJTMJfOqpTmBXckqpzAv5JIqqQOa3CHqqULZ1dnqqqM/5Ciqq2vUmi8qq9FW47Kqq/ZCH+MqrI6NGJzqrQwDJs+
qrS+D4EcqrlyQ1dTqrn8GYcOqrxiNoAVqr6eFp1Wqr+QEoPVqsc82pnCqsppvZ+Mqs7cGJbDqtBq8nDsqtWC84dxqtaBCWsJqt6w
dJOfqt9LFFDqqt/peVBKquGX8VKDquHPSYP0quHta2CwquLIUouhquinqXycqui2AZiGqui4dJHVqusL9ozXqu3S1Hy6qu456H3h
qvQbZFrtqvfnjFecqvkaYGzZqwIm953XqwKUiZUuqwWzhYoTqwq5xJ91qwx+QIhsqw94o3JxqxBLlp5NqxmJ8Zk6qx2LZnVvqx4V
DJY0qyKfimtXqySxvHpMqyc4JZ5mqyuETWYmqzBlPoEwqzK9znyYqzPSgpqlqzX3ioStqzX4nWDwqzjmToV0qznr3lJvqzx4PFTa
qz1CJHxdqz5kN2q1qz7suIgWq0ZaNoVeq0gnhVhdq0i18X31q0mlyleIq01gH384q1QaAo+Pq1U3921/q118F5j/q13UuYzKq1/H
bGrKq2GJjGdkq2JnG5HAq2hUv5Sdq2soU54Yq2/IQWFOq3l/eFk1q3sJ/2Wsq332E2YTq4FSE4ZYq4cq35m2q4wKb2lOq40MzZft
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
r3iZjYD8r3oVEG+Er3qPGG4Cr4AxWHY9r4kIMXKDr4sXLJexr4yKY2WOr46vZU7gr48k0F4Tr5Neu1FJr5eMUJAYr5e+loqkr5oN
rm61r6KvmmNJr6ZyPWOUr6aPMWQur62pcGV/r7SH4m6Ar7ab53oPr7qAk4o+r7ql6Wglr7rAV1PUr7ufcJWxr72vyYXTr76UK4c2
r8C5OJrhr8NXootEr8hTwU8dr8iiWGVdr8x/Nnlpr9Af2YiVr9SjEIerr96oRmPIr98HwGndr9+YE3C8r9/ZNVatr+N4D1oCr+aP
mYZMr+l48HYNr+peynpdr+3i51eer+9UU14xr/W5cYEur/Y14H+gr/bFfVF/r/jbnWD8r/wEBHg1r//DQoqVsAc1MIZ8sAepnHBd
sA1FlJqzsBKtZoKdsBX/yoG1sBrvU5zPsB5vzJutsB/QMJSPsCC90pzusCDlz2vDsCVdhJBKsCZ8V4arsCwMhWZusCxTZ4GRsC7a
pIE3sC/DHGnOsDPoZXHqsDV3EGcksDjQ12ACsD/CanEasEKJimxPsEWvGXwAsEcih5Q7sEi96GkMsEoKLmp0sFJLwXXWsFKndoSy
sFa7z21VsFpGEJQ3sFtlQHLFsFtra4HosGbT1oPLsGiy93nysGkLi2nRsGzO2mdgsHj7WFG2sHsc2HzOsH1Yalm1sIJpzo4hsIaq
fpyusIiypVbxsIoVL4eksI5wJlodsJdg65LBsJekvYB5sKJc0GiysKVncpSMsKeNpGWKsKgswpUnsKtLhJZasKtTGoq5sLaKkITM
sLaiuWnrsLb0oVtUsLdMglUNsLmCFoxksLm3GIGisL6Yc5eksL7cq3UOsMCE95BqsMGGImm1sMHg0GepsMMrRH+ZsMTl/XjUsMfT
zlinsMiz4HIGsMjtC11NsMqDfVJysMtXMpnasMxoe1Y0sM25Vmd5sNo3DpOjsNqfFX1KsNwUeHHwsOKxqpWnsOK3dZCasORhJGO9
sOY3LGHtsOeLz54OsOmRN2mXsPn7Apb1sQbCu3QSsQkMl3DbsQrJk1kBsQsq+Z69sQ4q6XFEsRODt2+CsRP/T2TRsRQBe1CysRXm
Ums2sRakOGeasRvoJIBfsR0SfoScsSPgi5SLsSa0F5dSsSgDn29CsS9O62PPsTfU9YxnsT4PplJtsT/HCXmQsUD3fVZqsUD/H4/k
sUq+lHsAsVhFxpALsVjnHF8HsV/KdGk9sWT8hWe9sWafXoCfsWfkF2lzsW7UCpuhsXhepFr0sXkCsFndsXq5zFWXsX1rwFJYsX8F
DYV1sYYq/nDCsYd+kGnmsYnmEIujsZLLdHPIsZPJQ2mSsZc02YmCsZ38IVrpsZ6zN1YNsZ+5HVu1sabU0YW7sadK3WSWsahfMmKe
sanNc5yUsatQTZcksa1ECmIUsa9cO34wsbHj21fLsbRikI9RsbfnjWSFsbs8/Z+Csb90koYWscCaKI33scJT/X4uscZFNnKjscaY
B2B/sccl2p7Qscuz4GGBscx41Imwsc497HNlsc6mZ1C2sdD51WrVsdTpEFnksdgYi57KsdkD9WEEsdmJCo93sd58kHO8seKiD4Zd
seYUJZthsecSnGhysedecId0sekAiYkssezFNFiHsfJ/44qasfgHY2nVsgR7UFUbsgnerVQOshY8151yshfE73+eshf4223dshqk
YHR2sh8v0HFTsiqMoJCmsixtYZTjsi6E4pyosi+mHJlxsi/St5KnsjErwX3Rsjh7MVSzsjnpwmOusj6EK2kqskaIvpgvsk2dMXe/
slRKrIPzslW4V42AslaxL5Vwslsya4wesmMO7mzpsmPJm1+usmVbPWqYsmnojnQJsmnpyobtsm03Kpzosm5XS1lFsnSkXGbqsnfj
5FtRsnyruWlrsn3USE4Usn/v3YwnsoBWp5GEsoZ7FYFzsoiUalhWsokahI3iso3XoHYjso/mKF5SspL97JA2spMsillVspPTWH2Y
spjEYV8esplU8I4LsppqcINcspwAa51BspyVdorxspz3SFWosqKTUVdBsqQTeXwxsqQ4g1nQsqcEvXJ9sqety4TosqrHuosgsqtn
14l2srUNa2u1srbzc3mosrqgtmzHsrq6IJDAsrvbupuzssIqyJS3ssfFkXMsss3iaH+mss7RiYZPstCY/Z1+stGP1p7PstIAGXfs
stJ3hHhUstK/cWhzstLK+FBustPPkFPrstPp9FEOstle2W67suSXxY4osuZFn5GCsulTLI8FsusmzVWLsutZCWR6su8x2n7xsu9t
GFkgsu+35oX7svByo5RvsvC51m2WsvHLEHMisve6wnWysvkly4wGsvucGHM4sv0TxJCQsv47KYb7swFjUJlDswUwmJW0swkT4HEQ
swxhi4PFswxyDH+bsw1SoJlRsxcgq3wEsxhumnSdsykZJlQrsywuiF5esy6BopEGszDNVGUQszG4InvVszMVWXDNszPgPVTWszWC
o2EmszqPTH79sz1VBFkzs0BOsnJQs04G2Wgis1igK4xCs1oYxmn+s1yxF1OBs2AkjG2ts2HPhJHKs2fOYWTAs2oVyITFs3HSeHEo
s3Jz73nus3PzTHBus3Q4j4cGs3uC4mTcs3/FRoiys4BWd3Zhs4I/gFi3s4MhlHVGs4g3yYSns4nHvIKus4n0L1Sbs4qmK33ys4qp
lnuTs4sLMmlgs4zQim4Ss4/k5G5Ps5KAdZx3s5gxUl7As50qcXaEs59JQWTfs59OuWzks59QllqOs6EGkpgSs6Kq43gas6O2H1yn
s6fltG38s6pkBWuts6y8dYmVs62k+VeDs7NImYTXs7/zHJ9Ms8Ad21jFs8nJumPbs8uWa1MUs9SLIGh/s9Szr5X0s9YM8pdOs9a1
9XCis9qhW4Igs990h2frs+aHk5bKs+rQ+Vd2s+sviGHqs+8pGIALs/H5rlmbs/Q6Xn7Hs/awXoSSs/rXzpZPs/wfJIddtAiQ7Zvm
tA9sdHyhtBUF7F2mtBjGMHOytCKLx4uKtCfoFYwYtClgMWdptCnhyZi9tC8g41HCtC8vRGXDtDEwVpMitDRECIaKtDdsQIQ4tDpl
H1BYtDzq4p5otEgFG1qotEnvuXs7tEtoB44ytEwZBZJgtE7g+GD6tFPKpoT3tFPZEY2EtFrTSJ6StFx1TIwStF83pXNDtF/XUIok
tHQbT1X7tHQqmGJbtHeHOpW9tHke6WRHtH0Y2FmStITxrF2WtIsRLHomtI0GU3DUtJCtM3iJtJDZLXj8tJNCumMBtJXk81J7tJaG
t1g+tJgcIHTItJu/O3BmtJv2fE55tKaZ5YFBtKj4+48wtKuRTHOCtK1Nk3CatK1RFIvZtK/2t19htLE2vJMetLSjyng9tLbON3UE
tMDOtI3utMoyPY6UtMzxw4LgtM/TFloZtNEJp3KBtNTpWU/VtNabkFP4tNoH8Y8ttNoxR335tN5mjmEetOEPFn9ttOS9WU7utOVu
OFz6tOnIdHXTtOnK91DNtOtg2mxztPFuOngGtPM3PnfmtPr0LnXRtP3HfpPTtQpKmZ9QtQx+f2n3tQ2ywoXbtQ++62rdtRGrbIMA
tRKnYF4XtRLwBpsftROS4JuXtRRRtGactR5//VBgtSIul1dRtSQYpk4HtSdwUYSXtSl2dGRmtSowYXaAtSzbEmtZtS0qxozWtTBg
DVOrtTVzcIYotTbFSm6etTmDnGTstTvNXIKLtTy9aYyetT62+nPjtUCO63EBtUR2aohZtUS92Im/tUT2d4t1tUmpJIJ6tU/OtoSu
tVAW/4kutVDUrVEVtVQoTJxftVdFS3b6tV0WgVj0tWGa8F6atWaRfHydtWqANmP1tWsTvovytW+y7JVstXKnElvgtXPoMZsDtXs0
ZWeltXxVkZaVtX2iaopKtX3VmZXatX32bI7xtYYjXU9ztYcdOFt9tYyOLWFttZA8417ZtZJLEondtZehyJtJtZ5+23DEtZ8wtlHq
taDF4HGQtaKpJHuqtaOGbmI1taky4XYstayai4+LtazaxG68ta66dZYqtbDjqIaItbVhHZmstcNODYr5tcNYNZ0qtcOHPVmXtcX5
X2x7tdC+z214tdLY+l91tdw0umaUteTwDnK/teka8Wggtemx0mAWteoJMZArtezAXHO1tfCpCYkotfeFwFITtffqdoF7tfrua3YT
tgAUHoZXtgXuX2UVtg0Yd1UqthHIOIdvthgqaF0ZtiCxLH0AtiSP1VNZtiVQ4l7ttiVRm41ytipd02twtjDddpIPtjI7QJVitjlb
YFC0tjmNKmzUtj1rC1l9tj6XPmJDtj79SE6/tj/r+32otkX/mGj8tkdVPYVHtklkZ3YEtkn9qpF6tk9UKFggtk/IjVrntk/f9XUI
tlAhqGBStlN0mJBOtlU+v1t6tlpADIjTtlpj/1OZtl6FDIE6tmImYYrGtmiZi3WvtmqU33qRtnGkqlKWtnSzMWuxtnWxTV/4tnuP
2k82tn3Xn2cYtn6WP1EbtoOvsFsjtoV8Z2jwtoe6CH41topAZoE1tpFBtoectpKN3GTutpLMhomntpkwgoVVtp1+5Grytp4Lr1c3
tqCd35DMtqNEIFaEtrLX81VctrkQ4J6Xtrt1yXqWtr0/tFvqtr5FRIaOtr6jr5MVtsU5x4WItsjIS5frtskrKpsetsq9rl8yttgP
kn/3ttspEIY/tt2G3Y+7tuZCVH2etuZsZplqtuq5A5vqtutnyn6btu8I7W9jtvD+sF+EtvELyWIetvQD0I8GtvaT2FnZtvfb83zT
tvqyUZRItv9lXHQhtwChUpfMtwfIQFNXtws5cmwTtwvqhJi0tw6pWX6LtxECX1rTtxKJjJyttxLX0If5txRsnVhZtxVRIoBUtxut
V50Ztx4Ah34htyFs6YBRtyQqeE8AtyS6IFSKtyXzWHs+tyX81XlztylFhE9/tynRJFJRtzIcp2a0tzMLzlYJtzQBKJrOtzXcWo44
tzcr2XGJtzo5fZEQtzqclZnmt0FV95eBt0I233Oat0JAxpVbt0LRR2cNt0Q6mJ3xt0V+UlqUt0Yf5oOOt1OVnm5pt1fDZX8Wt1gh
bW4/t1glMJfUt1tkKJ8dt1v8iIcat1x6wlYgt19FVJuRt2ATiVBat2DcG5xCt2IREF5Xt2K7a5c+t2l3fHl8t2r9WW/it2y7d2rU
t234IlfKt3B/N2S8t3GVb35Kt3PuN30Dt3S+0Gk3t3dqtlRPt3jQ6XPqt3shwIJ9t4N40pP0t4YyRIr/t4e/vHvUt4kG0pEjt4p1
M1qut4sLpJOqt43CZJQ+t5AyP2tut5HH3HBKt5pvR4FPt5sjNInPt6KVNFIyt6tI2JuAt6yiEWX4t7TbK4Q1t7YvC3lst7apkHGw
t70eDlGyt78bS2znt8MBv5XXt8WWtlZ5t8Z4XGCFt8oc3X9it80BiYeht825yo7Lt9mnsI/8t9n5h3Vut+JQeVl/t+SKfYKst+VV
3osKt+kTNl3ct+vmZl3/t+wpEWwKt/C8nnCqt/OaWXuOt/XTrGeAt/ic42Ajt/rxF1Btt/7vPWgTuARvknIQuA0Gflt0uA83FnIR
uBGWGl0WuBb73FJBuB2qromPuB/m7nO+uCOeYJRBuCWztZ2QuCeiuIPIuCsTBILjuCwcVlJpuC4a55VTuDTOH35UuDfrmnG+uDin
XJuVuDoOMI00uDxVAp5kuD4thZ2iuD9N/o6XuEY+fVnYuEfAAWeOuEicuo28uEqAEXsauEryN4YauEsB6opCuE04IpiXuE10M2NU
uFGteYRcuFW0dnoKuFdFC3VruFxFLlGduF4UQIHSuGEasGUkuGO1j3pluGRTYY+suGWqQn+nuGYiQ32+uGzKVXZ8uG0AO4huuG8X
55MnuHBgL58luHG0zFlzuHS26E66uHkurWpauHo3j1vyuHzhHFm/uIGn2JlmuIPUKGT9uIYZcm5tuImb+3EOuIzVH1ZAuI732ogD
uJD3z5DWuJb6kpe4uJkBc5ShuJpme256uJ7DMJSjuKG+SHcBuKL9ynW+uKgIyVzeuKsjOZjbuK74LIzFuLXZ7ptXuLfM332IuLkr
7VmCuL2NGFxsuMAHVJv/uMBPbWA3uMEucHFSuMoYRncDuM7QiZ0JuNLvYotPuNXwWYgyuNf9dmMVuNuxlY4muNwPo4xsuNyfVX2S
uOA5Go8EuOEdinl7uOK1vZQCuOK9QU9IuORY0Ig0uOknflc2uO2gfGOIuPE5KHh9uPXAH0+juPdhNo/TuPiUn3DRuPq5WnDauQEm
F4eFuQOnZnBxuQX5Y3z2uQpYhYBsuRFF+mDtuRk4k4uOuRyTe5OUuR0rSVILuR3LMpUkuR52+mBhuR77a2auuSHn72MIuSM5ImtS
uSSQ026MuS9dKFEuuS/jaFUiuTRHrE4huTns7I5BuUFWWFqnuUP25Vh/uUxj6099uU4wnndruVKsXF7VuVV1k5C5uVp534whuWDl
5olZuWK1O2WTuWSn3p3PuWnThHvuuWyKLIGduWzbsX9SuW1OlnthuW1RroGvuW5OXmSyuXHsjGMjuXZvxWztuXoelpHHuXyVXWW/
uYSxpnasuYarCGTvuYj6gZOQuY+JFnGNuZ373pqOuaDYSJwJuaMDQ1pLuaj74JCxuanwMlvOuao0s49kubKKPYZHubSOk3dMubbV
kY/PubcaL57iubjL7oxIucmFU54qucoERpXUucu/zn4TudnaZIIpueGvOHeoueWumlGaueYUx3LfuejI2XiouetYRW7Xue+hVYSY
ufMcoVMDufQ3tnevuff4gWoRufol85Mtuf3rHWNcugrggmL4ugumzF4Aug3XB5Lzug33R2HsuhWaUWpLuhqze2qsuh9ie2shuiC3
y2QxuiIyAFXXuiLY9G2ouiP1knp7ujAB1XCrujcfJJcjujgXY3S/ujlfkZYnuj8drXc1ukSRXnGoukp9QHPfukzE5WhJulEZBX+L
ulQSaZ62ulyxVYHuul0xb4vCul5cu5cQumHrO30/umJ8Nm+3umbfP3giumjB9FDRuml6l4Vyum40/XuRunJkHIsTunT0g3RIunaI
SXVyunsHoJQruoPVkWAhuo8xllXWuo+2P4zSupjIpV0OupxrjmZQuqF/ooK4uqTuHJOSuqfx+F9duqqsEXjEuqvzpoPGuq5+q4cs
urJJlJYYurNNOVcMurNu32IuurOzS15rurdXKH5AuruWTXrTur5c6YTbusAou4deusFSzXMuusHSnJ7DusO+VmJjusvJ218ous4P
lp1DutO7q1iQutQY1ZhNutd9IWYzutd+bWM5uthhx1HLutkhqFNgutnQdG4puuJroXj2uuNONmL7uuhM5F79uupJwVZ9uuqx5V8n
uvMxgI5kuvhEFHgnuvkIMIcPuvt6eX1Muv/tyZAcuwPhwE7AuwYoyZ1IuwqH6psFuxOwRFPPuyEa64qUuyGScHTvuyLL5V4EuyN/
UFdduydoDJAmuy+fSFgKuzOU/GAYuziDeZXWuzq9HIhGuz2kbFebu0IoZZDZu0YjDmEbu0sV0Y0ru1EfYVOlu1PSWHCbu1P6LJj2
u1lo3psTu1q642BCu18Mr1Ssu2K3cIoGu2Sg84mhu2WOI1Aqu2siv4nfu2ublGEnu28l8JdJu3Gm0lXHu3bpoZcxu3fZJFlAu4Ih
NHUSu463NoKlu5Qjam6Ju5fpRZPUu53wIIgQu6Z1XZ6ku6vDsYtqu62iq2YPu66h038+u68Y2XTTu7Aa44fwu7S0gFa3u7Uo+pl2
u7dJjomZu7qEA5Uiu74FxZgfu8MbXW01u8uZN3f0u8z0Tmjbu87cjnXxu9BylHsYu9CbJm5Vu9LBzk8+u9TSmn+vu9ncGY9Lu9pu
toc/u9/eTnrJu+E7E04su+cXRZCeu+klO3+iu/ac7YE7u/a3umOcu/g0zlMyu/pn3m5Qu/q1lHPlu//NSl8PvAEnm29EvAGKzn1F
vAg5BXqSvA5SOYyyvBARcZ48vBAzH1gPvBC5/1FxvBDdkGu5vBToC5OyvBif7FKovBi0gG1ovBtZn4Z1vB5U6WmMvB8xoXcpvCiy
tHwPvC0oslVvvDK7+4b4vDTdi1fEvD3malc6vEiXd1KGvEpqKZGivE6cjYRzvFREw3h5vFdXg5hDvFgMe2NXvF8b6IrVvGHFJ3ZR
vGLE5VZBvGQvqV2TvGXTbY8QvGh0ZpzevG75xX6HvG8nNXZvvG9RjX0IvHDbLnNmvHKuxWjUvHX4eGEjvHl4ioivvHut/X3dvHzl
en0svH/mZ1ZzvIQEbWHevIY64W6zvIe0j3o/vJKBBFjyvJVmwJRuvJc+7We/vJ7yrFUSvKDQm4zvvKEuLIJhvKKnCV7svKVrl4h8
vKZlxWM9vKasql5nvKzWKX+1vK5nL4qyvLDPlYTrvLRhhpS2vLUE4nwdvLpKFZ0WvMCsx5FpvMFCBZ5XvMdGuJdgvNEK1HNjvNIU
D1ymvNYg7HXtvNt9ln36vOAK/2srvOGOhGnNvOX3TZEHvO4v2IJ2vO62+3UXvPCJnYOovPJjVFjIvPa5No8xvPkK2YYtvPp2W3CB
vQbTkV3+vQjCtJB0vQ/hdXBMvRCDUmFdvRcbyGf/vRomfWUavRqDXZD/vR9EmoIfvR+nFZBavSBRo3UyvSGnsX42vSGwLZrxvSUE
aoY7vSYRB3d+vSbjeHlFvSdNJmumvSqPlGBOvSsBAFVxvTKTa2LSvTnYoVvBvTnkoFyqvTqByFIcvTqU3Iz8vTr76IC+vT82YIHr
vUHXgJnSvUKIs5AHvUT1Fmz1vUT4UpHfvVE/YFaOvVIPsn63vVanC4UMvVftiXHJvVsY0YTRvVtLH4LsvVxsrWYpvV0qFYPAvV7g
HmKRvWAAaneWvWCho1xDvWDK2VpovWEB0o94vWTukHS0vWd3lHu1vWkeIJHEvWwSOmxjvW6EYlaAvXG2KVlPvXIVUnwbvXXjFGCL
vX+cAZ5PvYBSzmbyvYBiaGZ7vYSz5HwavYjBak4YvZAEun1SvZD1aIxqvZD8q4FKvZHjgJZDvZS8fYPuvZZkMZ0pvZbYwYewvaEm
b2UrvaNhVYZQvaRsKYsOvbZi0W/+vbxUAHxRvb38rmVbvb9+KY1tvcK1VlgevcLf2VYbvcb4gH7lvci5VGqevdECkVQavdEcQk5e
vdYMBFpiveCPmZqYvenTEVslve2d/JvQve/4r5InvfOInVcyvfRreJv3vfpl84kVvf3u6lZ2vgg4dV+tvgvsOZSyvgv0tITuvgws
HFVTvg9UYHmxvhUa9XnrvhgpmVltvhhflpyZvhnn346Kvh37E3rpvh5n7Xjzvh67ZFahviJKwYbyviKICmwPviOqYZjUviTn+28H
viku+0+ivit1o2MNviy4wGPBvjC+JHBCvjEDsWKJvjHrd3lQvjIrxId7vjLrSmgevjN31o8PvjdesVpzvjtMHJW7vkUY4ppOvk9A
YoV5vlAoj07ovlMB11tYvllo72YDvlnwz4yovmDTu3rLvmFFqH21vmFHcGe8vmG60FzLvmMox5kBvmuIGnJDvm2nsIiYvm38p39y
vm+wjXz1vnVQW1sZvnVsyYAlvnz8xnAwvoEAU3pkvoI/rnE6vodvSm43vpMDnYJdvpNYF4Qavpn5ZX9avpoiiXwXvpsOanDSvp8F
z1CovqKU7m5bvqXPg5pAvqiujVrYvqoDumaFvrDiNJTavrLe9YXfvrZmL10UvrxZEXXvvsPvq43tvskzkHLEvsmru44svsr3n2Px
vsyBfXxwvtLq+24rvttFqm4Vvt/J7lfgvt/s32iuvuIKf3NXvuIpLn9QvukI0lWIvuz6SHRKvu+Oj1oLvvHe9VMgvva04IPdvvh5
nlBZvvldLJnNvvmuQXexvv49gJlrvwFZKY2YvwZuy5FJvwiXXnTEvwkkoGrSvwt44ZhmvwxvzZjnvw46GmC+vxEpCnS7vxPcq1YS
vxRoZW0mvxxS1Hx3vx7Ty5BBvye4zW0jvyuIRmHpvy8wRlRevy9kumlVvzn5aI/nvzyPd2cgvz1jVnPVvz2OKFefv0BnF4knv0B7
vXW9v0G/X2y/v0dHWFX1v0nBg2cdv1j5SYPEv13+FZwzv2SorIJLv2UhDIpjv2bHD13Ov2eLfGXBv2tDglbLv3JtdFdWv3XCjng5
v3eGb4Olv3lp9ZGwv3qJOGCTv37Wx2W4v4Ct0Gkrv4lCL2cyv4uTQ1Piv4vwWphrv48IRk/sv5RulJEtv5WgYlnDv5jSxnK7v5wJ
+owUv6Xijl7Iv60L+nQbv68tY5YGv7V4fWOMv7a+5H/Yv7pGIH3Gv7r8d4DSv8KCh3Iev8RvjIyqv9I/gWQiv9rhtX13v9vhQE+B
v+HhsWtpv+Q2HY62v+byHl1dv+hEqGddv+lu2oLav/r8911rv/uC331CwAQgTWN6wARqQn6CwAWv7XafwAx4d1KywAy2dJj+wA37
BU+ewBGEaIMgwBJmhoZgwBNy24RLwBPMrotgwBQ0044+wBTw/n4jwBflPov7wBrsgppFwCBmhoHAwCFyQFbSwCGbDpETwCQ8iVUj
wCiBinXOwCojI4yCwDF0CJ9fwDXRt3qQwDZjm1gIwDeW3plOwDgl05V3wD0e3HkFwD1HYXFkwD5MuGMSwD9wX38EwEB7c5VUwEbR
Non/wEev2o1vwE8QMYW0wFGIXX8PwFOryZeXwFPZdlpMwFRGz29KwFccpnhHwFta/m1qwF6eelzrwF9h/m3vwGKMp1NbwGuPqJRp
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
xARYqJ+IxAg7c5yixAlNbJ5exAw2NWpKxBVcnGrgxBXP614uxBbufHDwxB0iql6UxB2oBmHkxB9T2popxCUgD3kJxC+agpY5xDFm
oG27xDSH83rNxDe04nUjxDkhIW42xDnTO1GTxD0cXY+zxD1TsYrexD+5/Vy6xEJ7EnGWxEXI9JuFxEnP/VdcxFGAnpVqxFa3HlsH
xFpScJ4oxFvEsmv1xFyXQXY1xFyhtJ3mxF65u1bAxF8LtVWrxGeseZWGxGoicYUdxGqStGpDxGt0vWrsxGwej23WxHCnhE+/xHdy
eGN9xHeq+VfBxHl21E9axHo4s5z9xHuxN2PAxIEkDJMyxIQ8hnLwxIdpxpr8xIgHH2OdxIi+Ik8/xIz3G20txI2oV2KXxJA99Zsg
xJBE62mfxJB5JJlBxJKhuJUXxJUBEXBtxJkjfZznxJvf21mzxKKrjXaQxKVy14aDxKbSlo4IxKmbeX/HxKxGVWz+xK6/I3xixK75
F4aqxLD+kIdCxLExpo1ixLGNJFIvxLWDJGemxLbFAmgFxLbFgHHDxLf+Y2ezxLgqx43BxMBsOGeFxMCdNWcKxMibKnQNxMpSBY0d
xMsDd4xexM1pc1UrxM9y3YyjxNC00F9ZxNeTPWlDxNxy/5McxN24ZGUCxO24n5KLxO9Jym6RxP2w2HDgxQE/Z3iVxQGHbnOqxQmf
/F//xQ7/jZAtxRRFFWv7xRa42XKyxSOeqJtlxSc2wU9nxSg7z26XxShrPpaQxSsT74bsxS3BHmrNxTPTPl/txTdTCnVBxTe+5Jgm
xTxs0VpRxT3yUHnfxUi76WfixUoaMYa5xU4t04MqxU62AITzxVD7Tmc6xVGWZ2npxVM2mnaWxVo6o3ibxVqTDmqFxV93P4kFxWFQ
7X23xWSLXpO8xWovbpxhxXRyyG57xXfT4Yo3xXt9TJl5xX0PDGVBxX5donW5xYRfNo9TxYWAz3+kxYbfiViexYeU/YJKxYjHEZDq
xYo5PGxFxZctz4SpxZ31EGF6xaWhbWc0xaqroFn5xatJ0pfRxa1FKXsWxa2qu1UoxbELwnDvxbTY+n4MxbpgD2PvxbtbmI1Xxbv4
ol7Wxb6WOHkyxcIeC3AuxcX22ogmxceVEI+WxchcfJHNxdDOJn+3xdOzB1vKxdelOZBPxdz3QZRkxd6qHnA5xeC/fVvwxeDs1FDV
xeM1/2DWxegaiVg8xfB88mjaxfjle04rxfuQYJE1xf1ODJZUxf99wYd8xgO6sZboxgYTymYExgjGL2gdxgkhbXB1xg6BaVnTxhL1
wWVZxhMEFWRSxhMc+nWsxhfC5pj7xhpeXGZDxiIPNmFnxiu2/2K2xivhum1fxi1MJk8oxjvLHF80xjw7a5GZxkLQSVCZxktBI053
xkwI5ZtGxk0R/X2Vxk1LrH/Lxk41iFB1xlZAk113xlmdgoXtxlo483y3xlzaKoR+xmozgHNMxmpEOl9wxm1fDJy8xm2ofnHpxnWK
y3SixnWXoo0bxnZrdX6uxnfyKIeixnjCuZ2rxnmsq4DKxnu/X2c2xoHs8I7axog51VG9xok5I5nDxowHoV/bxowTeHtTxo/be1vC
xpKhbnVoxpUxr3UNxpZji2jfxp3wVnYRxqGueGtYxqVU8V44xq+qBYa0xrHjEFbhxrVL7lIbxr4xKVq8xr5QDY4Cxr83gYUOxsMz
AH5qxsYPtk7zxsb60ZiVxsjUwWRJxstGa4Gyxs4aHm8Nxs5KV5lCxtAwYYabxtQsZlrdxtcDNIHFxtcoQVODxte66Xajxtielpoj
xtkFu3bZxuNPYl/9xuZgRGyUxubk3GYWxudB6XgNxu1MPmJpxu/hel3RxvNVn10RxvbPZZZSxvqato/AxwJ8KlxexwSL840/xwi3
U3n3xwurEG32xwzz6FdXxw4sUo2ZxxSS4ID0xxeWdG9ZxxnSX4Eqxxq2FVawxx30rJfvxyHHzXmNxyJNvGjPxyRXlJdRxyiGcIH1
xyq2aX//xzBrUmyhxzDCGWNDxzM4jHKsxzXfxXTYxziZoXmjxzrljG45xz5kIFSwx0NkxZbvx0PecVoKx0Yn6WFkx0pvj3Jvx1MZ
OZWlx1dntVMYx1fDOoDlx1l6dYArx1sg1oJFx13eUpdZx1+cfpb9x2Bcvliux2DyMZBpx2MOImLWx2RsOW7jx2YxZYuYx2Y6zZyn
x2k+lp4Tx2o+5FCTx2qs/1msx23ujZqDx3NOs1oex3NUdl1Lx3Os6H8Dx3ducF5dx4XZb2t9x4k+Y5Xxx4yTjFgAx475lpy0x5DA
fWAKx5X+ZW0vx5bMpobCx5uDvXVzx6AxRU7hx6Koe1FLx6X2lHnkx6f2JHeAx6obiU95x6t5zWujx62y4H8zx65Ui30Yx6+UOWex
x7QLwHO/x7eAp2D1x7hPblIZx7lyIlfsx7qNN2Vqx8G9tn49x8IKgFsQx8QV/5l+x8UeBWuWx8o21lzPx8zEaVr5x86LoFBUx9CW
h458x9Q6qopgx9kHnpvBx9l+G449x9zA8FHVx+IIBIq1x+YMVFcix/B/1nedx/Z7m3Hox/dKFnsmx/kWY5tRx/l4Om3Sx/zp5Wtx
yACQWm0AyAPAfmgPyBHdDm7zyBKPdpdUyBc4AH+6yBhBK4vvyBkJM5SpyBtKBnI7yBu+O55zyB2z25cCyCF8MmScyCJx1oYryCVO
0noMyCa9jpw5yCbRxmq8yCjLzoyQyCs4hojbyC0s1Vk8yC7CxIGKyDAZymZzyDIZt5sryDKJS4avyDR1Q2NoyDR1mZejyDutppgZ
yEC6aGwByELurI1ZyEMFhonSyEckLFyHyEg1BX0qyEg2Fld3yErXPmYYyFKSzIR/yFaZI2USyFyR659myF24Ao4EyF4Ow3vjyF6o
KHm8yGd91ZUzyGgGVoCOyGoVTmIwyGocfFzfyHDfoYHWyHX0jE8nyHcG4X8nyHdbiIk4yHkZa1CdyHv2CHNOyHyTXJyTyH5iRWYi
yIhzppasyIo4k1glyJCGV2amyJKTZGhMyJO8oH24yJRGXVunyJbteYwsyJfB4HQ3yJfCN4KzyJn4T1rlyKH7jIahyKLriG4WyKMz
LGsiyKSosI/tyKhDek42yKh4nnwDyK6QQ4ClyLKItIVsyLMH1GahyLM5x04AyLOAEGbsyLhPj4P1yLoouJvpyL+Md5U0yMB1fWXw
yMHIxZ1xyMMUM1eyyMOsdXFXyMQt75KlyMSujFyLyMW9PXCEyMZKLXM7yMZa23R0yMvRN4OYyM38EGtzyM4lcpFmyNHDalcXyNaO
D3MoyN0DWHkYyN9dFZzzyOGZGVNsyOIyEJFnyOwDlodkyO2SMpZeyPRRJE6KyPiEjpgEyQSXJWb3yQx4MJfEyQ2e/ozjyQ9Np4KK
yRASQFXnyRBCNF+qyRLsyJMdyRN9AmSnyRYnZV4oyRb6S4VTyRg2w32pyRiK6pSIyRlxDpFhyR3wNWi6ySIYTHaFySPTSICjySaM
Q5pXyShSEHr/ySlkKV7xySu6BZ1MyS+6GIJiyTT2v3nWyTf0C2cRyTrWBmDeyUAKj5wDyUmB622wyUqDl5nVyUwqyJi1yUxsEIpl
yVHkVE9ZyVUVh45XyWJoNpnMyWWhFYgryWZLEX7eyXLT4nuvyXNk5msAyXPOX34gyXadB4e7yXjGpFSOyXwtv3ufyXw5oZ5ayXx1
MIaoyYD9AHv6yYFW62GbyYcgmZ1cyYliFHiRyYt4sWcvyYzuJmcXyYzuUJkryY0iyp8qyY9asFM2yZD8WH/gyZmlx3rHyZ60jpiB
yZ7x5l6HyaATemnEyag5W5m7yakmK1Mzyas1aZ9EyauhlJhaybFI9GQKybMQIH4QybTbf1RAybnb7mc9ybrT9W/FybxZCYS9ycHc
v5O6ycWxxnaNycgcx3xByctoF4YYyct5i31Zycx4xFeFyc77v5kfyc9523m6yc+XCVXhydJQ4YhaydJVOWolydj1Ho+3yd+90F9m
yeKgcGVoyeic/YXwyfEszYTCyfFdeHZkyfMq/lyvyfNamWLRyffDSFKfyffcP2FUygTRp5GJygpTM4atygz8cFB2yhDDoZrgyhGD
zZySyhHNK1U+yhIIP38GyhrZxYfbyhvtf2QoyhyKiFmQyiKCsXvZyiZMv103yjG2MVz4yjYpWJQsyjf6R2+lyjyY1GJmyj7DmV32
ykaappdkykrI24T8ylAR83OVylCzSJNGylKsUnp8ylOmQFKHylUczYQiyls8lYGkyl3ZB1vnymIvGYXAymM+IVE3ymYzgHIvymbD
3oaWymcvuZH5ym7FalnrynCkZGDYynQLuYGoynXcIHwYynYYY1vHynbG2YdBynsgBY38ynwlDVVeyn430JaLyn8yvlykyoCIyYyt
yoty7VGWyow9NZouyo1IdlX0ypC3WGubypMxf4CbypbUN29uyp0IV4kcyp+DolroyqFauGvOyqMdK1kFyqehlF8myqoDfp4myqrn
32w3yqtoDYaYyqucE5oAyq1g3JRjyrBxVo0+yrQSGIXcyr/v+l3mysDYp3Q4ysP2wnwgysVP3olwyskc0FIQys03Jl/7ytLCaGSE
ytb/X1DUyto0Lm4EytsOslrRyuB9R5kOyuYZLmD/yurcW29iyu42aXcJyvNqQW9WyvSG2WOFyvjDsGjQyvu0uXVnyv2skmcDywFX
2pXyywUcxpb+ywZanHmRywaCvlBGywmH32ulywsMfpx7yxKPHI5/yxT8dFqPyxgly3onyx5KrV0uyyA2cE45yyP3jWcoyyRPsZkA
yyTU0Wk5yyX2SGioyyvFpGoOyzD+EHFCyzJgKpbUyzMRsm26yzYa71qqyzoZolg/yzuYnXUuy0N1r2nWy0cUlGwoy0rP1Zosy1Pf
l4MDy1rAmJj6y1wGKWWry11dGmJdy18+RG+Oy2GQu3C4y2K8hJX1y2nsZIaSy2rWzlOyy2wyNIp5y3BYAFDPy3EJjYDry3MMrolp
y3YE7GuQy3oqgmnjy3o9OJu5y3qid5l4y4BCRnIyy4Hf25Iey4d7Dk/ry4e/aFCRy4qETm2Ly4tjrpyOy5PUd04ty5Yl6V8ay5cJ
lZMDy5kHJWVKy5kl/4TKy56zJGxDy5+1cJ6Py6Ja/m2uy6gN/lphy6rBsI9Fy6z/f4fCy7DLUnj0y7mqlFV/y7sHnW8Vy7talmjn
y7wtAI1dy76muXyIy76tn3V4y7/yb49uy8YfIpYay8v33GdYy9Mgxlbvy9avFHIOy9hAsl9Vy9hHw5SBy9tSOmGIy+E3T1uJy+Nx
9Vxhy+WhEXsiy+YOnFM/y+koAF++y/BXcm0qy/qyIlwzy/1eHpVgy/2qNH2CzAAOgoxrzAa1in2zzAqwhlY+zAzEz2s1zAzSRmbE
zA4fEl/ezBHL2WJZzBNXvW08zBUaI2bozBtLxmmTzByFhnjdzB1Y63N3zB5ZHY2HzCfUmGYFzCunmYjezCyW1WIIzC0sjF7czC1X
oFz0zDRZso0AzDgUal9FzDuQPXpbzD65KHlAzEA00GGazEGta2XgzEHKWYP2zEIbZWIYzEaYMWSSzEbRCZRazEiICJyCzEiiw4V6
zEuV3VR1zE3GWV6GzFHlJoCPzFk4Bnp6zFlPtlCmzFrrBmgBzFzIrlD7zF5oo1MKzGIQCmwrzGTn7VsnzGWcZFQXzGZOhYILzGhx
Xo9ozGt4QY/bzG0UHXybzIATS26+zIV8T3wLzIgbV35BzItNGlb7zJInHpsVzJVJqlFczJXVSWw7zKA642VrzKDd5F6TzKQ3cF+A
zKb7r4OpzKd+XXF/zKk8GYBOzKlwvV4ezK9zr4s9zLCLBlIVzLH2G4aQzLP7eVyXzLSJkWGszLcsUXhazLdNxIftzLlc4pa/zLom
y5p8zLxuaY7gzL6uTH+/zMN9NXclzMTec2O8zMarn4DPzMcZgoWszMgPF2LKzMmBmVm6zMvZaoA4zMv/pZG6zMzgc4lqzMzkrWPj
zM845IbzzNWLgVCDzN5A34mrzOFNNInJzOiNgpkNzOxDVXBjzO0z7FJJzPUQ9ofYzPaampx0zP5nJm+kzQDIxYiuzQTTA2tNzQmc
RGEWzQ7OdFeJzRViTJlvzRXqZ4tQzRi4+U8NzSAKzJa4zSC1iFWuzSPPflkmzSiJDptAzSvthp64zS1GUVOkzTHhj258zTNcwZk/
zTSEEp5+zTdKZ4RVzUO9motpzUWFrloyzUWrm4rbzUrTZFRrzUwH0m/TzVXAKlpvzVdWipRezVeQh5z0zVnCqIRpzWivyowAzWnF
sou4zWo1kIGPzW817GNYzXE3l2rAzXH5qoi4zXKDh4ymzXOv93NRzYIOT26GzYOzyFVyzYTL2Y4NzYWQBWdMzYZ5WVr3zYu+rmdS
zYwqGo9/zZKbG3BUzZLt71qkzZQDSXddzZVCIWW7zZboGFwJzZjr0l9+zZo+rVCrzZ/kj4Mbzal0oXSezbvkh2Wpzb72R1SfzcBU
LJJpzcSzWpM4zcXDLYJazcjjJHAUzcmEjXfSzcnYoVSNzcoCHG+gzc8XXHwkzc/Y6Y6QzdJlTFuGzdRVTnmOzdZlIW+6zdoKxHQg
zdrvjWcuzds4NFJNzds/Omanzdtur4cuzd6aomZ+zeKPSlOpzedSSWBNzev8rJJNzewgbX3eze5JU4Yfze/XEp1gzfJHz1myzfME
T4t6zfeP84CdzgSaU4bYzg599I/DzhA9+1FbzhUbuWETzhehm1Rszh+SooyRziZ7/pW4zid+iYMBziqRaWU7ziqh94ghziuq2YQ2
ziydv3JXziy4lXl+zi2mypPJzjGeglS/zjM0+IWEzjRxtpXKzjR01YeOzjTUX2fPzjjZ2mPKzjxWin2/zj7aHonAzj/P/HW3zkHe
iHkSzkS6Dn5azkmx0mwszlAYwl8kzlM7spYHzlXW9llczlZkGWv/zl2lrY8ezmG86Gi3zmL2FlttzmRFCFYpzmb2sHbzzmeyoG5l
zmvUcV/DznBtB1tyznCBZnkfznakVZw6zndR2I3Wzne1HlxWzngg9n11znoa1lx1zn2tonN+zn3rf1fTzomfyoBSzovwl4tozoy/
unSwzo3M3ICSzo/4mn75zpJBElY5zpJYEo1wzpUEuW8dzpcZMIefzpjs0XKKzpkqeXPMzp6s55fqzqmvJ5Ffzq+2a3VUzrU2E2G7
zsG3l16xzsoNkIdrzsr9CZffzs8twX1+ztKdCpUoztsrTomOztvrppNjzt6ID2qDzt9ZqE/UzuAzfl1WzuH8d1LRzuXXLltLzulG
I2e3zuwzFnIBzu8V4YTpzveFV3Y0zv5yEoDbzwZGe22Bzwl7FoDVzxDyoHr6zxNa44U/zxSwIoP6zxcusVCPzxtoEnNLzx5UqISi
zyHQBFRvzyLL9oohzyNYwWUtzyPJc1hfzyRwwl54zyZmbIfizyem+nijzyiCbWFjzyo2VJw1zy/W3JcszzDsfmXszzEBNX6xzzjR
JlQGzzs+5IVJzz18g1rzzz/eZWbQz0G6UE9Sz0l/VGdhz0t894kEz0unZ5doz1BEbXFhz1EB/ZZjz1GjyJbmz1Jpv1X4z1XoZoxi
z1YweZXZz1rTeYOPz191c1mqz2AYsFFXz2M+KVP0z2hD1JNhz2xOzl/nz26+7XiUz28xo5eDz3AoxGuRz3fTCFxGz3gYC4zpz3n8
RGovz3yNhVZHz33fX5q/z3+8rV6nz4SX64UGz4pqm2ADz4uGC2zhz4/PG575z5BTW3LMz5FNsoMEz5QnulhNz6bzg1lkz6dFXIvS
z6m/+owEz6yNEpo5z68HyIMvz6+RaXdBz7EaD5tnz7RJCVPMz7mAxFEjz7vTmmWoz743HlFHz8BKQW93z8Bo1YIsz8EyHFaKz8nF
B4FJz9CPmZoEz9Hsp1QWz9cpYGLYz+RywYwlz+T7JH3nz+zNRYvlz/LbGlB+z/SjhZX2z/Vc2o4bz/bbXJDQz/hzb5wOz/1HcGYu
0AB422c70AHqS2gN0ALz8m3/0BcFn50h0BdnCITI0BldNI3U0Btl8ouU0B3j5WXX0B3kgZ3u0B/WSpZl0CBZaoQQ0CGN61oS0CRL
rJ6R0Ceqx5kU0Cf3J2la0Cs68Xlb0CvQoVac0DV8Aovj0DdLi4cR0DjhOWVS0Dj3UGrz0Dp9y2FR0Dqw7mox0D3LPWIH0EZ1um5m
0EaHJ4VP0E2GTVYR0E7dXljQ0FDf7Fr70FDu2E/50FPYm2gI0FSaxmYZ0FjJDpOi0FmzT3b50F1sYIxW0F1wJHQI0F1wW2Ae0GCi
D58s0GJSEX730GUNCFO80GUuCHXY0GipKZ1O0GvU419J0Gw0am0k0G5vtF180G84NI690HGX/30t0HHWj5jc0HiMc2P80HiSSJcF
0IN5nla+0IRvWoZt0IiApHu40KN5bpmn0KjSX3O90KrN13N20K95P4Lu0K/7y3iC0LzpRY9V0L+2KnnZ0L/AG5VG0MCcFJFR0MIk
y1Mm0MJSiJ130Mll53yM0MpIco7W0MykcI3o0M0Z4ZI60M3Y6npe0NJVGY0e0NgFqn9Y0Nw2dYgi0OACA2S60OJ73lnC0OrCuU/h
0PA5LZw90PQTXmiP0PqIpmMF0P5kcVWQ0P9GxWEd0QUyhVAa0Qk62php0Ql3PXIs0QrywW8Z0QtVZJ0Q0Qzwqnzx0RDVNJ9x0RVV
4I7t0RbcL2DE0RpQcZhq0RtKlYJm0RzTkII30SBoQV2k0SIFeW/e0SaBCoIr0SbzPG++0SdNAJy50SfHFHpa0Six5mUH0S4h4ZvD
0TYKR1ZI0UJbU15N0UQUhG/H0USEFmas0UYvpFeR0U0jNmRU0U3PL3Po0Vd6Z3z40V2GK4Xn0WA8aFsM0WZ9/k6x0W8Appat0W/W
oJvR0XRGzJdc0XfGtmKH0YV4312S0YY5KZ1z0Yc+6J1p0YkOHWxn0YopG1RY0YzkXIFQ0Y6QR5zf0Y+CFZe60Zf8x1eu0Zoz04/Z
0Z7sppmf0Z8KRl3b0aIKxVZ10aTC1n040aef0p3B0an7IGvg0bjg13eV0bm3N2mU0bnK6IW30bp4w2se0bqM93VH0bzGDHEH0b9n
eoZR0cQeLpp70cRiN4BZ0cZLOU/40ciX01Du0csQupb/0cwHrYsX0dSBwU7f0dc+soFr0drKu3MC0d5RhVI90ebJz4710e9f2Zj9
0fEz0GtU0fFxIk9e0fam9I4x0fqe63L30fqgaGQA0gL3213n0gNeMlhj0gR+w4L50gUDR32l0gsbDFDY0gygSlfP0hW7MV1Y0hnf
altM0h37f5IL0iOK6ZQS0ikBF2kK0jQ8bJ4F0j7TqWcV0kFv+Hi00kSau5S70kUms2bz0kUwxIVr0k9x84kX0liY3nIo0li+Y27U
0lmSEFld0l6wvlJL0mAHIY+r0mDxZ5f90mJefJ160mpyAF+20myUFnjD0nIj2IAU0nR0E4v20nZnno/e0nrct2vw0n430VhJ0oB4
P1Jc0oE6LZnt0oaSj3P50ocO6nLC0osGf5xX0o4Tg4Yw0pUpJWvA0pqm85SR0puPnJuy0p2sTpE50p6/p2oC0qf7oYkv0qvRA23a
0rVK2mhQ0rg/PYIM0rj902QU0rmSYoB60rpC71KF0sQ9Lntc0sYvjm/f0spD02aa0s4zEJqu0tBq3lLd0tFy3WWC0tTZsVaC0tWM
sYiH0t6spp0z0uFoPFpT0uMsc4mE0uSCqopU0ubeWVxr0uj+sJ7N0u6r3XLW0u9JSE4F0vDQHnfr0vUTQosu0vfes4mm0vged5bq
0vt1m5mc0v8FbF0f0v+l2WCr0wZF7VA30we59pIl0wli5nxV0wzwEmoL0w0oV4yc0w+SB5080xAx1E570xQpn1OP0xqIqJCJ0yIe
VFgN0yLbTX260yS0gIiS0yUC5Gmd0ydvtHZW0ykAWIFd0y4cc4O90zUbhJXC0zW5VHsx0zdsdniK0zghEJmE0z9/WIaV0z/kaZe7
00Cw4Xt200PG4prH00aUHmA+003r6Yay01BvYZfx01CyVG8c01HWH3OD01INLmeG01ZbuU/p01dRzJZT014YyG83018PXHRr018S
pn3Y01/T0YGL02GgO4m302LGFpIO02RCb5BI02aJmWz402gmk57R03AWeHL703CrdZwb03MFloEp03oAI1hu03szR4U903/97Gq3
04H9n1KP04qEQ33v04qQMHMa04sdoXpP049CvmB705Bj7l3s050Cg5Wv06wHlZvW069mkWpQ07Bx8nRY07F7knSZ07N06GRK07PF
kJlI07StYVvo07TSRXhu07XbQYeq07c32nqn07fJdYJO07uXqFqX08AUonGA08UWto2X08sugm9R083OKH3S09JQbmzm09UEHZbC
09ZUt4/V09aPIZ0G09kbD3u909ljBm8n092QwXpV0+Caxpm80+CsuXpg0+Y86o790+plrFNl0+27iVP10/BY71Lg0/MEP5Pq0/WC
GGot0/YlRpn60/sxRojQ1AG1smze1AJhL08Q1ASeGlrL1AgxnpIv1AlMtWGr1Ao4h29X1AzNzmbG1BFerX/N1BiJs27G1BicuIun
1BkE7mVi1BwnqVUG1B0Z1WCS1B4qRIyL1B9ehHAC1CSH5GHV1DLLTp181DkL1nva1DsaT2T41DwTEIAH1D0jml3d1D2raVEg1EAz
/YWu1EKG7XeD1ERvuH1k1EXlKZpg1FCdN2In1FS5/3LO1FkpXXkb1FllqoVC1Fp5T3DM1FslSGBI1GOdVmWu1GSvDntP1GeQBJO3
1GsqaXsE1HFeTE/Z1HUFzJMm1HXYH5NM1HbxN2L51Hh76pxv1Hi56IaG1HkRplYo1Hksa2ii1H40C57b1H+6UY7q1IBhy38Z1IKp
e5tL1INJrVLO1IcQ1Ji61Ienj3Ad1IiHKJqV1IsOcHLa1I2dKXIV1I/aLnEk1JAEwGkO1JkwQp041JmYWFPm1J6HwWvU1KD4JZst
1KVdcWHr1KY5Fmvp1KivFWml1Kub9FF21K8NF1cb1K+wslQz1LB3o4YC1LVQQ2Mx1LtA63s31L0ec2ll1MfyVpyQ1NBwEFow1NNF
wpoU1NN07mk11Nd8AFJK1NpeYZ881OHifV9W1OUoGIbc1Oj6qGo31OsgxXIZ1OzC5oDo1O7gxpWp1PPaQVhk1Pl4OH5C1QB5Glpg
1QEemJ+a1QPV7H4d1Qj+EX4J1Q0qHoa/1RJDZGl81RLGdYmt1RYGfVCY1RwZm3Up1R6AAWbd1TDsYp0N1TUvE2vV1TflBFOX1Tf+
OI0P1Tsysn6s1T3AwY961T812W7u1UcjfWxO1UltxFUX1U00HmXT1VMTqlxN1Vblu2PR1V3TM5TW1V7jZ4zo1WDxX3Cc1WE0WFTb
1WFIl1671WHnKHVk1WHtu4kl1WKrvlM11WK8iHAN1WZXOHe41Wa0I2511W2AGF/O1W2CD1wD1XCiDWQj1XL5TZni1XbuklDE1XdL
nJVX1YBjKYSg1YsFqHME1YxE/mFz1Y0OGlus1ZGhn4Pl1ZPzvHmt1ZTE24Fq1ZnsPXz71ZuRH2ZU1Z4GwHFc1Z+Mpmg91Z+8q1fo
1aM0XJ7T1aZkNWXm1aZslmqa1aloEmV+1ao1DF8N1bAioVlu1bGX1lAD1bPHaFl61bWIo2+L1bf+CWG21bpIOI/W1bucZYil1cSs
KWHh1ci7LFUP1couknru1cqObWP01c0hAInE1c1U7IB01dmcbHLq1dnUp09b1eFZG2ZP1ekviHgQ1etdxVHJ1evNK56W1e22dnZQ
1fBGSH191fC/JprX1fGtX18U1fI0FZnO1fK74XKe1fMXh4io1fxgamsc1gBSal261gNHrWVH1g8Df4t01hFr82Di1hPvY2XH1hjS
c2191iCatI9w1izrbVR21iz9424d1i5xi1yO1jHxWXJp1jZ5vGpN1jbGglAI1j1OOYrC1j7hjVPe1j9qY16J1kJ+dJUv1kjJ6Io7
1kw/13e01k1EWnRR1lKs7mVz1lToH3y71limkWGR1l0ZNXtm1l4bdIFU1l79aGUF1mPlM32i1mZkz26h1mjQ1Fpu1mysjU/W1m3g
2Yyd1nXpTYl11ndCa2B+1nd8gGu61nnlZFIq1nqkxpmF1oPoC3Pw1oPzZ5NX1oQVElhY1o/EhlIJ1pNwcpG41peV6JP61pi+BH+C
1qSn2oTE1q5vgV951rDJ4VPJ1rnHdHnp1roy+3DF1r15WodQ1r4RIY4v1r7fpHQk1sEJl5am1sIGonmk1sJzQnVR1sW0IVVN1sZb
goCI1srQXpPn1s32oHXA1tR8mWsO1tW/KWpS1tX4d4IY1temZJrc1txSS4qu1txfmoG91t5BNWi41t6fsnl61t7L9Y7e1uElb3oq
1uNDhWzf1uQsnF/+1uQ3cF1/1uepAl8D1uiMeXDm1uwW/4qx1u38dIP71u+G65rw1vLfzJ2Y1vOkEYwz1vTziJ031vVkGJQF1vct
OnHF1v9r0JhK1wIP83FG1wlWL5fB1w20ml1q1xQ+xGqA1xhwI5sI1xlIC1Mc1xqKaVtp1yGCd45Y1yP/w5UZ1yecroDy1yfMhHc3
1ykXhFCa1y78QW601zNGaoqK1zNW2V391zPo83mH1zboT16V1zkw5V8v1z5jJ4oo1z8JK14Z1z+b0YCU10E/vIb510SMC57010fp
a3XM10hxcWzr10xkM4bh100cXZpk115e8ll312AomovD12M5zpRt12RGMYCA12bWl2qv12gJMV8l12qwZVpC12uadHjQ12yIRVvA
12+UElAm12/+gn2g13EkFZUN13HfGWjI13Rui1n813TNU2R5132hhFzm14L9tVY11447D2Ny14/cBXbk15C5oYYQ15MGo5rP15mH
4lIR15q8WnXc16Hf520f16QdBX6016T4t5RL16Uldlgj16pgQW0/16vKb3rQ168LsJE716+gSn6J17Gm6lHv17PkBW9D17SHR59D
17Va8lHH17iXV1rq171CD5Gb18bz4GEL18pCEWFr18ysrZkm181GtJ5619Nh/5OT19VNnIHk19aKr1Vh19f0NY2u19tManip190h
C37419179HJL199ox42d1+Fwn2wW1+HRoFDv1+VatnMO1+pRjH1c1+uL12LZ1/AxeJwh1/AzW43v1/BptZhu1/boLpyv1/cmElrX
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
256hVlhE26DGuGRf26K0OWpV26TFImSh26ks6lYD2677rIRT26/zXocX27q9Mn29277ElV4828bN7FyD28qWroT628rLX4nH283q
I3EJ287WloFC28/Kj1Sh28/+9WPt29ICJIwN29IpyILV29V53nVK29fJOWHj29lLI1G82908KG/k2+VIw2rI2+h/LHd/2+84UVJ1
2/RKQpOw2/fZIJ3w2/1Um5uN2/4/7lcD3A0Es41L3A2EMXJl3BArzFv53BLX+26r3BQ8UlUJ3Blj034L3B1tTYwT3B59f2jl3CCA
plsa3CUtolwt3CbeAYIy3CcFqZn33Cg4XpYd3ClxcZ7H3DMta1EX3DnwQmwR3EQu842e3Emp0p4u3FBxGVjo3FF5g3XB3FUAYGM/
3Fv5n4jM3F2hpZXT3F/7tm8G3GAXJoh73GBNBXAh3GNj9olM3GyHY5xb3HJDnGeH3HJPvmiX3HJjQIpm3HSTSXaG3HUXOWRG3HX6
PXQd3HaZtWQz3HhFUJVN3HpI1Xko3HsM+GNx3IMddlEZ3IN2yYDD3IQXCVkd3Ixsk1Yz3I6tMFXp3JEvwJ523JR584pz3JS68npw
3JZlApDp3JyesJZr3J65IJXP3J9e118c3KDbz4Hs3LFZNlJk3LFfJ3HE3LLIW3gd3LSso2yE3Lllq5YD3Lu6o2yo3L7kcGZB3MCS
fYNO3MrWnFxQ3M8p+WzJ3NCd8GmL3Ncnf1xj3OLbe3Jh3OS0p10q3OXGYF1B3OfcLHyq3OoWvE9r3OyvR2Ks3O/3uo5p3PCSW2ZH
3PXxK4qY3Pi8i2hU3PxalHhP3QCjlXqZ3Qu8LZuG3Q2qP2WU3Q3t9F7D3Q+wWYeb3RLA41DI3RNRoF493RRb+Z2g3RbWE5ja3RmV
F11i3RodrIVn3Rv5hnoH3R4IiFy83R/N4Wbe3SMipl+M3SaKmV/Z3SkZqnBO3Smkvnq+3SylwmU23S1RcXqv3TK8fG4m3TTtSpYN
3TgrQIPY3T17Y4Jg3T3N1Yns3T7MW1Hc3T70s2DC3UFKyZJA3UGOBVeW3Ubkcnek3U7/l2Ll3U+lA4Fu3VZTH4zh3Vvdql6z3V18
GF093WINxpun3WUkD23H3WXPUZzw3WbicZ4s3Wc1SYKQ3W20NJAQ3W3rNJbd3XPUoZjq3XVZonxm3XgCZI/g3XpT+3SO3XwTEJ2N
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
42k1O2TQ42oof4mj424w223M42+3EZ2O43BGF4Wc43GuTE9R43p2XU6N44Bpt5Z/44byjHH444rGRFBd443UsZ2t447nsZZ345mn
G4vW45ykFoKj458eiX0e45/YQFPZ46dfcYZA46hpyVcr46jx4Y5t46pj3Gar46zdR4UU461zXnnx464G/Vyc464KtYQC47NABpOo
47dWLYvJ47eehG1Q474seYy1474txIUX48CXs56t48ULEHlx48Ub7ny248a6g33f481pEJij487so1H849CvHVGu49INR3hx49Kx
X4bJ49TcmV2q49h4b3bI49tFvoG549/F+18J4+Ij2J3O4+MxypwF4+NuOWMe4+OFbnD24+QKzWwQ4+RXUGAp4+XMSH9r4+sxBnJY
4+z83I7C4/VCLYYP4/vs8Zmu5AKLE40G5AY5R2fz5AwSKVQm5A33MVFv5BQDjGfq5BVzkWhC5BkIMVst5Bzzj3tB5B/PNVKw5CT4
54sz5CZQPFMs5Cd2BlCN5CeMNmsB5C138IR45C3JmJq15C/l7Hyg5DLXQ1Cv5DSrzGko5DkJDlan5D0iJ3au5EIhNYq35EJcYWmF
5EVhVHo45F2bAIrE5GHbgWTl5GIIpV0S5GSJ/4C75Ghegk5f5G2Dq1m35HAO9k7w5HE+MXhg5HI8fZHC5HOGBpy25HoZE1NW5Hpv
3ogC5Hqfdoue5H06aWIT5H+7JX+a5IG3cpRn5IH45GWx5IVKInaC5Iac5nvn5IuLyF+s5IyXm2GM5I50qoZj5I//tHjx5JNwcpI+
5JSLSYqS5JSXcnsz5JY49X2d5Jrk0Z8i5J9BsWZa5J+Mnnsg5KM0hFFg5KNqVG/05KcJM1b55KguvJNV5KndmHhX5K2ho4u35K8r
Ko3O5K9KvXXL5K9ysIXs5LJ8SobV5LQqfWvh5LkP7pdE5Lqci5ZV5LuYc3NT5Lwayo+o5Lw9Pn/J5MCF22l/5MIUImO+5MI5WYke
5MYx3GzC5MZo9lZm5Mec4J265Nd035Xg5NiiaE6c5Nk6B5xH5NwjOZZJ5OG+kn7s5OVwh3FP5OuFWZll5O4oe5pI5O+jt23Z5PAp
HZZg5P676H2Z5QIUd5ch5QNJhHSt5QOLpJTA5QlZWI8z5Q5NYZWM5RAoEZ1m5RFmamVD5RGu+nkq5Rc261s95SHfWGiS5SIdq4Dx
5Sbf6FDA5Sk0S4IU5Sw4Kn6M5TG+vpXA5TcJNWbF5TrDw5ne5UVrHH6c5UkQ5YdS5UkVin3+5UrCr5mq5UvBQG7i5U20T5o45VLF
tpTb5VTT2mNl5VvvTFcI5V/6LFh55WNJhVRj5WU8vI0c5WVhS2X/5WcAtJwk5XDM0Yna5XEFx2ql5XEeHXXF5XJKYVx55XMnm31e
5XbliFuw5X0wmo6R5X1OjIFl5X1++moz5YBw3VSC5YH6Ro1J5YKvy2pc5YYP6GQL5YZbXHxz5Yv0d1iP5Y5mnZPV5ZFQql0I5ZHJ
0Zn85ZMftmjs5ZZRyVxJ5ZmyModm5Z8ugGHc5Z9KfVUM5aI2iYDQ5aP5nXTM5aWqeml55agsJ53R5apFd1Px5a5NeVLa5a+zblLH
5bTROlTq5bXSDFQS5bdnW1lG5bjFO5qR5b1kiFxZ5cN9CFCG5cPojGoK5c2qR3Et5c7Zy5b55c+gHlyM5dFXMHc95dPI7o7G5dSr
eHrO5dS1j54k5d2jelux5eA/koUH5eJpF2oZ5eNvEnts5ePomFNr5eQAII5N5eiuA36y5ejgGXoW5e1V6Zpu5fQYG5f85fU/gILL
5fq244Sl5f4HK3SE5f7uKmM+5gS3AZN95gaWtF2R5gi+9GVM5g7yg4B75hIT1ZRM5hq5io1g5hxpplUO5h6n9ZOM5iQl6k/u5ik8
CVAE5iu0sZOE5i3QVpct5i8pbZi85jSnlJJZ5jTs63LA5jd+DY7o5jvMo4Mt5j4GXXaK5j+vXltC5kdgypuU5kg/qHYx5k3CQnIM
5lEV0YeK5lJUhWud5lRdo5K95lb1cV3r5llfuI075l05vJa25l4NoYPb5mVpVGz25maXjGO55mahdIf/5mgRO2WN5moljV/c5mrS
yWEF5mxyyZYM5nAqpHB75nMkvoHh5nOCRIfj5naWk5Lx5nc6oGRT5ni0WV895nm6/28z5n0CtFZX5oMqkIPf5oWqnXQ15ohwdWpC
5oi0i1zS5otIbmk+5o787Xmc5pFO/12A5pcVdYg+5qNxxWd15qOBYWXE5qZ/e27l5qnT1nsP5qy4YXHC5rJJNXZC5rLT3HXo5rRX
Rott5rUoioPt5raeoE/e5rgUvYCF5rvpSYeE5r483U4V5sbXm1IP5siOEI6r5stg0JAk5tJCxZFD5tN985C25tUGXIWq5tfETn2Q
5tkNpZcK5tpNf15u5txhL1Zl5t2HW4w55uB1mG3G5uDQvn275uE872Pe5uK9T1ba5uODypok5uOlk3cq5uVXhFFC5ub5OIuF5udZ
3HO65ulUzXbJ5u/PM1HQ5vA+lVY35vXU1JOX5viQ4Flg5vrjCZQ85v33uZWf5v6PZViy5wJUfYE25wJnQoGc5wNsJH2U5who3poP
5wnJM46t5womQmfp5wtFrVuK5xSMn3815xTLKZpN5xdvF57E5xgD2WjN5xh1iZJP5xwTJmh35yZZa56+5yvFaGn65zMcAJry5zUl
vXSS5zbAYGqd5zdtcJaB50Gz4pn050Hj6GaI50NZvZnB50XWRF7n50up9GFY51WRG4Lp515QmFd052HXYG/x52Hr+WXY52chIYK8
52jI5GbU5206fmLs528Ee5pr53H5MWWj53hz2m/h53+E4HLY54Ay8E/P54DfSnNB54FjcW4c54c2fE8L54hnzU/L54rzWGAU55go
goJp554ig1oO557LNFc+56JjInf856Kwepmp56PosHWK56uoHoc057OaL3Mh57oKiXzP57wFjpTV573rEosw58DTI30x58IbSHxf
58IyuWvd58LDp35b58Mx41ha58Q/RlUy58fpW4ph58pm54fa58tT6pS/581mC4FO583hnmBf587sGlas59Lk4Jw459Vg4YIe59kI
g59O59uM4p8a599rAk6o5+twD53q5+vk5G175+5AEo8S5+67qXUB5/DFs5mQ5/Kn9lcW5/MQ7mLk5/cByoDL6AW5on6F6AXSpYAe
6Ai/zFzd6AozroBq6A0otHfC6A22T3dg6A5vEYiW6BVqh4xT6BocT3Zu6B9vp5F46CJ8zlZP6CVGqYMM6CY4K4Rl6CftjpvG6DCe
slBb6DStq3rK6DYXEm6D6DkJmI6h6DoQbWMw6DqHsWn96DqipVZv6Du8P4pu6DzI0IBz6D2crn486EAj+WUl6ELlfYCa6EmPLFhH
6Ervk45J6E23UGn46FB5gJAi6FNISYv36FkgP1Gr6GTCm3fW6GWH65cc6GbpfZES6GmRoojR6GwkgFYL6HDdbWrQ6HQHVmJw6HT4
fIiI6Hfuf27Y6HoAYnGp6HvWW5Aq6H5wbZsN6IJcLFNQ6IRga4vA6I19W5jG6JAixpww6JOt61sK6JO/7oSW6JTdk3cY6JrTh4ia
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
9dXZ0Zuj9daG7YG+9ddEOHtZ9dpbLlAz9dp5KZTf9ds5pHVp9d1334Ms9eQwQJIV9eT1XnhR9ehFJILR9erTUp4t9euIfmSi9evk
8JjP9e45JE649fuzo5PR9gE1ZFkf9gPPHGZv9gjTn4BN9glLamEV9goAkZ8R9g43wYRo9g/1k5Ud9hDMG10z9hZdDonj9hluAZN3
9hn8LZjO9hrJNGVW9iORwYaP9iReklek9iRha2Ol9ib3uoFo9iim+Y/49i2kSnxN9i5x+k9v9jAOGJ4Z9jIYn3t69jN3pE9W9jaV
pW2X9jp0TGta9jtIlY+H9jz09mlb9j1r8GT19kQuY5zl9kmJgWPa9k8RIlx89lJnSX/j9lQT0YDe9lrBYo4Y9lzkeJJX9mgVnF4J
9mgx5oXq9mqadGld9mr+aHLP9mvF0mYe9mvVd2vm9myk8GWA9nBzP2m+9nRVv3Xy9oEGH5tM9oVnd3VA9oWGCI6i9osfI56d9o3d
FY649o/pj1Ji9pP4PZ8y9peO91kV9poeXZOt9pp/zZ689prnrpRz9px9pZxg9p0soItm9p2MF5Fa9qAu8lHB9qUDWHgP9qZjnVo4
9qxzKU8F9qz8y43R9q6OaWGV9rD8a5EZ9rhfUE5D9sC3WIua9sIE6Y9U9sPXnZgt9sTFx1o29scxOIDR9sdD8Fo39se2EW129sqU
8F3X9suGLln69s0K1Jwl9s/u0nI39tDfp1Om9tYz7pBt9thSKmMa9th0fW8C9trMUn6B9uEqkXNn9uWdFJLL9uxKyZOY9u4Jb2RF
9u5oHorg9vCxwZ7L9wFIHZAj9wW2j25L9weeoV2E9wgLeoX/9wuNSYuS9wxfC3hS9wzCVITY9w+Rs5QW9w+4O4LH9xEOh1Z+9xI0
D3sK9xR/dn1B9xv8fX/Z9xyYw3QX9yjUPlBO9yk0HnGK9ytYJoxK9y2OAIGz9zQ9IlAp9zSdApym9zU+d1AV9zVClGhi9zdKoZ5A
9zepSHho90vNlXkL9018IouJ91VYcZvd91bqlYJG91tUv41G915FFmZh92Rxn2ME92XSTWzP92oosljO92vnyXP+93C1/mTi93I0
zlCb93Zfc1tl93yJq19/936mmVxn94JPAWHK94y4i12l95LRfX1E95oeLGQH95wHbVQh950yoZJM96JRolZh96K623wv96NjJIX3
96mxAFpc96rdV3+p96tl0I9e96vXJH1r965y0E7n9651MouX96+m+3C597I9umKl97dAn1QH97dRSE6X97gGp2yp97izyHZ/978I
xGTe98j5YWCC98rKclAd981TQXfy984SYXPL99A4s59299LL7Vvx99MKrXHS99RqpHmC99jqplHt99qDMl4H99u/54EZ990jmIWF
9+GQRZHx9+U1xom89+duR3Wh9+h5H1d89+p+k19r9+zCuGTW9/CYDpDz+AY+fohg+Ad4qXVJ+AieqGHb+ApuJlog+A7OOZxV+BMb
lI+k+BY7CJ9n+Bek02j0+BiVd3ym+B1wZm5K+CCh5lgc+DzIO4nW+D4smm2Y+D8hSF14+EKWCYbq+EjoMH4P+EmzK1es+EtOTGQm
+FGldFL6+FR3u21m+F3KeJHd+GmMG5di+GnnyJQD+G49JYus+HqpZWiH+H3YLlLq+IMVk5Gz+IOQK4ht+IVXH2k/+IcZ82nJ+Ihx
6ogj+IuBRXEU+I9s82Sq+JH3AVvV+JTxo2su+JjBZJVe+JmCSWnK+Jq263fX+J/4K50K+KAVsVz5+KioGoiM+KtWbXiv+K2C8pFS
+K7C/481+LAqZVTQ+LS5ME+4+LVWP1bd+LYaCZGt+Lq9uGlw+LrbXX8g+L19ZFMX+L61Rk/G+MCW1nCk+MPE+nRo+MUU2lRZ+McR
RXUV+MqapnSo+MuuDGy6+MyjmZbI+M1nkmY/+NEEOpNT+Ni73ZpT+NslTIWr+Nu5ZpiF+N6dkovp+N6nPn89+Ob0u3Na+Ot1e2tq
+O8BHU+L+PIEaX3T+PNAJ4CL+PN3tm9m+PPwMGU3+PUT+G7g+PYvnGU1+PjMylQC+PvRoZU6+P+BJVeY+QJXQpJS+QxlM3/7+Q3L
1pO/+REQyH6i+RRqBJ+V+SB9XZLF+SGlsG+J+SLpI1+1+SMdsmn7+SdDXY0p+SjzHI3j+S8W8mun+TBFGFQQ+TSZfnTB+TS4f105
+TdUWmib+T3D8Vqg+UouQE8v+U0ZKFvD+VO56JYf+VUAS2E3+VYMbJ8U+VaBd4MN+WapLWdc+WjyF1um+WmzuGqQ+W0T4pyb+XK9
44i0+XQJhl0w+XnRB2Xi+XvVzVj6+YRG+nlI+YUrQ5tb+YZHeV8I+YwZTU+p+ZIOZJnr+ZLH2FjC+ZSuOU9M+Z3KOHyL+aCqUGCU
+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
//wfHli2//wtFpn/`;
});
/**
 * font-cxsecret 字体反爬解码 —— 纯逻辑层（不依赖 DOM）
 *
 * 学习通把题干/选项里的部分汉字换成「备用码位」，再用内联字体把该码位画成真字的轮廓，
 * 于是人眼看正常、读 textContent 得到乱码（如「中悢共产党悤史上」）。
 *
 * 破解思路：子集字体的 glyf 表逐字节保留了源字体的字形数据，因此
 *
 *     sha1(glyf[loca[gid] : loca[gid + 1]])[:4]  →  真实汉字码位
 *
 * 只要在运行时对页面字体做同样的计算并查表，即可逐字还原。
 * 映射每个页面随机打乱，所以必须按页面实时解码，静态「码位→汉字」表无效。
 * 4 字节键在 20902 个汉字上实测零冲突（见 tools/gen-cxsecret-table.py）。
 */
define("extractors/cxsecret-font", ["require", "exports", "extractors/cxsecret-table"], function (require, exports, cxsecret_table_1) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.decodeBase64 = decodeBase64;
    exports.sha1Prefix32 = sha1Prefix32;
    exports.getGlyphTable = getGlyphTable;
    exports.lookupGlyphCodePoint = lookupGlyphCodePoint;
    exports.buildGlyphDecodeMap = buildGlyphDecodeMap;
    exports.replaceByCodePointMap = replaceByCodePointMap;
    /** 表内每条记录：4 字节哈希键 + 2 字节 BMP 码位 */
    const ENTRY_SIZE = 6;
    /** 认定一个内嵌字体是反爬字体所需的最少命中数，避免误伤普通内嵌字体 */
    const MIN_DECODE_HITS = 4;
    /* ------------------------------------------------------------------ base64 */
    const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const BASE64_INDEX = (() => {
        const index = new Int16Array(128).fill(-1);
        for (let i = 0; i < BASE64_ALPHABET.length; i += 1)
            index[BASE64_ALPHABET.charCodeAt(i)] = i;
        return index;
    })();
    /** 自带 base64 解码，避免依赖宿主环境的 atob（油猴沙箱/Node 表现不一致） */
    function decodeBase64(input) {
        const clean = input.replace(/[^A-Za-z0-9+/]/g, '');
        const length = clean.length;
        const output = new Uint8Array(((length * 3) >> 2) + 3);
        let buffer = 0;
        let bits = 0;
        let offset = 0;
        for (let i = 0; i < length; i += 1) {
            const code = clean.charCodeAt(i);
            const value = code < 128 ? (BASE64_INDEX[code] ?? -1) : -1;
            if (value < 0)
                continue;
            buffer = (buffer << 6) | value;
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                output[offset] = (buffer >> bits) & 0xff;
                offset += 1;
            }
        }
        return output.subarray(0, offset);
    }
    /* -------------------------------------------------------------------- SHA-1 */
    /**
     * 计算 SHA-1 并返回摘要首 4 字节（大端无符号整数）。
     * 只取首 4 字节即可：既省一次输出序列化，也把键压到 4 字节。
     */
    function sha1Prefix32(bytes) {
        const length = bytes.length;
        // 补齐：数据 + 1 字节 0x80 + 8 字节长度，整体对齐到 64 字节
        const padded = new Uint8Array((((length + 8) >> 6) + 1) << 6);
        padded.set(bytes);
        padded[length] = 0x80;
        const view = new DataView(padded.buffer);
        const bitLength = length * 8;
        view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000));
        view.setUint32(padded.length - 4, bitLength >>> 0);
        let h0 = 0x67452301;
        let h1 = 0xefcdab89;
        let h2 = 0x98badcfe;
        let h3 = 0x10325476;
        let h4 = 0xc3d2e1f0;
        const words = new Uint32Array(80);
        for (let block = 0; block < padded.length; block += 64) {
            for (let i = 0; i < 16; i += 1)
                words[i] = view.getUint32(block + i * 4);
            for (let i = 16; i < 80; i += 1) {
                const mixed = (words[i - 3] ?? 0) ^ (words[i - 8] ?? 0) ^ (words[i - 14] ?? 0) ^ (words[i - 16] ?? 0);
                words[i] = (mixed << 1) | (mixed >>> 31);
            }
            let a = h0;
            let b = h1;
            let c = h2;
            let d = h3;
            let e = h4;
            for (let i = 0; i < 80; i += 1) {
                let f;
                let k;
                if (i < 20) {
                    f = (b & c) | (~b & d);
                    k = 0x5a827999;
                }
                else if (i < 40) {
                    f = b ^ c ^ d;
                    k = 0x6ed9eba1;
                }
                else if (i < 60) {
                    f = (b & c) | (b & d) | (c & d);
                    k = 0x8f1bbcdc;
                }
                else {
                    f = b ^ c ^ d;
                    k = 0xca62c1d6;
                }
                const temp = ((((a << 5) | (a >>> 27)) + f + e + k + (words[i] ?? 0)) | 0) >>> 0;
                e = d;
                d = c;
                c = ((b << 30) | (b >>> 2)) >>> 0;
                b = a;
                a = temp;
            }
            h0 = (h0 + a) >>> 0;
            h1 = (h1 + b) >>> 0;
            h2 = (h2 + c) >>> 0;
            h3 = (h3 + d) >>> 0;
            h4 = (h4 + e) >>> 0;
        }
        return h0;
    }
    /* --------------------------------------------------------------- 解码表查询 */
    let cachedTable;
    /** 懒解析内置解码表（163 KB base64 → 122 KB 二进制），只做一次 */
    function getGlyphTable() {
        if (cachedTable !== undefined)
            return cachedTable;
        try {
            const compact = cxsecret_table_1.CXSECRET_GLYPH_TABLE_B64.replace(/\s+/g, '');
            cachedTable = compact ? decodeBase64(compact) : null;
        }
        catch {
            cachedTable = null;
        }
        return cachedTable;
    }
    function readKey(table, offset) {
        const a = table[offset] ?? 0;
        const b = table[offset + 1] ?? 0;
        const c = table[offset + 2] ?? 0;
        const d = table[offset + 3] ?? 0;
        return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
    }
    /** 表按哈希键升序排列，二分查找；返回真实汉字码位，未命中返回 0 */
    function lookupGlyphCodePoint(table, key) {
        let low = 0;
        let high = Math.floor(table.length / ENTRY_SIZE) - 1;
        while (low <= high) {
            const mid = (low + high) >> 1;
            const base = mid * ENTRY_SIZE;
            const current = readKey(table, base);
            if (current === key)
                return ((table[base + 4] ?? 0) << 8) | (table[base + 5] ?? 0);
            if (current < key)
                low = mid + 1;
            else
                high = mid - 1;
        }
        return 0;
    }
    /* ------------------------------------------------------------------ sfnt 解析 */
    function readTag(view, offset) {
        return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
    }
    function readSfntDirectory(font) {
        const bytes = font instanceof Uint8Array ? font : new Uint8Array(font);
        if (bytes.byteLength < 12)
            return null;
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        // TTC（字体集合）取其第一个字体；页面内嵌字体一般是单个 TTF
        let base = 0;
        if (readTag(view, 0) === 'ttcf') {
            if (bytes.byteLength < 16)
                return null;
            base = view.getUint32(12);
        }
        if (base + 12 > bytes.byteLength)
            return null;
        const count = view.getUint16(base + 4);
        const tables = new Map();
        for (let i = 0; i < count; i += 1) {
            const entry = base + 12 + i * 16;
            if (entry + 16 > bytes.byteLength)
                break;
            tables.set(readTag(view, entry), [view.getUint32(entry + 8), view.getUint32(entry + 12)]);
        }
        return { view, bytes, tables };
    }
    function readLoca(view, offset, numGlyphs, format) {
        const count = numGlyphs + 1;
        const size = format === 0 ? 2 : 4;
        if (offset + count * size > view.byteLength)
            return null;
        const offsets = new Array(count);
        for (let i = 0; i < count; i += 1) {
            offsets[i] = format === 0 ? view.getUint16(offset + i * 2) * 2 : view.getUint32(offset + i * 4);
        }
        return offsets;
    }
    /** 读取 cmap → { 码位: 字形索引 }；支持 format 4（BMP）与 format 12 */
    function readCmap(view, offset) {
        const result = new Map();
        if (offset + 4 > view.byteLength)
            return result;
        const count = view.getUint16(offset + 2);
        const subtables = [];
        for (let i = 0; i < count; i += 1) {
            const entry = offset + 4 + i * 8;
            if (entry + 8 > view.byteLength)
                break;
            const platform = view.getUint16(entry);
            const encoding = view.getUint16(entry + 2);
            const rank = platform === 3 && encoding === 1 ? 0 : platform === 3 && encoding === 10 ? 1 : 2;
            subtables.push({ rank, offset: offset + view.getUint32(entry + 4) });
        }
        subtables.sort((left, right) => left.rank - right.rank);
        for (const subtable of subtables) {
            const start = subtable.offset;
            if (start + 2 > view.byteLength)
                continue;
            const format = view.getUint16(start);
            if (format === 4) {
                const segmentCount = view.getUint16(start + 6) >> 1;
                const endBase = start + 14;
                const startBase = endBase + segmentCount * 2 + 2;
                const deltaBase = startBase + segmentCount * 2;
                const rangeBase = deltaBase + segmentCount * 2;
                if (rangeBase + segmentCount * 2 > view.byteLength)
                    continue;
                for (let i = 0; i < segmentCount; i += 1) {
                    const end = view.getUint16(endBase + i * 2);
                    const first = view.getUint16(startBase + i * 2);
                    if (first === 0xffff)
                        continue;
                    const delta = view.getInt16(deltaBase + i * 2);
                    const rangeOffset = view.getUint16(rangeBase + i * 2);
                    for (let code = first; code <= end; code += 1) {
                        if (code === 0xffff)
                            break;
                        if (result.has(code))
                            continue;
                        let glyph;
                        if (rangeOffset === 0) {
                            glyph = (code + delta) & 0xffff;
                        }
                        else {
                            const pointer = rangeBase + i * 2 + rangeOffset + (code - first) * 2;
                            if (pointer + 2 > view.byteLength)
                                continue;
                            glyph = view.getUint16(pointer);
                            if (glyph !== 0)
                                glyph = (glyph + delta) & 0xffff;
                        }
                        if (glyph !== 0)
                            result.set(code, glyph);
                    }
                }
                continue;
            }
            if (format === 12) {
                const groupCount = view.getUint32(start + 12);
                for (let i = 0; i < groupCount; i += 1) {
                    const group = start + 16 + i * 12;
                    if (group + 12 > view.byteLength)
                        break;
                    const first = view.getUint32(group);
                    const last = view.getUint32(group + 4);
                    const glyph = view.getUint32(group + 8);
                    for (let code = first; code <= last; code += 1) {
                        if (result.has(code))
                            continue;
                        result.set(code, glyph + (code - first));
                    }
                }
            }
        }
        return result;
    }
    /**
     * 解析内嵌字体，得到「混淆码位 → 真实汉字」映射。
     * 映射为空表示这不是反爬字体（例如普通内嵌字体，其字形还原后码位不变）。
     */
    function buildGlyphDecodeMap(font) {
        const result = new Map();
        const table = getGlyphTable();
        if (!table)
            return result;
        const sfnt = readSfntDirectory(font);
        if (!sfnt)
            return result;
        const { view, bytes, tables } = sfnt;
        const glyf = tables.get('glyf');
        const loca = tables.get('loca');
        const head = tables.get('head');
        const maxp = tables.get('maxp');
        const cmapTable = tables.get('cmap');
        // 无 glyf 说明是 CFF 轮廓，本机制不适用
        if (!glyf || !loca || !head || !maxp || !cmapTable)
            return result;
        if (head[0] + 52 > bytes.byteLength)
            return result;
        const numGlyphs = view.getUint16(maxp[0] + 4);
        const offsets = readLoca(view, loca[0], numGlyphs, view.getInt16(head[0] + 50));
        if (!offsets)
            return result;
        const cmap = readCmap(view, cmapTable[0]);
        if (cmap.size === 0)
            return result;
        const glyfOffset = glyf[0];
        let hits = 0;
        for (const [codePoint, glyph] of cmap) {
            if (glyph + 1 >= offsets.length)
                continue;
            const start = offsets[glyph] ?? 0;
            const end = offsets[glyph + 1] ?? 0;
            if (end <= start)
                continue;
            const decoded = lookupGlyphCodePoint(table, sha1Prefix32(bytes.subarray(glyfOffset + start, glyfOffset + end)));
            // 解码结果与码位相同说明该字形本就是它自己，不属于混淆，跳过
            if (decoded === 0 || decoded === codePoint)
                continue;
            result.set(codePoint, String.fromCharCode(decoded));
            hits += 1;
        }
        // 命中过少则视为误判，避免把普通内嵌字体当反爬字体处理
        return hits >= MIN_DECODE_HITS ? result : new Map();
    }
    /** 按映射逐字替换；无任何替换时原样返回，避免多余字符串拼接 */
    function replaceByCodePointMap(text, map) {
        if (!text || map.size === 0)
            return text;
        let output = '';
        let changed = false;
        for (const char of text) {
            const decoded = map.get(char.codePointAt(0) ?? 0);
            if (decoded === undefined) {
                output += char;
            }
            else {
                output += decoded;
                changed = true;
            }
        }
        return changed ? output : text;
    }
});
/**
 * font-cxsecret 字体反爬解码 —— DOM 接入层
 *
 * 职责：
 *   1. 从文档里找出内联的 @font-face 字体（学习通把字体以 base64 内联在 <style> 中）
 *   2. 用纯逻辑层算出「混淆码位 → 真实汉字」映射并缓存
 *   3. 按作用域把文本还原：只处理带 cxsecret 类名（或其祖先带该类名）的节点
 *
 * 为什么要按作用域过滤：混淆只作用于页面标记为 font-cxsecret 的子树，子树外的
 * 同码位文字属于正常内容，若一并替换会把它改坏。若页面里找不到任何该类名标记
 * （例如对方改名），则退化为整页替换——此时不替换只会输出乱码，替换更有利。
 */
define("extractors/cxsecret-decoder", ["require", "exports", "extractors/cxsecret-font"], function (require, exports, cxsecret_font_1) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.parentElementOf = parentElementOf;
    exports.getCxSecretDecoder = getCxSecretDecoder;
    exports.clearCxSecretDecoderCache = clearCxSecretDecoderCache;
    exports.isCxSecretScope = isCxSecretScope;
    exports.decodeCxSecretText = decodeCxSecretText;
    /** 与字体家族名无关的作用域判定：类名里含 cxsecret 即视为混淆子树 */
    const SCOPE_MARKER_SELECTOR = '[class*="cxsecret"]';
    const CXSECRET_FAMILY = /cxsecret/i;
    /** @font-face 块内的家族名与字体数据 */
    const FONT_FACE_PATTERN = /@font-face\s*\{([^}]*)\}/gi;
    const FAMILY_PATTERN = /font-family\s*:\s*(['"]?)([^;'"]+)\1/i;
    const SOURCE_URL_PATTERN = /url\(\s*(['"]?)(data:[^'")]+)\1\s*\)/i;
    const BASE64_PAYLOAD_PATTERN = /;base64,([A-Za-z0-9+/=\s]+)$/i;
    const decoderCache = new WeakMap();
    const scopeCache = new WeakMap();
    function resolveDocument(doc) {
        if (doc)
            return doc;
        return typeof document === 'undefined' ? null : document;
    }
    /** 取父元素：用 parentNode + nodeType 判定，比 parentElement 在各 DOM 实现上更可靠 */
    function parentElementOf(node) {
        const parent = node?.parentNode ?? null;
        return parent && parent.nodeType === Node.ELEMENT_NODE ? parent : null;
    }
    function tryQuery(root, selector) {
        try {
            return Array.from(root.querySelectorAll(selector));
        }
        catch {
            return [];
        }
    }
    function parseFontFaceBlock(block) {
        const family = block.match(FAMILY_PATTERN)?.[2]?.trim() ?? '';
        const url = block.match(SOURCE_URL_PATTERN)?.[2] ?? '';
        const base64 = url.match(BASE64_PAYLOAD_PATTERN)?.[1]?.replace(/\s+/g, '') ?? '';
        if (!base64)
            return null;
        return { family, base64 };
    }
    /** 收集文档里所有内联 data: 字体的 @font-face */
    function collectFontSources(doc) {
        const sources = [];
        const push = (css) => {
            if (!css || !css.includes('@font-face'))
                return;
            const pattern = new RegExp(FONT_FACE_PATTERN.source, 'gi');
            for (const match of css.matchAll(pattern)) {
                const source = parseFontFaceBlock(match[1] ?? '');
                if (source)
                    sources.push(source);
            }
        };
        for (const style of tryQuery(doc, 'style'))
            push(style.textContent ?? '');
        // 同源外链样式表：cssRules 不可读时（跨域）静默跳过
        try {
            for (const sheet of Array.from(doc.styleSheets ?? [])) {
                let rules;
                try {
                    rules = sheet.cssRules;
                }
                catch {
                    continue;
                }
                for (const rule of Array.from(rules ?? [])) {
                    const cssText = rule.cssText ?? '';
                    if (cssText.includes('@font-face'))
                        push(cssText);
                }
            }
        }
        catch {
            // styleSheets 在部分文档上不可用，忽略
        }
        return sources;
    }
    function buildMapFromSources(sources) {
        const map = new Map();
        for (const source of sources) {
            try {
                const partial = (0, cxsecret_font_1.buildGlyphDecodeMap)((0, cxsecret_font_1.decodeBase64)(source.base64));
                for (const [codePoint, char] of partial)
                    map.set(codePoint, char);
            }
            catch {
                // 单个字体解析失败不影响其他候选
            }
        }
        return map;
    }
    function createDecoder(doc) {
        const sources = collectFontSources(doc);
        if (sources.length === 0)
            return null;
        // 先按家族名筛选，命中不了再退回尝试全部内联字体
        const preferred = sources.filter((source) => CXSECRET_FAMILY.test(source.family));
        let map = preferred.length > 0 ? buildMapFromSources(preferred) : new Map();
        if (map.size === 0)
            map = buildMapFromSources(sources);
        if (map.size === 0)
            return null;
        return {
            size: map.size,
            scoped: tryQuery(doc, SCOPE_MARKER_SELECTOR).length > 0,
            decode: (text) => (0, cxsecret_font_1.replaceByCodePointMap)(text, map),
        };
    }
    /** 取文档的解码器；无内联反爬字体时返回 null */
    function getCxSecretDecoder(doc) {
        const target = resolveDocument(doc);
        if (!target)
            return null;
        if (decoderCache.has(target))
            return decoderCache.get(target) ?? null;
        let decoder = null;
        try {
            decoder = createDecoder(target);
        }
        catch {
            decoder = null;
        }
        decoderCache.set(target, decoder);
        return decoder;
    }
    /** 清空缓存：同一文档内重载了内容（字体可能变化）后调用 */
    function clearCxSecretDecoderCache(doc) {
        const target = resolveDocument(doc);
        if (target)
            decoderCache.delete(target);
    }
    /**
     * 判定元素是否处于混淆作用域内（自身或任一祖先带 cxsecret 类名）。
     * 结果按元素缓存，避免逐文本节点重复向上遍历。
     */
    function isCxSecretScope(element) {
        if (!element)
            return false;
        const cached = scopeCache.get(element);
        if (cached !== undefined)
            return cached;
        let result = false;
        let node = element;
        while (node) {
            const className = node.getAttribute('class') ?? '';
            if (className && CXSECRET_FAMILY.test(className)) {
                result = true;
                break;
            }
            node = parentElementOf(node);
        }
        scopeCache.set(element, result);
        return result;
    }
    /**
     * 还原元素文本里的混淆汉字。
     * @param text  已读出的原始文本
     * @param scope 文本所属元素（用于判定作用域）
     */
    function decodeCxSecretText(text, scope, doc) {
        if (!text)
            return text;
        const decoder = getCxSecretDecoder(doc ?? scope?.ownerDocument ?? null);
        if (!decoder)
            return text;
        if (decoder.scoped && !isCxSecretScope(scope))
            return text;
        return decoder.decode(text);
    }
});
define("extractors/options", ["require", "exports", "utils/text", "utils/dom", "extractors/cxsecret-decoder"], function (require, exports, text_3, dom_2, cxsecret_decoder_1) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.readOptions = readOptions;
    exports.findOptionByText = findOptionByText;
    /**
     * 选项容器候选。前四个带 `onclick` 的候选覆盖了答题页（addChoice /
     * addMultipleChoice）与试卷页（saveSingleSelect / clickSaveMultiSelect），
     * 后三个是没有 onclick 的静态结构。
     */
    const OPTION_SELECTORS = [
        'li[onclick*="addChoice"]',
        'li[onclick*="addMultipleChoice"]',
        'li[onclick*="saveSingleSelect"]',
        'li[onclick*="clickSaveMultiSelect"]',
        '.answerBg',
        '.Zy_ulTop > li',
        '.mark_letter > li',
        'li[role="radio"]',
        'li[role="checkbox"]',
    ];
    const KEY_SELECTOR = '.num_option, .num_option_dx, .option-letter, .option-index';
    function readKey(option, index) {
        const keyed = option.querySelector(KEY_SELECTOR) ?? option.querySelector('span[data]');
        // 优先读界面上真正显示的字母。新版答题页会把选项的 data 写成打乱后的混淆码
        // （实测 `<span data="D">B</span>` / `<span data="B">C</span>`），而解析页与
        // 答案汇总里的 A/B/C/D 指的是界面显示字母；按 data 取会点到别的选项上。
        const visible = (0, text_3.normalizeInlineWhitespace)(keyed?.textContent ?? '');
        const fromVisible = visible.match(/^([A-Za-z])(?:\s*[.、．:：)）]|\s|$)/u)?.[1];
        if (fromVisible)
            return fromVisible.toUpperCase();
        const raw = (0, text_3.normalizeInlineWhitespace)(keyed?.getAttribute('data') ?? keyed?.getAttribute('data-option') ?? '');
        // 只认「单个字母」或「字母 + 分隔符」的形式。判断题某些版本把 data 写成
        // true/false，若按「第一个字母」去取会得到 T/F，与页面上的 A/B 完全对不上。
        const direct = raw.match(/^([A-Za-z])(?:\s*[.、．:：)）].*)?$/u)?.[1];
        if (direct)
            return direct.toUpperCase();
        // 拿不到可见字母也没有可用 data 时，退回位置序号：界面选项字母就是按顺序排的。
        // 不再用 aria-label：新版 aria-label 的首字母取自被打乱的 data，并非界面字母。
        return String.fromCharCode(65 + index);
    }
    /** 选项正文：试卷页在 `.answer_p`，答题页在 `a.after`，其余取整块并剥掉「A、」前缀 */
    function readText(option) {
        const direct = option.querySelector('.answer_p') ??
            option.querySelector('a.after') ??
            option.querySelector('.option-content, .option-text');
        const source = direct ?? option;
        const text = (0, cxsecret_decoder_1.decodeCxSecretText)((0, text_3.normalizeInlineWhitespace)(source.textContent ?? ''), option)
            .replace(/^\s*[A-Za-z]\s*[.、．:：)）]\s*/u, '')
            .trim();
        if (text)
            return text;
        // 图片选项没有文字：用 alt 或占位符，别把选项整条丢掉（丢掉会导致选择题判为不可填）
        const image = option.querySelector('img');
        if (image)
            return (0, text_3.normalizeInlineWhitespace)(image.getAttribute('alt') ?? '') || '【图片】';
        return (0, text_3.normalizeInlineWhitespace)(option.getAttribute('aria-label') ?? '').replace(/^[A-Za-z]\s*/u, '');
    }
    /**
     * 读取题干下的选项。
     *
     * 先按候选逐个尝试，**命中第一个能取到 ≥2 个选项的选择器就停**：学习通同一页面上
     * 往往同时存在 `.answerBg` 与 `li[onclick]` 两套标记，若不早停会重复计数（每个选项
     * 被算两次）。只有全部候选都不足 2 个时，才退回「取到 1 个也算」的结果。
     */
    function readOptions(container) {
        let singleHit = null;
        for (const selector of OPTION_SELECTORS) {
            const elements = (0, dom_2.queryAll)(container, selector).filter((element) => !(0, dom_2.isHidden)(element));
            if (elements.length < 2) {
                if (elements.length === 1 && !singleHit) {
                    const element = elements[0];
                    if (element) {
                        singleHit = {
                            options: [{ key: readKey(element, 0), text: readText(element), element: element }],
                            selector,
                        };
                    }
                }
                continue;
            }
            const options = [];
            const seen = new Set();
            elements.forEach((element, index) => {
                if (seen.has(element))
                    return;
                seen.add(element);
                const text = readText(element);
                // 没有正文的选项是占位节点，跳过；但保留唯一选项的情况在下面兜底
                if (!text)
                    return;
                options.push({ key: readKey(element, index), text, element: element });
            });
            if (options.length >= 2) {
                const sorted = [...options].sort((left, right) => left.key.localeCompare(right.key));
                return { options: sorted, selector };
            }
        }
        if (singleHit)
            return singleHit;
        return { options: [], selector: '' };
    }
    /** 从选项里找文本包含指定关键字的那个（判断题「对/错」、选项文字匹配） */
    function findOptionByText(options, keyword) {
        const needle = (0, text_3.normalizeInlineWhitespace)(keyword);
        if (!needle)
            return null;
        return (options.find((option) => option.text === needle) ??
            options.find((option) => option.text.includes(needle)) ??
            options.find((option) => needle.includes(option.text) && option.text.length >= 2) ??
            null);
    }
});
define("answers/normalize", ["require", "exports", "utils/text", "extractors/options"], function (require, exports, text_4, options_1) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.cleanAnswer = cleanAnswer;
    exports.lettersOf = lettersOf;
    exports.isTrueAnswer = isTrueAnswer;
    exports.isFalseAnswer = isFalseAnswer;
    exports.resolveChoiceKeys = resolveChoiceKeys;
    exports.splitBlankValues = splitBlankValues;
    const TRUE_PATTERN = /^(?:正确|对|是|真|TRUE|T|√|✓|YES|Y)$/u;
    const FALSE_PATTERN = /^(?:错误|错|否|假|FALSE|F|×|✕|X|NO|N)$/u;
    const TRUE_TEXT = /(?:正确|对|是|真|√|✓|true)/iu;
    const FALSE_TEXT = /(?:错误|错|否|假|×|✕|false)/iu;
    /**
     * 去掉「正确答案：」「答案：」等标签。
     *
     * 注意这里**不剥**「A、」前缀：答案 `A、C` 的前缀是答案本身，剥掉就只剩 C 了。
     * 只有「A. 毛泽东」这种「字母 + 分隔符 + 汉字」才算选项前缀，在 lettersOf /
     * resolveChoiceKeys 里按需处理。
     */
    function cleanAnswer(raw) {
        return (0, text_4.normalizeInlineWhitespace)(raw)
            .replace(/^(?:正确答案|参考答案|标准答案|答案|我的答案|你的答案|学生答案)\s*[:：]?\s*/u, '')
            .replace(/^[A-H]\s*[.．:：)）]\s*(?=[\u4e00-\u9fa5])/u, '')
            .trim();
    }
    /** 纯字母答案：AC / A,C / A、C / ABC */
    function lettersOf(raw) {
        const cleaned = cleanAnswer(raw).toUpperCase();
        if (/^[A-H]{1,8}$/u.test(cleaned))
            return Array.from(new Set(cleaned.split(''))).sort();
        const compact = cleaned.replace(/[\s,，、;；/|]+/gu, '');
        if (/^[A-H]{1,8}$/u.test(compact))
            return Array.from(new Set(compact.split(''))).sort();
        return [];
    }
    function isTrueAnswer(raw) {
        return TRUE_PATTERN.test(cleanAnswer(raw).toUpperCase());
    }
    function isFalseAnswer(raw) {
        return FALSE_PATTERN.test(cleanAnswer(raw).toUpperCase());
    }
    /**
     * 把答案文本换算成要点击的选项字母。
     *
     * 兼容四种写法：
     * 1. 字母：`B`、`A,C`
     * 2. 判断题措辞：`对` / `正确` / `√` / `错` / `×`
     * 3. 选项原文：`毛泽东`（AI 与题库导出都可能给文字）
     * 4. 句子里带答案：`答案是B`
     *
     * 判断题没有「正确/错误」选项文字时，按学习通惯例 A=正确、B=错误。
     */
    function resolveChoiceKeys(raw, options, kind) {
        const cleaned = cleanAnswer(raw);
        if (!cleaned)
            return { keys: [], note: '答案为空' };
        if (kind === 'judge' || isTrueAnswer(cleaned) || isFalseAnswer(cleaned)) {
            const truth = isTrueAnswer(cleaned);
            const falsity = isFalseAnswer(cleaned);
            if (truth || falsity) {
                const pattern = truth ? TRUE_TEXT : FALSE_TEXT;
                const matched = options.find((option) => pattern.test(option.text));
                if (matched)
                    return { keys: [matched.key], note: `判断题按选项文字匹配「${matched.text}」` };
                const fallback = truth ? options[0] : options[1];
                if (fallback)
                    return { keys: [fallback.key], note: '判断题按 A=正确 / B=错误 换算' };
            }
        }
        const letters = lettersOf(cleaned);
        if (letters.length > 0) {
            const available = new Set(options.map((option) => option.key));
            const valid = letters.filter((letter) => available.has(letter));
            if (valid.length > 0) {
                if (kind === 'multiple')
                    return { keys: valid, note: '' };
                const note = valid.length > 1 ? `单选却给了 ${valid.join('')}，按第一个字母处理` : '';
                return { keys: valid.slice(0, 1), note };
            }
        }
        // 答案里夹着字母（「答案是B」「选 C」）
        const inline = cleaned.match(/(?:答案|选|正确的是|应选)\s*[:：]?\s*([A-H](?:\s*[,，、]?\s*[A-H])*)/iu);
        if (inline?.[1]) {
            const inlineLetters = lettersOf(inline[1]);
            if (inlineLetters.length > 0) {
                return {
                    keys: kind === 'multiple' ? inlineLetters : inlineLetters.slice(0, 1),
                    note: '从句子中提取字母',
                };
            }
        }
        // 选项原文匹配
        const matched = (0, options_1.findOptionByText)(options, cleaned);
        if (matched)
            return { keys: [matched.key], note: `按选项文字匹配「${matched.text}」` };
        return { keys: [], note: `无法换算为选项：${cleaned.slice(0, 20)}` };
    }
    /** 多空答案拆分：支持 ｜ / | / ； / ; / 换行 分隔 */
    function splitBlankValues(raw, expectedCount) {
        const cleaned = cleanAnswer(raw);
        if (!cleaned)
            return [];
        if (expectedCount <= 1)
            return [cleaned];
        const parts = cleaned
            .split(/\s*[｜|；;\n]+\s*/u)
            .map((part) => part.trim())
            .filter(Boolean);
        if (parts.length === expectedCount)
            return parts;
        if (parts.length === 1) {
            const single = parts[0] ?? '';
            return [single, ...Array.from({ length: Math.max(0, expectedCount - 1) }, () => '')];
        }
        return parts.slice(0, expectedCount);
    }
});
define("answers/parse", ["require", "exports", "utils/text", "extractors/kind", "answers/normalize"], function (require, exports, text_5, kind_1, normalize_1) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.parseAnswerText = parseAnswerText;
    const ANSWER_HEADER = /(?:答案(?:汇总|汇总表)?|参考答案|标准答案)\s*[:：]?\s*$/u;
    const SECTION_LINE = /^\s*[一二三四五六七八九十]+\s*[、.．]\s*(.{0,20}?)(?:（共\s*\d+\s*题[^）]*）)?\s*$/u;
    const PAIR_LINE = /^\s*(?:第\s*)?(\d{1,3})\s*(?:题)?\s*[.、．:：)）]\s*(.+?)\s*$/u;
    const SPACE_PAIR_LINE = /^\s*(\d{1,3})\s+([A-H](?:\s*[,，、/]?\s*[A-H])*)\s*$/u;
    const CSV_LINE = /^\s*(\d{1,3})\s*[,\t]\s*(.+?)\s*$/u;
    const ANALYSIS_SPLIT = /\s*(?:解析|分析|答案解析|考点)\s*[:：]/u;
    const MAX_SHORT_ANSWER_LENGTH = 40;
    /**
     * 判断「这行其实是题干」。
     *
     * 用户可能直接粘贴整份试卷 TXT（前面是题干和选项）。题号 + 问号、或带括号空位、
     * 或长到不像答案的，都不该被当成答案收进去——否则回填会把题干写进输入框。
     */
    function looksLikeStem(text) {
        if (/[？?]\s*$/u.test(text))
            return true;
        if (/(?:_{2,}|（\s*）|\(\s*\))/u.test(text))
            return true;
        return text.length > MAX_SHORT_ANSWER_LENGTH * 2;
    }
    function pushItem(items, number, answer, source, kind, analysis = '', stem = '') {
        const cleaned = (0, normalize_1.cleanAnswer)(answer)
            .replace(/\s*(?:解析|分析|答案解析|考点)\s*[:：].*$/u, '')
            .replace(/^[（(]\s*[)）]\s*/u, '')
            .trim();
        if (!cleaned)
            return;
        if (looksLikeStem(cleaned))
            return;
        items.push({
            number,
            qid: '',
            kind,
            answer: cleaned,
            stem,
            analysis: (0, text_5.normalizeInlineWhitespace)(analysis),
            source,
        });
    }
    /** `1. B 解析：xxx` → { answer: 'B', analysis: 'xxx' } */
    function splitAnalysis(line) {
        const matched = line.split(ANALYSIS_SPLIT);
        if (matched.length >= 2) {
            return { answer: matched[0] ?? '', analysis: matched.slice(1).join(' ') };
        }
        return { answer: line, analysis: '' };
    }
    /** 纯文本 / 导出 TXT：逐行读「题号 + 答案」，支持分组标题提供题型 */
    function parsePlainText(text, source) {
        const items = [];
        const warnings = [];
        const lines = text.split(/\r?\n/u);
        // 有「答案汇总」分隔时只解析其后部分：前面是题干与选项，混进来会污染答案
        let startIndex = 0;
        for (let index = lines.length - 1; index >= 0; index -= 1) {
            if (ANSWER_HEADER.test(lines[index] ?? '')) {
                startIndex = index + 1;
                break;
            }
        }
        let currentKind = null;
        let header = '';
        for (let index = startIndex; index < lines.length; index += 1) {
            const rawLine = lines[index] ?? '';
            const line = (0, text_5.normalizeInlineWhitespace)(rawLine.replace(/^=+$/u, ''));
            if (!line)
                continue;
            const section = line.match(SECTION_LINE);
            if (section && !PAIR_LINE.test(line)) {
                const sectionText = section[1] ?? '';
                const kind = (0, kind_1.detectKindFromText)(sectionText);
                if (kind) {
                    currentKind = kind;
                    continue;
                }
                if (!header)
                    header = sectionText;
            }
            // 解析单独占一行时挂到上一题上（导出的 TXT 就是这种排版）
            const analysisLine = line.match(/^(?:解析|分析|答案解析|考点)\s*[:：]\s*(.+)$/u);
            if (analysisLine) {
                const lastIndex = items.length - 1;
                const last = items[lastIndex];
                if (last && !last.analysis) {
                    items[lastIndex] = { ...last, analysis: (0, text_5.normalizeInlineWhitespace)(analysisLine[1] ?? '') };
                }
                continue;
            }
            const pair = line.match(PAIR_LINE);
            if (pair?.[1] && pair[2]) {
                const number = Number.parseInt(pair[1], 10);
                const { answer, analysis } = splitAnalysis(pair[2]);
                pushItem(items, number, answer, source, currentKind, analysis);
                continue;
            }
            const spacePair = line.match(SPACE_PAIR_LINE);
            if (spacePair?.[1] && spacePair[2]) {
                pushItem(items, Number.parseInt(spacePair[1], 10), spacePair[2], source, currentKind);
                continue;
            }
            const csv = line.match(CSV_LINE);
            if (csv?.[1] && csv[2]) {
                pushItem(items, Number.parseInt(csv[1], 10), csv[2], source, currentKind);
                continue;
            }
            // 一行塞多道：「1.B 2.C 3.A」
            const inline = Array.from(line.matchAll(/(\d{1,3})\s*[.、．:：]\s*([A-H](?:\s*[,，、/]?\s*[A-H])*)/gu));
            if (inline.length >= 2) {
                for (const match of inline) {
                    if (match[2])
                        pushItem(items, Number.parseInt(match[1] ?? '0', 10), match[2], source, currentKind);
                }
                continue;
            }
            if (line.length <= MAX_SHORT_ANSWER_LENGTH && !/[。？?]$/u.test(line)) {
                warnings.push(`未识别为答案：${line.slice(0, 30)}`);
            }
        }
        return { title: header, items, warnings };
    }
    function pick(record, keys) {
        for (const key of keys) {
            if (record[key] !== undefined && record[key] !== null && record[key] !== '')
                return record[key];
        }
        return undefined;
    }
    function toNumber(value) {
        if (typeof value === 'number' && Number.isFinite(value))
            return value;
        if (typeof value === 'string') {
            const matched = value.match(/\d{1,3}/u);
            if (matched)
                return Number.parseInt(matched[0], 10);
        }
        return null;
    }
    function toAnswerText(value) {
        if (typeof value === 'string')
            return value;
        if (typeof value === 'number')
            return String(value);
        if (Array.isArray(value))
            return value.map((item) => toAnswerText(item)).filter(Boolean).join('｜');
        if (value && typeof value === 'object') {
            const record = value;
            const inner = pick(record, ['answer', '答案', 'text', 'value', 'content']);
            if (inner !== undefined)
                return toAnswerText(inner);
        }
        return '';
    }
    function itemFromRecord(record, source) {
        const answerRaw = pick(record, ['answer', '答案', 'correctAnswer', 'correct', 'value', 'result']);
        const answer = toAnswerText(answerRaw);
        if (!answer)
            return null;
        const typeRaw = pick(record, ['type', '题型', 'kind', 'questionType', 'question_type']);
        const kind = typeof typeRaw === 'string'
            ? (0, kind_1.detectKindFromText)(typeRaw)
            : typeof typeRaw === 'number'
                ? (0, kind_1.detectKindFromText)(String(typeRaw))
                : null;
        return {
            number: toNumber(pick(record, ['number', 'num', 'index', '题号', 'no', 'questionNumber', 'question_num'])),
            qid: String(pick(record, ['qid', 'questionId', 'question_id', 'id']) ?? '').match(/\d{4,}/u)?.[0] ?? '',
            kind,
            answer,
            stem: (0, text_5.normalizeInlineWhitespace)(String(pick(record, ['stem', '题干', 'question', 'title']) ?? '')),
            analysis: (0, text_5.normalizeInlineWhitespace)(String(pick(record, ['analysis', '解析', 'explain']) ?? '')),
            source,
        };
    }
    function parseJsonBank(parsed, source, warnings) {
        const items = [];
        let title = '';
        const consumeList = (list) => {
            if (!Array.isArray(list))
                return;
            for (const entry of list) {
                if (!entry || typeof entry !== 'object')
                    continue;
                const item = itemFromRecord(entry, source);
                if (item)
                    items.push(item);
                else
                    warnings.push('跳过缺少 answer 字段的条目');
            }
        };
        const consumeMap = (record) => {
            let used = false;
            for (const [key, value] of Object.entries(record)) {
                const number = toNumber(key);
                if (number === null)
                    continue;
                const answer = toAnswerText(value);
                if (!answer)
                    continue;
                items.push({ number, qid: '', kind: null, answer, stem: '', analysis: '', source });
                used = true;
            }
            return used;
        };
        if (Array.isArray(parsed)) {
            consumeList(parsed);
        }
        else if (parsed && typeof parsed === 'object') {
            const record = parsed;
            title = String(pick(record, ['title', 'name', '试卷名']) ?? '');
            const list = pick(record, ['answers', 'items', 'questions', 'data', 'results']);
            if (Array.isArray(list))
                consumeList(list);
            else if (list && typeof list === 'object') {
                if (!consumeMap(list))
                    consumeList([list]);
            }
            else if (!consumeMap(record)) {
                warnings.push('JSON 里没有找到 answers 数组或「题号→答案」映射');
            }
        }
        return { title, items, warnings };
    }
    /**
     * 把「看起来像 JSON、但被各种壳包着」的文本还原成可直接 JSON.parse 的样子。
     *
     * 真实来源五花八门，都实测踩过：
     * - 从聊天窗口复制会被 markdown 转义成 `\[ ... \]`（用户遇到的正是这种，
     *   注意这两个反斜杠括号本身就是 JSON 的数组括号，去掉反斜杠即可，不能连括号一起删）；
     * - 套在 ```json 围栏里，或围栏前后还带一句「以下是答案」；
     * - 带 BOM / 零宽字符；
     * - 全角引号 “ ”、对象末尾多余的逗号。
     *
     * 只做「安全的还原」：不猜字段、不改中文内容，解析失败就老实报错。
     */
    function unwrapJsonCandidate(text) {
        let out = text
            .replace(/^\uFEFF/u, '')
            .replace(/[\u200B-\u200D\u2060]/gu, '')
            .trim();
        out = out.replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '').trim();
        // \[ \] \{ \} 一律还原成真实括号：`\[{"number":1},…\]` 还原后就是合法数组
        return out.replace(/\\([\[\]{}])/gu, '$1').trim();
    }
    /** 截出最外层的一对 [] 或 {}：应对「以下是答案：… 希望有帮助」这类前后夹话 */
    function sliceOutermostJson(text) {
        const pairs = [
            ['[', ']'],
            ['{', '}'],
        ];
        for (const [open, close] of pairs) {
            const start = text.indexOf(open);
            const end = text.lastIndexOf(close);
            if (start !== -1 && end > start)
                return text.slice(start, end + 1);
        }
        return null;
    }
    function straightenQuotes(text) {
        return text.replace(/[“”]/gu, '"');
    }
    function stripTrailingCommas(text) {
        return text.replace(/,\s*([}\]])/gu, '$1');
    }
    function tryParseJson(candidate) {
        const variants = new Set();
        const add = (text) => {
            if (!text)
                return;
            variants.add(text);
            variants.add(straightenQuotes(text));
            variants.add(stripTrailingCommas(text));
            variants.add(stripTrailingCommas(straightenQuotes(text)));
        };
        add(candidate);
        const sliced = sliceOutermostJson(candidate);
        add(sliced);
        // 外层 [] 丢了、只剩一串 `{…},{…}`（转义括号被整对删掉的旧文本就是这种）：
        // 补回数组括号再试，否则 JSON.parse 会在第一个对象之后就报「多余的字符」
        if (sliced && sliced.startsWith('{') && /\}\s*,\s*\{/u.test(sliced))
            add(`[${sliced}]`);
        let lastError = '';
        for (const text of variants) {
            try {
                return { ok: true, value: JSON.parse(text) };
            }
            catch (error) {
                lastError = error.message;
            }
        }
        return { ok: false, error: lastError };
    }
    /**
     * 解析答案文本。支持：
     * - AI 返回的 JSON（数组 / {answers:[...]} / {"1":"B"}）
     * - 导出脚本生成的 TXT（「答案汇总」之后是 `1. B`）
     * - 手写清单（`1. B`、`1、B`、`1 B`、CSV/TSV）
     */
    function parseAnswerText(text, options = {}) {
        const source = options.source ?? 'text';
        const trimmed = text.trim();
        const warnings = [];
        if (!trimmed)
            return { title: '', items: [], warnings: ['内容为空'] };
        const candidate = unwrapJsonCandidate(trimmed);
        // 只要文本里有 JSON 结构就试一次（AI 常先写一句「以下是答案：」再给数组）；
        // 但如果开头根本不是 JSON，解析失败不报错，直接交给下面的纯文本解析
        const leadingJson = candidate.startsWith('{') || candidate.startsWith('[');
        if (leadingJson || /[[{]/.test(candidate)) {
            const attempt = tryParseJson(candidate);
            if (attempt.ok) {
                const bank = parseJsonBank(attempt.value, source, warnings);
                if (bank.items.length > 0)
                    return bank;
                warnings.push('JSON 解析成功但没有可用答案，按文本再试一次');
            }
            else if (leadingJson) {
                warnings.push(`JSON 解析失败：${attempt.error ?? '格式不正确'}`);
            }
        }
        const plain = parsePlainText(candidate, source);
        return { title: plain.title, items: plain.items, warnings: [...warnings, ...plain.warnings] };
    }
});
define("answers/export", ["require", "exports", "domain/types"], function (require, exports, types_1) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.planAnswerText = planAnswerText;
    exports.buildAnswerExport = buildAnswerExport;
    exports.serializeAnswerExport = serializeAnswerExport;
    exports.exportFileName = exportFileName;
    /** 判断题在文档约定的格式里写「对 / 错」，而不是选项字母 */
    const TRUE_TEXT = /(?:正确|对|是|√|true|t)/iu;
    /**
     * 一道计划对应的答案文本。
     *
     * 与页面上「答案」列展示的规则保持一致，但判断题导出「对/错」：
     * 这是 README 里约定的 JSON 格式，导回去能被自己的解析器重新识别。
     */
    function planAnswerText(plan) {
        const { target } = plan;
        if (target.kind === 'blank')
            return plan.values.filter(Boolean).join('｜');
        if (target.kind === 'essay')
            return plan.text.trim();
        if (target.kind === 'judge') {
            const key = plan.keys[0];
            if (!key)
                return '';
            const option = target.options.find((item) => item.key === key);
            if (option)
                return TRUE_TEXT.test(option.text) ? '对' : '错';
            // 没有选项文字时只能按平台惯例：A=正确 / B=错误
            return key === 'A' ? '对' : '错';
        }
        return plan.keys.join('');
    }
    /**
     * 把当前计划整理成可再次导入的 JSON。
     *
     * 只导出「真的有答案」的题目：缺答案的题导出去只会让下次导入时多一堆空行。
     * 返回 null 表示当前没有任何可导出的内容，调用方据此提示用户。
     */
    function buildAnswerExport(plans, title) {
        const answers = [];
        for (const plan of plans) {
            const answer = planAnswerText(plan).trim();
            if (!answer)
                continue;
            answers.push({
                number: plan.target.number,
                type: types_1.QUESTION_KIND_LABELS[plan.target.kind],
                answer,
            });
        }
        if (answers.length === 0)
            return null;
        // 题号未知的排在最后，保持页面顺序稳定
        answers.sort((left, right) => (left.number ?? Number.MAX_SAFE_INTEGER) - (right.number ?? Number.MAX_SAFE_INTEGER));
        return { title: title.trim(), answers };
    }
    /** 导出文件的内容：带 title 与 answers，正好是解析器认的 `{ title, answers: [] }` 形状 */
    function serializeAnswerExport(data) {
        return JSON.stringify(data, null, 2);
    }
    /** 文件名里不能出现的字符统一换成下划线，避免下载失败 */
    function exportFileName(title) {
        const safe = title.replace(/[\\/:*?"<>|\s]+/gu, '_').replace(/^_+|_+$/gu, '');
        return `学习通答案-${safe || '未命名'}.json`;
    }
});
define("utils/hash", ["require", "exports"], function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.stableHash = stableHash;
    exports.bigrams = bigrams;
    exports.jaccard = jaccard;
    function stableHash(value) {
        let hash = 0x811c9dc5;
        for (let index = 0; index < value.length; index += 1) {
            hash ^= value.charCodeAt(index);
            hash = Math.imul(hash, 0x01000193);
        }
        return (hash >>> 0).toString(36);
    }
    /** 字符二元组集合：用于题干相似度比较（对错别字、漏字不敏感） */
    function bigrams(value) {
        const grams = new Set();
        for (let index = 0; index < value.length - 1; index += 1) {
            grams.add(value.slice(index, index + 2));
        }
        if (value.length === 1)
            grams.add(value);
        return grams;
    }
    function jaccard(left, right) {
        if (left.size === 0 || right.size === 0)
            return 0;
        let shared = 0;
        for (const item of left) {
            if (right.has(item))
                shared += 1;
        }
        return shared / (left.size + right.size - shared);
    }
});
define("answers/match", ["require", "exports", "utils/hash", "utils/text", "answers/normalize"], function (require, exports, hash_1, text_6, normalize_2) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.buildPlans = buildPlans;
    exports.summarizePlans = summarizePlans;
    const STEM_MATCH_THRESHOLD = 0.72;
    function isCompatible(targetKind, answerKind) {
        if (!answerKind)
            return true;
        if (answerKind === targetKind)
            return true;
        // 判断题在页面上也是「点一个选项」，与单选可互认；其余题型严格区分
        return ((targetKind === 'judge' && answerKind === 'single') ||
            (targetKind === 'single' && answerKind === 'judge'));
    }
    function pickByQid(target, items, used) {
        if (!target.qid)
            return null;
        const index = items.findIndex((item, position) => !used.has(position) && item.qid === target.qid);
        return index >= 0 ? index : null;
    }
    function pickByNumber(target, items, used) {
        if (target.number === null)
            return null;
        const index = items.findIndex((item, position) => !used.has(position) && item.number === target.number && isCompatible(target.kind, item.kind));
        return index >= 0 ? index : null;
    }
    function pickByStem(target, items, used) {
        if (!target.stemKey)
            return null;
        const targetGrams = (0, hash_1.bigrams)(target.stemKey);
        let best = null;
        items.forEach((item, position) => {
            if (used.has(position) || !item.stem)
                return;
            const key = (0, text_6.normalizeStem)(item.stem);
            if (!key)
                return;
            if (key === target.stemKey) {
                best = { index: position, score: 1 };
                return;
            }
            const score = (0, hash_1.jaccard)(targetGrams, (0, hash_1.bigrams)(key));
            if (score >= STEM_MATCH_THRESHOLD && (!best || score > best.score)) {
                best = { index: position, score };
            }
        });
        return best;
    }
    function planStatusWithoutAnswer(target, skipAnswered) {
        if (!target.fillable)
            return { status: 'unsupported', note: '页面上没有找到可写入的控件' };
        if (skipAnswered && target.existingAnswer)
            return { status: 'skip-filled', note: '已有作答，按设置跳过' };
        return { status: 'missing', note: '题库里没有对应答案' };
    }
    /**
     * 把题库答案落到页面题目上，产出可预览、可校验的回填计划。
     *
     * 匹配优先级：qid → 题号（同题型）→ 题干相似度 → 顺序兜底。
     * 「顺序兜底」只在剩余题目数与剩余答案数完全一致时启用，否则宁可留空，
     * 也不要把答案错配到别的题上——错配比不填更难发现。
     */
    function buildPlans(targets, bank, options = {}) {
        const skipAnswered = options.skipAnswered ?? false;
        const used = new Set();
        const assigned = new Map();
        const assign = (targetIndex, answerIndex, strategy) => {
            used.add(answerIndex);
            assigned.set(targetIndex, { index: answerIndex, strategy });
        };
        // 第 1 轮：qid（最可靠，题库里带 qid 时直达）
        targets.forEach((target, targetIndex) => {
            const index = pickByQid(target, bank.items, used);
            if (index !== null)
                assign(targetIndex, index, 'qid');
        });
        // 第 2 轮：题号 + 题型
        targets.forEach((target, targetIndex) => {
            if (assigned.has(targetIndex))
                return;
            const index = pickByNumber(target, bank.items, used);
            if (index !== null)
                assign(targetIndex, index, 'number');
        });
        // 第 3 轮：题干相似度
        targets.forEach((target, targetIndex) => {
            if (assigned.has(targetIndex))
                return;
            const hit = pickByStem(target, bank.items, used);
            if (hit)
                assign(targetIndex, hit.index, 'stem');
        });
        // 第 4 轮：顺序兜底
        const remainingTargets = targets
            .map((target, index) => ({ target, index }))
            .filter(({ index }) => !assigned.has(index));
        const remainingAnswers = bank.items
            .map((item, index) => ({ item, index }))
            .filter(({ index }) => !used.has(index));
        const canPairByOrder = remainingTargets.length > 0 &&
            remainingTargets.length === remainingAnswers.length &&
            remainingAnswers.every(({ item }) => item.number === null && !item.stem);
        if (canPairByOrder) {
            remainingTargets.forEach(({ index: targetIndex }, order) => {
                const answer = remainingAnswers[order];
                if (answer)
                    assign(targetIndex, answer.index, 'order');
            });
        }
        return targets.map((target, targetIndex) => {
            const hit = assigned.get(targetIndex);
            if (!hit) {
                const status = planStatusWithoutAnswer(target, skipAnswered);
                return {
                    target,
                    answer: null,
                    strategy: 'none',
                    keys: [],
                    values: [],
                    text: '',
                    ...status,
                };
            }
            const answer = bank.items[hit.index];
            if (!answer) {
                const status = planStatusWithoutAnswer(target, skipAnswered);
                return { target, answer: null, strategy: 'none', keys: [], values: [], text: '', ...status };
            }
            if (skipAnswered && target.existingAnswer) {
                return {
                    target,
                    answer,
                    strategy: hit.strategy,
                    keys: [],
                    values: [],
                    text: '',
                    status: 'skip-filled',
                    note: '已有作答，按设置跳过',
                };
            }
            // 匹配到了答案，但页面上没有可写入的控件（只读的批阅视图、编辑器还没挂载等）。
            // 不提前拦下的话计划会标成 ready，执行时才逐题报「没找到编辑器」，看着像回填失败。
            if (!target.fillable) {
                return {
                    target,
                    answer,
                    strategy: hit.strategy,
                    keys: [],
                    values: [],
                    text: '',
                    status: 'unsupported',
                    note: '页面上没有找到可写入的控件',
                };
            }
            if (target.kind === 'blank') {
                const values = (0, normalize_2.splitBlankValues)(answer.answer, target.blanks.length);
                const filled = values.filter(Boolean).length;
                if (filled === 0) {
                    return {
                        target,
                        answer,
                        strategy: hit.strategy,
                        keys: [],
                        values: [],
                        text: '',
                        status: 'unsupported',
                        note: '答案是空文本',
                    };
                }
                const note = filled < target.blanks.length
                    ? `答案只覆盖 ${filled}/${target.blanks.length} 个空`
                    : `匹配方式：${hit.strategy}`;
                return {
                    target,
                    answer,
                    strategy: hit.strategy,
                    keys: [],
                    values,
                    text: '',
                    status: 'ready',
                    note,
                };
            }
            if (target.kind === 'essay') {
                return {
                    target,
                    answer,
                    strategy: hit.strategy,
                    keys: [],
                    values: [],
                    text: answer.answer,
                    status: answer.answer ? 'ready' : 'unsupported',
                    note: answer.answer ? `匹配方式：${hit.strategy}` : '简答答案为空白',
                };
            }
            const { keys, note } = (0, normalize_2.resolveChoiceKeys)(answer.answer, target.options, target.kind);
            if (keys.length === 0) {
                return {
                    target,
                    answer,
                    strategy: hit.strategy,
                    keys: [],
                    values: [],
                    text: '',
                    status: 'unsupported',
                    note: note || '答案无法换算成选项',
                };
            }
            return {
                target,
                answer,
                strategy: hit.strategy,
                keys,
                values: [],
                text: '',
                status: 'ready',
                note: note || `匹配方式：${hit.strategy}`,
            };
        });
    }
    function summarizePlans(plans) {
        const byStrategy = {
            qid: 0,
            number: 0,
            stem: 0,
            order: 0,
            none: 0,
        };
        let ready = 0;
        let missing = 0;
        let unsupported = 0;
        let skipFilled = 0;
        for (const plan of plans) {
            byStrategy[plan.strategy] += 1;
            if (plan.status === 'ready')
                ready += 1;
            else if (plan.status === 'missing')
                missing += 1;
            else if (plan.status === 'unsupported')
                unsupported += 1;
            else
                skipFilled += 1;
        }
        return { total: plans.length, ready, missing, unsupported, skipFilled, byStrategy };
    }
});
define("answers/prompt", ["require", "exports", "domain/types"], function (require, exports, types_2) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.OUTPUT_CONTRACT = void 0;
    exports.toPromptQuestion = toPromptQuestion;
    exports.formatQuestionsForPrompt = formatQuestionsForPrompt;
    exports.buildAiPrompt = buildAiPrompt;
    exports.buildClipboardPrompt = buildClipboardPrompt;
    exports.chunkTargets = chunkTargets;
    exports.OUTPUT_CONTRACT = [
        '只输出一个 JSON 数组，不要输出任何解释、Markdown 代码块或多余文字。',
        '数组每一项形如：{"number": 1, "type": "单选", "answer": "B"}',
        'number 必须与题目编号一致；type 取「单选/多选/判断/填空/简答」。',
        '单选题 answer 写一个字母，如 "B"。',
        '多选题 answer 写连写字母，如 "AC"。',
        '判断题 answer 写「对」或「错」。',
        '填空题按空的顺序作答，多个空用「｜」分隔，如 "静态链表｜游标"。',
        '简答题给出可直接提交的答案要点，不要用 Markdown。',
        '无法确定答案时该题 answer 留空字符串，不要编造。',
    ].join('\n');
    function toPromptQuestion(target) {
        return {
            number: target.number,
            type: types_2.QUESTION_KIND_LABELS[target.kind],
            stem: target.stem,
            options: target.options.map((option) => ({ key: option.key, text: option.text })),
        };
    }
    /** 把页面题目整理成「发给模型」的纯文本题目清单 */
    function formatQuestionsForPrompt(targets) {
        return targets
            .map((target) => {
            const lines = [];
            const number = target.number === null ? '?' : String(target.number);
            lines.push(`${number}. [${types_2.QUESTION_KIND_LABELS[target.kind]}] ${target.stem}`);
            for (const option of target.options) {
                lines.push(`${option.key}. ${option.text}`);
            }
            return lines.join('\n');
        })
            .join('\n\n');
    }
    function buildAiPrompt(targets) {
        return [
            '你是一名严谨的课程答题助手。下面是一份学习通课程测验的题目，请作答。',
            '',
            '【输出要求】',
            exports.OUTPUT_CONTRACT,
            '',
            '【题目】',
            formatQuestionsForPrompt(targets),
        ].join('\n');
    }
    /** 以「复制到剪贴板」方式喂给任意网页版大模型时用的提示词（含题量与提醒） */
    function buildClipboardPrompt(targets) {
        return [
            buildAiPrompt(targets),
            '',
            `共 ${targets.length} 道题，请确保 JSON 数组长度也是 ${targets.length}。`,
        ].join('\n');
    }
    /** AI 直连按批发送，避免单次请求过长导致截断 */
    function chunkTargets(targets, size) {
        const batchSize = Math.max(1, Math.floor(size));
        const chunks = [];
        for (let index = 0; index < targets.length; index += batchSize) {
            chunks.push(targets.slice(index, index + batchSize));
        }
        return chunks;
    }
});
define("infrastructure/http", ["require", "exports"], function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.requestText = requestText;
    /**
     * 统一的 HTTP 出口。
     *
     * 学习通页面里直接 `fetch` 第三方大模型接口会被 CORS 拦下（多数模型服务不返回
     * Access-Control-Allow-Origin），因此优先走 `GM_xmlhttpRequest`，它不受同源策略限制；
     * 没有该 API 时退回 fetch，并把「可能是跨域」写进错误信息，避免用户以为是 Key 错了。
     */
    function requestText(request) {
        const { url, method = 'POST', headers = {}, body, timeoutMs = 120000 } = request;
        return new Promise((resolve, reject) => {
            if (typeof GM_xmlhttpRequest === 'function') {
                try {
                    GM_xmlhttpRequest({
                        method,
                        url,
                        headers,
                        data: body,
                        timeout: timeoutMs,
                        onload: (response) => resolve({ status: response.status, text: response.responseText ?? '' }),
                        onerror: (error) => reject(new Error(`网络请求失败：${error?.error ?? error?.message ?? '未知错误'}`)),
                        ontimeout: () => reject(new Error('请求超时，请检查网络或接口地址')),
                        onabort: () => reject(new Error('请求已取消')),
                    });
                    return;
                }
                catch (error) {
                    reject(error instanceof Error ? error : new Error('发起请求失败'));
                    return;
                }
            }
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            fetch(url, { method, headers, body, signal: controller.signal })
                .then(async (response) => {
                resolve({ status: response.status, text: await response.text() });
            })
                .catch((error) => {
                const message = error instanceof Error ? error.message : String(error);
                reject(new Error(`浏览器直连失败（可能是跨域限制）：${message}`));
            })
                .finally(() => clearTimeout(timer));
        });
    }
});
define("ai/hosts", ["require", "exports"], function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.AI_ALLOWED_HOSTS = void 0;
    exports.checkAiEndpoint = checkAiEndpoint;
    /**
     * AI 直连允许访问的域名白名单。
     *
     * 这份列表必须与 `src/userscript.meta.txt` 里的 `@connect` 逐条一致
     * （`tests/ai-hosts.test.cjs` 会比对，改一处忘了另一处测试就会红）。
     *
     * 为什么要两道锁：
     * - `@connect` 是给用户脚本管理器看的，脚本猫对未声明的域名会弹确认、Tampermonkey 直接拒绝；
     * - 但用户可以把接口地址填成任意域名，如果代码不校验，`@connect` 写得再窄也只是「提示」。
     *   所以发送前再按这份名单拦一次，保证「只往声明的域名发数据」是可验证的事实。
     *
     * 需要接自建网关/小众服务时：往 `userscript.meta.txt` 加一条 `@connect <host>`，
     * 再往这里加同一个 host，重新构建即可。
     */
    exports.AI_ALLOWED_HOSTS = [
        'api.deepseek.com',
        'api.openai.com',
        'api.moonshot.cn',
        'dashscope.aliyuncs.com',
        'open.bigmodel.cn',
        'api.siliconflow.cn',
        'api.groq.com',
        'api.mistral.ai',
        'generativelanguage.googleapis.com',
        // 本机跑的 Ollama / LM Studio 之类，不出网
        'localhost',
        '127.0.0.1',
    ];
    /** 名单里允许用 http 的主机：仅本机回环，避免明文把 Key 和题目发出去 */
    const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1']);
    /**
     * 校验用户填的接口地址是否允许请求。
     *
     * 纯函数、不发请求，方便单测，也方便在发送前一刻再拦一次
     * （用户可能在计划生成后才改设置）。
     */
    function checkAiEndpoint(endpoint) {
        const raw = endpoint.trim();
        if (!raw)
            return { ok: false, host: '', reason: '还没有填写接口地址' };
        let url;
        try {
            url = new URL(raw);
        }
        catch {
            return { ok: false, host: '', reason: '接口地址不是合法的 URL（需要以 https:// 开头）' };
        }
        const host = url.hostname.toLowerCase().replace(/^\[|\]$/gu, '');
        const isLoopback = LOOPBACK_HOSTS.has(host);
        if (url.protocol !== 'https:' && !(isLoopback && url.protocol === 'http:')) {
            return {
                ok: false,
                host,
                reason: `只允许 https 接口；本机回环地址（localhost / 127.0.0.1）可用 http。当前是 ${url.protocol}`,
            };
        }
        if (!exports.AI_ALLOWED_HOSTS.includes(host)) {
            return {
                ok: false,
                host,
                // 完整域名清单放在 README 和输入的 title 里：错误提示要能一眼读完，不该刷屏
                reason: `${host} 不在白名单内，脚本不会向它发送题目。完整名单见 README「数据流向与网络权限」；如确需该服务，请在脚本头加一条 @connect ${host}，并在源码白名单里同步后重新构建`,
            };
        }
        return { ok: true, host };
    }
});
define("ai/client", ["require", "exports", "answers/prompt", "answers/parse", "infrastructure/http", "ai/hosts"], function (require, exports, prompt_1, parse_1, http_1, hosts_1) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.extractJsonBlock = extractJsonBlock;
    exports.fetchAiAnswers = fetchAiAnswers;
    const SYSTEM_PROMPT = '你是严谨的课程答题助手。你只输出符合要求的 JSON 数组，不输出解释、寒暄或 Markdown 代码块。';
    /** 模型常把 JSON 包在 ```json 里或前后带说明，这里截出最外层的 JSON 块 */
    function extractJsonBlock(text) {
        const trimmed = text.trim();
        const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/iu);
        const candidate = fenced?.[1]?.trim() ?? trimmed;
        const startArray = candidate.indexOf('[');
        const startObject = candidate.indexOf('{');
        const start = startArray === -1 ? startObject : startObject === -1 ? startArray : Math.min(startArray, startObject);
        if (start === -1)
            return candidate;
        const isArray = candidate[start] === '[';
        const end = isArray ? candidate.lastIndexOf(']') : candidate.lastIndexOf('}');
        if (end <= start)
            return candidate;
        return candidate.slice(start, end + 1);
    }
    function mergeBanks(banks) {
        const items = [];
        const warnings = [];
        for (const bank of banks) {
            items.push(...bank.items);
            warnings.push(...bank.warnings);
        }
        return { title: '', items, warnings };
    }
    /**
     * 批量请求 OpenAI 兼容接口（DeepSeek / Kimi / 本地 Ollama 都可用）。
     *
     * 按批发送而不是一次全发：整卷几十道题一次请求很容易被截断，且一旦失败整批作废。
     * 逐批串行，任一失败只记错误、不中断后续批次。
     */
    async function fetchAiAnswers(config, targets, hooks = {}) {
        // 先确认目的地允许访问，再校验 Key：宁可停在本地，也不把第一道题发出去
        const endpoint = (0, hosts_1.checkAiEndpoint)(config.endpoint);
        if (!endpoint.ok)
            throw new Error(endpoint.reason ?? '接口地址不被允许');
        if (!config.apiKey.trim())
            throw new Error('还没有填写 API Key');
        const chunks = (0, prompt_1.chunkTargets)(targets, config.batchSize || 12);
        const banks = [];
        const errors = [];
        for (let index = 0; index < chunks.length; index += 1) {
            if (hooks.shouldStop?.())
                break;
            const chunk = chunks[index] ?? [];
            hooks.onProgress?.(`正在请求第 ${index + 1}/${chunks.length} 批（${chunk.length} 题）`);
            try {
                const response = await (0, http_1.requestText)({
                    url: config.endpoint,
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${config.apiKey.trim()}`,
                    },
                    body: JSON.stringify({
                        model: config.model.trim() || 'deepseek-chat',
                        temperature: 0.2,
                        stream: false,
                        messages: [
                            { role: 'system', content: SYSTEM_PROMPT },
                            { role: 'user', content: (0, prompt_1.buildAiPrompt)(chunk) },
                        ],
                    }),
                });
                if (response.status < 200 || response.status >= 300) {
                    errors.push(`第 ${index + 1} 批请求失败（HTTP ${response.status}）：${response.text.slice(0, 200)}`);
                    continue;
                }
                let content = '';
                try {
                    const parsed = JSON.parse(response.text);
                    content = parsed.choices?.[0]?.message?.content ?? '';
                    if (!content && parsed.error?.message) {
                        errors.push(`第 ${index + 1} 批接口报错：${parsed.error.message}`);
                        continue;
                    }
                }
                catch {
                    content = response.text;
                }
                const bank = (0, parse_1.parseAnswerText)(extractJsonBlock(content), { source: 'ai' });
                if (bank.items.length === 0) {
                    errors.push(`第 ${index + 1} 批没有解析出答案：${content.slice(0, 120)}`);
                    continue;
                }
                banks.push(bank);
            }
            catch (error) {
                errors.push(`第 ${index + 1} 批：${error.message}`);
            }
        }
        return { bank: mergeBanks(banks), errors };
    }
});
define("utils/frames", ["require", "exports"], function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.collectDocuments = collectDocuments;
    /**
     * 同源 iframe 文档遍历。
     *
     * 学习通的章节练习 / 章节测验是「学生学习页 → 知识卡片页 → 模块壳 → 答题页」四层
     * iframe 链，题目在最里层。面板只在最外层窗口挂一份，扫描 / 回填都要靠这里把能进得去
     * 的同源子文档逐层收集起来；跨域 iframe 读 contentDocument 会抛错，直接跳过。
     */
    const MAX_FRAME_DEPTH = 5;
    function collectDocuments(root = document, maxDepth = MAX_FRAME_DEPTH) {
        const out = [];
        const seen = new Set();
        const visit = (doc, depth) => {
            if (!doc || seen.has(doc) || depth > maxDepth)
                return;
            seen.add(doc);
            out.push(doc);
            let frames = [];
            try {
                frames = Array.from(doc.querySelectorAll('iframe'));
            }
            catch {
                return;
            }
            for (const frame of frames) {
                let child = null;
                try {
                    child = frame.contentDocument ?? null;
                }
                catch {
                    child = null;
                }
                visit(child, depth + 1);
            }
        };
        visit(root, 0);
        return out;
    }
});
/**
 * 页面运行时访问层。
 *
 * 油猴沙箱里 `window` 是页面的代理，但 `UE.getEditor` 这类由页面脚本挂到 window 上的
 * 全局对象，必须拿真窗口才稳（部分管理器会在代理里丢掉非标准属性）。所有跨到页面
 * 上下文的调用都收在这一个文件里，便于排查。
 */
define("infrastructure/env", ["require", "exports"], function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.pageWindow = pageWindow;
    exports.windowOf = windowOf;
    exports.getUEditor = getUEditor;
    exports.callPageFunction = callPageFunction;
    exports.hasPageFunction = hasPageFunction;
    function pageWindow() {
        try {
            if (typeof unsafeWindow !== 'undefined' && unsafeWindow) {
                return unsafeWindow;
            }
        }
        catch {
            // 未授权 unsafeWindow 时退回当前 window
        }
        return window;
    }
    /**
     * 节点所属文档的 window。
     *
     * 章节练习 / 测验的题目在嵌套 iframe 里，而 `UE`、`saveQuestion`、`saveWork` 这些
     * 页面函数挂在**内层 frame 自己的 window** 上。面板在最外层窗口运行，必须按题目节点
     * 的 ownerDocument 找到正确的 window，否则在顶层 window 上一律 undefined。
     */
    function windowOf(node) {
        try {
            const win = node?.ownerDocument?.defaultView;
            if (win)
                return win;
        }
        catch {
            // 跨域取不到时退回当前 window
        }
        return pageWindow();
    }
    /** 取 UEditor 实例；页面没装编辑器时返回 null */
    function getUEditor(id, node) {
        if (!id)
            return null;
        const win = (node ? windowOf(node) : pageWindow());
        try {
            return win.UE?.getEditor?.(id) ?? null;
        }
        catch {
            return null;
        }
    }
    /** 调用页面上的全局函数（addChoice / saveQuestion 等），失败返回 false；node 用来定位正确的 window */
    function callPageFunction(name, node, ...args) {
        const win = node ? windowOf(node) : pageWindow();
        const target = win[name];
        if (typeof target !== 'function')
            return false;
        try {
            target.apply(win, args);
            return true;
        }
        catch {
            return false;
        }
    }
    function hasPageFunction(name, node) {
        const win = node ? windowOf(node) : pageWindow();
        return typeof win[name] === 'function';
    }
});
define("extractors/controls", ["require", "exports", "utils/text", "utils/dom", "infrastructure/env"], function (require, exports, text_7, dom_3, env_1) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.readDataId = readDataId;
    exports.htmlToText = htmlToText;
    exports.readControlValue = readControlValue;
    exports.iframeEditableBody = iframeEditableBody;
    exports.readBlankSlots = readBlankSlots;
    exports.readEssaySlot = readEssaySlot;
    exports.readBlankAnswers = readBlankAnswers;
    exports.readEssayAnswer = readEssayAnswer;
    exports.writeEditorContent = writeEditorContent;
    const BLANK_HOLDER_SELECTOR = '.Answer, .sub_que_div, .mark_fill, .tiankong, [dataId], [dataid]';
    /** 从 id / name / dataId 里取学习通的空位编号（如 answerEditor8887247431 → 8887247431） */
    function readDataId(element) {
        const raw = [
            element.getAttribute('dataId'),
            element.getAttribute('dataid'),
            element.getAttribute('id'),
            element.getAttribute('name'),
        ]
            .filter(Boolean)
            .join(' ');
        return raw.match(/\d{4,}/u)?.[0] ?? '';
    }
    /** 富文本内容转纯文本（UEditor 的 getContent 返回 HTML） */
    function htmlToText(html) {
        return (0, text_7.normalizeInlineWhitespace)(html
            .replace(/<br\s*\/?>/giu, '\n')
            .replace(/<\/p>/giu, '\n')
            .replace(/<[^>]+>/gu, '')
            .replace(/&nbsp;/giu, ' ')
            .replace(/&lt;/giu, '<')
            .replace(/&gt;/giu, '>')
            .replace(/&quot;/giu, '"')
            .replace(/&#39;|&apos;/giu, "'")
            .replace(/&amp;/giu, '&'));
    }
    /** 读某个作答控件的当前值（用于「跳过已答」与回填校验） */
    function readControlValue(control) {
        if (!control)
            return '';
        // 跨 iframe 的节点 instanceof 会失败：按能力判断（input / textarea 才有 string value）
        const value = control.value;
        if (typeof value === 'string')
            return (0, text_7.normalizeInlineWhitespace)(value);
        return (0, text_7.normalizeInlineWhitespace)(control.innerText ?? control.textContent ?? '');
    }
    function textToEditorHtml(text) {
        return text
            .replace(/&/gu, '&amp;')
            .replace(/</gu, '&lt;')
            .replace(/>/gu, '&gt;')
            .replace(/\n/gu, '<br>');
    }
    /**
     * 编辑器 iframe 里真正可编辑的 body（`<body class="view" contenteditable="true">`）。
     *
     * UEditor 的实际输入区在 iframe 文档里，同源 about:blank，可直接写 DOM。实验题这类
     * 作业页只有它才拿得到内容——`UE.getEditor` 不一定能从脚本沙箱里摸到，所以优先走这里。
     * 跨域 iframe 取 contentDocument 会抛异常，按「没有」处理。
     */
    function iframeEditableBody(host) {
        if (!host)
            return null;
        const container = editorContainer(host);
        if (!container)
            return null;
        const frame = container.matches('iframe')
            ? container
            : container.querySelector('iframe');
        if (!frame)
            return null;
        try {
            const body = frame.contentDocument?.body ?? null;
            if (!body)
                return null;
            const editable = body.isContentEditable || body.getAttribute('contenteditable') === 'true';
            return editable ? body : null;
        }
        catch {
            return null;
        }
    }
    function readEditorContent(editorId, host) {
        const body = iframeEditableBody(host);
        if (body)
            return htmlToText(body.innerHTML ?? '');
        if (!editorId)
            return '';
        const editor = (0, env_1.getUEditor)(editorId, host);
        if (!editor?.getContent)
            return '';
        try {
            return htmlToText(editor.getContent() ?? '');
        }
        catch {
            return '';
        }
    }
    /**
     * 读取填空题的每个空位。
     *
     * 三条路径覆盖已知版本：
     * A. 考试页：每个空一个 UEditor（`textarea#answerEditor<dataId>` + `[dataId]` 容器）
     * B. 作业页：若干 `<input type="text">`，顺序即空序
     * C. 兜底：块内 contenteditable
     *
     * 每个空都带着 `holder`，回填后靠它在**本空范围内**找「保存」按钮——试卷页的保存
     * 是按空提交的（saveQuestion(qid, dataId)），整题一起点会漏存。
     */
    function readBlankSlots(container) {
        const slots = [];
        const editorTextareas = (0, dom_3.queryAll)(container, 'textarea[name^="answerEditor"], textarea[id^="answerEditor"], textarea[name^="answerEditor"]');
        editorTextareas.forEach((textarea, index) => {
            const editorId = textarea.id || textarea.name;
            const holder = textarea.closest(BLANK_HOLDER_SELECTOR) ?? textarea.parentElement;
            slots.push({
                index: index + 1,
                holder,
                input: textarea,
                editable: null,
                editorId,
                dataId: readDataId(textarea),
            });
        });
        if (slots.length > 0)
            return slots;
        const inputs = (0, dom_3.queryAll)(container, 'input[type="text"], input.tk, .mark_fill input')
            .filter((input) => !(0, dom_3.isHidden)(input) && !input.disabled && input.type !== 'hidden');
        inputs.forEach((input, index) => {
            const holder = input.closest(BLANK_HOLDER_SELECTOR) ?? input.parentElement;
            slots.push({
                index: index + 1,
                holder,
                input,
                editable: null,
                editorId: '',
                dataId: readDataId(input),
            });
        });
        if (slots.length > 0)
            return slots;
        const editables = (0, dom_3.queryAll)(container, '[contenteditable="true"]').filter((element) => !(0, dom_3.isHidden)(element));
        editables.forEach((editable, index) => {
            slots.push({
                index: index + 1,
                holder: editable.closest(BLANK_HOLDER_SELECTOR) ?? editable.parentElement,
                input: null,
                editable,
                editorId: '',
                dataId: readDataId(editable),
            });
        });
        return slots;
    }
    /** 读取简答题的编辑器（UEditor 优先，其次 textarea / contenteditable） */
    function readEssaySlot(container) {
        const textareas = (0, dom_3.queryAll)(container, 'textarea[name^="answerEditor"], textarea[id^="answerEditor"], textarea');
        const textarea = textareas.find((element) => !(0, dom_3.isHidden)(element));
        if (textarea) {
            return {
                holder: textarea.closest(BLANK_HOLDER_SELECTOR) ?? textarea.parentElement,
                textarea,
                editable: null,
                editorId: textarea.id || textarea.name,
                dataId: readDataId(textarea),
            };
        }
        // 实验题 / 简答题（作业页）：真正的编辑器是 UEditor 的 iframe（body 是 contenteditable），
        // 原型 textarea#answer<qid> 被设成 display:none 只用来提交同步。它本身不是可写控件，
        // 必须背后真有编辑器才算可填，否则会写出「写进了隐藏域、页面没变」的假成功。
        // 先看 iframe 能不能直接写；拿不到再退回 UE 实例（某些页面 iframe 跨域/尚未建好）。
        const editorBacked = textareas.find((element) => {
            const id = element.id || element.name;
            if (id === '' || editorContainer(element) === null)
                return false;
            return iframeEditableBody(element) !== null || (0, env_1.getUEditor)(id, element) !== null;
        });
        if (editorBacked) {
            return {
                holder: editorBacked.closest(BLANK_HOLDER_SELECTOR) ?? editorBacked.parentElement,
                textarea: editorBacked,
                editable: null,
                editorId: editorBacked.id || editorBacked.name,
                dataId: readDataId(editorBacked),
            };
        }
        const editable = (0, dom_3.queryAll)(container, '[contenteditable="true"]').find((element) => !(0, dom_3.isHidden)(element));
        if (editable) {
            return {
                holder: editable.closest(BLANK_HOLDER_SELECTOR) ?? editable.parentElement,
                textarea: null,
                editable,
                editorId: '',
                dataId: readDataId(editable),
            };
        }
        return null;
    }
    /**
     * 隐藏 textarea 旁边的 UEditor 容器（`div.edui-editor`）。
     *
     * UEditor 把编辑器插在原型 textarea 的前面（通常还包一层 `.edui-default`），
     * 用它来确认「这个隐藏域不是普通 textarea，而是被编辑器接管的」。只查 DOM 不碰
     * `UE.getEditor`：那个函数在实例不存在时会**新建**一个编辑器，扫描阶段不能这么干。
     */
    function editorContainer(host) {
        let node = host.previousElementSibling;
        for (let step = 0; node && step < 2; step += 1) {
            if (node.matches('.edui-editor') || node.querySelector('.edui-editor'))
                return node;
            node = node.previousElementSibling;
        }
        const parent = host.parentElement;
        if (!parent)
            return null;
        const editors = (0, dom_3.queryAll)(parent, '.edui-editor').filter((editor) => !editor.contains(host));
        // 同一容器里挂了多个编辑器时认不出哪个属于这个 textarea，宁可当作没有
        return editors.length === 1 ? (editors[0] ?? null) : null;
    }
    function readBlankAnswers(slots) {
        return slots
            .map((slot) => {
            const fromEditor = readEditorContent(slot.editorId, slot.input);
            if (fromEditor)
                return fromEditor;
            return readControlValue(slot.input ?? slot.editable);
        })
            .filter(Boolean)
            .join('｜');
    }
    function readEssayAnswer(slot) {
        if (!slot)
            return '';
        const fromEditor = readEditorContent(slot.editorId, slot.textarea);
        if (fromEditor)
            return fromEditor;
        return readControlValue(slot.textarea ?? slot.editable);
    }
    /**
     * 写入编辑器：优先直接写 iframe 里的 contenteditable body（实验题作业页唯一拿得到的入口），
     * 拿不到再退回 UEditor 实例的 setContent。
     */
    function writeEditorContent(editorId, text, host) {
        const html = textToEditorHtml(text);
        const body = iframeEditableBody(host);
        if (body) {
            try {
                body.focus?.();
                body.innerHTML = html;
                // 直接改 DOM 不会触发 UEditor 绑在 iframe body 上的监听（字数统计、脏标记），补上事件；
                // 保存时页面 sync() 会从这个 body 取内容写回隐藏 textarea。
                for (const type of ['input', 'keyup']) {
                    body.dispatchEvent(new Event(type, { bubbles: true }));
                }
                return true;
            }
            catch {
                return false;
            }
        }
        const editor = (0, env_1.getUEditor)(editorId, host);
        if (!editor?.setContent)
            return false;
        try {
            editor.setContent(html);
            editor.fireEvent?.('contentChange');
            return true;
        }
        catch {
            return false;
        }
    }
});
define("extractors/stem", ["require", "exports", "utils/text", "utils/dom", "extractors/cxsecret-decoder"], function (require, exports, text_8, dom_4, cxsecret_decoder_2) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.textOf = void 0;
    exports.readStem = readStem;
    exports.stemPreview = stemPreview;
    Object.defineProperty(exports, "textOf", { enumerable: true, get: function () { return dom_4.textOf; } });
    /** 题型标记：题干与「【单选题】」通常同处一个容器，是最稳定的结构特征 */
    const TYPE_MARKER_SELECTOR = '.newZy_TItle, .colorShallow, [class*="ztType"], [class*="TestType"]';
    /** 题干容器候选（当前版本 → 历史版本） */
    const STEM_SELECTORS = [
        '.fontLabel',
        '.Zy_TItle',
        '.mark_name',
        '.question-title',
        '.questionStem',
        '.question-content',
        '.qtContent',
    ];
    /** 需要从题干里剔除的非题干节点 */
    const EXCLUDE_SELECTOR = [
        'script',
        'style',
        'ul',
        'ol',
        'select',
        'textarea',
        '.num_option',
        '.num_option_dx',
        '.mark_answer',
        '.newZy_TItle',
        '.colorShallow',
        '.newAnswerBx',
        '.marking_dui',
        '.marking_cuo',
        '.marking_bandui',
        '[class*="TestType"]',
        '[class*="ztType"]',
    ].join(',');
    const BARE_INDEX = /^\s*\d{1,3}\s*$/u;
    function hasStemContent(element) {
        if (element.querySelector('img') !== null)
            return true;
        return Boolean((element.textContent ?? '').replace(/\u00a0/g, ' ').trim());
    }
    /** 克隆题干容器并剔除题号、题型标记、选项列表，图片保留为可读占位 */
    function prune(element) {
        const clone = element.cloneNode(true);
        clone.querySelectorAll(EXCLUDE_SELECTOR).forEach((node) => node.parentNode?.removeChild(node));
        // 纯数字的序号节点（<i class="fl">1</i>）不是题干内容
        clone.querySelectorAll('i, em, .fl, [class*="index"], [class*="number"]').forEach((node) => {
            if (BARE_INDEX.test(node.textContent ?? ''))
                node.parentNode?.removeChild(node);
        });
        clone.querySelectorAll('img').forEach((image) => {
            const replacement = clone.ownerDocument?.createTextNode('【图片】');
            if (replacement)
                image.parentNode?.replaceChild(replacement, image);
        });
        return (0, text_8.normalizeInlineWhitespace)(clone.textContent ?? '');
    }
    /** 去掉题干开头可能残留的题号与题型前缀 */
    function stripStemPrefix(text) {
        return text
            .replace(/^\s*\d{1,3}\s*[.、．)）]\s*/u, '')
            .replace(/^\s*【[^】]{0,14}】/u, '')
            .replace(/^\s*[(（]\s*(?:单选题|多选题|判断题|填空题|简答题|单项选择题|多项选择题)[^)）]*[)）]\s*/u, '')
            .trim();
    }
    /**
     * 分层定位题干：
     * 1. 题型标记的父元素（`【单选题】` 与题干同级）
     * 2. 已知题干类名（`.fontLabel` → `.Zy_TItle` → `.mark_name` …）
     * 3. 整个题目容器剔除选项后的剩余文本
     *
     * 每一步读到的文本都会按 `font-cxsecret` 作用域解码，避免把「中悢共产党」这类
     * 混淆字原样喂给 AI。
     */
    function readStem(container) {
        const marker = container.querySelector(TYPE_MARKER_SELECTOR);
        const markerParent = marker?.parentElement ?? null;
        const holders = [];
        if (markerParent && container.contains(markerParent))
            holders.push(markerParent);
        for (const selector of STEM_SELECTORS) {
            const element = container.querySelector(selector);
            if (element && !holders.includes(element))
                holders.push(element);
        }
        holders.push(container);
        for (const holder of holders) {
            if (!hasStemContent(holder))
                continue;
            const raw = prune(holder);
            const text = stripStemPrefix((0, cxsecret_decoder_2.decodeCxSecretText)(raw, holder));
            if (text)
                return { text, holder };
        }
        return { text: '', holder: null };
    }
    /** 供面板展示的题干短摘要 */
    function stemPreview(text, max = 60) {
        return text.length <= max ? text : `${text.slice(0, max)}…`;
    }
});
define("extractors/scan", ["require", "exports", "domain/types", "utils/text", "utils/dom", "utils/frames", "extractors/controls", "extractors/kind", "extractors/options", "extractors/stem"], function (require, exports, types_3, text_9, dom_5, frames_1, controls_1, kind_2, options_2, stem_1) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.collectContainers = collectContainers;
    exports.resolveQid = resolveQid;
    exports.readPageTitle = readPageTitle;
    exports.detectPageKind = detectPageKind;
    exports.scanQuestions = scanQuestions;
    exports.hasQuestionContainers = hasQuestionContainers;
    exports.scanAllFrames = scanAllFrames;
    exports.hasQuestionContainersAnywhere = hasQuestionContainersAnywhere;
    exports.isStudyShell = isStudyShell;
    /** 题目容器候选，前面的优先（`.singleQuesId` 是学习通最外层、最完整的单题包裹） */
    const CONTAINER_SELECTORS = ['.singleQuesId', '.questionLi', '.TiMu.newTiMu', '.TiMu'];
    const TITLE_SELECTORS = [
        '.mark_title',
        '.newTestTitle',
        '.TestTitle_name',
        '.testTitle',
        '.courseName',
        '.chapterText',
        '#prev_title',
        '.prev_title',
        'h1',
    ];
    /**
     * 收集所有题目容器。
     *
     * 同一道题往往命中多个选择器（`.singleQuesId` 里套着 `.TiMu`），这里按优先级贪心：
     * 已被收录元素**包含**的候选跳过；**包含**已收录元素的候选同样跳过。
     *
     * 后者是必须的：试卷页最外层的 `<div class="FullfanyaMarking TiMu">` 也带 TiMu
     * 类名，若把它当成「一道题」，第一题的选项就会变成全卷所有选项。
     */
    function collectContainers(root) {
        const accepted = [];
        for (const selector of CONTAINER_SELECTORS) {
            for (const element of (0, dom_5.queryAll)(root, selector)) {
                if (accepted.some((item) => item === element || item.contains(element)))
                    continue;
                if (accepted.some((item) => element.contains(item)))
                    continue;
                accepted.push(element);
            }
        }
        return accepted;
    }
    function resolveQid(container) {
        const hiddenQuestionId = container.querySelector('input[name="questionId"]')?.value ?? '';
        const candidates = [
            hiddenQuestionId,
            container.getAttribute('data'),
            container.getAttribute('qid'),
            container.getAttribute('id'),
            container.querySelector('[qid]')?.getAttribute('qid') ?? '',
            container.querySelector('input[id^="answer"]')?.getAttribute('id') ?? '',
        ];
        for (const candidate of candidates) {
            const id = (0, dom_5.extractNumericId)(candidate);
            if (id)
                return id;
        }
        return '';
    }
    /** 读取当前已选中的选项字母（不依赖隐藏域，兼容 review 视图） */
    function readSelectedKeys(options) {
        const keys = [];
        for (const option of options) {
            const element = option.element;
            const marked = element.querySelector('.check_answer, .check_answer_dx') !== null ||
                element.classList.contains('check_answer') ||
                element.classList.contains('check_answer_dx') ||
                element.getAttribute('aria-checked') === 'true';
            const checked = element.querySelector('input:checked') !== null;
            if (marked || checked)
                keys.push(option.key);
        }
        return keys.sort();
    }
    function readExistingAnswer(container, qid, kind, options) {
        if (kind === 'single' || kind === 'multiple' || kind === 'judge') {
            // 先看界面选中态：新版页面的隐藏域写的是被打乱的 data 混淆码，不是界面字母；
            // 两者对不上时以界面选中的选项字母为准。识别不到选中态才退回隐藏域。
            const selected = readSelectedKeys(options).join('');
            if (selected)
                return selected;
            const hidden = container.querySelector(qid ? `#answer${qid}, input[name="answer${qid}"]` : 'input[id^="answer"]');
            return (0, text_9.normalizeInlineWhitespace)(hidden?.value ?? '');
        }
        if (kind === 'blank')
            return (0, controls_1.readBlankAnswers)((0, controls_1.readBlankSlots)(container));
        return (0, controls_1.readEssayAnswer)((0, controls_1.readEssaySlot)(container));
    }
    /** 页面自己绑定的作答函数：出现任意一个，说明选项是可点的 */
    const CLICKABLE_HANDLERS = ['addChoice', 'addMultipleChoice', 'saveSingleSelect', 'clickSaveMultiSelect'];
    /**
     * 选项是否真的能作答。
     *
     * 已批阅 / 预览视图也会渲染出选项（`.mark_letter li`），但没有 onclick、没有隐藏
     * 答案域、也没有 radio/checkbox，点上去毫无作用。如果不区分，面板会在这种页面上
     * 显示「全部可回填」，用户点完才发现白忙一场。
     */
    function isChoiceInteractive(container, options, qid) {
        const clickable = options.some((option) => {
            const code = option.element.getAttribute('onclick') ?? '';
            if (CLICKABLE_HANDLERS.some((name) => code.includes(name)))
                return true;
            return option.element.querySelector('input[type="radio"], input[type="checkbox"]') !== null;
        });
        if (clickable)
            return true;
        if (!qid)
            return false;
        return container.querySelector(`#answer${qid}, input[name="answer${qid}"]`) !== null;
    }
    function buildTarget(container, index) {
        const qid = resolveQid(container);
        const { kind, label } = (0, kind_2.resolveKind)(container, qid);
        const stem = (0, stem_1.readStem)(container);
        if (!stem.text && kind !== 'blank' && kind !== 'essay')
            return null;
        // 题型来自「兜底推断」时，题干里的标注在上面已经参与判定，这里只负责展示标签
        const kindLabel = types_3.QUESTION_KIND_LABELS[kind];
        const options = kind === 'single' || kind === 'multiple' || kind === 'judge'
            ? (0, options_2.readOptions)(container).options
            : [];
        const blanks = kind === 'blank' ? (0, controls_1.readBlankSlots)(container) : [];
        const essay = kind === 'essay' ? (0, controls_1.readEssaySlot)(container) : null;
        const fillable = kind === 'blank'
            ? blanks.length > 0
            : kind === 'essay'
                ? essay !== null
                : options.length > 0 && isChoiceInteractive(container, options, qid);
        return {
            id: qid || `q${index + 1}`,
            qid,
            number: (0, kind_2.parseNumberFromTitle)(container),
            kind,
            kindLabel: label ? `${kindLabel} · ${(0, text_9.normalizeInlineWhitespace)(label).slice(0, 16)}` : kindLabel,
            stem: stem.text,
            stemKey: (0, text_9.normalizeStem)(stem.text),
            options,
            blanks,
            essay,
            container: container,
            existingAnswer: readExistingAnswer(container, qid, kind, options),
            fillable,
        };
    }
    function readPageTitle(root) {
        for (const selector of TITLE_SELECTORS) {
            const value = (0, text_9.normalizeInlineWhitespace)((0, dom_5.textOf)(root.querySelector(selector)));
            if (value)
                return value.replace(/[-_|]\s*学习通.*$/u, '').trim();
        }
        return (0, text_9.normalizeInlineWhitespace)(root.title ?? '').replace(/[-_|]\s*学习通.*$/u, '').trim();
    }
    function detectPageKind() {
        try {
            const path = window.location.pathname;
            if (/\/exam\//u.test(path) || document.querySelector('#fanyaMarking, .marking_content'))
                return 'exam';
            if (/\/work\//u.test(path) || document.querySelector('#ZyBottom'))
                return 'work';
        }
        catch {
            // 跨域访问 location 失败时按未知处理
        }
        return 'unknown';
    }
    /** 扫描当前文档里的所有题目（只认真正可作答的容器） */
    function scanQuestions(root = document) {
        const containers = collectContainers(root).filter((container) => !(0, dom_5.isHidden)(container));
        const targets = [];
        containers.forEach((container, index) => {
            const target = buildTarget(container, index);
            if (target)
                targets.push(target);
        });
        return { targets, title: readPageTitle(root), pageKind: detectPageKind() };
    }
    /** 页面里是否有可作答的题目（决定是否挂载面板） */
    function hasQuestionContainers(root = document) {
        return collectContainers(root).some((container) => !(0, dom_5.isHidden)(container));
    }
    /**
     * 跨同源 iframe 扫描。
     *
     * 章节练习 / 章节测验的题目在 3~4 层嵌套 iframe 的答题页里，面板挂在最外层窗口，
     * 所以要把所有能访问的同源文档扫一遍再合并。外层文档若有章节标题（`#prev_title` /
     * `.prev_title`）优先采用，否则用题目所在文档的标题。
     */
    function scanAllFrames(root = document) {
        const targets = [];
        let frame = null;
        let pageKind = 'unknown';
        for (const doc of (0, frames_1.collectDocuments)(root)) {
            const result = scanQuestions(doc);
            if (result.targets.length === 0)
                continue;
            if (frame === null) {
                frame = doc;
                pageKind = result.pageKind;
            }
            targets.push(...result.targets);
        }
        const outerTitle = readPageTitle(root);
        const title = outerTitle || (frame ? readPageTitle(frame) : '');
        return { targets, title, pageKind, frame };
    }
    /** 任意可访问的同源文档里是否有题目容器 */
    function hasQuestionContainersAnywhere(root = document) {
        return (0, frames_1.collectDocuments)(root).some((doc) => hasQuestionContainers(doc));
    }
    /**
     * 是否学习通的学生学习页 / 知识卡片页：章节树或任务卡栏存在。
     * 这类页面默认停在「视频」卡时没有任何题目 DOM，但面板仍应给出入口（点开后自动切任务卡）。
     */
    function isStudyShell(root = document) {
        return (0, frames_1.collectDocuments)(root).some((doc) => doc.querySelector('#coursetree, #prev_tab, .prev_list') !== null);
    }
});
define("extractors/task-tabs", ["require", "exports", "utils/frames", "utils/text"], function (require, exports, frames_2, text_10) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.findQuestionTab = findQuestionTab;
    exports.isQuestionTabActive = isQuestionTabActive;
    exports.activateQuestionTab = activateQuestionTab;
    /**
     * 学习通知识卡片页的「任务卡」切换栏（视频 / 章节测验 / 章节练习 / 作业 / 考试 …）。
     *
     * 来源：同作者 Chaoxing-Work-Export 项目的 task-tab-locator 实测结论 —— 任务卡内容是
     * **懒加载**的：没被激活的卡，其内部 iframe 的真实地址只存在 `_src` 属性上，点击该卡
     * 触发页面自己的 `changeDisplayContent()` 后才会写回 `src` 并把答题页加载出来。
     * 所以章节练习 / 测验页停在「视频」卡时，整个页面没有任何题目 DOM，回填面板必须先把
     * 题目类任务卡点开，才能等到答题 iframe 出现。
     */
    const TAB_BAR_SELECTORS = ['#prev_tab', '.prev_list', '.prev_ul'];
    const TAB_ITEM_SELECTORS = ['li[role="option"]', '.prev_ul li', 'li'];
    /** 承载题目的任务卡关键词（章节测验 / 作业 / 考试 / 章节练习 …） */
    const QUESTION_TAB_PATTERN = /测验|作业|考试|练习|测试|自测/u;
    const ACTIVE_CLASSES = ['active', 'on', 'cur', 'current', 'selected'];
    function tabTitle(element) {
        const candidates = [
            element.getAttribute('title'),
            element.querySelector('.spanText')?.textContent,
            // 真实结构是 <span class="num">2</span><span class="spanText">章节测验</span>，兜底去序号
            (element.textContent ?? '').replace(/^\d+\s*/u, ''),
        ];
        for (const candidate of candidates) {
            const title = (0, text_10.normalizeInlineWhitespace)(candidate ?? '');
            if (title)
                return title;
        }
        return '';
    }
    function isActiveTab(element) {
        if (element.getAttribute('aria-current') === 'true')
            return true;
        if (element.getAttribute('aria-selected') === 'true')
            return true;
        if (ACTIVE_CLASSES.some((className) => element.classList.contains(className)))
            return true;
        return Boolean(element.closest(ACTIVE_CLASSES.map((className) => `.${className}`).join(',')));
    }
    /** 任务卡栏可能在顶层文档，也可能在同源 iframe 里，逐层找先命中的文档 */
    function tabBarDocument(root) {
        for (const doc of (0, frames_2.collectDocuments)(root)) {
            if (TAB_BAR_SELECTORS.some((selector) => doc.querySelector(selector) !== null))
                return doc;
        }
        return null;
    }
    function tabElements(root) {
        const doc = tabBarDocument(root);
        if (!doc)
            return [];
        for (const barSelector of TAB_BAR_SELECTORS) {
            const bar = doc.querySelector(barSelector);
            if (!bar)
                continue;
            for (const itemSelector of TAB_ITEM_SELECTORS) {
                const items = Array.from(bar.querySelectorAll(itemSelector)).filter((element) => tabTitle(element).length > 0);
                if (items.length > 0)
                    return items;
            }
        }
        return [];
    }
    function findQuestionTab(root = document) {
        return tabElements(root).find((element) => QUESTION_TAB_PATTERN.test(tabTitle(element))) ?? null;
    }
    function isQuestionTabActive(root = document) {
        const tab = findQuestionTab(root);
        return tab ? isActiveTab(tab) : false;
    }
    /**
     * 确保题目类任务卡处于激活状态。
     *
     * 已激活返回 active；本次真的点了返回 switched；页面上没有任务卡栏或没有题目卡返回 missing。
     * 点击方式与页面自身一致（mousedown / mouseup / click），触发挂在 li 上的 changeDisplayContent()。
     */
    function activateQuestionTab(root = document) {
        const tab = findQuestionTab(root);
        if (!tab)
            return 'missing';
        if (isActiveTab(tab))
            return 'active';
        try {
            tab.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        }
        catch {
            // 部分容器不支持 scrollIntoView 参数，忽略
        }
        try {
            for (const type of ['mousedown', 'mouseup']) {
                const event = typeof MouseEvent === 'function'
                    ? new MouseEvent(type, { bubbles: true, cancelable: true })
                    : new Event(type, { bubbles: true, cancelable: true });
                tab.dispatchEvent(event);
            }
            tab.click();
            return 'switched';
        }
        catch {
            return 'missing';
        }
    }
});
define("extractors/review", ["require", "exports", "domain/types", "answers/export", "utils/text", "utils/dom", "utils/frames", "extractors/scan", "extractors/kind"], function (require, exports, types_4, export_1, text_11, dom_6, frames_3, scan_1, kind_3) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.readReviewAnswers = readReviewAnswers;
    exports.buildReviewAnswerText = buildReviewAnswerText;
    const ANSWER_LABELS = '正确答案|参考答案|标准答案';
    const LABEL_PATTERN = new RegExp(ANSWER_LABELS, 'u');
    const LABEL_PREFIX = new RegExp(`^(?:${ANSWER_LABELS})\\s*[:：]?\\s*`, 'u');
    /** 跟在正确答案后面的其它区块（解析 / 我的答案等），读到这些就停下 */
    const OTHER_SECTION_SPLIT = /\s*(?:我的答案|你的答案|学生答案|答案解析|解析|分析|知识点|得分)\s*[:：]/u;
    const USER_ANSWER_TEXT = /我的答案|你的答案|学生答案/u;
    const CORRECT_SELECTORS = [
        '.correctAnswerBx .answerCon',
        '.correctAnswer .answerCon',
        '.correctAnswerContent',
        '.rightAnswerContent',
        '.mark_answer .mark_key .colorGreen .stuAnswerContent',
        '.mark_answer .mark_key .colorGreen .rightAnswerContent',
        '.mark_answer .mark_key .colorGreen',
        '.correctAnswerBx',
        '.correctAnswer',
    ];
    const FILL_CORRECT_SELECTORS = [
        '.mark_answer .mark_fill dd.colorGreen',
        '.mark_answer .mark_fill.colorGreen dd',
        '.mark_fill dd.colorGreen',
        '.mark_fill.colorGreen dd',
    ];
    const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
    function decodeEntities(text) {
        return text
            .replace(/&nbsp;/giu, ' ')
            .replace(/&lt;/giu, '<')
            .replace(/&gt;/giu, '>')
            .replace(/&quot;/giu, '"')
            .replace(/&#39;|&apos;/giu, "'")
            .replace(/&amp;/giu, '&');
    }
    function hiddenStyle(element) {
        const style = element.getAttribute('style') ?? '';
        return /display\s*:\s*none/iu.test(style);
    }
    /** 节点自身或它到 container 之间的任一层被 inline 隐藏 */
    function isHiddenWithin(element, container) {
        let node = element;
        while (node && node !== container.parentElement) {
            if ((0, dom_6.isHidden)(node) || hiddenStyle(node))
                return true;
            node = node.parentElement;
        }
        return false;
    }
    /** 去掉元素里 `display:none` / `[hidden]` 的子树后再拼文本，避免读到隐藏的答案模板 */
    function visibleElementClone(element) {
        try {
            const clone = element.cloneNode(true);
            clone.querySelectorAll('*').forEach((node) => {
                const tag = node.tagName?.toUpperCase() ?? '';
                if (SKIP_TAGS.has(tag) || (0, dom_6.isHidden)(node) || hiddenStyle(node)) {
                    node.parentNode?.removeChild(node);
                }
            });
            return clone;
        }
        catch {
            return null;
        }
    }
    /** 元素正文：块级换行保留成 \n，标签剥掉、实体还原（简答题多段答案需要换行） */
    function richTextOf(element) {
        const source = visibleElementClone(element) ?? element;
        const inner = typeof source.innerHTML === 'string' ? source.innerHTML : '';
        if (!inner)
            return (0, text_11.normalizeWhitespace)(source.textContent ?? '');
        const spaced = inner
            .replace(/<\s*br\s*\/?>/giu, '\n')
            .replace(/<\/\s*(?:p|div|li|h[1-6]|tr|dd|dt)\s*>/giu, '\n')
            .replace(/<[^>]*>/gu, '');
        return (0, text_11.normalizeWhitespace)(decodeEntities(spaced));
    }
    function stripAnswerLabel(text) {
        return (0, text_11.normalizeWhitespace)(text.replace(LABEL_PREFIX, '')).trim();
    }
    /** 文本里「正确答案」标签之后的部分；标签不在开头（同块里先出现我的答案）也能取到 */
    function residualAfterLabel(text) {
        const matched = text.match(new RegExp(`(?:^|[\\s>])(?:${ANSWER_LABELS})\\s*[:：]?\\s*([\\s\\S]*)$`, 'u'));
        if (!matched?.[1])
            return '';
        return cutOtherSections(matched[1]).trim();
    }
    function cutOtherSections(text) {
        const matched = text.match(OTHER_SECTION_SPLIT);
        if (!matched || matched.index === undefined)
            return text;
        return text.slice(0, matched.index);
    }
    function normalizeKindAnswer(raw, kind) {
        const trimmed = raw.trim();
        if (!trimmed)
            return '';
        if (kind === 'essay')
            return trimmed.replace(/\n{3,}/gu, '\n\n');
        const inline = (0, text_11.normalizeInlineWhitespace)(trimmed);
        if (!inline)
            return '';
        if (kind === 'judge') {
            if (/^(?:正确|对|是|真|√|✓|true|t|yes|y)$/iu.test(inline))
                return '对';
            if (/^(?:错误|错|否|假|×|✕|x|false|f|no|n)$/iu.test(inline))
                return '错';
            return inline;
        }
        if (kind === 'single' || kind === 'multiple') {
            const letters = inline.replace(/[\s,，、;；/|]+/gu, '').toUpperCase();
            if (/^[A-H]{1,8}$/u.test(letters))
                return Array.from(new Set(letters)).sort().join('');
            return inline;
        }
        return inline;
    }
    function readBySelectors(container, kind) {
        const collect = (selectors, join) => {
            for (const selector of selectors) {
                const texts = [];
                for (const element of (0, dom_6.queryAll)(container, selector)) {
                    if (isHiddenWithin(element, container))
                        continue;
                    const text = normalizeKindAnswer(stripAnswerLabel(richTextOf(element)), kind);
                    if (!text)
                        continue;
                    if (!join)
                        return text;
                    texts.push(text);
                }
                if (join && texts.length > 0)
                    return Array.from(new Set(texts)).join('｜');
            }
            return '';
        };
        if (kind === 'blank') {
            const fill = collect(FILL_CORRECT_SELECTORS, true);
            if (fill)
                return fill;
        }
        return collect(CORRECT_SELECTORS, kind === 'blank');
    }
    /** 直接子节点里带「正确答案」文本的元素（标签可能包在 span/div 里，也可能和答案同节点） */
    function labelElements(container) {
        const hits = [];
        for (const element of (0, dom_6.queryAll)(container, '*')) {
            const tag = element.tagName?.toUpperCase() ?? '';
            if (SKIP_TAGS.has(tag))
                continue;
            if (isHiddenWithin(element, container))
                continue;
            let hit = false;
            for (const child of Array.from(element.childNodes)) {
                if (child.nodeType !== 3)
                    continue;
                if (LABEL_PATTERN.test(String(child.nodeValue ?? ''))) {
                    hit = true;
                    break;
                }
            }
            if (hit)
                hits.push(element);
        }
        return hits;
    }
    function readFromLabelElement(labelElement, container, kind) {
        // 1) 标签与答案同节点：`<span>正确答案：B</span>`，或整块文本里「正确答案：」在中间
        const own = normalizeKindAnswer(residualAfterLabel(richTextOf(labelElement)), kind);
        if (own)
            return own;
        // 2) 父级块：`<div class="correctAnswer">正确答案：</div>` 的下一个同名块，
        //    或 `<span>正确答案：</span><span>C</span>` 同父级 —— 父级文本去掉标签就是答案。
        //    父级里若还包含「我的答案」就不整块取，避免把用户答案当成正确答案。
        let node = labelElement.parentElement;
        for (let depth = 0; node && depth < 4 && node !== container; depth += 1) {
            if (isHiddenWithin(node, container)) {
                node = node.parentElement;
                continue;
            }
            const full = richTextOf(node);
            if (!USER_ANSWER_TEXT.test(full)) {
                const residual = normalizeKindAnswer(residualAfterLabel(full), kind);
                if (residual)
                    return residual;
            }
            node = node.parentElement;
        }
        // 3) 标签元素自己的后续兄弟节点（标签与答案各是一个 span / div 的紧凑结构）
        let sibling = labelElement.nextElementSibling;
        for (let step = 0; sibling && step < 6; step += 1, sibling = sibling.nextElementSibling) {
            if (isHiddenWithin(sibling, container))
                continue;
            const text = richTextOf(sibling);
            if (USER_ANSWER_TEXT.test(text) || /答案解析/u.test(text))
                continue;
            const answer = normalizeKindAnswer(stripAnswerLabel(cutOtherSections(text)), kind);
            if (answer)
                return answer;
        }
        return '';
    }
    function readCorrectAnswer(container, kind) {
        const bySelector = readBySelectors(container, kind);
        if (bySelector)
            return bySelector;
        for (const element of labelElements(container)) {
            const answer = readFromLabelElement(element, container, kind);
            if (answer)
                return answer;
        }
        return '';
    }
    function resolveReviewKind(container, qid) {
        const resolved = (0, kind_3.resolveKind)(container, qid);
        if (resolved.source !== 'fallback')
            return resolved.kind;
        return ((0, kind_3.detectKindFromText)(container.getAttribute('typeName') ?? '', container.getAttribute('typename') ?? '', container.getAttribute('data-question-type') ?? '') ?? resolved.kind);
    }
    /** 该题块是否属于解析页（带「正确答案」文字，或有正确答案容器） */
    function looksLikeReviewQuestion(container) {
        if (LABEL_PATTERN.test(container.textContent ?? ''))
            return true;
        return (container.querySelector('.correctAnswerBx, .correctAnswerContent, .correctAnswer, .rightAnswerContent, .mark_answer .mark_key .colorGreen') !== null);
    }
    /**
     * 扫描所有同源文档，提取解析页上的正确答案。
     *
     * 普通答题页 / 已清空的重做页没有「正确答案」文本，返回空列表；只有带正确答案的
     * 题目才产出条目，题号缺失时按扫描顺序补位。
     */
    function readReviewAnswers(root = document) {
        const answers = [];
        let total = 0;
        let title = '';
        for (const doc of (0, frames_3.collectDocuments)(root)) {
            let docTitle = '';
            for (const container of (0, scan_1.collectContainers)(doc)) {
                if ((0, dom_6.isHidden)(container))
                    continue;
                if (!looksLikeReviewQuestion(container))
                    continue;
                total += 1;
                const qid = (0, scan_1.resolveQid)(container);
                const kind = resolveReviewKind(container, qid);
                const answer = readCorrectAnswer(container, kind);
                if (!answer)
                    continue;
                const number = (0, kind_3.parseNumberFromTitle)(container) ?? total;
                answers.push({ number, kind, answer });
                if (!docTitle)
                    docTitle = (0, scan_1.readPageTitle)(doc);
            }
            if (!title && docTitle)
                title = docTitle;
        }
        return { title, answers, total };
    }
    /**
     * 把解析页提取到的正确答案整理成「粘贴答案」输入框的内容。
     *
     * 用与「导出答案」相同的 `{ title, answers: [{ number, type, answer }] }` JSON：
     * 简答题的多段答案能保留换行，导回来时与解析器 / 匹配器完全兼容。
     */
    function buildReviewAnswerText(result, title = '') {
        const exported = {
            title: (title || result.title).trim(),
            answers: result.answers.map((item) => ({
                number: item.number,
                type: types_4.QUESTION_KIND_LABELS[item.kind],
                answer: item.answer,
            })),
        };
        return (0, export_1.serializeAnswerExport)(exported);
    }
});
define("utils/async", ["require", "exports"], function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.sleep = sleep;
    exports.jitterDelay = jitterDelay;
    exports.randomBetween = randomBetween;
    function sleep(ms) {
        return new Promise((resolve) => {
            setTimeout(resolve, ms);
        });
    }
    /** 拟人延时：基准值上下浮动 ±40%，避免固定节奏被判定为脚本 */
    function jitterDelay(baseMs) {
        const base = Math.max(0, baseMs);
        const offset = base * 0.4;
        return Math.round(base - offset + Math.random() * offset * 2);
    }
    function randomBetween(min, max) {
        return Math.round(min + Math.random() * (max - min));
    }
});
define("fill/dom-actions", ["require", "exports", "infrastructure/env", "utils/text"], function (require, exports, env_2, text_12) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.scrollIntoViewSafe = scrollIntoViewSafe;
    exports.clickLikeUser = clickLikeUser;
    exports.setNativeValue = setNativeValue;
    exports.writeEditable = writeEditable;
    exports.parseOnclickArgs = parseOnclickArgs;
    exports.triggerSave = triggerSave;
    exports.savePageWork = savePageWork;
    function dispatch(element, type) {
        element.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
    }
    function scrollIntoViewSafe(element) {
        try {
            element.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        }
        catch {
            // 部分容器不支持平滑滚动，忽略
        }
    }
    /**
     * 像用户一样点击。
     *
     * 优先用 `element.click()`：学习通把作答逻辑写在 `onclick` 内联属性上
     * （`addChoice(this)` / `saveSingleSelect(this,'qid')`），原生 click 会原样触发，
     * 连带执行页面自己的状态同步与埋点。合成事件仅作为兜底，防止某些老页面只监听
     * mousedown。
     */
    function clickLikeUser(element) {
        scrollIntoViewSafe(element);
        try {
            element.click();
            return true;
        }
        catch {
            // 继续尝试合成事件
        }
        try {
            for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
                element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: (0, env_2.windowOf)(element) }));
            }
            return true;
        }
        catch {
            return false;
        }
    }
    /**
     * 写受控输入框的值。
     *
     * React / Vue 会把 `value` 劫持成自己的 getter/setter，直接 `input.value = x` 只改 DOM
     * 不改状态，提交时又变回空。这里走原型上的原生 setter，再补 input/change 事件，
     * 让框架的监听器收到变更（与头歌脚本处理 React 输入框的做法一致）。
     */
    function setNativeValue(input, value) {
        // 用节点自己的原型找 value setter：跨 iframe 的节点 instanceof HTMLInputElement 会是 false，
        // 而 Object.getPrototypeOf 不受 realm 影响
        const prototype = Object.getPrototypeOf(input);
        const descriptor = prototype ? Object.getOwnPropertyDescriptor(prototype, 'value') : undefined;
        try {
            input.focus?.();
            if (descriptor?.set)
                descriptor.set.call(input, value);
            else
                input.value = value;
        }
        catch {
            try {
                input.value = value;
            }
            catch {
                return false;
            }
        }
        dispatch(input, 'input');
        dispatch(input, 'change');
        dispatch(input, 'keyup');
        input.blur?.();
        dispatch(input, 'blur');
        return (0, text_12.normalizeInlineWhitespace)(input.value) === (0, text_12.normalizeInlineWhitespace)(value);
    }
    /** 写 contenteditable 区域（部分版本的简答题不用 UEditor） */
    function writeEditable(element, text) {
        try {
            element.focus?.();
            element.textContent = text;
            dispatch(element, 'input');
            dispatch(element, 'change');
            dispatch(element, 'keyup');
            element.blur?.();
            dispatch(element, 'blur');
            return true;
        }
        catch {
            return false;
        }
    }
    /** 从 onclick 里取出调用参数，例如 saveQuestion('123','456') → ['123','456'] */
    function parseOnclickArgs(element, functionName) {
        const code = element.getAttribute('onclick') ?? '';
        const matched = code.match(new RegExp(`${functionName}\\s*\\(([^)]*)\\)`, 'iu'));
        if (!matched?.[1])
            return [];
        return Array.from(matched[1].matchAll(/['"]?([^,'"]+)['"]?/gu))
            .map((item) => (item[1] ?? '').trim())
            .filter((item) => item && item !== 'this');
    }
    /**
     * 触发「保存本题 / 本空」。
     *
     * 试卷页的保存是**按空**提交的：`<a onclick="saveQuestion('qid','dataId')">`。
     * 只改编辑器不点保存，页面状态不会进服务端，刷新后全丢。这里优先点该空自己的
     * 保存按钮（作用域从空位容器往上找），找不到再退回整题范围。
     */
    function triggerSave(holder, container, qid, dataId) {
        const SAVE_SELECTOR = 'a[onclick*="saveQuestion"], a[onclick*="saveFill"], .savebtndiv a, .saveButtonClass';
        const scopes = [holder, container].filter((scope) => Boolean(scope));
        for (const scope of scopes) {
            const candidates = Array.from(scope.querySelectorAll(SAVE_SELECTOR));
            if (candidates.length === 0)
                continue;
            const preferred = candidates.find((element) => {
                const args = parseOnclickArgs(element, 'saveQuestion');
                return dataId ? args.some((arg) => arg === dataId) : args[0] === qid;
            }) ?? candidates[0];
            if (preferred) {
                // 直接调用页面函数比点按钮更稳：学习通会把非当前空的容器设成
                // pointer-events:none，按钮点得到 DOM 但收不到真实点击
                const args = parseOnclickArgs(preferred, 'saveQuestion');
                if (args.length >= 2 && (0, env_2.callPageFunction)('saveQuestion', preferred, args[0], args[1]))
                    return true;
                clickLikeUser(preferred);
                return true;
            }
        }
        return false;
    }
    /**
     * 整页「暂时保存」：作业页（实验题等）没有按题的保存按钮，页面上只有一个
     * `saveWork()`，它自己会 `syncAnswer` 把所有 UEditor 同步进隐藏域再统一 POST。
     * 逐题写完后再调一次，否则内容只留在编辑器里，刷新或关页就丢。
     */
    function savePageWork(host) {
        // 题目在嵌套 iframe 里时，saveWork 挂在内层 window 上：按 host 所属文档找
        if (!(0, env_2.hasPageFunction)('saveWork', host))
            return false;
        // silentSuccess：不弹「保存成功」的 toast，避免盖住面板上的回填结果
        return (0, env_2.callPageFunction)('saveWork', host, { silentSuccess: true });
    }
});
define("fill/choice", ["require", "exports", "utils/text", "fill/dom-actions"], function (require, exports, text_13, dom_actions_1) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.readSelectedKeys = readSelectedKeys;
    exports.applyChoice = applyChoice;
    const SINGLE_MARKER = '.check_answer';
    const MULTIPLE_MARKER = '.check_answer_dx';
    /** 隐藏域的字母顺序按页面点击顺序写，比较前统一排序 */
    function sortLetters(value) {
        return Array.from(new Set(value.toUpperCase().split(''))).sort().join('');
    }
    /**
     * 某个选项提交时隐藏域里应写入的码。
     *
     * 老页面 `data` 就是选项字母；新版页面 `data` 可能是打乱后的混淆码，隐藏域跟随
     * `data` 而不是界面字母。兜底写隐藏域时必须写这个码，不能把界面字母直接塞进去。
     */
    function optionToken(option) {
        const keyed = option.element.querySelector('.num_option, .num_option_dx, .option-letter, .option-index') ??
            option.element.querySelector('span[data]');
        const raw = (0, text_13.normalizeInlineWhitespace)(keyed?.getAttribute('data') ?? keyed?.getAttribute('data-option') ?? '');
        return raw || option.key;
    }
    /** 一组界面字母对应的隐藏域提交码（按字母顺序拼接，便于比较） */
    function expectedHiddenToken(target, keys) {
        return [...new Set(keys)]
            .map((key) => {
            const option = target.options.find((item) => item.key === key);
            return option ? optionToken(option) : key;
        })
            .sort()
            .join('');
    }
    function markerFor(kind) {
        return kind === 'multiple' ? MULTIPLE_MARKER : SINGLE_MARKER;
    }
    function isOptionSelected(option, marker) {
        const element = option.element;
        if (element.querySelector(marker))
            return true;
        if (element.classList.contains(marker.slice(1)))
            return true;
        if (element.getAttribute('aria-checked') === 'true')
            return true;
        return element.querySelector('input:checked') !== null;
    }
    /** 回读某题当前选中的字母（升序拼接），用于校验与「跳过已答」 */
    function readSelectedKeys(target) {
        const marker = markerFor(target.kind);
        return target.options
            .filter((option) => isOptionSelected(option, marker))
            .map((option) => option.key)
            .sort()
            .join('');
    }
    function hiddenInput(target) {
        if (!target.qid)
            return null;
        return target.container.querySelector(`#answer${target.qid}, input[name="answer${target.qid}"]`);
    }
    /**
     * 点击失败时的兜底：手工复刻 addChoice 的效果。
     *
     * 学习通提交时读的是隐藏域 `#answer<qid>` 的值，因此只要把隐藏域与界面状态一起改对，
     * 表单提交仍然会带上答案。这条路径不会触发页面的即时保存逻辑，所以结果里会明确
     * 标注「已按隐藏域兜底」，提醒用户提交前核对。
     */
    function forceSelect(target, keys) {
        const marker = markerFor(target.kind);
        const className = marker.slice(1);
        for (const option of target.options) {
            const wanted = keys.includes(option.key);
            const holders = [option.element, ...Array.from(option.element.querySelectorAll('.num_option, .num_option_dx'))];
            for (const holder of holders) {
                if (wanted)
                    holder.classList.add(className);
                else
                    holder.classList.remove(className);
            }
            option.element.setAttribute('aria-checked', wanted ? 'true' : 'false');
            option.element.querySelectorAll('input').forEach((input) => {
                input.checked = wanted;
            });
        }
        const hidden = hiddenInput(target);
        if (hidden) {
            hidden.value = keys
                .map((key) => {
                const option = target.options.find((item) => item.key === key);
                return option ? optionToken(option) : key;
            })
                .join('');
            hidden.dispatchEvent(new Event('change', { bubbles: true }));
        }
    }
    /**
     * 把目标字母落到页面上。
     *
     * 单选 / 判断：只点目标项（页面自己的 addChoice 会顺手取消同题其它选项）；目标已选中
     * 时不再点，避免把已选变成「取消选中」。
     *
     * 多选：目标项没选就点，非目标项选了就点掉，其余不动——全量点一遍会把正确选项点掉。
     */
    function applyChoice(target, keys) {
        const expected = [...new Set(keys)].filter(Boolean).sort().join('');
        const wanted = target.options.filter((option) => expected.includes(option.key));
        if (wanted.length === 0) {
            return { ok: false, actual: readSelectedKeys(target), message: '页面上没有对应字母的选项' };
        }
        const marker = markerFor(target.kind);
        const multi = target.kind === 'multiple';
        for (const option of target.options) {
            const shouldSelect = expected.includes(option.key);
            const selected = isOptionSelected(option, marker);
            if (shouldSelect && !selected)
                (0, dom_actions_1.clickLikeUser)(option.element);
            else if (!shouldSelect && selected && multi)
                (0, dom_actions_1.clickLikeUser)(option.element);
        }
        const expectedToken = expectedHiddenToken(target, expected.split(''));
        let actual = readSelectedKeys(target);
        const hiddenValue = (0, text_13.normalizeInlineWhitespace)(hiddenInput(target)?.value ?? '');
        // 隐藏域才是提交时真正发出去的值，但新版页面的隐藏域是 data 混淆码：
        // 只有界面选中态不可识别（actual 为空）时才用它兜底，界面明明选中了别的项不能算成功
        if (actual === expected ||
            (!actual && (sortLetters(hiddenValue) === expected || sortLetters(hiddenValue) === expectedToken))) {
            return { ok: true, actual: actual || hiddenValue, message: '' };
        }
        // 页面没有绑定 onclick（或 handler 失效）时用隐藏域兜底
        forceSelect(target, expected.split(''));
        actual = readSelectedKeys(target);
        const afterForce = (0, text_13.normalizeInlineWhitespace)(hiddenInput(target)?.value ?? '');
        if (actual === expected ||
            (!actual && (sortLetters(afterForce) === expected || sortLetters(afterForce) === expectedToken))) {
            return { ok: true, actual: actual || afterForce, message: '页面点击未生效，已按隐藏域兜底，提交前请确认' };
        }
        return { ok: false, actual, message: `期望 ${expected}，实际 ${actual || '空'}` };
    }
});
define("fill/text", ["require", "exports", "extractors/controls", "utils/text", "fill/dom-actions"], function (require, exports, controls_2, text_14, dom_actions_2) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.applyBlank = applyBlank;
    exports.applyEssay = applyEssay;
    function sameText(left, right) {
        const normalize = (value) => (0, text_14.normalizeInlineWhitespace)(value)
            .replace(/[\s，,。.；;：:、]/gu, '')
            .toLowerCase();
        return normalize(left) === normalize(right);
    }
    function writeSlot(slot, value) {
        if (!value)
            return false;
        if (slot.editorId && (0, controls_2.writeEditorContent)(slot.editorId, value, slot.input))
            return true;
        if (slot.input)
            return (0, dom_actions_2.setNativeValue)(slot.input, value);
        if (slot.editable)
            return (0, dom_actions_2.writeEditable)(slot.editable, value);
        return false;
    }
    /**
     * 填写填空题。
     *
     * 每写完一个空立刻触发该空自己的保存（试卷页是 saveQuestion(qid, dataId)，
     * 作业页多靠 blur 自动保存），再统一回读校验。多空题答案不足时只填有值的空，
     * 并在结果里说明覆盖了几个空，避免「看起来全填了」的错觉。
     */
    function applyBlank(target, values) {
        let written = 0;
        for (let index = 0; index < target.blanks.length; index += 1) {
            const slot = target.blanks[index];
            if (!slot)
                continue;
            const value = values[index] ?? '';
            if (!value)
                continue;
            const ok = writeSlot(slot, value);
            if (ok)
                written += 1;
            (0, dom_actions_2.triggerSave)(slot.holder, target.container, target.qid, slot.dataId);
        }
        const actual = (0, controls_2.readBlankAnswers)(target.blanks);
        const expected = values.filter(Boolean).join('｜');
        if (written === 0) {
            return { ok: false, actual, message: '没有找到可写入的填空控件' };
        }
        if (sameText(actual, expected) || actual.includes(values.find(Boolean) ?? '')) {
            const covered = values.filter(Boolean).length;
            return {
                ok: true,
                actual,
                message: covered < target.blanks.length ? `仅填写 ${covered}/${target.blanks.length} 个空` : '',
            };
        }
        return { ok: false, actual, message: `回读不一致：期望「${expected}」，实际「${actual}」` };
    }
    function applyEssay(target, text) {
        const slot = target.essay;
        if (!slot)
            return { ok: false, actual: '', message: '没有找到简答编辑器' };
        if (!text.trim())
            return { ok: false, actual: '', message: '简答内容为空' };
        let ok = false;
        if (slot.editorId && (0, controls_2.writeEditorContent)(slot.editorId, text, slot.textarea))
            ok = true;
        else if (slot.textarea)
            ok = (0, dom_actions_2.setNativeValue)(slot.textarea, text);
        else if (slot.editable)
            ok = (0, dom_actions_2.writeEditable)(slot.editable, text);
        (0, dom_actions_2.triggerSave)(slot.holder, target.container, target.qid, slot.dataId);
        const actual = (0, controls_2.readEssayAnswer)(slot);
        if (!ok && !actual)
            return { ok: false, actual, message: '写入简答编辑器失败' };
        if (!actual)
            return { ok: false, actual, message: '写入后回读为空（编辑器可能未同步）' };
        return { ok: true, actual, message: actual.length < text.length ? '回读内容短于原文，请核对' : '' };
    }
});
define("fill/engine", ["require", "exports", "utils/async", "fill/choice", "fill/dom-actions", "fill/text"], function (require, exports, async_1, choice_1, dom_actions_3, text_15) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.runPlans = runPlans;
    function baseResult(plan) {
        return {
            targetId: plan.target.id,
            qid: plan.target.qid,
            number: plan.target.number,
            ok: false,
            expected: '',
            actual: plan.target.existingAnswer,
            message: '',
        };
    }
    /**
     * 逐题执行回填计划。
     *
     * 节奏上每题之间插入拟人延时（默认 1.2s 上下浮动），既让页面自己的异步保存跟上，
     * 也避免高频点击触发平台的风控。任何一题失败都不中断整卷，结果逐条回传给面板，
     * 用户能看到「哪些题没填对」，而不是只得到一句「执行完毕」。
     */
    async function runPlans(plans, options) {
        const actionable = plans.filter((plan) => plan.status === 'ready');
        const results = [];
        let filled = 0;
        let failed = 0;
        let stopped = false;
        for (let index = 0; index < actionable.length; index += 1) {
            const plan = actionable[index];
            if (!plan)
                continue;
            if (options.shouldStop()) {
                stopped = true;
                break;
            }
            if (index > 0) {
                await (0, async_1.sleep)((0, async_1.jitterDelay)(options.delayMs));
                if (options.shouldStop()) {
                    stopped = true;
                    break;
                }
            }
            const expectText = plan.target.kind === 'blank'
                ? plan.values.filter(Boolean).join('｜')
                : plan.target.kind === 'essay'
                    ? plan.text
                    : plan.keys.join('');
            if (options.dryRun) {
                const result = {
                    ...baseResult(plan),
                    ok: true,
                    expected: expectText,
                    actual: plan.target.existingAnswer,
                    message: '预览模式，未写入页面',
                };
                results.push(result);
                filled += 1;
                options.onProgress?.(index + 1, actionable.length, plan, result);
                continue;
            }
            (0, dom_actions_3.scrollIntoViewSafe)(plan.target.container);
            let applied;
            try {
                if (plan.target.kind === 'blank') {
                    applied = (0, text_15.applyBlank)(plan.target, plan.values);
                }
                else if (plan.target.kind === 'essay') {
                    applied = (0, text_15.applyEssay)(plan.target, plan.text);
                }
                else {
                    applied = (0, choice_1.applyChoice)(plan.target, plan.keys);
                }
            }
            catch (error) {
                applied = { ok: false, actual: '', message: error.message };
            }
            const result = {
                ...baseResult(plan),
                ok: applied.ok,
                expected: expectText,
                actual: applied.actual,
                message: applied.message,
            };
            results.push(result);
            if (applied.ok)
                filled += 1;
            else
                failed += 1;
            options.onProgress?.(index + 1, actionable.length, plan, result);
        }
        return { results, filled, failed, stopped };
    }
});
define("infrastructure/clipboard", ["require", "exports"], function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.copyText = copyText;
    /** 复制文本：优先 GM_setClipboard，退回 navigator.clipboard，最后用隐藏 textarea */
    async function copyText(text) {
        try {
            if (typeof GM_setClipboard === 'function') {
                GM_setClipboard(text, 'text');
                return true;
            }
        }
        catch {
            // 继续尝试浏览器 API
        }
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
                return true;
            }
        }
        catch {
            // clipboard 需要用户手势或权限，失败后走兜底
        }
        try {
            const textarea = document.createElement('textarea');
            textarea.value = text;
            textarea.style.position = 'fixed';
            textarea.style.opacity = '0';
            document.body.appendChild(textarea);
            textarea.select();
            const ok = document.execCommand('copy');
            document.body.removeChild(textarea);
            return ok;
        }
        catch {
            return false;
        }
    }
});
define("infrastructure/download", ["require", "exports"], function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.downloadText = downloadText;
    /**
     * 让浏览器下载一段文本。
     *
     * 走 Blob + `a[download]`，不依赖 GM_download（那需要额外的 @grant 与 @connect，
     * 与「尽量少要权限」的原则冲突）。返回 false 表示当前环境不支持，
     * 调用方可以退回复制到剪贴板。
     */
    function downloadText(filename, text, mime = 'application/json;charset=utf-8') {
        try {
            if (typeof URL?.createObjectURL !== 'function')
                return false;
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
        }
        catch {
            return false;
        }
    }
});
define("infrastructure/settings", ["require", "exports", "app-config"], function (require, exports, app_config_1) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.DEFAULT_SETTINGS = void 0;
    exports.loadSettings = loadSettings;
    exports.saveSettings = saveSettings;
    exports.loadPanelPosition = loadPanelPosition;
    exports.savePanelPosition = savePanelPosition;
    exports.clearPanelPosition = clearPanelPosition;
    exports.loadLauncherPosition = loadLauncherPosition;
    exports.saveLauncherPosition = saveLauncherPosition;
    exports.clearLauncherPosition = clearLauncherPosition;
    exports.DEFAULT_SETTINGS = {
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
    const STORAGE_KEY = `${app_config_1.STORAGE_PREFIX}settings`;
    const PANEL_POSITION_KEY = `${app_config_1.STORAGE_PREFIX}panel-position`;
    const LAUNCHER_POSITION_KEY = `${app_config_1.STORAGE_PREFIX}launcher-position`;
    function readRaw() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw)
                return {};
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === 'object' ? parsed : {};
        }
        catch {
            return {};
        }
    }
    function loadSettings() {
        const raw = readRaw();
        return {
            delayMs: clampNumber(raw.delayMs, 200, 20000, exports.DEFAULT_SETTINGS.delayMs),
            skipAnswered: typeof raw.skipAnswered === 'boolean' ? raw.skipAnswered : exports.DEFAULT_SETTINGS.skipAnswered,
            dryRun: typeof raw.dryRun === 'boolean' ? raw.dryRun : exports.DEFAULT_SETTINGS.dryRun,
            aiEnabled: typeof raw.aiEnabled === 'boolean' ? raw.aiEnabled : exports.DEFAULT_SETTINGS.aiEnabled,
            aiEndpoint: typeof raw.aiEndpoint === 'string' && raw.aiEndpoint ? raw.aiEndpoint : exports.DEFAULT_SETTINGS.aiEndpoint,
            aiKey: typeof raw.aiKey === 'string' ? raw.aiKey : '',
            aiModel: typeof raw.aiModel === 'string' && raw.aiModel ? raw.aiModel : exports.DEFAULT_SETTINGS.aiModel,
            aiBatch: clampNumber(raw.aiBatch, 1, 50, exports.DEFAULT_SETTINGS.aiBatch),
            enableDrag: typeof raw.enableDrag === 'boolean' ? raw.enableDrag : exports.DEFAULT_SETTINGS.enableDrag,
            rememberPanelPosition: typeof raw.rememberPanelPosition === 'boolean'
                ? raw.rememberPanelPosition
                : exports.DEFAULT_SETTINGS.rememberPanelPosition,
        };
    }
    function saveSettings(next) {
        const merged = { ...loadSettings(), ...next };
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
        }
        catch {
            // 隐私模式下 localStorage 可能不可写，配置只在本次生效
        }
        return merged;
    }
    /** 读取某个位置记录；没有记录或数据损坏时返回 null */
    function readPosition(key) {
        try {
            const raw = localStorage.getItem(key);
            if (!raw)
                return null;
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object')
                return null;
            const { left, top } = parsed;
            if (typeof left !== 'number' || typeof top !== 'number')
                return null;
            if (!Number.isFinite(left) || !Number.isFinite(top))
                return null;
            return { left, top };
        }
        catch {
            return null;
        }
    }
    function writePosition(key, position) {
        try {
            localStorage.setItem(key, JSON.stringify({ left: Math.round(position.left), top: Math.round(position.top) }));
        }
        catch {
            // 存不下就只在本次会话里生效
        }
    }
    function dropPosition(key) {
        try {
            localStorage.removeItem(key);
        }
        catch {
            // ignore
        }
    }
    /** 面板（展开后的大窗）位置 */
    function loadPanelPosition() {
        return readPosition(PANEL_POSITION_KEY);
    }
    function savePanelPosition(position) {
        writePosition(PANEL_POSITION_KEY, position);
    }
    function clearPanelPosition() {
        dropPosition(PANEL_POSITION_KEY);
    }
    /** 入口浮标位置：单独记，拖了浮标不该影响面板展开的位置 */
    function loadLauncherPosition() {
        return readPosition(LAUNCHER_POSITION_KEY);
    }
    function saveLauncherPosition(position) {
        writePosition(LAUNCHER_POSITION_KEY, position);
    }
    function clearLauncherPosition() {
        dropPosition(LAUNCHER_POSITION_KEY);
    }
    function clampNumber(value, min, max, fallback) {
        const numeric = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
        if (!Number.isFinite(numeric))
            return fallback;
        return Math.min(max, Math.max(min, Math.round(numeric)));
    }
});
define("ui/drag", ["require", "exports"], function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.makeDraggable = makeDraggable;
    /**
     * 指针拖拽：按住 handle 移动 target，夹在视口内。
     *
     * 与「题目导出」脚本的实现保持一致（pointerdown 记录起点 → pointermove 改 left/top →
     * pointerup 落位），额外加了两点：
     * - `threshold`：浮标本身是按钮，位移不超过阈值时不能算拖动，否则点一下就被带偏；
     * - 用 pointer capture，拖到元素外也不会丢事件。
     */
    function makeDraggable(options) {
        const { handle, target, enabled, onFinish, threshold = 0, minVisibleY = 48, markDragging } = options;
        let startX = 0;
        let startY = 0;
        let startLeft = 0;
        let startTop = 0;
        let pressing = false;
        let moved = false;
        const apply = (left, top) => {
            target.style.left = `${Math.round(left)}px`;
            target.style.top = `${Math.round(top)}px`;
            target.style.right = 'auto';
            target.style.bottom = 'auto';
        };
        handle.addEventListener('pointerdown', (event) => {
            if (!enabled() || event.button !== 0)
                return;
            const clicked = event.target;
            if (clicked?.closest('button, a, input, select, textarea') && clicked !== handle)
                return;
            const rectangle = target.getBoundingClientRect();
            pressing = true;
            moved = false;
            startX = event.clientX;
            startY = event.clientY;
            startLeft = rectangle.left;
            startTop = rectangle.top;
            try {
                handle.setPointerCapture?.(event.pointerId);
            }
            catch {
                // 合成事件没有活跃指针，拿不到捕获也不影响后续 move
            }
        });
        handle.addEventListener('pointermove', (event) => {
            if (!pressing)
                return;
            const deltaX = event.clientX - startX;
            const deltaY = event.clientY - startY;
            if (!moved) {
                if (Math.abs(deltaX) < threshold && Math.abs(deltaY) < threshold)
                    return;
                moved = true;
                if (markDragging)
                    target.dataset.dragging = 'true';
            }
            const width = target.offsetWidth || (threshold > 0 ? 44 : 384);
            const maxLeft = Math.max(0, (window.innerWidth || 0) - width);
            const maxTop = Math.max(0, (window.innerHeight || 0) - minVisibleY);
            const left = Math.min(maxLeft, Math.max(0, startLeft + deltaX));
            const top = Math.min(maxTop, Math.max(0, startTop + deltaY));
            apply(left, top);
            event.preventDefault();
        });
        const finish = (event) => {
            if (!pressing)
                return;
            pressing = false;
            if (markDragging)
                target.dataset.dragging = 'false';
            try {
                if (handle.hasPointerCapture?.(event.pointerId))
                    handle.releasePointerCapture(event.pointerId);
            }
            catch {
                // ignore
            }
            if (!moved || !onFinish)
                return;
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
});
define("ui/styles", ["require", "exports"], function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.PANEL_STYLES = void 0;
    exports.PANEL_STYLES = String.raw `
/* 变量必须定义在 :host 上：shadow 树里没有 .cwb 包裹元素，写在 .cwb 上等于没有 */
:host {
  all: initial;
  /* 学习通部分页面（含答题页）给 body 设了 zoom，不定死会把整块面板放大 1.5 倍 */
  zoom: 1;
  color-scheme: light;
  --bg: #ffffff;
  --bg-soft: #f6f7f9;
  --bg-code: #f2f3f5;
  --fg: #1f2328;
  --fg-dim: #61676e;
  --line: #e3e5e8;
  --accent: #2563eb;
  --accent-hover: #1d4ed8;
  --accent-soft: #eaf0ff;
  --ok: #16794c;
  --warn: #8a4c06;
  --err: #b42318;
  /* 写在 --accent 上的文字色：深色主题的 accent 是浅蓝，白字会糊成一片，必须换深色 */
  --on-accent: #ffffff;
  --ok-bg: rgba(22, 121, 76, 0.12);
  --warn-bg: rgba(161, 88, 11, 0.14);
  --err-bg: rgba(180, 35, 24, 0.12);
  --ring: rgba(37, 99, 235, 0.28);
  --shadow: 0 12px 32px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.08);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 13px;
  line-height: 1.5;
  color: var(--fg);
}

@media (prefers-color-scheme: dark) {
  :host {
    color-scheme: dark;
    --bg: #1c1e22;
    --bg-soft: #24272c;
    --bg-code: #2b2f35;
    --fg: #e8eaed;
    --fg-dim: #9aa1a9;
    --line: #333840;
    --accent: #6f9bff;
    --accent-hover: #4f84f5;
    --accent-soft: #22304d;
    --ok: #4ac487;
    --warn: #e0a44a;
    --err: #f27b70;
    --on-accent: #10182b;
    /* 深色下用「往本色调偏」的低透明底：直接拿浅色的深绿/深棕叠上去等于没底色 */
    --ok-bg: rgba(74, 196, 135, 0.16);
    --warn-bg: rgba(224, 164, 74, 0.16);
    --err-bg: rgba(242, 123, 112, 0.16);
    --ring: rgba(111, 155, 255, 0.5);
    --shadow: 0 14px 36px rgba(0, 0, 0, 0.5);
  }
}

* { box-sizing: border-box; }
button, input, select, textarea { font: inherit; }

/* 入口：44px 圆形浮标，只占一个角；拖动时禁用选中 */
.cwb-launcher {
  position: fixed; right: 24px; bottom: 96px; z-index: 2147483000;
  width: 44px; height: 44px; padding: 0; border: none; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: var(--accent); color: var(--on-accent); font-size: 15px; font-weight: 600;
  line-height: 1; cursor: pointer; touch-action: none; user-select: none;
  box-shadow: var(--shadow);
}
.cwb-launcher:hover { background: var(--accent-hover); }
.cwb-launcher:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
.cwb-launcher[hidden] { display: none; }

/* 面板是界面，不是编辑器：除输入控件外，文字不可选中、不出现文本插入符。
   个别学习通页面会把文档设成可编辑，按钮上的文字会因此显示 caret。 */
:host { -webkit-user-modify: read-only; }
/* 界面上这些块不需要选中（计划区是题号方阵，也没有可抄的正文） */
.cwb-panel, .cwb-button, .cwb-stat, .cwb-status,
.cwb-note, .cwb-footer, .cwb-check, .cwb-back, .cwb-group-title,
.cwb-divider {
  user-select: none; -webkit-user-select: none;
  caret-color: transparent;
}

/* 两条作答路径之间的分隔：中间一句话，两侧细线，比裸分割线更能说明「二选一」 */
.cwb-divider {
  display: flex; align-items: center; gap: 8px;
  margin: 2px 0; color: var(--fg-dim); font-size: 11px;
}
.cwb-divider::before, .cwb-divider::after {
  content: ''; flex: 1; height: 1px; background: var(--line);
}

/* 页面的 div/button 全局样式优先级高于 :host，关键排版再钉一遍，
   避免被学习通的全局规则（字号、居中、行高）带偏 */
/* 注意别在这里写 color：.cwb-launcher 需要 --on-accent（主色上的字色），
   而这条规则的优先级和它相同、位置更靠后，会把白字改回正文色。面板的 color
   在自己的规则里已经设了。 */
.cwb-panel, .cwb-launcher {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 13px;
  line-height: 1.5;
  text-align: left;
  letter-spacing: normal;
}

/* 展开位置贴着浮标：右下角向上展开，点哪儿开哪儿，视觉上更连贯 */
.cwb-panel {
  position: fixed; top: auto; bottom: 96px; right: 24px; z-index: 2147483001;
  width: 440px; max-width: calc(100vw - 32px); max-height: calc(100vh - 110px);
  display: flex; flex-direction: column;
  background: var(--bg); color: var(--fg); border: 1px solid var(--line);
  border-radius: 14px; box-shadow: var(--shadow); overflow: hidden;
}
.cwb-panel[data-open="false"] { display: none; }

/* 同页装了「题目导出」脚本时，它右上角的竖排入口会压住面板，整体左移让开 */
:host([data-offset="true"]) .cwb-panel { right: var(--cwb-offset-right, 78px); }

.cwb-header { display: flex; align-items: center; gap: 8px; padding: 12px 14px; border-bottom: 1px solid var(--line); }
/* 可拖动时标题栏给 move 光标并禁用触摸滚动，避免手机上拖拽变成滚页面 */
.cwb-header[data-draggable="true"] { cursor: move; touch-action: none; user-select: none; }
.cwb-header[data-draggable="true"] .cwb-icon { cursor: pointer; }
.cwb-panel[data-dragging="true"] { user-select: none; }
.cwb-title { margin: 0; font-size: 14px; font-weight: 650; }
.cwb-version { margin-left: 6px; font-size: 11px; font-weight: 400; color: var(--fg-dim); }
.cwb-header-actions { margin-left: auto; display: flex; gap: 6px; }
.cwb-icon {
  width: 26px; height: 26px; border: 1px solid var(--line); border-radius: 7px; background: var(--bg-soft);
  display: inline-flex; align-items: center; justify-content: center;
  color: var(--fg-dim); cursor: pointer; font-size: 14px; line-height: 1; padding: 0;
}

/* min-height:0 是必需的：flex 子项默认 min-height:auto，会撑破 max-height，
   导致面板下半截（日志、按钮）被挤出可视区，body 的 overflow 也失效 */
.cwb-body { flex: 1 1 auto; min-height: 0; padding: 12px 14px 14px; overflow-y: auto; display: flex; flex-direction: column; gap: 9px; }
/* 子块不允许被压缩：矮窗口下若让它们各自缩，表格头会被压成一条缝；
   统一改成整块面板滚动 */
.cwb-body > * { flex: 0 0 auto; }

.cwb-status {
  display: flex; gap: 8px; align-items: flex-start; padding: 8px 10px; border-radius: 9px;
  background: var(--bg-soft); color: var(--fg-dim); font-size: 12px;
}
.cwb-status[data-kind="ok"] { background: var(--ok-bg); color: var(--ok); }
.cwb-status[data-kind="warn"] { background: var(--warn-bg); color: var(--warn); }
.cwb-status[data-kind="error"] { background: var(--err-bg); color: var(--err); }

.cwb-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
.cwb-stat { background: var(--bg-soft); border-radius: 9px; padding: 7px 8px; text-align: center; }
.cwb-stat b { display: block; font-size: 15px; font-weight: 650; }
.cwb-stat span { font-size: 11px; color: var(--fg-dim); }

.cwb-textarea {
  width: 100%; min-height: 92px; resize: vertical; padding: 8px 10px; border-radius: 9px;
  border: 1px solid var(--line); background: var(--bg-code); color: var(--fg);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px;
}
.cwb-textarea:focus, .cwb-input:focus, .cwb-select:focus { outline: 2px solid var(--ring); border-color: var(--accent); }
/* 学习通部分页面禁用了选择文本，这里把输入区恢复回来，否则粘贴/选中都受影响。
   同时把 caret-color 显式改回自动：caret-color 会继承，面板上的 transparent 会
   一路传到输入框，结果能打字却看不见插入符。 */
.cwb-textarea, .cwb-input, .cwb-select, .cwb-log {
  user-select: text; -webkit-user-select: text; caret-color: auto;
}

.cwb-field { display: flex; flex-direction: column; gap: 4px; }
.cwb-field > span { font-size: 11px; color: var(--fg-dim); }
.cwb-input, .cwb-select {
  width: 100%; padding: 6px 9px; border-radius: 8px; border: 1px solid var(--line);
  background: var(--bg-code); color: var(--fg); font-size: 12px; font-family: inherit;
}
/* 输入区同时是拖放区：外框用虚线说明「文件可以放这儿」，里面就是粘贴框。
   只有「导入文件」按钮会打开资源管理器，整块区域不接受点击，
   所以光标保持默认，避免看起来又像「整块都能点」 */
.cwb-dropzone {
  display: flex; flex-direction: column; gap: 5px;
  padding: 6px; border: 1px dashed var(--line); border-radius: 10px;
  background: var(--bg-soft); cursor: default;
  transition: border-color .15s ease, background .15s ease;
}
.cwb-dropzone[data-state="over"] { border-color: var(--accent); background: var(--accent-soft); }
/* 卡片底是 bg-soft，输入框退回面板底色才看得出是输入区。
   cursor 会被继承：拖放区的 default 若不管，输入框上就没有 I 型文本指针了 */
.cwb-dropzone .cwb-textarea { min-height: 86px; background: var(--bg); cursor: text; }
.cwb-dropzone-hint { padding: 0 3px; font-size: 11px; line-height: 1.4; color: var(--fg-dim); }
.cwb-dropzone[data-state="over"] .cwb-dropzone-hint { color: var(--accent); font-weight: 600; }
.cwb-dropzone-file {
  padding: 0 3px; font-size: 11px; color: var(--fg);
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
/* 元素本身 display:flex，必须显式压掉 [hidden]，否则隐藏不掉 */
.cwb-dropzone-file[hidden] { display: none; }
/* 隐藏的文件选择器：只由「导入文件」按钮代理点击 */
.cwb-file { display: none; }

.cwb-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }

.cwb-row { display: flex; gap: 8px; }
.cwb-button {
  /* nowrap：面板被挤窄时宁可让按钮不等宽，也不要折成两行把整行撑高 */
  flex: 1; white-space: nowrap; padding: 7px 10px; border-radius: 9px; border: 1px solid var(--line);
  background: var(--bg-soft); color: var(--fg); font-size: 12px; cursor: pointer;
}
.cwb-button:hover { border-color: var(--accent); }
.cwb-button-primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); font-weight: 600; }
.cwb-button-primary:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
.cwb-button-danger { background: transparent; border-color: var(--err); color: var(--err); }
.cwb-button[disabled] { opacity: .5; cursor: not-allowed; }
/* 主色/危险按钮禁用时统一退成中性灰：半透明的蓝/红会变成淡粉、淡蓝，
   看着像渲染错误，不如明确显示「不可用」 */
.cwb-button-primary[disabled], .cwb-button-danger[disabled] {
  opacity: 1; background: var(--bg-soft); border-color: var(--line); color: var(--fg-dim);
}

.cwb-check { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--fg-dim); }
/* 数据去向说明：正常是灰色小字，地址不合法时变成错误色 */
.cwb-note { margin: 0; font-size: 11px; line-height: 1.45; color: var(--fg-dim); }
.cwb-note[data-kind="error"] { color: var(--err); }
.cwb-note[data-kind="warn"] { color: var(--warn); }
/* 原生控件跟随主题：没这句深色下 select 展开可能是白底白字 */
.cwb-select option { background: var(--bg); color: var(--fg); }
.cwb-input[type="checkbox"], .cwb-check input { accent-color: var(--accent); }

.cwb-plans { border: 1px solid var(--line); border-radius: 9px; overflow: hidden; }
/* 回填状态方阵：一格一道题。
   刻意不用描边：25 道待填题如果每个都套一圈蓝框，整块会糊成一片网格线。
   改成安静底色 + 文字，只有「已填」才实心主色，进度一眼可见。
   宽高比 1:1、间距 4px，密到不松散、又留得下两位数题号。 */
.cwb-plan-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(30px, 1fr));
  gap: 4px; padding: 8px; max-height: 156px; overflow-y: auto;
}
.cwb-chip {
  aspect-ratio: 1 / 1; display: flex; align-items: center; justify-content: center;
  border: 1px solid var(--line); border-radius: 6px; background: var(--bg-soft); color: var(--fg);
  font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums;
  cursor: default;
  transition: background-color .12s ease, color .12s ease, border-color .12s ease;
}
/* 缺答案：唯一用橙色的状态，扫一眼就能找到要补的地方 */
.cwb-chip[data-status="missing"] { border-color: var(--warn); background: var(--warn-bg); color: var(--warn); }
/* 不可填：虚线空格，表示「这题不归脚本管」 */
.cwb-chip[data-status="unsupported"] { border-style: dashed; background: transparent; color: var(--fg-dim); }
/* 跳过已答：灰底，和待填的白底区分 */
.cwb-chip[data-status="skip-filled"] { border-color: transparent; background: var(--bg-code); color: var(--fg-dim); }
/* 已成功写入：整格点亮，扫一眼就知道做到第几题了 */
.cwb-chip[data-filled="true"] { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
.cwb-chip:hover { border-color: var(--accent); }
.cwb-plan-grid .cwb-empty { grid-column: 1 / -1; }
.cwb-empty { padding: 14px 10px; text-align: center; color: var(--fg-dim); font-size: 12px; }
/* 回填设置：和主界面互斥的一页，占满中间区域，自己滚动 */
.cwb-settings {
  display: none; flex: 1 1 auto; min-height: 0; overflow-y: auto;
  flex-direction: column; gap: 10px; padding: 12px 14px 14px;
}
.cwb-settings[data-open="true"] { display: flex; }
/* 设置页打开时主界面隐藏：两页不能同时出现，否则 panel 高度会跳 */
.cwb-panel[data-view="settings"] .cwb-body { display: none; }
.cwb-settings > * { flex: 0 0 auto; }
.cwb-settings-head { display: flex; align-items: center; gap: 8px; }
/* 返回做成有文字、有边框的按钮：纯箭头在深色/浅色下都太容易被忽略 */
.cwb-back {
  display: inline-flex; align-items: center;
  padding: 4px 10px; border: 1px solid var(--line); border-radius: 7px;
  background: var(--bg-soft); color: var(--fg); font-size: 12px; cursor: pointer;
}
.cwb-back:hover { border-color: var(--accent); color: var(--accent); }
/* 页名只做定位，不跟主面板标题抢：小号、次级色 */
.cwb-settings-title { font-size: 12px; font-weight: 500; color: var(--fg-dim); }
.cwb-settings-body { display: flex; flex-direction: column; gap: 9px; }
/* 未启用 AI 答题时，主界面的 AI 区块与设置页的接口参数都整块收起 */
[data-role="ai-main"][hidden], .cwb-ai-fields[hidden] { display: none; }
.cwb-ai-fields { display: flex; flex-direction: column; gap: 9px; }
/* 分组小标题：把「延时/跳过已答」和「拖动/位置」这类不同性质的东西分开 */
.cwb-group-title { margin: 2px 0 -1px; font-size: 11px; font-weight: 650; color: var(--fg-dim); }

.cwb-log {
  max-height: 96px; overflow-y: auto; padding: 7px 9px; border-radius: 9px;
  background: var(--bg-code); color: var(--fg-dim);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px;
  white-space: pre-wrap; word-break: break-all;
}
.cwb-log .is-ok { color: var(--ok); }
.cwb-log .is-err { color: var(--err); }
.cwb-log .is-warn { color: var(--warn); }

/* 页脚放在滚动区外：跟着正文滚会被裁掉半行，而这句恰好是隐私说明，必须完整可见 */
.cwb-footer {
  flex: 0 0 auto; padding: 7px 14px; border-top: 1px solid var(--line);
  background: var(--bg-soft); font-size: 11px; line-height: 1.4;
  color: var(--fg-dim); text-align: center;
}
`;
});
define("ui/panel", ["require", "exports", "app-config", "infrastructure/settings", "ai/hosts", "ui/drag", "ui/styles"], function (require, exports, app_config_2, settings_1, hosts_2, drag_1, styles_1) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.Panel = void 0;
    const STATUS_TEXT = {
        ready: '待填',
        missing: '缺答案',
        unsupported: '不可填',
        'skip-filled': '已填',
    };
    function template() {
        return `
  <style>${styles_1.PANEL_STYLES}</style>
  <button class="cwb-launcher" type="button" data-role="launcher" title="答案回填（可拖动）" aria-label="打开答案回填面板">填</button>
  <section class="cwb-panel" data-role="panel" data-open="false" data-view="main" role="dialog" aria-label="${app_config_2.APP_NAME}">
    <header class="cwb-header">
      <h2 class="cwb-title">学习通答案回填<span class="cwb-version">v${app_config_2.APP_VERSION}</span></h2>
      <div class="cwb-header-actions">
        <button class="cwb-icon" type="button" data-action="open-settings" title="设置" aria-label="设置">
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="currentColor">
            <path d="M19.14 12.94a7.07 7.07 0 0 0 0-1.88l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.61-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54a.5.5 0 0 0-.5-.42H9.12a.5.5 0 0 0-.5.42l-.36 2.54a7.03 7.03 0 0 0-1.62.94l-2.39-.96a.5.5 0 0 0-.61.22L1.72 8.84a.5.5 0 0 0 .12.64l2.03 1.58a7.07 7.07 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32a.5.5 0 0 0 .61.22l2.39-.96a7.03 7.03 0 0 0 1.62.94l.36 2.54a.5.5 0 0 0 .5.42h3.76a.5.5 0 0 0 .5-.42l.36-2.54a7.03 7.03 0 0 0 1.62-.94l2.39.96a.5.5 0 0 0 .61-.22l1.92-3.32a.5.5 0 0 0-.12-.64ZM12 15.5A3.5 3.5 0 1 1 15.5 12 3.5 3.5 0 0 1 12 15.5Z"/>
          </svg>
        </button>
        <button class="cwb-icon" type="button" data-action="close" title="收起">×</button>
      </div>
    </header>
    <div class="cwb-body">
      <div class="cwb-status" data-role="status" data-kind="neutral">正在扫描当前页面…</div>

      <div class="cwb-stats">
        <div class="cwb-stat"><b data-stat="total">0</b><span>题目</span></div>
        <div class="cwb-stat"><b data-stat="ready">0</b><span>待填</span></div>
        <div class="cwb-stat"><b data-stat="missing">0</b><span>缺答案</span></div>
        <div class="cwb-stat"><b data-stat="filled">0</b><span>已填</span></div>
      </div>

      <input class="cwb-file" data-role="file" type="file" accept=".json,.txt,.csv,.tsv,text/plain,application/json" hidden />
      <div class="cwb-dropzone" data-role="dropzone" data-state="idle">
        <textarea class="cwb-textarea" data-role="answer-text" spellcheck="false"
          placeholder="粘贴 AI 返回的答案：JSON 数组，或逐行「1. B」"></textarea>
        <div class="cwb-dropzone-hint" data-role="drop-hint">也支持把 .json / .txt / .csv 文件拖进来，效果和粘贴一样</div>
        <div class="cwb-dropzone-file" data-role="file-name" hidden></div>
      </div>
      <div class="cwb-row">
        <button class="cwb-button cwb-button-primary" type="button" data-action="parse">解析并预览</button>
        <button class="cwb-button" type="button" data-action="copy-prompt">复制 AI 提示词</button>
        <button class="cwb-button" type="button" data-action="pick-file">导入文件</button>
      </div>

      <!-- 另一条作答路径：不粘贴、直接让模型给出答案。会联网，所以单独分隔并注明；
           未在设置里勾选「启用 AI 答题」时整块不显示，避免把用不到的功能堆在主界面 -->
      <div data-role="ai-main" hidden>
        <div class="cwb-divider"><span>或者让 AI 直接作答（需联网）</span></div>

        <div class="cwb-row">
          <button class="cwb-button" type="button" data-action="run-ai">AI 直连答题</button>
        </div>
        <p class="cwb-note" data-role="ai-hint" data-kind="warn" hidden></p>
      </div>

      <div class="cwb-plans">
        <div class="cwb-plan-grid" data-role="plans">
          <div class="cwb-empty">还没有回填计划</div>
        </div>
      </div>

      <div class="cwb-row">
        <button class="cwb-button cwb-button-primary" type="button" data-action="start">开始回填</button>
        <button class="cwb-button cwb-button-danger" type="button" data-action="stop" disabled>停止</button>
        <button class="cwb-button" type="button" data-action="export-answers" title="把当前答案导出为 JSON，可再次导入">导出答案</button>
      </div>

      <div class="cwb-log" data-role="log">就绪。</div>
    </div>

    <!-- 设置：独立一页，由标题栏的齿轮切进来，避免把主流程挤长 -->
    <section class="cwb-settings" data-role="settings" data-open="false" aria-label="设置">
      <div class="cwb-settings-head">
        <button class="cwb-back" type="button" data-action="close-settings">← 返回</button>
        <span class="cwb-settings-title">设置</span>
      </div>

      <div class="cwb-settings-body">
        <p class="cwb-group-title">回填</p>
        <div class="cwb-grid2">
          <label class="cwb-field"><span>每题延时（秒）</span>
            <input class="cwb-input" data-setting="delaySeconds" type="number" min="0.2" max="20" step="0.1" />
          </label>
          <label class="cwb-field"><span>拟人抖动</span>
            <input class="cwb-input" type="text" value="±40%（固定）" disabled />
          </label>
        </div>
        <label class="cwb-check"><input data-setting="skipAnswered" type="checkbox" /><span>跳过已有作答的题目</span></label>
        <label class="cwb-check"><input data-setting="dryRun" type="checkbox" /><span>仅预览，不写入页面</span></label>
      </div>

      <div class="cwb-settings-body">
        <p class="cwb-group-title">面板</p>
        <label class="cwb-check"><input data-setting="enableDrag" type="checkbox" /><span>按住标题栏可拖动面板</span></label>
        <label class="cwb-check"><input data-setting="rememberPanelPosition" type="checkbox" /><span>记住面板位置</span></label>
      </div>

      <div class="cwb-divider"><span>AI 直连接口</span></div>

      <div class="cwb-settings-body">
        <label class="cwb-check"><input data-setting="aiEnabled" type="checkbox" /><span>启用 AI 答题</span></label>
        <!-- 不启用时接口参数也收起来：勾选后才展开，设置页只留一个开关 -->
        <div class="cwb-ai-fields" data-role="ai-fields" hidden>
        <label class="cwb-field"><span>接口地址（OpenAI 兼容）</span>
          <input class="cwb-input" data-setting="aiEndpoint" type="text" spellcheck="false" />
        </label>
        <label class="cwb-field"><span>API Key（存在本机浏览器）</span>
          <input class="cwb-input" data-setting="aiKey" type="password" spellcheck="false" placeholder="sk-..." />
        </label>
        <div class="cwb-grid2">
          <label class="cwb-field"><span>模型</span>
            <input class="cwb-input" data-setting="aiModel" type="text" spellcheck="false" />
          </label>
          <label class="cwb-field"><span>每批题数</span>
            <input class="cwb-input" data-setting="aiBatch" type="number" min="1" max="50" step="1" />
          </label>
        </div>
        <p class="cwb-note">每批题数：一次请求打包几道题。题多时调小，回答更短、不易被截断或超时；题少可直接填实际题数，一次发完。</p>
        <p class="cwb-note" data-role="ai-endpoint-note" data-kind="info"></p>
        </div>
      </div>
    </section>

    <div class="cwb-footer">本地扫描与回填；仅「AI 直连」会把本批题目发到你填的接口</div>
  </section>`;
    }
    /**
     * 控制面板。
     *
     * 只负责渲染与收集输入，不碰业务：扫描、解析、回填都由 controller 驱动，
     * 面板通过回调把动作抛出去。这样面板可以在 Node 里单独测（linkedom 支持
     * shadow DOM 的 querySelector），业务逻辑也能脱离 UI 测。
     */
    class Panel {
        constructor(settings, callbacks) {
            this.logLines = [];
            this.launcherDrag = null;
            /** 当前忙碌态：没填 Key 的禁用要和「跑到一半不能点」叠加，两处得看到同一个值 */
            this.busyAction = null;
            this.onViewportResize = () => {
                this.updatePanelMaxHeight();
                if (!this.rememberPositionEnabled())
                    return;
                this.applyPosition((0, settings_1.loadPanelPosition)());
                this.applyLauncherPosition((0, settings_1.loadLauncherPosition)());
            };
            this.callbacks = callbacks;
            this.initialSettings = settings;
            this.host = document.createElement('div');
            this.host.id = 'chaoxing-work-backfill-root';
            // 有的学习通页面会把文档设成可编辑（designMode / 外层 contenteditable），
            // 那样面板里的按钮文字也会冒出文本插入符、甚至能被改动。
            // 显式声明「这块不可编辑」，并把浏览器翻译也挡在外面（翻译会替换文本节点）。
            this.host.setAttribute('contenteditable', 'false');
            this.host.setAttribute('spellcheck', 'false');
            this.host.setAttribute('translate', 'no');
            this.root = this.host.attachShadow({ mode: 'open' });
            this.root.innerHTML = template();
        }
        mount() {
            if (!this.host.isConnected)
                document.body.appendChild(this.host);
            this.syncSettings(this.initialSettings);
            this.bind();
            this.syncEnvironment();
            this.compensatePageZoom();
            this.bindDragging();
            this.bindLauncher();
            this.bindFileDrop();
            this.applyPosition((0, settings_1.loadPanelPosition)());
            this.applyLauncherPosition((0, settings_1.loadLauncherPosition)());
            // 少数宿主环境（无 DOM 的测试容器、部分沙箱代理）没有 window.addEventListener
            if (typeof window.addEventListener === 'function') {
                window.addEventListener('resize', this.onViewportResize);
            }
        }
        /**
         * 抵消页面的 zoom。
         *
         * 学习通答题页给 body 设了 `zoom: 1.5`（还有别的页面用 1.25 / 1.33）。zoom 是
         * 逐层相乘的，在面板上写 `zoom: 1` 并不能抵掉祖先的 1.5，面板会被整体放大，
         * 结果就是窄屏上撑出屏幕、按钮被裁掉。这里量一个 100px 探针算出真实系数，
         * 再给宿主设置 1/系数，让面板回到 1:1；同时用 JS 定 max-height，
         * 因为 zoom 容器里的 100vh 同样不可靠。
         */
        compensatePageZoom() {
            let ratio = 1;
            try {
                const probe = document.createElement('div');
                probe.style.cssText =
                    'position:absolute;left:0;top:0;width:100px;height:100px;visibility:hidden;pointer-events:none;';
                document.body.appendChild(probe);
                const measured = probe.getBoundingClientRect().width;
                document.body.removeChild(probe);
                if (measured > 0)
                    ratio = measured / 100;
            }
            catch {
                ratio = 1;
            }
            const usable = Number.isFinite(ratio) && ratio > 0.2 ? ratio : 1;
            this.host.style.zoom = Math.abs(usable - 1) > 0.01 ? String(1 / usable) : '';
            this.updatePanelMaxHeight();
        }
        /**
         * 面板高度上限。
         *
         * 默认是底部锚定（CSS bottom:96px），上方留 120px；一旦被拖动过就改成 top 定位，
         * 此时上限要跟着 top 算，否则内容一长、面板就会伸出屏幕底部够不到页脚。
         */
        updatePanelMaxHeight() {
            const panel = this.root.querySelector('[data-role="panel"]');
            if (!panel)
                return;
            const viewportHeight = window.innerHeight || 800;
            const inlineTop = Number.parseFloat(panel.style.top);
            const reserved = Number.isFinite(inlineTop) ? inlineTop + 12 : 120;
            panel.style.maxHeight = `${Math.max(320, Math.round(viewportHeight - reserved))}px`;
        }
        /**
         * 同页可能同时装着「题目导出」脚本，它固定在右上角的竖排入口会盖住本面板。
         * 检测到它的宿主节点就把面板整体左移（纯 CSS 属性切换，不改布局逻辑）。
         */
        syncEnvironment() {
            const exportHost = document.getElementById('chaoxing-work-export-root');
            if (!exportHost) {
                this.host.removeAttribute('data-offset');
                return;
            }
            // 按导出脚本入口的真实位置让位：它的面板是 0 高度的宿主 div，直接量宿主没用，
            // 要量 shadow 里的启动按钮；拿不到就退回经验值 78px
            let offset = 104;
            try {
                const launcher = exportHost.shadowRoot?.querySelector('.cwe-launcher') ??
                    exportHost.querySelector('.cwe-launcher');
                const rect = launcher?.getBoundingClientRect();
                if (rect && rect.width > 0) {
                    offset = (window.innerWidth || 0) - rect.left + 10;
                }
            }
            catch {
                offset = 104;
            }
            this.host.style.setProperty('--cwb-offset-right', `${Math.round(offset)}px`);
            this.host.setAttribute('data-offset', 'true');
        }
        destroy() {
            if (typeof window.removeEventListener === 'function') {
                window.removeEventListener('resize', this.onViewportResize);
            }
            this.host.remove();
        }
        /**
         * 按住标题栏拖动面板（移植自「题目导出」脚本）。
         *
         * 用 pointer events + pointer capture，拖到面板外也不丢事件；标题栏上的按钮被排除，
         * 否则点关闭会变成一次 0 距离拖动。松手才写 localStorage。
         */
        bindDragging() {
            const panel = this.root.querySelector('[data-role="panel"]');
            const header = this.root.querySelector('.cwb-header');
            if (!panel || !header)
                return;
            (0, drag_1.makeDraggable)({
                handle: header,
                target: panel,
                enabled: () => this.dragEnabled(),
                markDragging: true,
                onFinish: (position) => {
                    if (this.rememberPositionEnabled())
                        (0, settings_1.savePanelPosition)(position);
                    else
                        (0, settings_1.clearPanelPosition)();
                    this.updatePanelMaxHeight();
                },
            });
            this.syncDragCursor();
        }
        /**
         * 输入区同时是拖放区：拖入文件等于粘贴内容，只有「导入文件」按钮会拉起资源管理器。
         *
         * 原生 file input 的整块区域都能点开对话框，和「拖到这里」的预期冲突，
         * 所以把 input 藏起来当按钮的代理，dropzone 自己处理 drag 事件。
         * dragover 必须 preventDefault，否则浏览器会把文件当页面打开、直接跳出学习通；
         * 但只接管带 Files 的拖拽——拖一段选中的文字进来仍然交给浏览器插入。
         */
        bindFileDrop() {
            const zone = this.root.querySelector('[data-role="dropzone"]');
            if (!zone)
                return;
            const hint = this.root.querySelector('[data-role="drop-hint"]');
            const idleHint = hint?.textContent ?? '';
            const hasFiles = (event) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
            const highlight = (on) => {
                zone.dataset.state = on ? 'over' : 'idle';
                // 悬停时把说明换成动作提示：用户不用猜松手会发生什么
                if (hint)
                    hint.textContent = on ? '松手导入这个文件（等价于粘贴）' : idleHint;
            };
            for (const type of ['dragenter', 'dragover']) {
                zone.addEventListener(type, (event) => {
                    if (!hasFiles(event))
                        return;
                    event.preventDefault();
                    event.stopPropagation();
                    if (event.dataTransfer)
                        event.dataTransfer.dropEffect = 'copy';
                    highlight(true);
                });
            }
            zone.addEventListener('dragleave', (event) => {
                // 移到子元素上也会触发 dragleave：relatedTarget 还在区域内就不复位
                const next = event.relatedTarget;
                if (!next || !zone.contains(next))
                    highlight(false);
            });
            zone.addEventListener('drop', (event) => {
                // 文字/链接的拖放照旧交给 textarea 自己处理
                if (!hasFiles(event))
                    return;
                event.preventDefault();
                event.stopPropagation();
                highlight(false);
                const file = event.dataTransfer?.files?.[0];
                if (file)
                    this.acceptFile(file);
            });
            // 掉在面板其他地方（标题栏、表格、日志……）时，浏览器默认会直接打开这个文件，
            // 学习通页面会被替换掉、答题进度可能丢。这里拦下来并提示该往哪拖。
            // dropzone 自己的 drop 已经 stopPropagation，所以这里只会收到「没对准」的那些。
            this.host.addEventListener('dragover', (event) => {
                if (hasFiles(event))
                    event.preventDefault();
            });
            this.host.addEventListener('drop', (event) => {
                if (!hasFiles(event))
                    return;
                event.preventDefault();
                this.setStatus('把文件拖到「粘贴答案」的输入框里才会导入', 'warn');
            });
        }
        /** 选文件与拖文件共用的入口：先校验扩展名，再显示文件名并回调 */
        acceptFile(file) {
            if (!/\.(?:json|txt|csv|tsv)$/iu.test(file.name)) {
                this.setStatus(`不支持 ${file.name}：请用 .json / .txt / .csv 文件`, 'warn');
                return;
            }
            const label = this.root.querySelector('[data-role="file-name"]');
            if (label) {
                label.textContent = `已导入：${file.name}`;
                label.title = file.name;
                label.hidden = false;
            }
            this.callbacks.onFile(file);
        }
        /**
         * 入口浮标：点一下展开面板，按住拖走。
         *
         * 浮标本身是按钮，因此拖动有 5px 阈值——没超过阈值就交给 click 打开面板，
         * 超过了则置 `wasDragged`，由 click 拦截，避免「拖完顺手把面板也打开」。
         */
        bindLauncher() {
            const launcher = this.root.querySelector('[data-role="launcher"]');
            if (!launcher)
                return;
            this.launcherDrag = (0, drag_1.makeDraggable)({
                handle: launcher,
                target: launcher,
                enabled: () => this.dragEnabled(),
                threshold: 5,
                minVisibleY: launcher.offsetHeight || 44,
                onFinish: (position) => {
                    if (this.rememberPositionEnabled())
                        (0, settings_1.saveLauncherPosition)(position);
                    else
                        (0, settings_1.clearLauncherPosition)();
                },
            });
            // 拖动后紧跟的 click 不应展开面板
            launcher.addEventListener('click', (event) => {
                if (this.launcherDrag?.wasDragged()) {
                    this.launcherDrag.reset();
                    event.preventDefault();
                    event.stopPropagation();
                }
            }, { capture: true });
        }
        /** 恢复 / 清除面板位置；position 为 null 时回到默认的右上角锚点 */
        applyPosition(position) {
            const panel = this.root.querySelector('[data-role="panel"]');
            if (!panel)
                return;
            if (!position || !this.rememberPositionEnabled()) {
                // bottom 也要清：拖动时被改成 auto，不清就回不到 CSS 的 bottom:96px 锚点
                for (const property of ['left', 'top', 'right', 'bottom'])
                    panel.style.removeProperty(property);
                this.updatePanelMaxHeight();
                return;
            }
            // 关键：top 与 CSS 的 bottom:96px 同时存在时，height:auto 会被拉伸到两者之间，
            // 面板底部就出现一大片空白（拖动一次反而好了，因为拖动会清掉 bottom）。
            // 所以恢复位置必须显式把 bottom 设成 auto，让高度回到内容高度。
            const rectangle = panel.getBoundingClientRect();
            const width = rectangle.width || panel.offsetWidth || 440;
            const height = rectangle.height || panel.offsetHeight || 0;
            const left = Math.min(Math.max(0, position.left), Math.max(0, (window.innerWidth || 0) - width));
            const available = Math.max(0, (window.innerHeight || 0) - Math.min(height, window.innerHeight || 0));
            const top = Math.min(Math.max(0, position.top), available);
            panel.style.left = `${Math.round(left)}px`;
            panel.style.top = `${Math.round(top)}px`;
            panel.style.right = 'auto';
            panel.style.bottom = 'auto';
            this.updatePanelMaxHeight();
        }
        /** 浮标位置：没有记录时回到 CSS 默认的右下角 */
        applyLauncherPosition(position) {
            const launcher = this.root.querySelector('[data-role="launcher"]');
            if (!launcher)
                return;
            if (!position || !this.rememberPositionEnabled()) {
                launcher.style.removeProperty('left');
                launcher.style.removeProperty('top');
                launcher.style.removeProperty('right');
                launcher.style.removeProperty('bottom');
                return;
            }
            const size = launcher.offsetWidth || 44;
            const left = Math.min(Math.max(0, position.left), Math.max(0, (window.innerWidth || 0) - size));
            const top = Math.min(Math.max(0, position.top), Math.max(0, (window.innerHeight || 0) - size));
            launcher.style.left = `${Math.round(left)}px`;
            launcher.style.top = `${Math.round(top)}px`;
            launcher.style.right = 'auto';
            launcher.style.bottom = 'auto';
        }
        /**
         * 设置是独立一页，和主界面互斥：面板本体留着（header/footer 不动），只换中间内容。
         * 这样齿轮点进去看到的是完整设置页，返回键一键回到主流程。
         */
        openSettings() {
            this.attr('panel', 'data-view', 'settings');
            this.attr('settings', 'data-open', 'true');
        }
        closeSettings() {
            this.attr('panel', 'data-view', 'main');
            this.attr('settings', 'data-open', 'false');
        }
        dragEnabled() {
            return this.root.querySelector('[data-setting="enableDrag"]')?.checked ?? true;
        }
        rememberPositionEnabled() {
            return (this.root.querySelector('[data-setting="rememberPanelPosition"]')?.checked ?? true);
        }
        syncDragCursor() {
            const header = this.root.querySelector('.cwb-header');
            header?.setAttribute('data-draggable', this.dragEnabled() ? 'true' : 'false');
        }
        open() {
            this.syncEnvironment();
            this.attr('panel', 'data-open', 'true');
            this.setLauncherVisible(false);
            this.callbacks.onOpen?.();
        }
        close() {
            this.attr('panel', 'data-open', 'false');
            // 收起时回到主界面：下次点浮标展开应该看到题目与按钮，而不是上次停在的设置页
            this.closeSettings();
            this.setLauncherVisible(true);
        }
        /** 用 property 而不是 hidden="false"：布尔属性只要存在就会被 [hidden] 命中 */
        setLauncherVisible(visible) {
            const launcher = this.root.querySelector('[data-role="launcher"]');
            if (launcher)
                launcher.hidden = !visible;
        }
        attr(role, name, value) {
            const element = this.root.querySelector(`[data-role="${role}"]`);
            element?.setAttribute(name, value);
        }
        bind() {
            this.root.addEventListener('click', (event) => {
                const target = event.target;
                if (!target)
                    return;
                const launcher = target.closest('[data-role="launcher"]');
                if (launcher) {
                    this.open();
                    return;
                }
                const action = target.closest('[data-action]')?.dataset.action;
                if (!action)
                    return;
                switch (action) {
                    case 'close':
                        this.close();
                        break;
                    case 'open-settings':
                        this.openSettings();
                        break;
                    case 'close-settings':
                        this.closeSettings();
                        break;
                    case 'parse':
                        this.callbacks.onParse(this.readText(), 'paste');
                        break;
                    case 'copy-prompt':
                        this.callbacks.onCopyPrompt();
                        break;
                    case 'run-ai':
                        this.callbacks.onRunAi();
                        break;
                    case 'start':
                        this.callbacks.onStart();
                        break;
                    case 'stop':
                        this.callbacks.onStop();
                        break;
                    case 'export-answers':
                        this.callbacks.onExport?.();
                        break;
                    case 'pick-file':
                        this.root.querySelector('[data-role="file"]')?.click();
                        break;
                    default:
                        break;
                }
            });
            this.root.addEventListener('input', (event) => {
                const target = event.target;
                if (!target?.matches('[data-setting]'))
                    return;
                if (target.matches('[data-setting="aiEndpoint"]'))
                    this.syncAiEndpointNote();
                if (target.matches('[data-setting="aiEndpoint"], [data-setting="aiKey"], [data-setting="aiModel"], [data-setting="aiEnabled"]')) {
                    this.syncAiHint();
                    this.syncAiButton();
                }
            });
            this.root.addEventListener('change', (event) => {
                const target = event.target;
                if (!target)
                    return;
                if (target.matches('[data-role="file"]')) {
                    const input = target;
                    const file = input.files?.[0];
                    // 清空 value：否则再选「同一个文件」不会触发 change，用户会以为没反应
                    input.value = '';
                    if (file)
                        this.acceptFile(file);
                    return;
                }
                if (target.matches('[data-setting]')) {
                    this.callbacks.onSettingsChange(this.readSettings());
                    if (target.matches('[data-setting="enableDrag"]'))
                        this.syncDragCursor();
                    if (target.matches('[data-setting="rememberPanelPosition"]')) {
                        this.applyPosition(target.checked ? (0, settings_1.loadPanelPosition)() : null);
                    }
                    if (target.matches('[data-setting="aiEnabled"]')) {
                        this.syncAiVisibility();
                        this.syncAiHint();
                        this.syncAiButton();
                    }
                }
            });
        }
        setStatus(text, kind = 'neutral') {
            const element = this.root.querySelector('[data-role="status"]');
            if (!element)
                return;
            element.textContent = text;
            element.dataset.kind = kind;
        }
        setStats(stats) {
            const write = (name, value) => {
                const element = this.root.querySelector(`[data-stat="${name}"]`);
                if (element)
                    element.textContent = String(value);
            };
            write('total', stats.total);
            write('ready', stats.ready);
            write('missing', stats.missing);
            write('filled', stats.filled);
        }
        /**
         * 回填状态区：一格一道题，颜色即状态。
         *
         * 题目一多，逐行表格在窄面板里要滚很久才能看出「哪几道没答案」；
         * 换成方阵后整卷一眼扫完，题型/答案/原因收进 title，需要细看时悬停即可。
         */
        renderPlans(rows, total) {
            const list = this.root.querySelector('[data-role="plans"]');
            if (!list)
                return;
            if (rows.length === 0) {
                list.innerHTML = '<div class="cwb-empty">还没有回填计划</div>';
                return;
            }
            const visible = rows.slice(0, 200);
            const html = visible
                .map((row) => {
                const title = [
                    `第 ${row.number} 题`,
                    row.kind,
                    row.answer || '空答案',
                    STATUS_TEXT[row.status],
                    row.note,
                ]
                    .filter(Boolean)
                    .join(' · ');
                const filled = row.filled ? ' data-filled="true"' : '';
                return `<span class="cwb-chip" data-status="${row.status}"${filled} title="${escapeHtml(title)}">${escapeHtml(row.number)}</span>`;
            })
                .join('');
            const more = total > visible.length ? `<div class="cwb-empty">还有 ${total - visible.length} 道未显示</div>` : '';
            list.innerHTML = html + more;
        }
        log(text, kind = 'neutral') {
            // 连续重复的同一行（例如刚挂载就展开面板触发了两次扫描）没有信息量，折叠掉
            const last = this.logLines[this.logLines.length - 1];
            if (last && last.text === text && last.kind === kind)
                return;
            this.logLines.push({ text, kind });
            if (this.logLines.length > 200)
                this.logLines = this.logLines.slice(-200);
            this.renderLog();
        }
        renderLog() {
            const element = this.root.querySelector('[data-role="log"]');
            if (!element)
                return;
            element.innerHTML = this.logLines
                .map(({ text, kind }) => {
                const className = kind === 'ok' ? 'is-ok' : kind === 'error' ? 'is-err' : kind === 'warn' ? 'is-warn' : '';
                return className ? `<span class="${className}">${escapeHtml(text)}</span>` : escapeHtml(text);
            })
                .join('\n');
            // 只有真的超出高度才滚到底。差一两像素时强行设置 scrollTop 会让首行被切掉半个字，
            // 页面又带 zoom 的缩放下这半行还可能被画到框外，看着像面板上多了一条残影。
            if (element.scrollHeight > element.clientHeight + 1)
                element.scrollTop = element.scrollHeight;
            else
                element.scrollTop = 0;
        }
        setBusy(action) {
            this.busyAction = action;
            const busy = action !== null;
            this.root.querySelectorAll('[data-action]').forEach((button) => {
                const name = button.dataset.action;
                if (name === 'stop') {
                    button.disabled = !busy;
                    return;
                }
                // 收起与设置入口任何时候都能点：跑到一半想改延时也拦不住
                if (name === 'close' || name === 'open-settings' || name === 'close-settings')
                    return;
                // AI 直连需要「启用 AI 答题」已勾选且有 Key：任一不满足直接置灰，忙碌态解除后也不能顺手点亮
                if (name === 'run-ai') {
                    button.disabled = busy || !this.readChecked('aiEnabled') || !this.readInput('aiKey');
                    return;
                }
                button.disabled = busy;
            });
            if (action === 'fill')
                this.setStatus('正在逐题回填，可随时点「停止」…');
            if (action === 'ai')
                this.setStatus('正在请求大模型…');
        }
        readText() {
            return this.root.querySelector('[data-role="answer-text"]')?.value ?? '';
        }
        writeText(text) {
            const element = this.root.querySelector('[data-role="answer-text"]');
            if (element)
                element.value = text;
        }
        readSettings() {
            const value = (name) => this.root.querySelector(`[data-setting="${name}"]`)?.value ?? '';
            const checked = (name) => this.root.querySelector(`[data-setting="${name}"]`)?.checked ?? false;
            const delaySeconds = Number.parseFloat(value('delaySeconds')) || 1.2;
            return {
                delayMs: Math.round(Math.min(20, Math.max(0.2, delaySeconds)) * 1000),
                skipAnswered: checked('skipAnswered'),
                dryRun: checked('dryRun'),
                aiEnabled: checked('aiEnabled'),
                aiEndpoint: value('aiEndpoint').trim(),
                aiKey: value('aiKey').trim(),
                aiModel: value('aiModel').trim(),
                aiBatch: Math.min(50, Math.max(1, Number.parseInt(value('aiBatch'), 10) || 12)),
                enableDrag: checked('enableDrag'),
                rememberPanelPosition: checked('rememberPanelPosition'),
            };
        }
        syncSettings(settings) {
            this.initialSettings = settings;
            const setValue = (name, inputValue) => {
                const element = this.root.querySelector(`[data-setting="${name}"]`);
                if (element)
                    element.value = inputValue;
            };
            const setChecked = (name, checked) => {
                const element = this.root.querySelector(`[data-setting="${name}"]`);
                if (element)
                    element.checked = checked;
            };
            setValue('delaySeconds', (settings.delayMs / 1000).toFixed(1));
            setValue('aiEndpoint', settings.aiEndpoint);
            setValue('aiKey', settings.aiKey);
            setValue('aiModel', settings.aiModel);
            setValue('aiBatch', String(settings.aiBatch));
            setChecked('skipAnswered', settings.skipAnswered);
            setChecked('dryRun', settings.dryRun);
            setChecked('aiEnabled', settings.aiEnabled);
            setChecked('enableDrag', settings.enableDrag);
            setChecked('rememberPanelPosition', settings.rememberPanelPosition);
            this.syncDragCursor();
            this.syncAiEndpointNote();
            this.syncAiVisibility();
            this.syncAiHint();
            this.syncAiButton();
        }
        readInput(name) {
            return this.root.querySelector(`[data-setting="${name}"]`)?.value.trim() ?? '';
        }
        readChecked(name) {
            return this.root.querySelector(`[data-setting="${name}"]`)?.checked ?? false;
        }
        /**
         * AI 相关组件的显隐：没勾选「启用 AI 答题」时，主界面的 AI 直连区块（分隔线 + 按钮 + 提示）
         * 和设置页里的接口参数都不显示，只留一个启用开关；勾选后立即出现。
         */
        syncAiVisibility() {
            const enabled = this.readChecked('aiEnabled');
            const main = this.root.querySelector('[data-role="ai-main"]');
            if (main)
                main.hidden = !enabled;
            const fields = this.root.querySelector('[data-role="ai-fields"]');
            if (fields)
                fields.hidden = !enabled;
        }
        /**
         * 主界面上「AI 直连答题」下面那行小字：配置齐了就不占位，缺什么才提示并指向齿轮。
         * 配置本身搬进设置页后，这里是唯一的「能不能直连」信号；先看是否启用，再看 Key 与接口地址。
         */
        syncAiHint() {
            const hint = this.root.querySelector('[data-role="ai-hint"]');
            if (!hint)
                return;
            // 未启用时整块 AI 区块都不显示，提示自然也不该占内容
            if (!this.readChecked('aiEnabled')) {
                hint.textContent = '';
                hint.hidden = true;
                return;
            }
            const endpoint = (0, hosts_2.checkAiEndpoint)(this.readInput('aiEndpoint'));
            const missing = !this.readInput('aiKey')
                ? '未填 API Key'
                : endpoint.ok
                    ? ''
                    : endpoint.reason?.includes('还没有填写')
                        ? '未填接口地址'
                        : '接口地址需修正';
            if (!missing) {
                hint.textContent = '';
                hint.hidden = true;
                return;
            }
            hint.textContent = `${missing}，点右上角设置（齿轮）填写`;
            hint.hidden = false;
        }
        /** 控制器报错时把用户送到设置页：接口配置已经全都在那一页里 */
        expandAiConfig() {
            this.openSettings();
        }
        /**
         * 「AI 直连答题」的可用性：必须先在设置里勾选「启用 AI 答题」并填好 API Key，否则置灰。
         *
         * 两项缺一不可：避免用户只是配置了接口就误点发请求；直接把不可用和原因写在按钮上，
         * 配合下面那行提示文字，一眼就知道缺什么。忙碌态归 setBusy 管，这里只叠加配置条件。
         */
        syncAiButton() {
            const button = this.root.querySelector('[data-action="run-ai"]');
            if (!button)
                return;
            const enabled = this.readChecked('aiEnabled');
            const hasKey = Boolean(this.readInput('aiKey'));
            const locked = !enabled || !hasKey;
            button.dataset.locked = String(locked);
            button.title = !enabled
                ? '未启用 AI 答题：点右上角设置（齿轮）勾选「启用 AI 答题」'
                : !hasKey
                    ? '未填 API Key：点右上角设置（齿轮）填写后再用'
                    : '';
            button.disabled = locked || this.busyAction !== null;
        }
        /**
         * AI 直连的「数据去哪」提示。
         *
         * 审核与用户都会问同一件事：到底把什么发到了哪里。这里用当前输入实时回答，
         * 填了白名单外的域名就直接把拒绝原因摆在按钮上方，而不是等点了才报错。
         */
        syncAiEndpointNote() {
            const note = this.root.querySelector('[data-role="ai-endpoint-note"]');
            if (!note)
                return;
            const endpoint = this.root.querySelector('[data-setting="aiEndpoint"]')?.value ?? '';
            const check = (0, hosts_2.checkAiEndpoint)(endpoint);
            // 正常时不显示说明（数据去向写在 README）；只有地址不合法才占位报错
            note.dataset.kind = check.ok ? 'info' : 'error';
            note.title = `允许的接口域名：${hosts_2.AI_ALLOWED_HOSTS.join('、')}`;
            note.textContent = check.ok ? '' : check.reason ?? '';
            note.hidden = check.ok;
        }
    }
    exports.Panel = Panel;
    function escapeHtml(value) {
        return value
            .replace(/&/gu, '&amp;')
            .replace(/</gu, '&lt;')
            .replace(/>/gu, '&gt;')
            .replace(/"/gu, '&quot;');
    }
});
define("application/controller", ["require", "exports", "domain/types", "answers/parse", "answers/export", "answers/match", "answers/prompt", "ai/client", "extractors/scan", "extractors/task-tabs", "extractors/review", "fill/engine", "fill/dom-actions", "infrastructure/clipboard", "infrastructure/download", "infrastructure/settings", "utils/async", "utils/text"], function (require, exports, types_5, parse_2, export_2, match_1, prompt_2, client_1, scan_2, task_tabs_1, review_1, engine_1, dom_actions_4, clipboard_1, download_1, settings_2, async_2, text_16) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.AppController = void 0;
    // 切到题目任务卡后，答题 iframe 是异步加载 + 分批渲染的，最多等这么久
    const QUESTION_LOAD_TIMEOUT_MS = 9000;
    // 解析页检测轮询间隔：题目 iframe 异步加载、重做/切章节也是局部刷新，用轻量轮询兜住
    const REVIEW_WATCH_INTERVAL_MS = 1000;
    function planRow(plan, filled) {
        const { target } = plan;
        // 判断题显示「正确/错误」比显示 A/B 直观：页面上本来就是这两个词
        const judgeText = target.kind === 'judge' && plan.keys.length === 1
            ? target.options.find((option) => option.key === plan.keys[0])?.text
            : '';
        const answer = target.kind === 'blank'
            ? plan.values.filter(Boolean).join('｜')
            : target.kind === 'essay'
                ? plan.text
                : judgeText || plan.keys.join('');
        return {
            number: target.number === null ? '?' : String(target.number),
            kind: types_5.QUESTION_KIND_LABELS[target.kind],
            answer: (0, text_16.truncate)(answer || (plan.answer?.answer ?? ''), 26),
            status: plan.status,
            note: plan.note,
            filled,
        };
    }
    /**
     * 应用编排：扫描 → 解析答案 → 生成计划 → 执行回填。
     *
     * 面板只发动作、不做判断；所有状态（当前题目、题库、计划、运行标记）都收在这里，
     * 避免「面板以为在跑、实际已停」这类双份状态不同步的问题。
     */
    class AppController {
        constructor(panel, settings) {
            this.scan = { targets: [], title: '', pageKind: 'unknown', frame: null };
            this.bank = null;
            this.plans = [];
            this.running = false;
            this.stopRequested = false;
            /**
             * 本次运行已成功写入的题目，按 target.id 记。
             *
             * 用 id 而不是计划对象：改设置会重建计划（buildPlans 产出新对象），
             * 用对象身份记会让「已填」在重建后凭空消失。
             */
            this.filledIds = new Set();
            /** 上一次自动填进粘贴区的解析页答案文本：用于判断用户有没有手工改过输入框 */
            this.autoAnswerText = '';
            this.reviewTimer = null;
            /**
             * 扫描解析页并把正确答案写进「粘贴答案」输入框。
             *
             * 只在以下情况写：输入框为空，或内容仍是上次自动填入的文本（用户没改过）。
             * 用户手工粘贴 / 编辑的内容绝不被覆盖；普通答题页 / 重做页扫描不到「正确答案」
             * 时直接返回，清空后的粘贴区保留上一次自动填入的答案。
             */
            this.syncReviewAnswers = () => {
                const result = (0, review_1.readReviewAnswers)(document);
                if (result.answers.length === 0)
                    return;
                const current = this.panel.readText();
                if (current.trim() && current !== this.autoAnswerText)
                    return;
                const text = (0, review_1.buildReviewAnswerText)(result, result.title || this.scan.title);
                if (text === this.autoAnswerText)
                    return;
                this.autoAnswerText = text;
                this.panel.writeText(text);
                const missing = Math.max(0, result.total - result.answers.length);
                this.panel.setStatus(`解析页：已自动读取 ${result.answers.length} 道正确答案放进答案粘贴区${missing > 0 ? `（另有 ${missing} 道没找到正确答案）` : ''}；点页面上的「重做」后再点「开始回填」即可`, 'ok');
                this.panel.log(`解析页：自动读取正确答案 ${result.answers.length} 道并填入粘贴区`, 'ok');
            };
            /** 面板被展开时调用：还没生成过计划就顺手扫一遍，避免看到空面板 */
            this.onPanelOpen = () => {
                // 启动时已经扫过一次，展开面板不该再扫一遍（日志会出现两条一模一样的
                // 「重新扫描完成」）。只有当初一题都没扫到时才补扫一次，应对页面加载较慢的情况。
                if (this.scan.targets.length > 0)
                    return;
                if (!(0, scan_2.isStudyShell)(document)) {
                    this.rescan();
                    return;
                }
                // 章节练习 / 测验页：默认可能停在「视频」卡，题目 iframe 还没加载 —— 自动点开题目卡
                void this.ensureQuestionsLoaded().then((ok) => {
                    if (ok) {
                        this.rescan();
                        return;
                    }
                    if (this.scan.targets.length === 0) {
                        this.panel.setStatus('没有等到题目：当前章节可能只有视频 / 文档，或任务卡里没有「章节练习 / 测验 / 作业」', 'warn');
                    }
                });
            };
            this.rescan = () => {
                this.scan = (0, scan_2.scanAllFrames)(document);
                this.panel.syncEnvironment();
                this.filledIds.clear();
                if (this.bank)
                    this.rebuildPlans(false);
                else
                    this.updateStats();
                const { targets } = this.scan;
                const fillable = targets.filter((target) => target.fillable).length;
                if (targets.length > 0) {
                    this.panel.setStatus(fillable > 0
                        ? `已识别 ${targets.length} 道题，其中 ${fillable} 道可回填${this.settings.dryRun ? '（仅预览模式）' : ''}`
                        : `识别到 ${targets.length} 道题，但没有可写入的作答控件：这多半是已批阅/预览视图，请回到答题页再试`, fillable > 0 ? 'ok' : 'warn');
                }
                this.panel.log(`重新扫描完成：${targets.length} 道题，可回填 ${fillable} 道`);
                this.syncReviewAnswers();
            };
            this.parseText = (text, source, autoStart = false) => {
                // 每次解析都重扫一遍：切章节是 AJAX 局部刷新（URL 不变、脚本不重跑），
                // 旧 scan 里的题目容器可能已经被销毁
                this.scan = (0, scan_2.scanAllFrames)(document);
                if (this.scan.targets.length > 0) {
                    // 已经能看到题目：同步走完，点击「解析并预览」立刻出结果
                    this.applyParsedText(text, source, autoStart);
                    return;
                }
                void this.ensureQuestionsLoaded().then((ok) => {
                    if (!ok || this.scan.targets.length === 0) {
                        this.panel.setStatus((0, scan_2.isStudyShell)(document)
                            ? '当前章节没有找到题目：请确认任务卡里有「练习 / 测验 / 作业」并能打开'
                            : '当前页面没有识别到题目，无法生成回填计划', 'error');
                        return;
                    }
                    this.applyParsedText(text, source, autoStart);
                });
            };
            /**
             * 导出当前计划里的答案。
             *
             * 只导「有答案」的题，格式与 README 约定的 JSON 一致（`{ title, answers: [] }`），
             * 导出的文件可以直接用「导入文件」再读回来。浏览器不支持下载时退回复制到剪贴板。
             */
            this.exportAnswers = async () => {
                const data = (0, export_2.buildAnswerExport)(this.plans, this.scan.title);
                if (!data) {
                    this.panel.setStatus('没有可导出的答案：先解析答案或完成一次 AI 直连', 'warn');
                    return;
                }
                const text = (0, export_2.serializeAnswerExport)(data);
                const name = (0, export_2.exportFileName)(data.title);
                if ((0, download_1.downloadText)(name, text)) {
                    this.panel.setStatus(`已导出 ${data.answers.length} 条答案：${name}`, 'ok');
                    this.panel.log(`导出答案 ${data.answers.length} 条 → ${name}`, 'ok');
                    return;
                }
                const copied = await (0, clipboard_1.copyText)(text);
                this.panel.setStatus(copied ? '当前环境不支持下载，已把答案 JSON 复制到剪贴板' : '导出失败：请点「复制 AI 提示词」旁的文本框手动复制', copied ? 'warn' : 'error');
            };
            this.copyPrompt = async () => {
                const ready = this.scan.targets.some((target) => target.fillable);
                if (!ready && (await this.ensureQuestionsLoaded()))
                    this.rescan();
                const targets = this.scan.targets.filter((target) => target.fillable);
                if (targets.length === 0) {
                    this.panel.setStatus('当前页面没有可作答的题目，无法生成提示词', 'warn');
                    return;
                }
                const prompt = (0, prompt_2.buildClipboardPrompt)(targets);
                const ok = await (0, clipboard_1.copyText)(prompt);
                if (ok) {
                    this.panel.setStatus(`已复制 ${targets.length} 道题的提示词，粘贴给任意大模型再把 JSON 贴回来`, 'ok');
                    this.panel.log(`提示词已复制（${prompt.length} 字）`, 'ok');
                }
                else {
                    this.panel.setStatus('复制失败，请手动选中文本复制', 'error');
                    this.panel.writeText(prompt);
                }
            };
            this.runAi = async () => {
                if (this.running)
                    return;
                if (!this.scan.targets.length) {
                    if (await this.ensureQuestionsLoaded())
                        this.rescan();
                }
                const targets = this.scan.targets.filter((target) => target.fillable);
                if (targets.length === 0) {
                    this.panel.setStatus('当前页面没有可作答的题目', 'warn');
                    return;
                }
                if (!this.settings.aiEnabled) {
                    this.panel.expandAiConfig();
                    this.panel.setStatus('请先在设置里勾选「启用 AI 答题」', 'error');
                    return;
                }
                if (!this.settings.aiKey.trim()) {
                    this.panel.expandAiConfig();
                    this.panel.setStatus('请先在「AI 直连」里填写 API Key', 'error');
                    return;
                }
                this.running = true;
                this.stopRequested = false;
                this.panel.setBusy('ai');
                try {
                    const { bank, errors } = await (0, client_1.fetchAiAnswers)({
                        endpoint: this.settings.aiEndpoint,
                        apiKey: this.settings.aiKey,
                        model: this.settings.aiModel,
                        batchSize: this.settings.aiBatch,
                    }, targets, {
                        onProgress: (message) => this.panel.log(message),
                        shouldStop: () => this.stopRequested,
                    });
                    for (const error of errors)
                        this.panel.log(error, 'error');
                    if (bank.items.length === 0) {
                        this.panel.setStatus('AI 没有返回可用答案，请检查接口与 Key', 'error');
                        return;
                    }
                    this.bank = bank;
                    this.panel.log(`AI 返回 ${bank.items.length} 条答案`, 'ok');
                    this.rebuildPlans(true);
                }
                catch (error) {
                    // 地址不在白名单、Key 为空等都在发请求前抛错，必须显示出来，
                    // 否则按钮点了像没反应；同时把配置区展开，指向该改的地方
                    const message = error instanceof Error ? error.message : String(error);
                    this.panel.expandAiConfig();
                    this.panel.setStatus(`AI 请求没有发出：${message}`, 'error');
                    this.panel.log(`AI 请求没有发出：${message}`, 'error');
                    return;
                }
                finally {
                    this.running = false;
                    this.panel.setBusy(null);
                }
                if (this.plans.some((plan) => plan.status === 'ready'))
                    await this.runFill();
            };
            this.startFill = () => {
                if (this.plans.length === 0) {
                    const text = this.panel.readText().trim();
                    if (!text) {
                        this.panel.setStatus('还没有回填计划：请先粘贴答案、导入文件，或点「复制 AI 提示词」', 'warn');
                        return;
                    }
                    this.parseText(text, 'paste', true);
                    return;
                }
                void this.startPlans();
            };
            this.stop = () => {
                if (!this.running)
                    return;
                this.stopRequested = true;
                this.panel.log('已请求停止，正在结束当前题目…', 'warn');
            };
            this.updateSettings = (settings) => {
                this.settings = (0, settings_2.saveSettings)(settings);
                if (this.bank)
                    this.rebuildPlans(false);
                else
                    this.updateStats();
            };
            this.handleFile = async (file) => {
                try {
                    const text = await file.text();
                    // 导入只是把文件内容放进输入框：与粘贴走同一条解析路径，用户也能先看一眼再解析
                    this.panel.writeText(text);
                    this.panel.log(`已导入 ${file.name}（${text.length} 字），内容已放进「粘贴答案」的输入框`, 'ok');
                    this.parseText(text, file.name);
                }
                catch (error) {
                    this.panel.setStatus(`读取文件失败：${error.message}`, 'error');
                }
            };
            this.panel = panel;
            this.settings = settings ?? (0, settings_2.loadSettings)();
        }
        start() {
            this.panel.mount();
            this.rescan();
            this.panel.log(`页面：${this.scan.title || '未识别标题'}（${this.scan.targets.length} 道题）`);
            if (this.scan.targets.length === 0) {
                this.panel.setStatus((0, scan_2.isStudyShell)(document)
                    ? '学习页面：题目还没加载。点开面板、点「复制 AI 提示词」或粘贴答案时，会自动切到题目任务卡并等待题目出现'
                    : '当前页面没有识别到可作答的题目；请确认已进入作业/考试/章节测验的答题页', 'warn');
            }
            this.startReviewWatch();
        }
        /**
         * 解析页（章节练习 / 章节测验已完成后的答卷详情）自动提取正确答案到粘贴区。
         *
         * 用户要「重做」刷分时，页面会清空所有选项；先趁解析页还在，把页面上写着的
         * 「正确答案」原样存进粘贴区，重做后点「开始回填」即可。用轮询而不是只在挂载时
         * 扫一次：题目 iframe 是懒加载的，重做 / 切章节也会换掉内层文档。
         */
        startReviewWatch() {
            if (this.reviewTimer !== null)
                return;
            if (typeof setInterval !== 'function')
                return;
            const timer = setInterval(() => this.syncReviewAnswers(), REVIEW_WATCH_INTERVAL_MS);
            // Node 单测 / e2e 里 Node 的定时器会拖住进程退出，浏览器里没有 unref
            timer.unref?.();
            this.reviewTimer = timer;
        }
        /**
         * 等题目出现：章节练习 / 测验的任务卡是懒加载的，停在「视频」卡时页面里根本没有答题 iframe
         * （真实地址只在 `_src` 上）。先扫一次；没有题目就把题目类任务卡点开，再轮询等答题页渲染出题目。
         */
        async ensureQuestionsLoaded(timeoutMs = QUESTION_LOAD_TIMEOUT_MS) {
            this.scan = (0, scan_2.scanAllFrames)(document);
            if (this.scan.targets.length > 0)
                return true;
            const state = (0, task_tabs_1.activateQuestionTab)(document);
            if (state === 'missing')
                return false;
            this.panel.log(state === 'switched' ? '任务卡不在题目上，已点开题目任务卡，等待题目加载…' : '等待题目任务卡加载…');
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline) {
                await (0, async_2.sleep)(300);
                const next = (0, scan_2.scanAllFrames)(document);
                if (next.targets.length > 0) {
                    this.scan = next;
                    return true;
                }
            }
            return false;
        }
        applyParsedText(text, source, autoStart) {
            const bank = (0, parse_2.parseAnswerText)(text, { source });
            if (bank.items.length === 0) {
                // 把第一个具体原因顶到状态栏：只说「请检查格式」，用户不知道该改哪里
                const reason = bank.warnings.find((warning) => warning.startsWith('JSON 解析失败')) ?? bank.warnings[0] ?? '';
                this.panel.setStatus(reason ? `没有解析出答案：${reason.slice(0, 80)}` : '没有从内容里解析出答案，请检查格式', 'error');
                for (const warning of bank.warnings.slice(0, 5))
                    this.panel.log(warning, 'warn');
                return;
            }
            this.bank = bank;
            this.panel.log(`解析到 ${bank.items.length} 条答案（来源：${source}）`, 'ok');
            for (const warning of bank.warnings.slice(0, 5))
                this.panel.log(warning, 'warn');
            this.rebuildPlans(true);
            if (autoStart)
                void this.runFill();
        }
        ;
        /** 开始回填前重扫一次：章节/任务卡可能已经换过，旧计划里的题目容器作废 */
        async startPlans() {
            this.scan = (0, scan_2.scanAllFrames)(document);
            if (this.scan.targets.length === 0) {
                if (!(await this.ensureQuestionsLoaded())) {
                    this.panel.setStatus('当前页面没有识别到题目：请切到题目任务卡，或重新粘贴答案后再试', 'warn');
                    return;
                }
            }
            if (this.bank)
                this.rebuildPlans(false);
            await this.runFill();
        }
        rebuildPlans(announce) {
            if (!this.bank)
                return;
            this.plans = (0, match_1.buildPlans)(this.scan.targets, this.bank, {
                skipAnswered: this.settings.skipAnswered,
            });
            this.renderPlans();
            this.updateStats();
            const summary = (0, match_1.summarizePlans)(this.plans);
            if (announce) {
                const parts = [
                    `共 ${summary.total} 道题`,
                    `待填 ${summary.ready}`,
                    summary.missing ? `缺答案 ${summary.missing}` : '',
                    summary.unsupported ? `不可填 ${summary.unsupported}` : '',
                    summary.skipFilled ? `已填跳过 ${summary.skipFilled}` : '',
                ].filter(Boolean);
                this.panel.setStatus(parts.join(' · '), summary.ready > 0 ? 'ok' : 'warn');
                this.panel.log(`匹配方式：题号 ${summary.byStrategy.number} · 题干 ${summary.byStrategy.stem} · 顺序 ${summary.byStrategy.order} · qid ${summary.byStrategy.qid}`);
            }
        }
        /** 把计划渲染成状态方阵；filled 决定格子是否点亮 */
        renderPlans() {
            this.panel.renderPlans(this.plans.map((plan) => planRow(plan, this.filledIds.has(plan.target.id))), this.plans.length);
        }
        /**
         * 四张卡片。关键是「待填」要跟着回填往下走：
         * 计划里的 status 填完仍然是 ready，照它显示的话整轮都停在 25，
         * 用户会以为卡片没更新。这里改成「还没填掉的 ready 题」。
         */
        updateStats() {
            const summary = (0, match_1.summarizePlans)(this.plans);
            const { targets } = this.scan;
            // 「已填」= 页面上已经有答案的题：本次写进去的 + 本来就答过被跳过的。
            // 只数本次写入的话，开着「跳过已有作答」时会显示「25 道题 / 全 0」，
            // 看着像卡片坏了，其实每道题都已经有答案。
            const answered = this.plans.length === 0
                ? targets.filter((target) => target.existingAnswer).length
                : this.plans.filter((plan) => plan.status === 'skip-filled' || this.filledIds.has(plan.target.id)).length;
            const remaining = this.plans.filter((plan) => plan.status === 'ready' && !this.filledIds.has(plan.target.id)).length;
            // 还没有答案时也不能显示「25 道题 / 待填 0」：那正是「卡片没更新」的错觉来源。
            // 此时「待填」按页面里可写入的题数算，等有了答案再切成「已备好答案、等待写入」。
            const ready = this.plans.length === 0 ? targets.filter((target) => target.fillable).length : remaining;
            this.panel.setStats({
                total: targets.length,
                ready,
                missing: summary.missing,
                filled: answered,
            });
        }
        async runFill() {
            if (this.running)
                return;
            const ready = this.plans.filter((plan) => plan.status === 'ready');
            if (ready.length === 0) {
                // 还停在解析页就点了回填：页面是只读的，没有可写入控件，明确告诉用户先点「重做」
                const review = (0, review_1.readReviewAnswers)(document);
                if (review.answers.length > 0) {
                    this.panel.setStatus(`当前是解析页（只读），正确答案已放进答案粘贴区（${review.answers.length} 道）：请先点页面上的「重做」，再点「开始回填」`, 'warn');
                    return;
                }
                // 「跳过已有作答」默认开着，整卷都答过时这里最容易让人以为按钮坏了，
                // 所以把「为什么不用填」直接写清楚，并告诉用户去哪儿关掉
                const skipped = this.plans.filter((plan) => plan.status === 'skip-filled').length;
                this.panel.setStatus(skipped > 0
                    ? `${skipped} 道题都已有作答，按「跳过已有作答」跳过了；要覆盖请到设置里关掉这一项`
                    : '没有可回填的题目：答案是空的，或页面控件没找到', 'warn');
                if (skipped > 0)
                    this.panel.log(`跳过 ${skipped} 道已有作答的题目（可在设置里关闭「跳过已有作答」）`, 'warn');
                return;
            }
            this.running = true;
            this.stopRequested = false;
            this.filledIds.clear();
            this.renderPlans();
            this.updateStats();
            this.panel.setBusy('fill');
            this.panel.log(`开始回填 ${ready.length} 道题${this.settings.dryRun ? '（预览模式，不写入页面）' : ''}`, 'ok');
            try {
                const summary = await (0, engine_1.runPlans)(this.plans, {
                    delayMs: this.settings.delayMs,
                    dryRun: this.settings.dryRun,
                    shouldStop: () => this.stopRequested,
                    onProgress: (done, total, plan, result) => {
                        if (result.ok) {
                            // 状态方阵里把这格点亮、卡片上的待填/已填同步走：逐题都能看到进度
                            this.filledIds.add(plan.target.id);
                            this.renderPlans();
                        }
                        this.updateStats();
                        const label = `#${plan.target.number ?? '?'} ${types_5.QUESTION_KIND_LABELS[plan.target.kind]} → ${result.expected || '空'}`;
                        if (result.ok) {
                            this.panel.log(`${label} ✓${result.message ? `（${result.message}）` : ''} [${done}/${total}]`, result.message ? 'warn' : 'ok');
                        }
                        else {
                            this.panel.log(`${label} ✗ ${result.message} [${done}/${total}]`, 'error');
                        }
                    },
                });
                // 作业页没有按题的保存按钮：写完统一走页面的「暂时保存」，
                // 它会把每个 UEditor 同步进隐藏域再提交，不然刷新就丢
                if (summary.filled > 0 &&
                    !this.settings.dryRun &&
                    (0, dom_actions_4.savePageWork)(this.scan.frame?.body ?? null)) {
                    this.panel.log('已调用页面「暂时保存」，把答案同步到服务器', 'ok');
                }
                const notReady = this.plans.length - ready.length;
                const parts = [
                    `回填完成：成功 ${summary.filled}`,
                    summary.failed ? `失败 ${summary.failed}` : '',
                    summary.stopped ? '已中止' : '',
                    notReady ? `跳过 ${notReady}` : '',
                ].filter(Boolean);
                this.panel.setStatus(parts.join(' · '), summary.failed === 0 ? 'ok' : 'warn');
                if (summary.failed > 0) {
                    this.panel.log('有题目回填失败，请对着状态方阵逐题核对后再提交', 'error');
                }
                else {
                    this.panel.log('全部可填题目已处理，提交前请抽查几道题', 'ok');
                }
            }
            finally {
                this.running = false;
                this.panel.setBusy(null);
            }
        }
    }
    exports.AppController = AppController;
});
define("main", ["require", "exports", "application/controller", "app-config", "extractors/scan", "infrastructure/settings", "ui/panel"], function (require, exports, controller_1, app_config_3, scan_3, settings_3, panel_1) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    const MAX_WAIT_ROUNDS = 24;
    const WAIT_INTERVAL_MS = 500;
    /** 同一个页面里脚本可能被注入两次（管理器 + 手动执行），用宿主 id 去重 */
    function alreadyMounted() {
        return document.getElementById(app_config_3.UI_HOST_ID) !== null;
    }
    function mount() {
        if (alreadyMounted())
            return;
        let controller = null;
        const callbacks = {
            onParse: (text, source) => controller?.parseText(text, source),
            onCopyPrompt: () => void controller?.copyPrompt(),
            onRunAi: () => void controller?.runAi(),
            onStart: () => controller?.startFill(),
            onStop: () => controller?.stop(),
            onSettingsChange: (settings) => controller?.updateSettings(settings),
            onFile: (file) => void controller?.handleFile(file),
            onOpen: () => controller?.onPanelOpen(),
            onExport: () => void controller?.exportAnswers(),
        };
        const panel = new panel_1.Panel((0, settings_3.loadSettings)(), callbacks);
        controller = new controller_1.AppController(panel);
        controller.start();
        // 默认只留入口浮标，不再一进页面就铺开面板
        panel.close();
    }
    /**
     * 面板只挂一份：最外层能被脚本控制的窗口。
     *
     * 学习通的章节练习 / 章节测验是「学生学习页 → 知识卡片页 → 模块壳 → 答题页」四层
     * iframe，每个同源 frame 都会跑一份脚本。如果各层各挂一个入口会叠出好几块，而且内层
     * 面板看不到外层任务卡，所以统一由顶层窗口挂载、跨同源 iframe 扫描与回填；同源子帧
     * 这里直接退出。若是被跨域站点 iframe 嵌入（读不到顶层文档），自己就当顶层。
     */
    function isOutermostReachableWindow() {
        try {
            const self = window.self;
            const top = window.top;
            if (!top || !self || self === top)
                return true;
            try {
                void top.document;
                return false;
            }
            catch {
                return true;
            }
        }
        catch {
            return true;
        }
    }
    /**
     * 该不该挂面板：
     * 1. 当前文档就有答题容器（普通作业 / 考试页）；
     * 2. 同源子 iframe 里有答题容器（章节练习 / 测验停在题目卡上）；
     * 3. 是学生学习页 / 知识卡片页（`#coursetree`、任务卡栏）：题目可能还没加载，也要给入口。
     */
    function shouldMount() {
        if ((0, scan_3.hasQuestionContainers)(document) || (0, scan_3.hasQuestionContainersAnywhere)(document))
            return true;
        return (0, scan_3.isStudyShell)(document);
    }
    /**
     * 等页面把题目渲染出来再挂面板。
     *
     * 少数页面的题目是异步渲染的，因此在 12 秒内轮询等待，超时后安静退出，不在课程页留下
     * 一个永远点不出东西的按钮。
     */
    function bootWhenReady(attempt = 0) {
        if (alreadyMounted())
            return;
        if (!isOutermostReachableWindow())
            return;
        if (shouldMount()) {
            mount();
            return;
        }
        if (attempt >= MAX_WAIT_ROUNDS)
            return;
        setTimeout(() => bootWhenReady(attempt + 1), WAIT_INTERVAL_MS);
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => bootWhenReady(), { once: true });
    }
    else {
        bootWhenReady();
    }
});


  load('main');
})();
