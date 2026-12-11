/**
 * M4 接库层（地基闭合链条 G-C / U-03 闭合）
 *
 * 设计纪律：
 * 1) 不改动 exam-publication.ts / exam-submission.ts 的算法——它们已通过 M4 43/43 定向单测，
 *    是 G5 接受的"逻辑模块级"交付；本层只是把它们接入真实 Prisma/SQLite。
 * 2) 算法需要的外部状态（已有 code、已有提交）从仓储读出后注入，保持原模块的零依赖契约。
 * 3) candidateKey 生产环境由 repository.persistSubmission 加盐，不明文存学号。
 *
 * 依据：M4-design.md 第 2 节"不重复造轮子，M4 是接真实存储 + 作答页，不是重写算法"。
 */
import type { PrismaClient } from '@prisma/client';
import {
  createExamPublication,
  type ExamPublication,
  type ExamPublicationInput,
  type ExamPublicationOptions,
} from '@/lib/exam/exam-publication';
import {
  submitExam,
  ExamError,
  type ExamSubmissionInput,
  type ExamSubmissionOptions,
  type ExamSubmissionRecord,
} from '@/lib/exam/exam-submission';
import {
  loadPublication,
  loadSubmissionsForPublication,
  persistPublication,
  persistSubmission,
  hashCandidateKey,
} from '@/lib/unified/repository';

/** 发布考试：从仓储读已有 code 注入唯一校验 → 调已验证算法 → 落库。 */
export async function publishExamWithPersistence(
  db: PrismaClient,
  input: ExamPublicationInput,
  options: Omit<ExamPublicationOptions, 'existingCodes'> = {},
): Promise<ExamPublication> {
  const codes = await db.examPublication.findMany({ select: { code: true } });
  const pub = createExamPublication(input, {
    ...options,
    existingCodes: codes.map((r: { code: string }) => r.code),
  });
  await persistPublication(db, pub);
  return pub;
}

/** 从仓储读取发布记录，转换为 M4 算法期望的 ExamPublication（时间戳 number / IP 数组）。 */
export async function getPublicationForSubmission(
  db: PrismaClient,
  code: string,
): Promise<ExamPublication | null> {
  const row = await loadPublication(db, code);
  if (!row) return null;
  return {
    id: row.id,
    paperId: row.paperId,
    code: row.code,
    adminToken: row.adminToken,
    startAt: row.startAt.getTime(),
    endAt: row.endAt.getTime(),
    durationMinutes: row.durationMinutes,
    requireIdentity: row.requireIdentity,
    allowIpRanges: JSON.parse(row.allowIpRanges ?? '[]') as string[],
    shuffleQuestions: row.shuffleQuestions,
    createdAt: row.createdAt.toISOString(),
  };
}

/** 提交作答：从仓储读已有提交注入幂等校验 → 调已验证算法 → 落库。 */
export async function submitExamWithPersistence(
  db: PrismaClient,
  publication: ExamPublication,
  submission: ExamSubmissionInput,
  options: Omit<ExamSubmissionOptions, 'existing'> = {},
): Promise<ExamSubmissionRecord> {
  // D3 红线：candidateKey 加盐后才进入算法与落库，明文学号不落库。
  // 先校验明文非空——空串加盐后也会产生哈希，若在加盐后校验会绕过"身份缺失"拦截。
  if (publication.requireIdentity && !String(submission.candidateKey ?? '').trim()) {
    throw new ExamError('缺少考生身份绑定');
  }
  // 幂等比较沿用加盐后的键，与库内存储同口径，避免"库内加盐/提交明文"导致幂等失效。
  const saltedKey = hashCandidateKey(submission.candidateKey);
  const existing = await loadSubmissionsForPublication(db, publication.id);
  const normalizedSubmission: ExamSubmissionInput = { ...submission, candidateKey: saltedKey };
  const record = submitExam(publication, normalizedSubmission, {
    ...options,
    existing: existing.map((s: { publicationId: string; candidateKey: string }) => ({
      publicationId: s.publicationId,
      candidateKey: s.candidateKey,
    })),
  });
  await persistSubmission(db, record);
  return record;
}

/** 查询某场考试的全部提交（成绩回收数据源）。 */
export async function listSubmissions(db: PrismaClient, publicationId: string) {
  return loadSubmissionsForPublication(db, publicationId);
}

export { hashCandidateKey };
