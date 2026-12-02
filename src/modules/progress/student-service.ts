import { Prisma, type PlatformRole } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import {
  emptyTrainingPerformanceSnapshot,
  loadTrainingPerformance,
  toTrainingProgressSummary,
  type TrainingProgressSkill,
} from "../training/performance.js";
import { assertStudentActor, STUDENT_LEARNING_SESSION_FILTER } from "../student-learning/policy.js";
import { getStudentBaseline } from "../baseline/service.js";
import { compareBaselineToCurrent } from "../development/compare.js";

export interface StudentProgressItem {
  skillId: string;
  skillName: string;
  skillCode: string;
  skillCategory: string;
  sessionCount: number;
  attemptCount: number;
  correctCount: number;
  accuracy: number | null;
  avgTimeMs: number | null;
  fluencyWcpm: number | null;
  consistency: number | null;
  masteryScore: number | null;
  lastAttemptAt: Date | null;
  periodStart?: Date;
  periodEnd?: Date;
}

export interface StudentProgressListResult {
  items: StudentProgressItem[];
  total: number;
  summary: {
    sessionCount: number;
    attemptCount: number;
    uniqueQuestionCount: number;
    correctCount: number;
    scoredCount: number;
    accuracy: number | null;
    firstAttemptCorrectCount: number;
    firstAttemptScoredCount: number;
    firstAttemptAccuracy: number | null;
  };
  training: {
    version: 1;
    sessionCount: number;
    completedTrainingSessionCount: number;
    scoredAttemptCount: number;
    correctCount: number;
    accuracy: number | null;
    skills: TrainingProgressSkill[];
  };
  baseline: {
    id: string;
    sourceAssessmentResultId: string;
    source: "PLACEMENT";
    version: 1;
    capturedAt: Date;
    skills: Array<{ competency: string; score: number | null; scoredCount: number }>;
  } | null;
  development: ReturnType<typeof compareBaselineToCurrent>;
}

export async function listStudentProgress(actor: {
  userId: string;
  tenantId: string | null;
  platformRole: PlatformRole | null;
}): Promise<StudentProgressListResult> {
  assertStudentActor(actor);
  const where: Prisma.StudentProgressWhereInput = {
    studentId: actor.userId,
  };
  if (actor.tenantId) {
    where.tenantId = actor.tenantId;
  }

  const rows = await prisma.studentProgress.findMany({
    where,
    select: {
      skillId: true,
      skill: { select: { name: true, code: true, category: true } },
      sessionCount: true,
      attemptCount: true,
      correctCount: true,
      accuracy: true,
      avgTimeMs: true,
      fluencyWcpm: true,
      consistency: true,
      masteryScore: true,
      lastAttemptAt: true,
      periodStart: true,
      periodEnd: true,
    },
    orderBy: { updatedAt: "desc" },
  });

  // Read-only counts: do not sum per-skill session counts or average percentages.
  const sessionScope = {
    studentId: actor.userId,
    tenantId: actor.tenantId ?? undefined,
    ...STUDENT_LEARNING_SESSION_FILTER,
    status: "COMPLETED" as const,
  };
  const trainingPerformancePromise = actor.tenantId
    ? loadTrainingPerformance({ userId: actor.userId, tenantId: actor.tenantId })
    : Promise.resolve(emptyTrainingPerformanceSnapshot());
  const baselinePromise = actor.tenantId ? getStudentBaseline(actor) : Promise.resolve(null);
  const [
    sessionCount,
    attemptCount,
    uniqueQuestionGroups,
    scoredGroups,
    firstAttemptGroups,
    trainingPerformance,
    baseline,
  ] = await Promise.all([
    prisma.exerciseSession.count({ where: sessionScope }),
    prisma.attempt.count({ where: { session: sessionScope } }),
    prisma.attempt.groupBy({
      by: ["sessionId", "questionVersionId"],
      where: { session: sessionScope },
    }),
    prisma.attempt.groupBy({
      by: ["isCorrect"],
      where: { session: sessionScope, rawScore: { not: null } },
      _count: true,
    }),
    prisma.attempt.groupBy({
      by: ["isCorrect"],
      where: { session: sessionScope, responseOrder: 1, rawScore: { not: null } },
      _count: true,
    }),
    trainingPerformancePromise,
    baselinePromise,
  ]);
  const scoredCount = scoredGroups.reduce((sum, row) => sum + row._count, 0);
  const correctCount = scoredGroups.find((row) => row.isCorrect === true)?._count ?? 0;
  const firstAttemptScoredCount = firstAttemptGroups.reduce((sum, row) => sum + row._count, 0);
  const firstAttemptCorrectCount =
    firstAttemptGroups.find((row) => row.isCorrect === true)?._count ?? 0;
  const training = toTrainingProgressSummary(trainingPerformance);
  return {
    items: rows.map((r) => ({
      skillId: r.skillId,
      skillName: r.skill.name,
      skillCode: r.skill.code,
      skillCategory: r.skill.category,
      sessionCount: r.sessionCount,
      attemptCount: r.attemptCount,
      correctCount: r.correctCount,
      accuracy: r.accuracy,
      avgTimeMs: r.avgTimeMs,
      fluencyWcpm: r.fluencyWcpm,
      consistency: r.consistency,
      masteryScore: r.masteryScore,
      lastAttemptAt: r.lastAttemptAt,
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
    })),
    total: rows.length,
    summary: {
      sessionCount,
      attemptCount,
      uniqueQuestionCount: uniqueQuestionGroups.length,
      correctCount,
      scoredCount,
      accuracy: scoredCount ? correctCount / scoredCount : null,
      firstAttemptCorrectCount,
      firstAttemptScoredCount,
      firstAttemptAccuracy: firstAttemptScoredCount
        ? firstAttemptCorrectCount / firstAttemptScoredCount
        : null,
    },
    training,
    baseline,
    development: compareBaselineToCurrent(baseline?.skills ?? null, training.skills),
  };
}

