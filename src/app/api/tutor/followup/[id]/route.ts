/**
 * GET /api/tutor/followup/[id] — 读取追问当前状态（刷新恢复用）。
 * 严格按 userId 隔离；响应恒为不剧透视图。
 */
import { NextResponse } from 'next/server';
import { withUser, type AuthenticatedContext } from '@/lib/api-handler';
import { prisma } from '@/lib/prisma';
import { notFound, internalError } from '@/lib/api-errors';
import { createLogger } from '@/lib/logger';
import { loadFollowup } from '@/lib/tutor/followup-store';
import { followupView } from '@/lib/tutor/followup-view';

const logger = createLogger('api:tutor:followup:get');

export const GET = withUser(async (_req: Request, ctx: AuthenticatedContext & { params: Promise<{ id: string }> }) => {
  try {
    const { id } = await ctx.params;
    const state = await loadFollowup(prisma, id, ctx.user.id);
    if (!state) return notFound('追问对话不存在或不属于当前用户');
    return NextResponse.json({ followup: followupView(state) });
  } catch (error) {
    logger.error({ error }, 'Error loading tutor followup');
    return internalError('Failed to load tutor followup', { error, scope: 'api:tutor:followup:get' });
  }
});
