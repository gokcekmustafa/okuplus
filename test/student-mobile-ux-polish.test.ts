import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

const app = readFileSync("public/app.js", "utf8").replace(/\r\n/gu, "\n");
const index = readFileSync("public/index.html", "utf8");
const styles = readFileSync("public/styles.css", "utf8");
const designSystem = readFileSync("public/design-system.css", "utf8");

describe("student mobile UX polish", () => {
  it("keeps four reference destinations and exposes secondary pages through the user menu", () => {
    const navStart = index.indexOf('<nav id="student-bottom-nav"');
    const navEnd = index.indexOf("</nav>", navStart) + "</nav>".length;
    const nav = index.slice(navStart, navEnd);
    const destinations = [
      ...nav.matchAll(/data-bottom-page="([^"]+)"[\s\S]*?bottom-nav-label">([^<]+)</gu),
    ].map(([, page, label]) => [page, label]);

    expect(destinations).toEqual([
      ["dashboard", "Ana Sayfa"],
      ["lessons", "Öğrenme Yolu"],
      ["progress", "Gelişim"],
      ["settings", "Profil"],
    ]);
    expect(index).toContain('aria-label="Kullanıcı menüsünü aç"');
    expect(index).toContain('aria-controls="user-menu"');
    expect(index).toContain('data-user-menu-page="assignments"');
    expect(index).toContain('data-user-menu-page="assessments"');
    expect(index).toContain('data-user-menu-page="badges"');
    expect(app).toContain('event.key === "Escape"');
    expect(app).toContain("setUserMenuOpen(false);");
  });

  it("highlights the closest destination for Learning Path and independent Training", () => {
    const start = app.indexOf("function studentBottomNavigationTarget(");
    const end = app.indexOf("\nfunction updatePlatformAdminHeading", start);
    const context = createContext({});
    runInContext(app.slice(start, end), context);

    expect(context.studentBottomNavigationTarget("dashboard", false)).toBe("dashboard");
    expect(context.studentBottomNavigationTarget("lessons", false)).toBe("lessons");
    expect(context.studentBottomNavigationTarget("exercise", true)).toBe("lessons");
    expect(context.studentBottomNavigationTarget("exercise", false)).toBe("dashboard");
    expect(context.studentBottomNavigationTarget("progress", false)).toBe("progress");
    expect(context.studentBottomNavigationTarget("settings", false)).toBe("settings");
    expect(context.studentBottomNavigationTarget("assignments", false)).toBe("settings");
    expect(context.studentBottomNavigationTarget("assessments", false)).toBe("settings");
    expect(context.studentBottomNavigationTarget("badges", false)).toBe("settings");
  });

  it("keeps reading and answer text legible and touch targets usable on narrow screens", () => {
    const finalReadingRule = styles.lastIndexOf(
      ".student-shell #page-exercise:not(.hidden) #student-reading-body {",
    );
    const finalReadingCss = styles.slice(finalReadingRule, styles.indexOf("}", finalReadingRule));
    expect(finalReadingCss).toContain("font-size: clamp(1rem, 4.2vw, 1.125rem)");
    expect(finalReadingCss).toContain("line-height: 1.62");
    expect(styles).toMatch(
      /\.student-shell #page-exercise:not\(\.hidden\) \.answer-card\s*\{[^}]*min-height:\s*48px/u,
    );
    expect(styles).toContain("grid-template-columns: repeat(4, minmax(0, 1fr))");
    expect(styles).toContain("min-height: 54px");
    expect(styles).toContain("font-size: 11.5px");
    expect(styles).toContain("max-width: 72ch");
  });

  it("uses the V2 station hierarchy with readable prose, reachable answers and natural scrolling", () => {
    const stationV2Start = designSystem.lastIndexOf("/* Station screens V2:");
    const stationV2End = designSystem.indexOf("/* Superadmin management shell:", stationV2Start);
    const stationV2 = designSystem.slice(stationV2Start, stationV2End);

    expect(stationV2Start).toBeGreaterThan(-1);
    expect(stationV2End).toBeGreaterThan(stationV2Start);
    expect(stationV2).toContain("font-size: clamp(16px, 4.2vw, 18px)");
    expect(stationV2).toContain("line-height: 1.72");
    expect(stationV2).toContain("min-height: 56px");
    expect(stationV2).toContain("overflow: visible");
    expect(stationV2).toContain("@media (max-width: 720px)");
    expect(stationV2).toContain('data-station-type="SMALL_STUDY"');
    expect(stationV2).toContain('data-station-type="REINFORCEMENT"');
    expect(stationV2).toContain('data-station-type="ASSESSMENT"');
    expect(stationV2).not.toMatch(/overflow-y:\s*auto/u);
    expect(index).toContain('id="exercise-result-card"');
    expect(index).not.toContain('<h3 style="margin: 0 0 12px">Sonuç</h3>');
    expect(index).toContain('class="exercise-result-kicker">ÇALIŞMA SONUCU</p>');
    expect(app).toContain('class="station-completion-mark" aria-hidden="true">✓</span>');
  });

  it("shows the active station title and a map focus control without changing station availability", () => {
    expect(app).toContain('class="learning-map-v6-current"');
    expect(app).toContain('class="learning-map-v6-title"');
    expect(app).toContain("data-learning-map-current");
    expect(app).toContain(
      'scrollIntoView?.({ behavior: reduceMotion ? "auto" : "smooth", block: "center" })',
    );
    expect(app).toContain(
      'var disabled =\n        visualStatus === "locked" || node.availability === "UNAVAILABLE" ? " disabled" : "";',
    );
    expect(styles).toContain(".student-shell #learning-path-card .learning-map-v6-action");
    expect(styles).toContain("overflow-wrap: anywhere");
    expect(styles).toContain(".student-shell #learning-path-card .learning-map-v6-current .btn");
    expect(designSystem).toMatch(
      /@media \(max-width: 380px\)[\s\S]*?\.guest-shell:not\(\.guest-diagnostic-mode\) \.guest-hero-art\s*\{[^}]*height:\s*180px/u,
    );
  });

  it("keeps training errors in one status region and collapses secondary card detail", () => {
    const loadStart = app.indexOf("async function loadTrainingActivities()");
    const loadEnd = app.indexOf("\nfunction renderTrainingActivities()", loadStart);
    const trainingLoad = app.slice(loadStart, loadEnd);
    expect(trainingLoad).toContain('if (status) status.textContent = "";');
    expect(trainingLoad).not.toContain("status.textContent = trainingActivitiesStateMessage");
    expect(app).toContain('class="training-activity-details"');
    expect(app).toContain("<summary>İlerleme ve paketler</summary>");
    expect(app).toContain('class="training-activity-result-details"');
  });

  it("keeps station movement behavior out of the visual redesign", () => {
    expect(app).toContain("uiMotion.enhanceRoadmap");
    expect(app).toContain("startLearningPathNodeFromMap(node, el)");
    expect(app).not.toContain("startLearningPathNode(currentNode");
    expect(styles).toContain("prefers-reduced-motion: reduce");
  });
});
