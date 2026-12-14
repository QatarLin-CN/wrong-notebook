/**
 * M3 对话陪练核心（苏格拉底式一题一题陪学）
 *
 * 设计纪律（移植自 exameow tutor.md / practice.md，落到 UnifiedQuestion + Prisma）：
 * 1) 不剧透：start/state/next 返回的题目只含 stem/options/type/difficulty/mediaHint，
 *    绝不含 answer/analysis/aiAnalysis；答案只在 submit 后返回。
 * 2) 本地判分：选择/判断/填空用统一 normalizeAnswer 规则；主观题默认 isCorrect=null（待自评/AI），
 *    可选 selfCorrect 由调用方在 submit 时传入。
 * 3) 进度持久化：TutorSession 存题目顺序、当前索引、答题留痕；标准答案不存会话快照，判分时现取。
 * 4) 四模式：sequential / random / mock / wrong（wrong 只从错题集合选）。
 */
import type { PrismaClient } from '@prisma/client';
import { normalizeAnswer, normalizeType, type UnifiedQuestionRecord } from '@/lib/unified/repository';

export const TUTOR_MODES = ['sequential', 'random', 'mock', 'wrong'] as const;
export type TutorMode = (typeof TUTOR_MODES)[number];

const SUBJECTIVE_TYPES = new Set(['solution', 'calculation', 'reading', 'cloze', 'writing']);

export interface TutorCandidate {
  id: string;
  wrong?: boolean;
}

/** 按模式选题；count 超出候选数时截断，random 可通过 rand 注入保证测试可复现。 */
export function selectQuestionIds(
  candidates: TutorCandidate[],
  { mode, count, rand = Math.random }: { mode: TutorMode; count: number; rand?: () => number },
): string[] {
  if (!TUTOR_MODES.includes(mode)) throw new RangeError(`未知练习模式: ${mode}`);
  if (!Number.isInteger(count) || count < 1) throw new RangeError('count 必须是正整数');

  const pool = mode === 'wrong' ? candidates.filter((c) => c.wrong) : [...candidates];
  if (mode === 'wrong' && pool.length === 0) throw new RangeError('wrong 模式没有可用错题');

  if (mode === 'random' || mode === 'mock') {
    const shuffled = [...pool];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled.slice(0, Math.min(count, shuffled.length)).map((c) => c.id);
  }
  return pool.slice(0, Math.min(count, pool.length)).map((c) => c.id);
}

/** 作答前的题目视图：不剧透答案与解析。 */
export function toPublicQuestion(q: UnifiedQuestionRecord) {
  let options: string[] = [];
  try {
    const obj = JSON.parse(q.optionsJson ?? '{}') as Record<string, string>;
    options = Object.keys(obj).sort().map((key) => `${key}. ${obj[key]}`);
  } catch {
    options = [];
  }
  let mediaHint = false;
  try {
    mediaHint = (JSON.parse(q.mediaJson ?? '[]') as unknown[]).length > 0;
  } catch {
    mediaHint = false;
  }
  return {
    id: q.id,
    type: q.questionType,
    stem: q.stem,
    options,
    difficulty: q.difficultyLevel,
    mediaHint,
  };
}

export interface TutorAnswerEntry {
  answer: string;
  isCorrect: boolean | null;
  correctAnswer: string;
  analysis: string | null;
  selfCorrect: boolean | null;
  at: string;
}

export interface JudgeResult {
  isCorrect: boolean | null;
  correctAnswer: string;
  analysis: string | null;
}

/** 判分：客观题本地判；主观题默认 null，可传 selfCorrect 自评。 */
export function judgeAnswer(
  q: UnifiedQuestionRecord,
  answer: unknown,
  selfCorrect?: unknown,
): JudgeResult {
  const type = normalizeType(q.questionType);
  const correctAnswer = normalizeAnswer(type, q.answer);
  if (SUBJECTIVE_TYPES.has(type) || type.startsWith('custom_')) {
    const rated = typeof selfCorrect === 'boolean' ? selfCorrect : null;
    return { isCorrect: rated, correctAnswer, analysis: q.analysis };
  }
  return {
    isCorrect: normalizeAnswer(type, answer) === correctAnswer,
    correctAnswer,
    analysis: q.analysis,
  };
}

