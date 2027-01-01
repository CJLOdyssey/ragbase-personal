/**
 * 知识库名称/介绍长度单一来源：后端 Zod 校验与前端表单校验共用同一常量。
 *
 * 锁定原型 `docs/prototype/ragbase_personal.html` 当前可见输入约束为
 * 创建 30 / 编辑 100 / 介绍 200；原型只读未改，前端输入控件的 maxLength
 * 按原型呈现，校验口径按本文件（80 / 500）与后端一致，差异登记在台账待人类确认。
 */
export const MAX_KB_NAME_LENGTH = 80;
export const MAX_KB_DESCRIPTION_LENGTH = 500;

export const KB_FORM_VISIBLE_LIMITS = {
  createName: 30,
  editName: 100,
  description: 200,
} as const;
