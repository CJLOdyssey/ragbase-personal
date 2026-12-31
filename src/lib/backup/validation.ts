import { z } from 'zod';
import { AppError } from '@/lib/errors/app_error';

export const BACKUP_FORMAT = 'ragbase-backup';
export const BACKUP_VERSION = 2;
export const MAX_BACKUP_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_BACKUP_PASSWORD_LENGTH = 256;
export const MIN_BACKUP_PASSWORD_LENGTH = 8;
export const BACKUP_JOB_PAGE_DEFAULT = 20;
export const BACKUP_JOB_PAGE_MAX = 100;
export const BACKUP_DOWNLOAD_TTL_SECONDS = 900;

export type BackupEncryption = 'none' | 'aes256gcm';
export type BackupJobKind = 'export' | 'import';
export type BackupJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface BackupJobDto {
  id: string;
  kind: BackupJobKind;
  encryption: BackupEncryption;
  status: BackupJobStatus;
  file_size_bytes: number | null;
  error_code: string | null;
  error_message: string | null;
  download_url: string | null;
  created_at: string;
  finished_at: string | null;
}

const iso = z.string().datetime({ offset: true });
const nullableIso = iso.nullable();
const uuid = z.string().uuid();
const tagList = z.array(z.string().min(1).max(50)).max(20);

const knowledgeBaseRowSchema = z
  .object({
    id: uuid,
    name: z.string().trim().min(1).max(80),
    description: z.string().nullable(),
    // 0021 起 avatar 列已下线；保留可选字段仅为兼容旧备份包，导入时忽略。
    avatar: z.string().max(32).nullable().optional(),
    kb_type: z.enum(['dataset', 'website', 'api']),
    status: z.enum(['active', 'deleted']),
    settings_json: z.record(z.string(), z.unknown()),
    created_at: iso,
    updated_at: iso,
    deleted_at: nullableIso,
  })
  .strict();

const collectionRowSchema = z
  .object({
    id: uuid,
    kb_id: uuid,
    parent_id: uuid.nullable(),
    name: z.string().trim().min(1).max(120),
    created_at: iso,
    updated_at: iso,
    deleted_at: nullableIso,
  })
  .strict();

const documentRowSchema = z
  .object({
    id: uuid,
    kb_id: uuid,
    collection_id: uuid.nullable(),
    name: z.string().trim().min(1).max(255),
    doc_type: z.enum(['document', 'website', 'image', 'virtual']),
    format: z.string().min(1).max(20),
    mime_type: z.string().max(120).nullable(),
    size_bytes: z.number().int().min(0),
    source: z.enum(['upload', 'url', 'custom_text']),
    source_ref: z.string().nullable(),
    raw_text: z.string().nullable(),
    parse_config_json: z.record(z.string(), z.unknown()),
    status: z.enum(['pending', 'processing', 'indexed', 'failed']),
    error_code: z.string().max(64).nullable(),
    error_message: z.string().nullable(),
    chunk_count: z.number().int().min(0),
    tags: tagList,
    is_disabled: z.boolean(),
    created_at: iso,
    updated_at: iso,
    deleted_at: nullableIso,
  })
  .strict();

const chunkRowSchema = z
  .object({
    id: uuid,
    document_id: uuid,
    kb_id: uuid,
    chunk_index: z.number().int().min(0),
    text: z.string().min(1),
    token_count: z.number().int().min(0).nullable(),
    tags: tagList,
    metadata_json: z.record(z.string(), z.unknown()),
    enabled: z.boolean(),
    content_hash: z.string().regex(/^[0-9a-f]{64}$/),
    created_at: iso,
    updated_at: iso,
    deleted_at: nullableIso,
  })
  .strict();

const chatSessionRowSchema = z
  .object({
    id: uuid,
    title: z.string().trim().min(1).max(200),
    status: z.enum(['active', 'deleted']),
    kb_ids: z.array(uuid).max(50),
    created_at: iso,
    updated_at: iso,
    deleted_at: nullableIso,
  })
  .strict();

