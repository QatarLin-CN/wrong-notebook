/**
 * GET /api/exam-link/[code]/results — 成绩回收（教师端，登录鉴权 + adminToken 校验）
 * 地基闭合链条 G-D。依据 M4 spec-M4-04 BR-M4-04-1—8。
 *
 * 安全口径：
 * - 双重鉴权：withUser（教师登录）+ 请求头 x-admin-token 与发布时生成的 adminToken 比对。
 * - candidateKey 脱敏（BR-2），不出现明文学号。
 * - 切屏/超时/时序异常仅提示标红，不作作弊结论（BR-3/4/5，D3 人工复核层）。
 * - 不存在的 code 返回空列表而非异常（BR-7）。
 */
import { NextResponse } from 'next/server';
import { withUser } from '@/lib/api-handler';
import type { AuthenticatedContext } from '@/lib/api-handler';
import { unauthorized, internalError } from '@/lib/api-errors';
import { createLogger } from '@/lib/logger';
import { prisma } from '@/lib/prisma';
import { getPublicationForSubmission, listSubmissions } from '@/lib/exam/exam-persistence';
import { maskCandidateKey, extractAnomalyHints } from '@/lib/exam/exam-link';

const logger = createLogger('api:exam-link:results');

export const GET = withUser(async (
    req: Request,
    { params }: AuthenticatedContext & { params: Promise<{ code: string }> },
) => {
    try {
        const { code } = await params;
        const publication = await getPublicationForSubmission(prisma, code);
        // BR-M4-04-7：不存在的考试码返回空列表，不抛异常
        if (!publication) {
            return NextResponse.json({ code, paperId: null, totalSubmissions: 0, entries: [] });
        }

        // 双重鉴权：发布时生成的 adminToken 必须匹配（防越权查看他人考试成绩）
        const provided = req.headers.get('x-admin-token') ?? '';
        if (!provided || provided !== publication.adminToken) {
            return unauthorized('adminToken 无效或缺失');
        }

        const submissions = await listSubmissions(prisma, publication.id);
        const total = publication.durationMinutes * 60;
        const entries = submissions.map((s) => {
            const timeout = s.durationSec > total;
            const hints = extractAnomalyHints(s.eventJson);
            if (s.focusLossCount > 0) hints.push(`切屏 ${s.focusLossCount} 次`);
            if (timeout) hints.push('作答超时');
            return {
                submissionId: s.id,
                name: s.name,
                candidateMasked: maskCandidateKey(s.candidateKey),
                score: s.score,
                totalScore: s.totalScore,
                correctCount: s.correctCount,
                pendingCount: s.pendingCount,
                durationSec: s.durationSec,
                submittedAt: s.submittedAt,
                ip: s.ip,
                userAgent: s.userAgent,
                // 异常只作提示，供教师人工复核；不作作弊判定、不自动改分
                anomalyHints: hints,
                needsReview: hints.length > 0,
                reviewStatus: 'pending', // 人工复核标记位；本版不改成绩、不自动判定
            };
        });

        return NextResponse.json({
            code: publication.code,
            paperId: publication.paperId,
            totalSubmissions: entries.length,
            entries,
        });
    } catch (error) {
        logger.error({ error }, 'Error listing exam results');
        return internalError('Failed to list exam results', { error, scope: 'api:exam-link:results' });
    }
});
