import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";
const source = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const index = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const code = source.slice(
  source.indexOf("function insightScope()"),
  source.indexOf(
    "// ---------- Ölçme & Değerlendirme ----------",
    source.indexOf("function insightScope()"),
  ),
);
function harness(missingIds: string[] = []) {
  const elements = new Map<string, ReturnType<typeof element>>();
  const missing = new Set(missingIds);
  function element() {
    return {
      textContent: "",
      innerHTML: "",
      disabled: false,
      classList: { add() {}, remove() {} },
      replaceChildren() {
        this.innerHTML = "";
      },
      setAttribute() {},
      close() {},
    };
  }
  const get = (id: string) => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id)!;
  };
  const lookup = (id: string) => (missing.has(id) ? null : get(id));
  const storage = new Map<string, string>();
  const context = createContext({
    uiMotion: { reset() {}, enhanceProgress() {}, enhanceAwards() {} },
    $: lookup,
    escapeHtml: (s: string) => s.replaceAll("<", "&lt;"),
    getStoredTokens: () => ({ accessToken: "token", tenantId: "personal" }),
    insightsIdentity: "student:personal",
    learningPathContinuation: null,
    learningPathNavigationRevision: 0,
    progressRequest: 0,
    gamificationRequest: 0,
    historyRequest: 0,
    insightHistoryPage: 1,
    insightAwards: [],
    insightNewAwards: new Map(),
    isPlatformUser: false,
    isStudentUser: true,
    questionHistoryRequest: 0,
    insightQuestionHistoryPage: 1,
    URLSearchParams,
    sessionStorage: {
      getItem: (k: string) => storage.get(k) || null,
      setItem: (k: string, v: string) => storage.set(k, v),
    },
  });
  runInContext(code, context);
  return { get, context, run: (s: string) => runInContext(s, context) };
}
describe("progress/gamification production UI helpers", () => {
  it("labels route-wide and current-section progress separately and keeps practice counts distinct", async () => {
    const h = harness();
    h.run(`insightApi=(path)=>Promise.resolve(path==='progress'?{
      summary:{sessionCount:8,attemptCount:5,correctCount:4,scoredCount:5,accuracy:.8},
      training:{completedTrainingSessionCount:2,skills:[]},items:[],development:[]
    }:path==='gamification'?{
      totalPoints:0,currentDays:0,longestDays:0,badges:[],trophies:[],recentPointEvents:[],categoryProgress:{},nextTargets:[]
    }:path.startsWith('history')?{page:1,total:0,pageSize:5,items:[]}:path.startsWith('progress/questions')?{page:1,totalAttempts:0,pageSize:10,uniqueQuestionCount:0,firstAttempt:{scored:false,accuracy:null},items:[]}: {
      currentLevel:{name:'3. Seviye'},overallProgress:{completed:2,total:9,percent:22},
      routeProgress:{completed:6,total:22,percent:27},paths:[],today:{recentActivity:[]}
    })`);

    await h.run("loadProgress()");

    const metrics = h.get("progress-summary").innerHTML;
    const routeProgress = h.get("progress-path").innerHTML;
    expect(metrics).toContain("Tamamlanan antrenman");
    expect(metrics).toContain('<strong id="progress-sessions">2</strong>');
    expect(metrics).not.toContain('<strong id="progress-sessions">8</strong>');
    expect(metrics).toContain("Alıştırma doğruluğu");
    expect(routeProgress).toContain("MEVCUT BÖLÜM İLERLEMESİ");
    expect(routeProgress).toContain("2 / 9 adım tamamlandı");
    expect(routeProgress).not.toContain("6 / 22");
    expect(routeProgress).toContain('aria-label="Mevcut bölüm ilerlemesi"');
    const study = h.get("progress-study").innerHTML;
    expect(study).toContain("<dt>Farklı soru</dt>");
    expect(study).toContain("<dt>Yanıt denemesi</dt>");
    expect(study).toContain("Aynı soruya verilen tekrar yanıtları farklı soru sayısını artırmaz.");
    expect(index).toContain('aria-label="Mevcut bölüm ilerlemesi"');
  });

  it("keeps UTC reporting week boundaries on the correct calendar date", () => {
    const h = harness();
    expect(h.run('insightDate("2026-09-06T23:59:59.999Z", false, true)')).toBe("06.09.2026");
  });
  it("distinguishes missing accuracy from zero and formats milliseconds as seconds", () => {
    const h = harness();
    expect(h.run("formatAccuracy(null)")).toBe("—");
    expect(h.run("formatAccuracy(0)")).toBe("0%");
    expect(h.run("formatAvgTime(null)")).toBe("");
    expect(h.run("formatAvgTime(12000)")).toBe("12 sn");
    expect(h.run("formatAvgTime(500)")).toBe("0,5 sn");
  });
  it("keeps real accuracy and counts without inventing mastery or null time", () => {
    const h = harness();
    h.run(
      `renderProgressList([{skillId:'a',skillName:'Ana fikir',sessionCount:1,attemptCount:3,correctCount:1,accuracy:.5,avgTimeMs:null}])`,
    );
    const html = h.get("progress-skills").innerHTML;
    expect(html).toContain("50%");
    expect(html).not.toContain("skill-time");
    expect(html).not.toContain("mastery");
  });
  it("does not celebrate existing badges on first visit or repeat them after refresh", () => {
    const h = harness();
    expect(h.run(`observeInsightAwards({badges:[{id:'old'}]}).size`)).toBe(0);
    expect(h.run(`observeInsightAwards({badges:[{id:'old'},{id:'new'}]}).has('new')`)).toBe(true);
    h.run("insightNewAwards.clear()");
    expect(h.run(`observeInsightAwards({badges:[{id:'old'},{id:'new'}]}).size`)).toBe(0);
  });
  it("isolates badge observations between students and contexts", () => {
    const h = harness();
    h.run(`observeInsightAwards({badges:[]});insightsIdentity='student:organization'`);
    expect(h.run(`observeInsightAwards({badges:[{id:'org-award'}]}).size`)).toBe(0);
  });
  it("discards late progress responses after account/context reset", async () => {
    const h = harness();
    let release!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    h.context.pending = pending;
    h.run("insightApi=()=>pending");
    const load = h.run("loadProgress()");
    h.run("resetInsights()");
    release({ items: [], summary: {}, badges: [] });
    await load;
    expect(h.get("progress-summary").innerHTML).toBe("");
    expect(h.get("progress-skills").innerHTML).toBe("");
  });
  it("tolerates optional development containers missing from the page", async () => {
    const h = harness(["development-comparison", "development-journey-summary"]);
    h.run(
      `insightApi=(path)=>path==='progress'?Promise.resolve({summary:{sessionCount:0,accuracy:null,attemptCount:0,correctCount:0,scoredCount:0},training:{skills:[]},development:[],items:[]}):path==='gamification'?Promise.resolve({totalPoints:0,currentDays:0,longestDays:0,badges:[],trophies:[],recentPointEvents:[],categoryProgress:{},nextTargets:[]}):path.startsWith('history')?Promise.resolve({page:1,total:0,pageSize:5,items:[]}):path.startsWith('progress/questions')?Promise.resolve({page:1,totalAttempts:0,pageSize:10,uniqueQuestionCount:0,firstAttempt:{scored:false,accuracy:null},items:[]}):Promise.resolve({currentLevel:null,overallProgress:{completed:0,total:0,percent:0}})`,
    );
    await expect(h.run("loadProgress()")).resolves.toBeUndefined();
  });
  it("shows only earned badges and handles missing description without claiming success", () => {
    const h = harness();
    h.run(
      `renderGamification({totalPoints:0,currentDays:0,longestDays:0,lastActivityDate:null,badges:[],recentPointEvents:[]})`,
    );
    expect(h.get("gamification-badges").innerHTML).toContain("Henüz kazanılmış rozet yok");
    expect(h.get("gamification-badges").innerHTML).not.toContain("data-badge-index");
    expect(h.get("gamification-total-points").textContent).toBe("0");
  });
});
