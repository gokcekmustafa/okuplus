import { describe, expect, it } from "vitest";
import { FIRST_REAL_CURRICULUM_PACK } from "../src/curriculum/first-real-pack.js";
import {
  GUEST_DIAGNOSTIC_CANDIDATES,
  GUEST_DIAGNOSTIC_DEFINITION_VERSION,
} from "../src/modules/guest-diagnostic/definition.js";

describe("guest diagnostic content definition", () => {
  const trackSkill: Record<string, string> = {
    "main-idea": "RC_MAIN_IDEA",
    detail: "RC_DETAIL",
    inference: "RC_INFERENCE",
  };

  it("selects eight distinct published passages and prompts from the source pack", () => {
    const mapped = GUEST_DIAGNOSTIC_CANDIDATES.map((candidate) => {
      const match = /^8g8-question-(.+)-(\d+)$/u.exec(candidate.questionId);
      expect(match, candidate.questionId).not.toBeNull();
      const slug = match![1]!;
      const questionNumber = Number(match![2]);
      const content = FIRST_REAL_CURRICULUM_PACK.contents.find((item) => item.slug === slug);
      expect(content, slug).toBeDefined();
      const question = content!.questions[questionNumber - 1];
      expect(question, candidate.questionId).toBeDefined();
      const actualSkillCode = question!.skillCode ?? trackSkill[content!.trackId];
      return { candidate, content: content!, question: question!, actualSkillCode };
    });

    const normalize = (value: string) =>
      value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
    expect(new Set(mapped.map(({ content }) => normalize(content.body))).size).toBe(8);
    expect(new Set(mapped.map(({ question }) => normalize(question.prompt))).size).toBe(8);
    expect(new Set(mapped.map(({ candidate }) => candidate.questionVersionId)).size).toBe(8);
    expect(new Set(mapped.map(({ candidate }) => candidate.sourceTemplateVersionId)).size).toBe(8);
    for (const { candidate, question, actualSkillCode } of mapped) {
      expect(candidate.skillCode).toBe(actualSkillCode);
      expect(candidate.difficulty).toBe(question.difficulty);
    }

    expect(
      mapped.find(({ candidate }) => candidate.position === 3)?.candidate.legacyStoredSkillCode,
    ).toBe("RC_MAIN_IDEA");
    expect(
      mapped.find(({ candidate }) => candidate.position === 6)?.candidate.legacyStoredSkillCode,
    ).toBe("RC_MAIN_IDEA");
    expect(
      mapped.find(({ candidate }) => candidate.position === 7)?.candidate.legacyStoredSkillCode,
    ).toBe("RC_DETAIL");

    const second = mapped.find(({ candidate }) => candidate.position === 2)!;
    const third = mapped.find(({ candidate }) => candidate.position === 3)!;
    const sixth = mapped.find(({ candidate }) => candidate.position === 6)!;
    const seventh = mapped.find(({ candidate }) => candidate.position === 7)!;
    expect(sixth.content.slug).toBe("kutuphane-rafindaki-harita");
    expect(sixth.question.cognitiveDemand).toBe("INFER");
    expect(sixth.candidate.skillCode).toBe("RC_INFERENCE");
    expect(third.question.skillCode).toBe("RC_DETAIL");
    expect(seventh.question.cognitiveDemand).toBe("INFER");
    expect(seventh.question.skillCode).toBe("RC_INFERENCE");
    expect(sixth.content.slug).not.toBe(second.content.slug);
    expect(GUEST_DIAGNOSTIC_DEFINITION_VERSION).toBe(3);
  });
});
