import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { chromium, type Page } from '@playwright/test';

type ThemeName = 'light' | 'dark';
type DatasetId = 'a' | 'b';

interface ViewportSpec {
  id: string;
  width: number;
  height: number;
  label: string;
}

interface ShotCase {
  id: string;
  route: string;
  slug: string;
  dataset: DatasetId;
  setup: string;
  themes: ThemeName[];
  viewports: string[];
  uiSpecRefs: string[];
  notes?: string;
}

interface CapturedShot {
  caseId: string;
  uiSpecRefs: string[];
  route: string;
  requestedPath: string;
  finalPath: string;
  dataset: DatasetId;
  datasetSha256: string;
  setup: string;
  theme: ThemeName;
  viewport: string;
  width: number;
  height: number;
  file: string;
  sha256: string;
  bytes: number;
  bodyClass: string;
  htmlTheme: string;
  redirectExpected: string | null;
  notes?: string;
}

interface PrototypeGlobals {
  state: Record<string, unknown> & {
    kbs: Array<Record<string, unknown>>;
    items: Array<Record<string, unknown>>;
    chunks: Record<string, unknown>;
    sessions: Array<Record<string, unknown>>;
    sessionRuns: Record<string, Array<Record<string, unknown>>>;
    memories: Record<string, Array<Record<string, unknown>>>;
    recycleBin: Array<Record<string, unknown>>;
    usageStats: Array<Record<string, unknown>>;
    personalApi: Record<string, unknown>;
  };
  ui: Record<string, unknown>;
  fgNavigate(path: string): void;
  render(): void;
  toast(message: string, type?: string): void;
  fgiNewWizard(
    kbId: string,
    source: string,
    opts?: Record<string, unknown>,
  ): Record<string, unknown>;
  v34OpenDupDialog(
    dups: Array<Record<string, unknown>>,
    onDone?: (choices: Array<Record<string, unknown>>) => void,
  ): void;
  openChatSources(runId: string): void;
  deleteSession(sessionId: string): void;
  fgResetLocalConfirm(): void;
  fgEncryptedExport(): Promise<void>;
  modal(name: string, data?: Record<string, unknown>): void;
}

declare const state: unknown;
declare const ui: unknown;
declare const fgNavigate: (path: string) => void;
declare const fgiNewWizard: unknown;
declare const v34OpenDupDialog: unknown;
declare const openChatSources: unknown;
declare const deleteSession: unknown;
declare const fgResetLocalConfirm: unknown;
declare const fgEncryptedExport: unknown;
declare const modal: unknown;
declare const toast: unknown;
declare const render: () => void;

const FIXED_NOW = '2026-12-22T12:00:00+08:00';
const PROTOTYPE_PATH = resolve(process.cwd(), 'docs/prototype/ragbase_personal.html');
const FIXTURE_DIR = resolve(process.cwd(), 'tests/fixtures/ui');
const DEFAULT_OUT_DIR = resolve(process.cwd(), 'output/ui_acceptance/baseline');

const VIEWPORTS: ViewportSpec[] = [
  { id: 'desktop_1440x900', width: 1440, height: 900, label: '桌面标准' },
  { id: 'laptop_1280x800', width: 1280, height: 800, label: '桌面笔记本' },
  { id: 'boundary_980x900', width: 980, height: 900, label: '平板/抽屉边界' },
  { id: 'tablet_760x900', width: 760, height: 900, label: '平板' },
  { id: 'mobile_390x844', width: 390, height: 844, label: '手机主验收' },
  { id: 'mobile_360x800', width: 360, height: 800, label: '小屏手机' },
];

const ALL_VIEWPORTS = VIEWPORTS.map((v) => v.id);
const MAIN_VIEWPORTS = ['desktop_1440x900', 'mobile_390x844'];
const CORE_THEMES: ThemeName[] = ['light', 'dark'];

const CORE_ROUTES: Array<{
  id: string;
  route: string;
  slug: string;
  setup: string;
  uiSpecRefs: string[];
  notes?: string;
}> = [
  { id: 'home', route: '/', slug: 'home', setup: 'default', uiSpecRefs: ['UI-01'] },
  {
    id: 'chat',
    route: '/chat/s_visual_001',
    slug: 'chat',
    setup: 'default',
    uiSpecRefs: ['UI-02'],
  },
  {
    id: 'kb_list',
    route: '/knowledge-bases',
    slug: 'knowledge_bases',
    setup: 'default',
    uiSpecRefs: ['UI-03'],
  },
  {
    id: 'kb_detail',
    route: '/knowledge-bases/kb_prod_docs_8f2a91',
    slug: 'knowledge_base_detail',
    setup: 'default',
    uiSpecRefs: ['UI-04'],
  },
  {
    id: 'kb_import',
    route: '/knowledge-bases/kb_prod_docs_8f2a91/import',
    slug: 'knowledge_base_import',
    setup: 'default',
    uiSpecRefs: ['UI-05'],
  },
  {
    id: 'items',
    route: '/knowledge-items',
    slug: 'knowledge_items',
    setup: 'default',
    uiSpecRefs: ['UI-06'],
  },
  {
    id: 'item_detail',
    route: '/knowledge-items/ki_001',
    slug: 'knowledge_item_detail',
    setup: 'default',
    uiSpecRefs: ['UI-07'],
  },
  {
    id: 'item_reindex',
    route: '/knowledge-items/ki_001/reindex',
    slug: 'knowledge_item_reindex',
    setup: 'default',
    uiSpecRefs: ['UI-07A'],
  },
  {
    id: 'ai_services',
    route: '/ai-services',
    slug: 'ai_services',
    setup: 'ai_service_selected',
    uiSpecRefs: ['UI-08'],
  },
  { id: 'usage', route: '/usage', slug: 'usage', setup: 'default', uiSpecRefs: ['UI-08A'] },
  {
    id: 'settings_general',
    route: '/settings/general',
    slug: 'settings_general',
    setup: 'default',
    uiSpecRefs: ['UI-09'],
  },
  {
    id: 'settings_memory',
    route: '/settings/memory',
    slug: 'settings_memory',
    setup: 'default',
    uiSpecRefs: ['UI-10'],
  },
  {
    id: 'settings_data',
    route: '/settings/data',
    slug: 'settings_data',
    setup: 'default',
    uiSpecRefs: ['UI-11'],
  },
  { id: 'about', route: '/about', slug: 'about', setup: 'default', uiSpecRefs: ['UI-12'] },
  {
    id: 'not_found',
    route: '/unknown-page',
    slug: 'not_found',
    setup: 'default',
    uiSpecRefs: ['UI-13'],
    notes: '未知路由回退页（原型 viewNotFound）',
  },
];

const ALIAS_CASES: ShotCase[] = [
  {
    id: 'alias_models',
    route: '/models',
    slug: 'alias_models',
    dataset: 'b',
    setup: 'default',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-08'],
    notes: '兼容路由，最终视图应为模型服务页（路径归一 /ai-services）',
  },
  {
    id: 'alias_settings_ai',
    route: '/settings/ai',
    slug: 'alias_settings_ai',
    dataset: 'b',
    setup: 'default',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-08'],
    notes: '兼容路由，最终视图应为模型服务页（路径归一 /ai-services）',
  },
  {
    id: 'alias_trash',
    route: '/trash',
    slug: 'alias_trash',
    dataset: 'b',
    setup: 'default',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-11'],
    notes: '兼容路由，最终视图应为数据与回收站（路径归一 /settings/data）',
  },
  {
    id: 'alias_memories',
    route: '/memories',
    slug: 'alias_memories',
    dataset: 'b',
    setup: 'default',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-10'],
    notes: '兼容路由，最终视图应为长期记忆（路径归一 /settings/memory）',
  },
];

