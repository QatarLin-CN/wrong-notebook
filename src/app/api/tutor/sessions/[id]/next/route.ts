/** POST /api/tutor/sessions/[id]/next — 用户说「下一题」后推进；到末尾自动结束会话。 */
import { NextResponse } from 'next/server';
import { withUser, type AuthenticatedContext } from '@/lib/api-handler';
import { prisma } from '@/lib/prisma';
import { badRequest, notFound, internalError } from '@/lib/api-errors';
import { createLogger } from '@/lib/logger';
import { advanceSession, loadTutorSession } from '@/lib/tutor/tutor-session';
import { tutorSessionView } from '@/lib/tutor/tutor-api';

const logger = createLogger('api:tutor:next');

export const POST = withUser(async (_req: Request, ctx: AuthenticatedContext & { params: Promise<{ id: string }> }) => {
  try {
    const { id } = await ctx.params;
    const session = await loadTutorSession(prisma, id, ctx.user.id);
    if (!session) return notFound('陪练会话不存在或不属于当前用户');
    if (session.status === 'finished') return NextResponse.json({ ...await tutorSessionView(prisma, session), atEnd: true });

    const { atEnd, session: updated } = await advanceSession(prisma, session);
    return NextResponse.json({ ...await tutorSessionView(prisma, updated), atEnd });
  } catch (error) {
    if (error instanceof RangeError) return badRequest(error.message);
    logger.error({ error }, 'Error advancing tutor session');
    return internalError('Failed to advance tutor session', { error, scope: 'api:tutor:next' });
  }
});
