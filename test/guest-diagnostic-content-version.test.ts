import { describe, expect, it } from "vitest";

import { resolveDistinctCandidateContentVersions } from "../src/modules/guest-diagnostic/service.js";

function candidateRow(position: number, body = "Distinct passage " + position) {
  const currentVersion = {
    id: "content-version-" + position,
    contentId: "content-" + position,
    body,
  };
  return {
    prompt: "Distinct prompt " + position,
    contentVersion: null,
    question: { content: { currentVersion } },
  };
}

describe("guest diagnostic legacy passage resolution", () => {
  it("uses each Content currentVersion when QuestionVersion.contentVersionId is null", () => {
    const versions = resolveDistinctCandidateContentVersions(
      Array.from({ length: 8 }, (_, index) => candidateRow(index + 1)),
    );

    expect(versions).toHaveLength(8);
    expect(versions.map((version) => version.id)).toEqual(
      Array.from({ length: 8 }, (_, index) => "content-version-" + (index + 1)),
    );
  });

  it("rejects a repeated passage resolved through currentVersion", () => {
    const rows = Array.from({ length: 8 }, (_, index) => candidateRow(index + 1));
    rows[5] = candidateRow(6, "Distinct passage 1");

    expect(() => resolveDistinctCandidateContentVersions(rows)).toThrow(
      "Guest Diagnostic her adımda farklı bir soru ve metin kullanmalı",
    );
  });
});
