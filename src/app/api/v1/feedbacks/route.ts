import { createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { listFeedbacks } from '@/lib/chat/feedback_service';
import { parseFeedbackListQuery } from '@/lib/chat/feedback_validation';
import { runApiRoute } from '@/lib/http/api_route';

export const dynamic = 'force-dynamic';

/** Lists only the current user's submitted feedback, newest first. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/feedbacks', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const query = parseFeedbackListQuery(new URL(request.url));
    const result = await listFeedbacks(session.user.id, query);
    return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
  });
}
