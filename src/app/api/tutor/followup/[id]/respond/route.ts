/**
 * POST /api/tutor/followup/[id]/respond — 学生对本轮追问作出回应，推进到下一轮。
 *
 * 两种用法：
 * 1) 仅回应（response 文本）：记录思路，进入下一轮追问。
 * 2) 带 newAnswer：按 UnifiedQuestion 现取答案本地判分；判对则 resolved 并停止追问。
 *    主观题 newAnswer 需配合 selfCorrect 才能判定，否则视为未判定（null）。
 *
 * 响应恒为不剧透视图；判对/轮次用尽时 nextPrompt=null，由前端引导去 /reveal 或下一题。
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withUser, type AuthenticatedContext } from '@/lib/api-handler';
import { prisma } from '@/lib/prisma';
import { badRequest, notFound, validationError, internalError } from '@/lib/api-errors';
import { createLogger } from '@/lib/logger';
import { loadFollowup, respondFollowup } from '@/lib/tutor/followup-store';
import { followupView } from '@/lib/tutor/followup-view';
import { judgeAnswer } from '@/lib/tutor/tutor-session';

const logger = createLogger('api:tutor:followup:respond');

const respondSchema = z.object({
  response: z.string().min(1).max(2000),
  newAnswer: z.union([z.string(), z.number()]).optional(),
  selfCorrect: z.boolean().optional(),
}).strict();

export const POST = withUser(async (req: Request, ctx: AuthenticatedContext & { params: Promise<{ id: string }> }) => {
  try {
    const { id } = await ctx.params;
    const parsed = respondSchema.safeParse(await req.json());
    if (!parsed.success) return validationError('Invalid followup response', parsed.error.issues);

    const state = await loadFollowup(prisma, id, ctx.user.id);
    if (!state) return notFound('追问对话不存在或不属于当前用户');
    if (state.status !== 'probing' || state.revealed) return badRequest('追问已结束，无法继续回应');

    let correct: boolean | null = null;
    if (parsed.data.newAnswer !== undefined) {
      const question = await prisma.unifiedQuestion.findUnique({ where: { id: state.questionId } });
      if (!question) return notFound('题目不存在，无法判分');
      correct = judgeAnswer(question, parsed.data.newAnswer, parsed.data.selfCorrect).isCorrect;
    }

    const updated = await respondFollowup(prisma, state, parsed.data.response, correct);
    return NextResponse.json({
      followup: followupView(updated.state),
      nextPrompt: updated.nextPrompt,
      /** 判对为 true 时前端可提示「答对了」，但答案仍在 /reveal 才给出 */
      answeredCorrectly: correct === true,
    });
  } catch (error) {
    if (error instanceof RangeError) return badRequest(error.message);
    logger.error({ error }, 'Error responding to tutor followup');
    return internalError('Failed to respond to tutor followup', { error, scope: 'api:tutor:followup:respond' });
  }
});
