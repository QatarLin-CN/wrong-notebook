/**
 * POST /api/tutor/followup — 答错后开启多轮追问对话。
 * 入参含 sessionId、questionId、wrongAnswer；校验会话归属与题目归属，防越权。
 * 响应为不剧透视图（无答案/解析）。若该题已有进行中的追问则复用。
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withUser, type AuthenticatedContext } from '@/lib/api-handler';
import { prisma } from '@/lib/prisma';
import { badRequest, notFound, validationError, internalError } from '@/lib/api-errors';
import { createLogger } from '@/lib/logger';
import { createFollowup, findFollowupForQuestion } from '@/lib/tutor/followup-store';
import { followupView } from '@/lib/tutor/followup-view';

const logger = createLogger('api:tutor:followup');

const startSchema = z.object({
  sessionId: z.string().min(1),
  questionId: z.string().min(1),
  wrongAnswer: z.union([z.string(), z.number()]),
}).strict();

export const POST = withUser(async (req: Request, ctx: AuthenticatedContext) => {
  try {
    const parsed = startSchema.safeParse(await req.json());
    if (!parsed.success) return validationError('Invalid followup start', parsed.error.issues);
    const { sessionId, questionId, wrongAnswer } = parsed.data;

    // 会话必须属于当前用户
    const session = await prisma.tutorSession.findFirst({ where: { id: sessionId, userId: ctx.user.id } });
    if (!session) return notFound('陪练会话不存在或不属于当前用户');
    if (!session.questionIds.includes(questionId)) return badRequest('该题目不在本会话中');

    // 题目必须存在
    const question = await prisma.unifiedQuestion.findUnique({ where: { id: questionId } });
    if (!question) return notFound('题目不存在');

    // 复用已有的追问（刷新/重复点击幂等）
    const existing = await findFollowupForQuestion(prisma, sessionId, questionId, ctx.user.id);
    if (existing && existing.status !== 'revealed') {
      return NextResponse.json({ followup: followupView(existing), reused: true });
    }

    const created = await createFollowup(prisma, {
      userId: ctx.user.id,
      sessionId,
      question: { id: question.id, type: question.questionType, stem: question.stem, answer: question.answer },
      wrongAnswer,
    });
    return NextResponse.json({ followup: followupView(created), reused: false });
  } catch (error) {
    if (error instanceof RangeError) return badRequest(error.message);
    logger.error({ error }, 'Error starting tutor followup');
    return internalError('Failed to start tutor followup', { error, scope: 'api:tutor:followup' });
  }
});
