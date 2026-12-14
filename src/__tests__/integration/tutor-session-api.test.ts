// @vitest-environment node
/**
 * M3 对话陪练 API 集成测试：真实 SQLite + mock 登录会话。
 * 覆盖 start → state → submit → next → finish 闭环、不剧透、重复提交 409、wrong 模式、越权隔离。
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: undefined as PrismaClient | undefined,
  getServerSession: vi.fn(),
  session: { user: { id: 'tutor-user', email: 'tutor@example.com', role: 'user' }, expires: '2099-01-01' },
}));

vi.mock('next-auth', () => ({ getServerSession: mocks.getServerSession }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@/lib/prisma', () => ({ get prisma() { return mocks.prisma; } }));
vi.mock('@/lib/eula/server', () => ({ isEulaPending: vi.fn(() => false) }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

import { POST as startSession } from '@/app/api/tutor/sessions/route';
import { GET as getSession } from '@/app/api/tutor/sessions/[id]/route';
import { POST as submitAnswer } from '@/app/api/tutor/sessions/[id]/submit/route';
import { POST as nextQuestion } from '@/app/api/tutor/sessions/[id]/next/route';
import { POST as finishSession } from '@/app/api/tutor/sessions/[id]/finish/route';

let db: PrismaClient;
let directory: string;

const postJson = (body: unknown) => new Request('http://localhost/api/tutor', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const getReq = () => new Request('http://localhost/api/tutor/sessions', { method: 'GET' });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function seedQuestions() {
  await db.practiceBank.create({ data: { id: 'bank1', name: 'M3 测试题库', ownerId: 'tutor-user' } });
  await db.unifiedQuestion.create({ data: {
    id: 'q1', questionType: 'single_choice', stem: '1+1=?',
    optionsJson: JSON.stringify({ A: '1', B: '2', C: '3' }), answer: 'B',
    analysis: 'SECRET_ANALYSIS_Q1', source: 'test', practiceBankId: 'bank1',
  } });
  await db.unifiedQuestion.create({ data: {
    id: 'q2', questionType: 'single_choice', stem: '2+2=?',
    optionsJson: JSON.stringify({ A: '3', B: '4' }), answer: 'B',
    analysis: 'SECRET_ANALYSIS_Q2', source: 'test', practiceBankId: 'bank1',
  } });
  await db.wrongQuestionStat.create({ data: { bankId: 'bank1', questionId: 'q2', wrongCount: 2 } });
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'wrong-notebook-tutor-test-'));
  const url = `file:${join(directory, 'test.db')}`;
  execFileSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
  db = new PrismaClient({ datasources: { db: { url } } });
  mocks.prisma = db;
}, 120000);

beforeEach(async () => {
  mocks.getServerSession.mockResolvedValue(mocks.session);
  await db.user.upsert({
    where: { email: mocks.session.user.email },
    update: {},
    create: { id: mocks.session.user.id, email: mocks.session.user.email, password: 'x', role: 'user' },
  });
  await db.tutorSession.deleteMany();
  await db.wrongQuestionStat.deleteMany();
  await db.unifiedQuestion.deleteMany();
  await db.practiceBank.deleteMany();
});

afterAll(async () => {
  await db?.$disconnect();
  if (directory) rmSync(directory, { recursive: true, force: true });
});

describe('M3 对话陪练闭环', () => {
  it('start → submit → next → finish 全链路正确，且作答前不剧透', async () => {
    await seedQuestions();
    const started = await startSession(postJson({ bankId: 'bank1', mode: 'sequential', count: 2 }));
    expect(started.status).toBe(201);
    const state = await started.json();
    expect(state.currentQuestion.id).toBe('q1');
    expect(state.currentQuestion).not.toHaveProperty('answer');
    expect(state.currentQuestion).not.toHaveProperty('analysis');
    expect(JSON.stringify(state)).not.toContain('SECRET_ANALYSIS');

    const got = await getSession(getReq(), params(state.id));
    expect(got.status).toBe(200);
    expect(JSON.stringify(await got.json())).not.toContain('SECRET_ANALYSIS');

    const submitted = await submitAnswer(postJson({ answer: 'b' }), params(state.id));
    expect(submitted.status).toBe(200);
    const judged = await submitted.json();
    expect(judged.result.isCorrect).toBe(true);
    expect(judged.result.correctAnswer).toBe('B');
    expect(judged.result.analysis).toBe('SECRET_ANALYSIS_Q1');

    const duplicate = await submitAnswer(postJson({ answer: 'B' }), params(state.id));
    expect(duplicate.status).toBe(409);

    const advanced = await nextQuestion(postJson({}), params(state.id));
    expect(advanced.status).toBe(200);
    const nextState = await advanced.json();
    expect(nextState.atEnd).toBe(false);
    expect(nextState.currentQuestion.id).toBe('q2');
    expect(JSON.stringify(nextState.currentQuestion)).not.toContain('SECRET_ANALYSIS_Q2');

    await submitAnswer(postJson({ answer: 'A' }), params(state.id));
    const last = await nextQuestion(postJson({}), params(state.id));
    expect((await last.json()).atEnd).toBe(true);

    const finished = await finishSession(postJson({}), params(state.id));
    expect(finished.status).toBe(200);
    const summary = await finished.json();
    expect(summary.summary).toEqual({
      total: 2, answered: 2, correct: 1, wrong: 1, pending: 0, durationSec: expect.any(Number),
    });
    expect(summary.suggestion).toContain('wrong');
  });

  it('wrong 模式只选错题，且必须给 bankId', async () => {
    await seedQuestions();
    const missingBank = await startSession(postJson({ mode: 'wrong', count: 5 }));
    expect(missingBank.status).toBe(400);

    const started = await startSession(postJson({ bankId: 'bank1', mode: 'wrong', count: 5 }));
    expect(started.status).toBe(201);
    const state = await started.json();
    expect(state.questionIds).toEqual(['q2']);
    expect(state.currentQuestion.id).toBe('q2');
  });

  it('会话按用户隔离：他人不能读取', async () => {
    await seedQuestions();
    const started = await startSession(postJson({ bankId: 'bank1', mode: 'sequential', count: 1 }));
    const { id } = await started.json();
    await db.user.upsert({
      where: { email: 'other@example.com' },
      update: {},
      create: { id: 'other-user', email: 'other@example.com', password: 'x', role: 'user' },
    });
    mocks.getServerSession.mockResolvedValue({
      user: { id: 'other-user', email: 'other@example.com', role: 'user' }, expires: '2099-01-01',
    });
    const denied = await getSession(getReq(), params(id));
    expect(denied.status).toBe(404);
  });

  it('主观题默认待自评，可传 selfCorrect 覆盖', async () => {
    await seedQuestions();
    await db.unifiedQuestion.create({ data: {
      id: 'q3', questionType: 'solution', stem: '简述勾股定理', answer: 'a²+b²=c²',
      analysis: 'SECRET_ANALYSIS_Q3', source: 'test', practiceBankId: 'bank1',
    } });
    const started = await startSession(postJson({ bankId: 'bank1', mode: 'sequential', count: 1, questionTypes: ['solution'] }));
    expect(started.status).toBe(201);
    const { id } = await started.json();
    const first = await submitAnswer(postJson({ answer: '任意回答' }), params(id));
    expect((await first.json()).result.isCorrect).toBeNull();
    const second = await startSession(postJson({ bankId: 'bank1', mode: 'sequential', count: 1, questionTypes: ['solution'] }));
    const { id: id2 } = await second.json();
    const rated = await submitAnswer(postJson({ answer: '任意回答', selfCorrect: true }), params(id2));
    expect((await rated.json()).result.isCorrect).toBe(true);
  });
});
