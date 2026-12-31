import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { deleteRunFeedback, submitRunFeedback } from '@/lib/chat/feedback_service';
import { parseSubmitFeedbackBody } from '@/lib/chat/feedback_validation';
import { runApiRoute } from '@/lib/http/api_route';
import { parseResourceId } from '@/lib/knowledge/validation';

export const dynamic = 'force-dynamic';

interface RunFeedbackRouteContext {
  params: Promise<{ id: string }>;
}

/** Submits server-reviewed pending feedback for one run owned by the user. */
export async function POST(request: Request, context: RunFeedbackRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/chat/runs/{id}/feedback', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const runId = parseResourceId(id, 'id');
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseSubmitFeedbackBody(rawBody);
    const created = await submitRunFeedback(session.user.id, runId, input);
    return createJsonResponse({
      body: created,
      status: 201,
      requestId,
      setCookies: session.setCookies,
    });
  });
}

/** Cancels the current user's feedback on one run (prototype click-again-to-clear). */
export async function DELETE(
  request: Request,
  context: RunFeedbackRouteContext,
): Promise<Response> {
  return runApiRoute(
    '/api/v1/chat/runs/{id}/feedback',
    'DELETE',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const { id } = await context.params;
      const runId = parseResourceId(id, 'id');
      const result = await deleteRunFeedback(session.user.id, runId);
      return createJsonResponse({
        body: result,
        status: 200,
        requestId,
        setCookies: session.setCookies,
      });
    },
  );
}
