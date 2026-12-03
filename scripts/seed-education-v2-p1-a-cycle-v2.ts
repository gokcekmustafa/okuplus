import "dotenv/config";
import { Prisma, PrismaClient } from "@prisma/client";
import {
  parseTrainingExerciseVersionConfig,
  type TrainingExerciseVersionConfig,
} from "../src/modules/training/exercise-contract.js";
import {
  assertApprovedTargetFingerprint,
  assertCatalogEnvironmentSafety,
  assertLiveCatalogTargetIdentity,
  assertSameCatalogDatabaseTarget,
  parseCatalogTargetUrl,
  type CatalogTarget,
} from "../src/curriculum/catalog-target-verification.js";
import {
  CYCLE_V2_LEARNING_OUTCOMES,
  EDUCATION_V2_P1_A_CYCLE_V2_ID,
  EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM,
  EDUCATION_V2_P1_A_CYCLE_V2_VERSION,
  isEducationV2P1ACycleV2ProductionAssignmentEnabled,
  p1ACycleV2Id,
  p1ACycleV2QuestionId,
  p1ACycleV2QuestionVersionId,
  p1ACycleV2TemplateId,
  p1ACycleV2TemplateVersionId,
  p1ACycleV2ContentVersionId,
  p1ACycleV2AssessmentId,
  p1ACycleV2StepId,
  p1ACycleV2UnitId,
} from "../src/curriculum/education-v2-p1-a-cycle-v2-program.js";
import {
  APPROVED_CYCLE_2_QUESTION_REVISIONS,
  APPROVED_CYCLE_2_SKILL_IDENTITY_CHANGES,
  classifyApprovedRevisionGraphState,
  EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_ID,
  EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST,
  EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PATH_CODE,
  EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM,
  EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_VERSION,
  EXCLUDED_UNAPPROVED_CYCLE_2_OPTION_KEYS,
  isEducationV2P1ACycleV2ApprovedRevisionProductionAssignmentEnabled,
  approvedRevisionAssessmentId,
  approvedRevisionPathId,
  approvedRevisionQuestionIdentityForKey,
  approvedRevisionQuestionVersionForKey,
  approvedRevisionQuestionVersionNumber,
  approvedRevisionStepId,
  approvedRevisionTemplateVersionId,
  approvedRevisionUnitId,
  validateEducationV2P1ACycleV2ApprovedRevision,
  shouldCreateApprovedRevisionGraph,
} from "../src/curriculum/education-v2-p1-a-cycle-v2-approved-revision.js";
import { buildSeedLearningSkillContext } from "../src/curriculum/learning-step-skill-link.js";
import {
  compareContentSkillLinks,
  ensureContentSkillLinks,
  expectedContentSkillLinks,
  inspectContentSkillLinks,
} from "../src/curriculum/content-skill-link-repair.js";

const args = new Set(process.argv.slice(2));
const dryRun = !args.has("--apply") || args.has("--dry-run");
const approvedRevisionV3Mode = args.has("--approved-revision-v3");
const TARGET_ENV = "EDUCATION_V2_P1_A_CYCLE_V2_ENVIRONMENT";
const DATABASE_ENV = "EDUCATION_V2_P1_A_CYCLE_V2_DATABASE_URL";
const PRODUCTION_DATABASE_ENV = "EDUCATION_V2_P1_A_CYCLE_V2_PRODUCTION_DATABASE_URL";
const PRODUCTION_DATABASE_NAME_ENV = "EDUCATION_V2_P1_A_CYCLE_V2_PRODUCTION_DATABASE_NAME";
const PRODUCTION_DATABASE_HOST_ENV = "EDUCATION_V2_P1_A_CYCLE_V2_PRODUCTION_DATABASE_HOST";
const PRODUCTION_RELEASE_ID_ENV = "EDUCATION_V2_P1_A_CYCLE_V2_PRODUCTION_RELEASE_ID";
const PRODUCTION_APPROVAL_ENV = "EDUCATION_V2_P1_A_CYCLE_V2_PRODUCTION_APPROVAL";
const APPROVED_FINGERPRINT_ENV = "EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_TARGET_FINGERPRINT";
const PRODUCTION_BACKUP_CONFIRMATION_ENV = "EDUCATION_V2_P1_A_CYCLE_V2_BACKUP_CONFIRMATION";
const PRODUCTION_APPLY_MODE_ENV = "EDUCATION_V2_P1_A_CYCLE_V2_PRODUCTION_APPLY_MODE";
const PRODUCTION_NO_BACKUP_RISK_ACCEPTANCE_ENV =
  "EDUCATION_V2_P1_A_CYCLE_V2_NO_BACKUP_RISK_ACCEPTANCE";
const PRODUCTION_CONFIRMATION = approvedRevisionV3Mode
  ? "I_HAVE_REVIEWED_EDUCATION_V2_P1_A_CYCLE_2_APPROVED_REVISION_3_PRODUCTION_RELEASE"
  : "I_HAVE_REVIEWED_EDUCATION_V2_P1_A_CYCLE_V2_PRODUCTION_EDITORIAL_RELEASE";
const BACKUP_CONFIRMATION = "I_HAVE_VERIFIED_PRODUCTION_BACKUP_AND_ROLLBACK";
const R3_NO_BACKUP_APPLY_MODE = "APPLY_NO_VERIFIED_BACKUP_OWNER_ACCEPTED";
const R3_NO_BACKUP_CONFIRMATION = "NO_VERIFIED_PRODUCTION_BACKUP";
const R3_NO_BACKUP_RISK_ACCEPTANCE =
  "I_ACCEPT_THE_RISK_OF_APPLYING_EDUCATION_V2_P1_A_CYCLE_2_APPROVED_REVISION_3_WITHOUT_A_VERIFIED_PRODUCTION_BACKUP";

type TargetEnvironment = "TEST" | "PRODUCTION";
type Target = CatalogTarget & { approvedTarget: CatalogTarget; approvedFingerprint: string };
type Program = typeof EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM;
type Plan = {
  content: Program["content"][number];
  contentId: string;
  contentVersionId: string;
  skillId: string;
  curriculumSkills: Array<{ code: string; id: string }>;
  exercise?: Program["exercises"][number];
  exerciseTemplateId?: string;
  exerciseTemplateVersionId?: string;
  questions: Array<{
    id: string;
    versionId: string;
    question: Program["exercises"][number]["questions"][number];
    position: number;
    skillId: string;
  }>;
};
type Identity = { database: string; db_user: string; host: string | null; port: number | null };

function fail(message: string): never {
  throw new Error(`Education V2 P1-A Cycle 2 seed reddedildi: ${message}`);
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) fail(`${name} gerekli`);
  return value;
}

