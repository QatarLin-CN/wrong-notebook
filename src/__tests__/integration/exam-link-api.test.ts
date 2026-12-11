// @vitest-environment node
/**
 * 在线考试链接 API 集成测试（地基闭合链条 G-D / 后端 API 闭环）
 * 真实 SQLite + mock 教师会话：发布 → 取卷 → 提交 → 成绩回收全链路。
 * 覆盖 M4 spec-M4-01/02/04 关键 BR；重点验证防作弊红线：
 *  - 考生自带 answerKey 被拒（.strict）
 *  - answerKey/typeMap 服务端从 ExamQuestion 构建
 *  - candidateKey 加盐落库 + 成绩页脱敏
 *  - 幂等 / 时间窗 / 身份 / IP 白名单
 *  - 异常只提示不作作弊结论
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';

const mocks = vi.hoisted(() => ({
    prisma: undefined as PrismaClient | undefined,
    getServerSession: vi.fn(),
    session: { user: { id: 'teacher-1', email: 'teacher@example.com', role: 'user' }, expires: '2099-01-01' },
}));

vi.mock('next-auth', () => ({ getServerSession: mocks.getServerSession }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@/lib/prisma', () => ({ get prisma() { return mocks.prisma; } }));
vi.mock('@/lib/eula/server', () => ({ isEulaPending: vi.fn(() => false) }));
vi.mock('@/lib/logger', () => ({
    createLogger: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

import { POST as publish } from '@/app/api/exam-link/publish/route';
import { GET as getPaper } from '@/app/api/exam-link/[code]/route';
import { POST as submit } from '@/app/api/exam-link/[code]/submit/route';
import { GET as results } from '@/app/api/exam-link/[code]/results/route';

let db: PrismaClient;
let directory: string;
const SALT = 'test-api-salt';
const adminToken = 'teacher-admin-token-1234567890';
const salted = (raw: string) => createHmac('sha256', SALT).update(raw).digest('hex');

const json = (body: unknown, headers: Record<string, string> = {}) =>
    new Request('http://localhost/api/exam-link', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
    });
const params = (code: string) => ({ params: Promise.resolve({ code }) });

async function seedPaper(paperId: string, questions: Array<{ id: string; q: string; a: string; type: string }>) {
    await db.examPaper.create({
        data: {
            id: paperId, userId: 'teacher-1', title: 'API 集成测试卷', status: 'ready',
            scope: 'all', difficulty: 'medium', requestedCount: questions.length, subjectIds: '[]',
        },
    });
    for (const [i, q] of questions.entries()) {
        await db.examQuestion.create({
            data: { id: `${paperId}-${q.id}`, paperId, order: i + 1, status: 'ready', questionText: q.q, answerText: q.a, questionType: q.type, sourceShortId: `${paperId}-${q.id}` },
        });
    }
}

function publishBody(code: string, paperId: string, overrides: Record<string, unknown> = {}) {
    const now = Date.now();
    return {
        paperId, code, adminToken,
        startAt: now - 60_000, endAt: now + 600_000,
        durationMinutes: 10, requireIdentity: true, shuffleQuestions: false,
        ...overrides,
    };
}

const QID = (paperId: string, qid: string) => `${paperId}-${qid}`;
const QUESTIONS = [
    { id: 'q1', q: '1+1=?', a: '2', type: 'fill_blank' },
    { id: 'q2', q: 'Select correct', a: 'B', type: 'single_choice' },
];

beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), 'wrong-notebook-exam-link-test-'));
    const url = `file:${join(directory, 'test.db')}`;
    execFileSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
        env: { ...process.env, DATABASE_URL: url },
        stdio: 'pipe',
    });
    db = new PrismaClient({ datasources: { db: { url } } });
    mocks.prisma = db;
}, 120000);

beforeEach(async () => {
    process.env.APP_SALT = SALT;
    mocks.getServerSession.mockResolvedValue(mocks.session);
    await db.user.upsert({
        where: { email: mocks.session.user.email },
        update: {},
        create: { id: mocks.session.user.id, email: mocks.session.user.email, password: 'x', role: 'user' },
    });
    await db.examSubmission.deleteMany();
    await db.examPublication.deleteMany();
    await db.examQuestion.deleteMany();
    await db.examPaper.deleteMany();
});

afterAll(async () => {
    await db?.$disconnect();
    if (directory) rmSync(directory, { recursive: true, force: true });
});

describe('POST /api/exam-link/publish（发布准入）', () => {
    it('合法发布返回 201，回显 code/adminToken，不泄露 answerKey', async () => {
        await seedPaper('p1', QUESTIONS);
        const res = await publish(json(publishBody('CODE1001', 'p1')));
        expect(res.status).toBe(201);
        const body = await res.json();
        expect(body.code).toBe('CODE1001');
        expect(body.adminToken).toBe(adminToken);
        expect(body.questionCount).toBe(2);
        expect(JSON.stringify(body)).not.toContain('answerKey');
        const row = await db.examPublication.findUnique({ where: { code: 'CODE1001' } });
        expect(row).not.toBeNull();
    });

    it('重复 code 返回 409（BR-M4-01-6）', async () => {
        await seedPaper('p1', QUESTIONS);
        await publish(json(publishBody('CODE1002', 'p1')));
        const res = await publish(json(publishBody('CODE1002', 'p1')));
        expect(res.status).toBe(409);
    });

    it('空试卷（无就绪题）返回 400', async () => {
        await db.examPaper.create({
            data: { id: 'pEmpty', userId: 'teacher-1', title: '空卷', status: 'ready', scope: 'all', difficulty: 'medium', requestedCount: 0, subjectIds: '[]' },
        });
        const res = await publish(json(publishBody('CODE1003', 'pEmpty')));
        expect(res.status).toBe(400);
    });

    it('endAt <= startAt 返回 400（BR-M4-01-2）', async () => {
        await seedPaper('p1', QUESTIONS);
        const now = Date.now();
        const body = publishBody('CODE1004', 'p1', { startAt: now + 600_000, endAt: now + 60_000 });
        const res = await publish(json(body));
        expect(res.status).toBe(400);
    });

    it('非法字段（strict）返回 400', async () => {
        await seedPaper('p1', QUESTIONS);
        const res = await publish(json(publishBody('CODE1005', 'p1', { evil: 1 })));
        expect(res.status).toBe(400);
    });
});

describe('作答：取卷 + 提交判分', () => {
    beforeEach(async () => {
        await seedPaper('p2', QUESTIONS);
        await publish(json(publishBody('CODE2001', 'p2')));
    });

    it('取卷不下发答案/解析，且返回卷面映射', async () => {
        const res = await getPaper(new Request('http://localhost/api/exam-link/CODE2001'), params('CODE2001'));
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.questionCount).toBe(2);
        expect(JSON.stringify(body)).not.toContain('answerText');
        expect(JSON.stringify(body)).not.toContain('analysis');
        expect(body.questions[0]).not.toHaveProperty('answerText');
        expect(body.layoutMap[QID('p2', 'q1')]).toBeDefined();
    });

    it('时间窗外取卷被拒（BR-M4-01-7）', async () => {
        await seedPaper('pFuture', QUESTIONS);
        await publish(json(publishBody('CODE2002', 'pFuture', { startAt: Date.now() + 600_000, endAt: Date.now() + 1_200_000 })));
        const res = await getPaper(new Request('http://localhost/api/exam-link/CODE2002'), params('CODE2002'));
        expect(res.status).toBe(400);
    });

    it('考生自带 answerKey 被拒（.strict 防作弊红线）', async () => {
        const body = {
            candidateKey: 'S001',
            answersJson: { [QID('p2', 'q1')]: '2', [QID('p2', 'q2')]: 'B' },
            answerKey: { [QID('p2', 'q1')]: '2', [QID('p2', 'q2')]: 'B' },
        };
        const res = await submit(json(body), params('CODE2001'));
        expect(res.status).toBe(400);
        expect(JSON.stringify(await res.json())).toContain('标准答案');
    });

    it('合法提交按服务端答案判分，candidateKey 加盐落库（BR-M4-02-5 / D3）', async () => {
        const res = await submit(
            json(
                {
                    name: '张三', candidateKey: 'S001',
                    answersJson: { [QID('p2', 'q1')]: '2', [QID('p2', 'q2')]: 'b' },
                    startedAt: Date.now() - 1000,
                },
                { 'x-forwarded-for': '192.168.1.9', 'user-agent': 'test-browser' },
            ),
            params('CODE2001'),
        );
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.score).toBe(2);
        expect(body.totalScore).toBe(2);
        expect(body.correctCount).toBe(2);
        expect(body.candidateMasked).toContain('…');
        const rows = await db.examSubmission.findMany();
        expect(rows).toHaveLength(1);
        expect(rows[0].candidateKey).toBe(salted('S001'));
        expect(rows[0].candidateKey).not.toBe('S001');
        expect(rows[0].ip).toBe('192.168.1.9');
    });

    it('未作答计入 pendingCount 不算错（BR-M4-02-6）', async () => {
        const res = await submit(
            json({ candidateKey: 'S003', answersJson: { [QID('p2', 'q1')]: '' } }),
            params('CODE2001'),
        );
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.score).toBe(0);
        expect(body.pendingCount).toBe(2); // q1 空 + q2 未提供
    });

    it('身份缺失被拒（BR-M4-02-2，加盐前校验）', async () => {
        const res = await submit(
            json({ candidateKey: '', answersJson: {} }),
            params('CODE2001'),
        );
        expect(res.status).toBe(400);
        expect(JSON.stringify(await res.json())).toContain('身份');
    });

    it('IP 白名单不匹配的提交被拒（BR-M4-02-4）', async () => {
        await seedPaper('pIp', QUESTIONS);
        await publish(json(publishBody('CODE2003', 'pIp', { allowIpRanges: ['10.0.0.'] })));
        const res = await submit(
            json({ candidateKey: 'S004', answersJson: {} }, { 'x-forwarded-for': '192.168.1.9' }),
            params('CODE2003'),
        );
        expect(res.status).toBe(400);
        expect(JSON.stringify(await res.json())).toContain('白名单');
    });

    it('重复提交被拒（幂等 BR-M4-02-3）', async () => {
        await submit(json({ candidateKey: 'S002', answersJson: { [QID('p2', 'q1')]: '2' } }), params('CODE2001'));
        const res = await submit(
            json({ candidateKey: 'S002', answersJson: { [QID('p2', 'q1')]: '2' } }),
            params('CODE2001'),
        );
        expect(res.status).toBe(409);
    });
});

describe('GET 成绩回收（鉴权 + 脱敏 + 异常提示）', () => {
    beforeEach(async () => {
        await seedPaper('p3', QUESTIONS);
        await publish(json(publishBody('CODE3001', 'p3')));
        await submit(
            json({
                name: '李四', candidateKey: 'S100',
                answersJson: { [QID('p3', 'q1')]: '2', [QID('p3', 'q2')]: 'B' },
                focusLossCount: 3,
                events: [{ type: 'blur', at: 100 }, { type: 'paste', at: 200 }],
                startedAt: Date.now() - 700_000, // 超过 10 分钟 → timeout
            }),
            params('CODE3001'),
        );
    });

    const req = (code: string, token?: string) =>
        new Request(`http://localhost/api/exam-link/${code}/results`, {
            headers: token ? { 'x-admin-token': token } : {},
        });

    it('缺少 adminToken 返回 401', async () => {
        const res = await results(req('CODE3001'), params('CODE3001'));
        expect(res.status).toBe(401);
    });

    it('错误 adminToken 返回 401', async () => {
        const res = await results(req('CODE3001', 'wrong-token'), params('CODE3001'));
        expect(res.status).toBe(401);
    });

    it('正确 adminToken 返回成绩：脱敏 + 异常提示但不作作弊结论（BR-2/3/4/5）', async () => {
        const res = await results(req('CODE3001', adminToken), params('CODE3001'));
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.totalSubmissions).toBe(1);
        const entry = body.entries[0];
        expect(entry.candidateMasked).toContain('…');
        expect(entry.candidateMasked).not.toContain('S100');
        expect(entry.score).toBe(2);
        expect(entry.anomalyHints.join(' ')).toContain('切屏');
        expect(entry.anomalyHints.join(' ')).toContain('超时');
        expect(entry.needsReview).toBe(true);
        expect(entry.reviewStatus).toBe('pending');
        expect(entry).not.toHaveProperty('cheating');
    });

    it('不存在的 code 返回空列表而非异常（BR-M4-04-7）', async () => {
        const res = await results(req('NOTEXIST', adminToken), params('NOTEXIST'));
        expect(res.status).toBe(200);
        expect((await res.json()).totalSubmissions).toBe(0);
    });
});