const EMPTY_STATE_CASES: ShotCase[] = [
  {
    id: 'home_empty',
    route: '/',
    slug: 'home',
    dataset: 'a',
    setup: 'default',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-01'],
    notes: 'dataset_a 首次使用空态',
  },
  {
    id: 'kb_list_empty',
    route: '/knowledge-bases',
    slug: 'knowledge_bases',
    dataset: 'a',
    setup: 'default',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-03'],
    notes: 'dataset_a 知识库空态',
  },
  {
    id: 'items_empty',
    route: '/knowledge-items',
    slug: 'knowledge_items',
    dataset: 'b',
    setup: 'items_empty_items_only',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-06'],
    notes:
      '保留 dataset_b 知识库但清空资料与分块，捕获 0 资料空态；原型在无知识库（state.kbs 为空）时 viewItems 读取 state.kbs[0].id 会抛错，无知识库空态登记为 prototype_gaps',
  },
  {
    id: 'usage_empty',
    route: '/usage',
    slug: 'usage',
    dataset: 'a',
    setup: 'default',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-08A'],
    notes: 'dataset_a 无用量空态',
  },
  {
    id: 'ai_services_unconfigured',
    route: '/ai-services',
    slug: 'ai_services',
    dataset: 'a',
    setup: 'default',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-08'],
    notes: 'dataset_a 未配置模型服务',
  },
  {
    id: 'settings_general_empty',
    route: '/settings/general',
    slug: 'settings_general',
    dataset: 'a',
    setup: 'default',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-09'],
    notes: 'dataset_a 默认通用设置',
  },
  {
    id: 'settings_memory_empty',
    route: '/settings/memory',
    slug: 'settings_memory',
    dataset: 'a',
    setup: 'default',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-10'],
    notes: 'dataset_a 长期记忆空态',
  },
  {
    id: 'settings_data_empty',
    route: '/settings/data',
    slug: 'settings_data',
    dataset: 'a',
    setup: 'default',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-11'],
    notes: 'dataset_a 空回收站与数据空态',
  },
  {
    id: 'about_empty',
    route: '/about',
    slug: 'about',
    dataset: 'a',
    setup: 'default',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-12'],
    notes: 'dataset_a 关于页',
  },
];

const STATE_CASES: ShotCase[] = [
  {
    id: 'home_no_model',
    route: '/',
    slug: 'home',
    dataset: 'b',
    setup: 'no_model',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-01'],
    notes: '未配置模型服务时输入区显示“未配置模型”',
  },
  {
    id: 'home_kb_popover',
    route: '/',
    slug: 'home',
    dataset: 'b',
    setup: 'chat_kb_popover',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-01', 'UI-13'],
    notes: '知识库选择浮层打开态',
  },
  {
    id: 'chat_empty_session',
    route: '/chat/s_visual_empty',
    slug: 'chat',
    dataset: 'b',
    setup: 'chat_empty_session',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-02'],
    notes: '空会话（仅有输入区）',
  },
  {
    id: 'chat_streaming',
    route: '/chat/s_visual_001',
    slug: 'chat',
    dataset: 'b',
    setup: 'chat_streaming',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-02'],
    notes: '生成中/等待检索态，发送按钮变为停止',
  },
  {
    id: 'chat_no_hit',
    route: '/chat/s_visual_001',
    slug: 'chat',
    dataset: 'b',
    setup: 'chat_no_hit',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-02'],
    notes: '无命中回答态（原型无独立错误样式，使用无命中文案）',
  },
  {
    id: 'chat_sources_modal',
    route: '/chat/s_visual_001',
    slug: 'chat',
    dataset: 'b',
    setup: 'chat_sources_modal',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-02', 'UI-13'],
    notes: '引用来源查看弹窗',
  },
  {
    id: 'chat_memory_drawer',
    route: '/chat/s_visual_001',
    slug: 'chat',
    dataset: 'b',
    setup: 'chat_memory_drawer',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-02', 'UI-13'],
    notes: '会话记忆抽屉',
  },
  {
    id: 'chat_delete_confirm',
    route: '/chat/s_visual_001',
    slug: 'chat',
    dataset: 'b',
    setup: 'chat_delete_confirm',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-02', 'UI-13'],
    notes: '删除对话二次确认弹窗（确认框组件）',
  },
  {
    id: 'kb_list_search_no_result',
    route: '/knowledge-bases',
    slug: 'knowledge_bases',
    dataset: 'b',
    setup: 'kb_search_no_result',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-03'],
    notes: '搜索无结果空态',
  },
  {
    id: 'kb_list_batch_selected',
    route: '/knowledge-bases',
    slug: 'knowledge_bases',
    dataset: 'b',
    setup: 'kb_batch_selected',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-03', 'UI-13'],
    notes: '批量管理选中态与底部操作条',
  },
  {
    id: 'kb_detail_empty',
    route: '/knowledge-bases/kb_visual_empty',
    slug: 'knowledge_base_detail',
    dataset: 'b',
    setup: 'kb_detail_empty',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-04'],
    notes: '空知识库详情',
  },
  {
    id: 'kb_detail_parse_failed',
    route: '/knowledge-bases/kb_prod_docs_8f2a91',
    slug: 'knowledge_base_detail',
    dataset: 'b',
    setup: 'kb_item_failed',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-04'],
    notes: '资料解析失败状态（列表训练异常）',
  },
  {
    id: 'kb_detail_search_results',
    route: '/knowledge-bases/kb_prod_docs_8f2a91',
    slug: 'knowledge_base_detail',
    dataset: 'b',
    setup: 'kb_search_results',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-04'],
    notes: '搜索测试页（有结果与测试历史）',
  },
  {
    id: 'kb_detail_search_empty',
    route: '/knowledge-bases/kb_prod_docs_8f2a91',
    slug: 'knowledge_base_detail',
    dataset: 'b',
    setup: 'kb_search_empty',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-04'],
    notes: '搜索测试无结果态',
  },
  {
    id: 'kb_import_uploading',
    route: '/knowledge-bases/kb_prod_docs_8f2a91/import',
    slug: 'knowledge_base_import',
    dataset: 'b',
    setup: 'import_uploading',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-05'],
    notes: '导入向导步骤 0：文件上传中 42%',
  },
  {
    id: 'kb_import_validation_error',
    route: '/knowledge-bases/kb_prod_docs_8f2a91/import',
    slug: 'knowledge_base_import',
    dataset: 'b',
    setup: 'import_validation_error',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-05'],
    notes: '导入向导步骤 0：文件校验失败',
  },
  {
    id: 'kb_import_params',
    route: '/knowledge-bases/kb_prod_docs_8f2a91/import',
    slug: 'knowledge_base_import',
    dataset: 'b',
    setup: 'import_params',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-05'],
    notes: '导入向导步骤 1：参数设置',
  },
  {
    id: 'kb_import_preview',
    route: '/knowledge-bases/kb_prod_docs_8f2a91/import',
    slug: 'knowledge_base_import',
    dataset: 'b',
    setup: 'import_preview',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-05'],
    notes: '导入向导步骤 2：数据预览',
  },
  {
    id: 'kb_import_duplicate_dialog',
    route: '/knowledge-bases/kb_prod_docs_8f2a91/import',
    slug: 'knowledge_base_import',
    dataset: 'b',
    setup: 'import_duplicate_dialog',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-05'],
    notes: '重复文件去重选择弹窗（跳过/覆盖/仍要导入）',
  },
  {
    id: 'kb_import_confirm',
    route: '/knowledge-bases/kb_prod_docs_8f2a91/import',
    slug: 'knowledge_base_import',
    dataset: 'b',
    setup: 'import_confirm',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-05'],
    notes: '导入向导步骤 3：确认上传',
  },
  {
    id: 'items_filter_no_result',
    route: '/knowledge-items',
    slug: 'knowledge_items',
    dataset: 'b',
    setup: 'items_filter_no_result',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-06'],
    notes: '筛选无结果空态',
  },
  {
    id: 'item_detail_processing',
    route: '/knowledge-items/ki_003',
    slug: 'knowledge_item_detail',
    dataset: 'b',
    setup: 'item_processing',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-07'],
    notes: '资料索引中状态',
  },
  {
    id: 'item_detail_failed',
    route: '/knowledge-items/ki_003',
    slug: 'knowledge_item_detail',
    dataset: 'b',
    setup: 'item_failed',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-07'],
    notes: '资料解析失败状态（含错误信息）',
  },
  {
    id: 'item_detail_search_no_result',
    route: '/knowledge-items/ki_001',
    slug: 'knowledge_item_detail',
    dataset: 'b',
    setup: 'item_chunk_search_no_result',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-07'],
    notes: '分块搜索无结果态',
  },
  {
    id: 'item_reindex_preview',
    route: '/knowledge-items/ki_001/reindex',
    slug: 'knowledge_item_reindex',
    dataset: 'b',
    setup: 'reindex_preview',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-07A'],
    notes: '重建索引步骤 2：数据预览',
  },
  {
    id: 'item_reindex_confirm',
    route: '/knowledge-items/ki_001/reindex',
    slug: 'knowledge_item_reindex',
    dataset: 'b',
    setup: 'reindex_confirm',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-07A'],
    notes: '重建索引步骤 3：确认处理',
  },
  {
    id: 'ai_services_models_default',
    route: '/ai-services',
    slug: 'ai_services',
    dataset: 'b',
    setup: 'ai_models_default',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-08'],
    notes: '默认模型绑定视图',
  },
  {
    id: 'ai_services_models_all',
    route: '/ai-services',
    slug: 'ai_services',
    dataset: 'b',
    setup: 'ai_models_all',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-08'],
    notes: '全部模型列表视图',
  },
  {
    id: 'settings_general_appearance',
    route: '/settings/general',
    slug: 'settings_general',
    dataset: 'b',
    setup: 'settings_appearance',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-09'],
    notes: '通用设置-外观子页签',
  },
  {
    id: 'settings_general_error_toast',
    route: '/settings/general',
    slug: 'settings_general',
    dataset: 'b',
    setup: 'settings_error_toast',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-09', 'UI-13'],
    notes: '保存失败 Toast 提示',
  },
  {
    id: 'settings_data_empty_trash',
    route: '/settings/data',
    slug: 'settings_data',
    dataset: 'b',
    setup: 'data_empty_trash',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-11'],
    notes: '空回收站状态（有知识库/记忆数据）',
  },
  {
    id: 'settings_data_reset_confirm',
    route: '/settings/data',
    slug: 'settings_data',
    dataset: 'b',
    setup: 'data_reset_confirm',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-11', 'UI-13'],
    notes: '重置本地数据危险确认弹窗',
  },
  {
    id: 'settings_data_encrypted_export_dialog',
    route: '/settings/data',
    slug: 'settings_data',
    dataset: 'b',
    setup: 'data_encrypted_export_dialog',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-11', 'UI-13'],
    notes: '加密备份密码确认弹窗',
  },
  {
    id: 'shared_user_menu',
    route: '/',
    slug: 'shared_components',
    dataset: 'b',
    setup: 'user_menu',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-13'],
    notes: '账户菜单展开态',
  },
  {
    id: 'shared_sidebar_collapsed',
    route: '/knowledge-bases',
    slug: 'shared_components',
    dataset: 'b',
    setup: 'sidebar_collapsed',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-13'],
    notes: '侧栏收起（宽度归零，左上保留折叠键）',
  },
  {
    id: 'shared_about_modal',
    route: '/',
    slug: 'shared_components',
    dataset: 'b',
    setup: 'about_modal',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-13'],
    notes: '关于弹窗（旧入口保留弹窗）',
  },
  {
    id: 'login_default',
    route: '/',
    slug: 'login',
    dataset: 'a',
    setup: 'login_default',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-14'],
    notes: '原型已有登录弹窗视图（正式版按 UI-14 改为邮箱验证码交互）',
  },
  {
    id: 'login_register',
    route: '/',
    slug: 'login',
    dataset: 'a',
    setup: 'login_register',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-14'],
    notes: '注册视图（正式版改为邮箱验证码）',
  },
  {
    id: 'login_error',
    route: '/',
    slug: 'login',
    dataset: 'a',
    setup: 'login_error',
    themes: ['light'],
    viewports: MAIN_VIEWPORTS,
    uiSpecRefs: ['UI-14'],
    notes: '登录错误提示态',
  },
];

