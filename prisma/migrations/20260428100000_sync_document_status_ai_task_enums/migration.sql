-- Align Postgres enums with prisma/schema.prisma (document pipeline + graph step).
-- Uses IF NOT EXISTS so re-apply is safe on already-patched databases.

ALTER TYPE "DocumentStatus" ADD VALUE IF NOT EXISTS 'pending_execution';
ALTER TYPE "DocumentStatus" ADD VALUE IF NOT EXISTS 'graph_processing';
ALTER TYPE "DocumentStatus" ADD VALUE IF NOT EXISTS 'graph_failed';

ALTER TYPE "AiTaskType" ADD VALUE IF NOT EXISTS 'rewrite';
ALTER TYPE "AiTaskType" ADD VALUE IF NOT EXISTS 'graph';