const chatRunRowSchema = z
  .object({
    id: uuid,
    session_id: uuid,
    question: z.string().min(1),
    answer: z.string().nullable(),
    thinking: z.string().nullable(),
    answer_type: z.enum(['rag', 'direct', 'no_hit']),
    kb_ids: z.array(uuid).max(50),
    attachment_document_ids: z.array(uuid).max(5),
    provider_fallback: z.boolean(),
    status: z.enum([
      'pending',
      'retrieving',
      'generating',
      'completed',
      'failed',
      'partial',
      'cancelled',
    ]),
    citations_json: z.unknown(),
    error_code: z.string().max(64).nullable(),
    latency_ms: z.number().int().min(0).nullable(),
    prompt_tokens: z.number().int().min(0),
    completion_tokens: z.number().int().min(0),
    reasoning_tokens: z.number().int().min(0),
    created_at: iso,
    updated_at: iso,
  })
  .strict();

const userSettingsRowSchema = z
  .object({
    theme: z.enum(['light', 'dark', 'system']),
    font_size: z.number().int().min(12).max(20),
    send_mode: z.enum(['enter', 'ctrl_enter']),
    accent: z.enum(['indigo', 'blue', 'teal', 'violet', 'rose']),
    reduce_motion: z.boolean(),
    language: z.enum(['zh-CN', 'zh-TW', 'en-US']).optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
    updated_at: iso,
  })
  .strict();

const trashKnowledgeBaseRowSchema = knowledgeBaseRowSchema.extend({
  status: z.literal('deleted'),
  deleted_at: iso,
});

const trashCollectionRowSchema = collectionRowSchema.extend({
  deleted_at: iso,
});

const trashDocumentRowSchema = documentRowSchema.extend({
  deleted_at: iso,
  // Carried for top-level deleted documents so import can recreate a parent KB
  // when the original active knowledge base is not part of a settings backup.
  source_kb_name: z.string().trim().min(1).max(120).optional(),
});

const trashChunkRowSchema = chunkRowSchema.extend({
  deleted_at: iso,
});

const trashChatSessionRowSchema = chatSessionRowSchema.extend({
  status: z.literal('deleted'),
  deleted_at: iso,
});

const trashPayloadSchema = z
  .object({
    knowledge_bases: z.array(trashKnowledgeBaseRowSchema).max(5000),
    collections: z.array(trashCollectionRowSchema).max(10000),
    documents: z.array(trashDocumentRowSchema).max(10000),
    chunks: z.array(trashChunkRowSchema).max(200000),
    chat_sessions: z.array(trashChatSessionRowSchema).max(5000),
    chat_runs: z.array(chatRunRowSchema).max(100000),
  })
  .strict()
  .superRefine((value, ctx) => {
    const kbIds = new Set(value.knowledge_bases.map((row) => row.id));
    for (const collection of value.collections) {
      if (!kbIds.has(collection.kb_id)) {
        ctx.addIssue({ code: 'custom', message: 'collection references missing trashed KB' });
      }
    }
    const docs = new Map(value.documents.map((row) => [row.id, row]));
    for (const chunk of value.chunks) {
      const doc = docs.get(chunk.document_id);
      if (!doc || doc.kb_id !== chunk.kb_id) {
        ctx.addIssue({ code: 'custom', message: 'chunk references missing trashed document' });
      }
    }
    const sessions = new Set(value.chat_sessions.map((row) => row.id));
    for (const run of value.chat_runs) {
      if (!sessions.has(run.session_id)) {
        ctx.addIssue({ code: 'custom', message: 'run references missing trashed session' });
      }
    }
  });

export type BackupKnowledgeBaseRow = z.infer<typeof trashKnowledgeBaseRowSchema>;
export type BackupCollectionRow = z.infer<typeof trashCollectionRowSchema>;
export type BackupDocumentRow = z.infer<typeof trashDocumentRowSchema>;
export type BackupChunkRow = z.infer<typeof trashChunkRowSchema>;
export type BackupChatSessionRow = z.infer<typeof trashChatSessionRowSchema>;
export type BackupChatRunRow = z.infer<typeof chatRunRowSchema>;
export type BackupUserSettingsRow = z.infer<typeof userSettingsRowSchema>;
export type BackupTrashPayload = z.infer<typeof trashPayloadSchema>;

