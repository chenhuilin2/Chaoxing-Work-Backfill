// 测试用 DOM 环境。
// src 下的代码使用浏览器语义（Node.ELEMENT_NODE、instanceof HTMLInputElement、Event 冒泡），
// 这里把 linkedom 的构造器补到全局，让扫描/填充逻辑可在 Node 里按真实语义运行。
const {
  parseHTML,
  Node,
  Element,
  HTMLElement,
  HTMLInputElement,
  HTMLTextAreaElement,
  Event,
} = require('linkedom');

globalThis.Node = Node;
globalThis.Element = Element;
globalThis.HTMLElement = HTMLElement;
globalThis.HTMLInputElement = HTMLInputElement;
globalThis.HTMLTextAreaElement = HTMLTextAreaElement;
globalThis.Event = Event;

if (!globalThis.MouseEvent) {
  globalThis.MouseEvent = class MouseEvent extends Event {
    constructor(type, init = {}) {
      super(type, { bubbles: init.bubbles, cancelable: init.cancelable });
      this.view = init.view ?? null;
    }
  };
}
if (typeof HTMLElement.prototype.scrollIntoView !== 'function') {
  HTMLElement.prototype.scrollIntoView = function scrollIntoView() {};
}
if (typeof HTMLElement.prototype.focus !== 'function') {
  HTMLElement.prototype.focus = function focus() {};
}
if (typeof HTMLElement.prototype.blur !== 'function') {
  HTMLElement.prototype.blur = function blur() {};
}

// linkedom 不执行内联 onclick，测试里用 addEventListener 复刻页面行为；
// 业务代码读的是 element.click()，两条路径等价。
globalThis.window = globalThis;

// Node 的 globalThis 不是 EventTarget，业务代码里 window.addEventListener('resize') 会报错，
// 这里补一个最小实现（记录监听器，方便测试自行触发）
if (typeof globalThis.addEventListener !== 'function') {
  const listeners = new Map();
  globalThis.addEventListener = (type, handler) => {
    const list = listeners.get(type) ?? [];
    list.push(handler);
    listeners.set(type, list);
  };
  globalThis.removeEventListener = (type, handler) => {
    const list = (listeners.get(type) ?? []).filter((item) => item !== handler);
    listeners.set(type, list);
  };
  globalThis.dispatchWindowEvent = (type) => {
    (listeners.get(type) ?? []).forEach((handler) => handler({ type }));
  };
}

/** 只解析成文档，不动全局 document：用来造嵌套 iframe 的内部文档 */
function htmlToDocument(bodyHtml) {
  const { document } = parseHTML(
    `<!doctype html><html><head><title>t</title></head><body>${bodyHtml}</body></html>`,
  );
  return document;
}

/** linkedom 不会自动给 iframe 建内部文档，这里按真实同源 iframe 的行为挂上 */
function attachFrameDocument(iframe, innerDocument) {
  Object.defineProperty(iframe, 'contentDocument', { value: innerDocument, configurable: true });
}

function createDocument(bodyHtml) {
  const { document } = parseHTML(
    `<!doctype html><html><head><title>做作业</title></head><body>${bodyHtml}</body></html>`,
  );
  if (!document.location) {
    Object.defineProperty(document, 'location', {
      value: { href: 'https://mooc1.chaoxing.com/mooc-ans/api/work?api=1', pathname: '/mooc-ans/api/work' },
      configurable: true,
    });
  }
  globalThis.document = document;
  return document;
}

/** 作业 / 章节测验答题页的单题结构（2026 版：li[role=radio][onclick=addChoice]） */
function renderWorkQuestion(options = {}) {
  const {
    qid = '405842140',
    number = 1,
    typeLabel = '单选题',
    typeName = '单选题',
    qtype = '0',
    stem = '在中国共产党历史上，第一个明确提出了“马克思主义中国化”的科学命题和重大任务的是（）。',
    choices = [
      ['A', '毛泽东'],
      ['B', '李大钊'],
      ['C', '陈独秀'],
      ['D', '周恩来'],
    ],
    withHandler = true,
    multiple = false,
  } = options;

  const marker = multiple ? 'num_option_dx' : 'num_option';
  const handler = multiple ? 'addMultipleChoice' : 'addChoice';
  const role = multiple ? 'checkbox' : 'radio';
  const items = choices
    .map(
      ([key, text]) => `
      <li class="font-cxsecret before-after" ${withHandler ? `onclick="${handler}(this);"` : ''} qid="${qid}" qtype="${qtype}" role="${role}" aria-checked="false">
        <label class="fl before"><span class="${marker} choice${qid}" data="${key}">${key}</span></label>
        <a class="fl after" href="javascript:void(0);">${text}</a>
      </li>`,
    )
    .join('');

  return `
  <div class="singleQuesId" id="question${qid}" data="${qid}">
    <div class="TiMu newTiMu" data="${qtype}">
      <div class="Zy_TItle clearfix">
        <i class="fl" role="option">${number}</i>
        <div class="clearfix font-cxsecret fontLabel"><span class="newZy_TItle">【${typeLabel}】</span>${stem}</div>
      </div>
      <div class="clearfix">
        <ul class="Zy_ulTop w-top fl">${items}</ul>
        <input type="hidden" name="typeName${qid}" value="${typeName}" />
        <input type="hidden" name="answer${qid}" id="answer${qid}" value="" />
      </div>
    </div>
  </div>`;
}

