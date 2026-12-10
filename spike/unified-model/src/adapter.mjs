/**
 * M1 适配层原型：exameow ↔ UnifiedQuestion / wrong-notebook 字段与语义映射。
 * 零依赖实现，便于在受限网络环境下独立完成 M2 运行级验证。
 * 判定依据见《教学全流程工具自研实施规划-审核稿-v1.md》第三章。
 */

export const EXAMEOW_TYPES = ['single_choice', 'multi_choice', 'true_false', 'fill_blank', 'short_answer'];
export const WRONG_NOTEBOOK_TYPES = [
  'single_choice', 'multiple_choice', 'true_false', 'fill_blank',
  'calculation', 'solution', 'reading', 'cloze', 'writing', 'other',
];

const TYPE_TO_WN = { multi_choice: 'multiple_choice', short_answer: 'solution' };
const TYPE_TO_EX = { multiple_choice: 'multi_choice', solution: 'short_answer' };

export function normalizeType(type) {
  if (typeof type !== 'string' || type.length === 0) throw new TypeError('题型必须是非空字符串');
  const mapped = TYPE_TO_WN[type] ?? type;
  const isCustom = /^custom_\d+$/.test(mapped);
  if (!WRONG_NOTEBOOK_TYPES.includes(mapped) && !isCustom) {
    throw new RangeError(`未知道的题型: ${type}`);
  }
  return mapped;
}

export function denormalizeType(type, legacyExameowType) {
  if (EXAMEOW_TYPES.includes(legacyExameowType)) return legacyExameowType;
  if (EXAMEOW_TYPES.includes(type)) return type;
  if (TYPE_TO_EX[type]) return TYPE_TO_EX[type];
  throw new RangeError(`无法还原为 exameow 题型: ${type}`);
}

export function difficultyToStars(level) {
  return { easy: 2, medium: 3, hard: 4, harder: 5 }[level] ?? null;
}

export function starsToDifficulty(stars) {
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new RangeError('星级须为 1~5 整数');
  if (stars <= 2) return 'easy';
  if (stars === 3) return 'medium';
  return 'hard'; // 4/5 星均归为 hard（harder 为有损折叠）
}

