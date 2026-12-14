// @vitest-environment node
/** M3 对话陪练纯逻辑单测：选题模式、不剧透、判分与总结。 */
import { describe, expect, it } from 'vitest';
import {
  judgeAnswer,
  selectQuestionIds,
  summarizeSession,
  toPublicQuestion,
  type TutorSessionState,
} from '@/lib/tutor/tutor-session';
import type { UnifiedQuestionRecord } from '@/lib/unified/repository';

function question(overrides: Partial<UnifiedQuestionRecord> = {}): UnifiedQuestionRecord {
  return {
    id: 'q1',
    legacyIds: null,
    questionType: 'single_choice',
    stem: '1+1=?',
    optionsJson: JSON.stringify({ A: '1', B: '2', C: '3' }),
    answer: 'B',
    analysis: '解析：1+1=2',
    aiAnalysis: null,
    difficultyStars: 2,
    difficultyLevel: 'easy',
    subjectId: null,
    chapter: null,
    knowledgeTagIds: '[]',
    mediaJson: '[]',
    score: null,
    source: 'test',
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

describe('selectQuestionIds', () => {
  const candidates = [
    { id: 'q1', wrong: false },
    { id: 'q2', wrong: true },
    { id: 'q3', wrong: false },
    { id: 'q4', wrong: true },
  ];

  it('sequential 按原顺序取前 N 题', () => {
    expect(selectQuestionIds(candidates, { mode: 'sequential', count: 2 })).toEqual(['q1', 'q2']);
  });

  it('wrong 只取错题；无错题抛错', () => {
    expect(selectQuestionIds(candidates, { mode: 'wrong', count: 5 })).toEqual(['q2', 'q4']);
    expect(() => selectQuestionIds([{ id: 'x', wrong: false }], { mode: 'wrong', count: 1 })).toThrow(/没有可用错题/);
  });

  it('random/mock 可注入 rand 得到可复现顺序', () => {
    expect(selectQuestionIds(candidates, { mode: 'random', count: 2, rand: () => 0 })).toEqual(['q2', 'q3']);
    expect(selectQuestionIds(candidates, { mode: 'mock', count: 2, rand: () => 0.99 })).toEqual(['q1', 'q2']);
    expect(selectQuestionIds(candidates, { mode: 'mock', count: 2, rand: () => 0.5 })).toEqual(['q1', 'q4']);
  });

  it('非法参数抛错', () => {
    expect(() => selectQuestionIds(candidates, { mode: 'bad' as never, count: 1 })).toThrow(/未知练习模式/);
    expect(() => selectQuestionIds(candidates, { mode: 'random', count: 0 })).toThrow(/正整数/);
  });
});

describe('toPublicQuestion（不剧透）', () => {
  it('只返回题干/选项/类型/难度/图片提示，不含答案与解析', () => {
    const pub = toPublicQuestion(question());
    expect(pub).toEqual({
      id: 'q1',
      type: 'single_choice',
      stem: '1+1=?',
      options: ['A. 1', 'B. 2', 'C. 3'],
      difficulty: 'easy',
      mediaHint: false,
    });
    expect(JSON.stringify(pub)).not.toContain('1+1=2');
    expect(JSON.stringify(pub)).not.toContain('"answer"');
    expect(JSON.stringify(pub)).not.toContain('analysis');
  });
});

describe('judgeAnswer', () => {
  it('单选/多选/判断/填空按统一规则判分', () => {
    expect(judgeAnswer(question(), 'b').isCorrect).toBe(true);
    expect(judgeAnswer(question({ questionType: 'multi_choice', answer: 'A,C' }), 'C、A').isCorrect).toBe(true);
    expect(judgeAnswer(question({ questionType: 'true_false', answer: 'True' }), '正确').isCorrect).toBe(true);
    expect(judgeAnswer(question({ questionType: 'fill_blank', answer: ' 北京 ' }), '北京').isCorrect).toBe(true);
    expect(judgeAnswer(question(), 'A').isCorrect).toBe(false);
  });

  it('主观题默认待自评，可传 selfCorrect 覆盖', () => {
    const subjective = question({ questionType: 'solution', answer: '略', analysis: '看解析' });
    expect(judgeAnswer(subjective, '任意').isCorrect).toBeNull();
    expect(judgeAnswer(subjective, '任意', true).isCorrect).toBe(true);
    expect(judgeAnswer(subjective, '任意', false).isCorrect).toBe(false);
  });
});

describe('summarizeSession', () => {
  it('对/错/待自评分别计数', () => {
    const session: TutorSessionState = {
      id: 's1', userId: 'u1', bankId: null, mode: 'sequential',
      questionIds: ['q1', 'q2', 'q3'], index: 2,
      answers: {
        q1: { answer: 'B', isCorrect: true, correctAnswer: 'B', analysis: null, selfCorrect: null, at: '2026-01-01T00:00:00.000Z' },
        q2: { answer: 'A', isCorrect: false, correctAnswer: 'B', analysis: null, selfCorrect: null, at: '2026-01-01T00:00:01.000Z' },
      },
      status: 'finished',
      startedAt: new Date('2026-01-01T00:00:00.000Z'),
      finishedAt: new Date('2026-01-01T00:00:10.000Z'),
    };
    expect(summarizeSession(session)).toEqual({
      total: 3, answered: 2, correct: 1, wrong: 1, pending: 0, durationSec: 10,
    });
  });
});
