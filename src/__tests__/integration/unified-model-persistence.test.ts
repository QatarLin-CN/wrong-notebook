// @vitest-environment node
/**
 * G-B 真机落库集成测试：把 M2 spike 的五个最小用例从内存改为真实 Prisma/SQLite 执行。
 * 依据：教学全流程工具自研实施规划 3.6；地基闭合链条 G4 切片 G-B。
 * 隔离：系统临时目录 + migrate deploy + 独立 PrismaClient；不碰开发库与生产库。
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  toUnifiedQuestion, fromUnifiedQuestion, normalizeType, normalizeAnswer,
  aggregateWrongStat, createExamPublication, submitExam, ExamError,
  migrateMedia, bankKey, difficultyToStars, starsToDifficulty,
  persistQuestion, loadQuestion, persistWrongStat, loadWrongStat,
  persistPublication, loadPublication, persistSubmission, loadSubmissionsForPublication,
} from '@/lib/unified/repository';

let database: PrismaClient;
let directory: string;

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'wrong-notebook-unified-model-'));
  const url = `file:${join(directory, 'test.db')}`;
  execFileSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe',
  });
  database = new PrismaClient({ datasources: { db: { url } } });
}, 120000);

beforeEach(async () => {
  // 每个用例独立清理五张新表，保证可重复执行
  await database.examSubmission.deleteMany();
  await database.examPublication.deleteMany();
  await database.wrongQuestionStat.deleteMany();
  await database.unifiedQuestion.deleteMany();
  await database.practiceBank.deleteMany();
});

afterAll(async () => {
  await database?.$disconnect();
  if (directory) rmSync(directory, { recursive: true, force: true });
});

const baseQuestions = [
  { id: 'q1', type: 'single_choice', stem: '1+1=?', options: ['1', '2', '3'], answer: 'B', analysis: '基础加法', difficulty: 'easy' },
  { id: 'q2', type: 'multi_choice', stem: '哪些是偶数?', options: ['1', '2', '4'], answer: 'A,B', analysis: '', difficulty: 'medium' },
  { id: 'q3', type: 'true_false', stem: '地球是圆的', options: [], answer: 'True', analysis: '', difficulty: 'easy' },
  { id: 'q4', type: 'fill_blank', stem: '水的化学式', options: [], answer: 'H2O', analysis: '', difficulty: 'medium' },
  { id: 'q5', type: 'short_answer', stem: '简述光合作用', options: [], answer: '将光能转化为化学能', aiAnalysis: 'AI 讲解', difficulty: 'hard' },
];

describe('3.6 五个最小用例（真实 SQLite 落库版）', () => {
  it('用例1 题干/答案/题型/选项往返：落库后回读仍一致', async () => {
    for (const q of baseQuestions) {
      const unified = toUnifiedQuestion(q);
      const id = await persistQuestion(database, unified);
      const loaded = await loadQuestion(database, id);
      expect(loaded).not.toBeNull();
      const back = fromUnifiedQuestion(loaded!);
      expect(back.stem).toBe(q.stem);
      expect(back.type).toBe(q.type);
      expect(back.options).toEqual(q.options);
      expect(back.answer).toBe(q.answer);
    }
    expect(normalizeType('multi_choice')).toBe('multiple_choice');
    expect(normalizeType('short_answer')).toBe('solution');
    expect(normalizeAnswer('multi_choice', ' b，a ')).toBe('A,B');
    expect(difficultyToStars('hard')).toBe(4);
    expect(starsToDifficulty(5)).toBe('hard');
  });

  it('用例2 错题统计一致性：按 bankId 隔离，真实落库后回读', async () => {
    const records = [
      { bankId: 'b1', questionId: 'q1', result: 'wrong', at: 1 },
      { bankId: 'b1', questionId: 'q1', result: 'wrong', at: 2 },
      { bankId: 'b1', questionId: 'q1', result: 'wrong', at: 3 },
      { bankId: 'b1', questionId: 'q1', result: 'correct', at: 4 },
      { bankId: 'b1', questionId: 'q1', result: 'correct', at: 5 },
      { bankId: 'b2', questionId: 'q1', result: 'wrong', at: 6 },
    ];
    const s2 = aggregateWrongStat(records, { bankId: 'b1', questionId: 'q1' });
    await persistWrongStat(database, s2);
    const loaded = await loadWrongStat(database, 'b1', 'q1');
    expect(loaded?.wrongCount).toBe(3);
    expect(loaded?.consecutiveCorrect).toBe(2);
    expect(loaded?.retired).toBe(false);
    expect(await loadWrongStat(database, 'b2', 'q1')).toBeNull();

    const withFourth = [...records, { bankId: 'b1', questionId: 'q1', result: 'correct', at: 7 }];
    expect(aggregateWrongStat(withFourth, { bankId: 'b1', questionId: 'q1' }).retired).toBe(false);
    expect(aggregateWrongStat(withFourth, { bankId: 'b1', questionId: 'q1', autoRetire: true }).retired).toBe(true);
  });

  it('用例3 在线考试闭环：发布落库→乱序判分→提交落库→幂等由唯一约束拦截', async () => {
    const now = Date.parse('2026-12-10T12:00:00Z');
    const pub = createExamPublication({
      paperId: 'p1', code: 'EXAM2026', adminToken: 'adm-secret',
      startAt: new Date(now - 60_000).toISOString(),
      endAt: new Date(now + 3_600_000).toISOString(),
      durationMinutes: 30, allowIpRanges: ['10.0.'], shuffleQuestions: true,
    });
    await persistPublication(database, pub);
    const loadedPub = await loadPublication(database, 'EXAM2026');
    expect(loadedPub).not.toBeNull();
    expect(loadedPub?.shuffleQuestions).toBe(true);

    const answerKey = { q1: 'A', q2: 'B' };
    const typeMap = { q1: 'single_choice', q2: 'single_choice' };
    const base = {
      publicationId: pub.id, candidateKey: 'S001', name: '张三',
      ip: '10.0.0.5', userAgent: 'test-agent', focusLossCount: 2,
      startedAt: now - 10_000, events: [{ t: now - 5_000, type: 'blur' }],
    };
    const result = submitExam({ ...pub, startAt: new Date(loadedPub!.startAt).getTime(), endAt: new Date(loadedPub!.endAt).getTime() },
      { ...base, answerKey, answersJson: { q2: 'B', q1: 'A' } }, { now, typeMap });
    expect(result.score).toBe(2);
    expect(result.totalScore).toBe(2);
    expect(result.pendingCount).toBe(0);
    expect(result.focusLossCount).toBe(2);
    expect(result.detail.map((d: { result: string }) => d.result)).toEqual(['correct', 'correct']);

    await persistSubmission(database, result);
    const subs = await loadSubmissionsForPublication(database, pub.id);
    expect(subs).toHaveLength(1);
    expect(subs[0].candidateKey).toBe('S001');
    expect(JSON.parse(subs[0].eventJson ?? '[]')).toHaveLength(1);

    // 幂等由数据库唯一约束拦截（原型里是内存查重，落库后转为真实约束）
    await expect(persistSubmission(database, result)).rejects.toThrow();

    expect(() => submitExam(pub, { ...base, candidateKey: '', answerKey, answersJson: {} }, { now, typeMap }))
      .toThrow(expect.objectContaining({ message: expect.stringMatching(/身份/) }));
    expect(() => submitExam(pub, { ...base, ip: '192.168.1.1', answerKey, answersJson: {} }, { now, typeMap }))
      .toThrow(expect.objectContaining({ message: expect.stringMatching(/白名单/) }));
    expect(() => submitExam(pub, { ...base, answerKey, answersJson: {} }, { now: now + 7_200_000, typeMap }))
      .toThrow(expect.objectContaining({ message: expect.stringMatching(/时间窗/) }));
  });

  it('用例4 图片迁移：媒体引用落库到 UnifiedQuestion.mediaJson', async () => {
    const stored = new Map<string, string>();
    const store = { put(key: string, data: string) { const ref = `file://media/${key}`; stored.set(ref, data); return ref; } };
    const media = [
      { id: 'm1', target: 'stem', data: 'img1' },
      { id: 'm2', target: 'option', optionIndex: 1, blobKey: 'sha256-bbb', data: 'PNG-B' },
    ];
    const refs = migrateMedia(JSON.stringify(media.map((m, i) => ({ ...m, blobKey: m.blobKey ?? `sha256-aaa-${i}` }))), store);
    expect(refs).toHaveLength(2);
    expect(refs[0].target).toBe('stem');
    expect(refs[1].optionIndex).toBe(1);
    expect(refs.every((r: { fileRef: string }) => stored.has(r.fileRef))).toBe(true);
    const q = { ...baseQuestions[0], media: refs };
    const id = await persistQuestion(database, toUnifiedQuestion(q));
    const loaded = await loadQuestion(database, id);
    expect(JSON.parse(loaded!.mediaJson ?? '[]')).toHaveLength(2);
  });

  it('用例5 题库命名隔离：同名题库以命名空间落库不冲突', async () => {
    const practice = bankKey('practice', '初中数学');
    const shared = bankKey('shared', '初中数学');
    expect(practice).not.toBe(shared);
    expect(practice).toBe('practice:初中数学');
    expect(shared).toBe('shared:初中数学');
    expect(() => bankKey('other', 'x')).toThrow(RangeError);
    await database.practiceBank.create({ data: { name: practice, ownerId: 'owner-1' } });
    await database.practiceBank.create({ data: { name: shared, ownerId: 'owner-1' } });
    const rows = await database.practiceBank.findMany({ where: { ownerId: 'owner-1' } });
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r: { name: string }) => r.name)).size).toBe(2);
  });
});