export interface TutorSessionState {
  id: string;
  userId: string;
  bankId: string | null;
  mode: TutorMode;
  questionIds: string[];
  index: number;
  answers: Record<string, TutorAnswerEntry>;
  status: 'active' | 'finished';
  startedAt: Date;
  finishedAt: Date | null;
}

function parseSession(row: {
  id: string; userId: string; bankId: string | null; mode: string; questionIds: string;
  index: number; answersJson: string; status: string; startedAt: Date; finishedAt: Date | null;
}): TutorSessionState {
  let questionIds: string[] = [];
  let answers: Record<string, TutorAnswerEntry> = {};
  try { questionIds = JSON.parse(row.questionIds) as string[]; } catch { questionIds = []; }
  try { answers = JSON.parse(row.answersJson) as Record<string, TutorAnswerEntry>; } catch { answers = {}; }
  return {
    id: row.id,
    userId: row.userId,
    bankId: row.bankId,
    mode: row.mode as TutorMode,
    questionIds,
    index: row.index,
    answers,
    status: row.status as 'active' | 'finished',
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

export async function createTutorSession(
  db: PrismaClient,
  input: { userId: string; bankId?: string | null; mode: TutorMode; questionIds: string[] },
): Promise<TutorSessionState> {
  if (input.questionIds.length === 0) throw new RangeError('没有可练习的题目');
  const row = await db.tutorSession.create({ data: {
    userId: input.userId,
    bankId: input.bankId ?? null,
    mode: input.mode,
    questionIds: JSON.stringify(input.questionIds),
    index: 0,
    answersJson: '{}',
    status: 'active',
  } });
  return parseSession(row);
}

export async function loadTutorSession(
  db: PrismaClient,
  sessionId: string,
  userId: string,
): Promise<TutorSessionState | null> {
  const row = await db.tutorSession.findFirst({ where: { id: sessionId, userId } });
  return row ? parseSession(row) : null;
}

export function currentQuestionId(session: TutorSessionState): string | null {
  if (session.status === 'finished') return null;
  return session.questionIds[session.index] ?? null;
}

export async function currentQuestion(
  db: PrismaClient,
  session: TutorSessionState,
): Promise<UnifiedQuestionRecord | null> {
  const id = currentQuestionId(session);
  if (!id) return null;
  return db.unifiedQuestion.findUnique({ where: { id } }) as Promise<UnifiedQuestionRecord | null>;
}

export async function recordAnswer(
  db: PrismaClient,
  session: TutorSessionState,
  entry: TutorAnswerEntry,
): Promise<TutorSessionState> {
  const questionId = currentQuestionId(session);
  if (!questionId) throw new RangeError('当前会话没有待作答题目');
  if (session.answers[questionId]) throw new RangeError('当前题已作答，请先进入下一题');
  const answers = { ...session.answers, [questionId]: entry };
  const row = await db.tutorSession.update({
    where: { id: session.id },
    data: { answersJson: JSON.stringify(answers) },
  });
  return parseSession(row);
}

export async function advanceSession(
  db: PrismaClient,
  session: TutorSessionState,
): Promise<{ atEnd: boolean; session: TutorSessionState }> {
  const nextIndex = session.index + 1;
  const atEnd = nextIndex >= session.questionIds.length;
  const row = await db.tutorSession.update({
    where: { id: session.id },
    data: atEnd
      ? { status: 'finished', finishedAt: new Date() }
      : { index: nextIndex },
  });
  return { atEnd, session: parseSession(row) };
}

export async function finishSession(db: PrismaClient, session: TutorSessionState): Promise<TutorSessionState> {
  if (session.status === 'finished') return session;
  const row = await db.tutorSession.update({
    where: { id: session.id },
    data: { status: 'finished', finishedAt: new Date() },
  });
  return parseSession(row);
}

export function summarizeSession(session: TutorSessionState) {
  const values = Object.values(session.answers);
  const correct = values.filter((v) => v.isCorrect === true).length;
  const wrong = values.filter((v) => v.isCorrect === false).length;
  const pending = values.filter((v) => v.isCorrect === null).length;
  const end = session.finishedAt?.getTime() ?? Date.now();
  const durationSec = Math.max(0, Math.floor((end - session.startedAt.getTime()) / 1000));
  return {
    total: session.questionIds.length,
    answered: values.length,
    correct,
    wrong,
    pending,
    durationSec,
  };
}
