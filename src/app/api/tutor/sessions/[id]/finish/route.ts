/** POST /api/tutor/sessions/[id]/finish — 结束会话并返回总结（正确率/薄弱点建议）。 */
import { NextResponse } from 'next/server';
import { withUser, type AuthenticatedContext } from '@/lib/api-handler';
import { prisma } from '@/lib/prisma';
import { notFound, internalError } from '@/lib/api-errors';
import { createLogger } from '@/lib/logger';
import { finishSession, loadTutorSession, summarizeSession } from '@/lib/tutor/tutor-session';

const logger = createLogger('api:tutor:finish');

export const POST = withUser(async (_req: Request, ctx: AuthenticatedContext & { params: Promise<{ id: string }> }) => {
  try {
    const { id } = await ctx.params;
    const session = await loadTutorSession(prisma, id, ctx.user.id);
    if (!session) return notFound('陪练会话不存在或不属于当前用户');

    const finished = await finishSession(prisma, session);
    const summary = summarizeSession(finished);
    return NextResponse.json({
      id: finished.id,
      status: finished.status,
      finishedAt: finished.finishedAt,
      summary,
      suggestion: summary.wrong + summary.pending > 0
        ? '建议对答错/待自评的题再开一轮 wrong 模式，或针对薄弱知识点生成新题。'
        : '本轮掌握良好，可提高难度或扩大题量继续练习。',
    });
  } catch (error) {
    logger.error({ error }, 'Error finishing tutor session');
    return internalError('Failed to finish tutor session', { error, scope: 'api:tutor:finish' });
  }
});