const ALL_CASES: ShotCase[] = [
  ...CORE_ROUTES.map((item): ShotCase => ({
    id: `core_${item.id}`,
    route: item.route,
    slug: item.slug,
    dataset: 'b',
    setup: item.setup,
    themes: CORE_THEMES,
    viewports: ALL_VIEWPORTS,
    uiSpecRefs: item.uiSpecRefs,
    ...(item.notes ? { notes: item.notes } : {}),
  })),
  ...ALIAS_CASES,
  ...EMPTY_STATE_CASES,
  ...STATE_CASES,
];

const TOKEN_SELECTORS: Array<{ key: string; selector: string }> = [
  { key: 'sidebar', selector: '.sidebar' },
  { key: 'main', selector: '#main-content' },
  { key: 'page_shell_panel', selector: '.page-shell__panel' },
  { key: 'page_title', selector: '.page-title, .fg-kb-title, .fg-st-titlewrap h1, h1' },
  { key: 'card', selector: '.fg-st-card, .fg-kb-card, .fg-cs-detail, .fg-v9-kpi' },
  { key: 'primary_button', selector: '.btn-primary, .fg-btn-primary, .fg-cs-primarybtn' },
  { key: 'default_button', selector: '.btn, .fg-btn-default, .fg-btn-ghost' },
  { key: 'input', selector: '.form-control, .fg-input, .fg-search input, .fg-v9-search input' },
  { key: 'muted_text', selector: '.page-desc, .fg-st-sechead p, .fg-kb-intro, .fg-v9-muted' },
  { key: 'chat_input_card', selector: '.chat-input-card' },
  { key: 'chat_composer', selector: '.composer-float' },
  { key: 'modal', selector: '.modal' },
  { key: 'toast', selector: '.toast' },
];

const COMPONENT_INVENTORY = {
  prototype_modal_names: [
    'adminDetail',
    'adminRole',
    'adminTempPassword',
    'assignKb',
    'chunkEditor',
    'confirmDeleteItem',
    'confirmDeleteKey',
    'confirmDeleteModel',
    'confirmDeleteUser',
    'fgAbout',
    'fgBatchDeleteCollection',
    'fgBatchDeleteKb',
    'fgBatchTag',
    'fgBlankCol',
    'fgColFolderModal',
    'fgColMove',
    'fgColRename',
    'fgColTagSet',
    'fgDeleteCollection',
    'fgDeleteKb',
    'fgEditApiCfg',
    'fgEmbedConfirm',
    'fgFileSource',
    'fgFolderModal',
    'fgInsertImages',
    'fgKbCollab',
    'fgKbEditModal',
    'fgKbModal',
    'fgMoveKb',
    'fgPickKbModel',
    'fgQaPrompt',
    'fgSearchCfg',
    'fgTagDelete',
    'fgTagEdit',
    'fgTagManage',
    'fgTrainingErrors',
    'fgTrainingStates',
    'fgWebsiteConfig',
    'inviteUser',
    'itemTags',
    'keyModal',
    'modelModal',
    'renameItem',
    'renameSession',
    'settings',
    'sources',
    'threshold',
    'v33EditQ',
    'v33Search',
  ],
  captured_representative_states: [
    'modal: sources / fgAbout',
    'custom_confirm: reset local data / delete session / duplicate file dialog / encrypted export password',
    'drawer: session memory drawer',
    'menu/popover: chat knowledge-base popover / user menu',
    'toast: error toast',
    'sidebar: hidden（宽度归零，无图标轨）',
    'auth gate: login / register / error',
  ],
  not_separately_captured:
    '企业版/团队管理 modal（admin*/assignKb/inviteUser）、以及每个知识库业务弹窗的细节状态；这些弹窗共享同一 modalShell/浮层样式族，T17 清单已枚举名称，页面实现阶段按对应页面逐项验收。',
};

const PROTOTYPE_GAPS = [
  '新增 P0 页面 #/admin/site-config、#/privacy、#/terms 与公开页脚在原型中不存在，无原型基准图；实现时沿用本清单提取的全局 token 与组件样式。',
  'UI-11 注销账号入口与确认弹窗未在原型最终渲染中实现；正式版按 UI-11 与设置页危险区样式补齐，后端 /api/v1/account/delete 已交付。',
  'UI-14 原型登录/注册为本地假登录（密码 + 本地账号），正式版按规范保留弹窗布局骨架并改为真实邮箱验证码流程；baseline 记录原型已有视图供布局对照。',
  '原型最终 applySettings() 固定 data-theme="light"；theme=dark 基准通过运行时设置 data-theme="dark" 应用原型自带 dark CSS 变量生成，标记为 forced_dark_reference，正式版深色验收以原型 dark CSS 值为参考并逐页复核。',
  'UI-06 资料管理空知识库状态在原型 viewItems 中直接读取 state.kbs[0].id，state.kbs 为空会运行时抛错；items_empty 基准使用 dataset_b 保留知识库并清空 items/chunks 捕获 0 资料空态，无知识库场景由正式版增加空态与禁用导入守卫，不伪造原型基准。',
  '企业版路由 /monitoring、/retrieval-logs、/admin-users 在原型 v12Router 中重定向回 #/，不纳入个人版页面验收。',
  '部分加载/错误状态在原型中无独立视觉实现（如 KB 列表加载/错误、用量加载/错误、重建处理中失败）；清单 state_coverage 中标记 prototype_not_defined，正式版沿用相邻空态/Toast/确认框样式实现并补充验收。',
];

