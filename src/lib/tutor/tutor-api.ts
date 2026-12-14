/** M3 API 响应视图：统一把会话状态转成「不剧透」的客户端视图。 */
import type { PrismaClient } from '@prisma/client';
import { currentQuestion, toPublicQuestion, type TutorSessionState } from '@/lib/tutor/tutor-session';

export async function tutorSessionView(db: PrismaClient, session: TutorSessionState) {
  const question = await currentQuestion(db, session);
  return {
    id: session.id,
    bankId: session.bankId,
    mode: session.mode,
    questionIds: session.questionIds,
    index: session.index,
    status: session.status,
    startedAt: session.startedAt,
    finishedAt: session.finishedAt,
    currentQuestion: question ? toPublicQuestion(question) : null,
    // 已作答题目才带 correctAnswer/analysis；未作答的当前题在上面 currentQuestion 中已脱敏
    answers: session.answers,
  };
}
