import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toUnifiedQuestion, fromUnifiedQuestion, normalizeType, normalizeAnswer,
  aggregateWrongStat, createExamPublication, submitExam, ExamError,
  migrateMedia, bankKey, difficultyToStars, starsToDifficulty,
} from '../src/adapter.mjs';

const baseQuestions = [
  { id: 'q1', type: 'single_choice', stem: '1+1=?', options: ['1', '2', '3'], answer: 'B', analysis: '基础加法', difficulty: 'easy' },
  { id: 'q2', type: 'multi_choice', stem: '哪些是偶数?', options: ['1', '2', '4'], answer: 'A,B', analysis: '', difficulty: 'medium' },
  { id: 'q3', type: 'true_false', stem: '地球是圆的', options: [], answer: 'True', analysis: '', difficulty: 'easy' },
  { id: 'q4', type: 'fill_blank', stem: '水的化学式', options: [], answer: 'H2O', analysis: '', difficulty: 'medium' },
  { id: 'q5', type: 'short_answer', stem: '简述光合作用', options: [], answer: '将光能转化为化学能', aiAnalysis: 'AI 讲解', difficulty: 'hard' },
];

test('用例1 题干/答案/题型/选项往返（exameow 5 种题型）', () => {
  for (const q of baseQuestions) {
    const unified = toUnifiedQuestion(q);
    const back = fromUnifiedQuestion(unified);
    assert.equal(back.stem, q.stem, `题干不一致: ${q.id}`);
    assert.equal(back.type, q.type, `题型不一致: ${q.id}`);
    assert.deepEqual(back.options, q.options, `选项不一致: ${q.id}`);
    assert.equal(back.answer, q.answer, `答案不一致: ${q.id}`);
  }
  assert.equal(normalizeType('multi_choice'), 'multiple_choice');
  assert.equal(normalizeType('short_answer'), 'solution');
  assert.equal(normalizeAnswer('multi_choice', ' b，a '), 'A,B');
  assert.equal(difficultyToStars('hard'), 4);
  assert.equal(starsToDifficulty(5), 'hard');
});

test('用例2 错题统计一致性：默认保留基座行为 / 可选开启自动移出', () => {
  const records = [
    { bankId: 'b1', questionId: 'q1', result: 'wrong', at: 1 },
    { bankId: 'b1', questionId: 'q1', result: 'wrong', at: 2 },
    { bankId: 'b1', questionId: 'q1', result: 'wrong', at: 3 },
    { bankId: 'b1', questionId: 'q1', result: 'correct', at: 4 },
    { bankId: 'b1', questionId: 'q1', result: 'correct', at: 5 },
    { bankId: 'b2', questionId: 'q1', result: 'wrong', at: 6 }, // 另一题库，必须隔离
  ];
  const s2 = aggregateWrongStat(records, { bankId: 'b1', questionId: 'q1' });
  assert.equal(s2.wrongCount, 3);
  assert.equal(s2.consecutiveCorrect, 2);
  assert.equal(s2.retired, false);
  assert.equal(aggregateWrongStat(records, { bankId: 'b2', questionId: 'q1' }).wrongCount, 1);

  const withFourthCorrect = [...records, { bankId: 'b1', questionId: 'q1', result: 'correct', at: 7 }];
  assert.equal(
    aggregateWrongStat(withFourthCorrect, { bankId: 'b1', questionId: 'q1' }).retired,
    false,
    '默认关闭时不得改变基座行为',
  );
  assert.equal(
    aggregateWrongStat(withFourthCorrect, { bankId: 'b1', questionId: 'q1', autoRetire: true }).retired,
    true,
    '开启开关后应复现 exameow 连续答对 3 次移出',
  );
});

test('用例3 在线考试闭环与防作弊（乱序判分、幂等、时间窗、身份、IP、留痕）', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const pub = createExamPublication({
    paperId: 'p1', code: 'EXAM2026', adminToken: 'adm-secret',
    startAt: new Date(now - 60_000).toISOString(),
    endAt: new Date(now + 3_600_000).toISOString(),
    durationMinutes: 30, allowIpRanges: ['10.0.'], shuffleQuestions: true,
  });
  const answerKey = { q1: 'A', q2: 'B' };
  const typeMap = { q1: 'single_choice', q2: 'single_choice' };
  const base = {
    publicationId: pub.id, candidateKey: 'S001', name: '张三',
    ip: '10.0.0.5', userAgent: 'test-agent', focusLossCount: 2,
    startedAt: now - 10_000,
    events: [{ t: now - 5_000, type: 'blur' }],
  };
  // 乱序提交：对象键顺序反转，判分按 questionId，不依赖呈现顺序
  const result = submitExam(pub, { ...base, answerKey, answersJson: { q2: 'B', q1: 'A' } }, { now, typeMap });
  assert.equal(result.score, 2);
  assert.equal(result.totalScore, 2);
  assert.equal(result.pendingCount, 0);
  assert.equal(result.focusLossCount, 2);
  assert.match(result.ip, /^10\.0\./);
  assert.equal(result.timeout, false);
  assert.deepEqual(result.detail.map((d) => d.result), ['correct', 'correct']);

  assert.throws(
    () => submitExam(pub, { ...base, answerKey, answersJson: {} }, { now, typeMap, existing: [result] }),
    (e) => e instanceof ExamError && /重复提交/.test(e.message),
  );
  assert.throws(
    () => submitExam(pub, { ...base, candidateKey: '', answerKey, answersJson: {} }, { now, typeMap }),
    (e) => e instanceof ExamError && /身份/.test(e.message),
  );
  assert.throws(
    () => submitExam(pub, { ...base, ip: '192.168.1.1', answerKey, answersJson: {} }, { now, typeMap }),
    (e) => e instanceof ExamError && /白名单/.test(e.message),
  );
  assert.throws(
    () => submitExam(pub, { ...base, answerKey, answersJson: {} }, { now: now + 7_200_000, typeMap }),
    (e) => e instanceof ExamError && /时间窗/.test(e.message),
  );
  const timeoutResult = submitExam(
    pub,
    { ...base, candidateKey: 'S002', answerKey, answersJson: { q1: 'A' }, startedAt: now - 2_000_000 },
    { now, typeMap },
  );
  assert.equal(timeoutResult.pendingCount, 1);
  assert.equal(timeoutResult.timeout, true);
});

test('用例4 图片迁移：题干级与选项级配图转文件引用', () => {
  const stored = new Map();
  const store = {
    put(key, data) {
      const ref = `file://media/${key}`;
      stored.set(ref, data);
      return ref;
    },
  };
  const media = [
    { id: 'm1', target: 'stem', blobKey: 'sha256-aaa', data: 'PNG-A' },
    { id: 'm2', target: 'option', optionIndex: 2, blobKey: 'sha256-bbb', data: 'PNG-B' },
  ];
  const refs = migrateMedia(JSON.stringify(media), store);
  assert.equal(refs.length, 2);
  assert.equal(refs[0].target, 'stem');
  assert.equal(refs[1].optionIndex, 2);
  assert.ok(refs.every((r) => stored.has(r.fileRef)), '所有媒体引用必须可解析');
});

test('用例5 题库命名隔离：同名用户题库与共享题库不冲突', () => {
  const practice = bankKey('practice', '初中数学');
  const shared = bankKey('shared', '初中数学');
  assert.notEqual(practice, shared);
  assert.equal(practice, 'practice:初中数学');
  assert.equal(shared, 'shared:初中数学');
  assert.throws(() => bankKey('other', 'x'), RangeError);
});
