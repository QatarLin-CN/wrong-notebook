// @vitest-environment node
/**
 * G-C 接库层集成测试：验证 M4 逻辑模块经 exam-persistence 走真实 Prisma/SQLite。
 * 覆盖：发布唯一约束、跨进程读回、作答提交落库、幂等拦截、成绩回收、candidateKey 加盐。
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  publishExamWithPersistence, getPublicationForSubmission,
  submitExamWithPersistence, listSubmissions, hashCandidateKey,
} from '@/lib/exam/exam-persistence';

let database: PrismaClient;
let directory: string;

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'wrong-notebook-exam-persistence-'));
  const url = `file:${join(directory, 'test.db')}`;
  execFileSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe',
  });
  database = new PrismaClient({ datasources: { db: { url } } });
}, 120000);

beforeEach(async () => {
  await database.examSubmission.deleteMany();
  await database.examPublication.deleteMany();
});

afterAll(async () => {
  await database?.$disconnect();
  if (directory) rmSync(directory, { recursive: true, force: true });
});

const now = Date.parse('2026-12-10T12:00:00Z');
const baseInput = {
  paperId: 'p1', code: 'EXAM-2026-Q1', adminToken: 'adm-secret',
  startAt: new Date(now - 60_000).toISOString(),
  endAt: new Date(now + 3_600_000).toISOString(),
  durationMinutes: 30,
};

describe('M4 接库层（U-03 闭合）', () => {
  it('发布落库后可按 code 读回，时间戳与 IP 数组无损', async () => {
    const pub = await publishExamWithPersistence(database, {
      ...baseInput, allowIpRanges: ['10.0.'], shuffleQuestions: true,
    }, { now });
    const loaded = await getPublicationForSubmission(database, 'EXAM-2026-Q1');
    expect(loaded).not.toBeNull();
    expect(loaded?.id).toBe(pub.id);
    expect(loaded?.startAt).toBe(pub.startAt);
    expect(loaded?.allowIpRanges).toEqual(['10.0.']);
    expect(loaded?.shuffleQuestions).toBe(true);
  });

  it('重复 code 由接库层注入校验拦截（不落第二条）', async () => {
    await publishExamWithPersistence(database, baseInput, { now });
    await expect(publishExamWithPersistence(database, baseInput, { now }))
      .rejects.toThrow(/code 已存在/);
    expect(await database.examPublication.count()).toBe(1);
  });

  it('作答→提交→成绩回收全链路走真实库，乱序判分正确', async () => {
    await publishExamWithPersistence(database, {
      ...baseInput, allowIpRanges: ['10.0.'],
    }, { now });
    const pub = (await getPublicationForSubmission(database, 'EXAM-2026-Q1'))!;
    const record = await submitExamWithPersistence(database, pub, {
      candidateKey: 'S001', name: '张三',
      answerKey: { q1: 'A', q2: 'B' },
      answersJson: { q2: 'B', q1: 'A' },
      ip: '10.0.0.5', userAgent: 'agent', focusLossCount: 2,
      events: [{ t: now, type: 'blur' }], startedAt: now - 10_000,
    }, { now, typeMap: { q1: 'single_choice', q2: 'single_choice' } });

    expect(record.score).toBe(2);
    expect(record.totalScore).toBe(2);
    // D3 红线：库内 candidateKey 必须是加盐值，不含明文学号
    expect(record.candidateKey).toBe(hashCandidateKey('S001'));
    expect(record.candidateKey).not.toContain('S001');
    const subs = await listSubmissions(database, pub.id);
    expect(subs).toHaveLength(1);
    expect(subs[0].candidateKey).toBe(hashCandidateKey('S001'));
    expect(subs[0].focusLossCount).toBe(2);
    expect(JSON.parse(subs[0].eventJson ?? '[]')).toHaveLength(1);
  });

  it('幂等：同一 candidateKey 重复提交被接库层拦截', async () => {
    await publishExamWithPersistence(database, baseInput, { now });
    const pub = (await getPublicationForSubmission(database, 'EXAM-2026-Q1'))!;
    const payload = {
      candidateKey: 'S002', answerKey: { q1: 'A' },
      answersJson: { q1: 'A' }, startedAt: now - 1_000,
    };
    await submitExamWithPersistence(database, pub, payload, { now, typeMap: { q1: 'single_choice' } });
    await expect(submitExamWithPersistence(database, pub, payload, { now, typeMap: { q1: 'single_choice' } }))
      .rejects.toThrow(/幂等/);
    expect(await database.examSubmission.count()).toBe(1);
  });

  it('防作弊边界：时间窗外 / 身份缺失 / IP 越界均被拒且不落库', async () => {
    await publishExamWithPersistence(database, { ...baseInput, allowIpRanges: ['10.0.'] }, { now });
    const pub = (await getPublicationForSubmission(database, 'EXAM-2026-Q1'))!;
    const opts = { now, typeMap: { q1: 'single_choice' } };
    await expect(submitExamWithPersistence(database, pub,
      { candidateKey: 'S3', answerKey: { q1: 'A' }, answersJson: { q1: 'A' } },
      { ...opts, now: now + 7_200_000 })).rejects.toThrow(/时间窗/);
    await expect(submitExamWithPersistence(database, pub,
      { candidateKey: '', answerKey: { q1: 'A' }, answersJson: { q1: 'A' } }, opts))
      .rejects.toThrow(/身份/);
    await expect(submitExamWithPersistence(database, pub,
      { candidateKey: 'S4', answerKey: { q1: 'A' }, answersJson: { q1: 'A' }, ip: '192.168.1.1' }, opts))
      .rejects.toThrow(/白名单/);
    expect(await database.examSubmission.count()).toBe(0);
  });

  it('candidateKey 加盐：同输入稳定、不同输入不同，非明文', () => {
    const a = hashCandidateKey('2026010101');
    const b = hashCandidateKey('2026010101');
    const c = hashCandidateKey('2026010102');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toContain('2026010101');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
});
