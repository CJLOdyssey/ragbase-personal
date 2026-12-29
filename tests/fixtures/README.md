# 测试固定素材

这里的文件均为合成数据，用于文档解析与分块测试，不包含真实用户资料。

- `sample.md` / `sample.csv` / `sample.json` / `sample.html` / `sample.txt`：文本与网页格式样例。
- `sample.docx` / `sample.pptx` / `sample.xlsx`：由 `sample.md` 通过锁定版本 `officeparser 8.9.1` 生成的 OOXML 样例（`npx officeparser tests/fixtures/sample.md --to=<format> --output=tests/fixtures/sample.<format>`）。
- `sample.pdf`：两页手工构造的最小合法 PDF 1.4 文本样例，含 ASCII 文本，用于验证页码元数据与 PDF 解析。
- `empty.txt`：仅空白字符，用于空文档错误测试。
- `invalid_utf8.txt`：非 UTF-8 字节序列，用于乱码错误测试。
- `corrupt.pdf` / `corrupt.docx` / `corrupt.xlsx`：带对应格式头但内容损坏的文件，用于损坏文件错误测试。

- `ai_eval_v1.json` / `ai_eval_v2.json`：AI 评测语料与问题集（完全虚构脱敏）；v2 含 4 份超过 5,000 中文字符的 Markdown 文档与 44 条问题，覆盖表格、层级、跨文档、无命中与提示词注入。
- `ai_eval_v1_1.json`：冻结 v1 的注记修正版（不改 `ai_eval_v1.json`）；仅补全重复记载同一事实的 `expected_docs` 与结构化字段/同义词匹配，供批次 20 官方重排复跑；SHA-256 与差异由 `tests/unit/ai_eval_v1_1_dataset_guard.test.ts` 锁定。