interface CoverageRow {
  uiSpec: string;
  pageOrState: string;
  requirement: string;
  status: 'captured' | 'prototype_not_defined' | 'prototype_gap' | 'new_p0_no_prototype';
  cases: string[];
  note?: string;
}

const STATE_COVERAGE: CoverageRow[] = [
  {
    uiSpec: 'UI-01',
    pageOrState: '首页 / 新对话',
    requirement: '默认、无知识库、未配置模型、生成中、无命中、错误',
    status: 'captured',
    cases: [
      'core_home',
      'home_empty',
      'home_no_model',
      'home_kb_popover',
      'chat_streaming',
      'chat_no_hit',
      'settings_general_error_toast',
    ],
    note: '首页本身无独立生成/无命中视图，对应状态在对话页与全局 Toast 捕获',
  },
  {
    uiSpec: 'UI-02',
    pageOrState: '对话页',
    requirement: '加载中、流式输出、停止、失败、空会话',
    status: 'captured',
    cases: [
      'core_chat',
      'chat_empty_session',
      'chat_streaming',
      'chat_no_hit',
      'chat_sources_modal',
      'chat_memory_drawer',
      'chat_delete_confirm',
    ],
    note: '原型无独立流式失败样式与逐字流式中间帧，失败以无命中/Toast 近似状态记录；正式版需按真实状态补充',
  },
  {
    uiSpec: 'UI-03',
    pageOrState: '知识库列表',
    requirement: '默认、空态、搜索无结果、批量操作、加载、错误',
    status: 'captured',
    cases: ['core_kb_list', 'kb_list_empty', 'kb_list_search_no_result', 'kb_list_batch_selected'],
    note: '加载/错误原型未定义',
  },
  {
    uiSpec: 'UI-04',
    pageOrState: '知识库详情',
    requirement: '默认、空库、解析失败、检索测试有/无结果',
    status: 'captured',
    cases: [
      'core_kb_detail',
      'kb_detail_empty',
      'kb_detail_parse_failed',
      'kb_detail_search_results',
      'kb_detail_search_empty',
    ],
  },
  {
    uiSpec: 'UI-05',
    pageOrState: '导入向导',
    requirement: '步骤、来源、上传中、校验失败、重复文件、参数/预览/确认',
    status: 'captured',
    cases: [
      'core_kb_import',
      'kb_import_uploading',
      'kb_import_validation_error',
      'kb_import_params',
      'kb_import_preview',
      'kb_import_duplicate_dialog',
      'kb_import_confirm',
    ],
    note: '成功完成态通过离开向导后的资料列表状态验证，原型向导本身无独立成功页',
  },
  {
    uiSpec: 'UI-06',
    pageOrState: '全局资料',
    requirement: '默认、空态、筛选无结果',
    status: 'captured',
    cases: ['core_items', 'items_empty', 'items_filter_no_result'],
    note: '0 资料空态以保留知识库的 dataset_b 清空 items/chunks 捕获；无知识库空态原型抛错，登记为 prototype_gaps',
  },
  {
    uiSpec: 'UI-07',
    pageOrState: '资料详情',
    requirement: '默认、索引中、失败、分块搜索无结果',
    status: 'captured',
    cases: [
      'core_item_detail',
      'item_detail_processing',
      'item_detail_failed',
      'item_detail_search_no_result',
    ],
  },
  {
    uiSpec: 'UI-07A',
    pageOrState: '重建索引',
    requirement: '默认、预览、确认、处理中、失败',
    status: 'captured',
    cases: ['core_item_reindex', 'item_reindex_preview', 'item_reindex_confirm'],
    note: '原型无独立处理中/失败视图，正式版按队列真实状态补充',
  },
  {
    uiSpec: 'UI-08',
    pageOrState: '模型服务',
    requirement: '服务商/模型主从、默认绑定、全部模型、未配置、密钥脱敏',
    status: 'captured',
    cases: [
      'core_ai_services',
      'ai_services_unconfigured',
      'ai_services_models_default',
      'ai_services_models_all',
      'alias_models',
      'alias_settings_ai',
    ],
  },
  {
    uiSpec: 'UI-08A',
    pageOrState: '用量统计',
    requirement: '无用量、有数据',
    status: 'captured',
    cases: ['core_usage', 'usage_empty'],
    note: '加载/错误原型未定义',
  },
  {
    uiSpec: 'UI-09',
    pageOrState: '通用设置',
    requirement: '默认、保存控件、错误 Toast、外观子页签',
    status: 'captured',
    cases: [
      'core_settings_general',
      'settings_general_empty',
      'settings_general_appearance',
      'settings_general_error_toast',
    ],
  },
  {
    uiSpec: 'UI-10',
    pageOrState: '长期记忆',
    requirement: '默认、启用/停用混合、空态',
    status: 'captured',
    cases: ['core_settings_memory', 'settings_memory_empty', 'alias_memories'],
  },
  {
    uiSpec: 'UI-11',
    pageOrState: '数据与回收站',
    requirement: '默认、空回收站、重置/加密确认、注销账号',
    status: 'captured',
    cases: [
      'core_settings_data',
      'settings_data_empty',
      'settings_data_empty_trash',
      'settings_data_reset_confirm',
      'settings_data_encrypted_export_dialog',
      'alias_trash',
    ],
    note: '注销账号入口原型未实现，见 prototype_gaps',
  },
  {
    uiSpec: 'UI-12',
    pageOrState: '关于',
    requirement: '默认',
    status: 'captured',
    cases: ['core_about', 'about_empty', 'shared_about_modal'],
  },
  {
    uiSpec: 'UI-13',
    pageOrState: '全局组件',
    requirement: '侧栏、菜单、弹窗、抽屉、Toast、确认框、分页/标签等',
    status: 'captured',
    cases: [
      'shared_user_menu',
      'shared_sidebar_collapsed',
      'shared_toast_error',
      'shared_about_modal',
      'chat_sources_modal',
      'chat_memory_drawer',
      'chat_delete_confirm',
      'settings_data_reset_confirm',
      'kb_import_duplicate_dialog',
      'kb_list_batch_selected',
      'core_not_found',
    ],
    note: COMPONENT_INVENTORY.not_separately_captured,
  },
  {
    uiSpec: 'UI-14',
    pageOrState: '登录/注册',
    requirement: '登录、注册、错误态（原型已有视图）',
    status: 'captured',
    cases: ['login_default', 'login_register', 'login_error'],
    note: '正式版按 UI-14 改造为真实邮箱验证码交互，保留该布局基准',
  },
  {
    uiSpec: 'UI-15',
    pageOrState: '站点配置 / Logo 管理',
    requirement: '新增 P0 页面',
    status: 'new_p0_no_prototype',
    cases: [],
  },
  {
    uiSpec: 'UI-16',
    pageOrState: '隐私政策 / 用户协议',
    requirement: '新增 P0 页面',
    status: 'new_p0_no_prototype',
    cases: [],
  },
  {
    uiSpec: 'UI-17',
    pageOrState: '备案与页脚信息',
    requirement: '新增 P0 全局区域',
    status: 'new_p0_no_prototype',
    cases: [],
  },
];

function sha256(input: Buffer | string): string {
  return createHash('sha256').update(input).digest('hex');
}

