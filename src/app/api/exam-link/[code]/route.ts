/**
 * GET /api/exam-link/[code] — 考生免登录取卷（地基闭合链条 G-D）
 * 依据 M4 spec-M4-01 BR-M4-01-7（时间窗外拒绝）、spec-M4-02 BR-M4-02-10（乱序按 questionId 判分）。
 *
 * 安全口径：只返回题干/选项/题型/分值等作答必需字段；
 * answerText/analysis 一律不下发。乱序只影响展示顺序，判分按 questionId 与顺序无关。
 */
import { NextResponse } from 'next/server';
import { notFound, badRequest, internalError } from '@/lib/api-errors';
import { createLogger } from '@/lib/logger';
import { prisma } from '@/lib/prisma';
import { getPublicationForSubmission } from '@/lib/exam/exam-persistence';
import { buildPaperAnswerData } from '@/lib/exam/exam-link';
import { ExamError, type ExamPublication } from '@/lib/exam/exam-submission';

const logger = createLogger('api:exam-link:paper');

/** 确定性乱序：按 code + 题 id 的稳定哈希排序，使同一考生每次取卷顺序一致（可还原映射） */
function stableShuffle<T extends { questionId: string }>(items: T[], code: string): T[] {
    const hash = (s: string) => {
        let h = 2166136261;
        for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
        return h >>> 0;
    };
    return [...items].sort((a, b) => hash(`${code}:${a.questionId}`) - hash(`${code}:${b.questionId}`));
}

export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const { code } = await params;
        const publication = await getPublicationForSubmission(prisma, code);
        if (!publication) return notFound('考试码不存在');

        // 时间窗外拒绝取卷（BR-M4-01-7）：尚未开始或已结束
        const now = Date.now();
        if (now < publication.startAt || now > publication.endAt) {
            return badRequest('不在考试时间窗内');
        }

        const { questions } = await buildPaperAnswerData(prisma, publication.paperId);
        if (questions.length === 0) return notFound('试卷没有可作答的题目');

        const ordered = publication.shuffleQuestions
            ? stableShuffle(questions, publication.code)
            : [...questions].sort((a, b) => a.order - b.order);

        // 展现层：不含 answerText / analysis；返回卷面顺序映射供 C4 成绩页还原
        const paperView = ordered.map((q, index) => ({
            questionId: q.questionId,
            displayOrder: index + 1,
            questionText: q.questionText,
            questionType: q.questionType,
            score: q.score,
        }));

        return NextResponse.json({
            code: publication.code,
            durationMinutes: publication.durationMinutes,
            requireIdentity: publication.requireIdentity,
            questionCount: paperView.length,
            questions: paperView,
            // 卷面映射（questionId → displayOrder）随取卷下发，提交时回传供成绩页还原
            layoutMap: Object.fromEntries(paperView.map((q) => [q.questionId, q.displayOrder])),
        });
    } catch (error) {
        if (error instanceof ExamError) return badRequest(error.message);
        logger.error({ error }, 'Error loading exam paper');
        return internalError('Failed to load exam paper', { error, scope: 'api:exam-link:paper' });
    }
}
