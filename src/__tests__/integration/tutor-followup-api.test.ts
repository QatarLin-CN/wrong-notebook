// @vitest-environment node
/**
 * M3-Followup API 集成测试：真实 SQLite + mock 登录会话。
 * 覆盖 开局→状态→逐轮回应→揭示 闭环、揭示前不剧透、轮次用尽、判对提前结束、越权隔离。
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
  session: { user: { id: 'fu-user', email: 'fu@example.com', role: 'user' }, expires: '2099-01-01' },
}));

vi.mock('next-auth', () => ({ getServerSession: mocks.getServerSession }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@/lib/prisma', () => ({ get prisma() { return mocks.prisma; } }));
vi.mock('@/lib/eula/server', () => ({ isEulaPending: vi.fn(() => false) }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

import { POST as startFollowup } from '@/app/api/tutor/followup/route';
import { GET as getFollowup } from '@/app/api/tutor/followup/[id]/route';
import { POST as respond } from '@/app/api/tutor/followup/[id]/respond/route';
import { POST as reveal } from '@/app/api/tutor/followup/[id]/reveal/route';

let db: PrismaClient;
let directory: string;

const postJson = (body: unknown) => new Request('http://localhost/api/tutor/followup', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const getReq = () => new Request('http://localhost/api/tutor/followup', { method: 'GET' });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

const SECRET_ANSWER = 'SECRET_ANSWER_7';
const SECRET_ANALYSIS = 'SECRET_ANALYSIS_DETAIL';

async function seed() {
  await db.user.upsert({
    where: { id: 'fu-user' },
    create: { id: 'fu-user', email: 'fu@example.com', password: 'x' },
    update: {},
  });
  await db.tutorSession.create({ data: {
    id: 'sess1', userId: 'fu-user', mode: 'random',
    questionIds: JSON.stringify(['q1']), answersJson: '{}', status: 'active',
  } });
  await db.unifiedQuestion.create({ data: {
    id: 'q1', questionType: 'calculation', stem: '10 - 3 = ?',
    answer: SECRET_ANSWER, analysis: SECRET_ANALYSIS, source: 'test',
  } });
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'wrong-notebook-fu-test-'));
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
  await db.tutorFollowup.deleteMany({});
  await db.tutorSession.deleteMany({});
  await db.unifiedQuestion.deleteMany({});
  await db.user.deleteMany({});
  await seed();
});

afterAll(async () => {
  await db?.$disconnect();
  if (directory) rmSync(directory, { recursive: true, force: true });
});

async function start(wrongAnswer = '6') {
  const res = await startFollowup(postJson({ sessionId: 'sess1', questionId: 'q1', wrongAnswer }));
  const json = await res.json();
  return { res, json, id: json.followup?.id as string };
}

describe('M3-Followup API 集成', () => {
  it('开局：模式正确、round=0、揭示前无答案', async () => {
    const { res, json } = await start('6');
    expect(res.status).toBe(200);
    expect(json.followup.errorMode).toBe('borrow_sub');
    expect(json.followup.round).toBe(0);
    expect(json.followup.revealed).toBe(false);
    const body = JSON.stringify(json);
    expect(body).not.toContain(SECRET_ANSWER);
    expect(body).not.toContain(SECRET_ANALYSIS);
  });

  it('GET 状态：揭示前不剧透', async () => {
    const { id } = await start();
    const res = await getFollowup(getReq(), params(id));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(JSON.stringify(json)).not.toContain(SECRET_ANSWER);
    expect(JSON.stringify(json)).not.toContain(SECRET_ANALYSIS);
  });

  it('逐轮回应：3 轮后 exhausted，全程不剧透', async () => {
    const { id } = await start();
    const bodies: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const res = await respond(postJson({ response: `想法${i + 1}` }), params(id));
      const json = await res.json();
      expect(res.status).toBe(200);
      bodies.push(JSON.stringify(json));
    }
    const last = JSON.parse(bodies[2]);
    expect(last.followup.status).toBe('exhausted');
    expect(last.nextPrompt).toBeNull();
    for (const b of bodies) {
      expect(b).not.toContain(SECRET_ANSWER);
      expect(b).not.toContain(SECRET_ANALYSIS);
    }
  });

  it('带新答案判对：resolved 提前结束，仍不直接给答案', async () => {
    const { id } = await start();
    // calculation 属于主观题组：judgeAnswer 的 isCorrect 取自 selfCorrect
    const res = await respond(postJson({ response: '我重算了', newAnswer: SECRET_ANSWER, selfCorrect: true }), params(id));
    const json = await res.json();
    expect(json.answeredCorrectly).toBe(true);
    expect(json.followup.status).toBe('resolved');
    expect(json.nextPrompt).toBeNull();
    expect(JSON.stringify(json)).not.toContain(SECRET_ANALYSIS);
  });

  it('reveal：唯一返回答案与解析的端点', async () => {
    const { id } = await start();
    const res = await reveal(new Request('http://localhost/reveal', { method: 'POST' }), params(id));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.followup.revealed).toBe(true);
    expect(json.followup.correctAnswer).toBe(SECRET_ANSWER);
    expect(json.followup.analysis).toBe(SECRET_ANALYSIS);
  });

  it('揭示后不可再回应', async () => {
    const { id } = await start();
    await reveal(new Request('http://localhost/reveal', { method: 'POST' }), params(id));
    const res = await respond(postJson({ response: '还想说' }), params(id));
    expect(res.status).toBe(400);
  });

  it('越权隔离：其他用户读不到追问', async () => {
    const { id } = await start();
    await db.user.upsert({
      where: { email: 'o@example.com' },
      update: {},
      create: { id: 'other-user', email: 'o@example.com', password: 'x', role: 'user' },
    });
    mocks.getServerSession.mockResolvedValue({
      user: { id: 'other-user', email: 'o@example.com', role: 'user' }, expires: '2099-01-01',
    });
    const res = await getFollowup(getReq(), params(id));
    expect(res.status).toBe(404);
  });

  it('开局幂等：同题重复开局复用', async () => {
    const first = await start();
    const second = await start();
    expect(second.json.reused).toBe(true);
    expect(second.json.followup.id).toBe(first.id);
  });
});