function runGit(args: string[]): string {
  try {
    return execFileSync('git', args, { cwd: process.cwd(), encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function ensurePlaywrightBrowserPath(): void {
  const current = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (current && existsSync(current)) {
    return;
  }
  const cache = join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(cache)) {
    process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
  }
}

function parseArgs(argv: string[]): { outDir: string; force: boolean; only: string | null } {
  let outDir = DEFAULT_OUT_DIR;
  let force = false;
  let only: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--force') {
      force = true;
    } else if (arg === '--out' && argv[i + 1]) {
      outDir = resolve(process.cwd(), argv[i + 1] ?? '');
      i += 1;
    } else if (arg === '--only' && argv[i + 1]) {
      only = argv[i + 1] ?? null;
      i += 1;
    }
  }
  return { outDir, force, only };
}

function readFixture(dataset: DatasetId): {
  raw: string;
  sha256: string;
  data: Record<string, unknown>;
} {
  const file = resolve(FIXTURE_DIR, `visual_baseline_dataset_${dataset}.json`);
  const raw = readFileSync(file, 'utf8');
  return { raw, sha256: sha256(raw), data: JSON.parse(raw) as Record<string, unknown> };
}

function caseFilename(shotCase: ShotCase, viewportId: string, theme: ThemeName): string {
  return `${shotCase.id}__${theme}__${viewportId}.png`;
}

async function applyState(
  page: Page,
  shotCase: ShotCase,
  dataset: Record<string, unknown>,
  viewport: ViewportSpec,
  theme: ThemeName,
): Promise<void> {
  await page.evaluate(
    async ({
      inputCase,
      inputDataset,
      inputTheme,
      inputViewportWidth,
    }: {
      inputCase: ShotCase;
      inputDataset: Record<string, unknown>;
      inputTheme: ThemeName;
      inputViewportWidth: number;
    }) => {
      const g = {
        state: state as PrototypeGlobals['state'],
        ui: ui as PrototypeGlobals['ui'],
        fgNavigate: fgNavigate as PrototypeGlobals['fgNavigate'],
        fgiNewWizard: (typeof fgiNewWizard === 'function' ? fgiNewWizard : undefined) as
          PrototypeGlobals['fgiNewWizard'] | undefined,
        v34OpenDupDialog: (typeof v34OpenDupDialog === 'function'
          ? v34OpenDupDialog
          : undefined) as PrototypeGlobals['v34OpenDupDialog'] | undefined,
        openChatSources: (typeof openChatSources === 'function' ? openChatSources : undefined) as
          PrototypeGlobals['openChatSources'] | undefined,
        deleteSession: (typeof deleteSession === 'function' ? deleteSession : undefined) as
          PrototypeGlobals['deleteSession'] | undefined,
        fgResetLocalConfirm: (typeof fgResetLocalConfirm === 'function'
          ? fgResetLocalConfirm
          : undefined) as PrototypeGlobals['fgResetLocalConfirm'] | undefined,
        fgEncryptedExport: (typeof fgEncryptedExport === 'function'
          ? fgEncryptedExport
          : undefined) as PrototypeGlobals['fgEncryptedExport'] | undefined,
        modal: (typeof modal === 'function' ? modal : undefined) as
          PrototypeGlobals['modal'] | undefined,
        toast: (typeof toast === 'function' ? toast : undefined) as
          PrototypeGlobals['toast'] | undefined,
      };
      const fixedIso = (value: string): string => new Date(value).toISOString();
      // Disable prototype persistence so injected baseline datasets never leak across captures.
      const persistHost = globalThis as unknown as Record<string, unknown>;
      persistHost['fgPersistNow'] = () => undefined;
      persistHost['fgScheduleSave'] = () => undefined;
      persistHost['fgVaultWriteNow'] = async () => true;

      for (const key of Object.keys(g.state)) {
        delete g.state[key];
      }
      Object.assign(g.state, JSON.parse(JSON.stringify(inputDataset)) as Record<string, unknown>);

      const baseUi: Record<string, unknown> = {
        loggedIn: true,
        sidebarCollapsed: inputViewportWidth <= 980,
        mobileNav: false,
        recentCollapsed: false,
        userMenu: false,
        menu: null,
        modal: null,
        toast: null,
        kbQuery: '',
        kbSort: 'updateTimeDesc',
        batchMode: false,
        selectedKbs: [],
        kbTab: 'items',
        kbTest: null,
        kbTestQuery: '',
        kbSearchResults: null,
        kbTestLoading: false,
        kbHistory: {},
        chunkQuery: '',
        itemQuery: '',
        itemsQuery: '',
        itemsKb: 'all',
        itemsFormat: 'all',
        itemsStatus: 'all',
        itemsTime: 'all',
        itemsView: 'list',
        itemsSort: { key: 'updatedAt', dir: 'desc' },
        colTagFilter: [],
        colQuery: '',
        colFolderId: null,
        colSortKey: 'updatedAt',
        colSortDir: 'desc',
        wizard: null,
        aiView: null,
        aiTab: null,
        aiSvcSelected: null,
        aiSvcEditId: null,
        aiSvcMobileOpen: false,
        chatKb: 'all',
        chatPop: null,
        chatDraft: '',
        chatThinking: false,
        chatStreamingRun: null,
        autoThinkRun: null,
        chatMemoriesOpen: false,
        chatFeedback: {},
        settingsTab: 'general',
        loginMode: 'login',
        loginError: '',
        reindex: {
          step: 1,
          processingMode: 'chunk',
          chunkSettingMode: 'auto',
          chunkSplitMode: 'size',
          chunkSize: 1000,
          chunkOverlap: 64,
          chunkSplitter: '',
        },
      };
      Object.assign(g.ui, baseUi);

      const kbId = 'kb_prod_docs_8f2a91';
      const findItem = (id: string): Record<string, unknown> | undefined =>
        g.state.items.find((item) => item['id'] === id);
      const makePersonalApiEmpty = (): void => {
        g.state.personalApi = {
          baseUrl: '',
          apiKey: '',
          model: '',
          embeddingModel: '',
          rerankModel: '',
          temperature: 0.2,
          services: [],
          modelEntries: [],
          bindings: { chat: '', embedding: '', rerank: '' },
          presetSync: '2026-12',
          demoMode: false,
        };
      };
      const makeWizard = (
        step: number,
        sourceOverride?: Record<string, unknown>,
        previewOverride?: Record<string, unknown>,
      ): void => {
        if (typeof g.fgiNewWizard !== 'function') {
          return;
        }
        const wizard = g.fgiNewWizard(kbId, 'fileLocal');
        wizard['_hashKey'] = `#/knowledge-bases/${kbId}/import`;
        wizard['step'] = step;
        if (sourceOverride) {
          wizard['sources'] = [sourceOverride];
        }
        if (previewOverride) {
          wizard['preview'] = previewOverride;
        }
        g.ui['wizard'] = wizard;
      };

      // Phase 1: state mutations must happen before the route renders.
      switch (inputCase.setup) {
        case 'no_model':
          makePersonalApiEmpty();
          break;
        case 'chat_empty_session': {
          const sid = 's_visual_empty';
          g.state.sessions.unshift({
            id: sid,
            title: '新对话',
            runCount: 0,
            isPinned: false,
            kbIds: [],
            createdAt: fixedIso('2026-12-22T03:30:00+08:00'),
            updatedAt: fixedIso('2026-12-22T03:30:00+08:00'),
          });
          g.state.sessionRuns[sid] = [];
          break;
        }
        case 'chat_streaming': {
          const runs = g.state.sessionRuns['s_visual_001'];
          if (runs) {
            runs.push({
              id: 'r_visual_streaming',
              question: '如何配置嵌入模型？',
              answer: '',
              thinking: '正在查找相关资料…',
              createdAt: fixedIso('2026-12-22T03:20:00+08:00'),
              pending: true,
              streaming: true,
              sources: [],
            });
          }
          break;
        }
        case 'chat_no_hit':
          g.state.sessionRuns['s_visual_001'] = [
            {
              id: 'r_visual_nohit',
              question: '报销流程是什么？',
              answer: '知识库中暂未找到与「报销流程」相关的内容，建议补充资料后再试。',
              thinking: '',
              createdAt: fixedIso('2026-12-22T03:25:00+08:00'),
              pending: false,
              streaming: false,
              sources: [],
            },
          ];
          break;
        case 'kb_detail_empty':
          g.state.kbs.push({
            id: 'kb_visual_empty',
            name: '空白知识库',
            description: '尚未导入任何资料，用于验收空知识库状态。',
            embedModel: '系统默认',
            parserConfig: { avatar: 'layers' },
            knowledgeItemCount: 0,
            type: 'dataset',
            creatorId: 'u_local',
            private: true,
            appCount: 0,
            parentId: null,
            searchParams: {
              searchMode: 'local',
              limit: 5,
              similarity: 0,
              usingReRank: false,
              embeddingWeight: 0.5,
            },
            createdAt: fixedIso('2026-12-22T02:00:00+08:00'),
            updatedAt: fixedIso('2026-12-22T02:00:00+08:00'),
          });
          break;
        case 'kb_item_failed': {
          const item = findItem('ki_003');
          if (item) {
            item['status'] = 'failed';
            item['indexError'] = '解析失败：文档内容为空或格式损坏';
            item['chunkCount'] = 0;
          }
          break;
        }
        case 'items_empty_items_only':
          g.state.items = [];
          g.state.chunks = {};
          break;
        case 'item_processing': {
          const item = findItem('ki_003');
          if (item) {
            item['status'] = 'processing';
            item['indexError'] = null;
          }
          break;
        }
        case 'item_failed': {
          const item = findItem('ki_003');
          if (item) {
            item['status'] = 'failed';
            item['indexError'] = '解析超时：文档包含扫描图片，无法提取文本';
            item['chunkCount'] = 0;
          }
          break;
        }
        default:
          break;
      }

      // Navigate and wait for the prototype's hashchange handler (which clears transient UI state).
      const targetHash = inputCase.route === '/' ? '#/' : `#${inputCase.route}`;
      const beforeHash = location.hash;
      let hashChanged: Promise<void> | null = null;
      if (beforeHash !== targetHash) {
        hashChanged = new Promise<void>((resolve) => {
          window.addEventListener(
            'hashchange',
            () => {
              resolve();
            },
            { once: true },
          );
        });
      }
      g.fgNavigate(inputCase.route);
      if (hashChanged) {
        await hashChanged;
      }

      // Phase 2: UI flags and overlay states are applied after hashchange settles.
      switch (inputCase.setup) {
        case 'default':
        case 'no_model':
        case 'chat_empty_session':
        case 'chat_no_hit':
        case 'kb_detail_empty':
        case 'kb_item_failed':
        case 'items_empty_items_only':
        case 'item_processing':
        case 'item_failed':
          break;
        case 'ai_service_selected':
          g.ui['aiSvcSelected'] = 'svc_visual_sf';
          break;
        case 'chat_kb_popover':
          g.ui['chatPop'] = 'kb';
          break;
        case 'chat_streaming':
          g.ui['chatStreamingRun'] = 'r_visual_streaming';
          g.ui['chatThinking'] = true;
          g.ui['autoThinkRun'] = 's_visual_001';
          break;
        case 'chat_sources_modal':
          if (typeof g.openChatSources === 'function') {
            g.openChatSources('r_visual_001');
          }
          break;
        case 'chat_memory_drawer':
          g.ui['chatMemoriesOpen'] = true;
          break;
        case 'chat_delete_confirm':
          if (typeof g.deleteSession === 'function') {
            g.deleteSession('s_visual_001');
          }
          break;
        case 'kb_search_no_result':
          g.ui['kbQuery'] = '不存在关键词';
          break;
        case 'kb_batch_selected':
          g.ui['batchMode'] = true;
          g.ui['selectedKbs'] = ['kb_prod_docs_8f2a91', 'kb_custom_er_3c7d55'];
          break;
        case 'kb_search_results':
          g.ui['kbTab'] = 'search';
          g.ui['kbTest'] = {
            kbId,
            query: '支持哪些文档格式',
            loading: false,
            duration: '0.294s',
            activeHistory: 'h_visual_1',
            images: [],
            results: [
              {
                itemId: 'ki_001',
                chunkId: 'c_1',
                itemName: '产品使用手册.pdf',
                score: 0.9231,
                mode: '混合检索',
                text: '知识库支持 PDF、DOCX、TXT、Markdown、CSV、JSON、HTML、XLSX、PPTX 等文档格式。',
                tokens: 60,
                page: 1,
                section: '概述',
              },
              {
                itemId: 'ki_002',
                chunkId: 'c_1',
                itemName: '模型与 API 配置.md',
                score: 0.8142,
                mode: '混合检索',
                text: '在「模型服务」中配置 OpenAI 兼容的 Base URL、API Key 与对话模型；Embedding 和 Rerank 模型为可选项。',
                tokens: 58,
                page: null,
                section: null,
              },
            ],
          };
          g.ui['kbHistory'] = {
            [kbId]: [
              {
                id: 'h_visual_1',
                query: '支持哪些文档格式',
                at: fixedIso('2026-12-22T03:00:00+08:00'),
                duration: '0.294s',
                results: [],
              },
            ],
          };
          break;
        case 'kb_search_empty':
          g.ui['kbTab'] = 'search';
          g.ui['kbTest'] = {
            kbId,
            query: '不存在的报销流程',
            loading: false,
            duration: '0.120s',
            activeHistory: null,
            images: [],
            results: [],
          };
          g.ui['kbHistory'] = {};
          break;
        case 'import_uploading':
          makeWizard(0, {
            id: 'src_visual_uploading',
            name: '产品说明.txt',
            sourceName: '产品说明.txt',
            size: 1280,
            format: 'txt',
            kind: 'fileLocal',
            uploading: true,
            progress: 42,
            error: null,
            createStatus: 'waiting',
            readDone: false,
            text: '',
          });
          break;
        case 'import_validation_error':
          makeWizard(0, {
            id: 'src_visual_error',
            name: '空文件.txt',
            sourceName: '空文件.txt',
            size: 0,
            format: 'txt',
            kind: 'fileLocal',
            uploading: false,
            progress: 0,
            error: '文件内容为空或无法读取',
            createStatus: 'waiting',
            readDone: true,
            text: '',
          });
          break;
        case 'import_params':
          makeWizard(1, {
            id: 'src_visual_ok',
            name: '产品说明.txt',
            sourceName: '产品说明.txt',
            size: 1280,
            format: 'txt',
            kind: 'fileLocal',
            uploading: false,
            progress: 100,
            error: null,
            createStatus: 'waiting',
            readDone: true,
            text: 'FastGPT 支持 PDF、Word、TXT、Markdown、Excel、CSV、HTML 等文档格式。单次最多导入 5 个文件，文档不超过 50MB。',
          });
          break;
        case 'import_preview':
          makeWizard(
            2,
            {
              id: 'src_visual_ok',
              name: '产品说明.txt',
              sourceName: '产品说明.txt',
              size: 1280,
              format: 'txt',
              kind: 'fileLocal',
              uploading: false,
              progress: 100,
              error: null,
              createStatus: 'waiting',
              readDone: true,
              text: 'FastGPT 支持 PDF、Word、TXT、Markdown、Excel、CSV、HTML 等文档格式。\n单次最多导入 5 个文件，文档不超过 50MB。\n分块存储适合绝大多数场景。',
            },
            {
              id: 'src_visual_ok',
              loading: false,
              total: 3,
              chunks: [
                {
                  q: 'FastGPT 支持 PDF、Word、TXT、Markdown、Excel、CSV、HTML 等文档格式。',
                  a: '',
                },
                { q: '单次最多导入 5 个文件，文档不超过 50MB。', a: '' },
                { q: '分块存储适合绝大多数场景。', a: '' },
              ],
            },
          );
          break;
        case 'import_duplicate_dialog':
          if (typeof g.v34OpenDupDialog === 'function') {
            g.v34OpenDupDialog(
              [
                {
                  src: { id: 'src_dup', name: '产品使用手册.pdf' },
                  existing: { id: 'ki_001', name: '产品使用手册.pdf' },
                  reason: '同名文件',
                },
              ],
              () => undefined,
            );
          }
          break;
        case 'import_confirm':
          makeWizard(3, {
            id: 'src_visual_ok',
            name: '产品说明.txt',
            sourceName: '产品说明.txt',
            size: 1280,
            format: 'txt',
            kind: 'fileLocal',
            uploading: false,
            progress: 100,
            error: null,
            createStatus: 'waiting',
            readDone: true,
            text: 'FastGPT 支持 PDF、Word、TXT、Markdown、Excel、CSV、HTML 等文档格式。',
          });
          (g.ui['wizard'] as Record<string, unknown>)['upload'] = { running: false };
          break;
        case 'items_filter_no_result':
          g.ui['itemsQuery'] = '不存在的资料';
          break;
        case 'item_chunk_search_no_result':
          g.ui['chunkQuery'] = '不存在的分块关键词';
          break;
        case 'reindex_preview':
          (g.ui['reindex'] as Record<string, unknown>)['step'] = 2;
          break;
        case 'reindex_confirm':
          (g.ui['reindex'] as Record<string, unknown>)['step'] = 3;
          break;
        case 'ai_models_default':
          g.ui['aiView'] = 'default';
          break;
        case 'ai_models_all':
          g.ui['aiView'] = 'models';
          break;
        case 'settings_appearance':
          g.ui['settingsTab'] = 'appearance';
          break;
        case 'settings_error_toast':
          g.ui['toast'] = { msg: '保存失败，请稍后重试', type: 'error' };
          break;
        case 'data_empty_trash':
          g.state.recycleBin = [];
          break;
        case 'data_reset_confirm':
          if (typeof g.fgResetLocalConfirm === 'function') {
            g.fgResetLocalConfirm();
          }
          break;
        case 'data_encrypted_export_dialog':
          if (typeof g.fgEncryptedExport === 'function') {
            void g.fgEncryptedExport().catch(() => undefined);
          }
          break;
        case 'user_menu':
          g.ui['userMenu'] = true;
          break;
        case 'sidebar_collapsed':
          // 收起/展开统一由主内容区左上角的折叠键触发
          document.querySelector<HTMLButtonElement>('.sb-toggle')?.click();
          break;
        case 'about_modal':
          if (typeof g.modal === 'function') {
            g.modal('fgAbout', {});
          }
          break;
        case 'login_default':
          g.ui['loggedIn'] = false;
          g.ui['loginMode'] = 'login';
          break;
        case 'login_register':
          g.ui['loggedIn'] = false;
          g.ui['loginMode'] = 'register';
          break;
        case 'login_error':
          g.ui['loggedIn'] = false;
          g.ui['loginMode'] = 'login';
          g.ui['loginError'] = '邮箱或密码不正确';
          break;
        default:
          throw new Error(`Unknown setup: ${inputCase.setup}`);
      }

      render();
      document.documentElement.dataset.theme = inputTheme;
    },
    {
      inputCase: shotCase,
      inputDataset: dataset,
      inputTheme: theme,
      inputViewportWidth: viewport.width,
    },
  );
  await page.waitForTimeout(120);
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
  });
}

