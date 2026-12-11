/**
 * POST /api/exam-link/publish — 在线考试发布（教师端，登录鉴权）
 * 地基闭合链条 G-D 后端 API 闭环。依据 M4 spec-M4-01 BR-M4-01-1—7。
 *
 * 安全口径：
 * - 标准答案只存服务端，发布响应不返回 answerKey。
 * - adminToken 服务端生成强随机值并仅此回显一次；发布方也可自带 token（兼容规格"发布方生成"）。
 * - code 全局唯一；重复由唯一约束拦截（BR-M4-01-6）。
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withUser } from '@/lib/api-handler';
import type { AuthenticatedContext } from '@/lib/api-handler';
import { prisma } from '@/lib/prisma';
import { badRequest, validationError, conflict, internalError } from '@/lib/api-errors';
import { createLogger } from '@/lib/logger';
import { publishExamWithPersistence } from '@/lib/exam/exam-persistence';
import { generateExamCode, generateAdminToken, countReadyQuestions } from '@/lib/exam/exam-link';

const logger = createLogger('api:exam-link:publish');

const publishSchema = z.object({
    paperId: z.string().min(1),
    // code 可指定（便于教师记忆）；省略则服务端生成强随机码
    code: z.string().trim().min(4).max(64).regex(/^[A-Za-z0-9_-]+$/, '仅允许字母数字下划线连字符').optional(),
    // adminToken 可自带（≥12 字符）；省略则服务端生成 32 字节强随机
    adminToken: z.string().min(12).max(256).optional(),
    startAt: z.union([z.string().datetime(), z.number().int()]),
    endAt: z.union([z.string().datetime(), z.number().int()]),
    durationMinutes: z.number().int().min(1).max(600),
    requireIdentity: z.boolean().default(true),
    allowIpRanges: z.array(z.string().min(1)).max(50).optional(),
    shuffleQuestions: z.boolean().default(true),
}).strict();

export const POST = withUser(async (req: Request, _ctx: AuthenticatedContext) => {
    try {
        const parsed = publishSchema.safeParse(await req.json());
        if (!parsed.success) {
            return validationError('Invalid exam publish request', parsed.error.issues);
        }
        const data = parsed.data;

        // 前置：试卷存在且有就绪题（BR-M4-01 前置条件），否则发布空卷没有意义
        const ready = await countReadyQuestions(prisma, data.paperId);
        if (ready === 0) {
            return badRequest('试卷不存在或没有就绪题目，无法发布');
        }

        const code = data.code ?? generateExamCode();
        const adminToken = data.adminToken ?? generateAdminToken();
        const pub = await publishExamWithPersistence(prisma, {
            paperId: data.paperId,
            code,
            adminToken,
            startAt: data.startAt,
            endAt: data.endAt,
            durationMinutes: data.durationMinutes,
            requireIdentity: data.requireIdentity,
            allowIpRanges: data.allowIpRanges,
            shuffleQuestions: data.shuffleQuestions,
        });

        // 仅回显必要字段；answerKey 不落在此响应，adminToken 仅此一次给发布方保管
        return NextResponse.json({
            id: pub.id,
            code: pub.code,
            adminToken: pub.adminToken,
            paperId: pub.paperId,
            startAt: pub.startAt,
            endAt: pub.endAt,
            durationMinutes: pub.durationMinutes,
            requireIdentity: pub.requireIdentity,
            shuffleQuestions: pub.shuffleQuestions,
            questionCount: ready,
        }, { status: 201 });
    } catch (error) {
        // 唯一约束冲突（code 重复）：算法层先查重抛普通 Error，落库层抛 Prisma P2002，两者都归 409
        if (error && typeof error === 'object' && (error as { code?: string }).code === 'P2002') {
            return conflict('发布码 code 已存在');
        }
        if (error instanceof Error && /code 已存在/.test(error.message)) {
            return conflict('发布码 code 已存在');
        }
        if (error instanceof TypeError) {
            return validationError('Invalid exam publish request', [{ message: error.message }]);
        }
        if (error instanceof RangeError) {
            return badRequest(error.message);
        }
        logger.error({ error }, 'Error publishing exam link');
        return internalError('Failed to publish exam', { error, scope: 'api:exam-link:publish' });
    }
});
