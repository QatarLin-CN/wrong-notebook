/**
 * 统一数据模型仓储层（地基闭合链条 G-B/G-C）
 *
 * 设计纪律：
 * 1) 纯算法函数（normalizeType/normalizeAnswer/submitExam 等）逐字移植自
 *    unified-model-spike/src/adapter.mjs —— 该算法已通过 M2 5/5 与 M4 43/43 验证，
 *    本文件只做 TypeScript 类型化，不改写语义。
 * 2) 持久化层（persist 与 load 系列函数）把内存结果写入真实 Prisma/SQLite，
 *    去掉"内存聚合/records 数组查重"的原型边界。
 * 3) candidateKey 加盐在应用层完成（APP_SALT），不明文存学号。
 *
 * 依据：教学全流程工具自研实施规划 3.6 + 8.2；M4-design.md 第 2 节"不重复造轮子"。
 */
import type { PrismaClient } from '@prisma/client';

// ---------- 常量与题型映射（移植自 adapter.mjs）----------
export const EXAMEOW_TYPES = ['single_choice', 'multi_choice', 'true_false', 'fill_blank', 'short_answer'] as const;
export const WRONG_NOTEBOOK_TYPES = [
  'single_choice', 'multiple_choice', 'true_false', 'fill_blank',
  'calculation', 'solution', 'reading', 'cloze', 'writing', 'other',
] as const;

const TYPE_TO_WN: Record<string, string> = { multi_choice: 'multiple_choice', short_answer: 'solution' };
const TYPE_TO_EX: Record<string, string> = { multiple_choice: 'multi_choice', solution: 'short_answer' };

export function normalizeType(type: string): string {
  if (typeof type !== 'string' || type.length === 0) throw new TypeError('题型必须是非空字符串');
  const mapped = TYPE_TO_WN[type] ?? type;
  const isCustom = /^custom_\d+$/.test(mapped);
  if (!WRONG_NOTEBOOK_TYPES.includes(mapped as never) && !isCustom) {
    throw new RangeError(`未知道的题型: ${type}`);
  }
  return mapped;
}

export function denormalizeType(type: string, legacyExameowType?: string): string {
  if (legacyExameowType && (EXAMEOW_TYPES as readonly string[]).includes(legacyExameowType)) return legacyExameowType;
  if ((EXAMEOW_TYPES as readonly string[]).includes(type)) return type;
  if (TYPE_TO_EX[type]) return TYPE_TO_EX[type];
  throw new RangeError(`无法还原为 exameow 题型: ${type}`);
}

export function difficultyToStars(level: string): number | null {
  return ({ easy: 2, medium: 3, hard: 4, harder: 5 } as Record<string, number>)[level] ?? null;
}

export function starsToDifficulty(stars: number): string {
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new RangeError('星级须为 1~5 整数');
  if (stars <= 2) return 'easy';
  if (stars === 3) return 'medium';
  return 'hard';
}

export function normalizeAnswer(type: string, answer: unknown): string {
  const raw = String(answer ?? '').trim();
  const canonicalType = TYPE_TO_WN[type] ?? type;
  if (canonicalType === 'single_choice') {
    const m = raw.match(/^[A-Za-z]$/);
    return m ? m[0].toUpperCase() : raw;
  }
  if (canonicalType === 'multiple_choice') {
    const letters = raw.split(/[\s,，、]+/).filter(Boolean).map((s) => s.toUpperCase()).filter((s) => /^[A-Z]$/.test(s));
    return [...new Set(letters)].sort().join(',');
  }
  if (canonicalType === 'true_false') {
    if (/^(true|对|正确|1)$/i.test(raw)) return 'True';
    if (/^(false|错|错误|0)$/i.test(raw)) return 'False';
    return raw;
  }
  return raw;
}

// ---------- 题目往返（移植自 adapter.mjs）----------
export interface ExameowQuestion {
  id: string; type: string; stem: string; options?: unknown[]; answer: string;
  analysis?: string | null; aiAnalysis?: string | null; difficulty?: string;
  subject?: string | null; chapter?: string | null; media?: unknown[];
  score?: number | null; source?: string; createdAt?: string | null;
}
export interface UnifiedQuestionRecord {
  id: string; legacyIds: string | null; questionType: string; stem: string;
  optionsJson: string | null; answer: string; analysis: string | null;
  aiAnalysis: string | null; difficultyStars: number | null; difficultyLevel: string | null;
  subjectId: string | null; chapter: string | null; knowledgeTagIds: string | null;
  mediaJson: string | null; score: number | null; source: string;
  createdAt: Date | null; updatedAt: Date | null;
}

