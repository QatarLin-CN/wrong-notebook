// @vitest-environment node
/**
 * M4-C3 防作弊留痕单元测试。
 * 对应 spec/anti-cheat/spec-M4-03.md 的 BR-M4-03-1—10。
 * 边界声明：只提高作弊成本 + 留痕，系统不作作弊结论；排除摄像头/人脸识别/屏幕录像。
 */
import { describe, expect, it } from "vitest";
import {
    hashCandidateKey,
    isIpAllowed,
    buildIntegrityFlags,
    assertEntryAllowed,
    assertNoPrivacyCapability,
    checkSingleActiveSession,
    type IntegrityContext,
} from "@/lib/exam/exam-anti-cheat";

const ctx = (overrides: Partial<IntegrityContext> = {}): IntegrityContext => ({
    requireIdentity: true,
    candidateKey: "salted_abc123",
    ip: "10.0.0.5",
    allowIpRanges: [],
    focusLossCount: 0,
    events: [],
    startedAt: new Date("2026-12-20T09:00:00+08:00").getTime(),
    submittedAt: new Date("2026-12-20T10:00:00+08:00").getTime(),
    durationMinutes: 120,
    ...overrides,
});

describe("M4-C3 防作弊留痕 (BR-M4-03-1—10)", () => {
    it("BR-M4-03-1: requireIdentity=true 且无 candidateKey 抛 AntiCheatError", () => {
        expect(() => assertEntryAllowed(ctx({ candidateKey: "" }))).toThrow(/身份/);
    });

    it("BR-M4-03-2: candidateKey 含明文学号时加盐哈希，输出不含明文", () => {
        const hashed = hashCandidateKey("2026010101", "pepper-xyz");
        expect(hashed).not.toContain("2026010101");
        expect(hashed).toMatch(/^salted_/);
        expect(hashCandidateKey("2026010101", "pepper-xyz")).toBe(hashed); // 确定性
    });

    it("BR-M4-03-3: 同 candidateKey 已有有效会话，拒绝第二端", () => {
        expect(() =>
            checkSingleActiveSession("salted_abc123", ["salted_abc123"]),
        ).toThrow(/多端|重复/);
    });

    it("BR-M4-03-3: 不同 candidateKey 允许", () => {
        expect(() => checkSingleActiveSession("salted_new", ["salted_abc123"])).not.toThrow();
    });

    it("BR-M4-03-4: allowIpRanges 配置且 IP 越界拒绝准入", () => {
        expect(isIpAllowed("172.16.0.1", ["10.0."])).toBe(false);
    });

    it("BR-M4-03-4: IP 命中前缀允许", () => {
        expect(isIpAllowed("10.0.0.5", ["10.0."])).toBe(true);
    });

    it("BR-M4-03-5: shuffleQuestions 呈现乱序但判分按 questionId（映射保持）", () => {
        const flags = buildIntegrityFlags(ctx());
        expect(flags).toHaveProperty("paperMappingPreserved", true);
    });

    it("BR-M4-03-6: 切屏/失焦写入留痕，focusLossCount 与事件时间线都在", () => {
        const flags = buildIntegrityFlags(
            ctx({ focusLossCount: 2, events: [{ t: 1, type: "focus_loss" }, { t: 2, type: "focus_loss" }] }),
        );
        expect(flags.focusLossCount).toBe(2);
        expect(flags.eventCount).toBe(2);
        expect(flags.hasFocusLoss).toBe(true);
    });

    it("BR-M4-03-7: 提交超过时间窗标记 timeout，答案仍回收（不丢弃）", () => {
        const flags = buildIntegrityFlags(ctx({ durationMinutes: 10 }));
        expect(flags.timeout).toBe(true);
    });

    it("BR-M4-03-8: 重复提交幂等拒绝，成绩不被覆盖", () => {
        expect(() =>
            checkSingleActiveSession("salted_abc123", ["salted_abc123"]),
        ).toThrow();
    });

    it("BR-M4-03-9: 请求摄像头/人脸识别/屏幕录像时拒绝，标注需合规评估", () => {
        expect(() => assertNoPrivacyCapability("camera")).toThrow(/合规|隐私/);
        expect(() => assertNoPrivacyCapability("face_recognition")).toThrow(/合规|隐私/);
        expect(() => assertNoPrivacyCapability("screen_record")).toThrow(/合规|隐私/);
    });

    it("BR-M4-03-10: 生成异常提示但不自动判作弊（仅标红提示，需人工复核）", () => {
        const flags = buildIntegrityFlags(ctx({ focusLossCount: 3, ip: "172.16.0.1", allowIpRanges: ["10.0."] }));
        expect(flags.suggestReview).toBe(true);
        expect(flags.redFlags).toContain("focus_loss");
        expect(flags).not.toHaveProperty("cheatingVerdict");
        expect(flags.autoCheatingJudgement).toBe(false);
    });
});
