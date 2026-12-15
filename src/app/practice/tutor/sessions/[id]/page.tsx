"use client";

/**
 * M3 对话陪练 · 作答页
 * 一题一题推进：提示逐条展开（不剧透）→ 作答 → 提交后才见答案与解析 → 下一题/总结。
 * 刷新后按 sessionId 重新拉取，已作答的当前题直接显示反馈，不会二次提交。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Check, ChevronRight, Lightbulb, Loader2, MessageCircle, X } from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { getApiErrorMessage } from "@/lib/error-message";
import { usePageTitle } from "@/lib/page-title";
import { getSocraticPrompts } from "@/lib/tutor/tutor-prompts";
import { TutorFollowupPanel } from "@/components/tutor/tutor-followup-panel";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const LAST_SESSION_KEY = "tutor:last-session-id";

/** 与后端 tutor-session.ts 的 SUBJECTIVE_TYPES + custom_N 保持一致 */
const SUBJECTIVE_TYPES = new Set(["solution", "calculation", "reading", "cloze", "writing"]);
function isSubjective(type: string): boolean {
    return SUBJECTIVE_TYPES.has(type) || /^custom_\d+$/.test(type);
}

const TYPE_LABELS: Record<string, string> = {
    single_choice: "单选题", multiple_choice: "多选题", multi_choice: "多选题", true_false: "判断题",
    fill_blank: "填空题", calculation: "计算题", solution: "解答题", reading: "阅读题",
    cloze: "完形填空", writing: "写作题", other: "其他",
};
const MODE_LABELS: Record<string, string> = {
    sequential: "顺序练习", random: "随机练习", mock: "模拟测验", wrong: "错题专练",
};
const DIFFICULTY_LABELS: Record<string, string> = {
    easy: "较易", medium: "中等", hard: "较难", harder: "很难",
};

interface PublicQuestion {
    id: string;
    type: string;
    stem: string;
    options: string[];
    difficulty: string | null;
    mediaHint: boolean;
}
interface AnswerEntry {
    answer: string;
    isCorrect: boolean | null;
    correctAnswer: string;
    analysis: string | null;
    selfCorrect: boolean | null;
    at: string;
}
interface SessionView {
    id: string;
    bankId: string | null;
    mode: string;
    questionIds: string[];
    index: number;
    status: "active" | "finished";
    currentQuestion: PublicQuestion | null;
    answers: Record<string, AnswerEntry>;
}
interface JudgeResult {
    isCorrect: boolean | null;
    correctAnswer: string;
    analysis: string | null;
}
interface Summary {
    total: number; answered: number; correct: number; wrong: number; pending: number; durationSec: number;
}

/** 解析形如 "A. 选项内容" 的选项，提取提交用的字母；非标准格式原样返回。 */
function optionKey(option: string): string {
    const m = option.match(/^\s*([A-Z])\s*[.、)]/);
    return m ? m[1] : option.trim();
}

