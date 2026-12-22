import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { updateFeedbackNote } from '@/lib/chat/feedback_service';
import { parseUpdateFeedbackNoteBody } from '@/lib/chat/feedback_validation';
import { runApiRoute } from '@/lib/http/api_route';
import { parseResourceId } from '@/lib/knowledge/validation';

export const dynamic = 'force-dynamic';

interface FeedbackRouteContext {
  params: Promise<{ id: string }>;
}

/** Updates only the note field of feedback owned by the current user. */
export async function PATCH(request: Request, context: FeedbackRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/feedbacks/{id}', 'PATCH', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const feedbackId = parseResourceId(id, 'id');
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseUpdateFeedbackNoteBody(rawBody);
    const updated = await updateFeedbackNote(session.user.id, feedbackId, input);
    return createJsonResponse({ body: updated, requestId, setCookies: session.setCookies });
  });
}