export function normalizeAnswer(type, answer) {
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

/** exameow Question → UnifiedQuestion（草案 3.5 的可执行化） */
export function toUnifiedQuestion(q, { idPrefix = 'u' } = {}) {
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
    difficultyStars: difficultyToStars(q.difficulty),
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

/** UnifiedQuestion → exameow Question（利用 legacyIds 保留原题型，保证往返一致） */
export function fromUnifiedQuestion(u) {
  const legacy = JSON.parse(u.legacyIds ?? '{}');
  const originalType = legacy.exameow?.type;
  const type = denormalizeType(u.questionType, originalType);
  const options = u.optionsJson ? Object.values(JSON.parse(u.optionsJson)) : [];
  return {
    id: legacy.exameow?.id ?? u.id,
    type,
    stem: u.stem,
    options,
    answer: u.answer,
    analysis: u.analysis ?? '',
    aiAnalysis: u.aiAnalysis ?? undefined,
    difficulty: u.difficultyLevel ?? starsToDifficulty(u.difficultyStars),
    score: u.score ?? undefined,
    chapter: u.chapter ?? undefined,
    subject: u.subjectId ?? undefined,
    media: JSON.parse(u.mediaJson ?? '[]'),
  };
}

/**
 * 按 (bankId, questionId) 聚合错题统计。
 * autoRetire=false 保留 wrong-notebook 基座行为；true 复现 exameow 连续答对 3 次移出。
 */
export function aggregateWrongStat(records, { bankId, questionId, autoRetire = false, retireThreshold = 3 } = {}) {
  const scoped = records
    .filter((r) => r.bankId === bankId && r.questionId === questionId)
    .sort((a, b) => a.at - b.at);
  let wrongCount = 0;
  let consecutiveCorrect = 0;
  let lastWrongAt = null;
  for (const r of scoped) {
    if (r.result === 'wrong') {
      wrongCount += 1;
      consecutiveCorrect = 0;
      lastWrongAt = new Date(r.at).toISOString();
    } else if (r.result === 'correct') {
      consecutiveCorrect += 1;
    }
  }
  return {
    bankId,
    questionId,
    wrongCount,
    consecutiveCorrect,
    lastWrongAt,
    retired: autoRetire && consecutiveCorrect >= retireThreshold,
  };
}

/** 在线考试发布：含 D3 防作弊准入/过程字段 */
export function createExamPublication({
  paperId, code, adminToken, startAt, endAt, durationMinutes,
  requireIdentity = true, allowIpRanges = [], shuffleQuestions = true,
}) {
  if (!paperId || !code || !adminToken) throw new TypeError('paperId/code/adminToken 必填');
  const start = new Date(startAt).getTime();
  const end = new Date(endAt).getTime();
  if (!(end > start)) throw new RangeError('endAt 必须晚于 startAt');
  return {
    id: `pub_${code}`, paperId, code, adminToken,
    startAt: start, endAt: end, durationMinutes,
    requireIdentity, allowIpRanges, shuffleQuestions,
    createdAt: new Date().toISOString(),
  };
}

export class ExamError extends Error {}

/** 在线作答提交：校验时间窗/身份/IP/幂等，按题目 ID 判分（乱序不影响），记录防作弊留痕 */
export function submitExam(publication, submission, { now = Date.now(), typeMap = {}, existing = [] } = {}) {
  if (now < publication.startAt || now > publication.endAt) throw new ExamError('不在考试时间窗内');
  if (publication.requireIdentity && !submission.candidateKey) throw new ExamError('缺少考生身份绑定');
  if (
    existing.some((s) => s.publicationId === publication.id && s.candidateKey === submission.candidateKey)
  ) throw new ExamError('重复提交（幂等拒绝）');
  if (publication.allowIpRanges.length > 0 && !publication.allowIpRanges.some((p) => String(submission.ip ?? '').startsWith(p))) {
    throw new ExamError('IP 不在白名单内');
  }

  const answers = submission.answersJson ?? {};
  let correctCount = 0;
  let pendingCount = 0;
  const detail = [];
  for (const [questionId, key] of Object.entries(submission.answerKey ?? {})) {
    const given = answers[questionId];
    if (given === undefined || given === null || String(given).trim() === '') {
      pendingCount += 1;
      detail.push({ questionId, result: 'not_attempted' });
      continue;
    }
    const type = typeMap[questionId] ?? 'solution';
    const ok = normalizeAnswer(type, given) === normalizeAnswer(type, key);
    if (ok) correctCount += 1;
    detail.push({ questionId, result: ok ? 'correct' : 'wrong' });
  }
  const durationSec = Math.max(0, Math.floor((now - (submission.startedAt ?? now)) / 1000));
  const timeout = durationSec > publication.durationMinutes * 60;
  return {
    id: `sub_${publication.code}_${submission.candidateKey}`,
    publicationId: publication.id,
    name: submission.name ?? submission.candidateKey,
    candidateKey: submission.candidateKey,
    answersJson: JSON.stringify(answers),
    score: correctCount,
    totalScore: Object.keys(submission.answerKey ?? {}).length,
    correctCount,
    pendingCount,
    durationSec,
    timeout,
    ip: submission.ip ?? null,
    userAgent: submission.userAgent ?? null,
    focusLossCount: submission.focusLossCount ?? 0,
    eventJson: JSON.stringify(submission.events ?? []),
    detail,
    submittedAt: new Date(now).toISOString(),
  };
}

/** IndexedDB 媒体迁移：以注入的 store.put 转存为文件引用 */
export function migrateMedia(mediaJson, store) {
  const list = typeof mediaJson === 'string' ? JSON.parse(mediaJson) : (mediaJson ?? []);
  return list.map((m) => {
    const ref = store.put(m.blobKey, m.data);
    return { id: m.id, target: m.target, optionIndex: m.optionIndex ?? null, fileRef: ref };
  });
}

/** 题库命名隔离：用户自建题库与共享真题库使用不同命名空间 */
export function bankKey(kind, name) {
  if (!['practice', 'shared'].includes(kind)) throw new RangeError('kind 仅允许 practice/shared');
  return `${kind}:${name}`;
}
