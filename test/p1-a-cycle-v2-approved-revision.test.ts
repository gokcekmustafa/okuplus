import { describe, expect, it } from "vitest";
import {
  APPROVED_CYCLE_2_QUESTION_KEYS,
  APPROVED_CYCLE_2_QUESTION_REVISIONS,
  APPROVED_CYCLE_2_SKILL_IDENTITY_CHANGES,
  EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_ID,
  EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST,
  EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PATH_CODE,
  EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM,
  EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_VERSION,
  EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_STATUS,
  EXCLUDED_UNAPPROVED_CYCLE_2_OPTION_KEYS,
  approvedRevisionQuestionId,
  approvedRevisionQuestionVersionForKey,
  approvedRevisionQuestionVersionId,
  approvedRevisionQuestionVersionNumber,
  approvedRevisionTemplateVersionId,
  classifyApprovedRevisionGraphState,
  isEducationV2P1ACycleV2ApprovedRevisionProductionAssignmentEnabled,
  validateEducationV2P1ACycleV2ApprovedRevision,
  shouldCreateApprovedRevisionGraph,
} from "../src/curriculum/education-v2-p1-a-cycle-v2-approved-revision.js";
import {
  EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM,
  p1ACycleV2QuestionId,
  p1ACycleV2QuestionVersionId,
} from "../src/curriculum/education-v2-p1-a-cycle-v2-program.js";
import {
  ALL_LEARNING_ROUTE_CYCLES,
  LEARNING_ROUTE_CYCLES,
  learningRouteCycle,
  validateLearningRouteCatalog,
} from "../src/curriculum/learning-route-catalog.js";

const approvedQuestionByKey = new Map(
  EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises.flatMap((exercise) =>
    exercise.questions.map(
      (question, index) => [question.key, { exercise, question, position: index }] as const,
    ),
  ),
);

