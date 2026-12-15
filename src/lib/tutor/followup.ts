/**
 * M3-Followup 多轮追问对话核心（规则驱动，不剧透）
 *
 * 设计纪律：
 * 1) 学生首次答错后进入追问链；追问阶段只给思考方向，绝不含正确答案或解析。
 * 2) 错误模式分类基于「题型 + 题干数值关系 + 关键词」，纯函数、可复现、无需外部 AI。
 *    正确答案仅在分类函数内部用于判断数值关系，绝不写入追问文本或对外响应。
 * 3) 状态机：probing(round 1~3) → 答对/主动揭示/轮次用尽 → revealed。
 * 4) 知识底座见 artifacts/17-real-samples-analysis.md（7 页真实一年级数学批改样张）。
 *
 * 隐私：不接收、不保存学生姓名等个人信息；错误模式为匿名题型特征。
 */
import { normalizeAnswer, normalizeType } from '@/lib/unified/repository';

/** 错误模式（与 artifacts/17 映射表一致） */
export const ERROR_MODES = [
  'carry_add', 'borrow_sub', 'chain_ops', 'compare_sign',
  'word_problem', 'number_sense', 'generic',
] as const;
export type ErrorMode = (typeof ERROR_MODES)[number];

export interface FollowupQuestion {
  type: string;
  stem: string;
  /** 正确答案，仅用于内部数值关系分类；绝不可写入对外响应 */
  answer: string;
}

export interface FollowupTurn {
  round: number;
  /** 本轮追问文本（不含答案） */
  prompt: string;
  /** 学生本轮回应 */
  studentResponse: string;
  /** 学生本轮是否判对（客观题）或自评（主观题）；未判定为 null */
  correct: boolean | null;
}

export type FollowupStatus = 'probing' | 'resolved' | 'revealed' | 'exhausted';

export interface FollowupState {
  questionId: string;
  mode: ErrorMode;
  /** 已执行的追问轮次（0 = 尚未开始，1~3 = 进行中，3 = 已用尽） */
  round: number;
  status: FollowupStatus;
  turns: FollowupTurn[];
}

export const MAX_FOLLOWUP_ROUNDS = 3;

/** 纯文本提取题干中的整数（含负数号忽略），用于数值关系判断。 */
function numbersIn(text: string): number[] {
  const found = String(text ?? '').match(/-?\d+(?:\.\d+)?/g);
  if (!found) return [];
  return found.map((n) => Number(n)).filter((n) => Number.isFinite(n));
}

/** 提取算式中的运算符种类（题干常直接给出 "a + b =" 形式）。 */
function operatorsIn(text: string): string[] {
  const s = String(text ?? '');
  const ops: string[] = [];
  if (/[+＋]/.test(s)) ops.push('+');
  if (/[-−－]/.test(s)) ops.push('-');
  if (/[×x*·]/.test(s)) ops.push('*');
  if (/[÷/]/.test(s)) ops.push('/');
  return ops;
}

/**
 * 错误模式分类：给定题目与学生的错误答案，推断最可能的错因类别。
 * 正确答案只在内部参与数值关系判断（如是否凑十、是否退位），不进入任何输出文本。
 */
export function classifyError(question: FollowupQuestion, studentAnswer: unknown): ErrorMode {
  const type = normalizeType(question.type);
  const stem = String(question.stem ?? '');
  const ops = operatorsIn(stem);
  const nums = numbersIn(stem);
  const student = normalizeAnswer(type, studentAnswer);
  const correct = normalizeAnswer(type, question.answer);

  // 1) 比大小符号（仅认 < > 或明确语义词；算式里的 "=" 不算，否则所有计算题都会被误判）
  if (/[><＞＜]/.test(stem) || /(比大小|填上?[><＞＜]|大于|小于)/.test(stem)) {
    return 'compare_sign';
  }
  // 2) 数的组成 / 规律（含明确指令词）
  if (/(相邻|按顺序|规律|找规律|第几个|从左到右|排第|数的组成|分解)/.test(stem)) {
    return 'number_sense';
  }
  // 3) 应用题 / 看图列式（语义词 + 题干较长）
  if (/(一共|还剩|飞走|又来|原来|现在|拿走|买|共有|多少|几[只个块朵张人]|尤其|一共多少)/.test(stem) && stem.length >= 12) {
    return 'word_problem';
  }
  // 4) 连加连减：两个及以上运算符，或题干明确"连加/连减"
  if (ops.length >= 2 || /(连加|连减|加减混合)/.test(stem)) {
    return 'chain_ops';
  }
  // 5) 退位减法：减法且出现 10 / 被减数个位不够减的情形
  if (ops.includes('-')) {
    if (nums.some((n) => n === 10) || /退位|借位/.test(stem)) return 'borrow_sub';
    const correctNum = Number(correct);
    const studentNum = Number(student);
    if (Number.isFinite(correctNum) && Number.isFinite(studentNum) && studentNum < correctNum) {
      return 'borrow_sub';
    }
    return 'borrow_sub';
  }
  // 6) 进位加法：加法且涉及凑十（含 10 或 8/9 或和为 10）
  if (ops.includes('+')) {
    if (nums.some((n) => n === 10) || /(凑十|进位|一共)/.test(stem)) return 'carry_add';
    if (nums.some((n) => n === 8 || n === 9)) return 'carry_add';
    const correctNum = Number(correct);
    if (Number.isFinite(correctNum) && correctNum >= 10) return 'carry_add';
    return 'carry_add';
  }
  // 7) 兜底
  return 'generic';
}

