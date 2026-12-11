/**
 * M4-C2 作答判分（统一模型考试模块）。
 *
 * 对应规格：spec/exam-submit/spec-M4-02.md 的 BR-M4-02-1—10。
 * 判分逻辑复用 unified-model-spike/src/adapter.mjs 的 submitExam / normalizeAnswer，
 * 存储（existing 提交、时钟、题型映射）以参数注入，保持零依赖、不触碰 prisma / 生产数据。
 * D3 边界：只提高成本 + 留痕，不作作弊结论；主观题本版人工复核，不计入自动分。
 */

import type { ExamPublication as _ExamPublication } from "@/lib/exam/exam-publication";

/** 重导出发布类型，便于调用方与测试从单一模块引用统一模型考试类型 */
export type ExamPublication = _ExamPublication;

export class ExamError extends Error {}

export interface ExamSubmissionInput {
    name?: string;
    candidateKey: string;
    answersJson: Record<string, string>;
    answerKey: Record<string, string>;
    startedAt?: number;
    ip?: string;
    userAgent?: string;
    focusLossCount?: number;
    events?: unknown[];
}

export interface ExamSubmissionOptions {
    now?: number;
    typeMap?: Record<string, string>;
    existing?: Array<{ publicationId: string; candidateKey: string }>;
}

export interface AnswerDetail {
    questionId: string;
    result: "correct" | "wrong" | "not_attempted";
}

export interface ExamSubmissionRecord {
    id: string;
    publicationId: string;
    name: string;
    candidateKey: string;
    answersJson: string;
    score: number;
    totalScore: number;
    correctCount: number;
    pendingCount: number;
    durationSec: number;
    timeout: boolean;
    ip: string | null;
    userAgent: string | null;
    focusLossCount: number;
    eventJson: string;
    detail: AnswerDetail[];
    submittedAt: string;
}

const TYPE_TO_WN: Record<string, string> = {
    multi_choice: "multiple_choice",
    short_answer: "solution",
};

/** 答案规范化（复用 spike）：单选统一大写、多选去分隔符去重排序、判断归一 True/False */
export function normalizeExamAnswer(type: string, answer: unknown): string {
    const raw = String(answer ?? "").trim();
    const canonical = TYPE_TO_WN[type] ?? type;
    if (canonical === "single_choice") {
        const m = raw.match(/^[A-Za-z]$/);
        return m ? m[0].toUpperCase() : raw;
    }
    if (canonical === "multiple_choice") {
        const letters = raw
            .split(/[\s,，、]+/)
            .filter(Boolean)
            .map((s) => s.toUpperCase())
            .filter((s) => /^[A-Z]$/.test(s));
        return [...new Set(letters)].sort().join(",");
    }
    if (canonical === "true_false") {
        if (/^(true|对|正确|1)$/i.test(raw)) return "True";
        if (/^(false|错|错误|0)$/i.test(raw)) return "False";
        return raw;
    }
    return raw;
}

/**
 * 提交作答并判分。
 * 校验顺序：时间窗 → 身份 → 幂等 → IP 白名单，与 spike 一致。
 */
export function submitExam(
    publication: ExamPublication,
    submission: ExamSubmissionInput,
    options: ExamSubmissionOptions = {},
): ExamSubmissionRecord {
    const now = options.now ?? Date.now();
    if (now < publication.startAt || now > publication.endAt) {
        throw new ExamError("不在考试时间窗内");
    }
    if (publication.requireIdentity && !submission.candidateKey) {
        throw new ExamError("缺少考生身份绑定");
    }
    const existing = options.existing ?? [];
    if (
        existing.some(
            (s) => s.publicationId === publication.id && s.candidateKey === submission.candidateKey,
        )
    ) {
        throw new ExamError("重复提交（幂等拒绝）");
    }
    if (
        publication.allowIpRanges.length > 0 &&
        !publication.allowIpRanges.some((prefix) => String(submission.ip ?? "").startsWith(prefix))
    ) {
        throw new ExamError("IP 不在白名单内");
    }

    const answers = submission.answersJson ?? {};
    const typeMap = options.typeMap ?? {};
    let correctCount = 0;
    let pendingCount = 0;
    const detail: AnswerDetail[] = [];
    for (const [questionId, key] of Object.entries(submission.answerKey ?? {})) {
        const given = answers[questionId];
        if (given === undefined || given === null || String(given).trim() === "") {
            pendingCount += 1;
            detail.push({ questionId, result: "not_attempted" });
            continue;
        }
        const type = typeMap[questionId] ?? "solution";
        const ok = normalizeExamAnswer(type, given) === normalizeExamAnswer(type, key);
        if (ok) correctCount += 1;
        detail.push({ questionId, result: ok ? "correct" : "wrong" });
    }

    const durationSec = Math.max(0, Math.floor((now - (submission.startedAt ?? now)) / 1000));
    const timeout = durationSec > publication.durationMinutes * 60;

    return {
        id: `sub_${publication.code}_${submission.candidateKey}`,
        publicationId: publication.id,
        name: submission.name ?? submission.candidateKey,
        candidateKey: submission.candidateKey,
        answersJson: JSON.stringify(answers),
        score: correctCount,
        totalScore: Object.keys(submission.answerKey ?? {}).length,
        correctCount,
        pendingCount,
        durationSec,
        timeout,
        ip: submission.ip ?? null,
        userAgent: submission.userAgent ?? null,
        focusLossCount: submission.focusLossCount ?? 0,
        eventJson: JSON.stringify(submission.events ?? []),
        detail,
        submittedAt: new Date(now).toISOString(),
    };
}
