// @vitest-environment node
/**
 * M4-C4 成绩回收单元测试。
 * 对应 spec/grade-recovery/spec-M4-04.md 的 BR-M4-04-1—8。
 * 纯逻辑测试：提交记录以参数注入，不依赖 prisma / 网络。
 */
import { describe, expect, it } from "vitest";
import {
    maskCandidateKey,
    listGrades,
    buildResultView,
    markReviewed,
    gradesConsistentWithSheet,
    type GradeSubmission,
} from "@/lib/exam/exam-grade-recovery";

const sub = (overrides: Partial<GradeSubmission> = {}): GradeSubmission => ({
    id: "sub_EXAM-2026-12_salted_abc123",
    publicationId: "pub_EXAM-2026-12",
    name: "张三",
    candidateKey: "salted_abc123",
    score: 8,
    totalScore: 10,
    durationSec: 600,
    ip: "10.0.0.5",
    userAgent: "vitest",
    focusLossCount: 0,
    timeout: false,
    eventJson: "[]",
    submittedAt: "2026-12-20T10:00:00+08:00",
    ...overrides,
});

describe("M4-C4 成绩回收 (BR-M4-04-1—8)", () => {
    it("BR-M4-04-1: 按 publicationId 查询返回该场全部提交", () => {
        const rows = listGrades("pub_EXAM-2026-12", [
            sub(),
            sub({ id: "sub_2", candidateKey: "salted_def456", publicationId: "pub_EXAM-2026-12" }),
            sub({ id: "sub_3", publicationId: "pub_OTHER" }),
        ]);
        expect(rows).toHaveLength(2);
        expect(rows[0]).toHaveProperty("name");
        expect(rows[0]).toHaveProperty("score");
        expect(rows[0]).toHaveProperty("durationSec");
    });

    it("BR-M4-04-2: candidateKey 在成绩页脱敏，不出现明文", () => {
        const masked = maskCandidateKey("salted_abc123");
        expect(masked).not.toBe("salted_abc123");
        expect(masked).toContain("*");
        const view = buildResultView(sub());
        expect(JSON.stringify(view)).not.toContain("salted_abc123");
    });

    it("BR-M4-04-3: focusLossCount>0 标红切屏，仅提示不判作弊", () => {
        const view = buildResultView(sub({ focusLossCount: 3 }));
        expect(view.redFlags).toContain("focus_loss");
        expect(view).not.toHaveProperty("cheatingVerdict");
    });

    it("BR-M4-04-4: timeout=true 标红超时", () => {
        const view = buildResultView(sub({ timeout: true }));
        expect(view.redFlags).toContain("timeout");
    });

    it("BR-M4-04-5: eventJson 含时序异常，展示时间线异常点供复核", () => {
        const view = buildResultView(
            sub({ eventJson: JSON.stringify([{ t: 100, type: "tab_switch" }, { t: 200, type: "paste" }]) }),
        );
        expect(view.timelineAnomalies).toBeGreaterThan(0);
        expect(view.redFlags).toContain("timeline_event");
    });

    it("BR-M4-04-6: 成绩与录入口径比对一致", () => {
        expect(gradesConsistentWithSheet(sub({ score: 8 }), 8)).toBe(true);
        expect(gradesConsistentWithSheet(sub({ score: 8 }), 7)).toBe(false);
    });

    it("BR-M4-04-7: 查询不存在的 publicationId 返回空列表不抛异常", () => {
        expect(listGrades("pub_NOT_EXIST", [sub()])).toEqual([]);
    });

    it("BR-M4-04-8: 人工复核标记写入独立记录，不改成绩、不自动改判定", () => {
        const reviewed = markReviewed(sub({ score: 8 }), { reviewer: "teacher-1", at: "2026-12-21T09:00:00+08:00" });
        expect(reviewed.score).toBe(8); // 成绩未改
        expect(reviewed.reviewRecord).toEqual({ reviewer: "teacher-1", at: "2026-12-21T09:00:00+08:00" });
        expect(reviewed).not.toHaveProperty("cheatingVerdict");
    });
});
