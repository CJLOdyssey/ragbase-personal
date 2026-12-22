import 'server-only';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import { memories, memorySettings, users } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { MAX_PROMPT_MEMORIES, type CreateMemoryInput, type UpdateMemoryInput } from './validation';

export interface MemoryDto {
  id: string;
  content: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface MemorySettingsDto {
  enabled: boolean;
}

export interface PromptMemory {
  id: string;
  content: string;
}

type MemoryRow = typeof memories.$inferSelect;
type MemorySettingsRow = typeof memorySettings.$inferSelect;

function toMemoryDto(row: MemoryRow): MemoryDto {
  return {
    id: row.id,
    content: row.content,
    enabled: row.enabled,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
    deleted_at: row.deletedAt ? row.deletedAt.toISOString() : null,
  };
}

function memoryNotFound(): AppError {
  return new AppError({
    code: 'MEMORY_NOT_FOUND',
    message: '长期记忆不存在',
    status: 404,
  });
}

function memoryLimitExceeded(limit: number, used: number): AppError {
  return new AppError({
    code: 'MEMORY_LIMIT_EXCEEDED',
    message: `长期记忆最多保存 ${limit} 条`,
    status: 409,
    details: { resource: 'memories', limit, used },
  });
}

export async function listMemories(userId: string): Promise<MemoryDto[]> {
  const limit = Math.max(1, getServerConfig().quota.maxMemories);
  const rows = await getDb()
    .select()
    .from(memories)
    .where(and(eq(memories.userId, userId), isNull(memories.deletedAt)))
    .orderBy(desc(memories.updatedAt), desc(memories.id))
    .limit(limit);
  return rows.map(toMemoryDto);
}

export async function createMemory(userId: string, input: CreateMemoryInput): Promise<MemoryDto> {
  const limit = getServerConfig().quota.maxMemories;
  const row = await getDb().transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
    const [countRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(memories)
      .where(and(eq(memories.userId, userId), isNull(memories.deletedAt)));
    const used = Number(countRow?.count ?? 0);
    if (used >= limit) {
      throw memoryLimitExceeded(limit, used);
    }
    const [created] = await tx
      .insert(memories)
      .values({ userId, content: input.content, enabled: true })
      .returning();
    if (!created) {
      throw new Error('Memory insert returned no row');
    }
    return created;
  });
  getLogger().info({
    event: 'memory.created',
    msg: 'long-term memory created',
    memory_id: row.id,
  });
  return toMemoryDto(row);
}

export async function updateMemory(
  userId: string,
  memoryId: string,
  input: UpdateMemoryInput,
): Promise<MemoryDto> {
  const row = await getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: memories.id })
      .from(memories)
      .where(
        and(eq(memories.id, memoryId), eq(memories.userId, userId), isNull(memories.deletedAt)),
      )
      .for('update');
    if (!existing) {
      throw memoryNotFound();
    }
    const updateSet: Partial<Pick<MemoryRow, 'content' | 'enabled' | 'updatedAt'>> = {
      updatedAt: new Date(),
    };
    if (input.content !== undefined) {
      updateSet.content = input.content;
    }
    if (input.enabled !== undefined) {
      updateSet.enabled = input.enabled;
    }
    const [updated] = await tx
      .update(memories)
      .set(updateSet)
      .where(eq(memories.id, memoryId))
      .returning();
    if (!updated) {
      throw memoryNotFound();
    }
    return updated;
  });
  getLogger().info({
    event: 'memory.updated',
    msg: 'long-term memory updated',
    memory_id: row.id,
    enabled: row.enabled,
  });
  return toMemoryDto(row);
}

export async function softDeleteMemory(userId: string, memoryId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: memories.id })
      .from(memories)
      .where(
        and(eq(memories.id, memoryId), eq(memories.userId, userId), isNull(memories.deletedAt)),
      )
      .for('update');
    if (!existing) {
      throw memoryNotFound();
    }
    const now = new Date();
    await tx
      .update(memories)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(memories.id, memoryId));
  });
  getLogger().info({
    event: 'memory.deleted',
    msg: 'long-term memory soft deleted',
    memory_id: memoryId,
  });
}

async function ensureMemorySettings(userId: string): Promise<MemorySettingsRow> {
  const db = getDb();
  await db.insert(memorySettings).values({ userId }).onConflictDoNothing();
  const [row] = await db
    .select()
    .from(memorySettings)
    .where(eq(memorySettings.userId, userId))
    .limit(1);
  if (!row) {
    throw new Error('Memory settings missing after initialization');
  }
  return row;
}

export async function getMemorySettings(userId: string): Promise<MemorySettingsDto> {
  const row = await ensureMemorySettings(userId);
  return { enabled: row.enabled };
}

export async function updateMemorySettings(
  userId: string,
  input: { enabled: boolean },
): Promise<MemorySettingsDto> {
  const [row] = await getDb()
    .insert(memorySettings)
    .values({ userId, enabled: input.enabled })
    .onConflictDoUpdate({
      target: memorySettings.userId,
      set: { enabled: input.enabled, updatedAt: new Date() },
    })
    .returning();
  if (!row) {
    throw new Error('Memory settings upsert returned no row');
  }
  getLogger().info({
    event: 'memory.settings_updated',
    msg: 'long-term memory master switch updated',
    enabled: row.enabled,
  });
  return { enabled: row.enabled };
}

/**
 * Loads memories eligible for prompt injection in newest-first order.
 * The master switch defaults to enabled when no settings row exists yet.
 */
export async function loadPromptMemories(userId: string): Promise<PromptMemory[]> {
  const db = getDb();
  const [settings] = await db
    .select({ enabled: memorySettings.enabled })
    .from(memorySettings)
    .where(eq(memorySettings.userId, userId))
    .limit(1);
  if (settings && !settings.enabled) {
    return [];
  }
  const rows = await db
    .select({ id: memories.id, content: memories.content })
    .from(memories)
    .where(and(eq(memories.userId, userId), isNull(memories.deletedAt), eq(memories.enabled, true)))
    .orderBy(desc(memories.updatedAt), desc(memories.id))
    .limit(MAX_PROMPT_MEMORIES);
  return rows;
}
