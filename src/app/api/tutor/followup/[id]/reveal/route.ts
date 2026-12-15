/**
 * POST /api/tutor/followup/[id]/reveal — 主动结束追问并揭示答案与解析。
 * 触发条件：学生点「直接看答案」，或 3 轮用尽后前端调用。
 * 只有走这个端点才会返回 correctAnswer/analysis；此前所有响应均不剧透。
 */
import { NextResponse } from 'next/server';
import { withUser, type AuthenticatedContext } from '@/lib/api-handler';
import { prisma } from '@/lib/prisma';
import { notFound, internalError } from '@/lib/api-errors';
import { createLogger } from '@/lib/logger';
import { loadFollowup, markFollowupRevealed } from '@/lib/tutor/followup-store';
import { revealedView } from '@/lib/tutor/followup-view';

const logger = createLogger('api:tutor:followup:reveal');

export const POST = withUser(async (_req: Request, ctx: AuthenticatedContext & { params: Promise<{ id: string }> }) => {
  try {
    const { id } = await ctx.params;
    const state = await loadFollowup(prisma, id, ctx.user.id);
    if (!state) return notFound('追问对话不存在或不属于当前用户');

    // 题目现取答案，避免会话快照过期
    const question = await prisma.unifiedQuestion.findUnique({ where: { id: state.questionId } });
    if (!question) return notFound('题目不存在，无法揭示答案');

    const revealed = await markFollowupRevealed(prisma, state);
    return NextResponse.json({ followup: revealedView(revealed, question.answer, question.analysis) });
  } catch (error) {
    logger.error({ error }, 'Error revealing tutor followup');
    return internalError('Failed to reveal tutor followup', { error, scope: 'api:tutor:followup:reveal' });
  }
});