export async function getStudentSkillProgress(
  skillId: string,
  actor: { userId: string; tenantId: string | null; platformRole: PlatformRole | null },
): Promise<StudentProgressItem | null> {
  assertStudentActor(actor);
  const where: Prisma.StudentProgressWhereInput = {
    studentId: actor.userId,
    skillId,
  };
  if (actor.tenantId) {
    where.tenantId = actor.tenantId;
  }

  const row = await prisma.studentProgress.findFirst({
    where,
    select: {
      skillId: true,
      skill: { select: { name: true, code: true, category: true } },
      sessionCount: true,
      attemptCount: true,
      correctCount: true,
      accuracy: true,
      avgTimeMs: true,
      fluencyWcpm: true,
      consistency: true,
      masteryScore: true,
      lastAttemptAt: true,
    },
  });

  if (!row) return null;

  return {
    skillId: row.skillId,
    skillName: row.skill.name,
    skillCode: row.skill.code,
    skillCategory: row.skill.category,
    sessionCount: row.sessionCount,
    attemptCount: row.attemptCount,
    correctCount: row.correctCount,
    accuracy: row.accuracy,
    avgTimeMs: row.avgTimeMs,
    fluencyWcpm: row.fluencyWcpm,
    consistency: row.consistency,
    masteryScore: row.masteryScore,
    lastAttemptAt: row.lastAttemptAt,
  };
}

