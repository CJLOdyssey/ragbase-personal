#!/usr/bin/env python3
"""从原型派生「仅知识库模块」查看版。

原型唯一真源：docs/prototype/ragbase_personal.html
产物（只读查看用，不参与迭代）：output/preview/knowledge_base_only.html

用法：
    python3 scripts/build_knowledge_base_preview.py

派生动作只有三件，不改任何视图代码：
1. 强制初始 hash 为 #/knowledge-bases；其他模块路由一律弹回知识库列表。
2. 侧栏只保留「知识库」导航，隐藏「模型服务」；用 MutationObserver 保证重渲染后仍隐藏。
3. 隐藏「新建对话」与最近会话区。
"""

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "docs/prototype/ragbase_personal.html"
DST = ROOT / "output/preview/knowledge_base_only.html"

INJECT = """
<!-- ===== 仅知识库模块 · 预览锁定（由 scripts/build_knowledge_base_preview.py 生成，非新原型） ===== -->
<script>
(function () {
  'use strict';
  var ALLOW = /^#\\/knowledge-bases(?:[/?]|$)/;
  var DEFAULT = '#/knowledge-bases';
  function lockHash() {
    if (!ALLOW.test(location.hash || '')) {
      try { location.hash = DEFAULT; } catch (e) {}
    }
  }
  lockHash();
  window.addEventListener('hashchange', lockHash);
  window.addEventListener('load', function () {
    lockHash();
    var css = document.createElement('style');
    css.id = 'preview-lock-style';
    css.textContent = [
      '.ps-nav{display:flex!important;flex:0 0 auto!important}',
      '.new-chat-row, .recent-wrap{display:none!important}'
    ].join('\\n');
    document.head.appendChild(css);
    var hideNav = function () {
      [].forEach.call(document.querySelectorAll('.nav-item'), function (n) {
        if (n.getAttribute('data-pv-hidden')) return;
        n.setAttribute('data-pv-hidden', '1');
        if ((n.textContent || '').indexOf('知识库') < 0) n.style.display = 'none';
      });
    };
    hideNav();
    setTimeout(function () { lockHash(); hideNav(); }, 300);
    try {
      new MutationObserver(function () { hideNav(); })
        .observe(document.getElementById('app') || document.body, { childList: true, subtree: true });
    } catch (e) {}
  });
})();
</script>
"""


def main() -> None:
    html = SRC.read_text(encoding="utf-8")
    if "preview-lock-style" in html:
        raise SystemExit("源文件意外包含预览锁定脚本，请确认没有把派生产物写回原型")
    i = html.rfind("</body>")
    if i < 0:
        raise SystemExit("源文件缺少 </body>，无法定位注入点")
    out = html[:i] + INJECT + html[i:]
    DST.parent.mkdir(parents=True, exist_ok=True)
    DST.write_text(out, encoding="utf-8")
    print(f"已生成 {DST.relative_to(ROOT)}（{len(out) / 1024 / 1024:.2f} MB）")


if __name__ == "__main__":
    main()
