import {
  EDUCATION_V2_P1_A_CYCLE_V2_MANIFEST,
  EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM,
  p1ACycleV2ContentVersionId,
  p1ACycleV2Id,
  p1ACycleV2QuestionId,
  p1ACycleV2QuestionVersionId,
} from "./education-v2-p1-a-cycle-v2-program.js";
import {
  validateLearningCycleManifest,
  type LearningCycleManifest,
} from "./learning-cycle-manifest.js";

/**
 * Immutable follow-up release for the five editorially approved Cycle 2
 * question corrections. The original Cycle 2 graph stays addressable by its
 * original path code; this release has its own path, question and template
 * version references for new assignments.
 */
export const EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_ID =
  "OKU-EDUCATION-V2-P1-A-MEANING-STRUCTURE-CYCLE-2-APPROVED-REVISION-3";
export const EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_VERSION = 3;
export const EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PATH_CODE =
  "EDUCATION_V2_P1_A_MEANING_STRUCTURE_CYCLE_2_R3_G8_12";
export const EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_STATUS = "PUBLISHED" as const;
export const EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_EXPLICITLY_APPROVED = true as const;

export function isEducationV2P1ACycleV2ApprovedRevisionProductionAssignmentEnabled(): boolean {
  return (
    EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_STATUS === "PUBLISHED" &&
    EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_EXPLICITLY_APPROVED
  );
}

export type ApprovedRevisionGraphState = "MISSING" | "EXISTING" | "CONFLICT";

export function classifyApprovedRevisionGraphState(input: {
  existingCount: number;
  expectedCount: number;
  exact: boolean;
}): ApprovedRevisionGraphState {
  if (input.existingCount === 0) return "MISSING";
  if (input.existingCount !== input.expectedCount || !input.exact) return "CONFLICT";
  return "EXISTING";
}

export function shouldCreateApprovedRevisionGraph(
  state: ApprovedRevisionGraphState,
  dryRun: boolean,
): boolean {
  return !dryRun && state === "MISSING";
}

export const APPROVED_CYCLE_2_QUESTION_KEYS = [
  "p1a-v2-structure-reinforcement-1",
  "p1a-v2-relations-study-3",
  "p1a-v2-relations-reinforcement-1",
  "p1a-v2-assessment-3",
  "p1a-v2-assessment-4",
] as const;

/** These three source-only option edits were not approved and are not emitted. */
export const EXCLUDED_UNAPPROVED_CYCLE_2_OPTION_KEYS = [
  "p1a-v2-evidence-practice-2",
  "p1a-v2-structure-reinforcement-2",
  "p1a-v2-transfer-practice-2",
] as const;

/** Existing Question rows keep their historical skill links for prior results. */
export const APPROVED_CYCLE_2_SKILL_IDENTITY_CHANGES = {
  "p1a-v2-assessment-3": { previousSkillCode: "RC_MAIN_IDEA", approvedSkillCode: "RC_INFERENCE" },
  "p1a-v2-assessment-4": { previousSkillCode: "RC_DETAIL", approvedSkillCode: "RC_INFERENCE" },
} as const;

const revisionPrefix = "edu-v2-p1-a-cycle-2-approved-r3";
const newSkillQuestionKeys = new Set(Object.keys(APPROVED_CYCLE_2_SKILL_IDENTITY_CHANGES));
const approvedQuestionKeySet = new Set<string>(APPROVED_CYCLE_2_QUESTION_KEYS);

const baseQuestions = EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises.flatMap((exercise) =>
  exercise.questions.map((question, index) => ({
    exercise,
    question,
    position: index + 1,
    content: EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.content.find(
      (candidate) => candidate.key === exercise.contentKey,
    )!,
  })),
);
const baseQuestionByKey = new Map(baseQuestions.map((item) => [item.question.key, item]));

function requireQuestion(key: (typeof APPROVED_CYCLE_2_QUESTION_KEYS)[number]) {
  const item = baseQuestionByKey.get(key);
  if (!item) throw new Error(`Onaylı Cycle 2 sorusu kaynak pakette yok: ${key}`);
  return item;
}

export function approvedRevisionQuestionId(questionKey: string): string {
  if (!newSkillQuestionKeys.has(questionKey)) {
    const item = baseQuestionByKey.get(questionKey);
    if (!item) throw new Error(`Cycle 2 soru anahtarı bulunamadı: ${questionKey}`);
    return p1ACycleV2QuestionId(item.exercise.key, questionKey);
  }
  return `${revisionPrefix}-question-${questionKey}`;
}

export function approvedRevisionQuestionVersionId(questionKey: string): string {
  if (!approvedQuestionKeySet.has(questionKey)) {
    throw new Error(`Onaysız Cycle 2 soru revizyonu yayın paketine eklenemez: ${questionKey}`);
  }
  return `${revisionPrefix}-questionVersion-${questionKey}`;
}

export function approvedRevisionQuestionVersionNumber(questionKey: string): number {
  return newSkillQuestionKeys.has(questionKey) ? 1 : 2;
}

export function approvedRevisionQuestionVersionForKey(
  exerciseKey: string,
  questionKey: string,
): string {
  return approvedQuestionKeySet.has(questionKey)
    ? approvedRevisionQuestionVersionId(questionKey)
    : p1ACycleV2QuestionVersionId(exerciseKey, questionKey);
}

export function approvedRevisionQuestionIdentityForKey(
  exerciseKey: string,
  questionKey: string,
): string {
  return approvedQuestionKeySet.has(questionKey)
    ? approvedRevisionQuestionId(questionKey)
    : p1ACycleV2QuestionId(exerciseKey, questionKey);
}

export function approvedRevisionTemplateVersionId(exerciseKey: string): string {
  return `${revisionPrefix}-templateVersion-${exerciseKey}`;
}

