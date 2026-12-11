// @vitest-environment node
/**
 * S7 WARN-1 / 上线必办第 1 项：APP_SALT 生产环境 fail-fast 守护。
 * 生产禁止公开弱盐反推明文学号；dev/test 保留兼容值但仅告警一次。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { hashCandidateKey } from "@/lib/unified/repository";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("APP_SALT 生产守护", () => {
  it("生产 + 未设置 APP_SALT：fail-fast 抛错", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_SALT", undefined);
    expect(() => hashCandidateKey("2026010101")).toThrow(/APP_SALT.*生产环境/);
  });

  it("生产 + 公开默认弱盐：fail-fast 抛错", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_SALT", "dev-only-salt-change-me");
    expect(() => hashCandidateKey("2026010101")).toThrow(/APP_SALT.*生产环境/);
  });

  it("生产 + 短盐（<16）：fail-fast 抛错", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_SALT", "short");
    expect(() => hashCandidateKey("2026010101")).toThrow(/APP_SALT.*生产环境/);
  });

  it("生产 + 强随机盐（>=16）：正常加盐，确定性且无明文", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_SALT", "a1b2c3d4e5f60718293a4b5c6d7e8f90");
    const a = hashCandidateKey("2026010101");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toContain("2026010101");
    expect(hashCandidateKey("2026010101")).toBe(a);
  });

  it("测试环境 + 未设置：兼容开发默认值，不抛错", () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("APP_SALT", undefined);
    expect(() => hashCandidateKey("2026010101")).not.toThrow();
    expect(hashCandidateKey("2026010101")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("测试环境 + 显式短盐（<16）：尊重显式配置，哈希随盐变化", () => {
    vi.stubEnv("NODE_ENV", "test");
    const withDefault = (() => { vi.stubEnv("APP_SALT", undefined); return hashCandidateKey("S001"); })();
    vi.stubEnv("APP_SALT", "test-api-salt");
    const withShort = hashCandidateKey("S001");
    expect(withShort).not.toBe(withDefault);
    expect(withShort).toMatch(/^[0-9a-f]{64}$/);
  });
});