export const backupPayloadSchema = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    version: z.literal(BACKUP_VERSION),
    exported_at: iso,
    include_trash: z.boolean(),
    data: z
      .object({
        user_settings: userSettingsRowSchema.nullable(),
        trash: trashPayloadSchema.nullable(),
      })
      .strict(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.include_trash && value.data.trash === null) {
      ctx.addIssue({ code: 'custom', message: 'include_trash requires trash payload' });
    }
    if (!value.include_trash && value.data.trash !== null) {
      ctx.addIssue({ code: 'custom', message: 'trash payload requires include_trash' });
    }
  });

export type BackupPayload = z.infer<typeof backupPayloadSchema>;

export interface BackupSecretEnvelope {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  encryption: 'aes256gcm';
  kdf: { name: 'pbkdf2-sha256'; iterations: 600000; salt: string };
  cipher: 'aes-256-gcm';
  iv: string;
  tag: string;
  ciphertext: string;
}

const encryptedEnvelopeSchema = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    version: z.literal(BACKUP_VERSION),
    encryption: z.literal('aes256gcm'),
    kdf: z
      .object({
        name: z.literal('pbkdf2-sha256'),
        iterations: z.literal(600000),
        salt: z.string().min(1),
      })
      .strict(),
    cipher: z.literal('aes-256-gcm'),
    iv: z.string().min(1),
    tag: z.string().min(1),
    ciphertext: z.string().min(1),
  })
  .strict();

function validationError(issues: { field: string; message: string }[]): AppError {
  return new AppError({
    code: 'VALIDATION_FAILED',
    message: '请求参数校验失败',
    status: 400,
    details: { issues },
  });
}

function passwordWeakError(): AppError {
  return new AppError({
    code: 'BACKUP_PASSWORD_WEAK',
    message: '加密备份密码至少需要 8 位',
    status: 400,
    details: { min_length: MIN_BACKUP_PASSWORD_LENGTH },
  });
}

export function backupInvalidFile(message = '备份文件损坏、格式或版本不支持'): AppError {
  return new AppError({
    code: 'BACKUP_INVALID_FILE',
    message,
    status: 422,
  });
}

function normalizePassword(raw: unknown, required: boolean): string | null {
  if (raw === undefined || raw === null || raw === '') {
    if (required) {
      throw validationError([{ field: 'password', message: '加密导出必须提供密码' }]);
    }
    return null;
  }
  if (typeof raw !== 'string') {
    throw validationError([{ field: 'password', message: '密码必须为字符串' }]);
  }
  if (raw.length > MAX_BACKUP_PASSWORD_LENGTH) {
    throw validationError([{ field: 'password', message: '密码过长' }]);
  }
  if (raw.length < MIN_BACKUP_PASSWORD_LENGTH) {
    throw passwordWeakError();
  }
  return raw;
}

export interface CreateBackupExportInput {
  encryption: BackupEncryption;
  password: string | null;
  include_trash: boolean;
}

/** Parses the strict JSON body for creating an asynchronous export job. */
export function parseCreateBackupExportBody(raw: unknown): CreateBackupExportInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const value = raw as Record<string, unknown>;
  const unknown = Object.keys(value).filter(
    (key) => !['encryption', 'password', 'include_trash'].includes(key),
  );
  if (unknown.length > 0) {
    throw validationError(unknown.map((field) => ({ field, message: '不允许的字段' })));
  }
  const encryption = value.encryption ?? 'none';
  if (encryption !== 'none' && encryption !== 'aes256gcm') {
    throw validationError([
      { field: 'encryption', message: 'encryption 仅支持 none 或 aes256gcm' },
    ]);
  }
  let includeTrash = false;
  if (value.include_trash !== undefined) {
    if (typeof value.include_trash !== 'boolean') {
      throw validationError([{ field: 'include_trash', message: 'include_trash 必须为布尔值' }]);
    }
    includeTrash = value.include_trash;
  }
  const password = normalizePassword(value.password, encryption === 'aes256gcm');
  if (encryption === 'none' && value.password !== undefined && value.password !== null) {
    if (typeof value.password !== 'string') {
      throw validationError([{ field: 'password', message: '密码必须为字符串' }]);
    }
    if (value.password.length > 0) {
      throw validationError([{ field: 'password', message: '未加密备份不需要密码' }]);
    }
  }
  return {
    encryption,
    password: encryption === 'aes256gcm' ? password : null,
    include_trash: includeTrash,
  };
}