async function collectTokens(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate((selectors) => {
    const rootStyle = getComputedStyle(document.documentElement);
    const varPrefixes = [
      '--color-',
      '--fg-',
      '--cs-',
      '--text-',
      '--bg-',
      '--surface',
      '--border',
      '--radius',
      '--font',
      '--accent',
      '--shadow',
      '--fs',
      '--sidebar',
    ];
    const variables: Record<string, string> = {};
    for (let i = 0; i < rootStyle.length; i += 1) {
      const name = rootStyle.item(i);
      if (!name.startsWith('--')) {
        continue;
      }
      if (varPrefixes.some((prefix) => name === prefix || name.startsWith(prefix))) {
        const value = rootStyle.getPropertyValue(name).trim();
        if (value) {
          variables[name] = value;
        }
      }
    }
    const styleOf = (el: Element): Record<string, unknown> => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        tag: el.tagName.toLowerCase(),
        className: typeof el.className === 'string' ? el.className : '',
        rect: {
          x: Math.round(rect.x * 100) / 100,
          y: Math.round(rect.y * 100) / 100,
          width: Math.round(rect.width * 100) / 100,
          height: Math.round(rect.height * 100) / 100,
        },
        display: style.display,
        position: style.position,
        color: style.color,
        backgroundColor: style.backgroundColor,
        borderColor: style.borderColor,
        borderWidth: style.borderWidth,
        borderRadius: style.borderRadius,
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        lineHeight: style.lineHeight,
        letterSpacing: style.letterSpacing,
        boxShadow: style.boxShadow,
        padding: style.padding,
        gap: style.gap,
      };
    };
    const elements: Record<string, Record<string, unknown>> = {};
    for (const entry of selectors) {
      const el = document.querySelector(entry.selector);
      if (el) {
        elements[entry.key] = styleOf(el);
      }
    }
    const bodyStyle = getComputedStyle(document.body);
    return {
      htmlTheme: document.documentElement.dataset.theme || '',
      bodyClass: document.body.className,
      body: {
        backgroundColor: bodyStyle.backgroundColor,
        color: bodyStyle.color,
        fontFamily: bodyStyle.fontFamily,
        fontSize: bodyStyle.fontSize,
        lineHeight: bodyStyle.lineHeight,
      },
      rootVariables: variables,
      elements,
    };
  }, TOKEN_SELECTORS);
}