export function approvedRevisionAssessmentId(assessmentKey: string): string {
  return `${revisionPrefix}-assessment-${assessmentKey}`;
}

export function approvedRevisionPathId(): string {
  return `${revisionPrefix}-path`;
}

export function approvedRevisionUnitId(unitCode: string): string {
  return `${revisionPrefix}-unit-${unitCode}`;
}

export function approvedRevisionStepId(stepKey: string): string {
  return `${revisionPrefix}-step-${stepKey}`;
}

export const APPROVED_CYCLE_2_QUESTION_REVISIONS = APPROVED_CYCLE_2_QUESTION_KEYS.map((key) => {
  const source = requireQuestion(key);
  const skillChange =
    APPROVED_CYCLE_2_SKILL_IDENTITY_CHANGES[
      key as keyof typeof APPROVED_CYCLE_2_SKILL_IDENTITY_CHANGES
    ];
  return {
    key,
    exerciseKey: source.exercise.key,
    position: source.position,
    contentKey: source.content.key,
    contentId: p1ACycleV2Id("content", source.content.key),
    contentVersionId: p1ACycleV2ContentVersionId(source.content.key),
    questionId: approvedRevisionQuestionId(key),
    questionVersionId: approvedRevisionQuestionVersionId(key),
    questionVersion: approvedRevisionQuestionVersionNumber(key),
    previousSkillCode:
      skillChange?.previousSkillCode ?? source.question.skillCode ?? source.exercise.skillCode,
    skillCode: source.question.skillCode ?? source.exercise.skillCode,
    question: source.question,
  };
});

const revisionQuestionVersionIds = new Map(
  baseQuestions.map(({ exercise, question }) => [
    question.key,
    approvedRevisionQuestionVersionForKey(exercise.key, question.key),
  ]),
);

const exerciseVersionReferences = EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises.map((exercise) => ({
  key: exercise.key,
  versionId: approvedRevisionTemplateVersionId(exercise.key),
  questionVersionIds: exercise.questions.map((question) =>
    revisionQuestionVersionIds.get(question.key)!,
  ),
}));

const assessmentVersionReferences = EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.assessments.map(
  (assessment) => ({
    key: assessment.key,
    versionId: approvedRevisionAssessmentId(assessment.key),
    questionVersionIds: assessment.questionKeys.map((key) => revisionQuestionVersionIds.get(key)!),
  }),
);

const exerciseByKey = new Map(
  EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises.map((exercise) => [exercise.key, exercise]),
);
const assessmentByKey = new Map(
  EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.assessments.map((assessment) => [assessment.key, assessment]),
);

function buildManifest(): LearningCycleManifest {
  const base = EDUCATION_V2_P1_A_CYCLE_V2_MANIFEST;
  const steps = base.steps.map((step) => {
    const exercise = step.exercise ? exerciseByKey.get(step.exercise.key) : undefined;
    const assessment = step.assessment ? assessmentByKey.get(step.assessment.key) : undefined;
    return {
      ...step,
      ...(exercise
        ? {
            exercise: {
              key: exercise.key,
              versionId: approvedRevisionTemplateVersionId(exercise.key),
              questionVersionIds: exercise.questions.map((question) =>
                revisionQuestionVersionIds.get(question.key)!,
              ),
            },
          }
        : {}),
      ...(assessment
        ? {
            assessment: {
              key: assessment.key,
              versionId: approvedRevisionAssessmentId(assessment.key),
              questionVersionIds: assessment.questionKeys.map((key) =>
                revisionQuestionVersionIds.get(key)!,
              ),
            },
          }
        : {}),
    };
  });
  const allQuestionVersionIds = exerciseVersionReferences.flatMap(
    (exercise) => exercise.questionVersionIds ?? [],
  );
  return {
    ...base,
    cycleId: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PATH_CODE,
    cycleVersion: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_VERSION,
    resourceCatalog: {
      ...base.resourceCatalog,
      questionVersionIds: allQuestionVersionIds,
      exerciseVersions: exerciseVersionReferences,
      assessmentVersions: assessmentVersionReferences,
    },
    steps,
  };
}

export const EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM = {
  programId: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_ID,
  content: EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.content,
  exercises: EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises.map((exercise) => ({
    key: exercise.key,
    title: exercise.title,
    templateType: exercise.templateType,
    skillCode: exercise.skillCode,
    contentKey: exercise.contentKey,
  })),
  assessments: EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.assessments.map((assessment) => ({
    key: assessment.key,
    title: assessment.title,
    templateExerciseKey: assessment.templateExerciseKey,
    config: assessment.config,
    questionKeys: assessment.questionKeys,
  })),
  path: {
    ...EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.path,
    code: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PATH_CODE,
  },
} as const;

export const EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST = buildManifest();

export function validateEducationV2P1ACycleV2ApprovedRevision(): readonly string[] {
  const errors = validateLearningCycleManifest(
    EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST,
  ).errors.map((item) => `${item.path}: ${item.message}`);
  const allQuestionIds =
    EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST.resourceCatalog.questionVersionIds;
  if (allQuestionIds.length !== 22 || new Set(allQuestionIds).size !== 22) {
    errors.push("Cycle 2 revision must reference exactly 22 distinct question versions.");
  }
  for (const key of EXCLUDED_UNAPPROVED_CYCLE_2_OPTION_KEYS) {
    const source = baseQuestionByKey.get(key);
    if (
      !source ||
      revisionQuestionVersionIds.get(key) !== p1ACycleV2QuestionVersionId(source.exercise.key, key)
    ) {
      errors.push(`Unapproved Cycle 2 option revision was included: ${key}`);
    }
  }
  return errors;
}