export function toUnifiedQuestion(q: ExameowQuestion, { idPrefix = 'u' }: { idPrefix?: string } = {}) {
  if (!q || typeof q !== 'object') throw new TypeError('question 必须是对象');
  const legacyType = q.type;
  const optionsJson = Array.isArray(q.options)
    ? Object.fromEntries(q.options.map((opt, i) => [String.fromCharCode(65 + i), String(opt)]))
    : null;
  return {
    id: `${idPrefix}_${q.id}`,
    legacyIds: JSON.stringify({ exameow: { id: q.id, type: legacyType }, wrongNotebook: null }),
    questionType: normalizeType(legacyType),
    stem: String(q.stem ?? ''),
    optionsJson: optionsJson ? JSON.stringify(optionsJson) : null,
    answer: normalizeAnswer(legacyType, q.answer),
    analysis: q.analysis ?? null,
    aiAnalysis: q.aiAnalysis ?? null,
    difficultyStars: difficultyToStars(q.difficulty ?? ''),
    difficultyLevel: q.difficulty ?? null,
    subjectId: q.subject ?? null,
    chapter: q.chapter ?? null,
    knowledgeTagIds: '[]',
    mediaJson: JSON.stringify(q.media ?? []),
    score: q.score ?? null,
    source: q.source ?? 'csv-import',
    createdAt: q.createdAt ?? null,
    updatedAt: null,
  };
}

export function fromUnifiedQuestion(u: UnifiedQuestionRecord) {
  const legacy = JSON.parse(u.legacyIds ?? '{}') as { exameow?: { id: string; type: string } };
  const originalType = legacy.exameow?.type;
  const type = denormalizeType(u.questionType, originalType);
  const options = u.optionsJson ? JSON.parse(u.optionsJson) as Record<string, string> : null;
  return {
    id: legacy.exameow?.id ?? u.id,
    type,
    stem: u.stem,
    options: options ? Object.keys(options).sort().map((k) => options[k]) : [],
    answer: u.answer,
    analysis: u.analysis,
    aiAnalysis: u.aiAnalysis,
    difficulty: u.difficultyLevel,
    media: JSON.parse(u.mediaJson ?? '[]') as unknown[],
  };
}

// ---------- 错题统计（移植自 adapter.mjs）----------
export interface PracticeRecord { bankId: string; questionId: string; result: string; at: number }
export function aggregateWrongStat(records: PracticeRecord[], { bankId, questionId, autoRetire = false, retireThreshold = 3 }:
  { bankId: string; questionId: string; autoRetire?: boolean; retireThreshold?: number }) {
  const scoped = records.filter((r) => r.bankId === bankId && r.questionId === questionId).sort((a, b) => a.at - b.at);
  let wrongCount = 0; let consecutiveCorrect = 0; let lastWrongAt: string | null = null;
  for (const r of scoped) {
    if (r.result === 'wrong') { wrongCount += 1; consecutiveCorrect = 0; lastWrongAt = new Date(r.at).toISOString(); }
    else if (r.result === 'correct') { consecutiveCorrect += 1; }
  }
  return { bankId, questionId, wrongCount, consecutiveCorrect, lastWrongAt,
    masteryProbability: null, masteryLevel: 0, reviewScheduleJson: null,
    retired: autoRetire && consecutiveCorrect >= retireThreshold };
}

// ---------- 考试发布/提交（移植自 adapter.mjs）----------
export interface ExamPublicationInput {
  paperId: string; code: string; adminToken: string; startAt: string; endAt: string;
  durationMinutes: number; requireIdentity?: boolean; allowIpRanges?: string[]; shuffleQuestions?: boolean;
}
export interface ExamPublicationRecord {
  id: string; paperId: string; code: string; adminToken: string;
  startAt: number; endAt: number; durationMinutes: number;
  requireIdentity: boolean; allowIpRanges: string[]; shuffleQuestions: boolean; createdAt: string;
}
export function createExamPublication(input: ExamPublicationInput): ExamPublicationRecord {
  const { paperId, code, adminToken, startAt, endAt, durationMinutes,
    requireIdentity = true, allowIpRanges = [], shuffleQuestions = true } = input;
  if (!paperId || !code || !adminToken) throw new TypeError('paperId/code/adminToken 必填');
  const start = new Date(startAt).getTime(); const end = new Date(endAt).getTime();
  if (!(end > start)) throw new RangeError('endAt 必须晚于 startAt');
  return { id: `pub_${code}`, paperId, code, adminToken, startAt: start, endAt: end, durationMinutes,
    requireIdentity, allowIpRanges, shuffleQuestions, createdAt: new Date().toISOString() };
}
export class ExamError extends Error {}

