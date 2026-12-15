/**
 * M3-Followup 持久化封装：把纯逻辑 FollowupState 映射到 TutorFollowup 表。
 * 纪律：本层不保存正确答案；揭示时由调用方从 UnifiedQuestion 现取。
 */
import type { PrismaClient } from '@prisma/client';
import {
  startFollowup, advanceFollowup, revealFollowup,
  type ErrorMode, type FollowupState, type FollowupStatus, type FollowupTurn,
} from '@/lib/tutor/followup';

interface FollowupRow {
  id: string;
  userId: string;
  sessionId: string;
  questionId: string;
  errorMode: string;
  round: number;
  status: string;
  firstWrongAnswer: string;
  turnsJson: string;
  revealed: boolean;
}

function toState(row: FollowupRow): FollowupState & { id: string; sessionId: string; revealed: boolean } {
  let turns: FollowupTurn[] = [];
  try { turns = JSON.parse(row.turnsJson) as FollowupTurn[]; } catch { turns = []; }
  return {
    id: row.id,
    sessionId: row.sessionId,
    questionId: row.questionId,
    mode: row.errorMode as ErrorMode,
    round: row.round,
    status: row.status as FollowupStatus,
    turns,
    revealed: row.revealed,
  };
}

export type StoredFollowup = FollowupState & { id: string; sessionId: string; revealed: boolean };

export async function createFollowup(
  db: PrismaClient,
  input: {
    userId: string;
    sessionId: string;
    question: { id: string; type: string; stem: string; answer: string };
    wrongAnswer: unknown;
  },
): Promise<StoredFollowup> {
  const state = startFollowup(input.question.id, input.question, input.wrongAnswer);
  const row = await db.tutorFollowup.create({ data: {
    userId: input.userId,
    sessionId: input.sessionId,
    questionId: input.question.id,
    errorMode: state.mode,
    round: state.round,
    status: state.status,
    firstWrongAnswer: String(input.wrongAnswer ?? ''),
    turnsJson: '[]',
    revealed: false,
  } });
  return toState(row);
}

export async function loadFollowup(
  db: PrismaClient,
  id: string,
  userId: string,
): Promise<StoredFollowup | null> {
  const row = await db.tutorFollowup.findFirst({ where: { id, userId } });
  return row ? toState(row) : null;
}

/** 按「会话 + 题目」查找当前追问（便于作答页刷新恢复）。 */
export async function findFollowupForQuestion(
  db: PrismaClient,
  sessionId: string,
  questionId: string,
  userId: string,
): Promise<StoredFollowup | null> {
  const row = await db.tutorFollowup.findFirst({
    where: { sessionId, questionId, userId },
    orderBy: { createdAt: 'desc' },
  });
  return row ? toState(row) : null;
}

export async function respondFollowup(
  db: PrismaClient,
  state: StoredFollowup,
  studentResponse: string,
  correct: boolean | null,
): Promise<{ state: StoredFollowup; nextPrompt: string | null }> {
  const advanced = advanceFollowup(state, studentResponse, correct);
  const row = await db.tutorFollowup.update({
    where: { id: state.id },
    data: {
      round: advanced.state.round,
      status: advanced.state.status,
      turnsJson: JSON.stringify(advanced.state.turns),
    },
  });
  return { state: toState(row), nextPrompt: advanced.nextPrompt };
}

export async function markFollowupRevealed(db: PrismaClient, state: StoredFollowup): Promise<StoredFollowup> {
  const next = revealFollowup(state);
  const row = await db.tutorFollowup.update({
    where: { id: state.id },
    data: { status: next.status, revealed: true },
  });
  return toState(row);
}
