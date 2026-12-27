import { createHash } from 'node:crypto';
import { AppError } from '@/lib/errors/app_error';

export type DocumentFormat =
  | 'pdf'
  | 'docx'
  | 'pptx'
  | 'xlsx'
  | 'md'
  | 'txt'
  | 'csv'
  | 'json'
  | 'html'
  | 'png'
  | 'jpg'
  | 'webp'
  | 'gif';

export interface ValidatedUploadFile {
  name: string;
  format: DocumentFormat;
  extension: string;
  contentType: string;
  mimeType: string;
  docType: 'document' | 'image';
  sizeBytes: number;
  contentHash: string;
  body: Buffer;
}

interface FormatDefinition {
  canonicalExtension: string;
  mimeType: string;
  contentType: string;
  docType: 'document' | 'image';
  magic: 'pdf' | 'zip-docx' | 'zip-pptx' | 'zip-xlsx' | 'png' | 'jpeg' | 'webp' | 'gif' | 'text';
}

const FORMAT_DEFINITIONS: Record<string, FormatDefinition> = {
  pdf: {
    canonicalExtension: 'pdf',
    mimeType: 'application/pdf',
    contentType: 'application/pdf',
    docType: 'document',
    magic: 'pdf',
  },
  docx: {
    canonicalExtension: 'docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    docType: 'document',
    magic: 'zip-docx',
  },
  pptx: {
    canonicalExtension: 'pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    docType: 'document',
    magic: 'zip-pptx',
  },
  xlsx: {
    canonicalExtension: 'xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    docType: 'document',
    magic: 'zip-xlsx',
  },
  md: {
    canonicalExtension: 'md',
    mimeType: 'text/markdown',
    contentType: 'text/markdown; charset=utf-8',
    docType: 'document',
    magic: 'text',
  },
  txt: {
    canonicalExtension: 'txt',
    mimeType: 'text/plain',
    contentType: 'text/plain; charset=utf-8',
    docType: 'document',
    magic: 'text',
  },
  csv: {
    canonicalExtension: 'csv',
    mimeType: 'text/csv',
    contentType: 'text/csv; charset=utf-8',
    docType: 'document',
    magic: 'text',
  },
  json: {
    canonicalExtension: 'json',
    mimeType: 'application/json',
    contentType: 'application/json; charset=utf-8',
    docType: 'document',
    magic: 'text',
  },
  html: {
    canonicalExtension: 'html',
    mimeType: 'text/html',
    contentType: 'text/html; charset=utf-8',
    docType: 'document',
    magic: 'text',
  },
  png: {
    canonicalExtension: 'png',
    mimeType: 'image/png',
    contentType: 'image/png',
    docType: 'image',
    magic: 'png',
  },
  jpg: {
    canonicalExtension: 'jpg',
    mimeType: 'image/jpeg',
    contentType: 'image/jpeg',
    docType: 'image',
    magic: 'jpeg',
  },
  webp: {
    canonicalExtension: 'webp',
    mimeType: 'image/webp',
    contentType: 'image/webp',
    docType: 'image',
    magic: 'webp',
  },
  gif: {
    canonicalExtension: 'gif',
    mimeType: 'image/gif',
    contentType: 'image/gif',
    docType: 'image',
    magic: 'gif',
  },
};

const EXTENSION_ALIASES: Record<string, DocumentFormat> = {
  markdown: 'md',
  htm: 'html',
  jpeg: 'jpg',
  // 纯文本等价：与 src/lib/ui/kb_import.ts 的 IMPORT_FORMATS 保持一一对应，
  // 避免「前端可选、后端 415」的契约漂移（F28）。
  tsv: 'txt',
  xml: 'txt',
  yaml: 'txt',
  yml: 'txt',
  log: 'txt',
  js: 'txt',
  ts: 'txt',
  py: 'txt',
  css: 'txt',
  sql: 'txt',
  ipynb: 'json',
};

/**
 * 上传时可接受的全部扩展名（格式名 + 别名）。导出给前端白名单守卫用例，
 * 保证 src/lib/ui/kb_import.ts 的 IMPORT_FORMATS 不会单侧扩张（F28）。
 */
export const ACCEPTED_UPLOAD_EXTENSIONS: readonly string[] = [
  ...Object.keys(FORMAT_DEFINITIONS),
  ...Object.keys(EXTENSION_ALIASES),
];

const ZIP_ENTRY_MARKERS: Record<'zip-docx' | 'zip-pptx' | 'zip-xlsx', string> = {
  'zip-docx': 'word/document.xml',
  'zip-pptx': 'ppt/presentation.xml',
  'zip-xlsx': 'xl/workbook.xml',
};

