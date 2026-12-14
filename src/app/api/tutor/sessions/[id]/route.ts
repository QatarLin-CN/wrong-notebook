/** GET /api/tutor/sessions/[id] — 获取当前陪练会话与脱敏后的当前题。 */
import { NextResponse } from 'next/server';
import { withUser, type AuthenticatedContext } from '@/lib/api-handler';
import { prisma } from '@/lib/prisma';
import { notFound, internalError } from '@/lib/api-errors';
import { createLogger } from '@/lib/logger';
import { loadTutorSession } from '@/lib/tutor/tutor-session';
import { tutorSessionView } from '@/lib/tutor/tutor-api';

const logger = createLogger('api:tutor:session:get');

export const GET = withUser(async (_req: Request, ctx: AuthenticatedContext & { params: Promise<{ id: string }> }) => {
  try {
    const { id } = await ctx.params;
    const session = await loadTutorSession(prisma, id, ctx.user.id);
    if (!session) return notFound('陪练会话不存在或不属于当前用户');
    return NextResponse.json(await tutorSessionView(prisma, session));
  } catch (error) {
    logger.error({ error }, 'Error loading tutor session');
    return internalError('Failed to load tutor session', { error, scope: 'api:tutor:session:get' });
  }
});
