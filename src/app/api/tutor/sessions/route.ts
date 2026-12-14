/**
 * POST /api/tutor/sessions — M3 对话陪练：开始一轮一题一题陪学。
 * 登录鉴权；题库/学科/题型可筛选；wrong 模式从 WrongQuestionStat 取错题。
 * 响应中的 currentQuestion 已脱敏（无答案/解析）。
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withUser, type AuthenticatedContext } from '@/lib/api-handler';
import { prisma } from '@/lib/prisma';
import { badRequest, validationError, internalError } from '@/lib/api-errors';
import { createLogger } from '@/lib/logger';
import {
  createTutorSession,
  selectQuestionIds,
  TUTOR_MODES,
} from '@/lib/tutor/tutor-session';
import { tutorSessionView } from '@/lib/tutor/tutor-api';

const logger = createLogger('api:tutor:sessions');

const startSchema = z.object({
  bankId: z.string().min(1).optional(),
  mode: z.enum(TUTOR_MODES).default('sequential'),
  count: z.number().int().min(1).max(100).default(10),
  questionTypes: z.array(z.string().min(1)).max(20).optional(),
  subjectId: z.string().min(1).optional(),
}).strict();

export const POST = withUser(async (req: Request, ctx: AuthenticatedContext) => {
  try {
    const parsed = startSchema.safeParse(await req.json());
    if (!parsed.success) return validationError('Invalid tutor session request', parsed.error.issues);
    const { bankId, mode, count, questionTypes, subjectId } = parsed.data;

    if (mode === 'wrong' && !bankId) {
      return badRequest('wrong 模式需要指定 bankId（错题统计按题库上下文组织）');
    }

    let wrongIds = new Set<string>();
    if (mode === 'wrong' && bankId) {
      const stats = await prisma.wrongQuestionStat.findMany({
        where: { bankId, wrongCount: { gt: 0 }, retired: false },
        select: { questionId: true },
      });
      wrongIds = new Set(stats.map((s) => s.questionId));
    }

    const questions = await prisma.unifiedQuestion.findMany({
      where: {
        ...(bankId ? { practiceBankId: bankId } : {}),
        ...(subjectId ? { subjectId } : {}),
        ...(questionTypes?.length ? { questionType: { in: questionTypes } } : {}),
      },
      orderBy: { createdAt: 'asc' },
      take: 500,
      select: { id: true },
    });
    if (questions.length === 0) return badRequest('没有符合筛选条件的题目，无法开始练习');

    const questionIds = selectQuestionIds(
      questions.map((q) => ({ id: q.id, wrong: wrongIds.has(q.id) })),
      { mode, count },
    );
    const session = await createTutorSession(prisma, {
      userId: ctx.user.id,
      bankId: bankId ?? null,
      mode,
      questionIds,
    });
    return NextResponse.json(await tutorSessionView(prisma, session), { status: 201 });
  } catch (error) {
    if (error instanceof RangeError) return badRequest(error.message);
    logger.error({ error }, 'Error starting tutor session');
    return internalError('Failed to start tutor session', { error, scope: 'api:tutor:sessions' });
  }
});