export function submitExam(publication: ExamPublicationRecord, submission: Record<string, unknown>,
  { now = Date.now(), typeMap = {}, existing = [] }:
  { now?: number; typeMap?: Record<string, string>; existing?: unknown[] } = {}) {
  if (now < publication.startAt || now > publication.endAt) throw new ExamError('不在考试时间窗内');
  if (publication.requireIdentity && !submission.candidateKey) throw new ExamError('缺少考生身份绑定');
  if (existing.some((e) => (e as { candidateKey?: string }).candidateKey === submission.candidateKey)) {
    throw new ExamError('重复提交');
  }
  if (publication.allowIpRanges.length > 0 &&
      !publication.allowIpRanges.some((p) => String(submission.ip ?? '').startsWith(p))) {
    throw new ExamError('IP 不在白名单内');
  }
  const answers = (submission.answersJson ?? {}) as Record<string, unknown>;
  const answerKey = (submission.answerKey ?? {}) as Record<string, string>;
  let correctCount = 0; let pendingCount = 0; const detail: { questionId: string; result: string }[] = [];
  for (const [questionId, key] of Object.entries(answerKey)) {
    const given = answers[questionId];
    if (given === undefined || given === null || String(given).trim() === '') {
      pendingCount += 1; detail.push({ questionId, result: 'not_attempted' }); continue;
    }
    const type = typeMap[questionId] ?? 'solution';
    const ok = normalizeAnswer(type, given) === normalizeAnswer(type, key);
    if (ok) correctCount += 1;
    detail.push({ questionId, result: ok ? 'correct' : 'wrong' });
  }
  const durationSec = Math.max(0, Math.floor((now - Number(submission.startedAt ?? now)) / 1000));
  const timeout = durationSec > publication.durationMinutes * 60;
  return {
    id: `sub_${publication.code}_${String(submission.candidateKey)}`,
    publicationId: publication.id,
    name: String(submission.name ?? submission.candidateKey),
    candidateKey: String(submission.candidateKey),
    answersJson: JSON.stringify(answers), score: correctCount,
    totalScore: Object.keys(answerKey).length, correctCount, pendingCount,
    durationSec, timeout,
    ip: submission.ip == null ? null : String(submission.ip),
    userAgent: submission.userAgent == null ? null : String(submission.userAgent),
    focusLossCount: Number(submission.focusLossCount ?? 0),
    eventJson: JSON.stringify(submission.events ?? []), detail,
    submittedAt: new Date(now).toISOString(),
  };
}

/** candidateKey 加盐：明文学号 → 存储键（不落明文）。
 *
 * 安全契约（S7 WARN-1 / 上线必办第 1 项）：
 * - 生产（NODE_ENV=production）必须注入强随机 APP_SALT：长度 >= 16 且不等于公开开发默认值，
 *   否则 fail-fast 拒绝加盐，避免明文学号被公开常量 HMAC 反推。生成方式：openssl rand -hex 32。
 * - 开发/测试缺省回落 `dev-only-salt-change-me` 以保持既有测试与本地开发可用，但仅告警一次。
 */
const DEV_APP_SALT = 'dev-only-salt-change-me';
let appSaltWarned = false;

export function hashCandidateKey(raw: string): string {
  const crypto = require('node:crypto') as typeof import('node:crypto');
  const configured = process.env.APP_SALT;
  const isProduction = process.env.NODE_ENV === 'production';
  // 缺省或公开默认值一律视为不安全；显式设置但过短仅在"生产"判不安全（dev/test 尊重显式配置以保持夹具兼容）。
  const isMissingOrPublic = !configured || configured === DEV_APP_SALT;
  const isTooShort = !!configured && configured.length < 16;
  if (isProduction && (isMissingOrPublic || isTooShort)) {
    throw new Error(
      '[APP_SALT] 生产环境必须设置强随机 APP_SALT（长度 >= 16 且不等于公开开发默认值）。' +
      '请用 `openssl rand -hex 32` 生成并注入环境变量；禁止使用 dev-only-salt-change-me。',
    );
  }
  if (isMissingOrPublic && !appSaltWarned) {
    console.warn('[APP_SALT] 未设置 APP_SALT 或使用公开默认值，回落开发默认值；此行为在生产环境被禁止，请上线前注入强随机 APP_SALT。');
    appSaltWarned = true;
  }
  const salt = isMissingOrPublic ? DEV_APP_SALT : (configured as string);
  return crypto.createHmac('sha256', salt).update(raw).digest('hex');
}

