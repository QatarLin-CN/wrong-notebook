/**
 * 在线考试链接作答 — 服务端辅助（地基闭合链条 G-D / 后端 API 闭环）
 *
 * 设计纪律（继承 D3 防作弊三层）：
 * 1) 标准答案 answerKey 与题型映射 typeMap 只由服务端从基座 ExamQuestion 按 paperId 构建；
 *    作答 API 绝不接受考生自带答案——否则考生可篡改答案自我判分。
 * 2) 作答页视图只暴露题干/选项/题型/分值，不暴露 answerText/analysis（脱敏）。
 * 3) 成绩行 candidateKey 已是加盐键（接库层完成），此处再掩码展示；
 *    切屏/超时/时序异常只作提示，不作作弊结论（人工复核层）。
 *
 * 依据：M4-mini链条/spec/{exam-publish,exam-submit,grade-recovery} 三份规格 + 规划 8.2。
 */
import type { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { normalizeQuestionType } from '@/lib/question/question-type';

const DEFAULT_TYPE = 'solution'; // 与 submitExam 的 typeMap 缺省一致（主观题不计自动分口径除外）

export interface PaperAnswerData {
    answerKey: Record<string, string>;
    typeMap: Record<string, string>;
    questions: Array<{
        questionId: string;
        order: number;
        questionText: string | null;
        questionType: string | null;
        score: number | null;
    }>;
}

/** 生成发布码：大写十六进制，默认 12 字符（6 字节），只读前缀匹配场景足够 */
export function generateExamCode(bytes = 6): string {
    return randomBytes(bytes).toString('hex').toUpperCase();
}

/** 生成教师管理令牌：32 字节强随机，仅发布时回显一次 */
export function generateAdminToken(): string {
    return randomBytes(32).toString('hex');
}

/**
 * 从试卷构建判分材料与作答视图数据。
 * 只取 status=ready 的题目；空答案题不进 answerKey（不计入总分，符合 BR-M4-02-6 未作答口径）。
 */
export async function buildPaperAnswerData(db: PrismaClient, paperId: string): Promise<PaperAnswerData> {
    const rows = await db.examQuestion.findMany({
        where: { paperId, status: 'ready' },
        orderBy: { order: 'asc' },
        select: { id: true, order: true, questionText: true, answerText: true, questionType: true, score: true },
    });
    const answerKey: Record<string, string> = {};
    const typeMap: Record<string, string> = {};
    for (const row of rows) {
        const answer = String(row.answerText ?? '').trim();
        if (!answer) continue;
        answerKey[row.id] = answer;
        typeMap[row.id] = normalizeQuestionType(row.questionType ?? '') ?? DEFAULT_TYPE;
    }
    return {
        answerKey,
        typeMap,
        questions: rows.map((r) => ({
            questionId: r.id,
            order: r.order,
            questionText: r.questionText,
            questionType: r.questionType,
            score: r.score,
        })),
    };
}

/** 试卷题数（发布准入：paperId 必须存在且有就绪题） */
export async function countReadyQuestions(db: PrismaClient, paperId: string): Promise<number> {
    return db.examQuestion.count({ where: { paperId, status: 'ready' } });
}

/** candidateKey 展示脱敏：加盐键再掩码，页面不出现可识别学号 */
export function maskCandidateKey(saltedKey: string): string {
    const key = String(saltedKey ?? '');
    if (key.length <= 8) return '***';
    return `${key.slice(0, 6)}…${key.slice(-4)}`;
}

/** 从 eventJson 提取时序异常提示点（只提示，不作结论） */
export function extractAnomalyHints(eventJson: string | null): string[] {
    if (!eventJson) return [];
    let events: unknown;
    try {
        events = JSON.parse(eventJson);
    } catch {
        return ['行为时间线数据无法解析'];
    }
    if (!Array.isArray(events)) return [];
    const hints: string[] = [];
    const focusLoss = events.filter((e) => {
        const t = String((e as { type?: unknown })?.type ?? '').toLowerCase();
        return t.includes('blur') || t.includes('hidden') || t.includes('focusloss');
    }).length;
    if (focusLoss > 0) hints.push(`切屏/失焦事件 ${focusLoss} 次`);
    const paste = events.filter((e) => {
        const t = String((e as { type?: unknown })?.type ?? '').toLowerCase();
        return t.includes('paste');
    }).length;
    if (paste > 0) hints.push(`粘贴事件 ${paste} 次（供人工复核）`);
    return hints;
}