export default function TutorSessionPage() {
    const params = useParams();
    const router = useRouter();
    const id = params.id as string;
    usePageTitle("对话陪练 · 作答");

    const [view, setView] = useState<SessionView | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [revealed, setRevealed] = useState(0);
    const [text, setText] = useState("");
    const [single, setSingle] = useState("");
    const [multi, setMulti] = useState<string[]>([]);
    const [submitting, setSubmitting] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);
    const [summary, setSummary] = useState<Summary | null>(null);
    const [suggestion, setSuggestion] = useState("");
    const [finishing, setFinishing] = useState(false);
    const [followupOpen, setFollowupOpen] = useState(false);
    // 答错后答案默认折叠，进入追问或主动揭示后才展开
    const [answerUnlocked, setAnswerUnlocked] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const v = await apiClient.get<SessionView>(`/api/tutor/sessions/${encodeURIComponent(id)}`);
            setView(v);
            setRevealed(0);
            setText(""); setSingle(""); setMulti([]);
            setFollowupOpen(false);
            setAnswerUnlocked(false);
            try { localStorage.setItem(LAST_SESSION_KEY, v.id); } catch { /* 忽略 */ }
            if (v.status === "finished") {
                const done = await apiClient.post<{ summary: Summary; suggestion: string }>(
                    `/api/tutor/sessions/${encodeURIComponent(id)}/finish`, {},
                );
                setSummary(done.summary);
                setSuggestion(done.suggestion);
            }
        } catch (error) {
            setLoadError(getApiErrorMessage(error) ?? "无法加载陪练会话");
        } finally {
            setLoading(false);
        }
    }, [id]);

    useEffect(() => { void load(); }, [load]);

    const question = view?.currentQuestion ?? null;
    const answered = question && view ? view.answers[question.id] ?? null : null;
    const prompts = useMemo(() => question ? getSocraticPrompts(question.type) : [], [question]);
    const subjective = question ? isSubjective(question.type) : false;
    const progress = view ? Math.min(view.index + 1, view.questionIds.length) : 0;

    const doSubmit = useCallback(async (selfCorrect?: boolean) => {
        if (!question || !view || submitting) return;
        let answer: string;
        if (question.type === "single_choice") answer = single;
        else if (question.type === "multiple_choice" || question.type === "multi_choice") answer = [...multi].sort().join(",");
        else if (question.type === "true_false") answer = text;
        else answer = text;
        if (!answer.trim()) {
            setActionError("请先作答，再提交");
            return;
        }
        setSubmitting(true);
        setActionError(null);
        try {
            const res = await apiClient.post<{ result: JudgeResult }>(
                `/api/tutor/sessions/${encodeURIComponent(id)}/submit`,
                { answer, ...(subjective && typeof selfCorrect === "boolean" ? { selfCorrect } : {}) },
            );
            const entry: AnswerEntry = {
                answer,
                isCorrect: res.result.isCorrect,
                correctAnswer: res.result.correctAnswer,
                analysis: res.result.analysis,
                selfCorrect: subjective && typeof selfCorrect === "boolean" ? selfCorrect : null,
                at: new Date().toISOString(),
            };
            setView((prev) => prev ? { ...prev, answers: { ...prev.answers, [question.id]: entry } } : prev);
            setText(""); setSingle(""); setMulti([]);
        } catch (error) {
            setActionError(getApiErrorMessage(error) ?? "提交失败，请重试");
        } finally {
            setSubmitting(false);
        }
    }, [id, multi, question, single, subjective, submitting, text, view]);

    const doNext = useCallback(async () => {
        if (!view || submitting) return;
        setSubmitting(true);
        setActionError(null);
        try {
            const res = await apiClient.post<SessionView & { atEnd: boolean }>(
                `/api/tutor/sessions/${encodeURIComponent(id)}/next`, {},
            );
            if (res.atEnd || res.status === "finished") {
                const done = await apiClient.post<{ summary: Summary; suggestion: string }>(
                    `/api/tutor/sessions/${encodeURIComponent(id)}/finish`, {},
                );
                setSummary(done.summary);
                setSuggestion(done.suggestion);
                setView(res);
            } else {
                setView(res);
                setRevealed(0);
                setText(""); setSingle(""); setMulti([]);
                setFollowupOpen(false);
                setAnswerUnlocked(false);
            }
        } catch (error) {
            setActionError(getApiErrorMessage(error) ?? "进入下一题失败，请重试");
        } finally {
            setSubmitting(false);
        }
    }, [id, submitting, view]);

    const doFinish = useCallback(async () => {
        if (finishing) return;
        setFinishing(true);
        setActionError(null);
        try {
            const done = await apiClient.post<{ summary: Summary; suggestion: string }>(
                `/api/tutor/sessions/${encodeURIComponent(id)}/finish`, {},
            );
            setSummary(done.summary);
            setSuggestion(done.suggestion);
            setView((prev) => prev ? { ...prev, status: "finished" } : prev);
        } catch (error) {
            setActionError(getApiErrorMessage(error) ?? "结束会话失败，请重试");
        } finally {
            setFinishing(false);
        }
    }, [finishing, id]);

    if (loading) {
        return <main className="flex min-h-screen items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></main>;
    }
    if (loadError || !view) {
        return (
            <main className="mx-auto max-w-2xl px-4 py-10 text-center space-y-4">
                <p className="text-destructive">{loadError ?? "会话不存在或不属于当前用户"}</p>
                <Button asChild><Link href="/practice/tutor">返回陪练首页</Link></Button>
            </main>
        );
    }

    return (
        <main className="min-h-screen px-4 py-6 md:px-8 md:py-8">
            <div className="mx-auto max-w-3xl space-y-5">
                <div className="flex items-center gap-3">
                    <Button variant="ghost" size="icon" asChild aria-label="返回陪练首页">
                        <Link href="/practice/tutor"><ArrowLeft className="h-5 w-5" /></Link>
                    </Button>
                    <div className="min-w-0 flex-1">
                        <h1 className="text-xl font-bold tracking-tight">对话陪练</h1>
                        <p className="text-xs text-muted-foreground">
                            {MODE_LABELS[view.mode] ?? view.mode} · 共 {view.questionIds.length} 题 · 已作答 {Object.keys(view.answers).length} 题
                        </p>
                    </div>
                    {view.status !== "finished" && (
                        <Button variant="outline" size="sm" onClick={() => void doFinish()} disabled={finishing || submitting}>
                            提前结束
                        </Button>
                    )}
                </div>

                {!summary && question && (
                    <>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                            <div
                                className="h-full rounded-full bg-violet-500 transition-all"
                                style={{ width: `${(progress / Math.max(1, view.questionIds.length)) * 100}%` }}
                            />
                        </div>
                        <p className="text-xs text-muted-foreground">第 {progress} / {view.questionIds.length} 题</p>

                        <Card className="border-violet-200 dark:border-violet-900/60">
                            <CardHeader className="pb-2">
                                <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                                    <span>{TYPE_LABELS[question.type] ?? question.type}</span>
                                    {question.difficulty && (
                                        <Badge variant="secondary">{DIFFICULTY_LABELS[question.difficulty] ?? question.difficulty}</Badge>
                                    )}
                                    {question.mediaHint && <Badge variant="outline">含图</Badge>}
                                </CardTitle>
                            </CardHeader>
                            <CardContent>
                                <p className="whitespace-pre-wrap text-base leading-relaxed">{question.stem || "（这道题没有文字题干）"}</p>
                                {question.options.length > 0 && (
                                    <div className="mt-4 grid gap-2">
                                        {question.options.map((opt) => {
                                            const key = optionKey(opt);
                                            const chosen = question.type === "multiple_choice" || question.type === "multi_choice"
                                                ? multi.includes(key) : single === key;
                                            return (
                                                <button
                                                    key={opt}
                                                    type="button"
                                                    disabled={!!answered || submitting}
                                                    onClick={() => {
                                                        if (question.type === "multiple_choice" || question.type === "multi_choice") {
                                                            setMulti((prev) => prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]);
                                                        } else {
                                                            setSingle(key);
                                                        }
                                                    }}
                                                    className={`flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left text-sm transition-colors ${
                                                        chosen ? "border-violet-500 bg-violet-50 dark:bg-violet-950/40" : "hover:bg-muted/60"
                                                    } disabled:cursor-default disabled:opacity-80`}
                                                >
                                                    <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold ${
                                                        chosen ? "border-violet-500 bg-violet-500 text-white" : "text-muted-foreground"
                                                    }`}>
                                                        {chosen ? <Check className="h-3 w-3" /> : key}
                                                    </span>
                                                    <span className="whitespace-pre-wrap">{opt.replace(/^\s*[A-Z]\s*[.、)]\s*/, "")}</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                            </CardContent>
                        </Card>

                        {/* 陪练对话区：提示逐条展开，作答前绝不出现答案 */}
                        <Card>
                            <CardHeader className="pb-2">
                                <CardTitle className="flex items-center gap-2 text-base">
                                    <MessageCircle className="h-4 w-4 text-violet-500" />
                                    陪练对话
                                </CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-3">
                                <div className="flex gap-2">
                                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-100 text-violet-700 dark:bg-violet-900/50 dark:text-violet-200">
                                        <Lightbulb className="h-4 w-4" />
                                    </span>
                                    <p className="rounded-xl rounded-tl-sm bg-muted px-3 py-2 text-sm">
                                        先别急着写答案 —— 说说你现在的思路是什么？
                                    </p>
                                </div>
                                {prompts.slice(0, revealed).map((prompt, i) => (
                                    <div key={i} className="flex gap-2">
                                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-100 text-violet-700 dark:bg-violet-900/50 dark:text-violet-200">
                                            <Lightbulb className="h-4 w-4" />
                                        </span>
                                        <p className="rounded-xl rounded-tl-sm bg-muted px-3 py-2 text-sm">{prompt}</p>
                                    </div>
                                ))}
                                {!answered && revealed < prompts.length && (
                                    <Button
                                        variant="ghost" size="sm"
                                        onClick={() => setRevealed((n) => Math.min(n + 1, prompts.length))}
                                        className="ml-9"
                                    >
                                        <Lightbulb className="mr-1.5 h-4 w-4" />
                                        再给一点提示（{revealed}/{prompts.length}）
                                    </Button>
                                )}

                                {answered ? (
                                    <>
                                        <div className="flex justify-end gap-2">
                                            <p className="max-w-[80%] rounded-xl rounded-tr-sm bg-violet-600 px-3 py-2 text-sm text-white whitespace-pre-wrap">
                                                {answered.answer}
                                            </p>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-100 text-violet-700 dark:bg-violet-900/50 dark:text-violet-200">
                                                <Check className="h-4 w-4" />
                                            </span>
                                            <div className="min-w-0 flex-1 rounded-xl rounded-tl-sm bg-muted px-3 py-2 text-sm space-y-2">
                                                <p className="font-medium">
                                                    {answered.isCorrect === true ? "答对了，继续保持这个思路。" :
                                                     answered.isCorrect === false ? "这道题没答对 —— 先别急着看答案，试着自己再想想。" :
                                                     "已记录你的作答（主观题需自评，这里先给出参考答案）。"}
                                                </p>
                                                {/* 答错且未解锁时折叠答案，引导先做追问 */}
                                                {(answered.isCorrect !== false || answerUnlocked) && (
                                                    <>
                                                        <p><span className="text-muted-foreground">参考答案：</span>{answered.correctAnswer || "（无）"}</p>
                                                        {answered.analysis && (
                                                            <p className="whitespace-pre-wrap"><span className="text-muted-foreground">解析：</span>{answered.analysis}</p>
                                                        )}
                                                    </>
                                                )}
                                                {answered.isCorrect === false && !answerUnlocked && (
                                                    <div className="flex flex-wrap gap-2 pt-1">
                                                        <Button
                                                            size="sm"
                                                            onClick={() => { setFollowupOpen(true); }}
                                                        >
                                                            <MessageCircle className="mr-1.5 h-4 w-4" />
                                                            跟着追问再想想（推荐）
                                                        </Button>
                                                        <Button
                                                            size="sm"
                                                            variant="ghost"
                                                            onClick={() => setAnswerUnlocked(true)}
                                                        >
                                                            不看提示，直接看答案
                                                        </Button>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </>
                                ) : (
                                    <div className="space-y-3 rounded-xl border bg-background/60 p-3">
                                        <Label>你的作答</Label>
                                        {question.type === "true_false" ? (
                                            <div className="flex gap-2">
                                                {[{ v: "true", l: "正确" }, { v: "false", l: "错误" }].map((o) => (
                                                    <Button key={o.v} variant={text === o.v ? "default" : "outline"} onClick={() => setText(o.v)}>
                                                        {o.l}
                                                    </Button>
                                                ))}
                                            </div>
                                        ) : question.type === "fill_blank" || question.type === "cloze" || question.type === "other" ? (
                                            <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="输入你的答案" />
                                        ) : (
                                            <Textarea
                                                value={text} onChange={(e) => setText(e.target.value)}
                                                placeholder={subjective ? "写出你的完整思路或解答过程…" : "输入你的答案…"}
                                                rows={subjective ? 5 : 3}
                                            />
                                        )}
                                        {actionError && <p className="text-sm text-destructive" role="alert">{actionError}</p>}
                                        <div className="flex flex-wrap gap-2">
                                            {subjective ? (
                                                <>
                                                    <Button onClick={() => void doSubmit(true)} disabled={submitting}>
                                                        提交（我自评：答对）
                                                    </Button>
                                                    <Button variant="outline" onClick={() => void doSubmit(false)} disabled={submitting}>
                                                        提交（我自评：答错）
                                                    </Button>
                                                    <Button variant="ghost" onClick={() => void doSubmit()} disabled={submitting}>
                                                        仅提交，暂不评价
                                                    </Button>
                                                </>
                                            ) : (
                                                <Button onClick={() => void doSubmit()} disabled={submitting}>
                                                    {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                                    提交作答
                                                </Button>
                                            )}
                                        </div>
                                        <p className="text-xs text-muted-foreground">
                                            答案与解析在提交后才会显示；提交后本题不可修改。
                                        </p>
                                    </div>
                                )}
                            </CardContent>
                        </Card>

                        {followupOpen && answered && question && (
                            <TutorFollowupPanel
                                sessionId={view.id}
                                questionId={question.id}
                                wrongAnswer={answered.answer}
                                onRevealed={() => { setAnswerUnlocked(true); setFollowupOpen(false); }}
                            />
                        )}

                        {answered && (
                            <div className="flex justify-end">
                                <Button onClick={() => void doNext()} disabled={submitting}>
                                    下一题 <ChevronRight className="ml-1 h-4 w-4" />
                                </Button>
                            </div>
                        )}
                    </>
                )}

                {summary && (
                    <Card className="border-violet-200 dark:border-violet-900/60">
                        <CardHeader><CardTitle className="text-lg">本轮陪练总结</CardTitle></CardHeader>
                        <CardContent className="space-y-4">
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                                {[
                                    { label: "总题数", value: summary.total },
                                    { label: "已作答", value: summary.answered },
                                    { label: "答对", value: summary.correct },
                                    { label: "答错", value: summary.wrong },
                                    { label: "待自评", value: summary.pending },
                                ].map((s) => (
                                    <div key={s.label} className="rounded-xl bg-muted px-3 py-2 text-center">
                                        <div className="text-xl font-bold tabular-nums">{s.value}</div>
                                        <div className="text-xs text-muted-foreground">{s.label}</div>
                                    </div>
                                ))}
                            </div>
                            <p className="text-sm">
                                用时 {Math.floor(summary.durationSec / 60)} 分 {summary.durationSec % 60} 秒
                            </p>
                            {suggestion && <p className="rounded-xl bg-violet-50 px-3 py-2 text-sm dark:bg-violet-950/40">{suggestion}</p>}
                            {actionError && <p className="text-sm text-destructive" role="alert">{actionError}</p>}
                            <div className="flex flex-wrap gap-2">
                                <Button asChild><Link href="/practice/tutor">再开一轮</Link></Button>
                                {summary.wrong + summary.pending > 0 && (
                                    <Button variant="outline" asChild><Link href="/practice/tutor">错题专练</Link></Button>
                                )}
                            </div>
                        </CardContent>
                    </Card>
                )}

                {!summary && !question && (
                    <Card><CardContent className="py-8 text-center space-y-3">
                        <p className="text-muted-foreground">这一轮没有可作答的题目了。</p>
                        <Button onClick={() => void doFinish()} disabled={finishing}>生成总结</Button>
                    </CardContent></Card>
                )}
            </div>
        </main>
    );
}
