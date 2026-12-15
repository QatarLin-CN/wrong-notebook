/**
 * GET /api/tutor/banks — M3 对话陪练开局页的题库下拉数据。
 * 仅返回当前用户自己的 PracticeBank；附带题目数与未 retirement 的错题数，
 * 供 UI 提示「该库暂无题目 / 暂无错题」。只读、withUser 鉴权。
 */
import { NextResponse } from 'next/server';
import { withUser, type AuthenticatedContext } from '@/lib/api-handler';
import { prisma } from '@/lib/prisma';
import { internalError } from '@/lib/api-errors';
import { createLogger } from '@/lib/logger';

const logger = createLogger('api:tutor:banks');

export const GET = withUser(async (_req: Request, ctx: AuthenticatedContext) => {
    try {
        const banks = await prisma.practiceBank.findMany({
            where: { ownerId: ctx.user.id },
            orderBy: { createdAt: 'desc' },
            select: {
                id: true,
                name: true,
                _count: { select: { questions: true } },
            },
        });

        const wrongCounts = await prisma.wrongQuestionStat.groupBy({
            by: ['bankId'],
            where: {
                bankId: { in: banks.map((b) => b.id) },
                wrongCount: { gt: 0 },
                retired: false,
            },
            _count: { _all: true },
        });
        const wrongByBank = new Map(wrongCounts.map((row) => [row.bankId, row._count._all]));

        return NextResponse.json({
            banks: banks.map((b) => ({
                id: b.id,
                name: b.name,
                questionCount: b._count.questions,
                wrongCount: wrongByBank.get(b.id) ?? 0,
            })),
        });
    } catch (error) {
        logger.error({ error }, 'Error listing tutor banks');
        return internalError('Failed to list tutor banks', { error, scope: 'api:tutor:banks' });
    }
});
