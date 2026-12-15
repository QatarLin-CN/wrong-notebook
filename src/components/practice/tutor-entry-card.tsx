"use client";

import Link from "next/link";
import { ArrowRight, MessagesSquare } from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";

/** 「提升」页的对话陪练入口：M3 苏格拉底式一题一题陪学。 */
export function TutorEntryCard() {
    const { language } = useLanguage();
    const zh = language !== "en";
    return (
        <Link
            href="/practice/tutor"
            className="group flex items-center gap-4 rounded-2xl border border-violet-200 bg-gradient-to-r from-violet-50 to-indigo-50 px-4 py-4 transition-colors hover:border-violet-300 hover:from-violet-100 dark:border-violet-900/60 dark:from-violet-950/40 dark:to-indigo-950/40 dark:hover:from-violet-900/50"
        >
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-violet-600 text-white">
                <MessagesSquare className="h-6 w-6" />
            </span>
            <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-foreground">
                    {zh ? "对话陪练：一题一题陪你学" : "Tutor Mode: Learn one question at a time"}
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                    {zh
                        ? "先思考、再作答；作答前只给提示不剧透答案，支持错题专项与主观题自评。"
                        : "Think first, answer later. Hints only before you submit; wrong-question drill and self-grading included."}
                </span>
            </span>
            <ArrowRight className="h-5 w-5 shrink-0 text-violet-500 transition-transform group-hover:translate-x-1" />
        </Link>
    );
}
