"use client";

/**
 * M3 对话陪练 · 开局页
 * 选题模式/题库/题量/题型后 POST /api/tutor/sessions，成功后跳到作答页。
 * 最近会话 id 存 localStorage，支持「继续上次」；提交前不接触任何答案数据。
 */
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, BookOpenCheck, Dices, ListOrdered, Loader2, Play, RotateCcw, Sparkles } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { apiClient, ApiError } from "@/lib/api-client";
import { getApiErrorMessage } from "@/lib/error-message";
import { usePageTitle } from "@/lib/page-title";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";

const LAST_SESSION_KEY = "tutor:last-session-id";

const MODES: Array<{ value: string; label: string; desc: string; icon: LucideIcon }> = [
    { value: "sequential", label: "顺序练习", desc: "按题库顺序一题一题推进", icon: ListOrdered },
    { value: "random", label: "随机练习", desc: "打乱题库顺序，覆盖面更广", icon: Dices },
    { value: "mock", label: "模拟测验", desc: "随机抽题，连续作答后统一看总结", icon: BookOpenCheck },
    { value: "wrong", label: "错题专练", desc: "只练指定题库里做错过的题", icon: RotateCcw },
];

const TYPES: Array<{ value: string; label: string }> = [
    { value: "single_choice", label: "单选" },
    { value: "multiple_choice", label: "多选" },
    { value: "true_false", label: "判断" },
    { value: "fill_blank", label: "填空" },
    { value: "calculation", label: "计算" },
    { value: "solution", label: "解答" },
    { value: "reading", label: "阅读" },
    { value: "cloze", label: "完形" },
    { value: "writing", label: "写作" },
];

interface TutorBank {
    id: string;
    name: string;
    questionCount: number;
    wrongCount: number;
}

interface SessionView {
    id: string;
    mode: string;
    questionIds: string[];
}