/** 试卷答题页（考试）：div.answerBg[onclick=saveSingleSelect] + span.num_option[data] */
function renderExamQuestion(options = {}) {
  const {
    qid = '888724707',
    number = 1,
    typeName = '单选题',
    qtype = '0',
    stem = '算法分析通常采用( )?',
    choices = [
      ['A', '渐进分析'],
      ['B', '具体数值'],
      ['C', '编译时间'],
      ['D', '实际运行时间'],
    ],
    handler = 'saveSingleSelect',
  } = options;

  const items = choices
    .map(
      ([key, text]) => `
      <div class="clearfix answerBg" onclick="${handler}(this,'${qid}');" role="radio">
        <span data="${key}" qid="${qid}" class="saveSingleSelect choice${qid} num_option fl">${key}</span>
        <div class="fl answer_p">${text}</div>
      </div>`,
    )
    .join('');

  return `
  <div id="sigleQuestionDiv_${qid}" class="questionLi singleQuesId" data="${qid}">
    <h3 class="mark_name colorDeep">${number}.
      <span class="colorShallow">(${typeName}, 1.0 分)</span>
      <div style="overflow:hidden;">${stem}</div>
    </h3>
    <form>
      <input type="hidden" name="type${qid}" value="${qtype}" />
      <input type="hidden" name="typeName${qid}" value="${typeName}" />
      <input type="hidden" id="answer${qid}" name="answer${qid}" value="" />
      <div class="stem_answer">${items}</div>
    </form>
  </div>`;
}

/** 试卷页填空题：每个空一个 UEditor textarea + 自己的保存按钮 */
function renderFillQuestion(options = {}) {
  const {
    qid = '888724743',
    number = 37,
    stem = '静态链表是用____来描述链式存储结构，其游标指示的是____。',
    blanks = ['8887247431', '8887247432'],
  } = options;

  const blocks = blanks
    .map(
      (dataId, index) => `
      <div class="Answer sub_que_div" dataId="${dataId}">
        <span class="tiankong fl">第${index + 1}空</span>
        <div class="divText fl examAnswer">
          <div class="textDIV subEditor">
            <textarea name="answerEditor${dataId}" id="answerEditor${dataId}"></textarea>
          </div>
        </div>
        <div class="savebtndiv">
          <a href="javascript:;" class="jb_btn saveButtonClass" onclick="saveQuestion('${qid}','${dataId}');">保存</a>
        </div>
      </div>`,
    )
    .join('');

  return `
  <div id="sigleQuestionDiv_${qid}" class="questionLi singleQuesId" data="${qid}">
    <h3 class="mark_name colorDeep">${number}.
      <span class="colorShallow">(填空题, 2.0 分)</span>
      <div style="overflow:hidden;">${stem}</div>
    </h3>
    <form>
      <input type="hidden" name="type${qid}" value="2" />
      <input type="hidden" name="typeName${qid}" value="填空题" />
      <div class="stem_answer exam_answer">${blocks}</div>
    </form>
  </div>`;
}

/** 试卷页简答题 */
function renderEssayQuestion(options = {}) {
  const { qid = '888724800', number = 57, dataId = '8887248001', stem = '简述栈与队列的区别。' } = options;
  return `
  <div id="sigleQuestionDiv_${qid}" class="questionLi singleQuesId" data="${qid}">
    <h3 class="mark_name colorDeep">${number}.
      <span class="colorShallow">(简答题, 10.0 分)</span>
      <div style="overflow:hidden;">${stem}</div>
    </h3>
    <form>
      <input type="hidden" name="type${qid}" value="4" />
      <input type="hidden" name="typeName${qid}" value="简答题" />
      <div class="Answer sub_que_div" dataId="${dataId}">
        <div class="textDIV subEditor"><textarea name="answerEditor${dataId}" id="answerEditor${dataId}"></textarea></div>
        <div class="savebtndiv"><a href="javascript:;" onclick="saveQuestion('${qid}','${dataId}');">保存</a></div>
      </div>
    </form>
  </div>`;
}

