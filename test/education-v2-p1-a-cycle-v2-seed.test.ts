import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const seedSource = () =>
  readFile(new URL("../scripts/seed-education-v2-p1-a-cycle-v2.ts", import.meta.url), "utf8");

describe("P1-A Cycle 2 provisioning contract", () => {
  it("defaults to dry-run and uses isolated release environment variables", async () => {
    const source = await seedSource();
    expect(source).toContain('const dryRun = !args.has("--apply") || args.has("--dry-run")');
    expect(source).toContain('const TARGET_ENV = "EDUCATION_V2_P1_A_CYCLE_V2_ENVIRONMENT"');
    expect(source).toContain(
      'const PRODUCTION_DATABASE_ENV = "EDUCATION_V2_P1_A_CYCLE_V2_PRODUCTION_DATABASE_URL"',
    );
    expect(source).toContain(
      'const APPROVED_FINGERPRINT_ENV = "EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_TARGET_FINGERPRINT"',
    );
    expect(source).not.toContain("EDUCATION_V2_P1_A_PRODUCTION_DATABASE_URL");
    expect(source).toContain("DB_FINGERPRINT_DATABASE_URL");
  });

  it("repairs only absent source skill links and fails closed for other partial graphs", async () => {
    const source = await seedSource();
    expect(source).toContain('if (existingCount === 0) return "MISSING"');
    expect(source).toContain('if (existingCount !== expectedCount) return "CONFLICT"');
    expect(source).toContain(
      'fail("Cycle 2 stable graph kısmi veya uyumsuz; overwrite yapılmayacak")',
    );
    expect(source).toContain('state === "SKILL_LINKS_MISSING"');
    expect(source).toContain("ensureContentSkillLinks");
    expect(source).toContain('state: "SKILL_LINKS_REPAIRED"');
    expect(source).toContain(
      "if (dryRun) return { state, dbChanged: false, missingSkillLinkCount }",
    );
  });

  it("keeps production target, fingerprint, release, and explicit approval gates", async () => {
    const source = await seedSource();
    expect(source).toContain("assertLiveCatalogTargetIdentity");
    expect(source).toContain("assertApprovedTargetFingerprint");
    expect(source).toContain("assertSameCatalogDatabaseTarget");
    expect(source).toContain("PRODUCTION_RELEASE_ID_ENV");
    expect(source).toContain("PRODUCTION_CONFIRMATION");
    expect(source).toContain(
      "if (!dryRun && process.env[PRODUCTION_APPROVAL_ENV] !== PRODUCTION_CONFIRMATION)",
    );
    expect(source).toContain(
      'const PRODUCTION_BACKUP_CONFIRMATION_ENV = "EDUCATION_V2_P1_A_CYCLE_V2_BACKUP_CONFIRMATION"',
    );
    expect(source).toContain(
      'const BACKUP_CONFIRMATION = "I_HAVE_VERIFIED_PRODUCTION_BACKUP_AND_ROLLBACK"',
    );
    expect(source).toContain("if (!dryRun) {");
    expect(source).toContain("if (backupConfirmation !== BACKUP_CONFIRMATION)");
    expect(source).toContain("if (applyMode === R3_NO_BACKUP_APPLY_MODE)");
    expect(source).toContain("prisma.$transaction");
    expect(source).toContain("dbChanged: true");
    expect(source).toContain(
      "if (!dryRun && !isEducationV2P1ACycleV2ProductionAssignmentEnabled())",
    );
    expect(source).toContain("Cycle 2 içeriği editoryal olarak onaylanmadan seed uygulanamaz");
  });

  it("validates and persists the immutable runtime version config", async () => {
    const source = await seedSource();
    expect(source).toContain("parseTrainingExerciseVersionConfig(exercise.contract)");
    expect(source).toContain("runtimeVersionConfig(plan.exercise)");
    expect(source).toContain("renderer tanımı eksik");
    expect(source).not.toContain("toTrainingExerciseVersionConfig");
  });

  it("adds the approved revision to the same guarded seed without changing the original v2 graph", async () => {
    const source = await seedSource();
    expect(source).toContain('args.has("--approved-revision-v3")');
    expect(source).toContain("mainApprovedRevisionV3");
    expect(source).toContain("approvedRevisionBaseReady");
    expect(source).toContain("approvedRevisionGraphState");
    expect(source).toContain(
      "Cycle 2 approved revision grafiği kısmi veya çelişkili; overwrite yapılmayacak",
    );
    expect(source).toContain("shouldCreateApprovedRevisionGraph(state, dryRun)");
    expect(source).toContain("createApprovedRevisionGraph(tx, revision, skills)");
    expect(source).toContain("studentAssignmentsCreated: 0");
    expect(source).toContain('oldAssignmentsAndAttempts: "PRESERVED"');
  });

  it("keeps question positions zero-based while learning-step positions stay one-based", async () => {
    const source = await seedSource();
    const revisionPlan = source.slice(
      source.indexOf("function approvedRevisionPlanRecords("),
      source.indexOf("function canonicalJson("),
    );
    const baseGraphCheck = source.slice(
      source.indexOf("async function approvedRevisionBaseReady("),
      source.indexOf("async function approvedRevisionGraphState("),
    );
    expect(revisionPlan).toContain("position: index,");
    expect(revisionPlan).toContain("position: plan.position");
    expect(revisionPlan).not.toContain("position: index + 1");
    expect(baseGraphCheck).toContain("position: index,");
    expect(baseGraphCheck).toContain("item.position === expected.position");
    expect(baseGraphCheck).toContain("item.position === unit.steps.findIndex");
    expect(source).toContain("position: question.position,");
  });

  it("counts every Cycle 2 R3 template-question link in the post-apply graph", async () => {
    const source = await seedSource();
    const graphCheck = source.slice(
      source.indexOf("async function approvedRevisionGraphState("),
      source.indexOf("async function createApprovedRevisionGraph("),
    );
    expect(graphCheck).toContain("const templateQuestionCount = revision.exercises.reduce(");
    expect(graphCheck).toContain("total + exercise.questions.length");
    expect(graphCheck).toContain("templateQuestionCount +");
  });

  it("validates R3 question and step skills against the persisted skill catalog", async () => {
    const source = await seedSource();
    const graphCheck = source.slice(
      source.indexOf("async function approvedRevisionGraphState("),
      source.indexOf("async function createApprovedRevisionGraph("),
    );
    expect(graphCheck).toContain("skills: Array<{ id: string; code: string }>");
    expect(graphCheck).toContain("new Map(skills.map((skill) => [skill.code, skill.id]))");
    expect(graphCheck).toContain(
      "actual.skillId === (skillCode ? skillByCode.get(skillCode) : null)",
    );
    expect(source).toContain("approvedRevisionGraphState(tx, revision, skills)");
  });

  it("limits the explicit no-backup risk path to the exact approved R3 release", async () => {
    const source = await seedSource();
    expect(source).toContain(
      'const R3_NO_BACKUP_APPLY_MODE = "APPLY_NO_VERIFIED_BACKUP_OWNER_ACCEPTED"',
    );
    expect(source).toContain('const R3_NO_BACKUP_CONFIRMATION = "NO_VERIFIED_PRODUCTION_BACKUP"');
    expect(source).toContain("R3_NO_BACKUP_RISK_ACCEPTANCE");
    expect(source).toContain("if (!approvedRevisionV3Mode)");
    expect(source).toContain("releaseId !== EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_ID");
    expect(source).toContain("yedeksiz risk kabulü yalnızca Cycle 2 R3 için kullanılabilir");
  });
});
