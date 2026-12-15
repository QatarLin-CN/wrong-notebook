/**
 * M3 对话陪练：苏格拉底式提示模板（客户端安全）。
 *
 * 纪律：
 * 1) 纯函数、零依赖——不 import 任何服务端模块（Prisma / repository），
 *    作答页可直接引用；提示只给思考方向，绝不包含答案或解析。
 * 2) 题型分组与 repository.WRONG_NOTEBOOK_TYPES 对齐，未知题型走通用提示。
 *
 * 注意：这里刻意不接收 question 的 answer/analysis 参数，从签名上杜绝剧透。
 */

const MULTIPLE_CHOICE = new Set(['single_choice', 'multiple_choice', 'multi_choice']);
const TRUE_FALSE = new Set(['true_false']);
const FILL = new Set(['fill_blank', 'cloze']);
const CALCULATION = new Set(['calculation', 'solution']);
const SUBJECTIVE = new Set(['reading', 'writing']);

/** 把题库原始题型（含 exameow 别名 / custom_N）归入提示分组。 */
export function promptGroup(type: string): 'choice' | 'judge' | 'fill' | 'calc' | 'subjective' | 'general' {
    const t = type === 'multi_choice' ? 'multiple_choice' : type === 'short_answer' ? 'solution' : type;
    if (MULTIPLE_CHOICE.has(t)) return 'choice';
    if (TRUE_FALSE.has(t)) return 'judge';
    if (FILL.has(t)) return 'fill';
    if (CALCULATION.has(t)) return 'calc';
    if (SUBJECTIVE.has(t)) return 'subjective';
    return 'general';
}

const PROMPTS: Record<ReturnType<typeof promptGroup>, string[]> = {
    choice: [
        '先别急着选：题干里的关键词是哪几个？把你认为是线索的词圈出来。',
        '逐个看选项，有没有哪个选项一读就能排除？说说为什么。',
        '剩下的选项之间，差别到底在哪一点？用一句话讲清楚你的判断依据。',
    ],
    judge: [
        '这句话里有没有「一定」「都」「只有」这类绝对化的词？',
        '你能举出一个反例，让这句话不成立吗？',
        '如果把它改成正确的说法，你会怎么改？',
    ],
    fill: [
        '这个空需要的是定义、公式，还是某个具体数值？先判断它考什么。',
        '回看题目给的已知条件，哪一个和这个空直接相关？',
        '如果记不清，先用你确定的部分把思路写下来，再补上缺口。',
    ],
    calc: [
        '把「已知」和「要求」分两列写下来，别急着算。',
        '它们之间要用哪个公式或关系连接？为什么是这个？',
        '算完后用单位或数量级快速检查一遍，结果合理吗？',
    ],
    subjective: [
        '先列一个回答提纲：你准备讲哪几点，先后顺序是什么？',
        '题目要求的是「说明」「比较」还是「评价」？你的每一点都扣题吗？',
        '有没有具体例子或原文依据能支撑你的观点？',
    ],
    general: [
        '先用你自己的话复述一下这道题在问什么。',
        '你确定的是哪一部分？不确定的又是哪一部分？',
        '如果把这道题讲给同学听，你的第一步会怎么讲？',
    ],
};

/** 按题型给出一组不剧透的引导问题；可逐条展开，像陪练对话一样推进。 */
export function getSocraticPrompts(type: string): string[] {
    return [...PROMPTS[promptGroup(type)]];
}