/**
 * 作业页实验题（2026-12 实测）：UEditor iframe 作答，原型 textarea#answer<qid> 被设为
 * display:none，题型只挂在 answertype<qid>=4 上（没有 type<qid> / typeName<qid>）。
 */
function renderLabQuestion(options = {}) {
  const {
    qid = '405836169',
    number = 1,
    stem = '实验要求：使用 $lookup 找到每位学生的所有分数，按科目计算每位学生的总分。',
    heading = '一. 实验题（共1题）',
  } = options;
  return `
  <h2 class="type_tit">${heading}</h2>
  <div class="padBom50 questionLi fontLabel singleQuesId" typename="实验题" id="question${qid}" data="${qid}">
    <h3 class="mark_name colorDeep fontLabel workTextWrap">${number}.
      <span class="colorShallow">(实验题)</span>
      <p>${stem}</p>
    </h3>
    <div class="clear"></div>
    <input type="hidden" id="answertype${qid}" name="answertype${qid}" value="4" />
    <div class="stem_answer">
      <div class="eidtDiv">
        <div class=" edui-default">
          <div class="edui-editor edui-default" style="width: 800px;">
            <div class="edui-editor-iframeholder"><iframe id="ueditor_0"></iframe></div>
          </div>
        </div>
        <textarea id="answer${qid}" name="answer${qid}" style="height: 30px; display: none;"></textarea>
      </div>
    </div>
  </div>`;
}

/** 模拟 UEditor：getEditor(id) 对任意 id 返回同一个假实例，内容存在内存 Map 里 */
function installUEditorMock() {
  const store = new Map();
  globalThis.UE = {
    getEditor: (id) => ({
      setContent: (html) => store.set(id, html),
      getContent: () => store.get(id) ?? '',
      fireEvent: () => undefined,
      sync: () => undefined,
    }),
  };
  return store;
}

/**
 * 给实验题的编辑器 iframe 挂上一个同源文档（真实页面里是 document.write 出来的
 * `<body class="view" contenteditable="true">`）。linkedom 不会自动建 iframe 文档，这里手动补。
 */
function attachIframeBody(iframe, innerHtml = '<p><br></p>') {
  const { document: inner } = parseHTML(
    `<!doctype html><html class="view"><head></head><body class="view" contenteditable="true">${innerHtml}</body></html>`,
  );
  Object.defineProperty(iframe, 'contentDocument', { value: inner, configurable: true });
  return inner;
}

/**
 * 复刻学习通 addChoice 的行为：切换选中类、单选互斥、把值写进隐藏域。
 * linkedom 不执行内联 onclick，用事件监听挂上去等价。
 */
function wireChoiceBehavior(document, mode = 'work') {
  const selector = mode === 'work' ? 'li[onclick]' : '.answerBg[onclick]';
  document.querySelectorAll(selector).forEach((element) => {
    element.addEventListener('click', () => {
      const qid = element.getAttribute('qid') ?? element.querySelector('[qid]')?.getAttribute('qid') ?? '';
      const holder = element.querySelector('.num_option, .num_option_dx');
      if (!holder) return;
      const multiple = holder.classList.contains('num_option_dx');
      const className = multiple ? 'check_answer_dx' : 'check_answer';
      if (holder.classList.contains(className)) {
        holder.classList.remove(className);
      } else {
        if (!multiple) {
          document.querySelectorAll(`.choice${qid}`).forEach((node) => node.classList.remove(className));
        }
        holder.classList.add(className);
      }
      const hidden = document.getElementById(`answer${qid}`);
      if (hidden) {
        hidden.value = Array.from(document.querySelectorAll(`.choice${qid}`))
          .filter((node) => node.classList.contains(className))
          .map((node) => node.getAttribute('data'))
          .join('');
      }
    });
  });
}

/** 记录 saveQuestion(qid,dataId) 的调用，用来断言「写完有没有触发保存」 */
function installSaveRecorder() {
  const calls = [];
  globalThis.saveQuestion = (qid, dataId) => calls.push({ qid, dataId });
  return calls;
}

module.exports = {
  createDocument,
  renderWorkQuestion,
  renderExamQuestion,
  renderFillQuestion,
  renderEssayQuestion,
  renderLabQuestion,
  installUEditorMock,
  attachIframeBody,
  htmlToDocument,
  attachFrameDocument,
  wireChoiceBehavior,
  installSaveRecorder,
};
