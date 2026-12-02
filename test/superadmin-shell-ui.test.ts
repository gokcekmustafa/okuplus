import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

const appJs = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const indexHtml = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const designSystem = readFileSync(new URL("../public/design-system.css", import.meta.url), "utf8");
const styles = readFileSync(new URL("../public/styles.css", import.meta.url), "utf8");

describe("Superadmin yönetim kabuğu", () => {
  it("groups the existing management pages without changing their navigation identifiers", () => {
    for (const label of [
      "GENEL",
      "KULLANICI YÖNETİMİ",
      "KURUM YÖNETİMİ",
      "EĞİTİM YÖNETİMİ",
      "ANALİZ",
    ]) {
      expect(indexHtml).toContain(`data-platform-nav-label>${label}</span>`);
    }

    for (const page of [
      "dashboard",
      "users",
      "students",
      "teachers",
      "tenants",
      "branches",
      "classes",
      "academic-years",
      "contents",
      "questions",
      "curriculum-drafts",
      "templates",
      "skills",
      "levels",
      "analytics",
      "organization-dashboard",
      "branch-dashboard",
      "assignments",
      "teacher-classes",
      "exercise",
      "assessments",
      "badges",
      "lessons",
      "progress",
    ]) {
      expect(indexHtml).toContain(`data-page="${page}"`);
    }

    expect(indexHtml).toContain('data-page="curriculum-drafts"');
    expect(indexHtml).toContain("data-super-admin-only");
    expect(indexHtml).toContain('id="sidebar-toggle"');
    expect(appJs).toContain('sidebarBackdrop.id = "sidebar-backdrop"');
  });

  it("updates the admin title from the current navigation label without touching routing", () => {
    const title = { textContent: "" };
    const breadcrumb = { textContent: "" };
    const pages = [
      {
        dataset: { page: "users" },
        querySelector: () => ({ textContent: "Kullanıcılar" }),
      },
    ];
    const context = createContext({
      $: (id: string) => (id === "admin-page-title" ? title : breadcrumb),
      document: { querySelectorAll: () => pages },
    });
    const start = appJs.indexOf("function updatePlatformAdminHeading(");
    const end = appJs.indexOf("\nfunction setStudentBottomNavigation(", start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);

    runInContext(`${appJs.slice(start, end)}; updatePlatformAdminHeading("users")`, context);

    expect(title.textContent).toBe("Kullanıcılar");
    expect(breadcrumb.textContent).toBe("Yönetim Masası / Kullanıcılar");
    expect(appJs).toContain('currentPlatformRole === "SUPER_ADMIN"');
    expect(appJs).toContain("updatePlatformAdminHeading(page)");
  });

  it("scopes the redesigned shell and responsive layout to Superadmin", () => {
    expect(designSystem).toContain(".app.superadmin-shell .sidebar {");
    expect(designSystem).toContain(".app.superadmin-shell .data-table {");
    expect(designSystem).toContain(
      ".app.superadmin-shell .platform-nav-label[data-platform-nav-label]",
    );
    expect(designSystem).toContain("@media (max-width: 900px) {\n  .app.superadmin-shell .sidebar");
    expect(designSystem).toContain("@media (max-width: 600px) {\n  .app.superadmin-shell .topbar");
    expect(designSystem).toContain(".platform-page-heading {\n  display: none;");
    expect(designSystem).toContain(".platform-nav-label,\n.platform-sidebar-footer");
  });

  it("keeps the platform home and menu toggle available at mobile widths", () => {
    expect(indexHtml).toContain('data-page="dashboard" data-student-primary');
    expect(appJs).toMatch(
      /const platformHome =\s*item\.dataset\.page === "dashboard" && currentPlatformRole === "SUPER_ADMIN";/u,
    );
    expect(styles).toContain(".student-shell #sidebar-toggle {\n    display: none !important;");
    expect(styles).not.toContain("\n  #sidebar-toggle {\n    display: none !important;");
    expect(designSystem).toContain(".app.superadmin-shell .modal {");
    expect(designSystem).toContain(".app.superadmin-shell .table-wrap {");
  });

  it("loads the Super Admin home cards from the secured analytics API", async () => {
    const start = appJs.indexOf("async function loadPlatformDashboardSummary()");
    const end = appJs.indexOf('\n$("platform-dashboard-refresh")', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);

    const nodes = new Map<string, { textContent: string; dataset: Record<string, string> }>();
    for (const id of [
      "platform-dashboard-status",
      "platform-dashboard-registered-students",
      "platform-dashboard-active-students",
      "platform-dashboard-sessions",
      "platform-dashboard-not-continued",
      "platform-dashboard-technical-errors",
      "platform-dashboard-duration",
      "platform-dashboard-session-breakdown",
    ]) {
      nodes.set(id, { textContent: "—", dataset: {} });
    }
    let requestUrl = "";
    const context = createContext({
      currentPlatformRole: "SUPER_ADMIN",
      platformDashboardRequestRevision: 0,
      $: (id: string) => nodes.get(id),
      analyticsDateValue: (date: Date) => date.toISOString().slice(0, 10),
      authenticatedFetch: async (url: string) => {
        requestUrl = url;
        return {};
      },
      URLSearchParams,
      parseResponse: async () => ({
        period: { from: "2026-11-01T00:00:00.000Z", to: "2026-11-30T23:59:59.999Z" },
        overview: {
          registeredStudents: 124,
          activeStudents: 38,
          exerciseSessions: 51,
          trainingSessions: 27,
          averageExerciseDurationMs: 84500,
          startedNotContinuedStudents: 6,
          technicalErrors: 2,
        },
      }),
      analyticsDuration: (value: number | null) => (value === null ? "Veri yok" : "1 dk 25 sn"),
      formatDateTime: (value: string) => value.slice(0, 10),
    });

    await runInContext(`${appJs.slice(start, end)}; loadPlatformDashboardSummary()`, context);

    expect(requestUrl).toMatch(/^\/admin\/analytics\/overview\?/u);
    expect(nodes.get("platform-dashboard-registered-students")?.textContent).toBe("124");
    expect(nodes.get("platform-dashboard-active-students")?.textContent).toBe("38");
    expect(nodes.get("platform-dashboard-sessions")?.textContent).toBe("78");
    expect(nodes.get("platform-dashboard-session-breakdown")?.textContent).toBe(
      "51 egzersiz · 27 antrenman",
    );
    expect(nodes.get("platform-dashboard-duration")?.textContent).toBe("1 dk 25 sn");
    expect(nodes.get("platform-dashboard-not-continued")?.textContent).toBe("6");
    expect(nodes.get("platform-dashboard-technical-errors")?.textContent).toBe("2");
    expect(nodes.get("platform-dashboard-status")?.dataset.state).toBe("ready");
  });
});
