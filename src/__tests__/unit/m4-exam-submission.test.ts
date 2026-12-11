// @vitest-environment node
/**
 * M4-C2 作答判分单元测试。
 * 对应 spec/exam-submit/spec-M4-02.md 的 BR-M4-02-1—10。
 * 纯逻辑测试：publication / answerKey / existing 均以参数注入，不依赖 prisma / 网络。
 */
import { describe, expect, it } from "vitest";
import {
    ExamError,
    normalizeExamAnswer,
    submitExam,
    type ExamPublication,
    type ExamSubmissionInput,
} from "@/lib/exam/exam-submission";

const NOW = new Date("2026-12-20T10:00:00+08:00").getTime();

const pub = (overrides: Partial<ExamPublication> = {}): ExamPublication => ({
    id: "pub_EXAM-2026-12",
    paperId: "paper-1",
    code: "EXAM-2026-12",
    adminToken: "admin-token-xyz",
    startAt: new Date("2026-12-20T09:00:00+08:00").getTime(),
    endAt: new Date("2026-12-20T11:00:00+08:00").getTime(),
    durationMinutes: 120,
    requireIdentity: true,
    allowIpRanges: [],
    shuffleQuestions: true,
    createdAt: "2026-12-19T00:00:00+08:00",
    ...overrides,
});

const sub = (overrides: Partial<ExamSubmissionInput> = {}): ExamSubmissionInput => ({
    name: "张三",
    candidateKey: "salted_abc123",
    answersJson: { q1: "B", q2: "A,C" },
    answerKey: { q1: "B", q2: "A,C", q3: "True" },
    startedAt: NOW - 10 * 60 * 1000,
    ip: "10.0.0.5",
    userAgent: "vitest",
    focusLossCount: 0,
    events: [],
    ...overrides,
});

describe("M4-C2 作答判分 (BR-M4-02-1—10)", () => {
    it("BR-M4-02-1: now 早于 startAt 抛 ExamError", () => {
        expect(() =>
            submitExam(pub(), sub(), { now: pub().startAt - 1000 }),
        ).toThrow(ExamError);
    });

    it("BR-M4-02-1: now 晚于 endAt 抛 ExamError 且提示时间窗", () => {
        expect(() =>
            submitExam(pub(), sub(), { now: pub().endAt + 1000 }),
        ).toThrow(/时间窗/);
    });

    it("BR-M4-02-2: requireIdentity=true 且 candidateKey 为空抛 ExamError", () => {
        expect(() =>
            submitExam(pub(), sub({ candidateKey: "" }), { now: NOW }),
        ).toThrow(/身份/);
    });

    it("BR-M4-02-3: 同 publicationId+candidateKey 已存在提交，幂等拒绝", () => {
        const existing = [{ publicationId: pub().id, candidateKey: "salted_abc123" }];
        expect(() => submitExam(pub(), sub(), { now: NOW, existing })).toThrow(/重复提交/);
    });

    it("BR-M4-02-4: IP 不在白名单前缀内抛 ExamError", () => {
        expect(() =>
            submitExam(pub({ allowIpRanges: ["192.168."] }), sub(), { now: NOW }),
        ).toThrow(/白名单/);
    });

    it("BR-M4-02-4: IP 命中前缀允许提交", () => {
        expect(() =>
            submitExam(pub({ allowIpRanges: ["10.0."] }), sub(), { now: NOW }),
        ).not.toThrow();
    });

    it("BR-M4-02-5: 按 questionId 正确判分，score/correctCount 正确", () => {
        const rec = submitExam(pub(), sub(), { now: NOW, typeMap: { q1: "single_choice", q2: "multiple_choice", q3: "true_false" } });
        expect(rec.correctCount).toBe(2);
        expect(rec.score).toBe(2);
        expect(rec.totalScore).toBe(3);
    });

    it("BR-M4-02-6: 未作答记为 not_attempted，不算错", () => {
        const rec = submitExam(pub(), sub(), { now: NOW, typeMap: {} });
        expect(rec.pendingCount).toBe(1);
        expect(rec.detail.find((d) => d.questionId === "q3")?.result).toBe("not_attempted");
    });

    it("BR-M4-02-7: durationSec 超过时长标记 timeout=true，仍回收答案", () => {
        const rec = submitExam(pub({ durationMinutes: 1 }), sub(), { now: NOW });
        expect(rec.timeout).toBe(true);
        expect(rec.answersJson).toContain("q1");
    });

    it("BR-M4-02-8: 答案大小写/分隔符差异规范化后判为一致", () => {
        const s = sub({ answersJson: { q1: "b", q2: "A，C" }, answerKey: { q1: "B", q2: "A,C" } });
        const rec = submitExam(pub(), s, { now: NOW, typeMap: { q1: "single_choice", q2: "multiple_choice" } });
        expect(rec.correctCount).toBe(2);
        expect(normalizeExamAnswer("multiple_choice", "A，C")).toBe("A,C");
    });

    it("BR-M4-02-9: 合法提交创建 ExamSubmission，含防作弊留痕字段", () => {
        const rec = submitExam(pub(), sub({ focusLossCount: 2, events: [{ t: 1, type: "focus_loss" }] }), { now: NOW });
        expect(rec.id).toContain("sub_");
        expect(rec.ip).toBe("10.0.0.5");
        expect(rec.userAgent).toBe("vitest");
        expect(rec.focusLossCount).toBe(2);
        expect(rec.eventJson).toContain("focus_loss");
    });

    it("BR-M4-02-10: 乱序卷按 questionId 判分，与呈现顺序无关", () => {
        const ordered = sub({ answersJson: { q1: "B", q2: "A,C" }, answerKey: { q1: "B", q2: "A,C" } });
        const shuffledAnswers = { q2: "A,C", q1: "B" };
        const shuffled = sub({ answersJson: shuffledAnswers, answerKey: ordered.answerKey });
        const a = submitExam(pub(), ordered, { now: NOW, typeMap: { q1: "single_choice", q2: "multiple_choice" } });
        const b = submitExam(pub(), shuffled, { now: NOW, typeMap: { q1: "single_choice", q2: "multiple_choice" } });
        expect(a.score).toBe(b.score);
        expect(b.score).toBe(2);
    });
});