function routeSlugOfRequestedPath(requestedPath: string): string | null {
  const path = requestedPath.split('?')[0] ?? '';
  const seg = path.split('/').filter(Boolean);
  if (seg.length === 0) return '/';
  if (seg[0] === 'chat') return '/chat/:sid';
  if (seg[0] === 'knowledge-bases') {
    if (seg.length === 1) return '/knowledge-bases';
    if (seg[2] === 'import') return '/knowledge-bases/:id/import';
    return '/knowledge-bases/:id';
  }
  if (seg[0] === 'knowledge-items') {
    if (seg.length === 1) return '/knowledge-items';
    if (seg[2] === 'reindex') return '/knowledge-items/:id/reindex';
    return '/knowledge-items/:id';
  }
  if (seg[0] === 'ai-services' || seg[0] === 'models') return '/ai-services';
  if (seg[0] === 'usage') return '/usage';
  if (seg[0] === 'settings') {
    const section = seg[1] || 'general';
    if (section === 'ai') return '/ai-services';
    if (section === 'trash' || section === 'data') return '/settings/data';
    if (section === 'memory') return '/settings/memory';
    return '/settings/general';
  }
  if (seg[0] === 'memories') return '/settings/memory';
  if (seg[0] === 'trash') return '/settings/data';
  if (seg[0] === 'about') return '/about';
  return '/not-found';
}

