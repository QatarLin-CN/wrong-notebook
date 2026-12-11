"use client";

/**
 * 在线考试成绩页（地基闭合链条 G-D-UI）
 * 教师端：登录会话（withUser）+ 输入发布时生成的 adminToken（后端双鉴权）。
 * 异常只标红提示、供人工复核，不作作弊判定、不自动改分（D3 人工复核层）。
 */
import { useCallback, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, ClipboardList, KeyRound, Loader2, Search } from "lucide-react";
import { apiClient, ApiError } from "@/lib/api-client";
import { getApiErrorMessage } from "@/lib/error-message";
import { toast } from "@/lib/feedback";
import { usePageTitle } from "@/lib/page-title";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface ResultEntry {
    submissionId: string;
    name: string;
    candidateMasked: string;
    score: number;
    totalScore: number;
    correctCount: number;
    pendingCount: number;
    durationSec: number;
    submittedAt: string;
    ip: string | null;
    userAgent: string | null;
    anomalyHints: string[];
    needsReview: boolean;
    reviewStatus: string;
}
interface ResultsResponse {
    code: string;
    paperId: string | null;
    totalSubmissions: number;
    entries: ResultEntry[];
}

export default function ExamResultsPage() {
    const params = useParams();
    const code = params.code as string;
    usePageTitle("考试成绩", code);

    const [adminToken, setAdminToken] = useState("");
    const [data, setData] = useState<ResultsResponse | null>(null);
    const [loading, setLoading] = useState(false);
    const [searched, setSearched] = useState(false);

    const load = useCallback(async () => {
        if (!adminToken.trim()) {
            toast.error("请输入 adminToken");
            return;
        }
        setLoading(true);
        setSearched(true);
        try {
            const res = await apiClient.get<ResultsResponse>(
                `/api/exam-link/${encodeURIComponent(code)}/results`,
                { headers: { "x-admin-token": adminToken.trim() } },
            );
            setData(res);
        } catch (error) {
            setData(null);
            if (error instanceof ApiError && error.status === 401) {
                toast.error("adminToken 无效，或未登录教师账号");
            } else {
                toast.error(getApiErrorMessage(error) ?? "查询失败");
            }
        } finally {
            setLoading(false);
        }
    }, [code, adminToken]);

    return (
        <div className="mx-auto max-w-5xl space-y-4 p-6">
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <ClipboardList className="h-5 w-5" />
                        考试成绩 <span className="font-mono text-sm text-muted-foreground">{code}</span>
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                        需登录教师账号并提供发布时生成的 adminToken。考生身份已脱敏；异常项仅作提示，最终判定由教师人工复核。
                    </p>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                        <div className="flex-1 space-y-1">
                            <Label htmlFor="adminToken"><KeyRound className="mr-1 inline h-3.5 w-3.5" />adminToken</Label>
                            <Input
                                id="adminToken"
                                type="password"
                                value={adminToken}
                                onChange={(e) => setAdminToken(e.target.value)}
                                placeholder="发布时生成的教师管理令牌"
                                autoComplete="off"
                                onKeyDown={(e) => { if (e.key === "Enter") load(); }}
                            />
                        </div>
                        <Button onClick={load} disabled={loading}>
                            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
                            查询成绩
                        </Button>
                    </div>
                </CardContent>
            </Card>

            {data && (
                <>
                    <p className="text-sm text-muted-foreground">共 {data.totalSubmissions} 份提交</p>
                    {data.entries.length === 0 ? (
                        <Card><CardContent className="pt-6 text-center text-muted-foreground">暂无成绩</CardContent></Card>
                    ) : (
                        <div className="space-y-3">
                            {data.entries.map((entry) => (
                                <Card key={entry.submissionId}>
                                    <CardContent className="pt-6">
                                        <div className="flex flex-wrap items-start justify-between gap-3">
                                            <div className="space-y-1">
                                                <div className="flex items-center gap-2 font-medium">
                                                    {entry.name}
                                                    <span className="font-mono text-xs text-muted-foreground">{entry.candidateMasked}</span>
                                                </div>
                                                <div className="text-sm text-muted-foreground">
                                                    {entry.score} / {entry.totalScore} 分 · 答对 {entry.correctCount} · 未作答 {entry.pendingCount} · 用时 {entry.durationSec}s
                                                </div>
                                                <div className="text-xs text-muted-foreground">
                                                    提交于 {new Date(entry.submittedAt).toLocaleString()} · IP {entry.ip ?? "—"}
                                                </div>
                                            </div>
                                            <div className="flex flex-col items-end gap-1">
                                                <Badge variant={entry.needsReview ? "destructive" : "secondary"}>
                                                    {entry.needsReview ? "待人工复核" : "正常"}
                                                </Badge>
                                                <span className="text-xs text-muted-foreground">复核状态：{entry.reviewStatus}</span>
                                            </div>
                                        </div>
                                        {entry.anomalyHints.length > 0 && (
                                            <div className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                                                <div className="flex items-center gap-1 font-medium"><AlertTriangle className="h-4 w-4" />异常提示（仅供复核，不作作弊判定）</div>
                                                <ul className="mt-1 list-inside list-disc">
                                                    {entry.anomalyHints.map((hint, i) => <li key={i}>{hint}</li>)}
                                                </ul>
                                            </div>
                                        )}
                                    </CardContent>
                                </Card>
                            ))}
                        </div>
                    )}
                </>
            )}
            {searched && !data && !loading && (
                <p className="text-center text-sm text-muted-foreground">未获取到成绩，请检查令牌与登录状态。</p>
            )}
            <div className="pt-2 text-center">
                <Link href={`/exam-link/${code}`} className="text-sm text-muted-foreground underline">返回作答页</Link>
            </div>
        </div>
    );
}
