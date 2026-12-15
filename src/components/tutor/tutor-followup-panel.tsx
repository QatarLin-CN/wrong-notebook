"use client";

/**
 * M3-Followup 多轮追问对话面板
 * 学生答错后进入：逐轮展示不剧透追问 → 学生回应 → 推进；随时可「直接看答案」退出。
 * 揭示前不显示答案/解析；揭示后由 /reveal 端点提供。
 */
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Eye, Lightbulb, Loader2, MessageCircle, Sparkles } from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { getApiErrorMessage } from "@/lib/error-message";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const MODE_LABELS: Record<string, string> = {
  carry_add: "进位加法", borrow_sub: "退位减法", chain_ops: "连加连减",
  compare_sign: "比大小", word_problem: "看图列式", number_sense: "数的规律", generic: "思路梳理",
};

interface Turn {
  round: number;
  prompt: string;
  studentResponse: string;
  correct: boolean | null;
}
interface FollowupView {
  id: string;
  sessionId: string;
  questionId: string;
  errorMode: string;
  round: number;
  status: "probing" | "resolved" | "revealed" | "exhausted";
  revealed: boolean;
  turns: Turn[];
  nextPrompt: string | null;
  correctAnswer?: string;
  analysis?: string | null;
}

interface Props {
  sessionId: string;
  questionId: string;
  /** 学生首次错误答案，用于错误模式分类（不展示、不落答案字段） */
  wrongAnswer: string;
  /** 揭示答案后回调，通知父组件刷新答案区 */
  onRevealed?: () => void;
}

