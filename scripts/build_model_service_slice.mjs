#!/usr/bin/env node
/**
 * 从原型导出「仅模型服务」只读切片。
 *
 * 真源：docs/prototype/ragbase_personal.html（唯一基准，本脚本不改它）
 * 入口：直接打开主原型的单模块预览参数 ?pv=model-service（锁定逻辑内建在主原型 v45 层）
 * 产物：docs/prototype/slices/model_service_provider.html
 *
 * 定位：只读参照物，不是第二份原型，不参与视觉基线判据。
 *
 * 用法：
 *   node scripts/build_model_service_slice.mjs
 *
 * 做法：把原型 CSS 全量内联，DOM 取「外壳 + 三个页签面板」静态快照，
 * 去掉所有 on* 内联事件（避免调用未包含的原型函数），再用一小段脚本只做页签切换与死控件提示。
 */
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..');
const PROTOTYPE = resolve(ROOT, 'docs/prototype/ragbase_personal.html');
const PREVIEW_URL = `file://${PROTOTYPE}?pv=model-service`;
const OUT = resolve(ROOT, 'docs/prototype/slices/model_service_provider.html');
const SOURCE_SHA = createHash('sha256').update(readFileSync(PROTOTYPE)).digest('hex');

const stripInlineHandlers = (el) => {
  el.querySelectorAll('*').forEach((node) => {
    [...node.attributes].forEach((attr) => {
      if (/^on/i.test(attr.name)) {
        node.removeAttribute(attr.name);
        node.setAttribute('data-slice-dead', '1');
      }
    });
  });
};

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
);
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(PREVIEW_URL, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);

const panels = [];
const tabCount = (await page.$$('.psai-tab')).length;
for (let i = 0; i < tabCount; i += 1) {
  await page.$$eval('.psai-tab', (els, idx) => els[idx].click(), i);
  await page.waitForTimeout(600);
  panels.push(
    await page.evaluate(() => {
      const panel = document.querySelector('.page-shell__panel').cloneNode(true);
      const activeTab = document.querySelector('.psai-tab.active');
      [...panel.querySelectorAll('*')].forEach((node) => {
        [...node.attributes].forEach((attr) => {
          if (/^on/i.test(attr.name)) {
            node.removeAttribute(attr.name);
            node.setAttribute('data-slice-dead', '1');
          }
        });
      });
      return { label: activeTab ? activeTab.textContent.trim() : '', html: panel.innerHTML };
    }),
  );
}

const chromeParts = await page.evaluate(() => {
  const body = document.body.cloneNode(true);
  body.querySelectorAll('script,style').forEach((el) => el.remove());
  const panel = body.querySelector('.page-shell__panel');
  if (panel) panel.innerHTML = '';
  [...body.querySelectorAll('*')].forEach((node) => {
    [...node.attributes].forEach((attr) => {
      if (/^on/i.test(attr.name)) {
        node.removeAttribute(attr.name);
        node.setAttribute('data-slice-dead', '1');
      }
    });
  });
  // 预览锁的样式是运行时注入的（可能在 head 或 body），全部带出来，避免明明可见/隐藏状态丢失
  const runtimeStyles = [...document.querySelectorAll('style')].map((el) => el.textContent);
  return { html: body.innerHTML, runtimeStyles };
});
const chrome = chromeParts.html;
await browser.close();

const protoCssBlocks = [
  ...readFileSync(PROTOTYPE, 'utf8').matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g),
].map((m) => m[1]);
const normalize = (s) => s.replace(/\s+/g, ' ').trim();
const protoSet = new Set(protoCssBlocks.map(normalize));
const runtimeCss = chromeParts.runtimeStyles.filter((s) => s.trim() && !protoSet.has(normalize(s)));

const css = [...protoCssBlocks, ...runtimeCss].join('\n');

const templates = panels
  .map((p, i) => `<template data-slice-panel="${i}" data-label="${p.label}">${p.html}</template>`)
  .join('\n');

const runtime = `
(function () {
  'use strict';
  var panelBox = document.querySelector('.page-shell__panel');
  var templates = [].slice.call(document.querySelectorAll('template[data-slice-panel]'));

  function toast(text) {
    var el = document.getElementById('slice-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'slice-toast';
      el.style.cssText = 'position:fixed;left:50%;bottom:32px;transform:translateX(-50%);background:rgba(18,33,62,.92);color:#fff;font-size:13px;line-height:1.5;padding:10px 16px;border-radius:10px;z-index:99999;pointer-events:none;opacity:0;transition:opacity .18s ease';
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.style.opacity = '1';
    clearTimeout(el._timer);
    el._timer = setTimeout(function () { el.style.opacity = '0'; }, 1800);
  }

  document.addEventListener('click', function (event) {
    var target = event.target;
    if (!target || !target.closest) return;
    var tab = target.closest('.psai-tab');
    if (tab) {
      event.preventDefault();
      var list = [].slice.call(document.querySelectorAll('.psai-tab'));
      var idx = list.indexOf(tab);
      var tpl = templates[idx];
      if (tpl && panelBox) panelBox.innerHTML = tpl.innerHTML;
      return;
    }
    if (target.closest('[data-slice-dead]')) {
      event.preventDefault();
      toast('这是只读切片：真实交互请在原型 docs/prototype/ragbase_personal.html 里验证');
    }
  }, true);

  // 初始渲染首个页签（外壳里的面板是空的，避免与模板重复）
  if (panelBox && templates.length) panelBox.innerHTML = templates[0].innerHTML;
})();
`;

const html = `<!DOCTYPE html>
<html lang="zh-CN" data-theme="light" data-pv="model-service">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>模型服务 · 原型切片（只读导出物，非基准）</title>
<!--
  仅模型服务模块的静态切片，由 docs/prototype/ragbase_personal.html 导出。
  定位：只读参照物，不是第二份原型，也不参与视觉基线判据。
  data-pv="model-service"：沿用主原型 v45 单模块预览的样式锁（隐藏其它入口），只读切片不带走 v45 脚本。
  重新导出：node scripts/build_model_service_slice.mjs
  source-sha256: ${SOURCE_SHA}
-->
<style>
${css}
</style>
</head>
<body>
${chrome}
${templates}
<script>
${runtime}
</script>
</body>
</html>
`;

const htmlOut = html.replaceAll('../../assets/', '../../../assets/');
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, htmlOut);
console.log(`written ${OUT}`);
console.log(`  bytes: ${htmlOut.length}`);
console.log(`  panels: ${panels.map((p) => `${p.label}(${p.html.length})`).join(', ')}`);
console.log(`  page errors: ${errors.length}`);

void stripInlineHandlers;