export default function TutorStartPage() {
    usePageTitle("对话陪练");
    const router = useRouter();
    const [mode, setMode] = useState("sequential");
    const [bankId, setBankId] = useState("");
    const [count, setCount] = useState(10);
    const [types, setTypes] = useState<string[]>([]);
    const [banks, setBanks] = useState<TutorBank[]>([]);
    const [lastId, setLastId] = useState("");
    const [banksLoading, setBanksLoading] = useState(true);
    const [starting, setStarting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        apiClient.get<{ banks: TutorBank[] }>("/api/tutor/banks")
            .then((data) => setBanks(data.banks))
            .catch(() => setBanks([]))
            .finally(() => setBanksLoading(false));
        try { setLastId(localStorage.getItem(LAST_SESSION_KEY) ?? ""); } catch { /* 隐私模式下忽略 */ }
    }, []);

    const selectedBank = banks.find((b) => b.id === bankId);
    const needBank = mode === "wrong";
    const bankEmpty = needBank && !!selectedBank && selectedBank.wrongCount === 0;

    const toggleType = (value: string) => {
        setTypes((prev) => prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value]);
    };

    const start = useCallback(async () => {
        setError(null);
        if (needBank && !bankId) {
            setError("错题专练需要先选择一个题库");
            return;
        }
        if (bankEmpty) {
            setError("该题库暂无错题，换一个题库或改用其他模式");
            return;
        }
        setStarting(true);
        try {
            const view = await apiClient.post<SessionView>("/api/tutor/sessions", {
                ...(bankId ? { bankId } : {}),
                mode,
                count,
                ...(types.length ? { questionTypes: types } : {}),
            });
            try { localStorage.setItem(LAST_SESSION_KEY, view.id); } catch { /* 忽略写入失败 */ }
            router.push(`/practice/tutor/sessions/${view.id}`);
        } catch (err) {
            setError(
                err instanceof ApiError && err.status === 400
                    ? (getApiErrorMessage(err) ?? "没有符合筛选条件的题目，请放宽条件后重试")
                    : (getApiErrorMessage(err) ?? "开局失败，请稍后重试"),
            );
            setStarting(false);
        }
    }, [bankEmpty, bankId, count, mode, needBank, router, types]);

    return (
        <main className="min-h-screen px-4 py-6 md:px-8 md:py-8">
            <div className="mx-auto max-w-3xl space-y-6">
                <div className="flex items-center gap-3">
                    <Button variant="ghost" size="icon" asChild aria-label="返回提升页">
                        <Link href="/practice"><ArrowLeft className="h-5 w-5" /></Link>
                    </Button>
                    <div>
                        <h1 className="text-2xl font-bold tracking-tight">对话陪练</h1>
                        <p className="text-sm text-muted-foreground">先思考、再作答。作答前只给提示，不剧透答案。</p>
                    </div>
                </div>

                {lastId && (
                    <Card className="border-violet-200 bg-violet-50/60 dark:border-violet-900/60 dark:bg-violet-950/30">
                        <CardContent className="flex items-center justify-between gap-3 py-4">
                            <span className="text-sm">上次还没结束的陪练，可以直接接着练。</span>
                            <Button size="sm" variant="outline" onClick={() => router.push(`/practice/tutor/sessions/${lastId}`)}>
                                继续上次
                            </Button>
                        </CardContent>
                    </Card>
                )}

                {error && (
                    <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">
                        {error}
                    </div>
                )}

                <Card>
                    <CardHeader><CardTitle className="text-base">1 · 选择练习模式</CardTitle></CardHeader>
                    <CardContent>
                        <div className="grid gap-3 sm:grid-cols-2">
                            {MODES.map(({ value, label, desc, icon: Icon }) => (
                                <button
                                    key={value}
                                    type="button"
                                    onClick={() => setMode(value)}
                                    className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                                        mode === value
                                            ? "border-violet-500 bg-violet-50 dark:bg-violet-950/40"
                                            : "hover:bg-muted/60"
                                    }`}
                                    aria-pressed={mode === value}
                                >
                                    <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${mode === value ? "text-violet-600" : "text-muted-foreground"}`} />
                                    <span>
                                        <span className="block text-sm font-medium">{label}</span>
                                        <span className="block text-xs text-muted-foreground">{desc}</span>
                                    </span>
                                </button>
                            ))}
                        </div>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader><CardTitle className="text-base">2 · 题目范围</CardTitle></CardHeader>
                    <CardContent className="space-y-5">
                        <div className="space-y-2">
                            <Label htmlFor="tutor-bank">题库{needBank ? "（错题专练必选）" : "（可选，不选则使用全部题目）"}</Label>
                            <div className="flex gap-2">
                                <select
                                    id="tutor-bank"
                                    value={bankId}
                                    onChange={(e) => setBankId(e.target.value)}
                                    className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm"
                                    disabled={banksLoading}
                                >
                                    <option value="">全部题目（不限题库）</option>
                                    {banks.map((b) => (
                                        <option key={b.id} value={b.id}>
                                            {b.name} · {b.questionCount} 题 / {b.wrongCount} 错题
                                        </option>
                                    ))}
                                </select>
                                {banksLoading && <Loader2 className="h-5 w-5 animate-spin self-center text-muted-foreground" />}
                            </div>
                            {bankEmpty && <p className="text-xs text-amber-600">该题库目前没有可练的错题，请换一个题库。</p>}
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="tutor-count">题量（1–100）</Label>
                            <Input
                                id="tutor-count"
                                type="number"
                                min={1}
                                max={100}
                                value={count}
                                onChange={(e) => setCount(Number(e.target.value))}
                                className="w-32"
                            />
                        </div>

                        <div className="space-y-2">
                            <Label>题型筛选（可选，不选则全部）</Label>
                            <div className="flex flex-wrap gap-2">
                                {TYPES.map((t) => (
                                    <button
                                        key={t.value}
                                        type="button"
                                        onClick={() => toggleType(t.value)}
                                        aria-pressed={types.includes(t.value)}
                                    >
                                        <Badge variant={types.includes(t.value) ? "default" : "outline"} className="cursor-pointer px-3 py-1">
                                            {t.label}
                                        </Badge>
                                    </button>
                                ))}
                            </div>
                        </div>
                    </CardContent>
                </Card>

                <div className="flex justify-end">
                    <Button onClick={() => void start()} disabled={starting} size="lg">
                        {starting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}
                        开始陪练
                    </Button>
                </div>

                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Sparkles className="h-3.5 w-3.5" />
                    提示只给思考方向；答案和解析在你提交作答后才会出现。
                </p>
            </div>
        </main>
    );
}
