"use client";

/**
 * 在线考试作答页（地基闭合链条 G-D-UI）
 * 考生免登录，按 code 取卷并作答；防作弊只做"提高成本 + 留痕"，不作判定（D3）。
 * 答案由服务端判分（提交 API 不接受自带 answerKey）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { ClipboardCheck, Loader2, Send, ShieldCheck } from "lucide-react";
import { apiClient, ApiError } from "@/lib/api-client";
import { getApiErrorMessage } from "@/lib/error-message";
import { toast } from "@/lib/feedback";
import { usePageTitle } from "@/lib/page-title";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface PaperQuestion {
    questionId: string;
    displayOrder: number;
    questionText: string | null;
    questionType: string | null;
    score: number | null;
}
interface PaperView {
    code: string;
    durationMinutes: number;
    requireIdentity: boolean;
    questionCount: number;
    questions: PaperQuestion[];
    layoutMap: Record<string, number>;
}
interface SubmitResult {
    submissionId: string;
    candidateMasked: string;
    score: number;
    totalScore: number;
    correctCount: number;
    pendingCount: number;
    durationSec: number;
    timeout: boolean;
}

const CHOICE_TYPES = new Set(["single_choice", "multiple_choice", "true_false"]);
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

/** 从题干粗略提取选项行；基座试卷题目为文本题干，选项内嵌其中。无法解析时退回文本框。 */
function parseOptions(text: string): string[] {
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    const options: string[] = [];
    for (const line of lines) {
        const m = line.match(/^[（(]?([A-Z])[）).、]\s*(.+)$/);
        if (m) options.push(m[2]);
    }
    return options;
}

