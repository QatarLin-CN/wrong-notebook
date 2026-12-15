/**
 * M3-Followup 对外视图：只暴露追问状态与对话留痕，绝不携带正确答案/解析。
 * 揭示动作单独走 /reveal 端点，且只有 revealed=true 时才附带答案。
 */
import { promptForRound, type ErrorMode } from '@/lib/tutor/followup';
import type { StoredFollowup } from '@/lib/tutor/followup-store';

export function followupView(state: StoredFollowup) {
  const revealed = state.revealed;
  return {
    id: state.id,
    sessionId: state.sessionId,
    questionId: state.questionId,
    errorMode: state.mode as ErrorMode,
    round: state.round,
    status: state.status,
    revealed,
    turns: state.turns,
    /** 下一轮追问文本；已结束或已揭示时为 null。绝不含答案。 */
    nextPrompt: state.status === 'probing' && !revealed
      ? promptForRound(state.mode, state.round + 1)
      : null,
  };
}

/** 揭示视图：仅在 revealed=true 时由调用方传入答案与解析。 */
export function revealedView(state: StoredFollowup, answer: string, analysis: string | null) {
  return {
    ...followupView(state),
    correctAnswer: answer,
    analysis,
  };
}