function unsupportedType(message = '文件类型不受支持'): AppError {
  return new AppError({
    code: 'DOCUMENT_TYPE_UNSUPPORTED',
    message,
    status: 415,
  });
}

/** Strips path components and control characters from an untrusted upload filename. */
export function sanitizeUploadFileName(rawName: string): string {
  const withoutPath = rawName.split(/[\\/]/).pop() ?? '';
  const cleaned = withoutPath
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 1024);
  if (cleaned.length === 0 || Array.from(cleaned).length > 255) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      message: '文件名不能为空且不能超过 255 个字符',
      status: 400,
      details: { issues: [{ field: 'files.name', message: '文件名不合法' }] },
    });
  }
  const dotIndex = cleaned.lastIndexOf('.');
  if (dotIndex <= 0 || dotIndex === cleaned.length - 1) {
    throw unsupportedType('文件缺少扩展名或类型不受支持');
  }
  return cleaned;
}

function resolveFormat(name: string): { format: DocumentFormat; definition: FormatDefinition } {
  const dotIndex = name.lastIndexOf('.');
  const rawExtension = name.slice(dotIndex + 1).toLowerCase();
  const normalized = EXTENSION_ALIASES[rawExtension] ?? rawExtension;
  const definition = FORMAT_DEFINITIONS[normalized];
  if (!definition) {
    throw unsupportedType(
      '仅支持 PDF、DOCX、PPTX、XLSX、TXT、MD、CSV、JSON、HTML 及 PNG/JPG/WebP/GIF 图片',
    );
  }
  return { format: normalized as DocumentFormat, definition };
}

function matchesMagic(buffer: Buffer, magic: FormatDefinition['magic']): boolean {
  switch (magic) {
    case 'pdf':
      return buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    case 'zip-docx':
    case 'zip-pptx':
    case 'zip-xlsx': {
      const isZip =
        buffer.length >= 4 &&
        buffer[0] === 0x50 &&
        buffer[1] === 0x4b &&
        (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07);
      return isZip && buffer.includes(Buffer.from(ZIP_ENTRY_MARKERS[magic], 'ascii'));
    }
    case 'png':
      return (
        buffer.length >= 8 &&
        buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      );
    case 'jpeg':
      return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'webp':
      return (
        buffer.length >= 12 &&
        buffer.toString('ascii', 0, 4) === 'RIFF' &&
        buffer.toString('ascii', 8, 12) === 'WEBP'
      );
    case 'gif':
      return (
        buffer.length >= 6 &&
        (buffer.toString('ascii', 0, 6) === 'GIF87a' || buffer.toString('ascii', 0, 6) === 'GIF89a')
      );
    case 'text': {
      if (buffer.includes(0)) {
        return false;
      }
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(buffer);
        return true;
      } catch {
        return false;
      }
    }
  }
}

/**
 * Validates one uploaded file using extension, server-detected magic/MIME and
 * configured size limits. The client-provided MIME type is intentionally ignored.
 */
export function validateUploadBuffer(input: {
  name: string;
  buffer: Buffer;
  limits: { maxFileBytes: number; maxImageBytes: number };
}): ValidatedUploadFile {
  const name = sanitizeUploadFileName(input.name);
  const { format, definition } = resolveFormat(name);
  const sizeLimit =
    definition.docType === 'image' ? input.limits.maxImageBytes : input.limits.maxFileBytes;
  if (input.buffer.length > sizeLimit) {
    const limitMb = Math.floor(sizeLimit / (1024 * 1024));
    throw new AppError({
      code: 'DOCUMENT_TOO_LARGE',
      message: `单个文件不能超过 ${limitMb}MB`,
      status: 413,
      details: {
        resource: 'file_size',
        limit_bytes: sizeLimit,
        size_bytes: input.buffer.length,
        name,
      },
    });
  }
  if (!matchesMagic(input.buffer, definition.magic)) {
    throw unsupportedType('文件内容与扩展名不匹配或格式已损坏');
  }
  return {
    name,
    format,
    extension: definition.canonicalExtension,
    contentType: definition.contentType,
    mimeType: definition.mimeType,
    docType: definition.docType,
    sizeBytes: input.buffer.length,
    contentHash: createHash('sha256').update(input.buffer).digest('hex'),
    body: input.buffer,
  };
}

/** Lists the supported canonical formats for API filter validation. */
export const SUPPORTED_DOCUMENT_FORMATS: readonly DocumentFormat[] = Object.keys(
  FORMAT_DEFINITIONS,
) as DocumentFormat[];