function asJson(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

function wordCount(body: string): number {
  return body.trim().split(/\s+/u).filter(Boolean).length;
}

function readTarget(): Target | null {
  const environment = process.env[TARGET_ENV]?.trim().toUpperCase();
  const rawUrl =
    process.env[environment === "PRODUCTION" ? PRODUCTION_DATABASE_ENV : DATABASE_ENV]?.trim();
  if (dryRun && !rawUrl && environment !== "PRODUCTION") return null;
  if (environment !== "TEST" && environment !== "PRODUCTION") {
    fail(`${TARGET_ENV}=TEST veya açıkça korunan PRODUCTION olmalı`);
  }
  if (!rawUrl) {
    fail(`${environment === "PRODUCTION" ? PRODUCTION_DATABASE_ENV : DATABASE_ENV} gerekli`);
  }

  const target = parseCatalogTargetUrl(rawUrl, environment as TargetEnvironment);
  const approvedUrl = required("DB_FINGERPRINT_DATABASE_URL");
  const approvedFingerprint = required(APPROVED_FINGERPRINT_ENV);
  const approvedTarget = parseCatalogTargetUrl(approvedUrl, environment as TargetEnvironment);
  assertCatalogEnvironmentSafety(target, { rejectTestDatabase: true });
  assertCatalogEnvironmentSafety(approvedTarget, { rejectTestDatabase: true });
  assertSameCatalogDatabaseTarget(approvedTarget, target);

  if (environment === "TEST" && target.database !== "oku_plus_test") {
    fail(`TEST hedefi oku_plus_test olmalı: ${target.database}`);
  }
  if (environment === "PRODUCTION") {
    const expectedDatabase = required(PRODUCTION_DATABASE_NAME_ENV);
    const expectedHost = required(PRODUCTION_DATABASE_HOST_ENV).toLowerCase().replace(/\.$/u, "");
    const releaseId = required(PRODUCTION_RELEASE_ID_ENV);
    if (approvedRevisionV3Mode && releaseId !== EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_ID) {
      fail(`production release id=${EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_ID} gerekli`);
    }
    if (target.database !== expectedDatabase || target.host !== expectedHost) {
      fail("production database kimliği beklenen Cycle 2 hedefiyle eşleşmiyor");
    }
    if (!dryRun && process.env[PRODUCTION_APPROVAL_ENV] !== PRODUCTION_CONFIRMATION) {
      fail(`production editorial approval=${PRODUCTION_CONFIRMATION} gerekli`);
    }
    if (!dryRun) {
      const applyMode = process.env[PRODUCTION_APPLY_MODE_ENV]?.trim();
      const backupConfirmation = process.env[PRODUCTION_BACKUP_CONFIRMATION_ENV]?.trim();
      const riskAcceptance = process.env[PRODUCTION_NO_BACKUP_RISK_ACCEPTANCE_ENV]?.trim();
      if (applyMode === R3_NO_BACKUP_APPLY_MODE) {
        if (!approvedRevisionV3Mode) {
          fail("yedeksiz risk kabulü yalnızca Cycle 2 R3 için kullanılabilir");
        }
        if (backupConfirmation !== R3_NO_BACKUP_CONFIRMATION) {
          fail(`production backup durumu açıkça ${R3_NO_BACKUP_CONFIRMATION} olmalı`);
        }
        if (riskAcceptance !== R3_NO_BACKUP_RISK_ACCEPTANCE) {
          fail("Cycle 2 R3 yedeksiz yayın riskinin ayrı ürün sahibi kabulü gerekli");
        }
      } else {
        if (backupConfirmation !== BACKUP_CONFIRMATION) {
          fail(`production backup/rollback confirmation=${BACKUP_CONFIRMATION} gerekli`);
        }
        if (riskAcceptance) {
          fail("yedeksiz yayın risk kabulü yalnızca özel Cycle 2 R3 modunda kullanılabilir");
        }
      }
    }
  }
  return { ...target, approvedTarget, approvedFingerprint };
}

async function readIdentity(prisma: PrismaClient): Promise<Identity> {
  const rows = await prisma.$queryRaw<Identity[]>`
    SELECT current_database() AS database,
           current_user AS db_user,
           inet_server_addr()::text AS host,
           inet_server_port() AS port
  `;
  const identity = rows[0];
  if (!identity) fail("database kimliği okunamadı");
  return identity;
}

async function verifyTarget(
  prisma: PrismaClient,
  target: Target,
  identity: Identity,
): Promise<void> {
  assertLiveCatalogTargetIdentity(target, identity);
  const approvedPrisma = new PrismaClient({
    datasources: { db: { url: target.approvedTarget.url } },
  });
  try {
    await approvedPrisma.$connect();
    const approvedIdentity = await readIdentity(approvedPrisma);
    assertLiveCatalogTargetIdentity(target.approvedTarget, approvedIdentity);
    assertApprovedTargetFingerprint(
      target.approvedTarget,
      approvedIdentity,
      target.approvedFingerprint,
    );
  } finally {
    await approvedPrisma.$disconnect();
  }
}

function planRecords(skills: Array<{ id: string; code: string }>): Plan[] {
  const skillByCode = new Map(skills.map((skill) => [skill.code, skill.id]));
  const skillCodeById = new Map(skills.map((skill) => [skill.id, skill.code]));
  const skillContext = buildSeedLearningSkillContext({
    outcomes: CYCLE_V2_LEARNING_OUTCOMES,
    steps: flattenedSteps(),
    skillIdByCode: skillByCode,
    exerciseContentKeyByKey: new Map(
      EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises.map((exercise) => [
        exercise.key,
        exercise.contentKey,
      ]),
    ),
    assessmentExerciseKeyByKey: new Map(
      EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.assessments.map((assessment) => [
        assessment.key,
        assessment.templateExerciseKey,
      ]),
    ),
  });
  return EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.content.map((content) => {
    const skillId = skillByCode.get(content.skillCode);
    if (!skillId) fail(`gerekli mevcut skill bulunamadı: ${content.skillCode}`);
    const exercise = EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises.find(
      (candidate) => candidate.contentKey === content.key,
    );
    const questions = exercise
      ? exercise.questions.map((candidate, position) => {
          const questionSkillCode = candidate.skillCode ?? content.skillCode;
          const questionSkillId = skillByCode.get(questionSkillCode);
          if (!questionSkillId) {
            fail(
              `soru için gerekli mevcut skill bulunamadı: ${candidate.key} -> ${questionSkillCode}`,
            );
          }
          return {
            id: p1ACycleV2QuestionId(exercise.key, candidate.key),
            versionId: p1ACycleV2QuestionVersionId(exercise.key, candidate.key),
            question: candidate,
            position,
            skillId: questionSkillId,
          };
        })
      : [];
    const linkedSkillIds = skillContext.skillIdsByContentKey.get(content.key) ?? [];
    const curriculumSkills = [
      ...new Map(
        [
          { code: content.skillCode, id: skillId },
          ...linkedSkillIds.map((id) => ({ code: skillCodeById.get(id) ?? "", id })),
        ].map((skill) => [skill.id, skill]),
      ).values(),
    ];
    if (curriculumSkills.some((skill) => !skill.code))
      fail(`Cycle 2 kazanım becerisi içerikle eşlenemiyor: ${content.key}`);
    return {
      content,
      contentId: p1ACycleV2Id("content", content.key),
      contentVersionId: p1ACycleV2ContentVersionId(content.key),
      skillId,
      curriculumSkills,
      exercise,
      exerciseTemplateId: exercise ? p1ACycleV2TemplateId(exercise.key) : undefined,
      exerciseTemplateVersionId: exercise ? p1ACycleV2TemplateVersionId(exercise.key) : undefined,
      questions,
    };
  });
}

function answerFor(question: Plan["questions"][number]["question"]): Prisma.InputJsonValue {
  return {
    type: "MULTIPLE_CHOICE",
    correctOptionIds: [question.correctOptionId],
    allowMultiple: false,
    partialCredit: false,
  };
}

function runtimeVersionConfig(
  exercise: NonNullable<Plan["exercise"]>,
): TrainingExerciseVersionConfig {
  try {
    return parseTrainingExerciseVersionConfig(exercise.contract);
  } catch {
    fail(`Cycle 2 exercise version config geçersiz veya renderer tanımı eksik: ${exercise.key}`);
  }
}

function templateConfig(exercise: NonNullable<Plan["exercise"]>): Prisma.InputJsonValue {
  const config = runtimeVersionConfig(exercise);
  return {
    programId: EDUCATION_V2_P1_A_CYCLE_V2_ID,
    stableKey: `EDU-V2-P1-A-CYCLE-2-${exercise.key.toUpperCase().replaceAll("-", "_")}`,
    version: EDUCATION_V2_P1_A_CYCLE_V2_VERSION,
    competency: config.competency,
    rendererKey: config.rendererKey,
    contentKey: exercise.contentKey,
  };
}

function assessmentConfig(assessment: Program["assessments"][number]): Prisma.InputJsonValue {
  const exercise = EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises.find(
    (candidate) => candidate.key === assessment.templateExerciseKey,
  );
  if (!exercise) fail(`assessment template bulunamadı: ${assessment.key}`);
  return {
    programId: EDUCATION_V2_P1_A_CYCLE_V2_ID,
    templateId: p1ACycleV2TemplateId(exercise.key),
    templateVersionId: p1ACycleV2TemplateVersionId(exercise.key),
    questionCount: assessment.config.questionCount,
    minimumScorableCount: assessment.config.minimumScorableCount,
    minimumAnsweredCount: assessment.config.minimumAnsweredCount,
    completionMinimumScore: assessment.config.completionMinimumScore,
  };
}

function flattenedSteps() {
  return EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.path.units.flatMap((unit) => unit.steps);
}

async function graphState(
  tx: Prisma.TransactionClient,
  plans: Plan[],
): Promise<"MISSING" | "EXISTING" | "SKILL_LINKS_MISSING" | "CONFLICT"> {
  const contentIds = plans.map((plan) => plan.contentId);
  const contentVersionIds = plans.map((plan) => plan.contentVersionId);
  const templateIds = plans.flatMap((plan) =>
    plan.exerciseTemplateId ? [plan.exerciseTemplateId] : [],
  );
  const templateVersionIds = plans.flatMap((plan) =>
    plan.exerciseTemplateVersionId ? [plan.exerciseTemplateVersionId] : [],
  );
  const questionIds = plans.flatMap((plan) => plan.questions.map((question) => question.id));
  const questionVersionIds = plans.flatMap((plan) =>
    plan.questions.map((question) => question.versionId),
  );
  const assessmentIds = EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.assessments.map((assessment) =>
    p1ACycleV2AssessmentId(assessment.key),
  );
  const pathId = p1ACycleV2Id("path", EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.path.code);
  const unitIds = EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.path.units.map((unit) =>
    p1ACycleV2UnitId(unit.code),
  );
  const stepIds = flattenedSteps().map((step) => p1ACycleV2StepId(step.key));

  const [
    contents,
    versions,
    contentSkills,
    templates,
    templateVersions,
    templateContents,
    templateQuestions,
    questions,
    questionVersions,
    assessments,
    paths,
    units,
    steps,
  ] = await Promise.all([
    tx.content.findMany({
      where: { id: { in: contentIds } },
      select: { id: true, tenantId: true, status: true, currentVersionId: true },
    }),
    tx.contentVersion.findMany({
      where: { id: { in: contentVersionIds } },
      select: { id: true, contentId: true, status: true },
    }),
    tx.contentSkill.findMany({
      where: { contentId: { in: contentIds } },
      select: { contentId: true, skillId: true },
    }),
    tx.exerciseTemplate.findMany({
      where: { id: { in: templateIds } },
      select: { id: true, tenantId: true, status: true },
    }),
    tx.exerciseTemplateVersion.findMany({
      where: { id: { in: templateVersionIds } },
      select: { id: true, templateId: true, status: true },
    }),
    tx.exerciseTemplateVersionContent.findMany({
      where: { templateVersionId: { in: templateVersionIds } },
      select: { templateVersionId: true, contentVersionId: true },
    }),
    tx.exerciseTemplateVersionQuestion.findMany({
      where: { templateVersionId: { in: templateVersionIds } },
      select: {
        templateVersionId: true,
        questionVersionId: true,
        questionId: true,
        position: true,
      },
    }),
    tx.question.findMany({
      where: { id: { in: questionIds } },
      select: { id: true, contentId: true, skillId: true, status: true },
    }),
    tx.questionVersion.findMany({
      where: { id: { in: questionVersionIds } },
      select: { id: true, questionId: true, contentVersionId: true, status: true },
    }),
    tx.assessment.findMany({
      where: { id: { in: assessmentIds } },
      select: { id: true, tenantId: true, status: true },
    }),
    tx.learningPath.findMany({
      where: { id: pathId },
      select: {
        id: true,
        tenantId: true,
        code: true,
        area: true,
        levelId: true,
        status: true,
        version: true,
      },
    }),
    tx.learningUnit.findMany({
      where: { id: { in: unitIds } },
      select: { id: true, tenantId: true, pathId: true, code: true, position: true, status: true },
    }),
    tx.learningStep.findMany({
      where: { id: { in: stepIds } },
      select: {
        id: true,
        tenantId: true,
        unitId: true,
        stableKey: true,
        type: true,
        status: true,
        isActive: true,
        contentVersionId: true,
        exerciseTemplateVersionId: true,
        assessmentId: true,
        prerequisiteStepId: true,
      },
    }),
  ]);
  const existingCount =
    contents.length +
    versions.length +
    templates.length +
    templateVersions.length +
    questions.length +
    questionVersions.length +
    assessments.length +
    paths.length +
    units.length +
    steps.length;
  if (existingCount === 0) return "MISSING";

  const expectedCount =
    contentIds.length +
    contentVersionIds.length +
    templateIds.length +
    templateVersionIds.length +
    questionIds.length +
    questionVersionIds.length +
    assessmentIds.length +
    1 +
    unitIds.length +
    stepIds.length;
  if (existingCount !== expectedCount) return "CONFLICT";

  const skillLinkComparison = compareContentSkillLinks(
    expectedContentSkillLinks(plans),
    contentSkills,
  );
  if (skillLinkComparison.state === "CONFLICT") return "CONFLICT";

  const contentById = new Map(contents.map((item) => [item.id, item]));
  const versionById = new Map(versions.map((item) => [item.id, item]));
  const templateById = new Map(templates.map((item) => [item.id, item]));
  const templateVersionById = new Map(templateVersions.map((item) => [item.id, item]));
  const questionById = new Map(questions.map((item) => [item.id, item]));
  const questionVersionById = new Map(questionVersions.map((item) => [item.id, item]));
  const unitById = new Map(units.map((item) => [item.id, item]));
  const stepByKey = new Map(steps.map((item) => [item.stableKey, item]));
  const expectedStepByKey = new Map(flattenedSteps().map((step) => [step.key, step]));
  const path = paths[0];
  const graphIsPublished =
    path?.version === EDUCATION_V2_P1_A_CYCLE_V2_VERSION &&
    path.tenantId === null &&
    path.code === EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.path.code &&
    path.area === "READING_COMPREHENSION" &&
    path.levelId === null &&
    path.status === "PUBLISHED" &&
    contents.every((item) => item.tenantId === null && item.status === "PUBLISHED") &&
    versions.every((item) => item.status === "PUBLISHED") &&
    templates.every((item) => item.tenantId === null && item.status === "PUBLISHED") &&
    templateVersions.every((item) => item.status === "PUBLISHED") &&
    questions.every((item) => item.status === "PUBLISHED") &&
    questionVersions.every((item) => item.status === "PUBLISHED") &&
    assessments.every((item) => item.tenantId === null && item.status === "PUBLISHED") &&
    units.every((item) => {
      const expected = EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.path.units.find(
        (unit) => p1ACycleV2UnitId(unit.code) === item.id,
      );
      return (
        expected !== undefined &&
        item.tenantId === null &&
        item.pathId === pathId &&
        item.code === expected.code &&
        item.position === expected.position &&
        item.status === "PUBLISHED"
      );
    }) &&
    steps.every((item) => {
      const expected = expectedStepByKey.get(
        item.stableKey.replace(`${EDUCATION_V2_P1_A_CYCLE_V2_ID}:`, ""),
      );
      const expectedUnit = expected
        ? EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.path.units.find((unit) =>
            unit.steps.some((step) => step.key === expected.key),
          )
        : undefined;
      const expectedPreviousKey = expected?.prerequisiteStepKeys?.[0];
      const expectedPreviousId = expectedPreviousKey
        ? stepByKey.get(`${EDUCATION_V2_P1_A_CYCLE_V2_ID}:${expectedPreviousKey}`)?.id
        : null;
      return (
        expected !== undefined &&
        item.tenantId === null &&
        unitById.get(item.unitId)?.code === expectedUnit?.code &&
        item.stableKey === `${EDUCATION_V2_P1_A_CYCLE_V2_ID}:${expected.key}` &&
        item.type === expected.type &&
        item.status === "PUBLISHED" &&
        item.isActive &&
        item.contentVersionId ===
          (expected.contentKey ? p1ACycleV2ContentVersionId(expected.contentKey) : null) &&
        item.exerciseTemplateVersionId ===
          (expected.exerciseKey ? p1ACycleV2TemplateVersionId(expected.exerciseKey) : null) &&
        item.assessmentId ===
          (expected.assessmentKey ? p1ACycleV2AssessmentId(expected.assessmentKey) : null) &&
        item.prerequisiteStepId === expectedPreviousId
      );
    }) &&
    templateContents.length === templateVersionIds.length &&
    templateContents.every((item) => {
      const plan = plans.find(
        (candidate) => candidate.exerciseTemplateVersionId === item.templateVersionId,
      );
      return plan?.contentVersionId === item.contentVersionId;
    }) &&
    templateQuestions.length === questionVersionIds.length &&
    templateQuestions.every((item) => {
      const plan = plans.find(
        (candidate) => candidate.exerciseTemplateVersionId === item.templateVersionId,
      );
      const question = plan?.questions.find(
        (candidate) => candidate.versionId === item.questionVersionId,
      );
      return (
        question !== undefined &&
        question.id === item.questionId &&
        question.position === item.position
      );
    }) &&
    plans.every((plan) => {
      const content = contentById.get(plan.contentId);
      const version = versionById.get(plan.contentVersionId);
      const template = plan.exerciseTemplateId
        ? templateById.get(plan.exerciseTemplateId)
        : undefined;
      const templateVersion = plan.exerciseTemplateVersionId
        ? templateVersionById.get(plan.exerciseTemplateVersionId)
        : undefined;
      return (
        content?.currentVersionId === plan.contentVersionId &&
        version?.contentId === plan.contentId &&
        (!plan.exerciseTemplateId || template?.status === "PUBLISHED") &&
        (!plan.exerciseTemplateVersionId ||
          templateVersion?.templateId === plan.exerciseTemplateId) &&
        plan.questions.every((question) => {
          const row = questionById.get(question.id);
          const rowVersion = questionVersionById.get(question.versionId);
          return (
            row?.contentId === plan.contentId &&
            row.skillId === question.skillId &&
            rowVersion?.questionId === question.id &&
            rowVersion.contentVersionId === plan.contentVersionId
          );
        })
      );
    });
  return graphIsPublished
    ? skillLinkComparison.state === "MISSING"
      ? "SKILL_LINKS_MISSING"
      : "EXISTING"
    : "CONFLICT";
}

async function repairMissingContentSkillLinks(
  tx: Prisma.TransactionClient,
  plans: readonly Plan[],
): Promise<number> {
  const result = await ensureContentSkillLinks(tx.contentSkill, expectedContentSkillLinks(plans));
  if (result.state === "CONFLICT")
    fail("mevcut ContentSkill ilişkileri kaynak planıyla çelişiyor; otomatik değişiklik yapılmadı");
  return result.insertedCount;
}

async function createContentGraph(tx: Prisma.TransactionClient, plans: Plan[]): Promise<void> {
  const publishedAt = new Date();
  for (const plan of plans) {
    const content = await tx.content.create({
      data: {
        id: plan.contentId,
        tenantId: null,
        type: "PASSAGE",
        title: plan.content.title,
        difficulty: plan.content.difficulty,
        status: "DRAFT",
        metadata: asJson({
          programId: EDUCATION_V2_P1_A_CYCLE_V2_ID,
          contentKey: plan.content.key,
        }),
      },
    });
    const version = await tx.contentVersion.create({
      data: {
        id: plan.contentVersionId,
        contentId: content.id,
        version: 1,
        title: plan.content.title,
        body: plan.content.body,
        wordCount: wordCount(plan.content.body),
        license: "Özgün OkuPratik eğitim içeriği.",
        changelog: `${EDUCATION_V2_P1_A_CYCLE_V2_ID}; contentKey=${plan.content.key}`,
        metadata: asJson({
          programId: EDUCATION_V2_P1_A_CYCLE_V2_ID,
          contractVersion: EDUCATION_V2_P1_A_CYCLE_V2_VERSION,
          lessonType: plan.content.lesson ? "LEARNING_LESSON" : "LEARNING_EXERCISE",
          skillCode: plan.content.skillCode,
          objective: plan.content.lesson?.objective ?? plan.content.body,
          explanation: plan.content.lesson?.explanation ?? plan.content.body,
          workedExample: plan.content.lesson?.workedExample ?? "Metindeki kanıtı soruyla eşleştir.",
          guidedPractice:
            plan.content.lesson?.guidedPractice ?? "Soruyu oku, metne dön ve kanıtı seç.",
          exerciseTemplateVersionId: plan.exerciseTemplateVersionId ?? null,
          completionLabel: "Dersi tamamladım",
          area: "READING_COMPREHENSION",
          routeFamily: "P1-A-CYCLE-2",
        }),
        status: "DRAFT",
      },
    });
    for (const skill of plan.curriculumSkills) {
      await tx.contentSkill.create({ data: { contentId: content.id, skillId: skill.id } });
    }

    const questionVersionByKey = new Map<string, { id: string; questionId: string }>();
    for (const planned of plan.questions) {
      const question = await tx.question.create({
        data: {
          id: planned.id,
          contentId: content.id,
          position: planned.position,
          type: "MULTIPLE_CHOICE",
          skillId: planned.skillId,
          status: "DRAFT",
          metadata: asJson({ programId: EDUCATION_V2_P1_A_CYCLE_V2_ID }),
        },
      });
      const questionVersion = await tx.questionVersion.create({
        data: {
          id: planned.versionId,
          questionId: question.id,
          contentVersionId: version.id,
          version: 1,
          prompt: planned.question.prompt,
          options: asJson(planned.question.options),
          correctAnswer: answerFor(planned.question),
          explanation: planned.question.explanation,
          hint: planned.question.hint,
          difficulty: planned.question.difficulty,
          status: "DRAFT",
          generationMetadata: asJson({ programId: EDUCATION_V2_P1_A_CYCLE_V2_ID }),
        },
      });
      questionVersionByKey.set(planned.question.key, {
        id: questionVersion.id,
        questionId: question.id,
      });
    }

    if (plan.exercise && plan.exerciseTemplateId && plan.exerciseTemplateVersionId) {
      const template = await tx.exerciseTemplate.create({
        data: {
          id: plan.exerciseTemplateId,
          tenantId: null,
          title: plan.exercise.title,
          type: plan.exercise.templateType,
          skillId: plan.skillId,
          contentId: content.id,
          config: templateConfig(plan.exercise),
          status: "DRAFT",
        },
      });
      const templateVersion = await tx.exerciseTemplateVersion.create({
        data: {
          id: plan.exerciseTemplateVersionId,
          templateId: template.id,
          version: 1,
          config: asJson(runtimeVersionConfig(plan.exercise)),
          status: "DRAFT",
        },
      });
      await tx.exerciseTemplateVersionContent.create({
        data: { templateVersionId: templateVersion.id, contentVersionId: version.id, position: 0 },
      });
      await tx.exerciseTemplateVersionQuestion.createMany({
        data: plan.questions.map((planned) => {
          const questionVersion = questionVersionByKey.get(planned.question.key);
          if (!questionVersion) fail(`question version bulunamadı: ${planned.question.key}`);
          return {
            templateVersionId: templateVersion.id,
            questionVersionId: questionVersion.id,
            questionId: questionVersion.questionId,
            position: planned.position,
          };
        }),
      });
    }

    await tx.contentVersion.update({
      where: { id: version.id },
      data: { status: "PUBLISHED", publishedAt },
    });
    await tx.content.update({
      where: { id: content.id },
      data: { currentVersionId: version.id, status: "PUBLISHED" },
    });
    await tx.questionVersion.updateMany({
      where: { questionId: { in: plan.questions.map((question) => question.id) } },
      data: { status: "PUBLISHED", publishedAt },
    });
    await tx.question.updateMany({
      where: { id: { in: plan.questions.map((question) => question.id) } },
      data: { status: "PUBLISHED" },
    });
    if (plan.exerciseTemplateId && plan.exerciseTemplateVersionId) {
      await tx.exerciseTemplateVersion.update({
        where: { id: plan.exerciseTemplateVersionId },
        data: { status: "PUBLISHED", publishedAt },
      });
      await tx.exerciseTemplate.update({
        where: { id: plan.exerciseTemplateId },
        data: { status: "PUBLISHED" },
      });
    }
  }

  for (const assessment of EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.assessments) {
    await tx.assessment.create({
      data: {
        id: p1ACycleV2AssessmentId(assessment.key),
        tenantId: null,
        title: assessment.title,
        type: "DIAGNOSTIC",
        config: assessmentConfig(assessment),
        status: "PUBLISHED",
      },
    });
  }
}

async function createLearningPath(tx: Prisma.TransactionClient): Promise<void> {
  const path = EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.path;
  const pathId = p1ACycleV2Id("path", path.code);
  await tx.learningPath.create({
    data: {
      id: pathId,
      tenantId: null,
      code: path.code,
      title: path.title,
      area: path.area,
      levelId: null,
      version: EDUCATION_V2_P1_A_CYCLE_V2_VERSION,
      status: "PUBLISHED",
    },
  });
  const steps = flattenedSteps();
  const stepIdByKey = new Map(steps.map((step) => [step.key, p1ACycleV2StepId(step.key)]));
  const contentVersionByKey = new Map(
    EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.content.map((content) => [
      content.key,
      p1ACycleV2ContentVersionId(content.key),
    ]),
  );
  const templateVersionByKey = new Map(
    EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises.map((exercise) => [
      exercise.key,
      p1ACycleV2TemplateVersionId(exercise.key),
    ]),
  );
  const assessmentByKey = new Map(
    EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.assessments.map((assessment) => [
      assessment.key,
      p1ACycleV2AssessmentId(assessment.key),
    ]),
  );
  const skillByContentKey = new Map(
    EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.content.map((content) => [content.key, content.skillCode]),
  );
  const skills = await tx.skill.findMany({
    where: { code: { in: [...new Set(skillByContentKey.values())] } },
    select: { id: true, code: true },
  });
  const skillIdByCode = new Map(skills.map((skill) => [skill.code, skill.id]));

  for (const unit of path.units) {
    const unitId = p1ACycleV2UnitId(unit.code);
    await tx.learningUnit.create({
      data: {
        id: unitId,
        tenantId: null,
        pathId,
        code: unit.code,
        title: unit.title,
        position: unit.position,
        status: "PUBLISHED",
      },
    });
    for (const [index, step] of unit.steps.entries()) {
      const contentVersionId = step.contentKey
        ? contentVersionByKey.get(step.contentKey)
        : undefined;
      const templateVersionId = step.exerciseKey
        ? templateVersionByKey.get(step.exerciseKey)
        : undefined;
      const assessmentId = step.assessmentKey ? assessmentByKey.get(step.assessmentKey) : undefined;
      const prerequisites = step.prerequisiteStepKeys ?? [];
      const prerequisiteStepIds = prerequisites.map((key) => {
        const id = stepIdByKey.get(key);
        if (!id) fail(`Cycle 2 prerequisite step bulunamadı: ${step.key} -> ${key}`);
        return id;
      });
      if (step.type === "TEACHING" && !contentVersionId) {
        fail(`Cycle 2 teaching content eksik: ${step.key}`);
      }
      if (["SMALL_STUDY", "PRACTICE", "REINFORCEMENT"].includes(step.type) && !templateVersionId) {
        fail(`Cycle 2 exercise version eksik: ${step.key}`);
      }
      if (step.type === "ASSESSMENT" && !assessmentId)
        fail(`Cycle 2 assessment eksik: ${step.key}`);
      const exercise = step.exerciseKey
        ? EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises.find((item) => item.key === step.exerciseKey)
        : undefined;
      const skillCode =
        (step.contentKey && skillByContentKey.get(step.contentKey)) ||
        (exercise && skillByContentKey.get(exercise.contentKey));
      const skillId = skillCode ? skillIdByCode.get(skillCode) : undefined;
      if (skillCode && !skillId) fail(`Cycle 2 için mevcut skill bulunamadı: ${skillCode}`);
      await tx.learningStep.create({
        data: {
          id: p1ACycleV2StepId(step.key),
          tenantId: null,
          unitId,
          stableKey: `${EDUCATION_V2_P1_A_CYCLE_V2_ID}:${step.key}`,
          title: step.title,
          position: index + 1,
          type: step.type,
          source: "SYSTEM_DRIVEN",
          status: "PUBLISHED",
          isActive: true,
          contentVersionId,
          exerciseTemplateVersionId: templateVersionId,
          assessmentId,
          skillId,
          prerequisiteStepId: prerequisiteStepIds[0] ?? null,
          completionRule: asJson({
            ...(step.completionRule ?? {}),
            ...(prerequisiteStepIds.length ? { prerequisiteStepIds } : {}),
          }),
          metadata: asJson({
            programId: EDUCATION_V2_P1_A_CYCLE_V2_ID,
            cycleVersion: EDUCATION_V2_P1_A_CYCLE_V2_VERSION,
            routeFamily: "P1-A",
            area: path.area,
            unitCode: unit.code,
            stepType: step.type,
            skillCode: skillCode ?? null,
          }),
        },
      });
    }
  }
}

type ApprovedRevisionQuestion = (typeof APPROVED_CYCLE_2_QUESTION_REVISIONS)[number];
type ApprovedRevisionQuestionPlan = {
  key: string;
  exerciseKey: string;
  position: number;
  contentKey: string;
  contentId: string;
  contentVersionId: string;
  questionId: string;
  questionVersionId: string;
  questionVersion: number;
  skillCode: string;
  previousSkillCode: string;
  skillId: string;
  isNewQuestionIdentity: boolean;
  question: Program["exercises"][number]["questions"][number];
};
type ApprovedRevisionExercisePlan = {
  exercise: Program["exercises"][number];
  contentId: string;
  contentVersionId: string;
  templateId: string;
  templateVersionId: string;
  config: TrainingExerciseVersionConfig;
  questions: Array<{
    key: string;
    questionId: string;
    questionVersionId: string;
    position: number;
    approvedRevision?: ApprovedRevisionQuestionPlan;
  }>;
};
type ApprovedRevisionPlan = {
  questions: ApprovedRevisionQuestionPlan[];
  exercises: ApprovedRevisionExercisePlan[];
  pathId: string;
  unitIds: string[];
  stepIds: string[];
};
type RevisionGraphState = "MISSING" | "EXISTING" | "CONFLICT";

function approvedRevisionPlanRecords(
  skills: Array<{ id: string; code: string }>,
): ApprovedRevisionPlan {
  const skillByCode = new Map(skills.map((skill) => [skill.code, skill.id]));
  const approvedByKey = new Map<string, ApprovedRevisionQuestion>(
    APPROVED_CYCLE_2_QUESTION_REVISIONS.map((item) => [item.key, item]),
  );
  const approvedQuestions: ApprovedRevisionQuestionPlan[] = [];
  const exercises: ApprovedRevisionExercisePlan[] = [];

  for (const exercise of EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises) {
    const content = EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.content.find(
      (candidate) => candidate.key === exercise.contentKey,
    );
    if (!content) fail(`Cycle 2 revision content bulunamadı: ${exercise.contentKey}`);
    const contentId = p1ACycleV2Id("content", content.key);
    const contentVersionId = p1ACycleV2ContentVersionId(content.key);
    const questions = exercise.questions.map((question, index) => {
      const approved = approvedByKey.get(question.key);
      if (!approved) {
        return {
          key: question.key,
          questionId: p1ACycleV2QuestionId(exercise.key, question.key),
          questionVersionId: p1ACycleV2QuestionVersionId(exercise.key, question.key),
          position: index,
        };
      }
      const skillId = skillByCode.get(approved.skillCode);
      if (!skillId) fail(`Cycle 2 approved revision skill bulunamadı: ${approved.skillCode}`);
      const isNewQuestionIdentity = Object.hasOwn(
        APPROVED_CYCLE_2_SKILL_IDENTITY_CHANGES,
        approved.key,
      );
      const questionId = approvedRevisionQuestionIdentityForKey(exercise.key, question.key);
      const questionVersionId = approvedRevisionQuestionVersionForKey(exercise.key, question.key);
      const questionVersion = approvedRevisionQuestionVersionNumber(question.key);
      if (
        questionId !== approved.questionId ||
        questionVersionId !== approved.questionVersionId ||
        questionVersion !== approved.questionVersion
      ) {
        fail(`Cycle 2 revision sürüm kimliği kaynakla çelişiyor: ${question.key}`);
      }
      const plan: ApprovedRevisionQuestionPlan = {
        key: approved.key,
        exerciseKey: approved.exerciseKey,
        position: approved.position,
        contentKey: approved.contentKey,
        contentId: approved.contentId,
        contentVersionId: approved.contentVersionId,
        questionId,
        questionVersionId,
        questionVersion,
        skillCode: approved.skillCode,
        previousSkillCode: approved.previousSkillCode,
        skillId,
        isNewQuestionIdentity,
        question: approved.question,
      };
      approvedQuestions.push(plan);
      return {
        key: question.key,
        questionId: plan.questionId,
        questionVersionId: plan.questionVersionId,
        position: plan.position,
        approvedRevision: plan,
      };
    });
    exercises.push({
      exercise,
      contentId,
      contentVersionId,
      templateId: p1ACycleV2TemplateId(exercise.key),
      templateVersionId: approvedRevisionTemplateVersionId(exercise.key),
      config: runtimeVersionConfig(exercise),
      questions,
    });
  }

  const stepKeys = EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.path.units.flatMap((unit) =>
    unit.steps.map((step) => step.key),
  );
  return {
    questions: approvedQuestions,
    exercises,
    pathId: approvedRevisionPathId(),
    unitIds: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.path.units.map((unit) =>
      approvedRevisionUnitId(unit.code),
    ),
    stepIds: stepKeys.map(approvedRevisionStepId),
  };
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function sameJson(left: unknown, right: unknown): boolean {
  return canonicalJson(left) === canonicalJson(right);
}

function mergeRowsById<T extends { id: string }>(...collections: T[][]): T[] {
  return [...new Map(collections.flat().map((item) => [item.id, item])).values()];
}

function approvedRevisionAnswer(
  question: ApprovedRevisionQuestionPlan["question"],
): Prisma.InputJsonValue {
  return answerFor(question);
}

function approvedRevisionAssessmentConfig(
  assessment: Program["assessments"][number],
): Prisma.InputJsonValue {
  const exercise = EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises.find(
    (candidate) => candidate.key === assessment.templateExerciseKey,
  );
  if (!exercise) fail(`Cycle 2 revision assessment template bulunamadı: ${assessment.key}`);
  return {
    programId: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_ID,
    templateId: p1ACycleV2TemplateId(exercise.key),
    templateVersionId: approvedRevisionTemplateVersionId(exercise.key),
    questionCount: assessment.config.questionCount,
    minimumScorableCount: assessment.config.minimumScorableCount,
    minimumAnsweredCount: assessment.config.minimumAnsweredCount,
    completionMinimumScore: assessment.config.completionMinimumScore,
  };
}

async function approvedRevisionBaseReady(
  tx: Prisma.TransactionClient,
  skills: Array<{ id: string; code: string }>,
): Promise<boolean> {
  const baseProgram = EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM;
  const allBaseQuestions = baseProgram.exercises.flatMap((exercise) =>
    exercise.questions.map((question, index) => ({
      exerciseKey: exercise.key,
      question,
      position: index,
      questionId: p1ACycleV2QuestionId(exercise.key, question.key),
      questionVersionId: p1ACycleV2QuestionVersionId(exercise.key, question.key),
      contentId: p1ACycleV2Id(
        "content",
        baseProgram.content.find((content) => content.key === exercise.contentKey)!.key,
      ),
      contentVersionId: p1ACycleV2ContentVersionId(
        baseProgram.content.find((content) => content.key === exercise.contentKey)!.key,
      ),
      legacySkillCode:
        (
          APPROVED_CYCLE_2_SKILL_IDENTITY_CHANGES as Record<
            string,
            { previousSkillCode: string; approvedSkillCode: string }
          >
        )[question.key]?.previousSkillCode ??
        question.skillCode ??
        exercise.skillCode,
    })),
  );
  const contentIds = baseProgram.content.map((content) => p1ACycleV2Id("content", content.key));
  const contentVersionIds = baseProgram.content.map((content) =>
    p1ACycleV2ContentVersionId(content.key),
  );
  const baseTemplateIds = baseProgram.exercises.map((exercise) =>
    p1ACycleV2TemplateId(exercise.key),
  );
  const baseTemplateVersionIds = baseProgram.exercises.map((exercise) =>
    p1ACycleV2TemplateVersionId(exercise.key),
  );
  const baseAssessmentIds = baseProgram.assessments.map((assessment) =>
    p1ACycleV2AssessmentId(assessment.key),
  );
  const basePathId = p1ACycleV2Id("path", baseProgram.path.code);
  const baseUnits = baseProgram.path.units.map((unit) => ({
    ...unit,
    id: p1ACycleV2UnitId(unit.code),
  }));
  const baseSteps = baseProgram.path.units.flatMap((unit) =>
    unit.steps.map((step) => ({ ...step, unitCode: unit.code, id: p1ACycleV2StepId(step.key) })),
  );
  const [
    contents,
    contentVersions,
    templates,
    templateVersions,
    templateContents,
    templateQuestions,
    questions,
    questionVersions,
    assessments,
    paths,
    units,
    steps,
  ] = await Promise.all([
    tx.content.findMany({
      where: { id: { in: contentIds } },
      select: { id: true, tenantId: true, status: true, currentVersionId: true },
    }),
    tx.contentVersion.findMany({
      where: { id: { in: contentVersionIds } },
      select: { id: true, contentId: true, status: true },
    }),
    tx.exerciseTemplate.findMany({
      where: { id: { in: baseTemplateIds } },
      select: { id: true, tenantId: true, status: true },
    }),
    tx.exerciseTemplateVersion.findMany({
      where: { id: { in: baseTemplateVersionIds } },
      select: { id: true, templateId: true, version: true, status: true },
    }),
    tx.exerciseTemplateVersionContent.findMany({
      where: { templateVersionId: { in: baseTemplateVersionIds } },
      select: { templateVersionId: true, contentVersionId: true, position: true },
    }),
    tx.exerciseTemplateVersionQuestion.findMany({
      where: { templateVersionId: { in: baseTemplateVersionIds } },
      select: {
        templateVersionId: true,
        questionVersionId: true,
        questionId: true,
        position: true,
      },
    }),
    tx.question.findMany({
      where: { id: { in: allBaseQuestions.map((item) => item.questionId) } },
      select: {
        id: true,
        contentId: true,
        position: true,
        type: true,
        skillId: true,
        status: true,
        skill: { select: { code: true } },
      },
    }),
    tx.questionVersion.findMany({
      where: { id: { in: allBaseQuestions.map((item) => item.questionVersionId) } },
      select: { id: true, questionId: true, contentVersionId: true, version: true, status: true },
    }),
    tx.assessment.findMany({
      where: { id: { in: baseAssessmentIds } },
      select: { id: true, tenantId: true, status: true },
    }),
    tx.learningPath.findMany({
      where: { id: basePathId },
      select: {
        id: true,
        tenantId: true,
        code: true,
        area: true,
        levelId: true,
        version: true,
        status: true,
      },
    }),
    tx.learningUnit.findMany({
      where: { id: { in: baseUnits.map((unit) => unit.id) } },
      select: { id: true, tenantId: true, pathId: true, code: true, position: true, status: true },
    }),
    tx.learningStep.findMany({
      where: { id: { in: baseSteps.map((step) => step.id) } },
      select: {
        id: true,
        tenantId: true,
        unitId: true,
        stableKey: true,
        position: true,
        type: true,
        status: true,
        isActive: true,
        prerequisiteStepId: true,
        contentVersionId: true,
        exerciseTemplateVersionId: true,
        assessmentId: true,
      },
    }),
  ]);
  if (
    contents.length !== contentIds.length ||
    contentVersions.length !== contentVersionIds.length ||
    templates.length !== baseTemplateIds.length ||
    templateVersions.length !== baseTemplateVersionIds.length ||
    templateContents.length !== baseTemplateVersionIds.length ||
    templateQuestions.length !== allBaseQuestions.length ||
    questions.length !== allBaseQuestions.length ||
    questionVersions.length !== allBaseQuestions.length ||
    assessments.length !== baseAssessmentIds.length ||
    paths.length !== 1 ||
    units.length !== baseUnits.length ||
    steps.length !== baseSteps.length
  )
    return false;

  const skillCodeById = new Map(skills.map((skill) => [skill.id, skill.code]));
  const contentById = new Map(contents.map((item) => [item.id, item]));
  const contentVersionById = new Map(contentVersions.map((item) => [item.id, item]));
  const templateById = new Map(templates.map((item) => [item.id, item]));
  const templateVersionById = new Map(templateVersions.map((item) => [item.id, item]));
  const questionById = new Map(questions.map((item) => [item.id, item]));
  const questionVersionById = new Map(questionVersions.map((item) => [item.id, item]));
  const unitById = new Map(units.map((item) => [item.id, item]));
  const stepById = new Map(steps.map((item) => [item.id, item]));
  const expectedPreviousStepId = new Map(
    baseSteps.map((step) => [
      step.key,
      step.prerequisiteStepKeys?.[0] ? p1ACycleV2StepId(step.prerequisiteStepKeys[0]) : null,
    ]),
  );
  const baseContentVersionByKey = new Map(
    baseProgram.content.map((content) => [content.key, p1ACycleV2ContentVersionId(content.key)]),
  );
  const baseTemplateVersionByKey = new Map(
    baseProgram.exercises.map((exercise) => [
      exercise.key,
      p1ACycleV2TemplateVersionId(exercise.key),
    ]),
  );
  const baseAssessmentByKey = new Map(
    baseProgram.assessments.map((assessment) => [
      assessment.key,
      p1ACycleV2AssessmentId(assessment.key),
    ]),
  );
  const path = paths[0]!;
  return (
    contents.every(
      (item) =>
        item.tenantId === null &&
        item.status === "PUBLISHED" &&
        item.currentVersionId ===
          contentVersionIds.find((id) => contentVersionById.get(id)?.contentId === item.id),
    ) &&
    contentVersions.every(
      (item) =>
        item.status === "PUBLISHED" && contentById.get(item.contentId)?.id === item.contentId,
    ) &&
    templates.every((item) => item.tenantId === null && item.status === "PUBLISHED") &&
    templateVersions.every((item) => {
      const expected = baseProgram.exercises.find(
        (exercise) => p1ACycleV2TemplateVersionId(exercise.key) === item.id,
      );
      return (
        item.status === "PUBLISHED" &&
        item.version === 1 &&
        Boolean(expected) &&
        item.templateId === p1ACycleV2TemplateId(expected!.key)
      );
    }) &&
    templateContents.every((item) => {
      const exercise = baseProgram.exercises.find(
        (candidate) => p1ACycleV2TemplateVersionId(candidate.key) === item.templateVersionId,
      );
      const content =
        exercise && baseProgram.content.find((candidate) => candidate.key === exercise.contentKey);
      return Boolean(
        content &&
        item.contentVersionId === p1ACycleV2ContentVersionId(content.key) &&
        item.position === 0,
      );
    }) &&
    assessments.every((item) => item.tenantId === null && item.status === "PUBLISHED") &&
    path.id === basePathId &&
    path.tenantId === null &&
    path.code === baseProgram.path.code &&
    path.area === "READING_COMPREHENSION" &&
    path.levelId === null &&
    path.version === EDUCATION_V2_P1_A_CYCLE_V2_VERSION &&
    path.status === "PUBLISHED" &&
    baseUnits.every((expected) => {
      const actual = units.find((item) => item.id === expected.id);
      return (
        actual?.tenantId === null &&
        actual.pathId === basePathId &&
        actual.code === expected.code &&
        actual.position === expected.position &&
        actual.status === "PUBLISHED"
      );
    }) &&
    allBaseQuestions.every((expected) => {
      const question = questionById.get(expected.questionId);
      const version = questionVersionById.get(expected.questionVersionId);
      return (
        question?.status === "PUBLISHED" &&
        question.contentId === expected.contentId &&
        question.position === expected.position &&
        question.type === "MULTIPLE_CHOICE" &&
        skillCodeById.get(question.skillId ?? "") === expected.legacySkillCode &&
        version?.questionId === expected.questionId &&
        version.contentVersionId === expected.contentVersionId &&
        version.version === 1 &&
        version.status === "PUBLISHED"
      );
    }) &&
    templateQuestions.every((item) => {
      const expected = allBaseQuestions.find(
        (candidate) => candidate.questionVersionId === item.questionVersionId,
      );
      const exercise = baseProgram.exercises.find(
        (candidate) => candidate.key === expected?.exerciseKey,
      );
      return Boolean(
        expected &&
        exercise &&
        item.templateVersionId === p1ACycleV2TemplateVersionId(exercise.key) &&
        item.questionId === expected.questionId &&
        item.position === expected.position,
      );
    }) &&
    steps.every((item) => {
      const expected = baseSteps.find((candidate) => candidate.id === item.id);
      const unit = expected
        ? baseUnits.find((candidate) => candidate.code === expected.unitCode)
        : undefined;
      const exerciseKey = expected?.exerciseKey;
      const assessmentKey = expected?.assessmentKey;
      return Boolean(
        expected &&
        unit &&
        item.tenantId === null &&
        item.unitId === unit.id &&
        item.stableKey === `${EDUCATION_V2_P1_A_CYCLE_V2_ID}:${expected.key}` &&
        item.position === unit.steps.findIndex((candidate) => candidate.key === expected.key) + 1 &&
        item.type === expected.type &&
        item.status === "PUBLISHED" &&
        item.isActive &&
        item.prerequisiteStepId === expectedPreviousStepId.get(expected.key) &&
        item.contentVersionId ===
          (expected.contentKey ? baseContentVersionByKey.get(expected.contentKey) : null) &&
        item.exerciseTemplateVersionId ===
          (exerciseKey ? baseTemplateVersionByKey.get(exerciseKey) : null) &&
        item.assessmentId === (assessmentKey ? baseAssessmentByKey.get(assessmentKey) : null),
      );
    }) &&
    templateVersionById.size === baseTemplateVersionIds.length
  );
}

async function approvedRevisionGraphState(
  tx: Prisma.TransactionClient,
  revision: ApprovedRevisionPlan,
  skills: Array<{ id: string; code: string }>,
): Promise<RevisionGraphState> {
  const newQuestionPlans = revision.questions.filter((question) => question.isNewQuestionIdentity);
  const questionVersionConditions = revision.questions.map((question) => ({
    questionId: question.questionId,
    version: question.questionVersion,
  }));
  const templateVersionConditions = revision.exercises.map((exercise) => ({
    templateId: exercise.templateId,
    version: 2,
  }));
  const [
    questions,
    questionVersionsByUniqueKey,
    questionVersionsById,
    templateVersionsByUniqueKey,
    templateVersionsById,
    templateContents,
    templateQuestions,
    assessments,
    pathsByCodeVersion,
    pathsById,
    unitsById,
    unitsByPath,
    stepsById,
    stepsByUnit,
  ] = await Promise.all([
    tx.question.findMany({
      where: { id: { in: newQuestionPlans.map((question) => question.questionId) } },
      select: {
        id: true,
        contentId: true,
        position: true,
        type: true,
        skillId: true,
        status: true,
      },
    }),
    tx.questionVersion.findMany({
      where: { OR: questionVersionConditions },
      select: {
        id: true,
        questionId: true,
        contentVersionId: true,
        version: true,
        prompt: true,
        options: true,
        correctAnswer: true,
        explanation: true,
        hint: true,
        difficulty: true,
        status: true,
      },
    }),
    tx.questionVersion.findMany({
      where: { id: { in: revision.questions.map((question) => question.questionVersionId) } },
      select: {
        id: true,
        questionId: true,
        contentVersionId: true,
        version: true,
        prompt: true,
        options: true,
        correctAnswer: true,
        explanation: true,
        hint: true,
        difficulty: true,
        status: true,
      },
    }),
    tx.exerciseTemplateVersion.findMany({
      where: { OR: templateVersionConditions },
      select: { id: true, templateId: true, version: true, config: true, status: true },
    }),
    tx.exerciseTemplateVersion.findMany({
      where: { id: { in: revision.exercises.map((exercise) => exercise.templateVersionId) } },
      select: { id: true, templateId: true, version: true, config: true, status: true },
    }),
    tx.exerciseTemplateVersionContent.findMany({
      where: {
        templateVersionId: { in: revision.exercises.map((exercise) => exercise.templateVersionId) },
      },
      select: { templateVersionId: true, contentVersionId: true, position: true },
    }),
    tx.exerciseTemplateVersionQuestion.findMany({
      where: {
        templateVersionId: { in: revision.exercises.map((exercise) => exercise.templateVersionId) },
      },
      select: {
        templateVersionId: true,
        questionVersionId: true,
        questionId: true,
        position: true,
      },
    }),
    tx.assessment.findMany({
      where: {
        id: {
          in: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.assessments.map((item) =>
            approvedRevisionAssessmentId(item.key),
          ),
        },
      },
      select: { id: true, tenantId: true, title: true, type: true, config: true, status: true },
    }),
    tx.learningPath.findMany({
      where: {
        code: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PATH_CODE,
        version: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_VERSION,
      },
      select: {
        id: true,
        tenantId: true,
        code: true,
        title: true,
        area: true,
        levelId: true,
        version: true,
        status: true,
      },
    }),
    tx.learningPath.findMany({
      where: { id: revision.pathId },
      select: {
        id: true,
        tenantId: true,
        code: true,
        title: true,
        area: true,
        levelId: true,
        version: true,
        status: true,
      },
    }),
    tx.learningUnit.findMany({
      where: { id: { in: revision.unitIds } },
      select: {
        id: true,
        tenantId: true,
        pathId: true,
        code: true,
        title: true,
        position: true,
        status: true,
      },
    }),
    tx.learningUnit.findMany({
      where: { pathId: revision.pathId },
      select: {
        id: true,
        tenantId: true,
        pathId: true,
        code: true,
        title: true,
        position: true,
        status: true,
      },
    }),
    tx.learningStep.findMany({
      where: { id: { in: revision.stepIds } },
      select: {
        id: true,
        tenantId: true,
        unitId: true,
        stableKey: true,
        title: true,
        position: true,
        type: true,
        status: true,
        isActive: true,
        prerequisiteStepId: true,
        contentVersionId: true,
        exerciseTemplateVersionId: true,
        assessmentId: true,
        skillId: true,
        completionRule: true,
      },
    }),
    tx.learningStep.findMany({
      where: { unitId: { in: revision.unitIds } },
      select: {
        id: true,
        tenantId: true,
        unitId: true,
        stableKey: true,
        title: true,
        position: true,
        type: true,
        status: true,
        isActive: true,
        prerequisiteStepId: true,
        contentVersionId: true,
        exerciseTemplateVersionId: true,
        assessmentId: true,
        skillId: true,
        completionRule: true,
      },
    }),
  ]);
  const questionVersions = mergeRowsById(questionVersionsByUniqueKey, questionVersionsById);
  const templateVersions = mergeRowsById(templateVersionsByUniqueKey, templateVersionsById);
  const paths = mergeRowsById(pathsByCodeVersion, pathsById);
  const units = mergeRowsById(unitsById, unitsByPath);
  const steps = mergeRowsById(stepsById, stepsByUnit);
  const templateQuestionCount = revision.exercises.reduce(
    (total, exercise) => total + exercise.questions.length,
    0,
  );
  const expectedCount =
    newQuestionPlans.length +
    revision.questions.length +
    revision.exercises.length +
    revision.exercises.length +
    templateQuestionCount +
    EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.assessments.length +
    1 +
    revision.unitIds.length +
    revision.stepIds.length;
  const existingCount =
    questions.length +
    questionVersions.length +
    templateVersions.length +
    templateContents.length +
    templateQuestions.length +
    assessments.length +
    paths.length +
    units.length +
    steps.length;
  if (existingCount === 0)
    return classifyApprovedRevisionGraphState({ existingCount, expectedCount, exact: false });
  if (existingCount !== expectedCount) {
    console.error(
      `CYCLE2_R3_GRAPH_COUNT_MISMATCH ${JSON.stringify({
        expectedCount,
        existingCount,
        tableCounts: {
          newQuestions: questions.length,
          questionVersions: questionVersions.length,
          templateVersions: templateVersions.length,
          templateContents: templateContents.length,
          templateQuestions: templateQuestions.length,
          assessments: assessments.length,
          paths: paths.length,
          units: units.length,
          steps: steps.length,
        },
      })}`,
    );
    return classifyApprovedRevisionGraphState({ existingCount, expectedCount, exact: false });
  }

  const skillByCode = new Map(skills.map((skill) => [skill.code, skill.id]));
  const questionById = new Map(questions.map((question) => [question.id, question]));
  const questionVersionById = new Map(questionVersions.map((version) => [version.id, version]));
  const templateVersionById = new Map(templateVersions.map((version) => [version.id, version]));
  const path = paths[0];
  const stepsSource = EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.path.units.flatMap(
    (unit) => unit.steps.map((step, index) => ({ unit, step, index })),
  );
  const stepIdByKey = new Map(
    stepsSource.map(({ step }) => [step.key, approvedRevisionStepId(step.key)]),
  );
  const contentVersionByKey = new Map(
    EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.content.map((content) => [
      content.key,
      p1ACycleV2ContentVersionId(content.key),
    ]),
  );
  const templateVersionByKey = new Map(
    revision.exercises.map((exercise) => [exercise.exercise.key, exercise.templateVersionId]),
  );
  const assessmentIdByKey = new Map(
    EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.assessments.map((assessment) => [
      assessment.key,
      approvedRevisionAssessmentId(assessment.key),
    ]),
  );
  const contentSkillByKey = new Map(
    EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.content.map((content) => [
      content.key,
      content.skillCode,
    ]),
  );
  const exerciseByKey = new Map(
    revision.exercises.map((exercise) => [exercise.exercise.key, exercise]),
  );
  const assessmentByKey = new Map(
    EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.assessments.map((assessment) => [
      assessment.key,
      assessment,
    ]),
  );
  const questionChecks = revision.questions.map((expected) => {
    let identityMatches = true;
    if (expected.isNewQuestionIdentity) {
      const question = questionById.get(expected.questionId);
      identityMatches = Boolean(
        question &&
          question.contentId === expected.contentId &&
          question.position === expected.position &&
          question.type === "MULTIPLE_CHOICE" &&
          question.skillId === skillByCode.get(expected.skillCode) &&
          question.status === "PUBLISHED",
      );
    }
    const version = questionVersionById.get(expected.questionVersionId);
    const versionMatches = Boolean(
      version &&
        version.questionId === expected.questionId &&
        version.contentVersionId === expected.contentVersionId &&
        version.version === expected.questionVersion &&
        version.prompt === expected.question.prompt &&
        sameJson(version.options, expected.question.options) &&
        sameJson(version.correctAnswer, approvedRevisionAnswer(expected.question)) &&
        version.explanation === expected.question.explanation &&
        version.hint === expected.question.hint &&
        version.difficulty === expected.question.difficulty &&
        version.status === "PUBLISHED",
    );
    return { key: expected.key, matches: identityMatches && versionMatches };
  });
  const exactQuestions = questionChecks.every((check) => check.matches);
  const exactTemplateVersions = revision.exercises.every((expected) => {
    const actual = templateVersionById.get(expected.templateVersionId);
    return Boolean(
      actual &&
      actual.id === expected.templateVersionId &&
      actual.templateId === expected.templateId &&
      actual.version === 2 &&
      actual.status === "PUBLISHED" &&
      sameJson(actual.config, expected.config),
    );
  });
  const expectedTemplateContents = revision.exercises.map((exercise) => ({
    templateVersionId: exercise.templateVersionId,
    contentVersionId: exercise.contentVersionId,
    position: 0,
  }));
  const exactTemplateContents = templateContents.every((actual) =>
    expectedTemplateContents.some((expected) => sameJson(actual, expected)),
  );
  const expectedTemplateQuestions = revision.exercises.flatMap((exercise) =>
    exercise.questions.map((question) => ({
      templateVersionId: exercise.templateVersionId,
      questionVersionId: question.questionVersionId,
      questionId: question.questionId,
      position: question.position,
    })),
  );
  const questionKeyByVersionId = new Map(
    revision.exercises.flatMap((exercise) =>
      exercise.questions.map((question) => [
        question.questionVersionId,
        `${exercise.exercise.key}/${question.key}`,
      ] as const),
    ),
  );
  const templateQuestionChecks = expectedTemplateQuestions.map((expected) => ({
    key: questionKeyByVersionId.get(expected.questionVersionId) ?? "unknown-question",
    matches:
      templateQuestions.filter((actual) => sameJson(actual, expected)).length === 1,
  }));
  const exactTemplateQuestions =
    templateQuestions.length === expectedTemplateQuestions.length &&
    templateQuestionChecks.every((check) => check.matches);
  const expectedAssessment = EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.assessments[0];
  const expectedAssessmentConfig = expectedAssessment
    ? approvedRevisionAssessmentConfig(expectedAssessment)
    : null;
  const exactAssessment =
    assessments.length === 1 &&
    Boolean(
      expectedAssessment &&
      assessments[0] &&
      assessments[0].id === approvedRevisionAssessmentId(expectedAssessment.key) &&
      assessments[0].tenantId === null &&
      assessments[0].title === expectedAssessment.title &&
      assessments[0].type === "DIAGNOSTIC" &&
      assessments[0].status === "PUBLISHED" &&
      sameJson(assessments[0].config, expectedAssessmentConfig),
    );
  const pathSource = EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.path;
  const exactPath = Boolean(
    path &&
    path.id === revision.pathId &&
    path.tenantId === null &&
    path.code === pathSource.code &&
    path.title === pathSource.title &&
    path.area === "READING_COMPREHENSION" &&
    path.levelId === null &&
    path.version === EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_VERSION &&
    path.status === "PUBLISHED",
  );
  const exactUnits = pathSource.units.every((expected) => {
    const actual = units.find((item) => item.id === approvedRevisionUnitId(expected.code));
    return Boolean(
      actual &&
      actual.tenantId === null &&
      actual.pathId === revision.pathId &&
      actual.code === expected.code &&
      actual.title === expected.title &&
      actual.position === expected.position &&
      actual.status === "PUBLISHED",
    );
  });
  const stepChecks = stepsSource.map(({ unit, step, index }) => {
    const actual = steps.find((item) => item.id === approvedRevisionStepId(step.key));
    if (!actual) return { key: step.key, failures: ["missing"] };
    const exercise = step.exerciseKey ? exerciseByKey.get(step.exerciseKey) : undefined;
    const assessment = step.assessmentKey ? assessmentByKey.get(step.assessmentKey) : undefined;
    const skillCode =
      (step.contentKey && contentSkillByKey.get(step.contentKey)) ||
      (exercise && contentSkillByKey.get(exercise.exercise.contentKey));
    const prerequisites = (step.prerequisiteStepKeys ?? []).map((key) => stepIdByKey.get(key));
    const expectedRule = {
      ...(step.completionRule ?? {}),
      ...(prerequisites.length ? { prerequisiteStepIds: prerequisites } : {}),
    };
    const checks = {
      tenant: actual.tenantId === null,
      unit: actual.unitId === approvedRevisionUnitId(unit.code),
      stableKey: actual.stableKey === `${EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_ID}:${step.key}`,
      title: actual.title === step.title,
      position: actual.position === index + 1,
      type: actual.type === step.type,
      status: actual.status === "PUBLISHED",
      active: actual.isActive,
      prerequisite: actual.prerequisiteStepId === (prerequisites[0] ?? null),
      contentVersion:
        actual.contentVersionId ===
        (step.contentKey ? contentVersionByKey.get(step.contentKey) : null),
      templateVersion:
        actual.exerciseTemplateVersionId ===
        (step.exerciseKey ? templateVersionByKey.get(step.exerciseKey) : null),
      assessment:
        actual.assessmentId ===
        (step.assessmentKey ? assessmentIdByKey.get(step.assessmentKey) : null),
      skill: actual.skillId === (skillCode ? skillByCode.get(skillCode) : undefined),
      completionRule: sameJson(actual.completionRule, expectedRule),
    };
    return {
      key: step.key,
      failures: Object.entries(checks)
        .filter(([, matches]) => !matches)
        .map(([check]) => check),
    };
  });
  const exactSteps = stepChecks.every((check) => check.failures.length === 0);
  const uniqueVersionKeys =
    questionVersions.length === revision.questions.length &&
    templateVersions.length === revision.exercises.length &&
    new Set(revision.questions.map((question) => question.questionVersionId)).size ===
      revision.questions.length &&
    new Set(revision.exercises.map((exercise) => exercise.templateVersionId)).size ===
      revision.exercises.length;
  const exact =
    exactQuestions &&
    exactTemplateVersions &&
    exactTemplateContents &&
    exactTemplateQuestions &&
    exactAssessment &&
    exactPath &&
    exactUnits &&
    exactSteps &&
    uniqueVersionKeys;
  if (!exact) {
    console.error(
      `CYCLE2_R3_GRAPH_CHECK_MISMATCH ${JSON.stringify({
        expectedCount,
        existingCount,
        checks: {
          questions: exactQuestions,
          templateVersions: exactTemplateVersions,
          templateContents: exactTemplateContents,
          templateQuestions: exactTemplateQuestions,
          assessment: exactAssessment,
          path: exactPath,
          units: exactUnits,
          steps: exactSteps,
          uniqueVersionKeys,
        },
        questionKeys: questionChecks.filter((check) => !check.matches).map((check) => check.key),
        templateQuestionKeys: templateQuestionChecks
          .filter((check) => !check.matches)
          .map((check) => check.key),
        stepChecks: stepChecks.filter((check) => check.failures.length > 0),
      })}`,
    );
  }
  return classifyApprovedRevisionGraphState({ existingCount, expectedCount, exact });
}

async function createApprovedRevisionGraph(
  tx: Prisma.TransactionClient,
  revision: ApprovedRevisionPlan,
  skills: Array<{ id: string; code: string }>,
): Promise<void> {
  const skillByCode = new Map(skills.map((skill) => [skill.code, skill.id]));
  const publishedAt = new Date();
  const newQuestions = revision.questions.filter((question) => question.isNewQuestionIdentity);
  for (const question of newQuestions) {
    await tx.question.create({
      data: {
        id: question.questionId,
        contentId: question.contentId,
        position: question.position,
        type: "MULTIPLE_CHOICE",
        skillId: question.skillId,
        status: "DRAFT",
        metadata: asJson({
          programId: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_ID,
          revisionQuestionKey: question.key,
          revisionVersion: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_VERSION,
        }),
      },
    });
  }
  for (const question of revision.questions) {
    await tx.questionVersion.create({
      data: {
        id: question.questionVersionId,
        questionId: question.questionId,
        contentVersionId: question.contentVersionId,
        version: question.questionVersion,
        prompt: question.question.prompt,
        options: asJson(question.question.options),
        correctAnswer: approvedRevisionAnswer(question.question),
        explanation: question.question.explanation,
        hint: question.question.hint,
        difficulty: question.question.difficulty,
        status: "DRAFT",
        generationMetadata: asJson({
          programId: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_ID,
          revisionQuestionKey: question.key,
          sourceRelease: EDUCATION_V2_P1_A_CYCLE_V2_ID,
          approved: true,
        }),
      },
    });
  }
  for (const exercise of revision.exercises) {
    const templateVersion = await tx.exerciseTemplateVersion.create({
      data: {
        id: exercise.templateVersionId,
        templateId: exercise.templateId,
        version: 2,
        config: asJson(exercise.config),
        status: "DRAFT",
      },
    });
    await tx.exerciseTemplateVersionContent.create({
      data: {
        templateVersionId: templateVersion.id,
        contentVersionId: exercise.contentVersionId,
        position: 0,
      },
    });
    await tx.exerciseTemplateVersionQuestion.createMany({
      data: exercise.questions.map((question) => ({
        templateVersionId: templateVersion.id,
        questionVersionId: question.questionVersionId,
        questionId: question.questionId,
        position: question.position,
      })),
    });
  }
  for (const assessment of EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.assessments) {
    await tx.assessment.create({
      data: {
        id: approvedRevisionAssessmentId(assessment.key),
        tenantId: null,
        title: assessment.title,
        type: "DIAGNOSTIC",
        config: approvedRevisionAssessmentConfig(assessment),
        status: "DRAFT",
      },
    });
  }

  const path = EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.path;
  await tx.learningPath.create({
    data: {
      id: revision.pathId,
      tenantId: null,
      code: path.code,
      title: path.title,
      area: path.area,
      levelId: null,
      version: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_VERSION,
      status: "DRAFT",
    },
  });
  const flattenedSteps = path.units.flatMap((unit) => unit.steps);
  const stepIdByKey = new Map(
    flattenedSteps.map((step) => [step.key, approvedRevisionStepId(step.key)]),
  );
  const contentVersionByKey = new Map(
    EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.content.map((content) => [
      content.key,
      p1ACycleV2ContentVersionId(content.key),
    ]),
  );
  const templateVersionByKey = new Map(
    revision.exercises.map((exercise) => [exercise.exercise.key, exercise.templateVersionId]),
  );
  const assessmentByKey = new Map(
    EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.assessments.map((assessment) => [
      assessment.key,
      approvedRevisionAssessmentId(assessment.key),
    ]),
  );
  const skillByContentKey = new Map(
    EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.content.map((content) => [
      content.key,
      content.skillCode,
    ]),
  );
  for (const unit of path.units) {
    const unitId = approvedRevisionUnitId(unit.code);
    await tx.learningUnit.create({
      data: {
        id: unitId,
        tenantId: null,
        pathId: revision.pathId,
        code: unit.code,
        title: unit.title,
        position: unit.position,
        status: "DRAFT",
      },
    });
    for (const [index, step] of unit.steps.entries()) {
      const contentVersionId = step.contentKey
        ? contentVersionByKey.get(step.contentKey)
        : undefined;
      const templateVersionId = step.exerciseKey
        ? templateVersionByKey.get(step.exerciseKey)
        : undefined;
      const assessmentId = step.assessmentKey ? assessmentByKey.get(step.assessmentKey) : undefined;
      const prerequisiteStepIds = (step.prerequisiteStepKeys ?? []).map((key) => {
        const id = stepIdByKey.get(key);
        if (!id) fail(`Cycle 2 revision prerequisite step bulunamadı: ${step.key} -> ${key}`);
        return id;
      });
      if (step.type === "TEACHING" && !contentVersionId)
        fail(`Cycle 2 revision teaching content eksik: ${step.key}`);
      if (["SMALL_STUDY", "PRACTICE", "REINFORCEMENT"].includes(step.type) && !templateVersionId)
        fail(`Cycle 2 revision exercise version eksik: ${step.key}`);
      if (step.type === "ASSESSMENT" && !assessmentId)
        fail(`Cycle 2 revision assessment eksik: ${step.key}`);
      const exercise = step.exerciseKey
        ? EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises.find((item) => item.key === step.exerciseKey)
        : undefined;
      const skillCode =
        (step.contentKey && skillByContentKey.get(step.contentKey)) ||
        (exercise && skillByContentKey.get(exercise.contentKey));
      const skillId = skillCode ? skillByCode.get(skillCode) : undefined;
      if (skillCode && !skillId) fail(`Cycle 2 revision için skill bulunamadı: ${skillCode}`);
      await tx.learningStep.create({
        data: {
          id: approvedRevisionStepId(step.key),
          tenantId: null,
          unitId,
          stableKey: `${EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_ID}:${step.key}`,
          title: step.title,
          position: index + 1,
          type: step.type,
          source: "SYSTEM_DRIVEN",
          status: "DRAFT",
          isActive: true,
          contentVersionId,
          exerciseTemplateVersionId: templateVersionId,
          assessmentId,
          skillId,
          prerequisiteStepId: prerequisiteStepIds[0] ?? null,
          completionRule: asJson({
            ...(step.completionRule ?? {}),
            ...(prerequisiteStepIds.length ? { prerequisiteStepIds } : {}),
          }),
          metadata: asJson({
            programId: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_ID,
            cycleVersion: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_VERSION,
            routeFamily: "P1-A",
            area: path.area,
            unitCode: unit.code,
            stepType: step.type,
            skillCode: skillCode ?? null,
          }),
        },
      });
    }
  }

  await tx.questionVersion.updateMany({
    where: { id: { in: revision.questions.map((question) => question.questionVersionId) } },
    data: { status: "PUBLISHED", publishedAt },
  });
  if (newQuestions.length) {
    await tx.question.updateMany({
      where: { id: { in: newQuestions.map((question) => question.questionId) } },
      data: { status: "PUBLISHED" },
    });
  }
  await tx.exerciseTemplateVersion.updateMany({
    where: { id: { in: revision.exercises.map((exercise) => exercise.templateVersionId) } },
    data: { status: "PUBLISHED", publishedAt },
  });
  await tx.assessment.updateMany({
    where: {
      id: {
        in: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.assessments.map((item) =>
          approvedRevisionAssessmentId(item.key),
        ),
      },
    },
    data: { status: "PUBLISHED" },
  });
  await tx.learningStep.updateMany({
    where: { id: { in: revision.stepIds } },
    data: { status: "PUBLISHED" },
  });
  await tx.learningUnit.updateMany({
    where: { id: { in: revision.unitIds } },
    data: { status: "PUBLISHED" },
  });
  await tx.learningPath.update({
    where: { id: revision.pathId },
    data: { status: "PUBLISHED" },
  });
}

function summary(target: Target | null, identity: Identity | null): Record<string, unknown> {
  return {
    environment: target?.environment ?? "MANIFEST_ONLY",
    database: identity?.database ?? target?.database ?? "NOT_CONNECTED",
    productionReleaseId:
      target?.environment === "PRODUCTION"
        ? (process.env[PRODUCTION_RELEASE_ID_ENV] ?? "NOT_PROVIDED")
        : "NOT_APPLICABLE",
    programId: EDUCATION_V2_P1_A_CYCLE_V2_ID,
    pathCode: EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.path.code,
    cycleVersion: EDUCATION_V2_P1_A_CYCLE_V2_VERSION,
    unitCount: EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.path.units.length,
    stepCount: flattenedSteps().length,
    contentCount: EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.content.length,
    exerciseCount: EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises.length,
    questionCount: EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises.reduce(
      (sum, exercise) => sum + exercise.questions.length,
      0,
    ),
    assessmentCount: EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.assessments.length,
  };
}

function approvedRevisionSummary(target: Target | null, identity: Identity | null) {
  return {
    environment: target?.environment ?? "MANIFEST_ONLY",
    database: identity?.database ?? target?.database ?? "NOT_CONNECTED",
    productionReleaseId:
      target?.environment === "PRODUCTION"
        ? (process.env[PRODUCTION_RELEASE_ID_ENV] ?? "NOT_PROVIDED")
        : "NOT_APPLICABLE",
    programId: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_ID,
    pathCode: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PATH_CODE,
    cycleVersion: EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_VERSION,
    revisedQuestionCount: APPROVED_CYCLE_2_QUESTION_REVISIONS.length,
    newQuestionIdentityCount: APPROVED_CYCLE_2_QUESTION_REVISIONS.filter((item) =>
      Object.hasOwn(APPROVED_CYCLE_2_SKILL_IDENTITY_CHANGES, item.key),
    ).length,
    excludedUnapprovedOptionRevisionCount: EXCLUDED_UNAPPROVED_CYCLE_2_OPTION_KEYS.length,
    questionCount:
      EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST.resourceCatalog.questionVersionIds
        .length,
    exerciseTemplateVersionCount:
      EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST.resourceCatalog.exerciseVersions.length,
    assessmentCount:
      EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST.resourceCatalog.assessmentVersions
        .length,
    oldPathCode: EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.path.code,
    oldAssignmentsAndAttempts: "PRESERVED",
    studentAssignmentsCreated: 0,
  };
}

async function mainApprovedRevisionV3(): Promise<void> {
  if (!isEducationV2P1ACycleV2ApprovedRevisionProductionAssignmentEnabled()) {
    fail("Cycle 2 revision editorial approval is not explicit");
  }
  const manifestErrors = validateEducationV2P1ACycleV2ApprovedRevision();
  if (manifestErrors.length)
    fail(`approved revision manifest invalid: ${manifestErrors.join("; ")}`);
  const target = readTarget();
  if (!target) {
    console.log(
      JSON.stringify(
        {
          status: "PASS",
          mode: "MANIFEST_ONLY_DRY_RUN",
          ...approvedRevisionSummary(null, null),
          databaseAction: "NOT_RUN",
          publicationState: "NOT_VERIFIED",
          ready: false,
          dbChanged: false,
        },
        null,
        2,
      ),
    );
    return;
  }
  const prisma = new PrismaClient({
    datasources: { db: { url: target.url } },
    transactionOptions: { maxWait: 20_000, timeout: 120_000 },
  });
  try {
    await prisma.$connect();
    const identity = await readIdentity(prisma);
    await verifyTarget(prisma, target, identity);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.platform_role', 'CONTENT_EDITOR', true)`;
      await tx.$executeRaw`SELECT set_config('app.user_id', 'education-v2-p1-a-cycle-2-revision-3-provisioner', true)`;
      const skills = await tx.skill.findMany({
        where: { code: { in: ["RC_MAIN_IDEA", "RC_DETAIL", "RC_INFERENCE"] } },
        select: { id: true, code: true },
      });
      if (skills.length !== 3) fail("Cycle 2 revision için mevcut RC skill kataloğu eksik");
      const revision = approvedRevisionPlanRecords(skills);
      const baseReady = await approvedRevisionBaseReady(tx, skills);
      if (!baseReady)
        fail("Yayımlanmış Cycle 2 v2 referans grafiği eksik veya çelişkili; yazma yapılmayacak");
      const state = await approvedRevisionGraphState(tx, revision, skills);
      if (state === "CONFLICT")
        fail("Cycle 2 approved revision grafiği kısmi veya çelişkili; overwrite yapılmayacak");
      if (!shouldCreateApprovedRevisionGraph(state, dryRun)) return { state, dbChanged: false };
      await createApprovedRevisionGraph(tx, revision, skills);
      return { state, dbChanged: true };
    });
    console.log(
      JSON.stringify(
        {
          status: "PASS",
          mode: dryRun ? "DRY_RUN" : "APPLY",
          ...approvedRevisionSummary(target, identity),
          ...result,
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}

async function main(): Promise<void> {
  if (approvedRevisionV3Mode) return mainApprovedRevisionV3();
  if (!dryRun && !isEducationV2P1ACycleV2ProductionAssignmentEnabled()) {
    fail("Cycle 2 içeriği editoryal olarak onaylanmadan seed uygulanamaz");
  }
  const target = readTarget();
  if (!target) {
    console.log(
      JSON.stringify(
        {
          status: "PASS",
          mode: "MANIFEST_ONLY_DRY_RUN",
          ...summary(null, null),
          databaseAction: "NOT_RUN",
          publicationState: "NOT_VERIFIED",
          ready: false,
          dbChanged: false,
        },
        null,
        2,
      ),
    );
    return;
  }

  const prisma = new PrismaClient({
    datasources: { db: { url: target.url } },
    transactionOptions: { maxWait: 20_000, timeout: 120_000 },
  });
  try {
    await prisma.$connect();
    const identity = await readIdentity(prisma);
    await verifyTarget(prisma, target, identity);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.platform_role', 'CONTENT_EDITOR', true)`;
      await tx.$executeRaw`SELECT set_config('app.user_id', 'education-v2-p1-a-cycle-v2-provisioner', true)`;
      const skills = await tx.skill.findMany({
        where: { code: { in: ["RC_MAIN_IDEA", "RC_DETAIL", "RC_INFERENCE"] } },
        select: { id: true, code: true },
      });
      if (skills.length !== 3) fail("Cycle 2 için mevcut RC skill kataloğu eksik");
      const plans = planRecords(skills);
      let state = await graphState(tx, plans);
      if (state === "CONFLICT")
        fail("Cycle 2 stable graph kısmi veya uyumsuz; overwrite yapılmayacak");
      let missingSkillLinkCount = 0;
      if (state === "SKILL_LINKS_MISSING") {
        const comparison = await inspectContentSkillLinks(
          tx.contentSkill,
          expectedContentSkillLinks(plans),
        );
        if (comparison.state === "CONFLICT")
          fail("Cycle 2 içerik-beceri bağlantıları kaynak planıyla çelişiyor");
        missingSkillLinkCount = comparison.missingLinks.length;
        if (comparison.state === "COMPLETE") state = "EXISTING";
      }
      if (dryRun) return { state, dbChanged: false, missingSkillLinkCount };
      if (state === "SKILL_LINKS_MISSING") {
        const insertedSkillLinkCount = await repairMissingContentSkillLinks(tx, plans);
        return {
          state: "SKILL_LINKS_REPAIRED",
          dbChanged: insertedSkillLinkCount > 0,
          missingSkillLinkCount,
          insertedSkillLinkCount,
        };
      }
      if (state === "EXISTING") return { state, dbChanged: false };
      await createContentGraph(tx, plans);
      await createLearningPath(tx);
      return { state, dbChanged: true };
    });
    console.log(
      JSON.stringify(
        {
          status: "PASS",
          mode: dryRun ? "DRY_RUN" : "APPLY",
          ...summary(target, identity),
          ...result,
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(
    `Education V2 P1-A Cycle 2 seed FAIL: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