async function main(): Promise<void> {
  ensurePlaywrightBrowserPath();
  const { outDir, force, only } = parseArgs(process.argv.slice(2));
  mkdirSync(outDir, { recursive: true });

  const prototypeSource = readFileSync(PROTOTYPE_PATH);
  const prototypeSha256 = sha256(prototypeSource);
  const prototypeBytes = statSync(PROTOTYPE_PATH).size;
  const datasetA = readFixture('a');
  const datasetB = readFixture('b');
  const fixtures: Record<
    DatasetId,
    { raw: string; sha256: string; data: Record<string, unknown> }
  > = {
    a: datasetA,
    b: datasetB,
  };
  const manifestPath = join(outDir, 'manifest.json');
  const existingManifest =
    existsSync(manifestPath) && !force
      ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>)
      : null;
  const existingPrototypeSha = (existingManifest?.['prototype'] as { sha256?: string } | undefined)
    ?.sha256;
  if (existingManifest && existingPrototypeSha !== prototypeSha256 && !force) {
    process.stderr.write(
      '原型文件已变化：基准图默认不覆盖。确认需要更新基准后使用 --force 运行并记录变更原因。\n',
    );
    process.exitCode = 1;
    return;
  }

  const casesToCapture = only
    ? ALL_CASES.filter(
        (item) => item.id === only || item.slug === only || item.id === `core_${only}`,
      )
    : ALL_CASES;
  if (casesToCapture.length === 0) {
    process.stderr.write(`未找到匹配的采集用例: ${only ?? '(empty)'}\n`);
    process.exitCode = 1;
    return;
  }

  const browser = await chromium.launch({ headless: true });
  const browserVersion = browser.version();
  const captured: CapturedShot[] = [];
  const tokensPath = join(outDir, 'tokens.json');
  const tokens: Record<string, Record<string, unknown>> = !force &&
  existingManifest &&
  existsSync(tokensPath)
    ? (JSON.parse(readFileSync(tokensPath, 'utf8')) as Record<string, Record<string, unknown>>)
    : {};
  const errors: Array<{ caseId: string; viewport: string; theme: ThemeName; error: string }> = [];
  const startedAt = new Date().toISOString();

  try {
    for (const shotCase of casesToCapture) {
      const fixture = fixtures[shotCase.dataset];
      for (const theme of shotCase.themes) {
        for (const viewportId of shotCase.viewports) {
          const viewport = VIEWPORTS.find((item) => item.id === viewportId);
          if (!viewport) {
            throw new Error(`Unknown viewport: ${viewportId}`);
          }
          const fileRel = join(
            shotCase.slug,
            viewport.id,
            caseFilename(shotCase, viewport.id, theme),
          );
          const fileAbs = join(outDir, fileRel);
          const existingShot = existingManifest
            ? (existingManifest['shots'] as CapturedShot[] | undefined)?.find(
                (shot) =>
                  shot.caseId === shotCase.id &&
                  shot.viewport === viewport.id &&
                  shot.theme === theme,
              )
            : undefined;
          const expectsTokens =
            shotCase.id.startsWith('core_') &&
            (viewport.id === 'desktop_1440x900' || viewport.id === 'mobile_390x844');
          const tokenKey = `${shotCase.id}__${viewport.id}__${theme}`;
          const needsTokens = expectsTokens && !tokens[tokenKey];
          if (!force && existingShot && existsSync(fileAbs) && !needsTokens) {
            captured.push(existingShot);
            continue;
          }
          mkdirSync(dirname(fileAbs), { recursive: true });
          const context = await browser.newContext({
            viewport: { width: viewport.width, height: viewport.height },
            deviceScaleFactor: 1,
            reducedMotion: 'reduce',
            colorScheme: 'light',
            locale: 'zh-CN',
          });
          const page = await context.newPage();
          const runtimeErrors: string[] = [];
          page.on('pageerror', (error) => runtimeErrors.push(error.message));
          page.on('console', (message) => {
            if (message.type() === 'error') {
              runtimeErrors.push(`console: ${message.text()}`);
            }
          });
          try {
            // tsx/esbuild keepNames inserts __name(...) into serialized evaluate callbacks; provide a no-op in page scope.
            await page.addInitScript(() => {
              (globalThis as unknown as { __name?: (fn: unknown) => unknown }).__name = (
                fn: unknown,
              ) => fn;
            });
            await page.clock.install({ time: new Date(FIXED_NOW) });
            await page.goto(`file://${PROTOTYPE_PATH}`, { waitUntil: 'load' });
            await page.waitForFunction(
              () =>
                typeof (window as unknown as { fgNavigate?: unknown }).fgNavigate === 'function',
              undefined,
              {
                timeout: 15_000,
              },
            );
            await page.waitForTimeout(300);
            await page.addStyleTag({
              content:
                '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}',
            });
            await applyState(page, shotCase, fixture.data, viewport, theme);
            await page.waitForTimeout(80);
            if (runtimeErrors.length > 0) {
              throw new Error(runtimeErrors.join('; '));
            }
            const stateSnapshot = await page.evaluate(() => {
              const g = globalThis as unknown as {
                fgRoute?: () => { view?: string; path?: string; section?: string };
                location: Location;
              };
              const route = typeof g.fgRoute === 'function' ? g.fgRoute() : {};
              return {
                finalPath: route.path || g.location.hash.replace(/^#/, ''),
                htmlTheme: document.documentElement.dataset.theme || '',
                bodyClass: document.body.className,
              };
            });
            const buffer = await page.screenshot({
              type: 'png',
              fullPage: false,
              animations: 'disabled',
            });
            writeFileSync(fileAbs, buffer);
            const redirectExpected =
              shotCase.route !== stateSnapshot.finalPath
                ? `${shotCase.route} -> ${stateSnapshot.finalPath}`
                : null;
            const shot: CapturedShot = {
              caseId: shotCase.id,
              uiSpecRefs: shotCase.uiSpecRefs,
              route: shotCase.route,
              requestedPath: shotCase.route,
              finalPath: stateSnapshot.finalPath,
              dataset: shotCase.dataset,
              datasetSha256: fixture.sha256,
              setup: shotCase.setup,
              theme,
              viewport: viewport.id,
              width: viewport.width,
              height: viewport.height,
              file: fileRel.split('\\').join('/'),
              sha256: sha256(buffer),
              bytes: buffer.length,
              bodyClass: stateSnapshot.bodyClass,
              htmlTheme: stateSnapshot.htmlTheme,
              redirectExpected,
              ...(shotCase.notes ? { notes: shotCase.notes } : {}),
            };
            captured.push(shot);
            if (
              shotCase.id.startsWith('core_') &&
              (viewport.id === 'desktop_1440x900' || viewport.id === 'mobile_390x844')
            ) {
              const tokenData = await collectTokens(page);
              tokens[`${shotCase.id}__${viewport.id}__${theme}`] = tokenData;
            }
          } catch (error) {
            errors.push({
              caseId: shotCase.id,
              viewport: viewport.id,
              theme,
              error: error instanceof Error ? error.message : String(error),
            });
            process.stderr.write(
              `FAILED ${shotCase.id} ${theme} ${viewport.id}: ${error instanceof Error ? error.message : String(error)}\n`,
            );
          } finally {
            await context.close();
          }
        }
      }
      process.stdout.write(`captured case: ${shotCase.id}\n`);
    }
  } finally {
    await browser.close();
  }

  const expectedShots = casesToCapture.flatMap((shotCase) =>
    shotCase.themes.flatMap((theme) =>
      shotCase.viewports.map((viewportId) => `${shotCase.id}__${theme}__${viewportId}`),
    ),
  );
  const capturedKeys = new Set(
    captured.map((shot) => `${shot.caseId}__${shot.theme}__${shot.viewport}`),
  );
  const missingShots = expectedShots.filter((key) => !capturedKeys.has(key));
  const routeInventory = Array.from(
    new Set(
      ALL_CASES.map(
        (shotCase) =>
          `${shotCase.dataset}:${shotCase.route}->${routeSlugOfRequestedPath(shotCase.route)}`,
      ),
    ),
  ).sort();

  const manifest: Record<string, unknown> = {
    schemaVersion: 1,
    generatedAt: startedAt,
    // 用户拍板签署：由 `node scripts/signoff_ui_baseline.mjs --by <人> --shots <图>` 在用户
    // 看过改前/改后（已上线再加线上）截图后写入；null 表示「本轮基准未经用户拍板」，
    // 不得据此宣称验收通过（口径见 docs/ui_fidelity_and_acceptance.md）。
    signoff: (existingManifest?.['signoff'] as Record<string, unknown> | undefined) ?? null,
    prototype: {
      path: 'docs/prototype/ragbase_personal.html',
      sha256: prototypeSha256,
      bytes: prototypeBytes,
      title: 'FastGPT · 企业知识库',
      aboutVersion: 'v5.0.1 · 会话闭环与多库检索',
    },
    toolchain: {
      playwright: '1.66.1',
      chromium: browserVersion,
      fixedClock: FIXED_NOW,
      timezone: 'Asia/Shanghai',
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
      captureMode: 'viewport',
      animations: 'disabled',
    },
    repository: {
      branch: runGit(['rev-parse', '--abbrev-ref', 'HEAD']),
      commit: runGit(['rev-parse', 'HEAD']),
      note: '基准采集时工作区可能包含本轮未提交改动；原型文件哈希是基准绑定的权威标识。',
    },
    outputLayout: '<route-slug>/<viewport-id>/<caseId>__<theme>__<viewport-id>.png',
    viewports: VIEWPORTS,
    themes: {
      light: '原型最终实际渲染主题（applySettings 固定 data-theme=light，权威基准）',
      dark: '运行时设置 data-theme=dark 应用原型自带 dark CSS 的参考基准（forced_dark_reference）；正式版深色以原型 dark CSS 变量为参考并逐页复核',
    },
    datasets: {
      a: {
        id: 'visual_baseline_dataset_a',
        name: '空态 / 首次使用',
        file: 'tests/fixtures/ui/visual_baseline_dataset_a.json',
        sha256: datasetA.sha256,
        summary: {
          knowledgeBases: 0,
          items: 0,
          sessions: 0,
          memories: 0,
          recycleBin: 0,
          usageRows: 0,
          modelServices: 0,
        },
      },
      b: {
        id: 'visual_baseline_dataset_b',
        name: '含知识库、资料、对话、引用、记忆、回收站与用量',
        file: 'tests/fixtures/ui/visual_baseline_dataset_b.json',
        sha256: datasetB.sha256,
        summary: {
          knowledgeBases: 3,
          items: 5,
          sessions: 1,
          runs: 2,
          memories: 2,
          recycleBin: 1,
          usageRows: 2,
          modelServices: 1,
          modelEntries: 3,
        },
      },
    },
    routeInventory,
    cases: ALL_CASES,
    totalCases: ALL_CASES.length,
    expectedShotCount: ALL_CASES.reduce(
      (total, item) => total + item.themes.length * item.viewports.length,
      0,
    ),
    capturedShotCount: captured.length,
    missingShots,
    errors,
    shots: captured,
    componentInventory: COMPONENT_INVENTORY,
    prototypeGaps: PROTOTYPE_GAPS,
    stateCoverage: STATE_COVERAGE,
    tokens: {
      detailFile: 'tokens.json',
      note: 'token 取自原型最终渲染的计算样式（1440×900 与 390×844 的 core 页面 light/dark）；全局 token 汇总见 tests/fixtures/ui/prototype_design_tokens.json。',
      capturedSets: Object.keys(tokens).length,
    },
  };

  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(tokensPath, `${JSON.stringify(tokens, null, 2)}\n`);
  writeFileSync(
    join(outDir, 'coverage.json'),
    `${JSON.stringify({ expectedShots, captured: captured.length, missingShots, errors }, null, 2)}\n`,
  );

  if (errors.length > 0 || missingShots.length > 0) {
    process.stderr.write(
      `基准采集未完成：errors=${errors.length} missingShots=${missingShots.length}\n`,
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `UI baseline captured: cases=${ALL_CASES.length} shots=${captured.length} tokens=${Object.keys(tokens).length} out=${outDir}\n`,
  );
}

void main();
