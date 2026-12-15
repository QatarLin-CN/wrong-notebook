import { describe, it, expect } from 'vitest';
import {
  ERROR_MODES, MAX_FOLLOWUP_ROUNDS,
  classifyError, followupChain, promptForRound,
  startFollowup, advanceFollowup, revealFollowup, isSpoilerFree,
  type FollowupQuestion,
} from '@/lib/tutor/followup';

const q = (over: Partial<FollowupQuestion> = {}): FollowupQuestion => ({
  type: 'calculation', stem: '计算：3 + 4 = ?', answer: '7', ...over,
});

describe('M3-Followup 错误模式分类', () => {
  it('比大小符号题 → compare_sign', () => {
    expect(classifyError(q({ stem: '在○里填上 > < 或 =：2+8 ○ 9' }), '<')).toBe('compare_sign');
  });
  it('相邻数/规律题 → number_sense', () => {
    expect(classifyError(q({ stem: '与9相邻的两个数是几？' }), '7')).toBe('number_sense');
  });
  it('看图列式应用题 → word_problem', () => {
    expect(classifyError(q({ stem: '一共有几只小鸟，飞走了3只，还剩多少只？' }), '2')).toBe('word_problem');
  });
  it('连加连减 → chain_ops', () => {
    expect(classifyError(q({ stem: '连加：6 + 1 + 2 = ?' }), '8')).toBe('chain_ops');
  });
  it('含10的减法 → borrow_sub', () => {
    expect(classifyError(q({ stem: '10 - 3 = ?' }), '6')).toBe('borrow_sub');
  });
  it('凑十加法 → carry_add', () => {
    expect(classifyError(q({ stem: '9 + 5 = ?' }), '13')).toBe('carry_add');
  });
  it('未知题型 → generic 兜底', () => {
    expect(classifyError(q({ stem: '说说你的想法', answer: '略' }), 'x')).toBe('generic');
  });
  it('分类结果始终在合法枚举内', () => {
    for (const stem of ['1+1=?', '10-2=?', '比大小', '一共多少', '相邻数', '连加', '其他']) {
      expect(ERROR_MODES).toContain(classifyError(q({ stem }), 'x'));
    }
  });
});

describe('M3-Followup 追问链不剧透', () => {
  it('每种模式恰好 3 条追问', () => {
    for (const mode of ERROR_MODES) expect(followupChain(mode)).toHaveLength(MAX_FOLLOWUP_ROUNDS);
  });
  it('追问文本不含正确答案', () => {
    const cases: Array<[FollowupQuestion, string]> = [
      [q({ stem: '10 - 3 = ?', answer: '7' }), '6'],
      [q({ stem: '9 + 5 = ?', answer: '14' }), '13'],
      [q({ stem: '在○填符号：2+8 ○ 9', answer: '>' }), '<'],
    ];
    for (const [question, wrong] of cases) {
      const mode = classifyError(question, wrong);
      for (const prompt of followupChain(mode)) {
        expect(isSpoilerFree(prompt, question.answer)).toBe(true);
      }
    }
  });
  it('越界轮次返回 null', () => {
    expect(promptForRound('carry_add', 0)).toBeNull();
    expect(promptForRound('carry_add', 4)).toBeNull();
  });
});

describe('M3-Followup 状态机', () => {
  it('错误开局：probing，round=0，无答案字段', () => {
    const s = startFollowup('q1', q({ stem: '10 - 3 = ?' }), '6');
    expect(s.status).toBe('probing');
    expect(s.round).toBe(0);
    expect(s.mode).toBe('borrow_sub');
    expect(JSON.stringify(s)).not.toContain('correctAnswer');
  });

  it('未答对逐轮推进，3 轮后 exhausted 并停止追问', () => {
    let { state, nextPrompt } = advanceFollowup(
      startFollowup('q1', q({ stem: '10 - 3 = ?' }), '6'), '我再想想', null,
    );
    expect(state.round).toBe(1);
    expect(state.status).toBe('probing');
    expect(nextPrompt).not.toBeNull();

    ({ state, nextPrompt } = advanceFollowup(state, '还是不对', null));
    expect(state.round).toBe(2);
    expect(nextPrompt).not.toBeNull();

    ({ state, nextPrompt } = advanceFollowup(state, '不会了', null));
    expect(state.round).toBe(3);
    expect(state.status).toBe('exhausted');
    expect(nextPrompt).toBeNull();
    expect(state.turns).toHaveLength(3);
  });

  it('中途答对 → resolved，立即停止', () => {
    const { state, nextPrompt } = advanceFollowup(
      startFollowup('q1', q({ stem: '9 + 5 = ?' }), '13'), '我知道了，是14', true,
    );
    expect(state.status).toBe('resolved');
    expect(nextPrompt).toBeNull();
  });

  it('空回应被拒绝', () => {
    expect(() => advanceFollowup(startFollowup('q1', q(), 'x'), '   ', null)).toThrow(RangeError);
  });

  it('主动揭示 → revealed；已 resolved 不再改动', () => {
    const probing = startFollowup('q1', q(), 'x');
    expect(revealFollowup(probing).status).toBe('revealed');
    const resolved = advanceFollowup(probing, '答对了', true).state;
    expect(revealFollowup(resolved).status).toBe('resolved');
  });

  it('结束后不可再推进', () => {
    const done = revealFollowup(startFollowup('q1', q(), 'x'));
    const out = advanceFollowup(done, '再试', null);
    expect(out.state).toBe(done);
    expect(out.nextPrompt).toBeNull();
  });
});
