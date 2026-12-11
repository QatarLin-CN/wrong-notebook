/**
 * POST /api/exam-link/[code]/submit — 考生免登录提交作答（地基闭合链条 G-D）
 * 依据 M4 spec-M4-02 BR-M4-02-1—10。
 *
 * 防作弊核心：请求体用 .strict() 且不含 answerKey——考生无法自带标准答案。
 * 服务端按 publication.paperId 从 ExamQuestion 构建 answerKey/typeMap 后注入判分算法。
 * 幂等键 publicationId + 加盐 candidateKey（接库层完成）；身份缺失在加盐前校验。
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { badRequest, validationError, conflict, internalError } from '@/lib/api-errors';
import { createLogger } from '@/lib/logger';
import { prisma } from '@/lib/prisma';
import { ExamError } from '@/lib/exam/exam-submission';
import { getPublicationForSubmission, submitExamWithPersistence } from '@/lib/exam/exam-persistence';
import { buildPaperAnswerData, maskCandidateKey } from '@/lib/exam/exam-link';

const logger = createLogger('api:exam-link:submit');

const submitSchema = z.object({
    name: z.string().trim().max(100).optional(),
    // 身份缺失：在 API 边界即拒绝并给出明确业务提示（BR-M4-02-2）；
    // 接库层仍有加盐前校验作为二次防线（防绕过本接口的直接调用）
    candidateKey: z.string().min(1, '缺少考生身份绑定').max(200),
    answersJson: z.record(z.string(), z.union([z.string(), z.number()])),
    startedAt: z.number().int().optional(),
    focusLossCount: z.number().int().min(0).optional(),
    events: z.array(z.unknown()).max(500).optional(),
    // 注意：无 answerKey 字段；.strict() 使考生自带答案直接被拒（400）
}).strict();

function clientIp(req: Request): string {
    const forwarded = req.headers.get('x-forwarded-for');
    if (forwarded) return forwarded.split(',')[0].trim();
    return req.headers.get('x-real-ip') ?? '';
}

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const { code } = await params;
        const body = await req.json();
        const parsed = submitSchema.safeParse(body);
        if (!parsed.success) {
            // 区分"自带 answerKey"与其他非法字段，给出明确拒绝原因
            const hasAnswerKey = !!body && typeof body === 'object' && 'answerKey' in body;
            return validationError(
                hasAnswerKey ? '不接受考生自带标准答案' : 'Invalid exam submission',
                parsed.error.issues,
            );
        }

        const publication = await getPublicationForSubmission(prisma, code);
        if (!publication) return badRequest('考试码不存在');

        // 服务端构建判分材料：答案与题型映射只来自服务端试卷
        const { answerKey, typeMap } = await buildPaperAnswerData(prisma, publication.paperId);

        // 算法签名为 Record<string,string>；考生提交的数字答案在边界统一转字符串
        // （normalizeAnswer 内部按 String() 规范化，转换不改变判分语义）
        const answersJson: Record<string, string> = Object.fromEntries(
            Object.entries(parsed.data.answersJson).map(([qid, ans]) => [qid, String(ans)]),
        );

        const record = await submitExamWithPersistence(
            prisma,
            publication,
            {
                name: parsed.data.name,
                candidateKey: parsed.data.candidateKey,
                answersJson,
                answerKey,
                startedAt: parsed.data.startedAt,
                ip: clientIp(req),
                userAgent: req.headers.get('user-agent') ?? undefined,
                focusLossCount: parsed.data.focusLossCount,
                events: parsed.data.events,
            },
            { typeMap },
        );

        // 响应不回显完整加盐键，只给脱敏标识与分数摘要
        return NextResponse.json({
            submissionId: record.id,
            candidateMasked: maskCandidateKey(record.candidateKey),
            score: record.score,
            totalScore: record.totalScore,
            correctCount: record.correctCount,
            pendingCount: record.pendingCount,
            durationSec: record.durationSec,
            timeout: record.timeout,
        });
    } catch (error) {
        if (error instanceof ExamError) {
            // 重复提交（幂等）→ 409；其余准入失败（时间窗/身份/IP）→ 400
            const isDuplicate = /重复提交/.test(error.message);
            return isDuplicate ? conflict(error.message) : badRequest(error.message);
        }
        logger.error({ error }, 'Error submitting exam');
        return internalError('Failed to submit exam', { error, scope: 'api:exam-link:submit' });
    }
}