/** 媒体迁移（移植自 adapter.mjs）：注入 store.put 转文件引用 */
export function migrateMedia(mediaJson: string | unknown[], store: { put(key: string, data: string): string }) {
  const list = typeof mediaJson === 'string' ? JSON.parse(mediaJson) as Array<Record<string, unknown>> : (mediaJson ?? []) as Array<Record<string, unknown>>;
  return list.map((m) => {
    const ref = store.put(String(m.blobKey), String(m.data ?? ''));
    return { id: m.id, target: m.target, optionIndex: m.optionIndex ?? null, fileRef: ref };
  });
}

export function bankKey(kind: string, name: string): string {
  if (!['practice', 'shared'].includes(kind)) throw new RangeError('kind 仅允许 practice/shared');
  return `${kind}:${name}`;
}

// ---------- Prisma 持久化层（新增，替代原型内存聚合）----------
export async function persistQuestion(db: PrismaClient, u: ReturnType<typeof toUnifiedQuestion>): Promise<string> {
  const created = await db.unifiedQuestion.create({ data: {
    id: u.id, legacyIds: u.legacyIds, questionType: u.questionType, stem: u.stem,
    optionsJson: u.optionsJson, answer: u.answer, analysis: u.analysis, aiAnalysis: u.aiAnalysis,
    difficultyStars: u.difficultyStars, difficultyLevel: u.difficultyLevel, subjectId: u.subjectId,
    chapter: u.chapter, knowledgeTagIds: u.knowledgeTagIds, mediaJson: u.mediaJson,
    score: u.score, source: u.source,
  } });
  return created.id;
}

export async function loadQuestion(db: PrismaClient, id: string): Promise<UnifiedQuestionRecord | null> {
  return db.unifiedQuestion.findUnique({ where: { id } }) as Promise<UnifiedQuestionRecord | null>;
}

export async function persistWrongStat(db: PrismaClient, s: ReturnType<typeof aggregateWrongStat>) {
  return db.wrongQuestionStat.upsert({
    where: { bankId_questionId: { bankId: s.bankId, questionId: s.questionId } },
    create: { bankId: s.bankId, questionId: s.questionId, wrongCount: s.wrongCount,
      consecutiveCorrect: s.consecutiveCorrect, lastWrongAt: s.lastWrongAt ? new Date(s.lastWrongAt) : null,
      masteryProbability: s.masteryProbability, masteryLevel: s.masteryLevel,
      reviewScheduleJson: s.reviewScheduleJson, retired: s.retired },
    update: { wrongCount: s.wrongCount, consecutiveCorrect: s.consecutiveCorrect,
      lastWrongAt: s.lastWrongAt ? new Date(s.lastWrongAt) : null, retired: s.retired },
  });
}

export async function loadWrongStat(db: PrismaClient, bankId: string, questionId: string) {
  return db.wrongQuestionStat.findUnique({ where: { bankId_questionId: { bankId, questionId } } });
}

export async function persistPublication(db: PrismaClient, p: ExamPublicationRecord) {
  return db.examPublication.create({ data: {
    id: p.id, paperId: p.paperId, code: p.code, adminToken: p.adminToken,
    startAt: new Date(p.startAt), endAt: new Date(p.endAt), durationMinutes: p.durationMinutes,
    requireIdentity: p.requireIdentity, allowIpRanges: JSON.stringify(p.allowIpRanges),
    shuffleQuestions: p.shuffleQuestions,
  } });
}

export async function loadPublication(db: PrismaClient, code: string) {
  return db.examPublication.findUnique({ where: { code } });
}

export async function persistSubmission(db: PrismaClient, s: ReturnType<typeof submitExam>) {
  // 安全默认（secure by default）：candidateKey 必须是已加盐值，绝不依赖 NODE_ENV 判断。
  // 加盐规范化在接库层 exam-persistence.submitExamWithPersistence 统一完成，
  // 保证幂等比较（库内值）与提交传入值使用同一口径；本层只做落库，不再二次处理。
  return db.examSubmission.create({ data: {
    id: s.id, publicationId: s.publicationId, name: s.name, candidateKey: s.candidateKey,
    answersJson: s.answersJson, score: s.score, totalScore: s.totalScore,
    correctCount: s.correctCount, pendingCount: s.pendingCount, durationSec: s.durationSec,
    ip: s.ip, userAgent: s.userAgent, focusLossCount: s.focusLossCount,
    eventJson: s.eventJson, submittedAt: new Date(s.submittedAt),
  } });
}

export async function loadSubmissionsForPublication(db: PrismaClient, publicationId: string) {
  return db.examSubmission.findMany({ where: { publicationId } });
}