export default function ExamTakePage() {
    const params = useParams();
    const code = params.code as string;
    usePageTitle("在线考试", code);

    const [paper, setPaper] = useState<PaperView | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [name, setName] = useState("");
    const [candidateKey, setCandidateKey] = useState("");
    const [answers, setAnswers] = useState<Record<string, string>>({});
    const [submitting, setSubmitting] = useState(false);
    const [result, setResult] = useState<SubmitResult | null>(null);

    const startedAtRef = useRef<number>(Date.now());
    const focusLossRef = useRef<number>(0);
    const eventsRef = useRef<Array<{ type: string; at: number }>>([]);

    const load = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const view = await apiClient.get<PaperView>(`/api/exam-link/${encodeURIComponent(code)}`);
            setPaper(view);
            startedAtRef.current = Date.now();
        } catch (error) {
            const msg = getApiErrorMessage(error) ?? "无法加载试卷";
            setLoadError(error instanceof ApiError && error.status === 400 ? "当前不在考试时间窗内" : msg);
        } finally {
            setLoading(false);
        }
    }, [code]);

    useEffect(() => { load(); }, [load]);

    // 防作弊留痕：只记录切屏/失焦/粘贴事件，随提交上报；不阻断作答、不作作弊判定
    useEffect(() => {
        if (!paper || result) return;
        const onHidden = () => {
            if (document.visibilityState === "hidden") {
                focusLossRef.current += 1;
                eventsRef.current.push({ type: "hidden", at: Date.now() });
            }
        };
        const onBlur = () => {
            focusLossRef.current += 1;
            eventsRef.current.push({ type: "blur", at: Date.now() });
        };
        const onPaste = () => { eventsRef.current.push({ type: "paste", at: Date.now() }); };
        document.addEventListener("visibilitychange", onHidden);
        window.addEventListener("blur", onBlur);
        document.addEventListener("paste", onPaste);
        return () => {
            document.removeEventListener("visibilitychange", onHidden);
            window.removeEventListener("blur", onBlur);
            document.removeEventListener("paste", onPaste);
        };
    }, [paper, result]);

    const setAnswer = (questionId: string, value: string) => {
        setAnswers((prev) => ({ ...prev, [questionId]: value }));
    };

    const toggleMulti = (questionId: string, letter: string) => {
        const current = answers[questionId] ?? "";
        const parts = current.split(",").filter(Boolean);
        const next = parts.includes(letter) ? parts.filter((p) => p !== letter) : [...parts, letter];
        setAnswer(questionId, next.sort().join(","));
    };

    const canSubmit = useMemo(() => {
        if (!paper) return false;
        if (paper.requireIdentity && !candidateKey.trim()) return false;
        const unanswered = paper.questions.filter((q) => !(answers[q.questionId] ?? "").trim());
        return unanswered.length === 0;
    }, [paper, candidateKey, answers]);

    const submitExam = async () => {
        if (!paper || !canSubmit) return;
        setSubmitting(true);
        try {
            const res = await apiClient.post<SubmitResult>(
                `/api/exam-link/${encodeURIComponent(code)}/submit`,
                {
                    name: name.trim() || undefined,
                    candidateKey: candidateKey.trim(),
                    answersJson: answers,
                    startedAt: startedAtRef.current,
                    focusLossCount: focusLossRef.current,
                    events: eventsRef.current,
                },
            );
            setResult(res);
            toast.success("作答已提交");
        } catch (error) {
            toast.error(getApiErrorMessage(error) ?? "提交失败，请重试");
        } finally {
            setSubmitting(false);
        }
    };

    if (loading) {
        return <div className="flex min-h-[60vh] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>;
    }
    if (loadError || !paper) {
        return (
            <div className="mx-auto max-w-xl p-6">
                <Card><CardContent className="pt-6 text-center text-muted-foreground">{loadError ?? "试卷不可用"}</CardContent></Card>
            </div>
        );
    }
    if (result) {
        return (
            <div className="mx-auto max-w-2xl space-y-4 p-6">
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2"><ClipboardCheck className="h-5 w-5" />作答已提交</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <div className="flex items-baseline gap-2">
                            <span className="text-3xl font-semibold">{result.score}</span>
                            <span className="text-muted-foreground">/ {result.totalScore} 分</span>
                        </div>
                        <p className="text-sm text-muted-foreground">
                            答对 {result.correctCount} 题 · 未作答 {result.pendingCount} 题 · 用时 {result.durationSec} 秒
                        </p>
                        <p className="text-xs text-muted-foreground">考生标识：{result.candidateMasked}</p>
                        {result.timeout && <Badge variant="outline">作答超时，已记录供教师复核</Badge>}
                        <p className="text-xs text-muted-foreground">最终成绩以教师复核为准。</p>
                    </CardContent>
                </Card>
            </div>
        );
    }

    return (
        <div className="mx-auto max-w-3xl space-y-4 p-6">
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <ShieldCheck className="h-5 w-5" />
                        在线考试 <span className="font-mono text-sm text-muted-foreground">{paper.code}</span>
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                        共 {paper.questionCount} 题 · 限时 {paper.durationMinutes} 分钟 · 答案提交后由系统判分，教师复核后生效
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                            <Label htmlFor="candidateKey">考生身份 {paper.requireIdentity && <span className="text-destructive">*</span>}</Label>
                            <Input
                                id="candidateKey"
                                value={candidateKey}
                                onChange={(e) => setCandidateKey(e.target.value)}
                                placeholder="学号或准考证号"
                                autoComplete="off"
                            />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="name">姓名（选填）</Label>
                            <Input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="姓名" autoComplete="off" />
                        </div>
                    </div>
                </CardContent>
            </Card>

            {paper.questions.map((q) => {
                const value = answers[q.questionId] ?? "";
                const options = parseOptions(q.questionText ?? "");
                const isChoice = CHOICE_TYPES.has(q.questionType ?? "");
                const isMulti = q.questionType === "multiple_choice";
                return (
                    <Card key={q.questionId}>
                        <CardHeader className="pb-2">
                            <CardTitle className="text-base">
                                第 {q.displayOrder} 题
                                {q.score != null && <span className="ml-2 text-sm font-normal text-muted-foreground">({q.score} 分)</span>}
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            <p className="whitespace-pre-wrap text-sm">{q.questionText}</p>
                            {isChoice && options.length > 0 ? (
                                <div className="flex flex-wrap gap-2">
                                    {options.map((opt, i) => {
                                        const letter = LETTERS[i] ?? String(i + 1);
                                        const active = isMulti ? value.split(",").includes(letter) : value === letter;
                                        return (
                                            <Button
                                                key={letter}
                                                type="button"
                                                variant={active ? "default" : "outline"}
                                                size="sm"
                                                onClick={() => (isMulti ? toggleMulti(q.questionId, letter) : setAnswer(q.questionId, letter))}
                                            >
                                                {letter}. {opt}
                                            </Button>
                                        );
                                    })}
                                </div>
                            ) : q.questionType === "true_false" ? (
                                <div className="flex gap-2">
                                    <Button type="button" variant={value === "True" ? "default" : "outline"} size="sm" onClick={() => setAnswer(q.questionId, "True")}>正确</Button>
                                    <Button type="button" variant={value === "False" ? "default" : "outline"} size="sm" onClick={() => setAnswer(q.questionId, "False")}>错误</Button>
                                </div>
                            ) : (
                                <Textarea
                                    value={value}
                                    onChange={(e) => setAnswer(q.questionId, e.target.value)}
                                    placeholder="在此作答"
                                    rows={3}
                                />
                            )}
                        </CardContent>
                    </Card>
                );
            })}

            <div className="flex flex-col items-center gap-2 py-2">
                <Button onClick={submitExam} disabled={!canSubmit || submitting} size="lg">
                    {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                    提交答卷
                </Button>
                {!canSubmit && <p className="text-xs text-muted-foreground">请填写考生身份并完成所有题目后提交</p>}
            </div>
        </div>
    );
}
