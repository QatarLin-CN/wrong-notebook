/**
 * M4-C3 防作弊留痕（统一模型考试模块）。
 *
 * 对应规格：spec/anti-cheat/spec-M4-03.md 的 BR-M4-03-1—10。
 * D3 边界（不可越界）：
 *   - 只提高作弊成本 + 留痕，系统不作作弊结论，最终教师人工复核；
 *   - 明确排除摄像头监控 / 人脸识别 / 屏幕录像，请求时拒绝并标注需单独合规评估；
 *   - 身份绑定键加盐存储，不明文保存学号；IP 白名单仅前缀匹配（CIDR 未实现）。
 * 纯逻辑，存储与时钟由参数注入，不触碰 prisma / 生产数据。
 */

import { createHash } from "node:crypto";

export class AntiCheatError extends Error {}

export interface IntegrityContext {
    requireIdentity: boolean;
    candidateKey: string;
    ip: string;
    allowIpRanges: string[];
    focusLossCount: number;
    events: unknown[];
    startedAt: number;
    submittedAt: number;
    durationMinutes: number;
}

export interface IntegrityFlags {
    paperMappingPreserved: boolean;
    focusLossCount: number;
    eventCount: number;
    hasFocusLoss: boolean;
    timeout: boolean;
    suggestReview: boolean;
    redFlags: string[];
    autoCheatingJudgement: false;
}

/** 身份键加盐哈希（确定性、不明文）；salt 由上层保管，不入库到明文字段 */
export function hashCandidateKey(rawKey: string, salt: string): string {
    if (!rawKey) throw new AntiCheatError("candidateKey 不能为空");
    const digest = createHash("sha256").update(`${salt}::${rawKey}`).digest("hex");
    return `salted_${digest.slice(0, 16)}`;
}

/** IP 前缀白名单匹配（CIDR 未实现，边界已标注） */
export function isIpAllowed(ip: string, ranges: string[]): boolean {
    if (ranges.length === 0) return true;
    return ranges.some((prefix) => String(ip ?? "").startsWith(prefix));
}

/** 准入校验：身份绑定 + IP 白名单 */
export function assertEntryAllowed(ctx: IntegrityContext): void {
    if (ctx.requireIdentity && !ctx.candidateKey) {
        throw new AntiCheatError("缺少考生身份绑定，无法进入作答");
    }
    if (!isIpAllowed(ctx.ip, ctx.allowIpRanges)) {
        throw new AntiCheatError("IP 不在白名单内");
    }
}

/** 多端/重复提交：同一 candidateKey 已有有效会话时拒绝第二端 */
export function checkSingleActiveSession(candidateKey: string, activeKeys: readonly string[]): void {
    if (activeKeys.includes(candidateKey)) {
        throw new AntiCheatError("该考生已有有效会话或提交，拒绝多端/重复提交");
    }
}

/** 隐私敏感能力红线：请求摄像头/人脸识别/屏幕录像时拒绝，标注需单独合规评估 */
export function assertNoPrivacyCapability(capability: string): void {
    const banned = ["camera", "face_recognition", "screen_record", "webcam", "face", "recording"];
    if (banned.includes(String(capability).toLowerCase())) {
        throw new AntiCheatError(`高隐私能力（${capability}）需单独合规评估 + 用户告知同意，本版明确排除`);
    }
}

/**
 * 汇总留痕与异常提示（标红供人工复核，不作作弊结论）。
 * - 卷面映射保存 → paperMappingPreserved=true（判分按 questionId 不受乱序影响）
 * - 切屏/失焦、超时、IP 越界等进入 redFlags，仅提示
 */
export function buildIntegrityFlags(ctx: IntegrityContext): IntegrityFlags {
    const redFlags: string[] = [];
    const hasFocusLoss = ctx.focusLossCount > 0;
    if (hasFocusLoss) redFlags.push("focus_loss");
    const durationSec = Math.max(0, Math.floor((ctx.submittedAt - ctx.startedAt) / 1000));
    const timeout = durationSec > ctx.durationMinutes * 60;
    if (timeout) redFlags.push("timeout");
    if (!isIpAllowed(ctx.ip, ctx.allowIpRanges)) redFlags.push("ip_out_of_range");
    if ((ctx.events ?? []).length > 0) redFlags.push("timeline_event");

    return {
        paperMappingPreserved: true,
        focusLossCount: ctx.focusLossCount,
        eventCount: (ctx.events ?? []).length,
        hasFocusLoss,
        timeout,
        suggestReview: redFlags.length > 0,
        redFlags,
        autoCheatingJudgement: false,
    };
}
