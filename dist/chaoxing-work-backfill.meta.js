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
