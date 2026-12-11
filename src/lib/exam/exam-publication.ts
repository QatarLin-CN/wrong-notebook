/**
 * M4-C1 考试发布准入（统一模型考试模块）。
 *
 * 对应规格：spec/exam-publish/spec-M4-01.md 的 BR-M4-01-1—7。
 * 逻辑复用 unified-model-spike/src/adapter.mjs 的 createExamPublication，
 * 存储（已有 code 集合、时钟）以参数注入，保持零依赖、不触碰 prisma / 生产数据。
 */

export interface ExamPublicationInput {
    paperId: string;
    code: string;
    adminToken: string;
    startAt: string | number;
    endAt: string | number;
    durationMinutes: number;
    requireIdentity?: boolean;
    allowIpRanges?: string[];
    shuffleQuestions?: boolean;
}

export interface ExamPublicationOptions {
    /** 已存在的 code 集合，用于唯一约束校验（由上层从存储读出后注入） */
    existingCodes?: readonly string[];
    /** 注入时钟，默认 Date.now()，便于未来时间窗测试 */
    now?: number;
}

export interface ExamPublication {
    id: string;
    paperId: string;
    code: string;
    adminToken: string;
    startAt: number;
    endAt: number;
    durationMinutes: number;
    requireIdentity: boolean;
    allowIpRanges: string[];
    shuffleQuestions: boolean;
    createdAt: string;
}

/**
 * 创建考试发布记录。
 * - 必填字段缺失 → TypeError（错误信息指明字段名）
 * - endAt <= startAt → RangeError
 * - code 重复 → Error（唯一约束，错误信息含 code）
 */
export function createExamPublication(
    input: ExamPublicationInput,
    options: ExamPublicationOptions = {},
): ExamPublication {
    const { paperId, code, adminToken } = input;
    for (const [name, value] of [
        ["paperId", paperId],
        ["code", code],
        ["adminToken", adminToken],
    ] as const) {
        if (value === undefined || value === null || String(value).trim() === "") {
            throw new TypeError(`${name} 必填`);
        }
    }

    const start = new Date(input.startAt).getTime();
    const end = new Date(input.endAt).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || !(end > start)) {
        throw new RangeError("endAt 必须晚于 startAt");
    }

    const existing = options.existingCodes ?? [];
    if (existing.includes(code)) {
        throw new Error(`code 已存在（唯一约束冲突）: ${code}`);
    }

    return {
        id: `pub_${code}`,
        paperId,
        code,
        adminToken,
        startAt: start,
        endAt: end,
        durationMinutes: input.durationMinutes,
        requireIdentity: input.requireIdentity ?? true,
        allowIpRanges: [...(input.allowIpRanges ?? [])],
        shuffleQuestions: input.shuffleQuestions ?? true,
        createdAt: new Date(options.now ?? Date.now()).toISOString(),
    };
}
