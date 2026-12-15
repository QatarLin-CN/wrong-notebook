import { describe, expect, it } from 'vitest';
import { getSocraticPrompts, promptGroup } from '@/lib/tutor/tutor-prompts';

describe('tutor-prompts（不剧透苏格拉底提示）', () => {
    it('题型分组覆盖所有 WrongNotebook 题型与别名', () => {
        expect(promptGroup('single_choice')).toBe('choice');
        expect(promptGroup('multi_choice')).toBe('choice');
        expect(promptGroup('multiple_choice')).toBe('choice');
        expect(promptGroup('true_false')).toBe('judge');
        expect(promptGroup('fill_blank')).toBe('fill');
        expect(promptGroup('cloze')).toBe('fill');
        expect(promptGroup('calculation')).toBe('calc');
        expect(promptGroup('solution')).toBe('calc');
        expect(promptGroup('short_answer')).toBe('calc');
        expect(promptGroup('reading')).toBe('subjective');
        expect(promptGroup('writing')).toBe('subjective');
        expect(promptGroup('other')).toBe('general');
        expect(promptGroup('custom_1')).toBe('general');
    });

    it('每种分组都给出非空且可逐条展开的引导问题', () => {
        for (const type of ['single_choice', 'true_false', 'fill_blank', 'calculation', 'reading', 'other']) {
            const prompts = getSocraticPrompts(type);
            expect(prompts.length).toBeGreaterThanOrEqual(3);
            expect(prompts.every((p) => p.trim().length > 0)).toBe(true);
        }
    });

    it('提示不包含答案或解析内容（签名不接收答案，从结构上杜绝剧透）', () => {
        const all = ['single_choice', 'true_false', 'fill_blank', 'calculation', 'reading', 'other']
            .flatMap((type) => getSocraticPrompts(type));
        // 引导问题只描述思考方法，不出现「正确答案/答案是/解析」等揭示性措辞
        for (const p of all) {
            expect(p).not.toMatch(/正确答案|答案是|参考答案|解析[：:]/);
        }
    });

    it('返回副本：调用方修改不会污染后续调用', () => {
        const first = getSocraticPrompts('single_choice');
        first[0] = '被改写';
        expect(getSocraticPrompts('single_choice')[0]).not.toBe('被改写');
    });
});
