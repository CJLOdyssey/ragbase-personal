import 'server-only';
import { and, desc, eq, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { chatRuns, feedbacks } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import type {
  FeedbackListQuery,
  FeedbackRating,
  SubmitFeedbackInput,
  UpdateFeedbackNoteInput,
} from './feedback_validation';

export type FeedbackStatus = 'pending' | 'reviewed' | 'resolved' | 'ignored';

export interface FeedbackDto {
  id: string;
  run_id: string | null;
  query: string;
  answer: string | null;
  rating: FeedbackRating;
  note: string | null;
  status: FeedbackStatus;
  created_at: string;
  updated_at: string;
}

export interface FeedbackPage {
  items: FeedbackDto[];
  pagination: {
    page: number;
    page_size: number;
    total: number;
    has_more: boolean;
  };
}

type FeedbackRow = typeof feedbacks.$inferSelect;

function toFeedbackDto(row: FeedbackRow): FeedbackDto {
  return {
    id: row.id,
    run_id: row.runId,
    query: row.query,
    answer: row.answer,
    rating: row.rating as FeedbackRating,
    note: row.note,
    status: row.status as FeedbackStatus,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

function feedbackNotFound(): AppError {
  return new AppError({
    code: 'FEEDBACK_NOT_FOUND',
    message: '反馈不存在',
    status: 404,
  });
}

function runNotFound(): AppError {
  return new AppError({
    code: 'CHAT_RUN_NOT_FOUND',
    message: '对话运行记录不存在',
    status: 404,
  });
}

export async function submitRunFeedback(
  userId: string,
  runId: string,
  input: SubmitFeedbackInput,
): Promise<FeedbackDto> {
  const row = await getDb().transaction(async (tx) => {
    const [run] = await tx
      .select({ id: chatRuns.id, question: chatRuns.question, answer: chatRuns.answer })
      .from(chatRuns)
      .where(and(eq(chatRuns.id, runId), eq(chatRuns.userId, userId)))
      .limit(1);
    if (!run) {
      throw runNotFound();
    }
    const [created] = await tx
      .insert(feedbacks)
      .values({
        userId,
        runId: run.id,
        query: run.question,
        answer: run.answer,
        rating: input.rating,
        note: input.note,
        status: 'pending',
      })
      .returning();
    if (!created) {
      throw new Error('Feedback insert returned no row');
    }
    return created;
  });
  getLogger().info({
    event: 'feedback.created',
    msg: 'answer feedback submitted',
    feedback_id: row.id,
    run_id: runId,
    rating: row.rating,
  });
  return toFeedbackDto(row);
}

export async function deleteRunFeedback(
  userId: string,
  runId: string,
): Promise<{ removed: number }> {
  const db = getDb();
  const [run] = await db
    .select({ id: chatRuns.id })
    .from(chatRuns)
    .where(and(eq(chatRuns.id, runId), eq(chatRuns.userId, userId)))
    .limit(1);
  if (!run) {
    throw runNotFound();
  }
  const removedRows = await db
    .delete(feedbacks)
    .where(and(eq(feedbacks.userId, userId), eq(feedbacks.runId, runId)))
    .returning({ id: feedbacks.id });
  getLogger().info({
    event: 'feedback.deleted',
    msg: 'answer feedback removed',
    run_id: runId,
    removed: removedRows.length,
  });
  return { removed: removedRows.length };
}

export async function listFeedbacks(
  userId: string,
  query: FeedbackListQuery,
): Promise<FeedbackPage> {
  const db = getDb();
  const [countRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(feedbacks)
    .where(eq(feedbacks.userId, userId));
  const total = Number(countRow?.total ?? 0);
  const rows = await db
    .select()
    .from(feedbacks)
    .where(eq(feedbacks.userId, userId))
    .orderBy(desc(feedbacks.createdAt), desc(feedbacks.id))
    .limit(query.page_size)
    .offset((query.page - 1) * query.page_size);
  return {
    items: rows.map(toFeedbackDto),
    pagination: {
      page: query.page,
      page_size: query.page_size,
      total,
      has_more: query.page * query.page_size < total,
    },
  };
}

export async function updateFeedbackNote(
  userId: string,
  feedbackId: string,
  input: UpdateFeedbackNoteInput,
): Promise<FeedbackDto> {
  const [updated] = await getDb()
    .update(feedbacks)
    .set({ note: input.note, updatedAt: new Date() })
    .where(and(eq(feedbacks.id, feedbackId), eq(feedbacks.userId, userId)))
    .returning();
  if (!updated) {
    throw feedbackNotFound();
  }
  getLogger().info({
    event: 'feedback.note_updated',
    msg: 'feedback note updated',
    feedback_id: updated.id,
  });
  return toFeedbackDto(updated);
}