describe("P1-A Cycle 2 approved revision release", () => {
  it("publishes only the five editorially approved questions as immutable new versions", () => {
    expect(validateEducationV2P1ACycleV2ApprovedRevision()).toEqual([]);
    expect(APPROVED_CYCLE_2_QUESTION_KEYS).toHaveLength(5);
    expect(
      EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST.resourceCatalog.questionVersionIds,
    ).toHaveLength(22);
    expect(
      new Set(
        EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST.resourceCatalog.questionVersionIds,
      ).size,
    ).toBe(22);
    expect(EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST.cycleVersion).toBe(3);
    expect(
      EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST.resourceCatalog.questionVersionIds.filter(
        (id) => id.includes("approved-r3-questionVersion"),
      ),
    ).toHaveLength(5);
    expect(
      EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST.resourceCatalog.questionVersionIds.filter(
        (id) => id.includes("edu-v2-p1-a-cycle-2-questionVersion"),
      ),
    ).toHaveLength(17);

    for (const key of APPROVED_CYCLE_2_QUESTION_KEYS) {
      const source = approvedQuestionByKey.get(key);
      expect(source).toBeDefined();
      expect(approvedRevisionQuestionVersionId(key)).toContain("approved-r3-questionVersion");
      expect(
        EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST.resourceCatalog.questionVersionIds,
      ).toContain(approvedRevisionQuestionVersionId(key));
      expect(source!.question.correctOptionId).toBe(
        (
          {
            "p1a-v2-structure-reinforcement-1": "a",
            "p1a-v2-relations-study-3": "a",
            "p1a-v2-relations-reinforcement-1": "a",
            "p1a-v2-assessment-3": "c",
            "p1a-v2-assessment-4": "d",
          } as Record<string, string>
        )[key],
      );
    }
  });

  it("retains old Question identities except where the approved skill link changes", () => {
    for (const key of APPROVED_CYCLE_2_QUESTION_KEYS) {
      const source = approvedQuestionByKey.get(key)!;
      const expectedNewIdentity = Object.hasOwn(APPROVED_CYCLE_2_SKILL_IDENTITY_CHANGES, key);
      if (expectedNewIdentity)
        expect(approvedRevisionQuestionId(key)).toContain("approved-r3-question");
      else
        expect(approvedRevisionQuestionId(key)).toBe(
          p1ACycleV2QuestionId(source.exercise.key, key),
        );
      expect(approvedRevisionQuestionVersionNumber(key)).toBe(expectedNewIdentity ? 1 : 2);
    }
    for (const [key, identityChange] of Object.entries(APPROVED_CYCLE_2_SKILL_IDENTITY_CHANGES)) {
      expect(identityChange.approvedSkillCode).toBe("RC_INFERENCE");
      expect(identityChange.previousSkillCode).not.toBe(identityChange.approvedSkillCode);
      expect(approvedRevisionQuestionId(key)).not.toBe(
        p1ACycleV2QuestionId(approvedQuestionByKey.get(key)!.exercise.key, key),
      );
    }
    expect(APPROVED_CYCLE_2_SKILL_IDENTITY_CHANGES["p1a-v2-assessment-4"]).toEqual({
      previousSkillCode: "RC_MAIN_IDEA",
      approvedSkillCode: "RC_INFERENCE",
    });
    for (const key of ["p1a-v2-assessment-3", "p1a-v2-assessment-4"]) {
      const revision = APPROVED_CYCLE_2_QUESTION_REVISIONS.find((item) => item.key === key);
      expect(revision?.skillCode).toBe("RC_INFERENCE");
    }
  });

  it("uses zero-based question positions for revised identities", () => {
    for (const key of APPROVED_CYCLE_2_QUESTION_KEYS) {
      const source = approvedQuestionByKey.get(key)!;
      const revision = APPROVED_CYCLE_2_QUESTION_REVISIONS.find((item) => item.key === key);
      expect(revision?.position).toBe(source.position);
      expect(revision?.position).toBe(
        source.exercise.questions.findIndex((question) => question.key === key),
      );
    }
  });

  it("reuses published v2 versions for all nonapproved questions, including excluded option edits", () => {
    const all = EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.exercises.flatMap((exercise) =>
      exercise.questions.map((question) => ({ exercise, question })),
    );
    const releaseQuestionIds =
      EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST.resourceCatalog.questionVersionIds;
    for (const key of EXCLUDED_UNAPPROVED_CYCLE_2_OPTION_KEYS) {
      const source = all.find((item) => item.question.key === key)!;
      const legacyVersionId = p1ACycleV2QuestionVersionId(source.exercise.key, key);
      expect(approvedRevisionQuestionVersionForKey(source.exercise.key, key)).toBe(legacyVersionId);
      expect(releaseQuestionIds).toContain(legacyVersionId);
      expect(releaseQuestionIds).not.toContain(approvedRevisionQuestionVersionIdSafe(key));
    }
    expect(
      EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.exercises.every(
        (exercise) => !Object.hasOwn(exercise, "questions"),
      ),
    ).toBe(true);
  });

  it("references one new template version per exercise and keeps the old route addressable", () => {
    const manifest = EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_MANIFEST;
    expect(manifest.resourceCatalog.exerciseVersions).toHaveLength(7);
    expect(
      new Set(manifest.resourceCatalog.exerciseVersions.map((item) => item.versionId)).size,
    ).toBe(7);
    expect(manifest.steps).toHaveLength(9);
    expect(EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PROGRAM.path.code).toBe(
      EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PATH_CODE,
    );
    expect(EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_ID).not.toBe(
      EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.programId,
    );
    expect(EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_VERSION).toBe(3);
    expect(EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_STATUS).toBe("PUBLISHED");
    expect(isEducationV2P1ACycleV2ApprovedRevisionProductionAssignmentEnabled()).toBe(true);
    expect(approvedRevisionTemplateVersionId("p1a-v2-assessment")).toContain(
      "approved-r3-templateVersion",
    );

    const oldRoute = learningRouteCycle(EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.path.code);
    const newRoute = learningRouteCycle(EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PATH_CODE);
    expect(oldRoute?.version).toBe(2);
    expect(oldRoute?.supersededByPathCode).toBe(
      EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PATH_CODE,
    );
    expect(oldRoute?.publicationApproved()).toBe(true);
    expect(
      ALL_LEARNING_ROUTE_CYCLES.some(
        (cycle) => cycle.pathCode === EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.path.code,
      ),
    ).toBe(true);
    expect(
      LEARNING_ROUTE_CYCLES.some(
        (cycle) => cycle.pathCode === EDUCATION_V2_P1_A_CYCLE_V2_PROGRAM.path.code,
      ),
    ).toBe(false);
    expect(newRoute?.version).toBe(3);
    expect(LEARNING_ROUTE_CYCLES.find((cycle) => cycle.sequence === 1)?.nextPathCode).toBe(
      EDUCATION_V2_P1_A_CYCLE_V2_APPROVED_REVISION_PATH_CODE,
    );
    expect(validateLearningRouteCatalog()).toEqual([]);
  });

  it("fails closed on partial/conflicting graphs and makes an exact rerun a no-op", () => {
    expect(
      classifyApprovedRevisionGraphState({ existingCount: 0, expectedCount: 56, exact: false }),
    ).toBe("MISSING");
    expect(
      classifyApprovedRevisionGraphState({ existingCount: 55, expectedCount: 56, exact: true }),
    ).toBe("CONFLICT");
    expect(
      classifyApprovedRevisionGraphState({ existingCount: 56, expectedCount: 56, exact: false }),
    ).toBe("CONFLICT");
    expect(
      classifyApprovedRevisionGraphState({ existingCount: 56, expectedCount: 56, exact: true }),
    ).toBe("EXISTING");
    expect(shouldCreateApprovedRevisionGraph("MISSING", false)).toBe(true);
    expect(shouldCreateApprovedRevisionGraph("EXISTING", false)).toBe(false);
    expect(shouldCreateApprovedRevisionGraph("MISSING", true)).toBe(false);
    expect(shouldCreateApprovedRevisionGraph("CONFLICT", false)).toBe(false);
  });
});

function approvedRevisionQuestionVersionIdSafe(questionKey: string): string | null {
  try {
    return approvedRevisionQuestionVersionId(questionKey);
  } catch {
    return null;
  }
}