export function TutorFollowupPanel({ sessionId, questionId, wrongAnswer, onRevealed }: Props) {
  const [view, setView] = useState<FollowupView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState("");
  const [newAnswer, setNewAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [correctNotice, setCorrectNotice] = useState(false);

  const start = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.post<{ followup: FollowupView }>("/api/tutor/followup", {
        sessionId,
        questionId,
        wrongAnswer,
      });
      setView(res.followup);
    } catch (e) {
      setError(getApiErrorMessage(e) ?? "无法开启追问对话");
    } finally {
      setLoading(false);
    }
  }, [sessionId, questionId, wrongAnswer]);

  useEffect(() => { void start(); }, [start]);

  const doRespond = useCallback(async (withNewAnswer: boolean) => {
    if (!view || busy) return;
    if (!response.trim()) {
      setError("请先写下你的想法，再发送");
      return;
    }
    setBusy(true);
    setError(null);
    setCorrectNotice(false);
    try {
      const payload: Record<string, unknown> = { response: response.trim() };
      if (withNewAnswer && newAnswer.trim()) payload.newAnswer = newAnswer.trim();
      const res = await apiClient.post<{
        followup: FollowupView;
        nextPrompt: string | null;
        answeredCorrectly: boolean;
      }>(`/api/tutor/followup/${encodeURIComponent(view.id)}/respond`, payload);
      setView(res.followup);
      setResponse("");
      setNewAnswer("");
      if (res.answeredCorrectly) setCorrectNotice(true);
    } catch (e) {
      setError(getApiErrorMessage(e) ?? "发送失败，请重试");
    } finally {
      setBusy(false);
    }
  }, [view, busy, response, newAnswer]);

  const doReveal = useCallback(async () => {
    if (!view || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient.post<{ followup: FollowupView }>(
        `/api/tutor/followup/${encodeURIComponent(view.id)}/reveal`, {},
      );
      setView(res.followup);
      onRevealed?.();
    } catch (e) {
      setError(getApiErrorMessage(e) ?? "揭示答案失败，请重试");
    } finally {
      setBusy(false);
    }
  }, [view, busy, onRevealed]);

  if (loading) {
    return (
      <Card className="border-violet-200 dark:border-violet-900/60">
        <CardContent className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> 正在开启追问对话…
        </CardContent>
      </Card>
    );
  }
  if (error && !view) {
    return (
      <Card className="border-destructive/40">
        <CardContent className="space-y-3 py-6 text-sm">
          <p className="text-destructive">{error}</p>
          <Button variant="outline" size="sm" onClick={() => void start()}>重试</Button>
        </CardContent>
      </Card>
    );
  }
  if (!view) return null;

  const revealed = view.revealed;
  const canRespond = view.status === "probing" && !revealed;
  const done = revealed || view.status === "resolved" || view.status === "exhausted";

  return (
    <Card className="border-violet-300 bg-violet-50/40 dark:border-violet-800/70 dark:bg-violet-950/20">
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <MessageCircle className="h-4 w-4 text-violet-500" />
          深入追问
          <Badge variant="secondary">{MODE_LABELS[view.errorMode] ?? "思路梳理"}</Badge>
          <span className="text-xs font-normal text-muted-foreground">
            第 {view.turns.length} / 3 轮
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">
          先不急着看答案 —— 跟着提示一步一步想，答对或看答案随时可以结束。
        </p>

        {/* 对话记录 */}
        <div className="space-y-3">
          {view.turns.map((turn) => (
            <div key={turn.round} className="space-y-2">
              <div className="flex gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-100 text-violet-700 dark:bg-violet-900/50 dark:text-violet-200">
                  <Lightbulb className="h-4 w-4" />
                </span>
                <p className="rounded-xl rounded-tl-sm bg-muted px-3 py-2 text-sm">{turn.prompt}</p>
              </div>
              <div className="flex justify-end gap-2">
                <p className="max-w-[80%] rounded-xl rounded-tr-sm bg-violet-600 px-3 py-2 text-sm text-white whitespace-pre-wrap">
                  {turn.studentResponse}
                </p>
              </div>
            </div>
          ))}
          {canRespond && view.nextPrompt && (
            <div className="flex gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-100 text-violet-700 dark:bg-violet-900/50 dark:text-violet-200">
                <Sparkles className="h-4 w-4" />
              </span>
              <p className="rounded-xl rounded-tl-sm bg-violet-100 px-3 py-2 text-sm dark:bg-violet-900/40">
                {view.nextPrompt}
              </p>
            </div>
          )}
        </div>

        {correctNotice && (
          <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
            答对了！可以点「看答案与解析」核对思路，然后进入下一题。
          </p>
        )}

        {/* 回应区 */}
        {canRespond && (
          <div className="space-y-3 rounded-xl border bg-background/60 p-3">
            <div className="space-y-1.5">
              <Label htmlFor="followup-response">说说你现在怎么想</Label>
              <Textarea
                id="followup-response"
                value={response}
                onChange={(e) => setResponse(e.target.value)}
                placeholder="写下你的思路、卡住的地方，或重新算的结果…"
                rows={3}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="followup-answer">如果你算出新答案，填在这里（可选，会自动判分）</Label>
              <Input
                id="followup-answer"
                value={newAnswer}
                onChange={(e) => setNewAnswer(e.target.value)}
                placeholder="新答案"
              />
            </div>
            {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void doRespond(false)} disabled={busy}>
                发送想法 <ArrowRight className="ml-1 h-4 w-4" />
              </Button>
              {newAnswer.trim() && (
                <Button size="sm" variant="secondary" onClick={() => void doRespond(true)} disabled={busy}>
                  提交新答案并判定
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => void doReveal()} disabled={busy}>
                <Eye className="mr-1.5 h-4 w-4" /> 直接看答案
              </Button>
            </div>
          </div>
        )}

        {/* 结束态：看答案 */}
        {done && !revealed && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-background/60 p-3">
            <p className="flex-1 text-sm text-muted-foreground">
              {view.status === "exhausted" ? "三轮引导结束，看看正确答案和解析吧。" : "这一题你已经答对了，看看解析核对一下。"}
            </p>
            <Button size="sm" onClick={() => void doReveal()} disabled={busy}>
              <Eye className="mr-1.5 h-4 w-4" /> 看答案与解析
            </Button>
          </div>
        )}

        {/* 揭示后展示答案 */}
        {revealed && (
          <div className="space-y-2 rounded-xl bg-muted px-3 py-3 text-sm">
            <p className="font-medium text-emerald-700 dark:text-emerald-300">已揭示答案</p>
            <p><span className="text-muted-foreground">正确答案：</span>{view.correctAnswer || "（无）"}</p>
            {view.analysis && (
              <p className="whitespace-pre-wrap"><span className="text-muted-foreground">解析：</span>{view.analysis}</p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
