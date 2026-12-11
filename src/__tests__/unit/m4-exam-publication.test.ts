// @vitest-environment node
/**
 * M4-C1 考试发布准入单元测试。
 * 对应 spec/exam-publish/spec-M4-01.md 的 BR-M4-01-1—7。
 * 纯逻辑测试：存储以参数注入，不依赖 prisma / 网络 / 生产数据。
 */
import { describe, expect, it } from "vitest";
import {
    createExamPublication,
    type ExamPublicationInput,
} from "@/lib/exam/exam-publication";

const baseInput = (): ExamPublicationInput => ({
    paperId: "paper-1",
    code: "EXAM-2026-12",
    adminToken: "admin-token-xyz",
    startAt: "2026-12-20T09:00:00+08:00",
    endAt: "2026-12-20T11:00:00+08:00",
    durationMinutes: 120,
});

describe("M4-C1 考试发布准入 (BR-M4-01-1—7)", () => {
    it("BR-M4-01-1: paperId 为空抛 TypeError 且错误信息指明字段", () => {
        expect(() => createExamPublication({ ...baseInput(), paperId: "" })).toThrow(TypeError);
        expect(() => createExamPublication({ ...baseInput(), paperId: "" })).toThrow(/paperId/);
    });

    it("BR-M4-01-1: code 为空抛 TypeError 且错误信息指明字段", () => {
        expect(() => createExamPublication({ ...baseInput(), code: "" })).toThrow(/code/);
    });

    it("BR-M4-01-1: adminToken 为空抛 TypeError 且错误信息指明字段", () => {
        expect(() => createExamPublication({ ...baseInput(), adminToken: "" })).toThrow(/adminToken/);
    });

    it("BR-M4-01-2: endAt 早于 startAt 抛 RangeError", () => {
        const input = {
            ...baseInput(),
            startAt: "2026-12-20T11:00:00+08:00",
            endAt: "2026-12-20T09:00:00+08:00",
        };
        expect(() => createExamPublication(input)).toThrow(RangeError);
        expect(() => createExamPublication(input)).toThrow(/endAt/);
    });

    it("BR-M4-01-2: endAt 等于 startAt 抛 RangeError", () => {
        const t = "2026-12-20T09:00:00+08:00";
        expect(() => createExamPublication({ ...baseInput(), startAt: t, endAt: t })).toThrow(RangeError);
    });

    it("BR-M4-01-3: 合法参数创建记录，含 code/时间窗/duration/createdAt", () => {
        const rec = createExamPublication(baseInput());
        expect(rec.code).toBe("EXAM-2026-12");
        expect(rec.startAt).toBe(new Date(baseInput().startAt).getTime());
        expect(rec.endAt).toBe(new Date(baseInput().endAt).getTime());
        expect(rec.durationMinutes).toBe(120);
        expect(rec.id).toBe("pub_EXAM-2026-12");
        expect(typeof rec.createdAt).toBe("string");
        expect(new Date(rec.createdAt).getTime()).toBeGreaterThan(0);
    });

    it("BR-M4-01-4: requireIdentity 未传默认 true", () => {
        expect(createExamPublication(baseInput()).requireIdentity).toBe(true);
    });

    it("BR-M4-01-5: shuffleQuestions 未传默认 true", () => {
        expect(createExamPublication(baseInput()).shuffleQuestions).toBe(true);
    });

    it("BR-M4-01-6: code 与已有记录重复时唯一约束拒绝", () => {
        expect(() =>
            createExamPublication(baseInput(), { existingCodes: ["EXAM-2026-12"] }),
        ).toThrow(/code/);
    });

    it("BR-M4-01-6: 不同 code 可发布", () => {
        expect(() =>
            createExamPublication(baseInput(), { existingCodes: ["EXAM-OTHER"] }),
        ).not.toThrow();
    });

    it("BR-M4-01-7: 未来时间窗发布成功并返回可访问链接码", () => {
        const now = new Date("2026-12-01T00:00:00+08:00").getTime();
        const rec = createExamPublication(baseInput(), { now });
        expect(rec.code).toBe("EXAM-2026-12");
        expect(rec.startAt).toBeGreaterThan(now);
    });
});