export interface ImportBackupForm {
  file: File;
  fileBuffer: Buffer;
  password: string | null;
  overwrite: true;
}

const ALLOWED_IMPORT_FIELDS = new Set(['file', 'password', 'overwrite']);

/** Parses and validates the multipart import form without trusting any field. */
export async function parseImportBackupForm(request: Request): Promise<ImportBackupForm> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw validationError([{ field: '', message: '请求体必须为 multipart/form-data' }]);
  }
  for (const key of form.keys()) {
    if (!ALLOWED_IMPORT_FIELDS.has(key)) {
      throw validationError([{ field: key, message: '不允许的字段' }]);
    }
  }
  const file = form.get('file');
  if (!file || typeof file === 'string') {
    throw validationError([{ field: 'file', message: 'file 为必填文件字段' }]);
  }
  const overwrite = form.get('overwrite');
  if (overwrite !== 'true') {
    throw validationError([{ field: 'overwrite', message: 'overwrite 必须显式设置为 true' }]);
  }
  const passwordRaw = form.get('password');
  let password: string | null = null;
  if (passwordRaw !== null && passwordRaw !== undefined) {
    if (typeof passwordRaw !== 'string') {
      throw validationError([{ field: 'password', message: '密码必须为字符串' }]);
    }
    if (passwordRaw.length > 0) {
      password = normalizePassword(passwordRaw, false);
    }
  }
  if (file.size === 0) {
    throw validationError([{ field: 'file', message: '备份文件不能为空' }]);
  }
  if (file.size > MAX_BACKUP_FILE_BYTES) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      message: '备份文件过大',
      status: 400,
      details: { issues: [{ field: 'file', message: '备份文件不能超过 50MB' }] },
    });
  }
  const fileBuffer = Buffer.from(await file.arrayBuffer());
  if (fileBuffer.byteLength > MAX_BACKUP_FILE_BYTES) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      message: '备份文件过大',
      status: 400,
      details: { issues: [{ field: 'file', message: '备份文件不能超过 50MB' }] },
    });
  }
  return { file, fileBuffer, password, overwrite: true };
}

/** Parses an outer encrypted backup envelope, if present. */
export function parseEncryptedBackupEnvelope(raw: unknown): BackupSecretEnvelope | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (record.encryption !== 'aes256gcm') {
    return null;
  }
  const parsed = encryptedEnvelopeSchema.safeParse(raw);
  if (!parsed.success) {
    throw backupInvalidFile('加密备份封装格式无效');
  }
  return parsed.data;
}

/** Parses and strictly validates a plaintext backup payload. */
export function parseBackupPayloadBuffer(buffer: Buffer): BackupPayload {
  let raw: unknown;
  try {
    raw = JSON.parse(buffer.toString('utf8')) as unknown;
  } catch {
    throw backupInvalidFile('备份文件不是有效的 JSON');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw backupInvalidFile();
  }
  const record = raw as Record<string, unknown>;
  if (record.format !== BACKUP_FORMAT) {
    throw backupInvalidFile('备份文件格式标识不受支持');
  }
  if (record.version !== BACKUP_VERSION) {
    throw backupInvalidFile('备份文件版本不受支持');
  }
  const parsed = backupPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    throw backupInvalidFile();
  }
  return parsed.data;
}

/** Parses the backup-job list pagination (default 20, maximum 100). */
export function parseBackupListQuery(url: URL): { page: number; page_size: number } {
  const read = (field: 'page' | 'page_size', fallback: number): number => {
    const raw = url.searchParams.get(field);
    if (raw === null) {
      return fallback;
    }
    if (!/^[1-9]\d*$/.test(raw)) {
      throw validationError([{ field, message: `${field} 必须为正整数` }]);
    }
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value > 10000) {
      throw validationError([{ field, message: `${field} 超过允许范围` }]);
    }
    return value;
  };
  const page = read('page', 1);
  const pageSize = read('page_size', BACKUP_JOB_PAGE_DEFAULT);
  if (pageSize > BACKUP_JOB_PAGE_MAX) {
    throw validationError([{ field: 'page_size', message: 'page_size 超过允许范围' }]);
  }
  return { page, page_size: pageSize };
}
