/**
 * M4-C4 成绩回收（统一模型考试模块）。
 *
 * 对应规格：spec/grade-recovery/spec-M4-04.md 的 BR-M4-04-1—8。
 * D3 人工复核层：成绩页展示切屏次数 / 时序异常 / IP/UA，异常项标红但不自动判作弊，
 * 教师人工复核。复核标记独立存储，不改成绩、不改判定。
 * 纯逻辑，提交记录以参数注入，不触碰 prisma / 生产数据。
 */

export interface GradeSubmission {
    id: string;
    publicationId: string;
    name: string;
    candidateKey: string;
    score: number;
    totalScore: number;
    durationSec: number;
    ip: string | null;
    userAgent: string | null;
    focusLossCount: number;
    timeout: boolean;
    eventJson: string;
    submittedAt: string;
}

export interface ReviewRecord {
    reviewer: string;
    at: string;
}

export interface GradeView extends GradeSubmission {
    candidateKeyMasked: string;
    redFlags: string[];
    timelineAnomalies: number;
    suggestReview: boolean;
    reviewRecord?: ReviewRecord;
}

/** 身份键脱敏显示（成绩页不出现明文/完整加盐键） */
export function maskCandidateKey(key: string): string {
    if (!key) return "";
    const tail = key.slice(-4);
    return `****${tail}`;
}

/** 按 publicationId 查询成绩列表；不存在返回空列表，不抛异常 */
export function listGrades(publicationId: string, submissions: readonly GradeSubmission[]): GradeSubmission[] {
    return submissions.filter((s) => s.publicationId === publicationId);
}

/** 构建单份成绩视图：脱敏 + 异常标红（仅提示，无作弊结论字段） */
export function buildResultView(submission: GradeSubmission): GradeView {
    // BR-04-2：成绩页不得出现完整 candidateKey（含 id 派生串），全字段替换为脱敏值
    const masked = maskCandidateKey(submission.candidateKey);
    const safeId = `sub_${submission.publicationId}_${masked}`;
    const redFlags: string[] = [];
    if (submission.focusLossCount > 0) redFlags.push("focus_loss");
    if (submission.timeout) redFlags.push("timeout");

    let events: unknown[] = [];
    try {
        const parsed = JSON.parse(submission.eventJson ?? "[]");
        if (Array.isArray(parsed)) events = parsed;
    } catch {
        events = [];
    }
    const timelineAnomalies = events.filter((e) => {
        const type = typeof e === "object" && e !== null ? String((e as { type?: unknown }).type ?? "") : "";
        return /switch|paste|blur|focus|copy|visibility/i.test(type);
    }).length;
    if (timelineAnomalies > 0) redFlags.push("timeline_event");
    if (submission.ip) redFlags.push("ip_recorded");

    return {
        ...submission,
        id: safeId,
        candidateKey: masked, // 展示层仅脱敏值，不泄露完整加盐键
        candidateKeyMasked: masked,
        redFlags,
        timelineAnomalies,
        suggestReview: redFlags.length > 0,
        // 明确不产生作弊判定字段（D3：系统不作结论）
    };
}

/** 成绩与基座 ExamAnswerSheet 录入口径比对 */
export function gradesConsistentWithSheet(submission: GradeSubmission, sheetScore: number): boolean {
    return submission.score === sheetScore;
}

/** 人工复核标记：写入独立复核记录，不改成绩、不改判定 */
export function markReviewed(submission: GradeSubmission, record: ReviewRecord): GradeSubmission & { reviewRecord: ReviewRecord } {
    return {
        ...submission,
        score: submission.score, // 显式保持成绩不变
        reviewRecord: record,
    };
}
