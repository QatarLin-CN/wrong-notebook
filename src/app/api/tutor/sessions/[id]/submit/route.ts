/**
 * POST /api/tutor/sessions/[id]/submit — 提交当前题作答（M3）。
 * 答案与解析只在本响应返回；提交前题目视图不含答案。重复提交返回 409。
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withUser, type AuthenticatedContext } from '@/lib/api-handler';
import { prisma } from '@/lib/prisma';
import { badRequest, conflict, notFound, validationError, internalError } from '@/lib/api-errors';
import { createLogger } from '@/lib/logger';
import {
  currentQuestion,
  judgeAnswer,
  loadTutorSession,
  recordAnswer,
} from '@/lib/tutor/tutor-session';

const logger = createLogger('api:tutor:submit');

const submitSchema = z.object({
  answer: z.union([z.string(), z.number()]),
  // 主观题自评（可选）：客观题忽略该字段
  selfCorrect: z.boolean().optional(),
}).strict();

export const POST = withUser(async (req: Request, ctx: AuthenticatedContext & { params: Promise<{ id: string }> }) => {
  try {
    const { id } = await ctx.params;
    const parsed = submitSchema.safeParse(await req.json());
    if (!parsed.success) return validationError('Invalid tutor answer', parsed.error.issues);

    const session = await loadTutorSession(prisma, id, ctx.user.id);
    if (!session) return notFound('陪练会话不存在或不属于当前用户');
    if (session.status === 'finished') return badRequest('会话已结束，无法继续作答');

    const question = await currentQuestion(prisma, session);
    if (!question) return badRequest('当前题目已不存在，无法判分');

    const result = judgeAnswer(question, parsed.data.answer, parsed.data.selfCorrect);
    const updated = await recordAnswer(prisma, session, {
      answer: String(parsed.data.answer),
      isCorrect: result.isCorrect,
      correctAnswer: result.correctAnswer,
      analysis: result.analysis,
      selfCorrect: typeof parsed.data.selfCorrect === 'boolean' ? parsed.data.selfCorrect : null,
      at: new Date().toISOString(),
    });

    return NextResponse.json({
      result,
      sessionId: updated.id,
      answeredCount: Object.keys(updated.answers).length,
    });
  } catch (error) {
    if (error instanceof RangeError) {
      if (/已作答/.test(error.message)) return conflict(error.message);
      return badRequest(error.message);
    }
    logger.error({ error }, 'Error submitting tutor answer');
    return internalError('Failed to submit tutor answer', { error, scope: 'api:tutor:submit' });
  }
});