export async function listStudentQuestionHistory(
  actor: { userId: string; tenantId: string | null; platformRole: PlatformRole | null },
  input: {
    page: number;
    pageSize: number;
    skillCode?: string;
    source?: "LEARNING_PATH" | "TRAINING" | "ASSESSMENT" | "ASSIGNMENT" | "PRACTICE";
    result?: "CORRECT" | "INCORRECT" | "UNSCORED";
    from?: Date;
    to?: Date;
  },
) {
  assertStudentActor(actor);
  const sessionWhere: Prisma.ExerciseSessionWhereInput = {
    studentId: actor.userId,
    tenantId: actor.tenantId,
    ...(input.from || input.to
      ? {
          startedAt: {
            ...(input.from ? { gte: input.from } : {}),
            ...(input.to ? { lte: input.to } : {}),
          },
        }
      : {}),
    ...(input.source === "ASSESSMENT" ? { assessmentId: { not: null } } : {}),
    ...(input.source === "ASSIGNMENT" ? { assignmentId: { not: null } } : {}),
    ...(input.source === "LEARNING_PATH"
      ? { learningStepId: { not: null }, assignmentId: null, assessmentId: null }
      : {}),
    ...(input.source === "PRACTICE"
      ? { learningStepId: null, assignmentId: null, assessmentId: null, trainingSessionItem: null }
      : {}),
    ...(input.source === "TRAINING" ? { trainingSessionItem: { isNot: null } } : {}),
  };
  const where: Prisma.AttemptWhereInput = {
    session: sessionWhere,
    ...(input.skillCode
      ? { questionVersion: { question: { skill: { code: input.skillCode } } } }
      : {}),
    ...(input.result === "CORRECT" ? { isCorrect: true } : {}),
    ...(input.result === "INCORRECT" ? { isCorrect: false } : {}),
    ...(input.result === "UNSCORED" ? { isCorrect: null } : {}),
  };
  const [items, totalAttempts, questionKeys, firstAttempts] = await Promise.all([
    prisma.attempt.findMany({
      where,
      orderBy: [{ answeredAt: "desc" }, { id: "desc" }],
      skip: (input.page - 1) * input.pageSize,
      take: input.pageSize,
      select: {
        id: true,
        sessionId: true,
        questionVersionId: true,
        answer: true,
        isCorrect: true,
        responseOrder: true,
        retryCount: true,
        firstAttemptCorrect: true,
        finalResult: true,
        timeSpentMs: true,
        interactionDurationMs: true,
        answerDurationMs: true,
        hintUsed: true,
        answeredAt: true,
        session: {
          select: {
            context: true,
            assignmentId: true,
            assessmentId: true,
            learningStepId: true,
            trainingSessionItem: { select: { id: true } },
            templateVersion: { select: { template: { select: { title: true } } } },
            learningStep: { select: { id: true, stableKey: true, title: true } },
          },
        },
        questionVersion: {
          select: {
            version: true,
            prompt: true,
            options: true,
            correctAnswer: true,
            explanation: true,
            difficulty: true,
            contentVersion: { select: { id: true, contentId: true, title: true, body: true } },
            question: { select: { skill: { select: { code: true, name: true } } } },
          },
        },
      },
    }),
    prisma.attempt.count({ where }),
    prisma.attempt.groupBy({ by: ["sessionId", "questionVersionId"], where }),
    prisma.attempt.groupBy({
      by: ["isCorrect"],
      where: { ...where, responseOrder: 1 },
      _count: true,
    }),
  ]);
  const scoredFirstAttempts = firstAttempts.reduce(
    (count, row) => count + (row.isCorrect === null ? 0 : row._count),
    0,
  );
  const firstCorrect = firstAttempts.find((row) => row.isCorrect === true)?._count ?? 0;
  return {
    items: items.map((item) => ({
      ...item,
      source: item.session.assessmentId
        ? "ASSESSMENT"
        : item.session.assignmentId
          ? "ASSIGNMENT"
          : item.session.trainingSessionItem
            ? "TRAINING"
            : item.session.learningStepId
              ? "LEARNING_PATH"
              : "PRACTICE",
      measuredDurationMs: item.answerDurationMs,
    })),
    page: input.page,
    pageSize: input.pageSize,
    totalAttempts,
    uniqueQuestionCount: questionKeys.length,
    firstAttempt: {
      correct: firstCorrect,
      scored: scoredFirstAttempts,
      accuracy: scoredFirstAttempts ? firstCorrect / scoredFirstAttempts : null,
    },
  };
}