/**
 * 错误模式 → 不剧透追问链（3 条）。
 * 文本来自 artifacts/17 的映射表；刻意不接收 question.answer，从签名上杜绝剧透。
 */
const CHAINS: Record<ErrorMode, readonly string[]> = {
  carry_add: [
    '先别急着改答案：这道题在凑十吗？哪两个数加起来正好是 10？',
    '把其中一个数拆一拆，能不能先凑成 10，再加剩下的？',
    '你算出的数和 10 比，是多了还是少了？差多少？',
  ],
  borrow_sub: [
    '从 10 里拿走这个数，可以先想 10 分成几和几？',
    '个位不够减的时候，能不能先用 10 去减，再把剩下的加回来？',
    '你写的答案加上减数，能不能回到原来的数？验算一下。',
  ],
  chain_ops: [
    '这题有两个符号，先算哪一步？把它圈出来。',
    '先把前两个数算出结果写在旁边，再和第三个数算。',
    '你是一口气算的还是分步算的？分步再走一遍看看。',
  ],
  compare_sign: [
    '先把符号两边的算式分别算出得数，写在下面。',
    '左边大还是右边大？大数那边的开口应该朝哪边？',
    '记住：开口朝大数，尖尖朝小数。再看一遍你填的符号。',
  ],
  word_problem: [
    '题目问的是「一共」还是「还剩」？把关键词圈出来。',
    '图上告诉你哪两个数？它们是合起来，还是要去掉一个？',
    '应该用加法还是减法？说出理由，再列式。',
  ],
  number_sense: [
    '先把已有的数按顺序读一遍，你发现每次多几（或少几）？',
    '空格前后分别是几？夹在中间的数应该是几？',
    '从左到右是越变越大还是越小？再填一次试试。',
  ],
  generic: [
    '先用你自己的话说说这道题在问什么。',
    '你确定的是哪一步？哪一步最没把握？',
    '如果把解题过程讲给同学听，你的第一步是什么？',
  ],
};

/** 取某个错误模式的完整追问链（副本，避免外部篡改）。 */
export function followupChain(mode: ErrorMode): string[] {
  return [...CHAINS[mode]];
}

/** 取第 round 轮（1-based）的追问；越界返回 null。 */
export function promptForRound(mode: ErrorMode, round: number): string | null {
  if (!Number.isInteger(round) || round < 1 || round > MAX_FOLLOWUP_ROUNDS) return null;
  return CHAINS[mode][round - 1] ?? null;
}

/** 新建追问状态（答错后调用）。 */
export function startFollowup(
  questionId: string,
  question: FollowupQuestion,
  studentAnswer: unknown,
): FollowupState {
  return {
    questionId,
    mode: classifyError(question, studentAnswer),
    round: 0,
    status: 'probing',
    turns: [],
  };
}

/**
 * 推进一轮：记录学生回应与判定，决定下一轮追问或结束。
 * - correct === true：答对，状态 resolved（揭示答案由上层处理）。
 * - correct === null：仅记录回应，进入下一轮。
 * - 轮次用尽：状态 exhausted（上层自动揭示）。
 * 本函数不返回任何答案文本。
 */
export function advanceFollowup(
  state: FollowupState,
  studentResponse: string,
  correct: boolean | null,
): { state: FollowupState; nextPrompt: string | null } {
  if (state.status !== 'probing') {
    return { state, nextPrompt: null };
  }
  const response = String(studentResponse ?? '').trim();
  if (!response) throw new RangeError('学生回应不能为空');

  const round = state.round + 1;
  const prompt = promptForRound(state.mode, round);
  if (!prompt) throw new RangeError('追问轮次越界');

  const turn: FollowupTurn = { round, prompt, studentResponse: response, correct };
  const turns = [...state.turns, turn];
  const status: FollowupStatus = correct === true ? 'resolved'
    : round >= MAX_FOLLOWUP_ROUNDS ? 'exhausted'
    : 'probing';
  const nextPrompt = status === 'probing' ? promptForRound(state.mode, round + 1) : null;
  return {
    state: { ...state, round, status, turns },
    nextPrompt,
  };
}

/** 主动揭示 / 放弃追问：把状态标记为 revealed（答案由上层在揭示响应中提供）。 */
export function revealFollowup(state: FollowupState): FollowupState {
  if (state.status === 'resolved') return state;
  return { ...state, status: 'revealed' };
}

/**
 * 不剧透自检：确认一段文本不含正确答案（用于单测与开发期断言）。
 * 仅作辅助，不参与生产请求路径。
 */
export function isSpoilerFree(text: string, correctAnswer: string): boolean {
  const answer = String(correctAnswer ?? '').trim();
  if (!answer) return true;
  return !String(text ?? '').includes(answer);
}
