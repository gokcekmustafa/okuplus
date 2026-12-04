// OkuPratik — minimal SPA (vanilla JS)
import { createUiMotion, loadingSkeleton } from "./ui-motion.js";
import {
  createGoogleLoginDiagnostic,
  formatGoogleLoginError,
  formatLoginError,
  setupPasswordVisibilityToggle,
} from "./auth-ui.js";
import {
  createOidcNonce,
  createSecureStorageBridge,
  detectNativeMobilePlatform,
  detectNativeMobileRuntime,
  requestNativeGoogleCredential,
} from "./mobile-auth.js";
import { createGuestDiagnosticClient } from "./guest-diagnostic-client.js";
import { createForegroundReadingTimer } from "./fast-reading-timer.js";

const uiMotion = createUiMotion();
// Web'de access + refresh token localStorage'da tutulur. Native kabukta
// tokenlar uygulamanın secure-storage köprüsünde tutulur.
// Sayfa yenilendiğinde /auth/me ile doğrulanır; 401 ise /auth/refresh denenir.

const runtimeConfig = globalThis.__OKUPRATIK_RUNTIME__ ?? {};
const configuredApiBaseUrl =
  typeof runtimeConfig.apiBaseUrl === "string" ? runtimeConfig.apiBaseUrl.replace(/\/$/u, "") : "";
const nativeMobileRuntime = detectNativeMobileRuntime(runtimeConfig);
const secureStoragePlugin = nativeMobileRuntime
  ? createSecureStorageBridge(runtimeConfig.secureStorageNativePlugin)
  : null;
const googleSignInPlugin = runtimeConfig.googleSignInPlugin ?? null;
const nativePlatform = detectNativeMobilePlatform(runtimeConfig);
let googleSocialConfig = null;
const SECURE_SESSION_KEY = "oku.session.v1";
const nativeSession = { accessToken: null, refreshToken: null, tenantId: null };
let currentPage = null;
let profileView = null;
let accountDeletionAdminPage = 1;
let accountDeletionAdminFilter = "pending";
let accountDeletionAdminRequestRevision = 0;
let platformDashboardRequestRevision = 0;
let supportAdminPage = 1;
let supportAdminRequestRevision = 0;
let notificationPollingTimer = null;
let notificationRequestRevision = 0;
let notificationItems = [];

function resolveApiRequest(input) {
  if (!configuredApiBaseUrl || typeof input !== "string" || !input.startsWith("/")) {
    return input;
  }
  return new URL(input, configuredApiBaseUrl).toString();
}

// The web SPA keeps same-origin fetch behavior. Native Capacitor builds route
// the same requests to the explicit API origin without rewriting 69 call sites.
if (configuredApiBaseUrl) {
  const browserFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input, init) => browserFetch(resolveApiRequest(input), init);
}

const STORAGE_KEYS = {
  accessToken: "oku.accessToken",
  refreshToken: "oku.refreshToken",
  tenantId: "oku.tenantId",
  soundEffects: "oku.soundEffects",
  theme: "oku.theme",
};

const GUEST_SESSION_STORAGE_KEY = "oku.guestDiagnostic.sessionId";

const guestDiagnosticState = {
  sessionId: null,
  questions: [],
  questionCount: 0,
  currentIndex: 0,
  selectedAnswerIds: [],
  clientAnswerId: null,
  feedbackReady: false,
  busy: false,
};

const guestDiagnosticClient = createGuestDiagnosticClient({
  nativeMobileRuntime,
  secureStorage: secureStoragePlugin,
  browserCsrfHeaders: guestCsrfHeaders,
  parseResponse,
});

const $ = (id) => document.getElementById(id);

function storedTheme() {
  return localStorage.getItem(STORAGE_KEYS.theme) === "dark" ? "dark" : "light";
}

function applyTheme(theme) {
  const resolvedTheme = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = resolvedTheme;
  const toggle = $("theme-toggle");
  if (!toggle) return;
  const dark = resolvedTheme === "dark";
  toggle.setAttribute("aria-pressed", String(dark));
  toggle.setAttribute("aria-label", dark ? "Açık temaya geç" : "Koyu temaya geç");
  toggle.title = dark ? "Açık temaya geç" : "Koyu temaya geç";
  const icon = toggle.querySelector("span");
  if (icon)
    icon.innerHTML = `<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/ui-icons.svg#${dark ? "sun" : "moon"}"></use></svg>`;
}

function setupThemeEvents() {
  applyTheme(storedTheme());
  $("theme-toggle")?.addEventListener("click", () => {
    const nextTheme = storedTheme() === "dark" ? "light" : "dark";
    localStorage.setItem(STORAGE_KEYS.theme, nextTheme);
    applyTheme(nextTheme);
  });
}

function setupPersonDataEvents() {
  const phoneIds = [
    "signup-phone",
    "account-profile-phone",
    "tenant-form-admin-phone",
    "user-form-phone",
    "student-form-phone",
    "teacher-form-phone",
    "branch-form-phone",
  ];
  for (const id of phoneIds) {
    const input = $(id);
    if (!input) continue;
    input.addEventListener("blur", () => {
      const formatted = formatTurkishPhoneValue(input.value);
      if (formatted) input.value = formatted;
    });
  }
}

let inFlight = false;
let insightsIdentity = "";
let progressRequest = 0;
let gamificationRequest = 0;
let historyRequest = 0;
let todayLoading = false;
let learningPathLoading = false;
let studentHomeNextNode = null;
let studentHomeNextScope = null;
let learningPathContinuation = null;
let learningPathReturnPosition = null;
let learningPathTransitionRetryAction = null;
const learningPathNodeStartRequests = new Set();
let learningPathTimingActive = false;
let learningPathCompletionTimingMarked = false;
let learningPathTimingSequence = 0;
let learningPathTransitionSequence = 0;
let learningPathNavigationRevision = 0;
let stationTransitionRevision = 0;
let stationTransitionOwner = null;
let learningPathCourseModules = [];
let selectedLearningPathModuleKey = null;
let pendingP1Reconcile = null;
let pendingP1CycleReconcile = null;
const insightRequests = new Map();
let insightHistoryPage = 1;
let insightQuestionHistoryPage = 1;
let questionHistoryRequest = 0;
let insightAwards = [];
const insightNewAwards = new Map();
let celebrationTimer = null;
let celebrationLastFocus = null;
let rewardAudioContext = null;
let rewardAudioPrimed = false;
let latestEntitlements = null;
let latestBillingSubscription = null;
let latestBillingAccount = null;
let billingAccountRequest = 0;
let billingCancelTrigger = null;

const PREMIUM_UX_STATES = Object.freeze({
  FREE_ACTIVE: "FREE_ACTIVE",
  FREE_LIMIT_WARNING: "FREE_LIMIT_WARNING",
  FREE_LIMIT_REACHED: "FREE_LIMIT_REACHED",
  PREMIUM_ACTIVE: "PREMIUM_ACTIVE",
});

const BILLING_ACCOUNT_STATES = Object.freeze({
  FREE: "FREE",
  PREMIUM_ACTIVE: "PREMIUM_ACTIVE",
  PREMIUM_PENDING: "PREMIUM_PENDING",
  PREMIUM_CANCELING: "PREMIUM_CANCELING",
  PREMIUM_CANCELED: "PREMIUM_CANCELED",
  PREMIUM_EXPIRED: "PREMIUM_EXPIRED",
});

const BILLING_ACCOUNT_STATE_LABELS = Object.freeze({
  FREE: "Ücretsiz Paket",
  PREMIUM_ACTIVE: "Ücretli Paket aktif",
  PREMIUM_PENDING: "Ücretli Paket işlemi beklemede",
  PREMIUM_CANCELING: "Ücretli Paket iptali işleniyor",
  PREMIUM_CANCELED: "Ücretli Paket aboneliği iptal edildi",
  PREMIUM_EXPIRED: "Ücretli Paket süresi sona erdi",
});

const PLAN_LABELS = Object.freeze({
  PLAN_FREE: "Ücretsiz Paket",
  PLAN_PREMIUM: "Ücretli Paket",
});

const PLATFORM_ROLE_LABELS = Object.freeze({
  SUPER_ADMIN: "Platform yöneticisi",
  CONTENT_EDITOR: "İçerik editörü",
});

const ENTITLEMENT_SOURCE_LABELS = Object.freeze({
  ADMIN: "Yönetici tarafından tanımlandı",
  BILLING: "Ödeme ve abonelik",
  SUBSCRIPTION: "Abonelik",
  DEFAULT: "Varsayılan paket",
  PREMIUM_TRIAL: "Ücretli Paket denemesi",
});

function planLabel(code) {
  return PLAN_LABELS[code] || "Paket";
}

function platformRoleLabel(role) {
  return PLATFORM_ROLE_LABELS[role] || "Yok";
}

function entitlementSourceLabel(source) {
  return ENTITLEMENT_SOURCE_LABELS[source] || source || "Belirtilmemiş";
}

function generalStatusLabel(status) {
  return (
    {
      ACTIVE: "Aktif",
      INACTIVE: "Pasif",
      PENDING: "Beklemede",
      INVITED: "Davet edildi",
      SUSPENDED: "Askıda",
      CLOSED: "Kapatıldı",
      LEFT: "Ayrıldı",
      COMPLETED: "Tamamlandı",
      REMOVED: "Kaldırıldı",
    }[status] ||
    status ||
    "Belirtilmemiş"
  );
}

function setAsyncButtonState(button, busy, pendingLabel) {
  if (!button) return;
  const label = button.querySelector(".btn-label");
  if (busy) {
    if (!button.dataset.idleLabel)
      button.dataset.idleLabel = label?.textContent || button.textContent;
    if (button.matches(".learning-map-v6-node")) {
      const action = button.querySelector(".learning-map-v6-action");
      if (action) {
        button.dataset.idleAction = action.textContent || "";
        action.textContent = pendingLabel;
      }
      // Keep the station number and marker visible while the request is in
      // flight. The pending class supplies the visual loading animation.
    } else if (label) {
      label.textContent = pendingLabel;
      label.classList.remove("hidden");
    } else if (!button.matches(".learning-path-step-card")) {
      button.textContent = pendingLabel;
    }
  } else if (button.dataset.idleLabel) {
    if (button.matches(".learning-map-v6-node")) {
      const action = button.querySelector(".learning-map-v6-action");
      if (action && button.dataset.idleAction !== undefined) {
        action.textContent = button.dataset.idleAction;
      }
      delete button.dataset.idleAction;
    } else if (label) {
      label.textContent = button.dataset.idleLabel;
      label.classList.remove("hidden");
    } else if (!button.matches(".learning-path-step-card"))
      button.textContent = button.dataset.idleLabel;
    delete button.dataset.idleLabel;
  }
  button.disabled = busy;
  if (busy) button.setAttribute("aria-busy", "true");
  else button.removeAttribute("aria-busy");
  button.classList.toggle("is-pending", busy);
  button.querySelector(".btn-spinner")?.classList.toggle("hidden", !busy);
}

const PREMIUM_LIMIT_FEATURES = new Set(["PRACTICE", "PRACTICE_QUESTION"]);

// ---------- Yardımcılar ----------

function getStoredTokens() {
  if (nativeMobileRuntime) return { ...nativeSession };
  return {
    accessToken: null,
    refreshToken: null,
    tenantId: localStorage.getItem(STORAGE_KEYS.tenantId),
  };
}

async function hydrateNativeSession() {
  if (!nativeMobileRuntime) return;
  try {
    const serialized = await secureStoragePlugin?.getItem?.(SECURE_SESSION_KEY);
    if (!serialized) return;
    const parsed = JSON.parse(serialized);
    nativeSession.accessToken = typeof parsed?.accessToken === "string" ? parsed.accessToken : null;
    nativeSession.refreshToken =
      typeof parsed?.refreshToken === "string" ? parsed.refreshToken : null;
    nativeSession.tenantId = typeof parsed?.tenantId === "string" ? parsed.tenantId : null;
  } catch {
    nativeSession.accessToken = null;
    nativeSession.refreshToken = null;
    nativeSession.tenantId = null;
  } finally {
    // Never leave a legacy browser token copy in a native WebView storage.
    localStorage.removeItem(STORAGE_KEYS.accessToken);
    localStorage.removeItem(STORAGE_KEYS.refreshToken);
    localStorage.removeItem(STORAGE_KEYS.tenantId);
  }
}

function soundEffectsEnabled() {
  return localStorage.getItem(STORAGE_KEYS.soundEffects) === "true";
}

function hasBrowserCookie(name) {
  return document.cookie.split(";").some((part) => part.trim().startsWith(`${name}=`));
}

function playRewardSound(kind) {
  if (!soundEffectsEnabled() || !rewardAudioPrimed) return;
  try {
    rewardAudioContext ||= new AudioContext();
    if (rewardAudioContext.state === "suspended") void rewardAudioContext.resume();
    const oscillator = rewardAudioContext.createOscillator();
    const gain = rewardAudioContext.createGain();
    const now = rewardAudioContext.currentTime;
    const notes = kind === "wrong" ? [220, 185] : kind === "badge" ? [392, 523, 659] : [523, 659];
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(notes[0], now);
    notes
      .slice(1)
      .forEach((note, index) =>
        oscillator.frequency.setValueAtTime(note, now + (index + 1) * 0.08),
      );
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.045, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + notes.length * 0.08 + 0.12);
    oscillator.connect(gain).connect(rewardAudioContext.destination);
    oscillator.start(now);
    oscillator.stop(now + notes.length * 0.08 + 0.14);
  } catch {
    /* Sound is progressive enhancement and never blocks learning. */
  }
}

function celebrationKey(key) {
  return "oku.celebration." + key;
}

function showCelebration({
  icon,
  eyebrow,
  title,
  detail,
  reward,
  kind = "success",
  key,
  major = false,
  duration,
}) {
  if (key) {
    try {
      if (sessionStorage.getItem(celebrationKey(key)) === "shown") return;
      sessionStorage.setItem(celebrationKey(key), "shown");
    } catch {
      /* Optional session storage. */
    }
  }
  const layer = $("celebration-layer");
  if (!layer) return;
  clearTimeout(celebrationTimer);
  celebrationLastFocus = document.activeElement;
  $("celebration-icon").textContent = icon;
  $("celebration-eyebrow").textContent = eyebrow;
  $("celebration-title").textContent = title;
  $("celebration-detail").textContent = presentationText(detail);
  $("celebration-reward").textContent = reward || "";
  layer.dataset.kind = kind;
  layer.classList.toggle("celebration-major", major);
  layer.classList.remove("hidden");
  playRewardSound(kind);
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (major && !reduceMotion && typeof navigator.vibrate === "function")
    navigator.vibrate([18, 24, 18]);
  if (major && !reduceMotion) {
    const particles = $("celebration-particles");
    particles.replaceChildren();
    for (let i = 0; i < 18; i++) {
      const particle = document.createElement("span");
      particle.style.setProperty("--particle-x", String((Math.random() - 0.5) * 260) + "px");
      particle.style.setProperty("--particle-y", String(-80 - Math.random() * 130) + "px");
      particle.style.setProperty("--particle-delay", String(Math.random() * 120) + "ms");
      particles.appendChild(particle);
    }
  }
  celebrationTimer = setTimeout(
    hideCelebration,
    Number.isFinite(duration) ? Math.min(4200, Math.max(800, duration)) : major ? 4200 : 2200,
  );
}

function presentationText(value) {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (!value || typeof value !== "object") return "";
  for (const key of ["explanation", "message", "detail", "text"]) {
    if (typeof value[key] === "string" && value[key].trim()) return value[key].trim();
  }
  return "";
}

function hideCelebration() {
  const layer = $("celebration-layer");
  if (!layer) return;
  const restoreFocus = layer.contains(document.activeElement);
  layer.classList.add("hidden");
  $("celebration-particles")?.replaceChildren();
  if (
    restoreFocus &&
    celebrationLastFocus?.isConnected !== false &&
    typeof celebrationLastFocus?.focus === "function"
  )
    celebrationLastFocus.focus({ preventScroll: true });
  celebrationLastFocus = null;
}

async function setStoredSession(data) {
  const tenantId = data?.tenantContext?.tenantId ?? data?.user?.tenantContext?.tenantId ?? "";
  if (nativeMobileRuntime) {
    if (typeof secureStoragePlugin?.setItem !== "function") {
      throw Object.assign(new Error("Native secure storage is unavailable"), {
        code: "SECURE_STORAGE_UNAVAILABLE",
      });
    }
    const tokens = data?.tokens ?? {};
    const session = {
      accessToken: typeof tokens.accessToken === "string" ? tokens.accessToken : null,
      refreshToken: typeof tokens.refreshToken === "string" ? tokens.refreshToken : null,
      tenantId,
    };
    await secureStoragePlugin.setItem(SECURE_SESSION_KEY, JSON.stringify(session));
    nativeSession.accessToken = session.accessToken;
    nativeSession.refreshToken = session.refreshToken;
    nativeSession.tenantId = tenantId;
    return;
  }
  if (tenantId) localStorage.setItem(STORAGE_KEYS.tenantId, tenantId);
  localStorage.removeItem(STORAGE_KEYS.accessToken);
  localStorage.removeItem(STORAGE_KEYS.refreshToken);
}

function clearStoredSession() {
  profileView = null;
  resetInsights();
  latestEntitlements = null;
  latestBillingSubscription = null;
  latestBillingAccount = null;
  billingAccountRequest++;
  rememberExerciseSession(null);
  resetExerciseState();
  exerciseRequestedSessionId = null;
  exerciseScope = null;
  if (nativeMobileRuntime) {
    nativeSession.accessToken = null;
    nativeSession.refreshToken = null;
    nativeSession.tenantId = null;
    void secureStoragePlugin?.remove?.(SECURE_SESSION_KEY);
    localStorage.removeItem(STORAGE_KEYS.accessToken);
    localStorage.removeItem(STORAGE_KEYS.refreshToken);
    localStorage.removeItem(STORAGE_KEYS.tenantId);
    return;
  }
  localStorage.removeItem(STORAGE_KEYS.accessToken);
  localStorage.removeItem(STORAGE_KEYS.refreshToken);
  localStorage.removeItem(STORAGE_KEYS.tenantId);
}

function authHeaders(accessToken, tenantId) {
  const headers = { "content-type": "application/json" };
  if (accessToken) {
    headers.authorization = `Bearer ${accessToken}`;
  }
  if (tenantId) {
    headers["x-tenant-id"] = tenantId;
  }
  return headers;
}

function csrfHeaders() {
  const cookie = document.cookie
    .split(";")
    .find((part) => part.trim().startsWith("__Host-oku_csrf="));
  if (!cookie) return {};
  const value = cookie.trim().slice("__Host-oku_csrf=".length);
  try {
    return { "x-csrf-token": decodeURIComponent(value) };
  } catch {
    return { "x-csrf-token": value };
  }
}

function guestCsrfHeaders() {
  const cookie = document.cookie
    .split(";")
    .find((part) => part.trim().startsWith("__Host-oku_guest_csrf="));
  if (!cookie) return {};
  const value = cookie.trim().slice("__Host-oku_guest_csrf=".length);
  try {
    return { "x-csrf-token": decodeURIComponent(value) };
  } catch {
    return { "x-csrf-token": value };
  }
}

function storedGuestSessionId() {
  try {
    return sessionStorage.getItem(GUEST_SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function setStoredGuestSessionId(sessionId) {
  try {
    sessionStorage.setItem(GUEST_SESSION_STORAGE_KEY, sessionId);
  } catch {
    /* Session ID is only a convenience; credentials remain in secure storage/cookies. */
  }
}

async function claimGuestDiagnosticForCurrentUser() {
  const sessionId = guestDiagnosticState.sessionId || storedGuestSessionId();
  const { accessToken, tenantId } = getStoredTokens();
  if (!sessionId || !accessToken) return false;

  try {
    await guestApi(`/guest/diagnostics/${encodeURIComponent(sessionId)}/claim`, {
      method: "POST",
      headers: authHeaders(accessToken, tenantId),
    });
    await clearStoredGuestSession();
    return true;
  } catch {
    // Account access must not be blocked by an expired or already-cleared
    // guest cookie. The server remains the source of truth for the claim.
    return false;
  }
}

function renderClaimedGuestDiagnostic(data) {
  const card = $("guest-diagnostic-card");
  const summary = $("guest-diagnostic-home-summary");
  const level = $("guest-diagnostic-home-level");
  const result = data?.result;
  if (!card || !summary || !level || !result) {
    card?.classList.add("hidden");
    return;
  }

  const levelName =
    typeof result.recommendedLevelName === "string" ? result.recommendedLevelName.trim() : "";
  const confidenceCopy =
    result.confidenceState === "USABLE_SIGNAL"
      ? "Tanı sonucu öğrenme yolunun başlangıcını seçmene yardımcı olacak."
      : "Bu sonuç başlangıç için bir öneridir; ilerledikçe seviyen daha netleşir.";
  summary.textContent = `${confidenceCopy} ${result.questionCount} soruluk tanı hesabına bağlandı.`;
  level.textContent = levelName || "Başlangıç adımını keşfet";
  card.classList.remove("hidden");
}

async function loadClaimedGuestDiagnostic() {
  const { accessToken, tenantId } = getStoredTokens();
  if (!accessToken) return;
  try {
    const response = await fetch("/student/guest-diagnostic", {
      headers: authHeaders(accessToken, tenantId),
    });
    renderClaimedGuestDiagnostic(await parseResponse(response));
  } catch {
    $("guest-diagnostic-card")?.classList.add("hidden");
  }
}

async function clearStoredGuestSession() {
  await guestDiagnosticClient.clear();
  try {
    sessionStorage.removeItem(GUEST_SESSION_STORAGE_KEY);
  } catch {
    /* Session storage is optional. */
  }
  guestDiagnosticState.sessionId = null;
  guestDiagnosticState.questions = [];
  guestDiagnosticState.questionCount = 0;
  guestDiagnosticState.currentIndex = 0;
  guestDiagnosticState.selectedAnswerIds = [];
  guestDiagnosticState.clientAnswerId = null;
  guestDiagnosticState.feedbackReady = false;
}

async function clearExpiredGuestSessionOrReport() {
  try {
    await clearStoredGuestSession();
    return true;
  } catch (error) {
    showGuestError(error, "Tekrar dene");
    return false;
  }
}

async function guestApi(path, options = {}) {
  return guestDiagnosticClient.request(path, options);
}

async function parseResponse(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body?.error?.message ?? `İstek başarısız (${res.status})`);
    err.status = res.status;
    err.code = body?.error?.code;
    err.details = body?.error?.details;
    err.requestId = res.headers.get("x-request-id");
    if (isPremiumLimitError(err)) showPremiumPaywall(err.details, err.message);
    throw err;
  }
  return body?.data;
}

function reportLearningPathClientError(error, phase) {
  try {
    const { accessToken, tenantId } = getStoredTokens();
    if (!accessToken) return;
    const body = {
      phase,
      name: error?.name ?? "UnknownError",
      status: typeof error?.status === "number" ? error.status : null,
      code: error?.code ?? null,
      message: error?.message ?? null,
      requestId: error?.requestId ?? null,
    };
    void fetch("/student/learning-path/client-diagnostic", {
      method: "POST",
      credentials: "include",
      headers: {
        ...authHeaders(accessToken, tenantId),
        ...csrfHeaders(),
      },
      body: JSON.stringify(body),
    }).catch(() => {
      // Client diagnostics must never affect the learning path UI.
    });
  } catch {
    // Client diagnostics must never affect the learning path UI.
  }
}

function formatStudentError(error, fallback = "Bir sorun oluştu. Lütfen tekrar dene.") {
  if (error?.code === "UNAUTHORIZED" || error?.status === 401)
    return "Oturumun sona ermiş olabilir. Tekrar giriş yapmayı dene.";
  if (error?.code === "FORBIDDEN" || error?.status === 403)
    return "Bu adıma şu anda erişilemiyor. Sayfayı yenileyip tekrar dene.";
  if (error?.code === "VALIDATION_ERROR" || error?.status === 400)
    return "Bilgileri kontrol edip tekrar dene.";
  if (error?.status === 409) return "Bu işlem zaten kaydedilmiş olabilir. Biraz sonra tekrar dene.";
  if (error?.status >= 500) return "Bir bağlantı sorunu oldu. Biraz sonra tekrar dene.";
  return fallback;
}

function setGuestPhase(phase) {
  const sections = {
    intro: "guest-intro",
    loading: "guest-loading",
    error: "guest-error",
    question: "guest-question-view",
    result: "guest-result-view",
  };
  for (const [name, id] of Object.entries(sections))
    $(id)?.classList.toggle("hidden", name !== phase);
  $("guest-skill-grid")?.classList.toggle("hidden", phase !== "intro");
  $("view-guest")?.classList.toggle("guest-diagnostic-mode", phase !== "intro");
}

function showGuest() {
  $("view-login")?.classList.add("hidden");
  $("view-app")?.classList.add("hidden");
  $("view-guest")?.classList.remove("hidden");
  closeSidebar();
}

function showGuestLanding() {
  showGuest();
  setGuestPhase("intro");
}

function showGuestLoading(
  title = "Tanı hazırlanıyor…",
  detail = "Sorularını güvenli şekilde yüklüyoruz.",
) {
  showGuest();
  setGuestPhase("loading");
  const heading = $("guest-loading")?.querySelector("h2");
  if (heading) heading.textContent = title;
  const message = $("guest-loading")?.querySelector("p");
  if (message) message.textContent = detail;
}

function guestErrorMessage(error) {
  if (
    error?.code === "GUEST_SECURE_STORAGE_UNAVAILABLE" ||
    error?.code === "GUEST_CREDENTIAL_MISSING" ||
    error?.code === "GUEST_CREDENTIAL_INVALID"
  ) {
    return error.message;
  }
  if (error?.status === 409)
    return "Tanı oturumun şu anda işleniyor. Birkaç saniye bekleyip tekrar dene.";
  if (error?.status === 429) return "Çok fazla deneme yapıldı. Lütfen biraz sonra tekrar dene.";
  if (!error?.status && (error?.name === "TypeError" || error?.message === "Failed to fetch"))
    return "Bağlantı kurulamadı. İnternet bağlantını kontrol edip tekrar dene.";
  if (error?.status >= 500) return "Tanı şu anda kullanılamıyor. Lütfen biraz sonra tekrar dene.";
  if (error?.status === 400) return "Tanı isteği tamamlanamadı. Lütfen tekrar dene.";
  return "Tanı oturumun sona ermiş olabilir. Yeni bir tanı başlatmayı deneyebilirsin.";
}

function isGuestSessionExpired(error) {
  return error?.status === 401 || error?.status === 404 || error?.status === 410;
}

function showGuestError(error, retryLabel = "Tekrar dene") {
  showGuest();
  setGuestPhase("error");
  $("guest-error-message").textContent = guestErrorMessage(error);
  $("guest-retry").textContent = retryLabel;
  requestAnimationFrame(() => $("guest-retry")?.focus({ preventScroll: true }));
}

function guestSkillLabel(skill) {
  return (
    {
      RC_MAIN_IDEA: "Ana fikir",
      RC_DETAIL: "Detay",
      RC_INFERENCE: "Çıkarım",
    }[skill] || "Okuma becerisi"
  );
}

function guestDifficultyLabel(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  if (value < 0.45) return "Kolay";
  if (value < 0.6) return "Orta";
  return "İleri";
}

function resetGuestAnswerFeedback() {
  const feedback = $("guest-answer-feedback");
  feedback?.classList.add("hidden");
  feedback?.classList.remove("is-correct", "is-wrong");
  $("guest-feedback-title").textContent = "";
  $("guest-feedback-message").textContent = "";
  $("guest-feedback-correct").classList.add("hidden");
  $("guest-feedback-correct-list").replaceChildren();
  $("guest-feedback-explanation").textContent = "";
  $("guest-feedback-explanation").classList.add("hidden");
}

function renderGuestFeedback(feedback) {
  const feedbackView = $("guest-answer-feedback");
  if (!feedbackView) return;

  const isCorrect = feedback?.isCorrect === true;
  const correctOptions = Array.isArray(feedback?.correctOptions)
    ? feedback.correctOptions.filter((option) => option && typeof option.text === "string")
    : [];
  feedbackView.classList.remove("hidden", "is-correct", "is-wrong");
  feedbackView.classList.add(isCorrect ? "is-correct" : "is-wrong");
  $("guest-feedback-title").textContent = isCorrect
    ? "Harika, doğru cevap!"
    : "Bu kez olmadı — birlikte kontrol edelim.";
  $("guest-feedback-message").textContent =
    typeof feedback?.message === "string"
      ? feedback.message
      : isCorrect
        ? "Yanıtın tanıya kaydedildi."
        : "Yanıtın tanıya kaydedildi; doğru seçeneği aşağıda görebilirsin.";

  const correct = $("guest-feedback-correct");
  const correctList = $("guest-feedback-correct-list");
  correctList.replaceChildren();
  if (!isCorrect && correctOptions.length) {
    correct.classList.remove("hidden");
    for (const option of correctOptions) {
      const item = document.createElement("li");
      item.textContent = option.text;
      correctList.appendChild(item);
    }
  } else {
    correct.classList.add("hidden");
  }

  const explanation = typeof feedback?.explanation === "string" ? feedback.explanation.trim() : "";
  $("guest-feedback-explanation").textContent = explanation;
  $("guest-feedback-explanation").classList.toggle("hidden", !explanation);
}

function setGuestAnswerOptionsDisabled(disabled) {
  for (const option of document.querySelectorAll(".guest-answer-option")) {
    option.disabled = disabled;
    option.setAttribute("aria-disabled", String(disabled));
  }
}

function renderGuestQuestion() {
  const question = guestDiagnosticState.questions[guestDiagnosticState.currentIndex];
  if (!question) return;

  setGuestPhase("question");
  const total = guestDiagnosticState.questionCount || guestDiagnosticState.questions.length;
  const position = Number(question.position) || guestDiagnosticState.currentIndex + 1;
  const progress = total > 0 ? Math.round(((position - 1) / total) * 100) : 0;
  $("guest-question-view").dataset.questionType = question.questionType || "";
  $("guest-progress-label").textContent = `${position} / ${total}`;
  $("guest-progress-status").textContent =
    position === total ? "Son sorudasın." : "Kısa ve dikkatli yanıtla.";
  $("guest-progress-track").setAttribute("aria-valuemax", String(total));
  $("guest-progress-track").setAttribute("aria-valuenow", String(position - 1));
  $("guest-progress-value").style.width = `${progress}%`;
  $("guest-question-meta").textContent = `${guestSkillLabel(question.skill)}${
    guestDifficultyLabel(question.difficulty)
      ? ` · ${guestDifficultyLabel(question.difficulty)}`
      : ""
  }`;
  $("guest-question-prompt").textContent = question.prompt || "";
  $("guest-question-error").textContent = "";
  $("guest-question-error").classList.add("hidden");
  guestDiagnosticState.feedbackReady = false;
  resetGuestAnswerFeedback();

  const passage = $("guest-passage");
  const content = question.content;
  if (content?.body || content?.title) {
    passage.classList.remove("hidden");
    $("guest-passage-title").textContent = content.title || "";
    $("guest-passage-body").textContent = content.body || "";
  } else {
    passage.classList.add("hidden");
    $("guest-passage-title").textContent = "";
    $("guest-passage-body").textContent = "";
  }

  const answerList = $("guest-answer-list");
  answerList.replaceChildren();
  guestDiagnosticState.selectedAnswerIds = [];
  guestDiagnosticState.clientAnswerId =
    typeof crypto?.randomUUID === "function"
      ? crypto.randomUUID()
      : `guest-answer-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const options = Array.isArray(question.options) ? question.options : [];
  for (const option of options) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "guest-answer-option";
    button.dataset.optionId = option.id;
    button.setAttribute("aria-pressed", "false");
    button.textContent = option.text;
    button.addEventListener("click", () => {
      if (guestDiagnosticState.busy || guestDiagnosticState.feedbackReady) return;
      guestDiagnosticState.selectedAnswerIds = [option.id];
      for (const item of answerList.querySelectorAll(".guest-answer-option")) {
        const selected = item === button;
        item.classList.toggle("selected", selected);
        item.setAttribute("aria-pressed", String(selected));
      }
      $("guest-answer-submit").disabled = false;
    });
    answerList.appendChild(button);
  }
  setGuestAnswerOptionsDisabled(false);
  $("guest-answer-submit").disabled = options.length === 0;
  $("guest-answer-submit").textContent = position === total ? "Sonucu gör" : "Devam et";
}

function renderGuestResult(result) {
  showGuest();
  setGuestPhase("result");
  const levelName =
    typeof result?.recommendedLevelName === "string" ? result.recommendedLevelName.trim() : "";
  const copyByKey = {
    GUEST_DIAGNOSTIC_RECOMMENDATION:
      "Yanıtlarına göre hızlı okuma ve okuduğunu anlama becerilerine uygun bir başlangıç noktası belirledik.",
  };
  $("guest-result-level").textContent =
    levelName || "Sana uygun hızlı okuma ve anlama başlangıcını birlikte keşfedelim.";
  $("guest-result-copy").textContent =
    copyByKey[result?.recommendationCopyKey] ||
    "Bu sonuç, hızlı okuma ve okuduğunu anlama yolculuğundaki ilk adımını seçmene yardımcı olan kısa bir öneridir.";
  const questionCount = guestDiagnosticState.questionCount || guestDiagnosticState.questions.length;
  $("guest-result-count").textContent = questionCount
    ? `${questionCount} soruluk tanıyı tamamladın.`
    : "Tanıyı tamamladın.";
}

async function loadGuestResult() {
  showGuestLoading("Sonucun hazırlanıyor…", "Yanıtlarını güvenli şekilde değerlendiriyoruz.");
  const result = await guestApi(
    `/guest/diagnostics/${encodeURIComponent(guestDiagnosticState.sessionId)}/result`,
  );
  renderGuestResult(result);
}

async function loadGuestQuestions() {
  const data = await guestApi(
    `/guest/diagnostics/${encodeURIComponent(guestDiagnosticState.sessionId)}/questions`,
  );
  if (!Array.isArray(data?.questions) || !data.questions.length) {
    throw new Error("Tanı soruları kullanılamıyor");
  }
  guestDiagnosticState.questions = data.questions;
  guestDiagnosticState.questionCount = Number(data.questionCount) || data.questions.length;
  const nextIndex = data.questions.findIndex((question) => !question.answered);
  if (data.status === "COMPLETED") {
    await loadGuestResult();
    return;
  }
  if (nextIndex === -1) {
    await completeGuestDiagnostic();
    return;
  }
  guestDiagnosticState.currentIndex = nextIndex;
  renderGuestQuestion();
}

async function startGuestDiagnostic() {
  if (guestDiagnosticState.busy) return;
  guestDiagnosticState.busy = true;
  guestDiagnosticState.sessionId ||= storedGuestSessionId();
  showGuestLoading();
  try {
    const data = await guestApi("/guest/diagnostics", { method: "POST" });
    if (typeof data?.sessionId !== "string" || !data.sessionId) {
      throw new Error("Tanı oturumu oluşturulamadı");
    }
    guestDiagnosticState.sessionId = data.sessionId;
    setStoredGuestSessionId(data.sessionId);
    await loadGuestQuestions();
  } catch (error) {
    if (isGuestSessionExpired(error) && !(await clearExpiredGuestSessionOrReport())) return;
    showGuestError(error, isGuestSessionExpired(error) ? "Yeni tanı başlat" : "Tekrar dene");
  } finally {
    guestDiagnosticState.busy = false;
  }
}

async function completeGuestDiagnostic() {
  showGuestLoading("Sonucun hazırlanıyor…", "Yanıtlarını güvenli şekilde değerlendiriyoruz.");
  try {
    await guestApi(
      `/guest/diagnostics/${encodeURIComponent(guestDiagnosticState.sessionId)}/complete`,
      { method: "POST" },
    );
    await loadGuestResult();
  } catch (error) {
    if (isGuestSessionExpired(error) && !(await clearExpiredGuestSessionOrReport())) return;
    showGuestError(
      error,
      isGuestSessionExpired(error) ? "Yeni tanı başlat" : "Sonucu tekrar yükle",
    );
  }
}

async function submitGuestAnswer() {
  if (guestDiagnosticState.busy) return;

  if (guestDiagnosticState.feedbackReady) {
    guestDiagnosticState.busy = true;
    const nextIndex = guestDiagnosticState.questions.findIndex(
      (item, index) => index > guestDiagnosticState.currentIndex && !item.answered,
    );
    try {
      if (nextIndex === -1) {
        await completeGuestDiagnostic();
      } else {
        guestDiagnosticState.currentIndex = nextIndex;
        renderGuestQuestion();
      }
    } finally {
      guestDiagnosticState.busy = false;
    }
    return;
  }

  if (!guestDiagnosticState.selectedAnswerIds.length) return;
  const question = guestDiagnosticState.questions[guestDiagnosticState.currentIndex];
  if (!question || !guestDiagnosticState.sessionId || !guestDiagnosticState.clientAnswerId) return;

  guestDiagnosticState.busy = true;
  $("guest-answer-submit").disabled = true;
  $("guest-progress-status").textContent = "Cevabın kaydediliyor…";
  try {
    const response = await guestApi(
      `/guest/diagnostics/${encodeURIComponent(guestDiagnosticState.sessionId)}/answers`,
      {
        method: "POST",
        body: JSON.stringify({
          itemId: question.id,
          clientAnswerId: guestDiagnosticState.clientAnswerId,
          answer: guestDiagnosticState.selectedAnswerIds,
        }),
      },
    );
    question.answered = true;
    guestDiagnosticState.feedbackReady = true;
    setGuestAnswerOptionsDisabled(true);
    renderGuestFeedback(response?.feedback);
    const position = Number(question.position) || guestDiagnosticState.currentIndex + 1;
    const total = guestDiagnosticState.questionCount || guestDiagnosticState.questions.length;
    $("guest-progress-status").textContent =
      position === total ? "Son soru tamamlandı." : "Cevabın kaydedildi.";
    $("guest-answer-submit").textContent = position === total ? "Sonucu gör" : "Sonraki soru";
    $("guest-answer-submit").disabled = false;
    requestAnimationFrame(() => $("guest-answer-submit")?.focus({ preventScroll: true }));
  } catch (error) {
    if (isGuestSessionExpired(error)) {
      if (!(await clearExpiredGuestSessionOrReport())) return;
      showGuestError(error, "Yeni tanı başlat");
    } else {
      $("guest-question-error").textContent = guestErrorMessage(error);
      $("guest-question-error").classList.remove("hidden");
      $("guest-answer-submit").disabled = false;
    }
  } finally {
    guestDiagnosticState.busy = false;
  }
}

// ---------- Auth API çağrıları ----------

async function login(email, password) {
  const res = await fetch("/auth/login", {
    method: "POST",
    credentials: "include",
    headers: {
      "content-type": "application/json",
      ...(nativeMobileRuntime
        ? {}
        : { "x-auth-transport": "cookie", "x-auth-response": "cookie-only" }),
    },
    body: JSON.stringify({ email, password }),
  });
  return parseResponse(res);
}

async function signup(displayName, email, password, phone) {
  const res = await fetch("/auth/signup", {
    method: "POST",
    credentials: "include",
    headers: {
      "content-type": "application/json",
      ...(nativeMobileRuntime
        ? {}
        : { "x-auth-transport": "cookie", "x-auth-response": "cookie-only" }),
    },
    body: JSON.stringify({
      displayName,
      email,
      password,
      ...(phone ? { phone } : {}),
    }),
  });
  return parseResponse(res);
}

async function socialLogin(provider, idToken, nonce, displayName) {
  const res = await fetch(`/auth/social/${provider}`, {
    method: "POST",
    credentials: "include",
    headers: {
      "content-type": "application/json",
      ...(nativeMobileRuntime
        ? {}
        : { "x-auth-transport": "cookie", "x-auth-response": "cookie-only" }),
    },
    body: JSON.stringify({
      idToken,
      nonce,
      displayName: displayName || undefined,
      platform: /iPad|iPhone|iPod/u.test(navigator.userAgent)
        ? "IOS"
        : nativeMobileRuntime
          ? "ANDROID"
          : "WEB",
      deviceName: navigator.userAgent.slice(0, 120),
    }),
  });
  return parseResponse(res);
}

async function completeSocialLogin(provider, idToken, nonce, displayName, onPhase = () => {}) {
  onPhase("SERVER_EXCHANGE");
  const session = await socialLogin(provider, idToken, nonce, displayName);
  onPhase("SECURE_STORAGE_WRITE");
  await setStoredSession(session);
  onPhase("SESSION_SETUP");
  await claimGuestDiagnosticForCurrentUser();
  onPhase("STUDENT_SCREEN");
  showDashboard(session);
  return session;
}

// Provider SDK callback'leri doğrulanmış ID token + aynı nonce ile bu hook'u çağırır.
// Native istemciler aynı backend endpoint'ini kullanmalı ve refresh tokenı SecureStore'da tutmalıdır.
window.completeOkuSocialLogin = completeSocialLogin;

async function loadSocialLoginConfig() {
  const status = $("social-login-status");
  try {
    const response = await fetch("/auth/social/config");
    const config = await parseResponse(response);
    googleSocialConfig = config.google;
    const nativeAndroid = nativeMobileRuntime && nativePlatform === "android";
    const googleButtonUnavailable =
      !config.google.configured ||
      (nativeAndroid &&
        (!config.google.clientId || typeof googleSignInPlugin?.signIn !== "function"));
    $("google-login-btn").disabled = googleButtonUnavailable;
    $("apple-login-btn").disabled = !config.apple.configured;
    status.textContent =
      nativeAndroid && config.google.configured && googleButtonUnavailable
        ? "Android Google girişi için sağlayıcı veya sunucu yapılandırması eksik."
        : config.google.configured || config.apple.configured
          ? "Sağlayıcı ile devam etmek için güvenli giriş penceresini kullanın."
          : "Google/Apple giriş yapılandırması bu ortamda etkin değil.";
  } catch (_e) {
    void _e;
    $("google-login-btn").disabled = true;
    $("apple-login-btn").disabled = true;
    status.textContent = "Sosyal giriş yapılandırması alınamadı.";
  }
}

function providerButtonMessage(provider) {
  $("social-login-status").textContent = `${provider} ile giriş şu anda kullanılamıyor.`;
}

async function startGoogleLogin() {
  const button = $("google-login-btn");
  if (!button || button.disabled) return;
  if (nativeMobileRuntime) {
    if (nativePlatform === "android") {
      let phase = "BUTTON_EVENT";
      const status = $("social-login-status");
      setAsyncButtonState(button, true, "Yükleniyor…");
      status.textContent = "Google ile güvenli giriş başlatılıyor…";
      status.removeAttribute("data-google-login-diagnostic");
      try {
        phase = "REQUEST_PREPARATION";
        const nonce = createOidcNonce();
        phase = "CREDENTIAL_MANAGER";
        const credential = await requestNativeGoogleCredential(
          googleSignInPlugin,
          googleSocialConfig?.clientId,
          nonce,
        );
        await completeSocialLogin(
          "google",
          credential.idToken,
          nonce,
          credential.displayName,
          (nextPhase) => {
            phase = nextPhase;
          },
        );
        status.textContent = "";
      } catch (error) {
        const diagnostic = createGoogleLoginDiagnostic(phase, error);
        const details = [
          diagnostic.phase,
          diagnostic.code,
          diagnostic.status === null ? null : `HTTP ${diagnostic.status}`,
          diagnostic.requestId === null ? null : `İstek ${diagnostic.requestId}`,
        ].filter(Boolean);
        console.warn("Google giriş tanılaması", diagnostic);
        status.dataset.googleLoginDiagnostic = JSON.stringify(diagnostic);
        status.textContent = `${formatGoogleLoginError(error)}\nTanılama: ${details.join(" · ")}`;
      } finally {
        setAsyncButtonState(button, false);
      }
      return;
    }
    providerButtonMessage("Google");
    $("social-login-status").textContent =
      "Mobil Google girişi, native sağlayıcı bağlantısı tamamlandığında etkinleştirilecek.";
    return;
  }
  setAsyncButtonState(button, true, "Yükleniyor…");
  $("social-login-status").textContent = "Google ile giriş yapılıyor…";
  window.location.assign(
    new URL("/auth/social/google/start", configuredApiBaseUrl || location.origin),
  );
}

$("google-login-btn").addEventListener("click", startGoogleLogin);
$("apple-login-btn").addEventListener("click", () => providerButtonMessage("Apple"));
void loadSocialLoginConfig();
$("context-switcher")?.addEventListener("change", function (e) {
  switchContext(e.target.value);
});

async function fetchMe(accessToken, tenantId) {
  const res = await authenticatedFetch("/auth/me", {
    headers: authHeaders(accessToken, tenantId),
  });
  return parseResponse(res);
}

async function refreshTokens(refreshToken, tenantId) {
  const res = await fetch("/auth/refresh", {
    method: "POST",
    credentials: "include",
    headers: {
      ...authHeaders(null, tenantId),
      ...csrfHeaders(),
      ...(nativeMobileRuntime
        ? { "x-auth-transport": "cookie" }
        : { "x-auth-transport": "cookie", "x-auth-response": "cookie-only" }),
    },
    body: JSON.stringify(nativeMobileRuntime ? { refreshToken } : {}),
  });
  return parseResponse(res);
}

let authRefreshPromise = null;

function authenticatedRequestHeaders(headers, accessToken, tenantId) {
  const merged = { ...(headers || {}) };
  delete merged.authorization;
  delete merged.Authorization;
  delete merged["x-tenant-id"];
  delete merged["X-Tenant-Id"];
  return {
    ...merged,
    ...authHeaders(accessToken, tenantId),
    ...(accessToken ? {} : { "x-auth-transport": "cookie" }),
  };
}

async function refreshStoredTokens(refreshToken, tenantId) {
  if (!authRefreshPromise) {
    authRefreshPromise = refreshTokens(refreshToken, tenantId)
      .then(async (tokens) => {
        if (nativeMobileRuntime) {
          await setStoredSession({ tokens, tenantContext: { tenantId: tenantId ?? "" } });
          return {
            accessToken: tokens?.accessToken ?? null,
            refreshToken: tokens?.refreshToken ?? null,
            tenantId: tenantId ?? "",
          };
        }
        localStorage.setItem(STORAGE_KEYS.tenantId, tenantId ?? "");
        return { accessToken: null, refreshToken: null, tenantId: tenantId ?? "" };
      })
      .finally(() => {
        authRefreshPromise = null;
      });
  }
  return authRefreshPromise;
}

async function authenticatedFetch(path, options = {}) {
  const requestOptions = { ...options, credentials: "include" };
  const method = String(requestOptions.method || "GET").toUpperCase();
  const writes = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
  const initialTokens = getStoredTokens();
  const request = (tokens) =>
    fetch(path, {
      ...requestOptions,
      headers: authenticatedRequestHeaders(
        { ...(writes ? csrfHeaders() : {}), ...(requestOptions.headers || {}) },
        tokens.accessToken,
        tokens.tenantId,
      ),
    });

  const response = await request(initialTokens);
  if (response.status !== 401 || path === "/auth/refresh") {
    return response;
  }
  if (initialTokens.accessToken && !initialTokens.refreshToken) {
    clearStoredSession();
    showLogin();
    return response;
  }

  try {
    const tokens = await refreshStoredTokens(initialTokens.refreshToken, initialTokens.tenantId);
    return request({
      accessToken: nativeMobileRuntime ? tokens.accessToken : null,
      tenantId: initialTokens.tenantId,
    });
  } catch {
    clearStoredSession();
    showLogin();
    return response;
  }
}

async function authenticatedFetchWithTimeout(path, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await authenticatedFetch(path, { ...options, signal: controller.signal });
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function logout(refreshToken, tenantId) {
  const res = await fetch("/auth/logout", {
    method: "POST",
    credentials: "include",
    headers: {
      ...authHeaders(null, tenantId),
      ...csrfHeaders(),
      ...(nativeMobileRuntime
        ? { "x-auth-transport": "cookie" }
        : { "x-auth-transport": "cookie", "x-auth-response": "cookie-only" }),
    },
    body: JSON.stringify(nativeMobileRuntime ? { refreshToken } : {}),
  });
  return parseResponse(res);
}

// ---------- Session yeniden kurma ----------

/**
 * Sayfa yenilendiğinde session'ı yeniden kurar.
 * 1) access token ile /auth/me dene
 * 2) 401 ise ortak authenticatedFetch katmanı refresh token ile yeni çift alır
 * 3) hepsi başarısızsa login ekranına dön
 */
async function restoreSession() {
  const { accessToken, refreshToken, tenantId } = getStoredTokens();
  if (!nativeMobileRuntime) {
    localStorage.removeItem(STORAGE_KEYS.accessToken);
    localStorage.removeItem(STORAGE_KEYS.refreshToken);
  }
  if (!accessToken) {
    if (!refreshToken && !hasBrowserCookie("__Host-oku_csrf")) {
      if (new URLSearchParams(window.location.search).get("auth") === "google-error") {
        showLogin();
        $("login-error").textContent = "Google ile giriş tamamlanamadı. Lütfen tekrar deneyin.";
        $("login-error").classList.remove("hidden");
        window.history.replaceState({}, document.title, window.location.pathname);
      } else {
        showGuestLanding();
      }
      return;
    }
    try {
      const me = await fetchMe(null, tenantId);
      showDashboard(me);
      if (new URLSearchParams(window.location.search).get("auth") === "google-success") {
        window.history.replaceState({}, document.title, window.location.pathname);
      }
      return;
    } catch {
      if (refreshToken) clearStoredSession();
      if (new URLSearchParams(window.location.search).get("auth") === "google-error") {
        showLogin();
        $("login-error").textContent = "Google ile giriş tamamlanamadı. Lütfen tekrar deneyin.";
        $("login-error").classList.remove("hidden");
        window.history.replaceState({}, document.title, window.location.pathname);
        return;
      }
      showGuestLanding();
    }
    return;
  }

  try {
    const me = await fetchMe(accessToken, tenantId);
    showDashboard(me);
    if (new URLSearchParams(window.location.search).get("auth") === "google-success") {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
    return;
  } catch (err) {
    if (err.status !== 401) {
      showLogin();
      return;
    }
  }
  clearStoredSession();
  showGuestLanding();
}

// ---------- Ekran geçişleri ----------

function showLogin() {
  stopNotificationPolling();
  currentUserId = null;
  currentPlatformRole = null;
  $("view-login").classList.remove("hidden");
  $("view-app").classList.add("hidden");
  $("view-guest")?.classList.add("hidden");
  showLoginForm();
  closeSidebar();
}

function showDashboard(me) {
  profileView = null;
  $("view-login").classList.add("hidden");
  $("view-app").classList.remove("hidden");
  $("view-guest")?.classList.add("hidden");
  setUserMenuOpen(false);

  const { user, tenantContext } = me;
  resetInsights();
  latestEntitlements = null;
  insightsIdentity = user.id + ":" + (tenantContext?.tenantId || "");
  const isPlatform = Boolean(user.platformRole);
  const tenantRole = tenantContext?.role ?? null;
  isPlatformUser = isPlatform;
  isOrganizationAdminUser = !isPlatform && (tenantRole === "OWNER" || tenantRole === "ORG_ADMIN");
  isBranchManagerUser = !isPlatform && tenantRole === "BRANCH_MANAGER";
  isOrganizationUser = isOrganizationAdminUser || isBranchManagerUser;
  isTeacherUser = !isPlatform && tenantRole === "TEACHER";
  isStudentUser = !isPlatform && tenantRole === "STUDENT";
  isParentUser = !isPlatform && tenantRole === "PARENT";
  isLearnerShellUser = isStudentUser || isParentUser;
  currentTenantType = tenantContext?.tenantType ?? null;
  currentTenantId = tenantContext?.tenantId ?? null;
  currentTenantName = tenantContext?.tenantName ?? "Kurum";
  isPersonalBillingUser =
    !isPlatform && currentTenantType === "INDIVIDUAL" && (isStudentUser || isParentUser);
  currentUserId = user.id;
  currentPlatformRole = user.platformRole ?? null;
  startNotificationPolling();
  $("view-app").classList.toggle("superadmin-shell", currentPlatformRole === "SUPER_ADMIN");
  const analyticsScopeCopy = $("analytics-scope-copy");
  if (analyticsScopeCopy) {
    analyticsScopeCopy.textContent = isPlatform
      ? "Platform kapsamındaki bireysel ve kurumsal öğrencilerin, tenant bağlantıları tekilleştirilerek sunucu kayıtlarını inceleyin."
      : "Kurumunuzun yetkili öğrenci kapsamındaki gerçek sunucu kayıtlarını inceleyin.";
  }

  const billingMenuItem = $("user-menu-billing-item");
  const canViewBilling = isPersonalBillingUser || isOrganizationAdminUser;
  if (billingMenuItem) {
    billingMenuItem.classList.toggle("hidden", !canViewBilling);
    billingMenuItem.textContent = isOrganizationAdminUser
      ? "💳 Kurum Hesabı ve Ödeme"
      : "💳 Hesap ve Ödeme";
  }

  $("welcome-name").textContent = user.displayName;
  $("user-name").textContent = user.displayName;
  $("topbar-tenant").textContent = tenantContext?.tenantId
    ? tenantContext.tenantType === "INDIVIDUAL"
      ? "Kişisel"
      : tenantContext.tenantName || `Kuruluş: ${tenantContext.tenantId}`
    : "Platform";
  configureOrganizationScopeUi();

  // Platform menülerini yalnızca platform kullanıcılarına göster.
  for (const item of document.querySelectorAll(".nav-item[data-admin]")) {
    item.classList.toggle(
      "hidden",
      item.hasAttribute("data-organization") ? !isOrganizationUser : !isPlatform,
    );
  }
  for (const item of document.querySelectorAll("[data-super-admin-only]")) {
    item.classList.toggle("hidden", currentPlatformRole !== "SUPER_ADMIN");
  }
  for (const item of document.querySelectorAll("[data-management]")) {
    item.classList.toggle("hidden", !isPlatformUser && !isOrganizationUser);
  }
  for (const item of document.querySelectorAll("[data-organization]")) {
    item.classList.toggle("hidden", !isOrganizationUser);
  }
  for (const item of document.querySelectorAll("[data-organization-admin]")) {
    item.classList.toggle("hidden", !isOrganizationAdminUser);
  }
  for (const item of document.querySelectorAll("[data-branch-manager]")) {
    item.classList.toggle("hidden", !isBranchManagerUser);
  }
  for (const item of document.querySelectorAll('.nav-item[data-page="assignments"]')) {
    item.classList.toggle("hidden", isPlatform);
  }
  for (const item of document.querySelectorAll("[data-teacher]")) {
    item.classList.toggle("hidden", !isTeacherUser);
  }
  // Admin-only assignment elements
  for (const item of document.querySelectorAll("[data-admin]")) {
    if (item.classList.contains("nav-item")) continue;
    item.classList.toggle("hidden", !isPlatform && !isOrganizationUser);
  }
  for (const item of document.querySelectorAll("[data-student]")) {
    item.classList.toggle("hidden", !isLearnerShellUser);
  }
  for (const item of document.querySelectorAll("[data-student-secondary]")) {
    const page = item.dataset.page;
    const visible = page === "assignments" ? !isPlatform : isLearnerShellUser;
    item.classList.toggle("hidden", !visible);
  }
  for (const item of document.querySelectorAll("[data-student-primary]")) {
    const platformHome = item.dataset.page === "dashboard" && currentPlatformRole === "SUPER_ADMIN";
    item.classList.toggle("hidden", !isLearnerShellUser && !platformHome);
  }
  for (const item of document.querySelectorAll("[data-personal-billing]")) {
    item.classList.toggle("hidden", !isPersonalBillingUser);
  }

  // Student shell toggle
  $("view-app").classList.toggle("student-shell", isLearnerShellUser);
  var bottomNav = $("student-bottom-nav");
  if (bottomNav) bottomNav.classList.toggle("hidden", !isLearnerShellUser);
  var gamif = $("topbar-gamification");
  if (gamif) gamif.classList.toggle("hidden", !isStudentUser);
  if (isStudentUser) void loadTopbarGamification();
  if (isStudentUser) void loadClaimedGuestDiagnostic();

  if (isPlatform) {
    void loadTenants();
  }
  void loadContextsAndRender();
  if (openAccountDeletionRequestFromExternalLink()) return;
  if (isPlatform) {
    navigate("dashboard");
  } else if (isBranchManagerUser) {
    navigate("branch-dashboard");
  } else if (isOrganizationAdminUser) {
    navigate("organization-dashboard");
  } else if (isTeacherUser) {
    navigate("teacher-classes");
  } else {
    void maybeShowOnboarding();
  }
}

function openAccountDeletionRequestFromExternalLink() {
  const url = new URL(window.location.href);
  if (url.searchParams.get("account-deletion") !== "1" || !canAccessPage("settings")) {
    return false;
  }
  url.searchParams.delete("account-deletion");
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  navigate("settings");
  const details = $("profile-deletion-details");
  if (details) {
    details.open = true;
    requestAnimationFrame(() => details.open && details.scrollIntoView({ block: "nearest" }));
  }
  return true;
}

function organizationTenantOption(select) {
  if (!select || !isOrganizationUser || !currentTenantId) return false;
  select.innerHTML = `<option value="${escapeHtml(currentTenantId)}" data-type="ORGANIZATION">${escapeHtml(currentTenantName)}</option>`;
  select.value = currentTenantId;
  return true;
}

function fillAccountProfile(data) {
  $("account-profile-name").value = data.displayName ?? "";
  $("account-profile-email").value = data.email ?? "";
  $("account-profile-phone").value = data.phone ?? "";
  $("account-profile-birthyear").value = data.birthYear ?? "";
  $("account-profile-heading-name").textContent = data.displayName ?? "";
  $("account-profile-heading-email").textContent = data.email ?? "";
}

async function loadAccountProfile() {
  const view = profileView;
  if (!view || view.profileLoading) return;
  view.profileLoading = true;
  const errorEl = $("account-profile-error");
  const retry = $("account-profile-retry");
  const status = $("account-profile-status");
  retry.hidden = true;
  errorEl.classList.add("hidden");
  status.textContent = "Profil bilgilerin yükleniyor…";
  try {
    const data = await parseResponse(
      await authenticatedFetch("/auth/profile", { cache: "no-store" }),
    );
    if (view !== profileView) return;
    fillAccountProfile(data);
    $("account-profile-fields").disabled = false;
    $("account-profile-submit").disabled = false;
    status.textContent = "";
  } catch (error) {
    if (view !== profileView) return;
    status.textContent = "";
    errorEl.textContent = formatStudentError(error, "Profil bilgileri yüklenemedi.");
    errorEl.classList.remove("hidden");
    retry.hidden = false;
  } finally {
    view.profileLoading = false;
  }
}

async function submitAccountProfile(event) {
  event.preventDefault();
  const view = profileView;
  const fields = $("account-profile-fields");
  const button = $("account-profile-submit");
  if (!view || fields.disabled || button.disabled) return;
  const errorEl = $("account-profile-error");
  const status = $("account-profile-status");
  errorEl.classList.add("hidden");
  status.textContent = "";
  const payload = {
    displayName: $("account-profile-name").value.trim(),
    email: $("account-profile-email").value.trim(),
    phone: $("account-profile-phone").value.trim() || null,
    birthYear: $("account-profile-birthyear").value
      ? Number($("account-profile-birthyear").value)
      : null,
  };
  fields.disabled = true;
  setAsyncButtonState(button, true, "Kaydediliyor…");
  status.textContent = "Profil kaydediliyor…";
  try {
    const data = await parseResponse(
      await authenticatedFetch("/auth/profile", {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    );
    if (view !== profileView) return;
    fillAccountProfile(data);
    $("user-name").textContent = data.displayName ?? "";
    $("welcome-name").textContent = data.displayName ?? "";
    status.textContent = "Profil bilgilerin kaydedildi.";
  } catch (caughtError) {
    if (view !== profileView) return;
    status.textContent = "";
    errorEl.textContent =
      caughtError.status === 409
        ? "Bu e-posta adresi zaten kullanımda."
        : formatStudentError(caughtError, "Profil bilgileri kaydedilemedi. Tekrar dene.");
    errorEl.classList.remove("hidden");
  } finally {
    if (view === profileView) {
      fields.disabled = false;
      setAsyncButtonState(button, false, "Kaydediliyor…");
    }
  }
}

async function loadProfileProgress(view) {
  const [pathResult, progressResult] = await Promise.allSettled([
    insightApi("learning-path"),
    insightApi("progress"),
  ]);
  if (view !== profileView) return;
  const path = pathResult.value;
  const completed = (path?.routeProgress ?? path?.overallProgress)?.completed;
  const sessions = progressResult.value?.summary?.sessionCount;
  const metrics = [
    ["profile-level", path?.currentLevel?.name],
    ["profile-stations", Number.isFinite(completed) ? completed : null],
    ["profile-sessions", Number.isFinite(sessions) ? sessions : null],
  ];
  for (const [id, value] of metrics) {
    const metric = $(id);
    metric.textContent = value ?? "";
    metric.parentElement.hidden = value == null || value === "";
  }
  const hasMetrics = metrics.some(([, value]) => value != null && value !== "");
  $("profile-progress-metrics").classList.toggle("hidden", !hasMetrics);
  $("profile-progress-status").textContent = hasMetrics
    ? ""
    : [pathResult, progressResult].some((result) => result.status === "rejected")
      ? "Gelişim özeti şu anda yüklenemedi."
      : "Gelişim verilerin hazır olduğunda burada görünecek.";
}

function openProfileView() {
  const view = (profileView = { deletionState: "idle" });
  const button = $("account-profile-submit");
  setAsyncButtonState(button, false, "Kaydediliyor…");
  button.disabled = true;
  $("account-profile-fields").disabled = true;
  $("account-profile-birthyear").max = new Date().getFullYear();
  fillAccountProfile({ displayName: $("user-name").textContent });
  $("support-create-form")?.reset?.();
  if ($("support-create-status")) $("support-create-status").textContent = "";
  if ($("support-list-status")) $("support-list-status").textContent = "";
  $("support-ticket-detail")?.classList.add("hidden");
  if ($("support-ticket-list"))
    $("support-ticket-list").innerHTML = '<p class="muted">Talepler yükleniyor…</p>';
  $("profile-deletion-details").open = false;
  $("profile-deletion-confirm").close();
  $("profile-deletion-cancel-confirm").close();
  $("account-deletion-request-error").classList.add("hidden");
  $("account-deletion-request-status").textContent = "";
  $("account-deletion-request-retry").hidden = true;
  $("account-deletion-request-submit").hidden = true;
  $("account-deletion-request-cancel").hidden = true;
  if ($("account-deletion-history"))
    $("account-deletion-history").innerHTML =
      '<h4>Talep geçmişim</h4><p class="muted">Kayıtlar yükleniyor…</p>';
  $("account-deletion-user-detail")?.classList.add("hidden");
  $("profile-progress").classList.toggle("hidden", !isStudentUser);
  $("profile-progress-metrics").classList.add("hidden");
  $("profile-progress-status").textContent = "Gelişim özeti yükleniyor…";
  if (isStudentUser) void loadProfileProgress(view);
  void loadAccountProfile();
  if (typeof loadSupportTickets === "function") void loadSupportTickets();
  if (typeof loadAccountDeletionHistory === "function") void loadAccountDeletionHistory();
}

function setupAccountProfileEvents() {
  $("account-profile-form")?.addEventListener("submit", submitAccountProfile);
  $("account-profile-retry")?.addEventListener("click", () => void loadAccountProfile());
  $("profile-open-progress")?.addEventListener("click", () => navigate("progress"));
}

function supportStatusLabel(status) {
  return (
    {
      NEW: "Yeni",
      IN_PROGRESS: "İnceleniyor",
      WAITING_FOR_USER: "Yanıtınız bekleniyor",
      RESOLVED: "Çözüldü",
      CLOSED: "Kapatıldı",
    }[status] || "Durum bilgisi yok"
  );
}

function supportCategoryLabel(category) {
  return (
    {
      ACCOUNT: "Hesap sorunu",
      TECHNICAL: "Teknik sorun",
      LEARNING_PATH: "Öğrenme yolu",
      PAYMENT: "Ödeme / abonelik",
      OTHER: "Diğer",
    }[category] || "Diğer"
  );
}

function renderSupportConversation(targetId, data) {
  const target = $(targetId);
  if (!target) return;
  const messages = Array.isArray(data?.messages) ? data.messages : [];
  const activities = Array.isArray(data?.activities) ? data.activities : [];
  const entries = [
    ...messages.map((item) => ({ ...item, entryType: "message" })),
    ...activities.map((item) => ({ ...item, entryType: "activity" })),
  ].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  target.innerHTML = entries.length
    ? entries
        .map((item) => {
          const date = escapeHtml(formatAccountDeletionRequestDate(item.createdAt));
          if (item.entryType === "message") {
            return `<article class="support-message"><div class="support-message-meta"><strong>${escapeHtml(item.authorLabel || "Kullanıcı")}</strong><time>${date}</time></div><p>${escapeHtml(item.body || "")}</p></article>`;
          }
          const statusChange =
            item.fromStatus && item.toStatus
              ? `${accountDeletionStatusLabel(item.fromStatus) === item.fromStatus ? supportStatusLabel(item.fromStatus) : accountDeletionStatusLabel(item.fromStatus)} → ${accountDeletionStatusLabel(item.toStatus) === item.toStatus ? supportStatusLabel(item.toStatus) : accountDeletionStatusLabel(item.toStatus)}`
              : "Güncelleme";
          return `<article class="support-activity"><strong>${escapeHtml(item.actorLabel || "OkuPratik")}</strong><span>${escapeHtml(statusChange)}</span>${item.note ? `<p>${escapeHtml(item.note)}</p>` : ""}<time>${date}</time></article>`;
        })
        .join("")
    : '<p class="muted">Henüz mesaj veya işlem geçmişi yok.</p>';
}

async function loadSupportTickets() {
  const list = $("support-ticket-list");
  const status = $("support-list-status");
  if (!list || !currentUserId) return;
  list.innerHTML = '<p class="muted">Destek talepleri yükleniyor…</p>';
  try {
    const result = await parseResponse(
      await authenticatedFetch("/support/tickets?page=1&pageSize=30", { cache: "no-store" }),
    );
    const items = Array.isArray(result?.items) ? result.items : [];
    list.innerHTML = items.length
      ? items
          .map(
            (item) =>
              `<button type="button" class="support-ticket-row" data-support-ticket-open="${escapeHtml(item.id)}"><span><strong>${escapeHtml(item.subject)}</strong><small>${escapeHtml(supportCategoryLabel(item.category))} · ${escapeHtml(formatAccountDeletionRequestDate(item.updatedAt))}</small></span><span class="support-status-chip">${escapeHtml(supportStatusLabel(item.status))}</span></button>`,
          )
          .join("")
      : '<p class="muted">Henüz destek talebin yok.</p>';
    if (status) status.textContent = "";
  } catch {
    list.innerHTML = '<p class="muted">Destek talepleri şu anda yüklenemiyor.</p>';
    if (status) status.textContent = "Daha sonra yeniden deneyebilirsin.";
  }
}

async function openSupportTicket(ticketId) {
  const detail = $("support-ticket-detail");
  if (!detail) return;
  detail.classList.remove("hidden");
  $("support-ticket-detail-summary").textContent = "Talep ayrıntısı yükleniyor…";
  $("support-ticket-detail-messages").innerHTML = "";
  try {
    const data = await parseResponse(
      await authenticatedFetch(`/support/tickets/${encodeURIComponent(ticketId)}`, {
        cache: "no-store",
      }),
    );
    const ticket = data?.ticket;
    if (!ticket) throw new Error("Talep bulunamadı");
    detail.dataset.ticketId = ticket.id;
    $("support-ticket-detail-title").textContent = ticket.subject;
    $("support-ticket-detail-summary").textContent =
      `${supportCategoryLabel(ticket.category)} · ${supportStatusLabel(ticket.status)} · ${formatAccountDeletionRequestDate(ticket.createdAt)}`;
    renderSupportConversation("support-ticket-detail-messages", data);
    $("support-ticket-reply-form").classList.toggle("hidden", ticket.status === "CLOSED");
    $("support-ticket-reply-status").textContent =
      ticket.status === "CLOSED" ? "Bu talep kapatılmış. Yanıt yazdığında yeniden açılır." : "";
  } catch (error) {
    $("support-ticket-detail-summary").textContent = formatStudentError(
      error,
      "Talep ayrıntısı yüklenemedi.",
    );
  }
}

async function submitSupportTicket(event) {
  event.preventDefault();
  const button = $("support-create-submit");
  const status = $("support-create-status");
  const subject = $("support-create-subject").value.trim();
  const body = $("support-create-body").value.trim();
  if (subject.length < 3 || !body) return;
  button.disabled = true;
  status.textContent = "Talep gönderiliyor…";
  try {
    const result = await parseResponse(
      await authenticatedFetch("/support/tickets", {
        method: "POST",
        body: JSON.stringify({ subject, category: $("support-create-category").value, body }),
      }),
    );
    $("support-create-form").reset();
    status.textContent = "Destek talebin kaydedildi.";
    await loadSupportTickets();
    if (result?.ticket?.id) await openSupportTicket(result.ticket.id);
  } catch (error) {
    status.textContent = formatStudentError(error, "Talep gönderilemedi. Biraz sonra tekrar dene.");
  } finally {
    button.disabled = false;
  }
}

async function submitSupportTicketReply(event) {
  event.preventDefault();
  const form = $("support-ticket-reply-form");
  const ticketId = form?.closest("#support-ticket-detail")?.dataset.ticketId;
  const body = $("support-ticket-reply-body").value.trim();
  const status = $("support-ticket-reply-status");
  if (!ticketId || !body) return;
  status.textContent = "Yanıt gönderiliyor…";
  try {
    await parseResponse(
      await authenticatedFetch(`/support/tickets/${encodeURIComponent(ticketId)}/messages`, {
        method: "POST",
        body: JSON.stringify({ body }),
      }),
    );
    $("support-ticket-reply-body").value = "";
    status.textContent = "Yanıtın gönderildi.";
    await Promise.all([openSupportTicket(ticketId), loadSupportTickets()]);
  } catch (error) {
    status.textContent = formatStudentError(error, "Yanıt gönderilemedi.");
  }
}

function setupSupportEvents() {
  $("support-create-form")?.addEventListener("submit", submitSupportTicket);
  $("support-refresh")?.addEventListener("click", () => void loadSupportTickets());
  $("support-ticket-list")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-support-ticket-open]");
    if (button) void openSupportTicket(button.dataset.supportTicketOpen);
  });
  $("support-ticket-detail-close")?.addEventListener("click", () =>
    $("support-ticket-detail").classList.add("hidden"),
  );
  $("support-ticket-reply-form")?.addEventListener("submit", submitSupportTicketReply);
}

function accountDeletionRequestStatusMessage(request) {
  if (!request) return "Henüz bir hesap silme talebin yok.";
  const messages = {
    IDENTITY_REQUIRED:
      "Talebin kaydedildi ve ek kimlik doğrulaması bekliyor. İstersen talebini geri çekebilirsin.",
    UNDER_REVIEW: "Talebin inceleniyor.",
    AWAITING_USER: "Talebin için senden ek bilgi bekleniyor.",
    DECLINED: "Talebin uygun bulunmadı. Ayrıntıyı talep geçmişinde görebilirsin.",
    CANCELLED: "Talebin geri çekildi. Hesabın ve verilerin etkilenmedi.",
  };
  return messages[request.status] || "Talebin kaydedildi; durumu talep geçmişinde görebilirsin.";
}

function accountDeletionStatusLabel(status) {
  return (
    {
      IDENTITY_REQUIRED: "Ek doğrulama bekliyor",
      UNDER_REVIEW: "İnceleniyor",
      AWAITING_USER: "Senden ek bilgi bekleniyor",
      DECLINED: "Uygun bulunmadı",
      CANCELLED: "Geri çekildi",
    }[status] || status
  );
}

async function loadAccountDeletionHistory() {
  const container = $("account-deletion-history");
  if (!container || !currentUserId) return;
  try {
    const data = await parseResponse(
      await authenticatedFetch("/auth/account-deletion-requests/history", { cache: "no-store" }),
    );
    const items = Array.isArray(data?.items) ? data.items : [];
    container.innerHTML = `<h4>Talep geçmişim</h4>${items.length ? items.map((item) => `<button type="button" class="account-deletion-history-row" data-account-deletion-open="${escapeHtml(item.id)}"><span><strong>${escapeHtml(accountDeletionStatusLabel(item.status))}</strong><small>${escapeHtml(formatAccountDeletionRequestDate(item.createdAt))}</small></span><span aria-hidden="true">›</span></button>`).join("") : '<p class="muted">Henüz hesap silme talebin yok.</p>'}`;
  } catch {
    container.innerHTML =
      '<h4>Talep geçmişim</h4><p class="muted">Talep geçmişin şu anda yüklenemiyor.</p>';
  }
}

async function openAccountDeletionRequestDetail(requestId) {
  const section = $("account-deletion-user-detail");
  if (!section) return;
  section.classList.remove("hidden");
  $("account-deletion-user-detail-title").textContent = "Talep ayrıntısı yükleniyor…";
  try {
    const data = await parseResponse(
      await authenticatedFetch(`/auth/account-deletion-requests/${encodeURIComponent(requestId)}`, {
        cache: "no-store",
      }),
    );
    const request = data?.request;
    if (!request) throw new Error("Talep bulunamadı");
    section.dataset.requestId = request.id;
    $("account-deletion-user-detail-title").textContent =
      `Talep · ${accountDeletionStatusLabel(request.status)}`;
    renderSupportConversation("account-deletion-user-messages", data);
    $("account-deletion-user-reply-form").classList.toggle(
      "hidden",
      request.status !== "AWAITING_USER",
    );
    $("account-deletion-user-reply-status").textContent =
      request.status === "AWAITING_USER"
        ? "İstenen ek bilgiyi burada iletebilirsin. Kimlik belgesi yükleme alanı bulunmuyor."
        : "";
  } catch (error) {
    $("account-deletion-user-detail-title").textContent = formatStudentError(
      error,
      "Talep ayrıntısı yüklenemedi.",
    );
  }
}

async function submitAccountDeletionRequestReply(event) {
  event.preventDefault();
  const form = $("account-deletion-user-reply-form");
  const requestId = form?.closest("#account-deletion-user-detail")?.dataset.requestId;
  const body = $("account-deletion-user-reply-body").value.trim();
  const status = $("account-deletion-user-reply-status");
  if (!requestId || !body) return;
  status.textContent = "Yanıt gönderiliyor…";
  try {
    await parseResponse(
      await authenticatedFetch(
        `/auth/account-deletion-requests/${encodeURIComponent(requestId)}/messages`,
        { method: "POST", body: JSON.stringify({ body }) },
      ),
    );
    $("account-deletion-user-reply-body").value = "";
    status.textContent = "Yanıtın gönderildi; talebin yeniden incelemeye alındı.";
    await Promise.all([loadAccountDeletionHistory(), openAccountDeletionRequestDetail(requestId)]);
  } catch (error) {
    status.textContent = formatStudentError(error, "Yanıt gönderilemedi.");
  }
}

function setupAccountDeletionHistoryEvents() {
  $("account-deletion-history")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-account-deletion-open]");
    if (button) void openAccountDeletionRequestDetail(button.dataset.accountDeletionOpen);
  });
  $("account-deletion-user-reply-form")?.addEventListener(
    "submit",
    submitAccountDeletionRequestReply,
  );
}

async function loadAccountDeletionRequest(submit = false) {
  const view = profileView;
  if (!view || view.deletionState === "pending" || (submit && view.deletionState !== "ready"))
    return;
  const status = $("account-deletion-request-status");
  const errorEl = $("account-deletion-request-error");
  const button = $("account-deletion-request-submit");
  const cancelButton = $("account-deletion-request-cancel");
  const retry = $("account-deletion-request-retry");
  view.deletionState = "pending";
  retry.hidden = button.hidden = cancelButton.hidden = true;
  status.textContent = submit ? "Talebin gönderiliyor…" : "Talep durumu kontrol ediliyor…";
  errorEl.classList.add("hidden");
  try {
    const data = await parseResponse(
      submit
        ? await authenticatedFetch("/auth/account-deletion-requests", {
            method: "POST",
            body: "{}",
          })
        : await authenticatedFetch("/auth/account-deletion-requests/current", {
            cache: "no-store",
          }),
    );
    if (view !== profileView) return;
    const request = data?.request;
    if (request !== null && typeof request?.status !== "string") throw new Error("Invalid request");
    if (submit && !request) throw new Error("Missing submitted request");
    view.deletionState = request ? "recorded" : "ready";
    view.requestId = request?.id ?? null;
    status.textContent = accountDeletionRequestStatusMessage(request);
    button.hidden = Boolean(request);
    cancelButton.hidden = request?.status !== "IDENTITY_REQUIRED";
    void loadAccountDeletionHistory();
  } catch (error) {
    if (view !== profileView) return;
    view.deletionState = "error";
    status.textContent = "";
    errorEl.textContent =
      error.status === 401 || error.status === 403
        ? formatStudentError(error)
        : submit
          ? "Talebin kaydedildiğini doğrulayamadık. Yeniden göndermeden önce durumu kontrol et."
          : "Talep durumu şu anda yüklenemiyor. Biraz sonra tekrar dene.";
    errorEl.classList.remove("hidden");
    retry.hidden = false;
  } finally {
    if (submit && view === profileView) $("profile-deletion-confirm")?.close();
  }
}

async function cancelAccountDeletionRequest() {
  const view = profileView;
  const requestId = view?.requestId;
  if (!view || view.deletionState !== "recorded" || typeof requestId !== "string") return;

  const status = $("account-deletion-request-status");
  const errorEl = $("account-deletion-request-error");
  const retry = $("account-deletion-request-retry");
  const submit = $("account-deletion-request-submit");
  const cancel = $("account-deletion-request-cancel");
  view.deletionState = "pending";
  retry.hidden = submit.hidden = cancel.hidden = true;
  status.textContent = "Talebin geri çekiliyor…";
  errorEl.classList.add("hidden");

  try {
    const data = await parseResponse(
      await authenticatedFetch(
        `/auth/account-deletion-requests/${encodeURIComponent(requestId)}/cancel`,
        { method: "POST", body: "{}" },
      ),
    );
    if (view !== profileView) return;
    view.deletionState = "ready";
    view.requestId = null;
    status.textContent =
      data?.message ?? "Talebin geri çekildi. Hesabın ve diğer verilerin etkilenmedi.";
    submit.hidden = false;
  } catch (error) {
    if (view !== profileView) return;
    view.deletionState = "error";
    status.textContent = "";
    errorEl.textContent =
      error.status === 401 || error.status === 403
        ? formatStudentError(error)
        : "Geri çekme durumunu doğrulayamadık. Yeniden denemeden önce talep durumunu kontrol et.";
    errorEl.classList.remove("hidden");
    retry.hidden = false;
  }
}

function setupAccountDeletionRequestEvents() {
  const details = $("profile-deletion-details");
  const dialog = $("profile-deletion-confirm");
  const cancelDialog = $("profile-deletion-cancel-confirm");
  details?.addEventListener("toggle", () => {
    if (details.open) {
      if (profileView?.deletionState === "idle") void loadAccountDeletionRequest();
      void loadAccountDeletionHistory();
    }
  });
  setupAccountDeletionHistoryEvents();
  $("account-deletion-request-retry")?.addEventListener(
    "click",
    () => void loadAccountDeletionRequest(),
  );
  $("account-deletion-request-submit")?.addEventListener("click", () => {
    if (profileView?.deletionState === "ready") dialog.showModal();
  });
  $("profile-deletion-confirm-send")?.addEventListener("click", () => {
    if (!dialog.open) return;
    dialog.close();
    void loadAccountDeletionRequest(true);
  });
  $("account-deletion-request-cancel")?.addEventListener("click", () => {
    if (profileView?.deletionState === "recorded" && profileView.requestId && cancelDialog) {
      cancelDialog.showModal();
    }
  });
  $("profile-deletion-cancel-confirm-send")?.addEventListener("click", () => {
    if (!cancelDialog?.open) return;
    cancelDialog.close();
    void cancelAccountDeletionRequest();
  });
}

function formatAccountDeletionRequestDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

async function loadAdminAccountDeletionRequests() {
  if (currentPlatformRole !== "SUPER_ADMIN") return;
  const revision = ++accountDeletionAdminRequestRevision;
  const status = $("account-deletion-admin-status");
  const body = $("account-deletion-admin-table-body");
  const pageInfo = $("account-deletion-admin-page-info");
  if (!status || !body || !pageInfo) return;
  status.textContent = "Talep kayıtları yükleniyor…";
  body.innerHTML = '<tr><td colspan="4" class="empty-cell">Yükleniyor…</td></tr>';

  const query = new URLSearchParams({
    status: accountDeletionAdminFilter,
    page: String(accountDeletionAdminPage),
    pageSize: "25",
  });
  try {
    const result = await parseResponse(
      await authenticatedFetchWithTimeout(`/admin/account-deletion-requests?${query}`, {
        cache: "no-store",
      }),
    );
    if (revision !== accountDeletionAdminRequestRevision) return;
    const items = Array.isArray(result?.items) ? result.items : [];
    const total = Number.isSafeInteger(result?.total) ? result.total : 0;
    const page = Number.isSafeInteger(result?.page) ? result.page : accountDeletionAdminPage;
    const pageSize = Number.isSafeInteger(result?.pageSize) ? result.pageSize : 25;
    const statusLabel = (requestStatus) => accountDeletionStatusLabel(requestStatus);

    body.innerHTML = items.length
      ? items
          .map(
            (item) => `<tr>
              <td>${escapeHtml(item.userDisplayName || "İsimsiz kullanıcı")}</td>
              <td>${escapeHtml(formatAccountDeletionRequestDate(item.createdAt))}</td>
              <td><button type="button" class="link-btn" data-account-deletion-admin-open="${escapeHtml(item.id)}">${escapeHtml(statusLabel(item.status))} · Ayrıntıyı aç</button></td>
              <td>${escapeHtml(item.cancelledAt ? formatAccountDeletionRequestDate(item.cancelledAt) : "—")}</td>
            </tr>`,
          )
          .join("")
      : '<tr><td colspan="4" class="empty-cell">Bu filtrede talep bulunmuyor.</td></tr>';
    const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
    const last = Math.min(page * pageSize, total);
    pageInfo.textContent = `${first}–${last} / ${total} talep`;
    $("account-deletion-admin-prev").disabled = page <= 1;
    $("account-deletion-admin-next").disabled = page * pageSize >= total;
    status.textContent = "Talep listesi güncel.";
  } catch {
    if (revision !== accountDeletionAdminRequestRevision) return;
    body.innerHTML =
      '<tr><td colspan="4" class="empty-cell">Talepler yanıt vermedi veya yüklenemedi.</td></tr>';
    pageInfo.textContent = "—";
    status.textContent = "Talep listesi yüklenemedi. Bağlantıyı kontrol edip Yenile’ye basın.";
  }
}

async function loadAdminAccountDeletionDetail(requestId) {
  const section = $("account-deletion-admin-detail");
  if (!section || currentPlatformRole !== "SUPER_ADMIN") return;
  section.classList.remove("hidden");
  section.dataset.requestId = requestId;
  $("account-deletion-detail-summary").textContent = "Talep ayrıntısı yükleniyor…";
  $("account-deletion-detail-messages").innerHTML = "";
  $("account-deletion-admin-action-status").textContent = "";
  try {
    const data = await parseResponse(
      await authenticatedFetchWithTimeout(
        `/admin/account-deletion-requests/${encodeURIComponent(requestId)}`,
        { cache: "no-store" },
      ),
    );
    const request = data?.request;
    if (!request) throw new Error("Talep bulunamadı");
    section.dataset.requestId = request.id;
    $("account-deletion-detail-title").textContent =
      `Hesap silme talebi · ${request.userDisplayName || "Kullanıcı"}`;
    $("account-deletion-detail-summary").textContent =
      `${accountDeletionStatusLabel(request.status)} · ${formatAccountDeletionRequestDate(request.createdAt)}${request.cancelledAt ? ` · Geri çekilme: ${formatAccountDeletionRequestDate(request.cancelledAt)}` : ""}. Bu ekrandan hesap silinmez.`;
    renderSupportConversation("account-deletion-detail-messages", data);
    const select = $("account-deletion-admin-next-status");
    const transitions =
      {
        IDENTITY_REQUIRED: ["UNDER_REVIEW", "AWAITING_USER", "DECLINED"],
        UNDER_REVIEW: ["IDENTITY_REQUIRED", "AWAITING_USER", "DECLINED"],
        AWAITING_USER: ["UNDER_REVIEW", "DECLINED"],
      }[request.status] || [];
    const labels = {
      IDENTITY_REQUIRED: "Ek kimlik doğrulaması bekliyor",
      UNDER_REVIEW: "İnceleniyor",
      AWAITING_USER: "Kullanıcıdan ek bilgi bekleniyor",
      DECLINED: "Talep uygun bulunmadı",
    };
    select.innerHTML = `<option value="">Durumu değiştirme</option>${transitions.map((value) => `<option value="${value}">${labels[value]}</option>`).join("")}`;
    select.disabled = transitions.length === 0;
    $("account-deletion-admin-message-body").value = "";
    $("account-deletion-admin-visibility").value = "USER";
    $("account-deletion-admin-action-submit").textContent =
      transitions.length > 0 ? "Güncellemeyi kaydet" : "İç notu kaydet";
  } catch (error) {
    $("account-deletion-detail-summary").textContent = formatStudentError(
      error,
      "Talep ayrıntısı yüklenemedi.",
    );
  }
}

async function submitAdminAccountDeletionAction(event) {
  event.preventDefault();
  const detail = $("account-deletion-admin-detail");
  const requestId = detail?.dataset.requestId;
  if (!requestId) return;
  const status = $("account-deletion-admin-next-status").value;
  const body = $("account-deletion-admin-message-body").value.trim();
  const visibility = $("account-deletion-admin-visibility").value;
  const message = $("account-deletion-admin-action-status");
  if (!status && !body) {
    message.textContent = "Durum değiştir veya bir mesaj/iç not yaz.";
    return;
  }
  const payload = { ...(status ? { status } : {}), ...(body ? { body } : {}), visibility };
  message.textContent = "Güncelleme kaydediliyor…";
  try {
    await parseResponse(
      await authenticatedFetch(
        `/admin/account-deletion-requests/${encodeURIComponent(requestId)}/actions`,
        { method: "POST", body: JSON.stringify(payload) },
      ),
    );
    await Promise.all([
      loadAdminAccountDeletionDetail(requestId),
      loadAdminAccountDeletionRequests(),
    ]);
    message.textContent = "Talep güncellendi. Hesap veya veri silinmedi.";
  } catch (error) {
    message.textContent = formatStudentError(
      error,
      "Güncelleme kaydedilemedi. Talep durumunu yenileyip tekrar deneyin.",
    );
  }
}

function setupAdminAccountDeletionRequestEvents() {
  const filter = $("account-deletion-admin-filter");
  filter?.addEventListener("change", () => {
    accountDeletionAdminFilter = filter.value;
    accountDeletionAdminPage = 1;
    void loadAdminAccountDeletionRequests();
  });
  $("account-deletion-admin-refresh")?.addEventListener("click", () => {
    void loadAdminAccountDeletionRequests();
  });
  $("account-deletion-admin-prev")?.addEventListener("click", () => {
    accountDeletionAdminPage = Math.max(1, accountDeletionAdminPage - 1);
    void loadAdminAccountDeletionRequests();
  });
  $("account-deletion-admin-next")?.addEventListener("click", () => {
    accountDeletionAdminPage += 1;
    void loadAdminAccountDeletionRequests();
  });
  $("account-deletion-admin-action-form")?.addEventListener(
    "submit",
    submitAdminAccountDeletionAction,
  );
  $("account-deletion-detail-close")?.addEventListener("click", () =>
    $("account-deletion-admin-detail").classList.add("hidden"),
  );
  $("page-account-deletion-requests")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-account-deletion-admin-open]");
    if (button) void loadAdminAccountDeletionDetail(button.dataset.accountDeletionAdminOpen);
  });
}

async function loadAdminSupportTickets() {
  if (currentPlatformRole !== "SUPER_ADMIN") return;
  const revision = ++supportAdminRequestRevision;
  const body = $("admin-support-body");
  const status = $("admin-support-status");
  const pageInfo = $("admin-support-page-info");
  const filter = $("admin-support-filter");
  const previous = $("admin-support-prev");
  const next = $("admin-support-next");
  if (!body || !status || !pageInfo || !filter || !previous || !next) return;
  status.textContent = "Destek talepleri yükleniyor…";
  body.innerHTML = '<tr><td colspan="6" class="empty-cell">Yükleniyor…</td></tr>';
  const query = new URLSearchParams({
    status: filter.value || "ALL",
    page: String(supportAdminPage),
    pageSize: "25",
  });
  try {
    const result = await parseResponse(
      await authenticatedFetchWithTimeout(`/admin/support/tickets?${query}`, {
        cache: "no-store",
      }),
    );
    if (revision !== supportAdminRequestRevision) return;
    const items = Array.isArray(result?.items) ? result.items : [];
    const total = Number.isSafeInteger(result?.total) ? result.total : 0;
    const page = Number.isSafeInteger(result?.page) ? result.page : supportAdminPage;
    const pageSize = Number.isSafeInteger(result?.pageSize) ? result.pageSize : 25;
    body.innerHTML = items.length
      ? items
          .map(
            (item) =>
              `<tr class="${item.unread ? "support-ticket-unread" : ""}"><td>${escapeHtml(item.userDisplayName || "Kullanıcı")}${item.unread ? '<span class="support-unread-label">Yeni yanıt</span>' : ""}</td><td><button type="button" class="link-btn" data-admin-support-open="${escapeHtml(item.id)}">${escapeHtml(item.subject)}</button></td><td>${escapeHtml(supportCategoryLabel(item.category))}</td><td>${escapeHtml(supportStatusLabel(item.status))}</td><td>${escapeHtml(formatAccountDeletionRequestDate(item.updatedAt))}</td><td><button type="button" class="btn btn-ghost btn-sm" data-admin-support-open="${escapeHtml(item.id)}">Aç</button></td></tr>`,
          )
          .join("")
      : '<tr><td colspan="6" class="empty-cell">Bu filtrede destek talebi yok.</td></tr>';
    const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
    pageInfo.textContent = `${first}–${Math.min(page * pageSize, total)} / ${total} talep`;
    $("admin-support-prev").disabled = page <= 1;
    $("admin-support-next").disabled = page * pageSize >= total;
    status.textContent = "Talep listesi güncel.";
  } catch {
    if (revision !== supportAdminRequestRevision) return;
    body.innerHTML =
      '<tr><td colspan="6" class="empty-cell">Destek talepleri yanıt vermedi veya yüklenemedi.</td></tr>';
    pageInfo.textContent = "—";
    status.textContent = "Destek talepleri yüklenemedi. Bağlantıyı kontrol edip Yenile’ye basın.";
  }
}

async function loadAdminSupportTicketDetail(ticketId) {
  const section = $("admin-support-detail");
  if (!section || currentPlatformRole !== "SUPER_ADMIN") return;
  section.classList.remove("hidden");
  section.dataset.ticketId = ticketId;
  $("admin-support-detail-summary").textContent = "Talep ayrıntısı yükleniyor…";
  try {
    const data = await parseResponse(
      await authenticatedFetchWithTimeout(
        `/admin/support/tickets/${encodeURIComponent(ticketId)}`,
        {
          cache: "no-store",
        },
      ),
    );
    const ticket = data?.ticket;
    if (!ticket) throw new Error("Talep bulunamadı");
    section.dataset.ticketId = ticket.id;
    $("admin-support-detail-title").textContent = ticket.subject;
    $("admin-support-detail-summary").textContent =
      `${ticket.userDisplayName || "Kullanıcı"} · ${supportCategoryLabel(ticket.category)} · ${supportStatusLabel(ticket.status)} · ${formatAccountDeletionRequestDate(ticket.createdAt)}`;
    renderSupportConversation("admin-support-detail-messages", data);
    const transitions =
      {
        NEW: ["IN_PROGRESS", "WAITING_FOR_USER", "RESOLVED", "CLOSED"],
        IN_PROGRESS: ["WAITING_FOR_USER", "RESOLVED", "CLOSED"],
        WAITING_FOR_USER: ["IN_PROGRESS", "RESOLVED", "CLOSED"],
        RESOLVED: ["IN_PROGRESS", "CLOSED"],
        CLOSED: ["IN_PROGRESS"],
      }[ticket.status] || [];
    const supportStatusOptions = {
      NEW: "Yeni",
      IN_PROGRESS: "İnceleniyor",
      WAITING_FOR_USER: "Kullanıcı yanıtı bekleniyor",
      RESOLVED: "Çözüldü",
      CLOSED: "Kapatıldı",
    };
    $("admin-support-action-status").innerHTML =
      `<option value="">Durumu değiştirme</option>${transitions.map((value) => `<option value="${value}">${supportStatusOptions[value]}</option>`).join("")}`;
    $("admin-support-action-message").value = "";
    $("admin-support-action-note").value = "";
    $("admin-support-action-status-message").textContent = "";
  } catch (error) {
    $("admin-support-detail-summary").textContent = formatStudentError(
      error,
      "Talep ayrıntısı yüklenemedi.",
    );
  }
}

async function submitAdminSupportAction(event) {
  event.preventDefault();
  const detail = $("admin-support-detail");
  const ticketId = detail?.dataset.ticketId;
  if (!ticketId) return;
  const status = $("admin-support-action-status").value;
  const message = $("admin-support-action-message").value.trim();
  const internalNote = $("admin-support-action-note").value.trim();
  const feedback = $("admin-support-action-status-message");
  if (!status && !message && !internalNote) {
    feedback.textContent = "Durum değiştir, kullanıcıya yanıt ver veya iç not yaz.";
    return;
  }
  feedback.textContent = "Güncelleme kaydediliyor…";
  try {
    await parseResponse(
      await authenticatedFetch(`/admin/support/tickets/${encodeURIComponent(ticketId)}/actions`, {
        method: "POST",
        body: JSON.stringify({
          ...(status ? { status } : {}),
          ...(message ? { message } : {}),
          ...(internalNote ? { internalNote } : {}),
        }),
      }),
    );
    await Promise.all([loadAdminSupportTicketDetail(ticketId), loadAdminSupportTickets()]);
    feedback.textContent = "Destek talebi güncellendi.";
  } catch (error) {
    feedback.textContent = formatStudentError(
      error,
      "Güncelleme kaydedilemedi. Talebi yenileyip tekrar deneyin.",
    );
  }
}

function setupAdminSupportEvents() {
  $("admin-support-filter")?.addEventListener("change", () => {
    supportAdminPage = 1;
    void loadAdminSupportTickets();
  });
  $("admin-support-refresh")?.addEventListener("click", () => void loadAdminSupportTickets());
  $("admin-support-prev")?.addEventListener("click", () => {
    supportAdminPage = Math.max(1, supportAdminPage - 1);
    void loadAdminSupportTickets();
  });
  $("admin-support-next")?.addEventListener("click", () => {
    supportAdminPage += 1;
    void loadAdminSupportTickets();
  });
  $("page-support-tickets")?.addEventListener("click", (event) => {
    const openButton = event.target.closest("[data-admin-support-open]");
    if (openButton) void loadAdminSupportTicketDetail(openButton.dataset.adminSupportOpen);
  });
  $("admin-support-detail-close")?.addEventListener("click", () =>
    $("admin-support-detail").classList.add("hidden"),
  );
  $("admin-support-action-form")?.addEventListener("submit", submitAdminSupportAction);
}

function renderNotifications(items, unreadCount) {
  notificationItems = Array.isArray(items) ? items : [];
  const list = $("notification-list");
  const count = $("notification-unread-count");
  const label = $("notification-unread-label");
  if (list) {
    list.innerHTML = notificationItems.length
      ? notificationItems
          .map(
            (item) =>
              `<button type="button" class="notification-item ${item.readAt ? "is-read" : "is-unread"}" data-notification-id="${escapeHtml(item.id)}"><span class="notification-item-title">${escapeHtml(item.title)}</span><span class="notification-item-body">${escapeHtml(item.body)}</span><time>${escapeHtml(formatAccountDeletionRequestDate(item.createdAt))}</time></button>`,
          )
          .join("")
      : '<p class="notification-empty">Henüz bildirimin yok.</p>';
  }
  const total = Number.isSafeInteger(unreadCount) ? unreadCount : 0;
  if (count) {
    count.textContent = total > 99 ? "99+" : String(total);
    count.classList.toggle("hidden", total === 0);
    count.setAttribute("aria-label", `${total} okunmamış bildirim`);
  }
  if (label) label.textContent = total ? `${total} okunmamış` : "Tüm bildirimler görüldü";
}

async function loadNotifications() {
  if (!currentUserId || document.visibilityState === "hidden") return;
  const revision = ++notificationRequestRevision;
  try {
    const result = await parseResponse(
      await authenticatedFetchWithTimeout("/notifications?limit=30", { cache: "no-store" }),
    );
    if (revision !== notificationRequestRevision || !currentUserId) return;
    renderNotifications(result?.items, result?.unreadCount);
  } catch {
    if (revision === notificationRequestRevision) {
      $("notification-list").innerHTML =
        '<p class="notification-empty">Bildirimler şu anda yüklenemiyor.</p>';
    }
  }
}

function startNotificationPolling() {
  stopNotificationPolling();
  void loadNotifications();
  notificationPollingTimer = window.setInterval(() => void loadNotifications(), 45_000);
}

function stopNotificationPolling() {
  if (notificationPollingTimer !== null) window.clearInterval(notificationPollingTimer);
  notificationPollingTimer = null;
  notificationRequestRevision += 1;
  notificationItems = [];
  renderNotifications([], 0);
}

async function openNotification(notificationId) {
  const item = notificationItems.find((notification) => notification.id === notificationId);
  if (!item) return;
  try {
    await parseResponse(
      await authenticatedFetchWithTimeout(`/notifications/${encodeURIComponent(item.id)}/read`, {
        method: "POST",
        body: "{}",
      }),
    );
  } catch {
    // Navigation remains available; a later poll can retry the read state.
  }
  await loadNotifications();
  const isSuperAdmin = currentPlatformRole === "SUPER_ADMIN";
  if (item.targetType === "ACCOUNT_DELETION_REQUEST") {
    if (isSuperAdmin) {
      navigate("account-deletion-requests");
      await loadAdminAccountDeletionDetail(item.targetId);
    } else {
      navigate("settings");
      await openAccountDeletionRequestDetail(item.targetId);
    }
  } else if (item.targetType === "SUPPORT_TICKET") {
    if (isSuperAdmin) {
      navigate("support-tickets");
      await loadAdminSupportTicketDetail(item.targetId);
    } else {
      navigate("settings");
      await openSupportTicket(item.targetId);
    }
  }
  $("notification-panel")?.closest("details")?.removeAttribute("open");
}

function setupNotificationEvents() {
  const details = $("notification-panel")?.closest("details");
  details?.addEventListener("toggle", () => {
    if (details.open) void loadNotifications();
  });
  $("notification-list")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-notification-id]");
    if (button) void openNotification(button.dataset.notificationId);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && currentUserId) void loadNotifications();
  });
}

function configureOrganizationScopeUi() {
  if (!isOrganizationUser || !currentTenantId) return;
  for (const id of [
    "student-tenant-filter",
    "teacher-tenant-filter",
    "branch-tenant-filter",
    "class-tenant-filter",
  ]) {
    const select = $(id);
    if (!organizationTenantOption(select)) continue;
    select.disabled = true;
    select.closest("label.field")?.classList.add("hidden");
  }
  for (const id of [
    "student-form-tenant",
    "teacher-form-tenant",
    "branch-form-tenant",
    "class-form-tenant",
  ]) {
    const select = $(id);
    if (!organizationTenantOption(select)) continue;
    select.closest("label.field")?.classList.add("hidden");
  }
}

async function loadContextsAndRender() {
  var sel = $("context-switcher");
  if (!sel) return;
  var isPlatform = Boolean(isPlatformUser);
  if (isPlatform) {
    sel.classList.add("hidden");
    sel.innerHTML = "";
    return;
  }
  try {
    var res = await authenticatedFetch("/auth/contexts");
    var data = await parseResponse(res);
    var contexts = data.contexts || [];
    if (data.locked || (isStudentUser && currentTenantType === "ORGANIZATION")) {
      sel.classList.add("hidden");
      sel.innerHTML = "";
      return;
    }
    if (contexts.length <= 1) {
      sel.classList.add("hidden");
      sel.innerHTML = "";
      return;
    }
    sel.classList.remove("hidden");
    var current = getStoredTokens().tenantId || "";
    sel.innerHTML = contexts
      .map(function (c) {
        var label = c.isPersonal ? "Kişisel" : c.name;
        var suffix = c.isPersonal ? "" : " (" + c.role + ")";
        return (
          '<option value="' +
          c.id +
          '"' +
          (c.id === current ? " selected" : "") +
          ">" +
          escapeHtml(label + suffix) +
          "</option>"
        );
      })
      .join("");
  } catch (_e) {
    void _e;
    sel.classList.add("hidden");
  }
}

async function loadTopbarGamification() {
  const scope = insightScope();
  try {
    var data = await insightApi("gamification");
    if (scope !== insightScope()) return;
    observeInsightAwards(data);
    var gpEl = $("topbar-gp");
    var streakEl = $("topbar-streak");
    if (gpEl) gpEl.textContent = String(data.totalPoints ?? "—");
    if (streakEl) streakEl.textContent = String(data.currentDays ?? "—");
  } catch (_e) {
    void _e;
    // ignore for non-student or not yet onboarded
  }
}

async function switchContext(tenantId) {
  if (isStudentUser && currentTenantType === "ORGANIZATION") return;
  resetInsights();
  localStorage.setItem(STORAGE_KEYS.tenantId, tenantId || "");
  var tokens = getStoredTokens();
  try {
    var me = await fetchMe(tokens.accessToken, tenantId || null);
    showDashboard(me);
  } catch (_e) {
    void _e;
    clearStoredSession();
    showLogin();
  }
}

// ---------- Onboarding ----------
var onboardingStep = 1;
var onboardingSelectedGoal = null;

async function maybeShowOnboarding() {
  try {
    var res = await authenticatedFetch("/student/onboarding");
    var data = await parseResponse(res);
    if (data.completed) {
      navigate("dashboard");
      return;
    }
    showOnboarding(data);
    recordPilotTelemetry("ONBOARDING_STARTED");
  } catch (error) {
    if (error?.status === 401) {
      showLogin();
      return;
    }
    showOnboarding({});
    showOnboardingError(
      "Başlangıç bilgilerin yüklenemedi. Bağlantını kontrol edip tekrar dene.",
      true,
    );
  }
}

function showOnboardingError(message, retryable) {
  var error = $("onboarding-error");
  if (error) {
    error.textContent = message || "";
    error.classList.remove("onboarding-notice");
    error.setAttribute("role", "alert");
    if (message) error.classList.remove("hidden");
    else error.classList.add("hidden");
  }
  var retry = $("onboarding-retry-load");
  if (retry) {
    if (retryable) retry.classList.remove("hidden");
    else retry.classList.add("hidden");
  }
}

function showOnboardingNotice(message) {
  var notice = $("onboarding-error");
  if (notice) {
    notice.textContent = message || "";
    notice.classList.toggle("hidden", !message);
    notice.classList.toggle("onboarding-notice", Boolean(message));
    notice.setAttribute("role", "status");
  }
  var retry = $("onboarding-retry-load");
  if (retry) retry.classList.add("hidden");
}

function renderTrainingHome(data) {
  const daily = data?.dailyTraining || null;
  const dailyGoal = data?.dailyGoal || null;
  const firstDay = Boolean(daily?.firstDay ?? data?.isFirstTrainingDay);
  const placementHandoff = Boolean(daily?.placementHandoff ?? data?.placementHandoff);
  const total = Math.max(1, Number(dailyGoal?.totalItems ?? daily?.totalItems) || 6);
  const completed = Math.min(
    total,
    Math.max(0, Number(dailyGoal?.completedItems ?? daily?.completedItems) || 0),
  );
  const goalStatus = dailyGoal?.status ?? (daily?.status || null);
  const isCompleted = goalStatus === "COMPLETED" || completed >= total;
  const isInProgress = goalStatus === "IN_PROGRESS" || Boolean(daily && !isCompleted);
  const progress = Math.round((completed / total) * 100);
  const status = $("daily-training-status");
  const intro = $("daily-training-intro");
  const button = $("start-daily-training");
  const progressText = $("daily-training-progress-text");
  const progressTrack = $("daily-training-progress");
  const progressFill = $("daily-training-progress-fill");
  const gp = $("daily-training-gp");
  const streak = $("daily-training-streak");
  if (status) {
    status.textContent = isCompleted
      ? "Antrenman tamamlandı"
      : isInProgress
        ? "Devam ediyor"
        : "Henüz başlamadı";
  }
  if (intro) {
    intro.textContent = isCompleted
      ? firstDay
        ? "İlk antrenmanını tamamladın! 🎉"
        : "Bugünkü hedefini tamamladın! 🎉"
      : isInProgress
        ? firstDay
          ? "İlk antrenmanına kaldığın yerden devam edebilirsin."
          : "Kaldığın yerden devam edebilirsin."
        : firstDay && placementHandoff
          ? "Harika! Seni tanıdık. Şimdi kısa ve kolay bir antrenmanla başlayalım."
          : firstDay
            ? "İlk antrenmanına başlayalım."
            : "Kısa bir çalışmayla bugün de ilerle.";
  }
  if (progressText) progressText.textContent = `${completed} / ${total} egzersiz`;
  if (progressTrack) progressTrack.setAttribute("aria-valuemax", String(total));
  if (progressTrack) progressTrack.setAttribute("aria-valuenow", String(completed));
  if (progressFill) progressFill.style.width = `${progress}%`;
  const pointsToday = Number(data?.pointsToday ?? daily?.totalGP);
  if (gp)
    gp.textContent = `Bugün kazanılan: ${Number.isFinite(pointsToday) ? pointsToday : "—"} GP`;
  if (streak)
    streak.textContent =
      Number(dailyGoal?.currentStreak ?? data?.currentStreak) > 0
        ? `🔥 ${dailyGoal?.currentStreak ?? data.currentStreak} günlük seri`
        : "";
  if (button) {
    button.disabled = isCompleted;
    button.textContent = isCompleted
      ? "Bugün tamamlandı"
      : isInProgress
        ? "Antrenmana Devam Et"
        : firstDay
          ? "İlk antrenmanına başla"
          : "Antrenmana Başla";
    button.setAttribute("aria-label", button.textContent);
  }
}

function renderTodayData(data, scope) {
  var na = $("today-next-action");
  var stats = $("today-stats");
  var recent = $("today-recent");
  const recentActivityLabels = {
    EXERCISE: "Alıştırma",
    ASSIGNMENT: "Ödev",
    ASSESSMENT: "Değerlendirme",
  };
  if (!na || scope !== insightScope()) return false;
  const todayCard = $("today-card");
  renderTrainingHome(data);
  renderReviewCard(data.review);
  var label = data.nextAction ? data.nextAction.label : "—";
  var title = data.nextAction && data.nextAction.title ? " — " + data.nextAction.title : "";
  var btn = "";
  if (data.nextAction && data.nextAction.type === "RESUME_SESSION")
    btn =
      '<button type="button" class="btn btn-primary btn-sm" onclick="resumeTodaySession(\'' +
      data.nextAction.id +
      "')\">Devam Et</button>";
  else if (data.nextAction && data.nextAction.type === "ASSIGNMENT_START")
    btn =
      '<button type="button" class="btn btn-primary btn-sm" onclick="startTodayAssignment(\'' +
      data.nextAction.id +
      "')\">Ödeve Başla</button>";
  else if (data.nextAction && data.nextAction.type === "ASSESSMENT_START")
    btn =
      '<button type="button" class="btn btn-primary btn-sm" onclick="startTodayAssessment(\'' +
      data.nextAction.id +
      "')\">Değerlendirmeye Başla</button>";
  else if (data.nextAction && data.nextAction.type === "PERSONAL_EXERCISE") {
    const templateVersionId = encodeURIComponent(String(data.nextAction.id ?? "")).replaceAll(
      "'",
      "%27",
    );
    btn =
      '<button type="button" class="btn btn-primary btn-sm" onclick="startTodayExercise(\'' +
      templateVersionId +
      "')\">Çalışmaya Başla</button>";
  }
  if (data.nextAction && data.nextAction.type === "LEARNING_STEP") {
    window.todayLearningStep = data.nextLearningStep || null;
    btn =
      '<button type="button" class="btn btn-primary btn-sm" onclick="startTodayLearningStep()">' +
      escapeHtml(data.nextAction.label || "Başla") +
      "</button>";
  }
  na.classList.toggle("is-empty", !data.nextAction);
  na.innerHTML = escapeHtml(label + title) + " " + btn;
  stats.textContent =
    "Bugün tamamlanan: " +
    data.completedToday +
    " · Seri: " +
    data.currentStreak +
    " · Bugün kazanılan GP: " +
    (data.dailyTraining?.totalGP ?? data.pointsToday ?? 0);
  if (data.recentActivity && data.recentActivity.length) {
    recent.innerHTML =
      '<div class="muted" style="font-size:12px;margin-bottom:4px">Son aktivite</div>' +
      data.recentActivity
        .map(function (a) {
          return (
            "<div>" +
            escapeHtml(a.title) +
            " (" +
            escapeHtml(recentActivityLabels[a.type] || "Çalışma") +
            ")</div>"
          );
        })
        .join("");
  } else recent.innerHTML = '<span class="muted" style="font-size:12px">Henüz aktivite yok</span>';
  todayCard?.setAttribute("aria-busy", "false");
  return true;
}

async function loadToday() {
  if (todayLoading) return;
  var na = $("today-next-action");
  var stats = $("today-stats");
  var recent = $("today-recent");
  var errorEl = $("today-training-error");
  var retryEl = $("today-training-retry");
  if (!na) return;
  todayLoading = true;
  const todayCard = $("today-card");
  todayCard?.setAttribute("aria-busy", "true");
  errorEl?.classList.add("hidden");
  retryEl?.classList.add("hidden");
  const scope = insightScope();
  try {
    var res = await authenticatedFetch("/student/today");
    var data = await parseResponse(res);
    renderTodayData(data, scope);
  } catch (error) {
    if (na) na.textContent = "";
    if (stats) stats.textContent = "";
    if (recent) recent.replaceChildren();
    if (errorEl) {
      errorEl.textContent = formatDailyTrainingError(error);
      errorEl.classList.remove("hidden");
    }
    retryEl?.classList.remove("hidden");
    todayCard?.setAttribute("aria-busy", "false");
  } finally {
    todayLoading = false;
  }
}

function isPremiumLimitDetails(details) {
  return (
    details &&
    typeof details === "object" &&
    PREMIUM_LIMIT_FEATURES.has(details.feature) &&
    Number.isFinite(Number(details.dailyLimit)) &&
    Number(details.remainingToday) <= 0
  );
}

function isPremiumLimitError(error) {
  return error?.status === 403 && isPremiumLimitDetails(error.details);
}

function recordPilotTelemetry(eventType, context = {}, semanticKey = eventType) {
  if (isPlatformUser !== false) return;
  const tokens = getStoredTokens();
  if (!tokens.accessToken || !tokens.tenantId) return;
  let clientEventId;
  try {
    clientEventId = `pilot-${semanticKey}-${crypto.randomUUID()}`;
  } catch {
    clientEventId = `pilot-${semanticKey}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
  const payload = { eventType, clientEventId };
  if (typeof context.sessionId === "string" && context.sessionId.trim())
    payload.sessionId = context.sessionId;
  if (typeof context.questionVersionId === "string" && context.questionVersionId.trim())
    payload.questionVersionId = context.questionVersionId;
  void fetch("/student/pilot/events", {
    method: "POST",
    headers: authHeaders(tokens.accessToken, tokens.tenantId),
    body: JSON.stringify(payload),
  }).catch(() => {
    // Telemetry is best effort and never blocks access or learning.
  });
}

function recordPremiumTelemetry(eventType) {
  recordPilotTelemetry(eventType, {}, "premium-" + eventType);
}

let pilotReportMode = "feedback";

const PILOT_FEEDBACK_CATEGORIES = [
  ["GENERAL_SATISFACTION", "Genel deneyim"],
  ["CONTENT_CLARITY", "Ders anlatımı"],
  ["QUESTION_CLARITY", "Soru açıklığı"],
  ["DIFFICULTY", "Zorluk seviyesi"],
];

const PILOT_BUG_CATEGORIES = [
  ["BUG", "Beklenmeyen davranış"],
  ["CONTENT_ISSUE", "İçerik sorunu"],
  ["WRONG_ANSWER", "Cevap değerlendirmesi"],
  ["UNCLEAR_QUESTION", "Anlaşılmayan soru"],
  ["TECHNICAL_ERROR", "Teknik sorun"],
];

function pilotReportContext() {
  const context = {};
  if (typeof exerciseSession?.id === "string" && exerciseSession.id.trim())
    context.sessionId = exerciseSession.id;
  const questionVersionId = $("exercise-current-question")?.dataset.questionVersionId;
  if (typeof questionVersionId === "string" && questionVersionId.trim())
    context.questionVersionId = questionVersionId;
  return context;
}

function closePilotReport() {
  const dialog = $("pilot-report-dialog");
  if (dialog?.open && typeof dialog.close === "function") dialog.close();
  else dialog?.classList.add("hidden");
}

function openPilotReport(mode) {
  pilotReportMode = mode === "bug" ? "bug" : "feedback";
  const isBug = pilotReportMode === "bug";
  const dialog = $("pilot-report-dialog");
  const category = $("pilot-report-category");
  const ratingWrap = $("pilot-report-rating-wrap");
  const title = $("pilot-report-title");
  const lead = $("pilot-report-lead");
  const messageLabel = $("pilot-report-message-label");
  const message = $("pilot-report-message");
  const error = $("pilot-report-error");
  if (!dialog || !category) return;
  const categories = isBug ? PILOT_BUG_CATEGORIES : PILOT_FEEDBACK_CATEGORIES;
  category.innerHTML = categories
    .map(([value, label]) => `<option value="${value}">${label}</option>`)
    .join("");
  if (title) title.textContent = isBug ? "Bir sorun bildir" : "Geri bildirim gönder";
  if (lead)
    lead.textContent = isBug
      ? "Kısa bir not yeterli. Şifre, token veya özel bilgilerini yazma."
      : "Deneyimini birkaç kelimeyle paylaşabilirsin. Şifre, token veya özel bilgilerini yazma.";
  if (messageLabel) messageLabel.textContent = isBug ? "Sorun neydi?" : "Mesajın";
  if (message) {
    message.value = "";
    message.placeholder = isBug
      ? "Ne olduğunu ve mümkünse hangi adımda olduğunu anlat…"
      : "Ne olduğunu veya neyi daha iyi yapmak istediğini anlat…";
  }
  if (ratingWrap) ratingWrap.classList.toggle("hidden", isBug);
  if (error) {
    error.textContent = "";
    error.classList.add("hidden");
  }
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.classList.remove("hidden");
  message?.focus();
}

async function submitPilotReport(event) {
  event.preventDefault();
  const submit = $("pilot-report-submit");
  const error = $("pilot-report-error");
  const status = $("pilot-support-status");
  const message = $("pilot-report-message")?.value.trim();
  if (!message) return;
  if (submit) {
    submit.disabled = true;
    submit.setAttribute("aria-busy", "true");
    submit.textContent = "Gönderiliyor…";
  }
  if (error) error.classList.add("hidden");
  const category = $("pilot-report-category")?.value;
  const context = pilotReportContext();
  const tokens = getStoredTokens();
  try {
    const isBug = pilotReportMode === "bug";
    const body = isBug
      ? {
          clientBugId: `pilot-bug-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          category,
          description: message.slice(0, 2000),
          ...context,
        }
      : {
          clientFeedbackId: `pilot-feedback-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          category,
          rating: Number($("pilot-report-rating")?.value) || undefined,
          message: message.slice(0, 1000),
          ...context,
        };
    const endpoint = isBug ? "/student/pilot/bug-reports" : "/student/pilot/feedback";
    await parseResponse(
      await fetch(endpoint, {
        method: "POST",
        headers: { ...authHeaders(tokens.accessToken, tokens.tenantId), ...csrfHeaders() },
        body: JSON.stringify(body),
      }),
    );
    closePilotReport();
    if (status) status.textContent = "Mesajın pilot ekibine iletildi.";
  } catch {
    if (error) {
      error.textContent = "Mesaj gönderilemedi. Biraz sonra tekrar dene.";
      error.classList.remove("hidden");
    }
  } finally {
    if (submit) {
      submit.disabled = false;
      submit.removeAttribute("aria-busy");
      submit.textContent = "Gönder";
    }
  }
}

function setupPilotExperienceEvents() {
  $("pilot-support-open")?.addEventListener("click", () => openPilotReport("feedback"));
  $("pilot-bug-open")?.addEventListener("click", () => openPilotReport("bug"));
  $("pilot-report-close")?.addEventListener("click", closePilotReport);
  $("pilot-report-cancel")?.addEventListener("click", closePilotReport);
  $("pilot-report-dialog")?.addEventListener("click", (event) => {
    if (event.target === event.currentTarget) closePilotReport();
  });
  $("pilot-report-form")?.addEventListener("submit", submitPilotReport);
}

function premiumFeatureLabel(feature) {
  return feature === "PRACTICE_QUESTION" ? "soru" : "alıştırma";
}

function formatPremiumResetAt(value) {
  if (!value) return "Bir sonraki günlük sıfırlama zamanı hesaplanamadı.";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Bir sonraki günlük sıfırlama zamanı hesaplanamadı.";
  return `Hakkın ${date.toLocaleString("tr-TR", { day: "2-digit", month: "long", hour: "2-digit", minute: "2-digit" })} civarında yenilenir.`;
}

function showPremiumPaywall(details, message) {
  if (!isPremiumLimitDetails(details)) return false;
  const feature = details.feature;
  const featureSnapshot = latestEntitlements?.features?.[feature] || {};
  const dailyLimit = Number(details.dailyLimit ?? featureSnapshot.dailyLimit);
  const usedToday = Number(details.usedToday ?? featureSnapshot.usedToday ?? dailyLimit);
  const reset = details.resetAt || featureSnapshot.resetAt;
  const dialog = $("premium-paywall-dialog");
  if (!dialog) return false;

  $("premium-paywall-reason").textContent =
    message || `Günlük ücretsiz ${premiumFeatureLabel(feature)} hakkın doldu.`;
  $("premium-paywall-usage").textContent =
    `Bugün ${usedToday}/${dailyLimit} ${premiumFeatureLabel(feature)} kullandın.`;
  $("premium-paywall-reset").textContent = formatPremiumResetAt(reset);
  $("premium-paywall-benefit").textContent =
    "Ücretli Paket ile alıştırma ve soru kullanımını günlük limit olmadan sürdürebilirsin.";
  recordPremiumTelemetry("LIMIT_REACHED");
  recordPremiumTelemetry("PAYWALL_VIEWED");
  if (!dialog.open && typeof dialog.showModal === "function") dialog.showModal();
  else dialog.classList.remove("hidden");
  return true;
}

function entitlementUxState(data) {
  if (data?.plan?.code === "PLAN_PREMIUM") return PREMIUM_UX_STATES.PREMIUM_ACTIVE;
  const limited = [data?.features?.PRACTICE, data?.features?.PRACTICE_QUESTION];
  if (limited.some((item) => Number(item?.remainingToday) === 0))
    return PREMIUM_UX_STATES.FREE_LIMIT_REACHED;
  if (limited.some((item) => Number(item?.remainingToday) === 1))
    return PREMIUM_UX_STATES.FREE_LIMIT_WARNING;
  return PREMIUM_UX_STATES.FREE_ACTIVE;
}

function entitlementUxLabel(state) {
  return (
    {
      [PREMIUM_UX_STATES.FREE_ACTIVE]: "Ücretsiz Paket",
      [PREMIUM_UX_STATES.FREE_LIMIT_WARNING]: "Son günlük hak",
      [PREMIUM_UX_STATES.FREE_LIMIT_REACHED]: "Günlük hak doldu",
      [PREMIUM_UX_STATES.PREMIUM_ACTIVE]: "Ücretli Paket aktif",
    }[state] || "Paket durumu"
  );
}

async function loadEntitlements() {
  const card = $("entitlement-card");
  const usage = $("entitlement-usage");
  const error = $("entitlement-error");
  if (!card || !usage) return;
  const scope = insightScope();
  try {
    const tokens = getStoredTokens();
    const res = await fetch("/account/entitlements", {
      headers: authHeaders(tokens.accessToken, tokens.tenantId),
    });
    const data = await parseResponse(res);
    if (scope !== insightScope()) return;
    latestEntitlements = data;
    const plan = data.plan || {};
    const tenant = data.tenant || {};
    const practice = data.features?.PRACTICE || {};
    const questions = data.features?.PRACTICE_QUESTION || {};
    const uxState = entitlementUxState(data);
    $("entitlement-title").textContent = planLabel(plan.code) || "Ücretsiz Paket";
    $("entitlement-scope").textContent =
      `${tenant.type === "ORGANIZATION" ? "Kurum alanı" : "Kişisel alan"}${plan.sourceLabel ? ` · ${plan.sourceLabel}` : ""}`;
    $("entitlement-plan-badge").textContent = plan.active ? "Aktif" : "Pasif";
    $("entitlement-state").textContent = entitlementUxLabel(uxState);
    card.dataset.uxState = uxState;
    const usageValue = (item) =>
      item.dailyLimit === null || item.dailyLimit === undefined
        ? "Sınırsız"
        : `${item.usedToday ?? 0}/${item.dailyLimit} kullanıldı · ${item.remainingToday ?? 0} kaldı`;
    usage.innerHTML =
      '<div class="entitlement-usage-row"><span>Günlük alıştırma</span><strong>' +
      escapeHtml(usageValue(practice)) +
      '</strong></div><div class="entitlement-usage-row"><span>Günlük soru</span><strong>' +
      escapeHtml(usageValue(questions)) +
      "</strong></div>";
    $("entitlement-premium-note").textContent = !isPersonalBillingUser
      ? "Paket ve kullanım kapsamı kurum tarafından yönetiliyor."
      : plan.code === "PLAN_PREMIUM"
        ? "Ücretli Paket etkin. Alıştırma ve soru kullanımı günlük sınır olmadan devam eder."
        : uxState === PREMIUM_UX_STATES.FREE_LIMIT_REACHED
          ? "Günlük ücretsiz hakkın doldu. Ücretli Paket hakkında bilgi alabilirsin."
          : "Ücretsiz pakette günde 3 alıştırma ve 20 soru hakkı bulunur.";
    const cta = $("entitlement-premium-cta");
    cta.textContent = data.premium?.ctaLabel || "Ücretli Paket hakkında bilgi";
    cta.disabled = false;
    cta.classList.toggle("hidden", !isPersonalBillingUser);
    error?.classList.add("hidden");
    card.classList.remove("hidden");
  } catch (err) {
    if (error) {
      error.textContent = err.message || "Paket bilgisi yüklenemedi";
      error.classList.remove("hidden");
    }
    card.classList.remove("hidden");
  }
}

async function loadBillingCatalog() {
  const start = $("premium-checkout-start");
  const note = $("billing-sandbox-note");
  if (!start || !note) return;
  try {
    const tokens = getStoredTokens();
    const res = await fetch("/billing/catalog", {
      headers: authHeaders(tokens.accessToken, tokens.tenantId),
    });
    const data = await parseResponse(res);
    const monthly = data?.plans?.find((plan) => plan.billingPeriod === "MONTHLY");
    start.disabled = !(data?.checkoutEnabled && monthly?.configured);
    note.textContent = data?.checkoutEnabled
      ? "Bu ekran yalnızca iyzico deneme ortamı içindir. Tutar, kart bilgisi ve Ücretli Paket kararı ödeme sağlayıcısı doğrulaması olmadan burada tutulmaz."
      : "iyzico deneme ortamı yapılandırması tamamlanmadı; gerçek ödeme başlatılmayacak.";
  } catch (error) {
    start.disabled = true;
    note.textContent = error?.message || "Deneme ödeme durumu alınamadı.";
  }
}

async function loadBillingSubscription() {
  const cancel = $("premium-subscription-cancel");
  if (!cancel) return;
  const status = $("billing-sandbox-status");
  try {
    const tokens = getStoredTokens();
    const res = await fetch("/billing/subscription", {
      headers: authHeaders(tokens.accessToken, tokens.tenantId),
    });
    const data = await parseResponse(res);
    latestBillingSubscription = data;
    const labels = {
      PENDING: "Ödeme bekleniyor",
      TRIAL: "Deneme durumu beklemede",
      ACTIVE: "Ücretli Paket aktif",
      PAST_DUE: "Ödeme başarısız",
      CANCELED: "Abonelik iptal edildi",
      EXPIRED: "Ücretli Paket sona erdi",
    };
    if (status) {
      status.textContent = data?.status
        ? labels[data.status] || "Abonelik durumu doğrulanamadı"
        : "Henüz bir sandbox aboneliği yok.";
    }
    cancel.classList.toggle(
      "hidden",
      !data || !["PENDING", "TRIAL", "ACTIVE", "PAST_DUE"].includes(data.status),
    );
  } catch {
    latestBillingSubscription = null;
    cancel.classList.add("hidden");
  }
}

function resolveBillingAccountState(subscription, entitlements) {
  if (!subscription) {
    return entitlements?.plan?.code === "PLAN_PREMIUM"
      ? BILLING_ACCOUNT_STATES.PREMIUM_ACTIVE
      : BILLING_ACCOUNT_STATES.FREE;
  }
  if (subscription.status === "ACTIVE") {
    if (subscription.cancelRequestedAt && !subscription.canceledAt)
      return BILLING_ACCOUNT_STATES.PREMIUM_CANCELING;
    return entitlements?.plan?.code === "PLAN_PREMIUM"
      ? BILLING_ACCOUNT_STATES.PREMIUM_ACTIVE
      : BILLING_ACCOUNT_STATES.PREMIUM_PENDING;
  }
  if (["PENDING", "TRIAL", "PAST_DUE"].includes(subscription.status))
    return BILLING_ACCOUNT_STATES.PREMIUM_PENDING;
  if (subscription.status === "CANCELED") return BILLING_ACCOUNT_STATES.PREMIUM_CANCELED;
  if (subscription.status === "EXPIRED") return BILLING_ACCOUNT_STATES.PREMIUM_EXPIRED;
  // Unknown provider states must remain unknown in the UI; they are not
  // silently converted to a supported state.
  return null;
}

function formatBillingDate(value, withTime = false) {
  if (!value) return "Belirtilmemiş";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Belirtilmemiş";
  return date.toLocaleString("tr-TR", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

function formatBillingPeriod(period) {
  return { MONTHLY: "Aylık", YEARLY: "Yıllık" }[period] || "Belirtilmemiş";
}

function formatBillingAmount(amountMinor, currency) {
  if (!Number.isFinite(Number(amountMinor)) || !currency) return "Tutar belirtilmemiş";
  try {
    return new Intl.NumberFormat("tr-TR", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
    }).format(Number(amountMinor) / 100);
  } catch {
    return `${Number(amountMinor) / 100} ${currency}`;
  }
}

function billingPaymentStatusLabel(status) {
  return (
    {
      PENDING: "Beklemede",
      SUCCEEDED: "Başarılı",
      FAILED: "Başarısız",
      REFUNDED: "İade edildi",
    }[status] || "Durum doğrulanamadı"
  );
}

function billingFreeUsageSummary(entitlements) {
  const features = entitlements?.features || {};
  const usage = (feature, label) => {
    const item = features[feature] || {};
    if (item.dailyLimit === null || item.dailyLimit === undefined) return `${label}: Sınırsız`;
    return `${label}: ${item.usedToday ?? 0}/${item.dailyLimit} kullanıldı`;
  };
  return `${usage("PRACTICE", "Alıştırma")} · ${usage("PRACTICE_QUESTION", "Soru")}`;
}

function renderBillingPaymentHistory(data) {
  const container = $("billing-payment-history");
  if (!container) return;
  container.replaceChildren();
  const payments = Array.isArray(data?.payments) ? data.payments : [];
  if (!payments.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "Henüz doğrulanmış ödeme kaydı yok.";
    container.appendChild(empty);
    return;
  }
  const table = document.createElement("table");
  table.className = "data-table billing-payment-table";
  const headers = ["Tarih", "Tutar", "Durum"];
  const thead = document.createElement("thead");
  const headerRow = document.createElement("tr");
  headers.forEach((label) => {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    headerRow.appendChild(cell);
  });
  thead.appendChild(headerRow);
  const tbody = document.createElement("tbody");
  payments.forEach((payment) => {
    const row = document.createElement("tr");
    const date = document.createElement("td");
    date.textContent = formatBillingDate(payment.paymentDate, true);
    const amount = document.createElement("td");
    amount.textContent = formatBillingAmount(payment.amountMinor, payment.currency);
    const status = document.createElement("td");
    status.textContent = billingPaymentStatusLabel(payment.status);
    row.append(date, amount, status);
    tbody.appendChild(row);
  });
  table.append(thead, tbody);
  container.appendChild(table);
}

function renderBillingAccount({ entitlements, catalog, subscription, paymentHistory }) {
  $("billing-account-title").textContent = "Ücretli Paket aboneliğini yönet";
  $("billing-account-description").textContent =
    "Bu alan yalnızca kişisel hesabındaki doğrulanmış abonelik ve ödeme kayıtlarını gösterir.";
  $("billing-account-scope-title").textContent = "Kişisel alan";
  $("billing-account-organization-details")?.classList.add("hidden");
  $("billing-account-personal-grid")?.classList.remove("hidden");
  $("billing-account-free-benefits")?.classList.remove("hidden");
  $("billing-account-personal-history")?.classList.remove("hidden");
  $("billing-account-personal-invoice")?.classList.remove("hidden");
  $("billing-account-back").textContent = "Ücretli Paket bilgisine dön";
  const state = resolveBillingAccountState(subscription, entitlements);
  const supportedState = state && BILLING_ACCOUNT_STATE_LABELS[state];
  const plan = entitlements?.plan || {};
  const checkout = $("billing-account-checkout-start");
  const cancel = $("billing-account-cancel");
  const freeBenefits = $("billing-account-free-benefits");
  const monthly = catalog?.plans?.find((item) => item.billingPeriod === "MONTHLY");
  const checkoutEnabled = Boolean(catalog?.checkoutEnabled && monthly?.configured);
  const stateLabel = $("billing-account-state");
  const summary = $("billing-account-summary");
  const management = $("billing-account-management");
  const period = $("billing-account-period");
  const renewal = $("billing-account-renewal");
  const cancellation = $("billing-account-cancellation");
  const scopeNote = $("billing-account-scope-note");

  latestBillingAccount = { entitlements, catalog, subscription, paymentHistory, state };
  scopeNote.textContent =
    entitlements?.tenant?.type === "INDIVIDUAL"
      ? "Kurum abonelikleri bu ekranın kapsamı dışındadır."
      : "Ödeme yönetimi yalnızca kişisel alanda kullanılabilir; kurum verisi bu ekranda gösterilmez.";
  $("billing-account-plan-title").textContent =
    plan.code === "PLAN_PREMIUM" && plan.active ? planLabel(plan.code) : planLabel("PLAN_FREE");
  stateLabel.textContent = supportedState || "Abonelik durumu doğrulanamadı";
  stateLabel.dataset.state = state || "UNKNOWN";

  if (state === BILLING_ACCOUNT_STATES.FREE) {
    summary.textContent = `${billingFreeUsageSummary(entitlements)}. Ücretli Paket avantajlarını inceleyebilirsin.`;
  } else if (state === BILLING_ACCOUNT_STATES.PREMIUM_ACTIVE) {
    summary.textContent = "Ücretli Paket avantajları doğrulanmış paket haklarıyla aktif.";
  } else if (state === BILLING_ACCOUNT_STATES.PREMIUM_PENDING) {
    summary.textContent =
      "Ödeme sağlayıcısı doğrulaması bekleniyor. Doğrulama tamamlanana kadar Ücretli Paket hakları açılmaz.";
  } else if (state === BILLING_ACCOUNT_STATES.PREMIUM_CANCELING) {
    summary.textContent = "İptal isteği ödeme sağlayıcısı sözleşmesine göre işleniyor.";
  } else if (state === BILLING_ACCOUNT_STATES.PREMIUM_CANCELED) {
    summary.textContent =
      "Abonelik iptal edildi. Yeni Ücretli Paket için yeni ödeme başlatabilirsin.";
  } else if (state === BILLING_ACCOUNT_STATES.PREMIUM_EXPIRED) {
    summary.textContent =
      "Ücretli Paket aboneliği sona erdi. Yeni paket için yeni ödeme başlatabilirsin.";
  } else {
    summary.textContent =
      "Ödeme sağlayıcısı durumu doğrulanamadığı için yönetim işlemleri gösterilmiyor.";
  }

  period.textContent = subscription
    ? formatBillingPeriod(subscription.billingPeriod)
    : "Belirtilmemiş";
  renewal.textContent = subscription?.currentPeriodEnd
    ? formatBillingDate(subscription.currentPeriodEnd)
    : "Belirtilmemiş";
  cancellation.textContent = subscription?.canceledAt
    ? `İptal edildi · ${formatBillingDate(subscription.canceledAt)}`
    : subscription?.cancelRequestedAt
      ? `İptal istendi · ${formatBillingDate(subscription.cancelRequestedAt)}`
      : "Yok";

  const checkoutState = [
    BILLING_ACCOUNT_STATES.FREE,
    BILLING_ACCOUNT_STATES.PREMIUM_CANCELED,
    BILLING_ACCOUNT_STATES.PREMIUM_EXPIRED,
  ].includes(state);
  checkout.classList.toggle("hidden", !checkoutState);
  checkout.disabled = !checkoutEnabled;
  checkout.textContent =
    state === BILLING_ACCOUNT_STATES.PREMIUM_CANCELED ||
    state === BILLING_ACCOUNT_STATES.PREMIUM_EXPIRED
      ? "Yeni Ücretli Paket aboneliği başlat"
      : "Ücretli Pakete geç";

  const cancelState = ["PENDING", "TRIAL", "ACTIVE", "PAST_DUE"].includes(subscription?.status);
  const canCancel = Boolean(cancelState && subscription?.providerSubscriptionId);
  cancel.classList.toggle(
    "hidden",
    !canCancel || state === BILLING_ACCOUNT_STATES.PREMIUM_CANCELING,
  );
  cancel.disabled = false;
  freeBenefits.classList.toggle("hidden", state !== BILLING_ACCOUNT_STATES.FREE);

  if (!supportedState) {
    management.textContent = "Abonelik durumu doğrulanamadığı için işlem düğmeleri kapatıldı.";
  } else if (state === BILLING_ACCOUNT_STATES.FREE) {
    management.textContent = checkoutEnabled
      ? "Ücretli Pakete geçiş yeni bir ödeme akışı başlatır. Haklar yalnızca doğrulanmış bildirim sonrası açılır."
      : "iyzico deneme ortamı yapılandırması tamamlanmadı; gerçek ödeme başlatılmayacak.";
  } else if (state === BILLING_ACCOUNT_STATES.PREMIUM_PENDING) {
    management.textContent = canCancel
      ? "Ödeme sağlayıcısı doğrulaması bekleniyor. İstersen bekleyen abonelik işlemini iptal edebilirsin."
      : "Ödeme sağlayıcısı abonelik kimliği doğrulanmadığı için iptal düğmesi gösterilmiyor.";
  } else if (state === BILLING_ACCOUNT_STATES.PREMIUM_ACTIVE) {
    management.textContent = canCancel
      ? "Aboneliği iptal etmek için düğmeye bas. İptal isteği ödeme sağlayıcısı katmanı üzerinden gönderilir."
      : "Ödeme sağlayıcısı abonelik kimliği doğrulanmadığı için iptal işlemi kullanılamıyor.";
  } else if (state === BILLING_ACCOUNT_STATES.PREMIUM_CANCELING) {
    management.textContent =
      "İptal isteği işleniyor. Geçerli dönem sonu ödeme sağlayıcısı tarafından bildirilmedikçe varsayım yapılmaz.";
  } else {
    management.textContent =
      "Eski abonelik yeniden aktif yapılmaz. Ücretli Paket almak için yeni ödeme başlatılır.";
  }
  renderBillingPaymentHistory(paymentHistory);
}

function renderOrganizationBillingAccount(data) {
  const plan = data?.plan ?? data?.entitlements?.plan ?? {};
  const isPremium = plan.code === "PLAN_PREMIUM" && plan.active;
  const organization = data?.organization ?? {};
  const management = data?.management?.message ?? "Kurum planı yönetim durumu doğrulanamadı.";

  $("billing-account-title").textContent = "Kurum Hesabı ve Ödeme";
  $("billing-account-description").textContent =
    "Kurumunuzun paketi ve kullanım hakları burada gösterilir; kişisel abonelik bilgileri bu alana dahil değildir.";
  $("billing-account-scope-title").textContent = "Kurum alanı";
  $("billing-account-scope-note").textContent =
    "Paket kaynağı kurum kullanım haklarıdır ve bu kurumun bağlı kullanıcılarına uygulanır.";
  $("billing-account-back").textContent = "Kurum paneline dön";
  $("billing-account-organization-details")?.classList.remove("hidden");
  $("billing-account-personal-grid")?.classList.add("hidden");
  $("billing-account-free-benefits")?.classList.add("hidden");
  $("billing-account-personal-history")?.classList.add("hidden");
  $("billing-account-personal-invoice")?.classList.add("hidden");
  $("billing-organization-name").textContent = organization.name || "—";
  $("billing-organization-status").textContent = isPremium ? "Ücretli Paket" : "Ücretsiz Paket";
  $("billing-organization-plan").value = plan.code || "PLAN_FREE";
  $("billing-organization-effective").textContent = plan.effectiveAt
    ? formatBillingDate(plan.effectiveAt)
    : "Belirtilmemiş";
  $("billing-organization-expiry").textContent = plan.expiresAt
    ? formatBillingDate(plan.expiresAt)
    : "Süresiz";
  $("billing-organization-source").textContent = plan.sourceLabel || "Kurum tarafından yönetiliyor";
  $("billing-organization-management").textContent = management;
  latestBillingAccount = {
    entitlements: data?.entitlements ?? null,
    catalog: null,
    subscription: null,
    paymentHistory: { payments: [] },
    state: isPremium ? BILLING_ACCOUNT_STATES.PREMIUM_ACTIVE : BILLING_ACCOUNT_STATES.FREE,
  };
}

async function updateOrganizationPlan() {
  const button = $("billing-organization-plan-save");
  const select = $("billing-organization-plan");
  const status = $("billing-organization-management");
  if (!button || !select || !status) return;
  setAsyncButtonState(button, true, "Kaydediliyor…");
  status.textContent = "Kurum paketi kaydediliyor…";
  try {
    const tokens = getStoredTokens();
    const result = await parseResponse(
      await fetch("/billing/organization/plan", {
        method: "PATCH",
        headers: {
          ...authHeaders(tokens.accessToken, tokens.tenantId),
          ...csrfHeaders(),
        },
        body: JSON.stringify({ plan: select.value }),
      }),
    );
    latestEntitlements = result.entitlements;
    renderOrganizationBillingAccount(result);
    status.textContent = "Kurum paketi güncellendi.";
  } catch (error) {
    status.textContent = error?.message || "Kurum paketi güncellenemedi.";
  } finally {
    setAsyncButtonState(button, false, "Kaydediliyor…");
  }
}

async function loadBillingAccount() {
  const page = $("page-billing-account");
  if (!page) return;
  const error = $("billing-account-error");
  const request = ++billingAccountRequest;
  const scope = insightScope();
  error?.classList.add("hidden");
  try {
    const tokens = getStoredTokens();
    const headers = authHeaders(tokens.accessToken, tokens.tenantId);
    if (isOrganizationAdminUser) {
      const organizationAccount = await fetch("/billing/organization", { headers }).then(
        parseResponse,
      );
      if (request !== billingAccountRequest || scope !== insightScope()) return;
      latestEntitlements = organizationAccount.entitlements;
      renderOrganizationBillingAccount(organizationAccount);
      return;
    }
    const [entitlements, catalog, subscription, paymentHistory] = await Promise.all([
      fetch("/account/entitlements", { headers }).then(parseResponse),
      fetch("/billing/catalog", { headers }).then(parseResponse),
      fetch("/billing/subscription", { headers }).then(parseResponse),
      fetch("/billing/payments", { headers }).then(parseResponse),
    ]);
    if (request !== billingAccountRequest || scope !== insightScope()) return;
    latestEntitlements = entitlements;
    latestBillingSubscription = subscription;
    renderBillingAccount({ entitlements, catalog, subscription, paymentHistory });
  } catch (err) {
    if (request !== billingAccountRequest) return;
    $("billing-account-checkout-start")?.setAttribute("disabled", "true");
    $("billing-account-cancel")?.classList.add("hidden");
    if (error) {
      error.textContent =
        err?.status === 403
          ? "Bu hesap için ödeme yönetimi yetkisi bulunmuyor."
          : err?.message || "Ödeme bilgileri yüklenemedi.";
      error.classList.remove("hidden");
    }
    renderBillingPaymentHistory({ payments: [] });
  }
}

function renderIyzicoCheckout(content) {
  const container = $("iyzico-checkout-form");
  if (!container || typeof content !== "string" || content.length > 200000) return false;
  const template = document.createElement("template");
  template.innerHTML = content;
  const scripts = [...template.content.querySelectorAll("script")];
  if (!scripts.length) return false;
  container.replaceChildren();
  for (const source of scripts) {
    const script = document.createElement("script");
    for (const attribute of source.attributes) script.setAttribute(attribute.name, attribute.value);
    script.textContent = source.textContent || "";
    container.appendChild(script);
  }
  return true;
}

async function startPremiumSandboxCheckout(options = {}) {
  const start = options.start || $("premium-checkout-start");
  const status = options.status || $("billing-sandbox-status");
  const feedback = options.feedback || status;
  if (!start || !status) return;
  const tokens = getStoredTokens();
  if (!tokens.accessToken || !tokens.tenantId) return;
  let idempotencyKey;
  try {
    idempotencyKey = crypto.randomUUID();
  } catch {
    idempotencyKey = `billing-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
  setAsyncButtonState(start, true, "Ödeme hazırlanıyor…");
  try {
    const res = await fetch("/billing/checkout", {
      method: "POST",
      headers: {
        ...authHeaders(tokens.accessToken, tokens.tenantId),
        ...csrfHeaders(),
        "idempotency-key": idempotencyKey,
      },
      body: JSON.stringify({ billingPeriod: "MONTHLY" }),
    });
    const data = await parseResponse(res);
    const checkoutMessage =
      "Deneme ödeme akışı hazırlandı. Ücretli Paket, doğrulanmış bildirim gelene kadar açılmaz.";
    feedback.textContent = checkoutMessage;
    const rendered = data.redirectUrl ? false : renderIyzicoCheckout(data.checkoutFormContent);
    if (data.redirectUrl) window.location.assign(data.redirectUrl);
    else if (!rendered) feedback.textContent = "Deneme ödeme içeriği alınamadı.";
    if (options.account) {
      await loadBillingAccount();
      if (!data.redirectUrl && rendered) feedback.textContent = checkoutMessage;
    }
    setAsyncButtonState(start, false, "Ödeme hazırlanıyor…");
    start.disabled = true;
  } catch (error) {
    feedback.textContent = error?.message || "Deneme ödeme akışı başlatılamadı.";
    setAsyncButtonState(start, false, "Ödeme hazırlanıyor…");
  }
}

function openBillingCancellationDialog() {
  const subscription = latestBillingAccount?.subscription || latestBillingSubscription;
  const dialog = $("billing-cancel-dialog");
  if (!subscription || !dialog) return;
  $("billing-cancel-impact").textContent =
    "Mevcut ödeme sözleşmesine anında iptal isteği gönderilir. İptal sonrasında paket hakları devam etmeyebilir.";
  $("billing-cancel-period").textContent = subscription.currentPeriodEnd
    ? `Bilinen dönem sonu: ${formatBillingDate(subscription.currentPeriodEnd)}. İptalin bu tarihe kadar sürüp sürmeyeceği bu kontratta garanti edilmez.`
    : "Geçerli dönem sonu backend tarafından bildirilmedi; hak kaybı zamanı için varsayım yapılmayacaktır.";
  $("billing-cancel-result").textContent = "";
  $("billing-cancel-result").setAttribute("role", "status");
  billingCancelTrigger = document.activeElement;
  if (!dialog.open && typeof dialog.showModal === "function") dialog.showModal();
  else dialog.classList.remove("hidden");
  $("billing-cancel-confirm")?.focus();
}

function closeBillingCancellationDialog() {
  const dialog = $("billing-cancel-dialog");
  if (dialog?.open) dialog.close();
  else dialog?.classList.add("hidden");
  if (billingCancelTrigger?.isConnected && typeof billingCancelTrigger.focus === "function")
    billingCancelTrigger.focus({ preventScroll: true });
  billingCancelTrigger = null;
}

async function submitBillingCancellation() {
  const confirm = $("billing-cancel-confirm");
  const result = $("billing-cancel-result");
  const legacyStatus = $("billing-sandbox-status");
  if (!confirm || !result) return;
  confirm.disabled = true;
  try {
    const tokens = getStoredTokens();
    const res = await fetch("/billing/subscription/cancel", {
      method: "POST",
      headers: {
        ...authHeaders(tokens.accessToken, tokens.tenantId),
        ...csrfHeaders(),
      },
      body: JSON.stringify({}),
    });
    const data = await parseResponse(res);
    const message = data?.canceled
      ? "Abonelik iptal edildi. Paket hakları ödeme sağlayıcısı sonucu doğrultusunda güncellendi."
      : "Bu abonelik için iptal isteği daha önce işlendi.";
    result.textContent = message;
    if (legacyStatus) legacyStatus.textContent = message;
    closeBillingCancellationDialog();
    await Promise.all([loadBillingAccount(), loadBillingSubscription(), loadEntitlements()]);
  } catch (error) {
    result.textContent = error?.message || "Abonelik iptal edilemedi.";
    result.setAttribute("role", "alert");
    confirm.disabled = false;
  }
}

function renderReviewCard(review) {
  const card = $("review-card");
  const status = $("review-card-status");
  const items = $("review-items");
  if (!card || !status || !items) return;

  const showShortage =
    review && !review.available && (review.blocked?.insufficientVariation ?? 0) > 0;
  if (!review || (!review.available && !showShortage)) {
    card.classList.add("hidden");
    items.replaceChildren();
    return;
  }

  card.classList.remove("hidden");
  if (showShortage) {
    status.textContent =
      "Tekrar için farklı bir yayınlanmış içerik henüz hazır değil. Yeni içerik geldiğinde burada görünecek.";
    items.innerHTML =
      '<p class="muted review-empty">Aynı soru setini tekrar tekrar göstermiyoruz.</p>';
    return;
  }

  status.textContent = "Bunu daha önce çalıştın. Bir kez daha deneyelim.";
  items.innerHTML = review.items
    .slice(0, 3)
    .map(function (item) {
      const priority =
        item.priority === "CRITICAL"
          ? "Öncelikli"
          : item.priority === "HIGH"
            ? "Öncelikli"
            : "Sıradaki tekrar";
      const reason =
        item.reason === "LOW_ACCURACY" || item.reason === "CONSECUTIVE_FAILURE"
          ? "Geliştirmek için seçildi"
          : "Daha iyi pekiştirmek için seçildi";
      return (
        '<article class="review-item">' +
        '<div class="review-item-copy"><strong>' +
        escapeHtml(item.skillName || item.skillCode) +
        '</strong><span class="review-priority">' +
        escapeHtml(priority) +
        '</span><p class="muted">' +
        escapeHtml(item.templateTitle) +
        " · " +
        escapeHtml(reason) +
        '</p></div><button type="button" class="btn btn-primary btn-sm" data-review-start="' +
        escapeHtml(item.templateVersionId) +
        '" data-review-skill="' +
        escapeHtml(item.skillId) +
        '">Tekrar Et</button></article>'
      );
    })
    .join("");

  for (const button of items.querySelectorAll("[data-review-start]")) {
    button.addEventListener("click", async function () {
      button.disabled = true;
      try {
        const response = await authenticatedFetch("/student/review/start", {
          method: "POST",
          body: JSON.stringify({
            templateVersionId: button.getAttribute("data-review-start"),
            skillId: button.getAttribute("data-review-skill"),
            clientSessionId: "review-" + Date.now(),
          }),
        });
        const data = await parseResponse(response);
        exerciseReviewMode = true;
        exerciseRequestedSessionId = data.sessionId;
        navigate("exercise");
      } catch (error) {
        button.disabled = false;
        if (!isPremiumLimitError(error)) alert(error.message);
      }
    });
  }
}

function learningPathStatusLabel(status) {
  return (
    {
      completed: "Tamamlandı",
      active: "Sıradaki adım",
      available: "Henüz açılmadı",
      locked: "Kilitli",
    }[status] || "Öğrenme adımı"
  );
}

function learningPathVisualStatus(status) {
  return status === "available" ? "locked" : status;
}

function learningPathEntriesFromData(data) {
  var groups = Array.isArray(data?.paths) && data.paths.length ? data.paths : data ? [data] : [];
  groups = groups.concat(Array.isArray(data?.upcomingPaths) ? data.upcomingPaths : []);
  groups = groups.concat(Array.isArray(data?.plannedPaths) ? data.plannedPaths : []);
  return groups.flatMap(function (group) {
    var groupNodes = Array.isArray(group?.nodes) ? group.nodes : [];
    return groupNodes.filter(Boolean).map(function (node) {
      return { node: node, area: group.path?.area || "COMMON" };
    });
  });
}

function activeLearningPathNodeFromData(data) {
  return (
    (
      sortGuidedLearningNodes(learningPathEntriesFromData(data)).find(function (entry) {
        return entry.node.status === "active";
      }) || null
    )?.node || null
  );
}

function learningPathStepElement(stepId, button = null) {
  const selected = button?.closest?.(".learning-map-v6-step");
  if (selected) return selected;
  const container = $("learning-path");
  const stepButton = Array.from(container?.querySelectorAll?.(".learning-map-v6-node") || []).find(
    (item) => item.dataset.nodeId === String(stepId),
  );
  return stepButton?.closest?.(".learning-map-v6-step") || null;
}

function captureLearningPathVisualPosition(stepId, button = null) {
  if (!stepId) return null;
  const step = learningPathStepElement(stepId, button);
  const rect = step?.getBoundingClientRect?.();
  if (!rect || !Number.isFinite(rect.top) || rect.height <= 0) return null;
  const viewport = typeof window === "undefined" ? null : window;
  return {
    stepId: String(stepId),
    scope: insightScope(),
    viewportTop: rect.top,
    scrollX: Number(viewport?.scrollX) || 0,
    scrollY: Number(viewport?.scrollY) || 0,
  };
}

function restoreLearningPathVisualPosition(position) {
  if (!position || position.scope !== insightScope()) return false;
  const step = learningPathStepElement(position.stepId);
  const rect = step?.getBoundingClientRect?.();
  if (!rect || !Number.isFinite(rect.top) || rect.height <= 0) return false;
  const delta = rect.top - position.viewportTop;
  if (Math.abs(delta) <= 1) return true;
  const scrollingElement = document.scrollingElement || document.documentElement;
  const root = document.documentElement;
  const previousBehavior = root?.style?.scrollBehavior;
  let scrolled = false;
  try {
    if (root?.style) root.style.scrollBehavior = "auto";
    if (scrollingElement && Number.isFinite(Number(scrollingElement.scrollTop))) {
      scrollingElement.scrollTop = Number(scrollingElement.scrollTop) + delta;
      scrolled = true;
    } else if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
      window.scrollTo(position.scrollX, (Number(window.scrollY) || position.scrollY) + delta);
      scrolled = true;
    }
  } finally {
    if (root?.style) root.style.scrollBehavior = previousBehavior || "";
  }
  return scrolled;
}

const LEARNING_PATH_TIMING_PREFIX = "okupratik:learning-path-transition";
const LEARNING_PATH_TIMING_MARKS = [
  "completion-action-start",
  "completion-request-start",
  "completion-request-end",
  "completion",
  "request-start",
  "request-end",
  "cycle-recovery-start",
  "cycle-reconcile-start",
  "cycle-reconcile-end",
  "cycle-refresh-start",
  "cycle-refresh-end",
  "cycle-recovery-end",
  "path-processing-start",
  "path-processing-end",
  "map-render-start",
  "map-render-end",
  "motion-start",
  "home-render-start",
  "home-render-end",
  "next-start-request-start",
  "next-start-request-end",
];
const LEARNING_PATH_TIMING_MEASURES = [
  "completion-request",
  "completion-action-to-motion",
  "request",
  "cycle-recovery",
  "cycle-reconcile",
  "cycle-refresh",
  "path-processing",
  "map-render",
  "completion-to-motion",
  "secondary-home-render",
  "next-start-request",
];

function markLearningPathTiming(name, timingSequence = learningPathTimingSequence) {
  if (
    !learningPathTimingActive ||
    timingSequence !== learningPathTimingSequence ||
    typeof performance === "undefined" ||
    typeof performance.mark !== "function"
  )
    return;
  try {
    performance.mark(`${LEARNING_PATH_TIMING_PREFIX}:${name}`);
  } catch {
    // Performance instrumentation is optional and must not affect navigation.
  }
}

function measureLearningPathTiming(name, start, end, timingSequence = learningPathTimingSequence) {
  if (
    !learningPathTimingActive ||
    timingSequence !== learningPathTimingSequence ||
    typeof performance === "undefined" ||
    typeof performance.measure !== "function"
  )
    return;
  try {
    performance.measure(
      `${LEARNING_PATH_TIMING_PREFIX}:${name}`,
      `${LEARNING_PATH_TIMING_PREFIX}:${start}`,
      `${LEARNING_PATH_TIMING_PREFIX}:${end}`,
    );
  } catch {
    // Missing browser timing APIs must not affect navigation.
  }
}

function beginLearningPathTiming() {
  const perf = typeof performance === "undefined" ? null : performance;
  learningPathTimingSequence += 1;
  learningPathTimingActive = Boolean(perf?.mark);
  learningPathCompletionTimingMarked = false;
  if (!learningPathTimingActive) return;
  for (const name of LEARNING_PATH_TIMING_MARKS) {
    perf.clearMarks?.(`${LEARNING_PATH_TIMING_PREFIX}:${name}`);
  }
  for (const name of LEARNING_PATH_TIMING_MEASURES)
    perf.clearMeasures?.(`${LEARNING_PATH_TIMING_PREFIX}:${name}`);
  markLearningPathTiming("completion-action-start");
}

function markLearningPathCompletionConfirmed() {
  if (!learningPathTimingActive || learningPathCompletionTimingMarked) return;
  learningPathCompletionTimingMarked = true;
  markLearningPathTiming("completion");
  markLearningPathTiming("completion-request-end");
  measureLearningPathTiming(
    "completion-request",
    "completion-request-start",
    "completion-request-end",
  );
}

function newLearningPathTransitionSessionId() {
  learningPathTransitionSequence += 1;
  const randomId = window.crypto?.randomUUID?.();
  const suffix = randomId || `${Date.now()}-${learningPathTransitionSequence}`;
  return `path-${suffix}`.slice(0, 100);
}

function isLearningPathMapPage() {
  const lessonsPage = $("page-lessons");
  return (
    currentPage === "lessons" &&
    learningPathViewMode === "map" &&
    !lessonsPage?.classList?.contains("is-focused-lesson")
  );
}

function isLearningPathDataContext() {
  return currentPage === "dashboard" || isLearningPathMapPage();
}

function returnToLearningPathAfterStep(node, nextStep = null, replay = false) {
  const visualPosition =
    captureLearningPathVisualPosition(node?.id) ||
    (activeLearningStepVisualPosition?.stepId === String(node?.id) &&
    activeLearningStepVisualPosition.scope === insightScope()
      ? activeLearningStepVisualPosition
      : null);
  learningPathEntryMode = false;
  activeLearningStepNode = null;
  activeLearningStepVisualPosition = null;
  activeLearningStepNavigation = null;
  activeLearningStepNavigationFromStepId = null;
  // Evict in-flight reads, not the identity-scoped presentation snapshot. The
  // refreshed map, never the completion response alone, authorizes continuation.
  insightRequestCache().clear();
  const continuation =
    node?.id && !replay
      ? {
          fromId: node.id,
          nextId: nextStep?.id || null,
          scope: insightScope(),
          clientSessionId: newLearningPathTransitionSessionId(),
          starting: false,
        }
      : null;
  if (continuation) {
    if (!learningPathTimingActive) beginLearningPathTiming();
    continuation.timingSequence = learningPathTimingSequence;
    markLearningPathCompletionConfirmed();
  } else learningPathTimingActive = false;
  setLearningPathTransitionStatus("");
  learningPathViewMode = "map";
  navigate("lessons", {
    learningPathReturnPosition: visualPosition || {
      stepId: String(node.id),
      scope: insightScope(),
      viewportTop: null,
    },
    continuation,
  });
}

async function continueAfterLearningPathMotion(nodes, continuation, settled) {
  if (!continuation || continuation !== learningPathContinuation) return;
  const result = await settled;
  if (
    continuation !== learningPathContinuation ||
    result?.cancelled ||
    !isLearningPathMapPage() ||
    continuation.scope !== insightScope() ||
    document.visibilityState === "hidden"
  )
    return;
  const fromIndex = nodes.findIndex((node) => node.id === continuation.fromId);
  const toIndex = nodes.findIndex((node) => node.status === "active");
  const target = nodes[toIndex];
  if (
    fromIndex < 0 ||
    nodes[fromIndex].status !== "completed" ||
    toIndex <= fromIndex ||
    nodes.slice(fromIndex + 1, toIndex).some((node) => node.status !== "completed") ||
    (continuation.nextId && target?.id !== continuation.nextId) ||
    !(isUsableLearningPathNode(target) || target?.type === "NEXT_LEARNING")
  ) {
    learningPathContinuation = null;
    if (!learningPathTransitionRetryAction) {
      setLearningPathTransitionStatus(
        "İlerlemen kaydedildi. Sıradaki istasyon şu anda erişilebilir değil; ilerlemen korunuyor.",
      );
    }
    return;
  }
  if (continuation.ready || continuation.starting) return;
  continuation.targetNode = target;
  continuation.ready = true;
  learningPathReturnPosition = null;
  clearLearningPathTransitionStatus();
  syncLearningPathView();
}

function startLearningPathNodeFromMap(node, button) {
  if (!node || (currentPage !== "dashboard" && !isLearningPathMapPage())) return;
  const scope = insightScope();
  const continuation = learningPathContinuation?.scope === scope ? learningPathContinuation : null;
  const isContinuationTarget =
    continuation &&
    continuation.targetNode &&
    String(continuation.targetNode.id) === String(node.id);

  // The active node can be tapped while its completion animation is still
  // running. Wait until the fresh server map and motion have both settled.
  if (continuation && node.status === "active" && !continuation.ready) return;
  if (isContinuationTarget) {
    if (
      !continuation.ready ||
      continuation.starting ||
      node.status !== "active" ||
      !(isUsableLearningPathNode(node) || node.type === "NEXT_LEARNING")
    )
      return;
  }

  const requestKey = `${scope}:${node.id}`;
  if (learningPathNodeStartRequests.has(requestKey)) return;
  learningPathNodeStartRequests.add(requestKey);
  if (isContinuationTarget) {
    continuation.starting = true;
    setLearningPathTransitionStatus("İstasyon açılıyor…");
  }
  const start = startLearningPathNode(
    node,
    button,
    isContinuationTarget ? continuation.fromId : null,
    isContinuationTarget ? { continuation } : {},
  );
  void Promise.resolve(start).then(
    () => learningPathNodeStartRequests.delete(requestKey),
    () => learningPathNodeStartRequests.delete(requestKey),
  );
}

function ensureStationTransitionOverlay() {
  const doc = typeof document === "undefined" ? null : document;
  if (!doc || typeof doc.createElement !== "function") return null;
  let overlay =
    typeof doc.getElementById === "function"
      ? doc.getElementById("station-transition-overlay")
      : null;
  if (overlay) return overlay;
  overlay = doc.createElement("div");
  overlay.id = "station-transition-overlay";
  overlay.setAttribute("role", "status");
  overlay.setAttribute("aria-live", "polite");
  overlay.setAttribute("aria-busy", "true");
  overlay.innerHTML =
    '<div class="station-transition-card"><span class="btn-spinner" aria-hidden="true"></span><strong>Sıradaki istasyon hazırlanıyor…</strong></div>';
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    zIndex: "2147483647",
    display: "none",
    alignItems: "center",
    justifyContent: "center",
    background: "#f8fafc",
    color: "#0f172a",
  });
  doc.body?.appendChild?.(overlay);
  return overlay;
}

function showStationTransitionOverlay(page) {
  const overlay = ensureStationTransitionOverlay();
  const revision = ++stationTransitionRevision;
  stationTransitionOwner = { revision, page };
  if (!overlay) return revision;
  overlay.style.display = "flex";
  overlay.setAttribute("aria-busy", "true");
  overlay.dataset.transitionRevision = String(revision);
  return revision;
}

function ownsStationTransition(revision, page = null) {
  return Boolean(
    revision !== null &&
    revision !== undefined &&
    stationTransitionOwner?.revision === revision &&
    (!page || stationTransitionOwner.page === page),
  );
}

function hideStationTransitionOverlay(revision) {
  if (!ownsStationTransition(revision)) return false;
  const doc = typeof document === "undefined" ? null : document;
  const overlay = doc?.getElementById?.("station-transition-overlay");
  if (overlay) {
    overlay.style.display = "none";
    overlay.setAttribute("aria-busy", "false");
    delete overlay.dataset.transitionRevision;
  }
  stationTransitionOwner = null;
  return true;
}

async function startLearningPathNode(
  node,
  button,
  navigationFromStepId = null,
  { continuation = null } = {},
) {
  if (continuation) {
    if (continuation !== learningPathContinuation || continuation.scope !== insightScope()) return;
  } else {
    learningPathContinuation = null;
    learningPathReturnPosition = null;
  }
  const revision = ++learningPathNavigationRevision;
  const scope = insightScope();
  var tv = node?.templateVersionId;
  var type = node?.type;
  activeLearningStepVisualPosition =
    captureLearningPathVisualPosition(node?.id, button) ||
    (activeLearningStepVisualPosition?.stepId === String(node?.id) &&
    activeLearningStepVisualPosition.scope === scope
      ? activeLearningStepVisualPosition
      : null);
  activeLearningStepNode = node;
  activeLearningStepNavigation = null;
  activeLearningStepNavigationFromStepId = navigationFromStepId;
  const transitionPage =
    type === "TEACHING" ||
    (type === "SMALL_STUDY" && node?.contentVersionId) ||
    type === "NEXT_LEARNING"
      ? "lessons"
      : "exercise";
  const transitionRevision = showStationTransitionOverlay(transitionPage);
  const stationDetail = $("lesson-detail");
  if (stationDetail) stationDetail.innerHTML = "";
  const stationLayout = $("lesson-layout");
  if (stationLayout) stationLayout.classList.add("hidden");
  const stationStatus = $("lessons-status");
  if (stationStatus) {
    stationStatus.textContent = "Sıradaki istasyon hazırlanıyor…";
    stationStatus.classList.remove("hidden");
  }
  const stationError = $("lessons-error");
  stationError?.classList.add("hidden");
  learningPathEntryMode = true;
  // A Learning Path station must never inherit the independent Training
  // return target from a previous activity session.
  exerciseMode = null;
  activeTrainingActivityId = null;
  if (type === "TEACHING") {
    if (!node?.contentVersionId) {
      hideStationTransitionOverlay(transitionRevision);
      restoreLearningPathBrowseAfterStartFailure();
      alert("Bu öğrenme adımının ders içeriği henüz yayınlanmadı.");
      return;
    }
    navigate("lessons", { stationTransitionRevision: transitionRevision });
    return;
  }
  if (type === "SMALL_STUDY" && node?.contentVersionId) {
    navigate("lessons", { stationTransitionRevision: transitionRevision });
    return;
  }
  if (type === "SMALL_STUDY" && !tv) {
    hideStationTransitionOverlay(transitionRevision);
    restoreLearningPathBrowseAfterStartFailure();
    alert("Bu kısa çalışmanın yayınlanmış içeriği veya egzersizi henüz hazır değil.");
    return;
  }
  if (type === "ASSESSMENT" && node?.assessmentId) {
    try {
      await window.startTodayAssessment(
        node.assessmentId,
        navigationFromStepId,
        node.id,
        continuation,
        transitionRevision,
      );
    } catch (error) {
      if (!continuation) {
        restoreLearningPathBrowseAfterStartFailure();
        alert(formatStudentError(error, "Değerlendirme şu anda açılamadı."));
      } else handleLearningPathStationStartFailure(continuation, error);
    }
    return;
  }
  if (type === "NEXT_LEARNING") {
    // The final station is a terminal checkpoint rather than another lesson
    // or exercise. Open it in the focused Learning Path view so the student
    // receives a clear completion action instead of a silent no-op.
    navigate("lessons", { stationTransitionRevision: transitionRevision });
    return;
  }
  if (!tv) {
    hideStationTransitionOverlay(transitionRevision);
    restoreLearningPathBrowseAfterStartFailure();
    if (type === "SKILL") alert("Bu beceri için henüz içerik yok");
    return;
  }
  setAsyncButtonState(button, true, "Başlatılıyor…");
  try {
    if (continuation)
      markLearningPathTiming("next-start-request-start", continuation.timingSequence);
    let data;
    try {
      const response = await authenticatedFetch("/student/exercises/start", {
        method: "POST",
        body: JSON.stringify({
          templateVersionId: tv,
          clientSessionId: continuation?.clientSessionId || "path-" + node.id + "-" + Date.now(),
          replay: node.status === "completed",
          ...(navigationFromStepId
            ? { navigationFromStepId, navigationTargetStepId: node.id }
            : {}),
        }),
      });
      data = await parseResponse(response);
    } finally {
      if (continuation) {
        markLearningPathTiming("next-start-request-end", continuation.timingSequence);
        measureLearningPathTiming(
          "next-start-request",
          "next-start-request-start",
          "next-start-request-end",
          continuation.timingSequence,
        );
      }
    }
    if (
      revision !== learningPathNavigationRevision ||
      scope !== insightScope() ||
      !ownsStationTransition(transitionRevision, transitionPage)
    )
      return;
    exerciseRequestedSessionId = data.sessionId;
    navigate("exercise", { stationTransitionRevision: transitionRevision });
  } catch (error) {
    if (!ownsStationTransition(transitionRevision, transitionPage)) return;
    hideStationTransitionOverlay(transitionRevision);
    setAsyncButtonState(button, false, "Başlatılıyor…");
    const stationError = $("lessons-error");
    if (stationError) {
      stationError.textContent = formatStudentError(
        error,
        "Bu istasyon şu anda açılamadı. Lütfen tekrar dene.",
      );
      stationError.classList.remove("hidden");
    }
    if (continuation) handleLearningPathStationStartFailure(continuation, error);
    else {
      restoreLearningPathBrowseAfterStartFailure();
      if (!isPremiumLimitError(error)) {
        alert("Bu istasyon şu anda açılamadı. Lütfen tekrar dene.");
      }
    }
  }
}

function handleLearningPathStationStartFailure(continuation, error) {
  if (
    !continuation ||
    continuation !== learningPathContinuation ||
    continuation.scope !== insightScope() ||
    !isLearningPathMapPage()
  )
    return false;
  continuation.starting = false;
  learningPathEntryMode = false;
  if (isPremiumLimitError(error)) {
    learningPathContinuation = null;
    setLearningPathTransitionStatus(formatStudentError(error, "Bu istasyon şu anda açılamadı."), {
      error: true,
    });
  } else {
    setLearningPathTransitionStatus(
      "İlerlemen kaydedildi; istasyon açılamadı. Aynı oturum güvenle yeniden denenebilir.",
      { retry: true, error: true, retryAction: "start", retryLabel: "İstasyonu yeniden dene" },
    );
  }
  return true;
}

function restoreLearningPathBrowseAfterStartFailure() {
  const page = $("page-lessons");
  if (currentPage !== "lessons" || page?.classList?.contains("is-focused-lesson")) return;
  learningPathEntryMode = false;
  $("lesson-layout")?.classList?.remove("hidden");
  $("lessons-status")?.classList?.add("hidden");
  syncLearningPathView(false);
}

window.startTodayLearningStep = function () {
  const step = window.todayLearningStep;
  if (!step) return;
  void startLearningPathNode(
    {
      id: step.id,
      learningPathId: step.learningPathId,
      learningPathCode: step.learningPathCode,
      type: step.type,
      title: step.title,
      templateVersionId: step.templateVersionId,
      contentVersionId: step.contentVersionId,
      assessmentId: step.assessmentId,
    },
    null,
  );
};

function learningPathAreaLabel(area, fallback) {
  return area === "FAST_READING"
    ? "Hızlı Okuma"
    : area === "READING_COMPREHENSION"
      ? "Okuduğunu Anlama"
      : area === "COMMON"
        ? "Ortak Öğrenme"
        : fallback || "Öğrenme alanı";
}

function studentFacingLearningPathLabel(value) {
  return String(value ?? "").replaceAll("Beceri Değerlendirmesi", "Beceri Değerlendirme");
}

function learningPathStationCategoryLabel(category, area, fallback) {
  var labels = {
    FAST_READING: "Hızlı Okuma",
    READING_COMPREHENSION: "Okuduğunu Anlama",
    COMMON_STRATEGIES: "Ortak Stratejiler",
    INTEGRATED_PRACTICE: "Bütünleşik Uygulama",
    MULTI_SKILL_ASSESSMENT: "Beceri Değerlendirme",
  };
  return Object.prototype.hasOwnProperty.call(labels, category)
    ? labels[category]
    : learningPathAreaLabel(area, fallback);
}

function learningPathStationCategoryClass(category, area) {
  var classes = {
    FAST_READING: "area-fast",
    READING_COMPREHENSION: "area-comprehension",
    COMMON_STRATEGIES: "area-common",
    INTEGRATED_PRACTICE: "area-integrated",
    MULTI_SKILL_ASSESSMENT: "area-assessment",
  };
  return (
    (Object.prototype.hasOwnProperty.call(classes, category) ? classes[category] : null) ||
    (area === "FAST_READING"
      ? "area-fast"
      : area === "READING_COMPREHENSION"
        ? "area-comprehension"
        : "area-common")
  );
}

var GUIDED_LEARNING_SKILL_ORDER = [
  "FAST_ATTENTION",
  "FAST_RECOGNITION",
  "FAST_CHUNKING",
  "RC_MAIN_IDEA",
  "RC_DETAIL",
  "RC_INFERENCE",
];

function learningPathNodeSkill(node) {
  var code = String(node?.code || "");
  return (
    GUIDED_LEARNING_SKILL_ORDER.find(function (skill) {
      return code === skill || code.startsWith(skill + "_");
    }) || null
  );
}

function sortGuidedLearningNodes(entries) {
  return entries
    .map(function (entry, index) {
      // Keep real API paths in their canonical P0 → P1 order, then append the
      // separate roadmap-only projection. Reserved nodes use a PLANNED_ path
      // code, so path-code prefix checks alone used to sort them before real
      // P1 stations and shift their displayed numbers.
      var phase = entry.node?.planningStatus
        ? 2
        : String(entry.node?.learningPathCode || "").startsWith("EDUCATION_V2_P1_")
          ? 1
          : 0;
      return {
        ...entry,
        sortKey: phase,
        originalIndex: index,
      };
    })
    .sort(function (a, b) {
      return a.sortKey - b.sortKey || a.originalIndex - b.originalIndex;
    });
}

function learningPathMapKind(node) {
  if (node?.type === "ASSESSMENT") {
    return { className: "checkpoint", label: "Değerlendir", icon: "◆" };
  }
  if (node?.type === "REINFORCEMENT") {
    return { className: "reinforcement", label: "Pekiştir", icon: "✦" };
  }
  if (node?.type === "PLACEMENT") {
    return { className: "level", label: "Seviyeni ölç", icon: "◎" };
  }
  if (node?.type === "MEASUREMENT") {
    return { className: "measurement", label: "Başarı ölçümü", icon: "↗" };
  }
  if (node?.type === "PRACTICE") {
    return { className: "practice", label: "Uygulama", icon: "↻" };
  }
  if (node?.type === "TEACHING") {
    return { className: "teaching", label: "Öğren", icon: "◒" };
  }
  if (node?.type === "SMALL_STUDY") {
    return { className: "small-study", label: "Kısa çalışma", icon: "✦" };
  }
  var skill = learningPathNodeSkill(node);
  if (skill?.startsWith("FAST_")) {
    return { className: "fast", label: "Öğren", icon: "⚡" };
  }
  if (skill?.startsWith("RC_")) {
    return { className: "comprehension", label: "Öğren", icon: "★" };
  }
  return { className: "lesson", label: "Öğren", icon: "•" };
}

function learningPathExerciseContextLabel(node) {
  const area = studentFacingLearningPathLabel(
    node?.unitTitle || learningPathAreaLabel(node?.area || "COMMON"),
  );
  const kind = learningPathMapKind(node).label;
  return `${area} · ${kind}`;
}

function learningPathCourseModulesFromData(data) {
  const groups = Array.isArray(data?.paths) && data.paths.length ? data.paths : data ? [data] : [];
  const routeGroups = groups
    .concat(Array.isArray(data?.upcomingPaths) ? data.upcomingPaths : [])
    .concat(Array.isArray(data?.plannedPaths) ? data.plannedPaths : []);
  const total = routeGroups.reduce(
    (count, group) => count + (Array.isArray(group?.nodes) ? group.nodes.length : 0),
    0,
  );
  let position = 0;
  return routeGroups
    .map((group, index) => {
      const path = group?.path || group || {};
      const nodes = (Array.isArray(group?.nodes) ? group.nodes : [])
        .filter(Boolean)
        .map((node) => ({
          ...node,
          learningPathPosition: ++position,
          learningPathTotal: total,
        }));
      const key = String(path.id || path.code || path.area || `module-${index + 1}`);
      const completed = nodes.filter((node) => node.status === "completed").length;
      return {
        key,
        number: index + 1,
        title: studentFacingLearningPathLabel(
          path.title || learningPathAreaLabel(path.area, "Öğrenme bölümü"),
        ),
        area: path.area || "COMMON",
        nodes,
        completed,
        total: nodes.length,
        active: nodes.find((node) => node.status === "active") || null,
      };
    })
    .filter((module) => module.nodes.length > 0);
}

function learningPathCourseStepType(node) {
  if (node?.planningStatus === "CONTENT_NOT_AUTHORED") return "Planlama";
  if (node?.type === "TEACHING") return "Öğretim";
  if (node?.type === "SMALL_STUDY") return "Küçük çalışma";
  if (node?.type === "PRACTICE") return "Uygulama";
  if (node?.type === "ASSESSMENT") return "Değerlendirme";
  if (node?.type === "REINFORCEMENT") return "Pekiştirme";
  if (node?.type === "MEASUREMENT") return "Başarı ölçümü";
  return learningPathMapKind(node).label;
}

function learningPathCourseStepTypeClass(node) {
  return "kind-" + learningPathMapKind(node).className;
}

function learningPathCourseSkillLabel(node, module) {
  const labels = {
    FAST_ATTENTION: "Dikkat ve odak",
    FAST_RECOGNITION: "Hızlı tanıma",
    FAST_CHUNKING: "Anlam grupları",
    RC_MAIN_IDEA: "Ana fikir",
    RC_DETAIL: "Ayrıntıyı bulma",
    RC_INFERENCE: "Çıkarım yapma",
  };
  const code = String(node?.code || "");
  const skill = Object.keys(labels).find((key) => code === key || code.startsWith(key + "_"));
  return labels[skill] || node?.unit?.title || learningPathAreaLabel(module?.area);
}

function learningPathCourseStatusLabel(status, node = null) {
  if (node?.planningStatus === "CONTENT_NOT_AUTHORED") return "İçerik planlanıyor";
  if (node?.planningStatus === "GRAPH_NOT_AVAILABLE") return "Yayın grafiği hazırlanıyor";
  if (node?.availability === "UNAVAILABLE") return "İçerik hazırlanıyor";
  if (status === "completed") return "Tamamlandı";
  if (status === "active") return "Şimdi burada";
  return "Kilitli";
}

function renderLearningPathCourseSummary(modules) {
  const summary = $("learning-path-course-summary");
  if (!summary) return;
  const nodes = modules.flatMap((module) => module.nodes);
  const completed = nodes.filter((node) => node.status === "completed").length;
  const activeModule = modules.find((module) => module.active);
  const percent = nodes.length ? Math.round((completed / nodes.length) * 100) : 0;
  summary.innerHTML = `
    <span class="learning-path-summary-count"><strong>${completed} / ${nodes.length}</strong><small>adım tamamlandı</small></span>
    <span class="learning-path-summary-module"><small>Sıradaki bölüm</small><strong>${escapeHtml(activeModule?.title || "Tüm bölümler hazır")}</strong></span>
    <span class="learning-path-summary-progress" aria-label="Öğrenme yolu ilerlemesi"><i style="width:${percent}%"></i></span>`;
}

function renderLearningPathCourseModule(module) {
  const detail = $("lesson-detail");
  if (!detail || !module) return;
  const percent = module.total ? Math.round((module.completed / module.total) * 100) : 0;
  const nodes = module.nodes
    .map((node) => {
      const visualStatus = learningPathVisualStatus(node.status);
      const kind = learningPathCourseStepType(node);
      const kindClass = learningPathCourseStepTypeClass(node);
      const skill = learningPathCourseSkillLabel(node, module);
      const position = String(node.learningPathPosition || 0).padStart(2, "0");
      const locked = visualStatus === "locked";
      const statusLabel = learningPathCourseStatusLabel(visualStatus, node);
      const openHint =
        node.planningStatus === "CONTENT_NOT_AUTHORED"
          ? "İçeriği henüz hazırlanmadı"
          : node.planningStatus === "GRAPH_NOT_AVAILABLE"
            ? "Yayın grafiği henüz kullanıma hazır değil"
            : node.availability === "UNAVAILABLE"
              ? "İçerik henüz kullanıma açık değil"
              : visualStatus === "completed"
                ? "Tamamlandı; tekrar incelemek için aç"
                : visualStatus === "active"
                  ? "Şimdi başla"
                  : "Önceki adımları tamamla";
      return `<button type="button" class="learning-path-step-card ${escapeHtml(visualStatus)}" data-learning-path-course-step data-node-id="${escapeHtml(node.id)}" aria-label="${escapeHtml(`${position}. adım: ${node.label || "Öğrenme adımı"}. ${statusLabel}. ${openHint}.`)}"${locked ? " disabled" : ""}>
        <span class="learning-path-step-index" aria-hidden="true">${escapeHtml(position)}</span>
        <span class="learning-path-step-card-body">
          <span class="learning-path-step-card-meta"><span class="learning-path-step-type ${escapeHtml(kindClass)}">${escapeHtml(kind)}</span><span class="learning-path-step-status">${visualStatus === "completed" ? "✓ " : ""}${escapeHtml(statusLabel)}</span></span>
          <strong>${escapeHtml(node.label || "Öğrenme adımı")}</strong>
          <small>${escapeHtml(module.title)} · ${escapeHtml(skill)}</small>
        </span>
        <span class="learning-path-step-card-action" aria-hidden="true">${visualStatus === "completed" ? "✓" : visualStatus === "locked" ? "🔒" : "→"}</span>
      </button>`;
    })
    .join("");

  detail.innerHTML = `
    <div class="learning-path-module-hero">
      <div>
        <p class="insight-eyebrow">MODÜL ${module.number} · ${escapeHtml(learningPathAreaLabel(module.area))}</p>
        <h3>${escapeHtml(module.title)}</h3>
        <p>Bu bölümdeki dersleri sırayla tamamla. Tamamladığın bir adıma tekrar dokunarak yeniden inceleyebilirsin.</p>
      </div>
      <div class="learning-path-module-progress" aria-label="Bölüm ilerlemesi">
        <strong>${module.completed} / ${module.total}</strong><span>adım</span>
        <i><b style="width:${percent}%"></b></i>
      </div>
    </div>
    <div class="learning-path-steps-heading"><div><p class="insight-eyebrow">DERSLER VE UYGULAMALAR</p><h4>Bu bölümün adımları</h4></div><span>${module.total} adım</span></div>
    <div class="learning-path-step-list" role="list" aria-label="${escapeHtml(module.title)} adımları">${nodes}</div>`;
}

function renderLearningPathCourse(data) {
  const list = $("lesson-list");
  learningPathCourseModules = learningPathCourseModulesFromData(data);
  setLessonPageMode(false);
  renderLearningPathCourseSummary(learningPathCourseModules);
  if (!list) return;
  if (!learningPathCourseModules.length) {
    list.innerHTML =
      '<p class="muted learning-path-course-empty">Yayınlanmış öğrenme bölümü bulunamadı.</p>';
    const detail = $("lesson-detail");
    if (detail) detail.innerHTML = '<p class="muted">Yayınlanmış öğrenme bölümü bulunamadı.</p>';
    return;
  }
  if (
    !selectedLearningPathModuleKey ||
    !learningPathCourseModules.some((module) => module.key === selectedLearningPathModuleKey)
  ) {
    selectedLearningPathModuleKey = (
      learningPathCourseModules.find((module) => module.active) || learningPathCourseModules[0]
    ).key;
  }
  list.innerHTML = learningPathCourseModules
    .map((module) => {
      const selected = module.key === selectedLearningPathModuleKey;
      const percent = module.total ? Math.round((module.completed / module.total) * 100) : 0;
      return `<button type="button" class="learning-path-module-item${selected ? " active" : ""}" data-learning-path-module="${escapeHtml(module.key)}" role="option" aria-selected="${selected}">
        <span class="learning-path-module-item-top"><span>Modül ${module.number}</span><strong>${module.completed}/${module.total}</strong></span>
        <span class="learning-path-module-item-title">${escapeHtml(module.title)}</span>
        <span class="learning-path-module-item-progress"><i style="width:${percent}%"></i></span>
        <small>${module.active ? "Sıradaki adım burada" : module.completed === module.total ? "Bölüm tamamlandı" : "Kilitli adımlar var"}</small>
      </button>`;
    })
    .join("");
  renderLearningPathCourseModule(
    learningPathCourseModules.find((module) => module.key === selectedLearningPathModuleKey) ||
      learningPathCourseModules[0],
  );
}

function learningPathActionLabel(node, visualStatus) {
  if (visualStatus === "locked") return "Henüz açık değil";
  if (node?.type === "TEACHING" || node?.type === "SMALL_STUDY") return "Öğrenmeye başla";
  if (node?.type === "ASSESSMENT" || node?.type === "MEASUREMENT") return "Değerlendir";
  if (node?.type === "REINFORCEMENT") return "Pekiştir";
  return "Başla";
}

function renderLearningPathEmptyState(currentLevel) {
  var container = $("learning-path");
  if (!container) return;
  var hasLevel = Boolean(currentLevel);
  container.innerHTML =
    '<div class="learning-map-empty-state" role="status"><div class="learning-map-empty-route" aria-hidden="true"><span class="learning-map-empty-node is-first">1</span><span class="learning-map-empty-line"></span><span class="learning-map-empty-node">2</span><span class="learning-map-empty-line"></span><span class="learning-map-empty-node">3</span></div><div class="learning-map-empty-copy"><h4>Öğrenme yolu burada açılacak</h4><p>' +
    escapeHtml(
      hasLevel
        ? "İlk içerikler yayınlandığında hızlı okuma, okuduğunu anlama ve değerlendirme duraklarını sırayla göreceksin."
        : "Önce seviyeni belirleyelim; ardından hızlı okuma, okuduğunu anlama ve değerlendirme durakları sırayla açılacak.",
    ) +
    "</p>" +
    (hasLevel
      ? ""
      : '<button type="button" class="btn btn-primary btn-sm" id="learning-map-start-placement">Seviyemi belirle <span aria-hidden="true">→</span></button>') +
    "</div></div>";
  $("learning-map-start-placement")?.addEventListener("click", () => navigate("assessments"));
}

function learningPathRouteGeometry(count) {
  var stepHeight = 142;
  var topPadding = 36;
  var height = Math.max(480, topPadding + Math.max(count - 1, 0) * stepHeight + 86);
  var path = "M 50 0";
  var previousX = 50;
  for (var index = 0; index < count; index++) {
    var x = index % 2 === 0 ? 44 : 56;
    var y = topPadding + index * stepHeight + 54;
    var controlY = Math.max(18, y - 58);
    path += " C " + previousX + " " + controlY + ", " + x + " " + controlY + ", " + x + " " + y;
    previousX = x;
  }
  return { height: height, path: path };
}

function bindLearningPathMapNodeClicks(container, nodes) {
  for (var btn of container.querySelectorAll(".learning-map-v6-node:not(:disabled)")) {
    btn.addEventListener("click", function (e) {
      var el = e.currentTarget;
      var node = nodes.find(function (item) {
        return item.id === el.getAttribute("data-node-id");
      });
      if (node) startLearningPathNodeFromMap(node, el);
    });
  }
}

function renderLearningPathMap(pathGroups, currentLevel, transition = null) {
  var container = $("learning-path");
  if (!container) return;
  var groups = Array.isArray(pathGroups) ? pathGroups : [];
  var entries = sortGuidedLearningNodes(learningPathEntriesFromData({ paths: groups }));
  if (!entries.length) {
    renderLearningPathEmptyState(null);
    return;
  }

  var nodes = entries.map(function (entry, index) {
    return {
      ...entry.node,
      learningPathPosition: index + 1,
      learningPathTotal: entries.length,
    };
  });
  var currentNode =
    nodes.find(function (node) {
      return node.status === "active";
    }) ||
    [...nodes].reverse().find(function (node) {
      return node.status === "completed" && node.availability !== "UNAVAILABLE";
    });
  var completed = nodes.filter(function (node) {
    return node.status === "completed";
  }).length;
  var progress = {
    completed: completed,
    total: nodes.length,
    percent: nodes.length ? Math.floor((completed / nodes.length) * 100) : 0,
  };
  var percent = Number(progress.percent || 0);
  var route = learningPathRouteGeometry(entries.length);
  var streak = String($("topbar-streak")?.textContent || "—").trim() || "—";
  var levelLabel = currentLevel?.name || "Seviye belirlenmedi";
  var currentTitle = String(
    currentNode?.label || currentNode?.title || currentNode?.name || "",
  ).trim();
  var currentPositionLabel =
    currentNode?.status === "active" ? "Şimdiki istasyon" : "Son tamamladığın istasyon";
  var heading =
    '<header class="learning-map-v6-header"><div><p class="learning-map-v6-kicker">ÖĞRENME YOLU</p><h4>Öğrenme yolu</h4><p>Bir sonraki durak seni bekliyor.</p></div>' +
    (currentNode
      ? '<div class="learning-map-v6-current"><span>' +
        escapeHtml(currentPositionLabel) +
        "</span><strong>" +
        escapeHtml(currentTitle || "Aktif istasyon") +
        '</strong><button type="button" class="btn btn-secondary btn-sm" data-learning-map-current>İstasyona git</button></div>'
      : "") +
    '</header><div class="learning-map-v6-summary"><span class="learning-map-v6-level"><strong>' +
    escapeHtml(levelLabel) +
    "</strong><small>Seviye</small></span><span><strong>🔥 " +
    escapeHtml(streak) +
    " gün</strong><small>Seri</small></span><span><strong>%" +
    escapeHtml(String(percent)) +
    "</strong><small>" +
    escapeHtml(String(progress.completed || 0)) +
    "/" +
    escapeHtml(String(progress.total || 0)) +
    ' durak</small></span><span class="learning-map-v6-progress" aria-hidden="true"><i style="width:' +
    escapeHtml(String(percent)) +
    '%"></i></span></div><div class="learning-map-v6-legend" aria-label="İstasyon durumları"><span class="completed"><i aria-hidden="true"></i>Tamamlandı</span><span class="current"><i aria-hidden="true"></i>Şimdiki istasyon</span><span class="locked"><i aria-hidden="true"></i>Henüz açık değil</span></div>';
  var nodeMarkup = entries
    .map(function (entry, index) {
      var node = nodes[index];
      var visualStatus = learningPathVisualStatus(node.status);
      var kind =
        node.planningStatus === "CONTENT_NOT_AUTHORED"
          ? { className: "planned", label: "İçerik hazırlanıyor", icon: "•" }
          : learningPathMapKind(node);
      var label = node.label || node.code || "Öğrenme adımı";
      var statusLabel =
        node.planningStatus === "CONTENT_NOT_AUTHORED"
          ? "Bu durak henüz hazır değil"
          : node.planningStatus === "GRAPH_NOT_AVAILABLE"
            ? "Bu durak henüz hazır değil"
            : node.availability === "UNAVAILABLE"
              ? "İçerik hazırlanıyor"
              : learningPathStatusLabel(visualStatus);
      var areaLabel = learningPathStationCategoryLabel(node.stationCategory, entry.area);
      var areaClass = learningPathStationCategoryClass(node.stationCategory, entry.area);
      var stepNumber = index + 1;
      var disabled =
        visualStatus === "locked" || node.availability === "UNAVAILABLE" ? " disabled" : "";
      var current = currentNode?.id === node.id ? ' aria-current="step"' : "";
      var aria =
        "İstasyon " +
        stepNumber +
        " · " +
        areaLabel +
        " · " +
        kind.label +
        " · " +
        label +
        " · " +
        statusLabel;
      var isCurrent = currentNode?.id === node.id;
      var actionLabel = learningPathActionLabel(node, visualStatus);
      var lockMarkup =
        visualStatus === "locked" || node.availability === "UNAVAILABLE"
          ? '<span class="learning-map-v6-lock" aria-label="' +
            escapeHtml(statusLabel) +
            '" title="' +
            escapeHtml(statusLabel) +
            '">🔒</span>'
          : "";
      var characterMarkup = isCurrent
        ? '<span class="learning-map-v6-character"><img src="/assets/learning-roadmap-student.png" alt="" aria-hidden="true" /></span>'
        : "";
      return (
        '<article class="learning-map-v6-step ' +
        escapeHtml(visualStatus) +
        " kind-" +
        escapeHtml(kind.className) +
        " " +
        areaClass +
        (index % 2 === 0 ? " learning-map-v6-left" : " learning-map-v6-right") +
        (isCurrent ? " is-current" : "") +
        '" role="listitem" data-map-index="' +
        stepNumber +
        '" data-station-number="' +
        stepNumber +
        '"><button type="button" class="learning-map-v6-node ' +
        escapeHtml(visualStatus) +
        '" data-node-id="' +
        escapeHtml(node.id) +
        '" data-node-type="' +
        escapeHtml(node.type || "") +
        '" data-template="' +
        escapeHtml(node.templateVersionId || "") +
        '" aria-label="' +
        escapeHtml(aria) +
        '"' +
        current +
        disabled +
        '><span class="learning-map-v6-marker-wrap">' +
        characterMarkup +
        '<span class="learning-map-v6-marker" aria-hidden="true"><span class="learning-map-v6-marker-content">' +
        (visualStatus === "completed"
          ? '<span class="learning-map-v6-marker-check">✓</span>'
          : "") +
        '<span class="learning-map-v6-marker-number">' +
        escapeHtml(String(stepNumber)) +
        '</span></span></span></span><span class="learning-map-v6-copy"><span class="learning-map-v6-area">' +
        escapeHtml(areaLabel) +
        "</span>" +
        (isCurrent && currentTitle
          ? '<strong class="learning-map-v6-title">' + escapeHtml(currentTitle) + "</strong>"
          : "") +
        '<strong class="learning-map-v6-kind">' +
        escapeHtml(kind.label) +
        "</strong>" +
        (isCurrent && visualStatus !== "completed"
          ? '<span class="learning-map-v6-action">' + escapeHtml(actionLabel) + " →</span>"
          : visualStatus === "completed"
            ? '<span class="learning-map-v6-completed-state">✓ Tamamlandı</span>'
            : node.availability === "UNAVAILABLE"
              ? '<span class="learning-map-v6-state">' + escapeHtml(statusLabel) + "</span>"
              : "") +
        lockMarkup +
        "</span></button></article>"
      );
    })
    .join("");
  container.innerHTML =
    '<div class="learning-map-v6" data-learning-panel="guided-roadmap">' +
    heading +
    '<div class="learning-map-v6-route" style="--learning-map-route-height:' +
    escapeHtml(String(route.height)) +
    'px" role="list" aria-label="Yönlendirilmiş öğrenme adımları">' +
    '<svg class="learning-map-v6-path" viewBox="0 0 100 ' +
    escapeHtml(String(route.height)) +
    '" preserveAspectRatio="none" aria-hidden="true"><path d="' +
    escapeHtml(route.path) +
    '"></path></svg>' +
    nodeMarkup +
    "</div></div>";

  container.querySelector?.("[data-learning-map-current]")?.addEventListener("click", () => {
    const activeStep = container.querySelector(".learning-map-v6-step.is-current");
    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    activeStep?.scrollIntoView?.({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
  });
  bindLearningPathMapNodeClicks(container, nodes);
  const continuation = transition?.continuation || learningPathContinuation;
  const returnPosition = transition?.returnPosition || learningPathReturnPosition;
  const motionPending = continuation && !continuation.ready && !continuation.motionPresented;
  const settled = uiMotion.enhanceRoadmap(
    container,
    nodes,
    insightsIdentity,
    (milestone) => {
      showCelebration({
        icon: "✓",
        eyebrow: milestone === "cycle" ? "DÖNGÜ TAMAMLANDI" : "ÜNİTE TAMAMLANDI",
        title:
          milestone === "cycle" ? "Öğrenme döngüsünü tamamladın!" : "Bir üniteyi daha tamamladın!",
        detail: "İlerlemen kaydedildi. Öğrenme yoluna buradan devam edebilirsin.",
        kind: "milestone",
        major: true,
        duration: 1600,
      });
    },
    motionPending ? continuation.fromId : null,
    !continuation || motionPending ? returnPosition : null,
    (detail) => {
      if (motionPending && detail.started) continuation.motionPresented = true;
      transition?.onMotionStart?.(detail);
    },
  );
  void continueAfterLearningPathMotion(nodes, continuation, settled);
  if (!continuation && returnPosition === learningPathReturnPosition)
    learningPathReturnPosition = null;
  uiMotion.enhanceProgress(container, "roadmap");
}

async function loadLearningPath() {
  var container = $("learning-path");
  var retryEl = $("learning-path-retry");
  if (!container) return;
  if (learningPathLoading) {
    if (isLearningPathMapPage() && !container.querySelector(".learning-map-v6")) {
      container.innerHTML =
        '<p class="muted" role="status">Öğrenme yolun yükleniyor…</p>' + loadingSkeleton("map");
    }
    return;
  }
  learningPathLoading = true;
  studentHomeNextNode = null;
  studentHomeNextScope = null;
  const homeStart = $("home-start-next");
  if (homeStart) homeStart.disabled = true;
  const homePercent = $("home-work-percent");
  if (homePercent) homePercent.textContent = "—";
  const homeFill = $("home-work-fill");
  if (homeFill?.style) homeFill.style.width = "0%";
  const continuation = learningPathContinuation;
  const returnPosition = learningPathReturnPosition;
  const isCompletionTransition = Boolean(continuation && continuation.scope === insightScope());
  const timingSequence = learningPathTimingSequence;
  clearLearningPathTransitionStatus();
  const scope = insightScope();
  var learningPathPhase = "request";
  container.setAttribute("aria-busy", "true");
  retryEl?.classList.add("hidden");
  if (
    isLearningPathMapPage() &&
    (!container.querySelector(".learning-map-v6") ||
      !uiMotion.hasRoadmap(container, insightsIdentity))
  ) {
    const preserveCompletionPosition = returnPosition?.scope === scope;
    if (!preserveCompletionPosition) {
      container.innerHTML =
        '<p class="muted" role="status">Öğrenme yolun yükleniyor…</p>' + loadingSkeleton("map");
    }
  }
  try {
    markLearningPathTiming("request-start", timingSequence);
    let data;
    try {
      data = await insightApi("learning-path");
    } finally {
      markLearningPathTiming("request-end", timingSequence);
      measureLearningPathTiming("request", "request-start", "request-end", timingSequence);
    }
    markLearningPathTiming("cycle-recovery-start", timingSequence);
    try {
      data = await recoverCompletedP1CycleOnLearningPathLoad(data, timingSequence);
    } finally {
      markLearningPathTiming("cycle-recovery-end", timingSequence);
      measureLearningPathTiming(
        "cycle-recovery",
        "cycle-recovery-start",
        "cycle-recovery-end",
        timingSequence,
      );
    }
    if (
      scope !== insightScope() ||
      !isLearningPathDataContext() ||
      continuation !== learningPathContinuation ||
      returnPosition !== learningPathReturnPosition
    )
      return;
    container.setAttribute("aria-busy", "false");
    if (isLearningPathMapPage()) {
      const mapStatus = $("lessons-status");
      if (mapStatus) mapStatus.textContent = "";
    }
    const renderSecondaryHomeSections = () => {
      if (
        scope !== insightScope() ||
        currentPage !== "dashboard" ||
        continuation !== learningPathContinuation ||
        returnPosition !== learningPathReturnPosition
      )
        return;
      markLearningPathTiming("home-render-start", timingSequence);
      if (data.today) renderTodayData(data.today, scope);
      else void loadToday();
      learningPathPhase = "home-insights";
      try {
        renderHomeInsights(data);
        void loadHomeProgress(data, scope);
      } catch (error) {
        reportLearningPathClientError(error, learningPathPhase);
        console.error("learning-path-render-failed", {
          phase: learningPathPhase,
          name: error?.name ?? "UnknownError",
        });
      }
      learningPathPhase = "academic-model";
      try {
        renderAcademicLearningModel(data.academicProgram);
      } catch (error) {
        reportLearningPathClientError(error, learningPathPhase);
        console.error("learning-path-render-failed", {
          phase: learningPathPhase,
          name: error?.name ?? "UnknownError",
        });
        $("learning-path-model")?.replaceChildren();
      }
      markLearningPathTiming("home-render-end", timingSequence);
      measureLearningPathTiming(
        "secondary-home-render",
        "home-render-start",
        "home-render-end",
        timingSequence,
      );
    };
    markLearningPathTiming("path-processing-start", timingSequence);
    var pathGroups =
      Array.isArray(data.paths) && data.paths.length
        ? data.paths
        : [{ path: data.path, nodes: data.nodes || [] }];
    pathGroups = pathGroups.filter(function (group) {
      return group && typeof group === "object";
    });
    pathGroups = pathGroups
      .concat(Array.isArray(data.upcomingPaths) ? data.upcomingPaths : [])
      .concat(Array.isArray(data.plannedPaths) ? data.plannedPaths : []);
    var nodes = pathGroups.flatMap(function (group) {
      return (Array.isArray(group.nodes) ? group.nodes : []).filter(Boolean);
    });
    markLearningPathTiming("path-processing-end", timingSequence);
    measureLearningPathTiming(
      "path-processing",
      "path-processing-start",
      "path-processing-end",
      timingSequence,
    );
    if (!nodes.length) {
      if (returnPosition?.scope === scope) {
        setLearningPathTransitionStatus(
          "Tamamlanan istasyonun bilgisi korunuyor. Öğrenme yolu henüz yenilenemedi.",
          {
            retry: true,
            error: true,
            retryAction: "refresh",
            retryLabel: "Öğrenme yolunu yeniden yükle",
          },
        );
        renderSecondaryHomeSections();
        return;
      }
      if (isLearningPathMapPage()) renderLearningPathEmptyState(data.currentLevel);
      renderSecondaryHomeSections();
      return;
    }
    if (isLearningPathMapPage()) {
      learningPathPhase = "learning-path-map";
      markLearningPathTiming("map-render-start", timingSequence);
      renderLearningPathMap(pathGroups, data.currentLevel, {
        continuation,
        returnPosition,
        onMotionStart: ({ started = true } = {}) => {
          if (!started) return;
          markLearningPathTiming("motion-start", timingSequence);
          measureLearningPathTiming(
            "completion-to-motion",
            "completion",
            "motion-start",
            timingSequence,
          );
          measureLearningPathTiming(
            "completion-action-to-motion",
            "completion-action-start",
            "motion-start",
            timingSequence,
          );
        },
      });
      markLearningPathTiming("map-render-end", timingSequence);
      measureLearningPathTiming("map-render", "map-render-start", "map-render-end", timingSequence);
    }
    if (isCompletionTransition) {
      if (typeof window.requestAnimationFrame === "function")
        window.requestAnimationFrame(() =>
          window.requestAnimationFrame(renderSecondaryHomeSections),
        );
      else setTimeout(renderSecondaryHomeSections, 0);
    } else {
      renderSecondaryHomeSections();
    }
    const pendingCycle = data.routeContinuation?.futureCycles?.find(
      (cycle) => !cycle.graphAvailable,
    );
    if (isLearningPathMapPage() && pendingCycle) {
      container.insertAdjacentHTML?.(
        "beforeend",
        `<aside class="learning-route-pending" role="status"><strong>${escapeHtml(pendingCycle.title)}</strong><span>${escapeHtml(String(pendingCycle.stationCount))} istasyon · Yeni bölüm yayına hazırlanıyor.</span></aside>`,
      );
    }
  } catch (error) {
    if (
      scope !== insightScope() ||
      !isLearningPathDataContext() ||
      continuation !== learningPathContinuation ||
      returnPosition !== learningPathReturnPosition
    )
      return;
    reportLearningPathClientError(error, learningPathPhase);
    console.error("learning-path-load-failed", {
      requestId: error?.requestId ?? null,
      status: error?.status ?? null,
      code: error?.code ?? null,
      name: error?.name ?? "UnknownError",
      phase: learningPathPhase,
    });
    if (currentPage === "dashboard") {
      const homeDescription = $("home-work-description");
      if (homeDescription)
        homeDescription.textContent = "Öğrenme yolun yüklenemedi. Tekrar deneyebilirsin.";
      const homeRetry = $("home-start-next");
      if (homeRetry) {
        homeRetry.disabled = false;
        homeRetry.setAttribute("data-retry", "true");
        const label = homeRetry.querySelector?.("span");
        if (label) label.textContent = "Yeniden dene";
      }
    } else {
      container.innerHTML =
        '<p class="error" role="alert" style="text-align:center">Öğrenme yolun yüklenemedi. Tekrar deneyebilirsin.</p>';
    }
    container.setAttribute("aria-busy", "false");
    if (returnPosition?.scope === scope) {
      setLearningPathTransitionStatus(
        "İlerlemen kaydedildi; öğrenme yolu yenilenemedi. Tekrar deneyebilirsin.",
        {
          retry: true,
          error: true,
          retryAction: "refresh",
          retryLabel: "Öğrenme yolunu yeniden yükle",
        },
      );
    } else {
      container.innerHTML =
        '<p class="error" role="alert" style="text-align:center">Öğrenme yolun yüklenemedi. Tekrar deneyebilirsin.</p>';
    }
    retryEl?.classList.remove("hidden");
    void loadToday();
  } finally {
    learningPathLoading = false;
    // A completion may arrive while a previous map read is still in flight.
    // Do not animate or open a station from that pre-completion response.
    if (
      isLearningPathDataContext() &&
      ((learningPathContinuation && continuation !== learningPathContinuation) ||
        (learningPathReturnPosition && returnPosition !== learningPathReturnPosition))
    )
      void loadLearningPath();
  }
}

function academicStatusLabel(status) {
  const labels = {
    COMPLETED: "Tamamlandı",
    ACTIVE: "Sıradaki adım",
    LOCKED: "Ön koşul bekleniyor",
    UNAVAILABLE: "İçerik henüz yayınlanmadı",
  };
  return labels[status] || "Hazırlanıyor";
}

function renderAcademicLearningModel(program) {
  const target = $("learning-path-model");
  if (!target) return;
  if (!program?.areas?.length) {
    target.innerHTML = "";
    return;
  }
  const statusClass = (status) => `academic-step-${String(status || "").toLowerCase()}`;
  const areaMarkup = program.areas
    .map(
      (area) => `
        <section class="academic-area" aria-labelledby="academic-area-${escapeHtml(area.code)}">
          <div class="academic-area-heading">
            <div>
              <p class="academic-area-kicker">EĞİTİM ALANI</p>
              <h4 id="academic-area-${escapeHtml(area.code)}">${escapeHtml(area.title)}</h4>
            </div>
            <span class="academic-area-count">${area.skills.length} beceri</span>
          </div>
          <div class="academic-skill-list">
            ${area.skills
              .map(
                (skill) => `
                  <article class="academic-skill-card">
                    <div class="academic-skill-heading">
                      <div><strong>${escapeHtml(skill.title)}</strong><small>${escapeHtml(skill.skillCode)}</small></div>
                      ${typeof skill.accuracy === "number" ? `<span class="academic-accuracy">${Math.round(skill.accuracy * 100)}% doğruluk</span>` : ""}
                    </div>
                    <p>${escapeHtml(skill.objective)}</p>
                    <ol class="academic-stage-list" aria-label="${escapeHtml(skill.title)} aşamaları">
                      ${skill.stages
                        .map(
                          (stage) =>
                            `<li class="${statusClass(stage.status)}"><span aria-hidden="true"></span><span>${escapeHtml(stage.title)}</span><small>${escapeHtml(academicStatusLabel(stage.status))}</small></li>`,
                        )
                        .join("")}
                    </ol>
                  </article>`,
              )
              .join("")}
          </div>
        </section>`,
    )
    .join("");
  const commonMarkup = (program.common?.stages || [])
    .map(
      (stage) =>
        `<li class="${statusClass(stage.status)}"><span aria-hidden="true"></span><span>${escapeHtml(stage.title)}</span><small>${escapeHtml(academicStatusLabel(stage.status))}</small></li>`,
    )
    .join("");
  const next = program.nextStep?.title
    ? `<p class="academic-next-step"><strong>Sıradaki öğrenme adımı:</strong> ${escapeHtml(program.nextStep.title)}</p>`
    : `<p class="academic-next-step">Yeni adım, mevcut ders ve alıştırma kanıtlarınla açılacak.</p>`;
  target.innerHTML = `
    <div class="academic-model-heading">
      <div><p class="academic-area-kicker">ÖĞRENME MODELİ P0</p><h4>Önce öğret, sonra uygula</h4></div>
      <span class="academic-model-status">${program.publicationStatus === "AUTHORING_ONLY" ? "İçerik yayına hazırlanıyor" : "İlerleme ile eşleşiyor"}</span>
    </div>
    <p class="academic-model-intro">İki alanda da Öğretim → Küçük çalışma → Uygulama adımlarıyla ilerle. Ortak pekiştirme, iki alanın uygulama kanıtından sonra açılır.</p>
    <div class="academic-area-grid">${areaMarkup}</div>
    <section class="academic-common" aria-labelledby="academic-common-title">
      <div class="academic-area-heading"><div><p class="academic-area-kicker">ORTAK AKIŞ</p><h4 id="academic-common-title">Pekiştirme → Değerlendirme → Başarı ölçümü</h4></div></div>
      <ol class="academic-stage-list academic-common-stage-list">${commonMarkup}</ol>
    </section>
    ${next}`;
}

window.resumeTodaySession = async function (id) {
  exerciseRequestedSessionId = id;
  navigate("exercise");
};
window.startTodayAssignment = async function (id) {
  try {
    var r = await authenticatedFetch("/student/assignments/" + id + "/start", {
      method: "POST",
    });
    var data = await parseResponse(r);
    exerciseRequestedSessionId = data.sessionId;
    navigate("exercise");
  } catch (e) {
    if (!isPremiumLimitError(e)) alert("Bu görev şu anda açılamadı. Lütfen tekrar dene.");
  }
};
window.startTodayAssessment = async function (
  id,
  navigationFromStepId = null,
  navigationTargetStepId = null,
  continuation = null,
  transitionRevision = null,
) {
  const revision = learningPathNavigationRevision;
  const scope = insightScope();
  try {
    const body = navigationFromStepId
      ? { navigationFromStepId, navigationTargetStepId: navigationTargetStepId || id }
      : {};
    var r = await authenticatedFetch("/student/assessments/" + id + "/start", {
      method: "POST",
      body: JSON.stringify(body),
    });
    var data = await parseResponse(r);
    if (
      revision !== learningPathNavigationRevision ||
      scope !== insightScope() ||
      (transitionRevision !== null && !ownsStationTransition(transitionRevision, "exercise"))
    )
      return;
    exerciseRequestedSessionId = data.sessionId;
    navigate(
      "exercise",
      transitionRevision === null ? {} : { stationTransitionRevision: transitionRevision },
    );
  } catch (e) {
    if (transitionRevision !== null) {
      if (!ownsStationTransition(transitionRevision, "exercise")) return;
      hideStationTransitionOverlay(transitionRevision);
    }
    if (continuation) handleLearningPathStationStartFailure(continuation, e);
    else if (!isPremiumLimitError(e))
      alert(formatStudentError(e, "Değerlendirme şu anda açılamadı."));
  }
};
window.startTodayExercise = async function (encodedTemplateVersionId) {
  exerciseReviewMode = false;
  try {
    var templateVersionId = encodedTemplateVersionId
      ? decodeURIComponent(encodedTemplateVersionId)
      : "";
    var r = await authenticatedFetch("/student/exercises/start", {
      method: "POST",
      body: JSON.stringify(templateVersionId ? { templateVersionId } : {}),
    });
    var data = await parseResponse(r);
    exerciseRequestedSessionId = data.sessionId;
    navigate("exercise");
  } catch (e) {
    if (!isPremiumLimitError(e)) alert(e.message);
  }
};
function dailyTrainingStorageKey() {
  return "oku.daily-training." + getStoredTokens().tenantId;
}
function rememberDailyTrainingState(state) {
  try {
    if (state) sessionStorage.setItem(dailyTrainingStorageKey(), JSON.stringify(state));
    else sessionStorage.removeItem(dailyTrainingStorageKey());
  } catch {
    /* Storage is optional; the server remains the source of truth. */
  }
}
function formatDailyTrainingError(error) {
  const status = Number.isInteger(error?.status) ? error.status : null;
  if (status === 401) return "Oturumun sona ermiş olabilir. Lütfen tekrar giriş yap.";
  if (status === 403 && isPremiumLimitError(error)) {
    return "Günlük ücretsiz kullanım hakkın doldu.";
  }
  if (status === 403) return "Bu antrenmana şu anda erişilemiyor. Sayfayı yenileyip tekrar dene.";
  if (status === 404 || status === 409)
    return "Bugünkü antrenman şu anda kullanılamıyor. Lütfen tekrar dene.";
  return "Bugünkü antrenman yüklenemedi. Bağlantını kontrol edip tekrar dene.";
}
async function fetchDailyTraining(id) {
  return parseResponse(
    await authenticatedFetch("/student/training/daily/" + encodeURIComponent(id), {
      signal: AbortSignal.timeout(15000),
    }),
  );
}

async function loadTrainingActivities() {
  if (trainingActivityLoading) return;
  trainingActivityLoading = true;
  trainingActivitiesState = "loading";
  trainingActivitiesStateMessage = "Kısa antrenmanlar yükleniyor…";
  renderTrainingActivities();
  const status = $("exercise-load-status");
  if (status) status.textContent = "";
  try {
    const data = await parseResponse(
      await authenticatedFetch("/student/training/activities", {
        signal: AbortSignal.timeout(15000),
      }),
    );
    trainingActivities = Array.isArray(data?.activities) ? data.activities : [];
    trainingActivitiesState = "ready";
    trainingActivitiesStateMessage = "";
    renderTrainingActivities();
  } catch (error) {
    trainingActivities = [];
    trainingActivitiesState = "error";
    trainingActivitiesStateMessage = formatStudentError(
      error,
      "Antrenman aktiviteleri yüklenemedi. Bağlantını kontrol edip tekrar dene.",
    );
    renderTrainingActivities();
    throw error;
  } finally {
    trainingActivityLoading = false;
  }
}

function renderTrainingActivities() {
  const list = $("training-activities-list");
  const grid = $("training-activities-grid");
  const state = $("training-activities-status");
  if (!list || !grid) return;
  const showList = isPlatformUser === false && !exerciseSession && !dailyTrainingSummary;
  list.style.display = showList ? "block" : "none";
  list.setAttribute("aria-busy", trainingActivitiesState === "loading" ? "true" : "false");
  if (!showList) return;
  if (state) {
    state.className = `training-activities-status is-${trainingActivitiesState}`;
    state.textContent = trainingActivitiesStateMessage;
    if (trainingActivitiesState === "error") {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn btn-ghost btn-sm";
      retry.dataset.trainingActivitiesRetry = "true";
      retry.textContent = "Tekrar dene";
      state.append(" ", retry);
    }
  }
  if (trainingActivitiesState === "loading" || trainingActivitiesState === "error") {
    grid.innerHTML = trainingActivitiesState === "loading" ? loadingSkeleton("training") : "";
    return;
  }
  if (!trainingActivities.length) {
    if (state) {
      state.innerHTML =
        'Şu anda yayınlanmış kısa antrenman bulunmuyor. <button type="button" class="btn btn-ghost btn-sm" data-training-empty-learning-path>Öğrenme Yoluna dön</button>';
    }
    grid.innerHTML = "";
    return;
  }
  if (state) state.textContent = "Bir beceri seç; kısa bir çalışmayla başlayabilirsin.";
  const skillLabels = {
    FAST_ATTENTION: "Dikkat",
    FAST_RECOGNITION: "Hızlı tanıma",
    FAST_CHUNKING: "Cümle gruplama",
    RC_MAIN_IDEA: "Ana fikir",
    RC_DETAIL: "Detay",
    RC_INFERENCE: "Çıkarım",
  };
  const skillIcons = {
    FAST_ATTENTION: "target",
    FAST_RECOGNITION: "bolt",
    FAST_CHUNKING: "layers",
    RC_MAIN_IDEA: "book",
    RC_DETAIL: "search",
    RC_INFERENCE: "spark",
  };
  grid.innerHTML = trainingActivities
    .map((activity) => {
      const available = activity.available !== false;
      const progress = activity.progress;
      const packageProgress = activity.packageProgress;
      const totalPackages = Number(packageProgress?.totalPackages) || 0;
      const completedPackages = Math.min(
        totalPackages,
        Math.max(0, Number(packageProgress?.completedPackages) || 0),
      );
      const currentPackageNumber = Number(packageProgress?.currentPackageNumber) || 1;
      const currentPackageStatus = packageProgress?.currentPackageStatus || "AVAILABLE";
      const completed = totalPackages > 0 && completedPackages === totalPackages;
      const inProgress = currentPackageStatus === "IN_PROGRESS";
      const statusLabel = completed
        ? "✓ Tamamlandı"
        : inProgress
          ? "● Devam ediyor"
          : currentPackageNumber > 1
            ? `Paket ${currentPackageNumber} hazır`
            : "Yeni";
      const actionLabel = completed
        ? "Tekrar çalış →"
        : inProgress
          ? "Devam et →"
          : currentPackageNumber > 1
            ? `Paket ${currentPackageNumber}'e başla →`
            : "Başla →";
      const score =
        typeof progress?.averageScore === "number"
          ? `Sonuç: ${Math.round(progress.averageScore * 100)}%`
          : "";
      const attempts = Number(progress?.attemptCount) > 0 ? `${progress.attemptCount} cevap` : "";
      const packageDetails =
        totalPackages > 0 ? `${completedPackages}/${totalPackages} paket tamamlandı` : "";
      const resultDetails = [packageDetails, score, attempts].filter(Boolean).join(" · ");
      const resumeSessionId = inProgress ? packageProgress?.currentSessionId || "" : "";
      const skillLabel = skillLabels[activity.competency] || "Okuma becerisi";
      const activityTitleId = `training-activity-title-${activity.id}`;
      const activityDescriptionId = `training-activity-description-${activity.id}`;
      const packageTrack = packageProgress?.packages?.length
        ? `<div class="training-activity-package-track" aria-label="Paket ilerlemesi">${packageProgress.packages
            .map((item) => {
              const statusClass = String(item.status || "").toLowerCase();
              const label =
                item.status === "COMPLETED"
                  ? `Paket ${item.packageNumber} tamamlandı`
                  : item.status === "IN_PROGRESS"
                    ? `Paket ${item.packageNumber} devam ediyor`
                    : item.status === "LOCKED"
                      ? `Paket ${item.packageNumber} kilitli; önceki paketi tamamla`
                      : `Paket ${item.packageNumber} hazır`;
              return `<span class="training-activity-package-dot is-${escapeHtml(statusClass)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${escapeHtml(String(item.packageNumber))}</span>`;
            })
            .join("")}</div>`
        : "";
      const packageHint =
        currentPackageStatus === "LOCKED"
          ? "Önceki paketi tamamladığında bu paket açılır."
          : totalPackages > 0
            ? `Sıra: ${currentPackageNumber}. paket`
            : "Bu beceri için doğrulanmış paket bulunmuyor.";
      return `<article class="training-activity-card" data-competency="${escapeHtml(activity.competency || "")}" aria-labelledby="${escapeHtml(activityTitleId)}" aria-describedby="${escapeHtml(activityDescriptionId)}">
        <div class="training-activity-card-head">
          <div class="training-activity-identity">
            <span class="training-activity-icon" aria-hidden="true"><svg class="ui-icon" viewBox="0 0 24 24"><use href="/assets/ui-icons.svg#${escapeHtml(skillIcons[activity.competency] || "book")}"></use></svg></span>
            <div>
              <h4 id="${escapeHtml(activityTitleId)}">${escapeHtml(activity.title || "Antrenman")}</h4>
            </div>
          </div>
          <span class="training-activity-status ${completed ? "is-completed" : inProgress ? "is-progress" : "is-new"}">${statusLabel}</span>
        </div>
        <p id="${escapeHtml(activityDescriptionId)}">${escapeHtml(activity.description || "Kısa bir okuma çalışması.")}</p>
        <div class="training-activity-meta"><span class="training-activity-skill"><span>Beceri</span><strong>${escapeHtml(skillLabel)}</strong></span><span>${escapeHtml(activity.durationLabel || "Kısa çalışma")}</span></div>
        <details class="training-activity-details">
          <summary>İlerleme ve paketler</summary>
          ${packageTrack}
          <p class="training-activity-package-hint">${escapeHtml(packageHint)}</p>
          ${resultDetails ? `<p class="training-activity-result-details">${escapeHtml(resultDetails)}</p>` : ""}
        </details>
        <button type="button" class="btn ${completed || inProgress ? "btn-secondary" : "btn-primary"}" data-training-activity-start="${escapeHtml(activity.id)}" data-training-activity-session="${escapeHtml(resumeSessionId)}" data-training-action-label="${escapeHtml(actionLabel)}" aria-describedby="${escapeHtml(activityDescriptionId)}" ${available ? "" : "disabled"}>${available ? actionLabel : "Şu anda hazır değil"}</button>
      </article>`;
    })
    .join("");
}

async function startTrainingActivity(activityId, resumeSessionId = null) {
  const button = document.querySelector(
    `[data-training-activity-start="${CSS.escape(activityId)}"]`,
  );
  if (button) {
    button.disabled = true;
    button.textContent = "Hazırlanıyor…";
  }
  try {
    if (resumeSessionId) {
      exerciseMode = "activity";
      activeTrainingActivityId = activityId;
      exerciseReviewMode = false;
      resetDailyTrainingState();
      rememberExerciseSession(resumeSessionId);
      exerciseRequestedSessionId = resumeSessionId;
      navigate("exercise");
      return;
    }
    const data = await parseResponse(
      await authenticatedFetch(
        "/student/training/activities/" + encodeURIComponent(activityId) + "/start",
        {
          method: "POST",
          body: JSON.stringify({ clientSessionId: `${activityId}-${Date.now()}` }),
        },
      ),
    );
    exerciseMode = "activity";
    activeTrainingActivityId = activityId;
    exerciseReviewMode = false;
    resetDailyTrainingState();
    rememberExerciseSession(data.sessionId);
    exerciseRequestedSessionId = data.sessionId;
    navigate("exercise");
  } catch (error) {
    if (button) {
      button.disabled = false;
      button.textContent = button.dataset.trainingActionLabel || "Başla →";
    }
    const status = $("exercise-load-status");
    if (status)
      status.textContent = formatStudentError(error, "Aktivite başlatılamadı. Tekrar dene.");
  }
}

function returnToLearningPathFromTrainingEmpty() {
  navigate("dashboard");
  window.setTimeout(() => {
    $("learning-path")?.scrollIntoView({ block: "start" });
  }, 0);
}

function nextDailyTrainingItem(session) {
  return session?.items?.find((item) => item.status !== "COMPLETED" && item.exerciseSessionId);
}
window.startDailyTraining = async function () {
  const button = $("start-daily-training");
  const status = $("today-training-error");
  if (button) {
    button.disabled = true;
    button.textContent = "Hazırlanıyor…";
  }
  if (status) {
    status.textContent = "";
    status.classList.add("hidden");
  }
  try {
    exerciseMode = "daily";
    activeTrainingActivityId = null;
    exerciseReviewMode = false;
    const data = await parseResponse(
      await authenticatedFetch("/student/training/daily/start", {
        method: "POST",
        body: JSON.stringify({}),
      }),
    );
    const item = nextDailyTrainingItem(data);
    dailyTrainingSessionId = data.id;
    dailyTrainingSummary = data;
    renderTrainingHome({
      dailyTraining: data,
      currentStreak: data.currentStreak,
      isFirstTrainingDay: data.firstDay,
      placementHandoff: data.placementHandoff,
    });
    $("exercise-gp").textContent = "⭐ — GP";
    if (!item) {
      if (data.status !== "COMPLETED")
        throw new Error("Günlük antrenmanda bekleyen egzersiz bulunamadı");
      rememberDailyTrainingState({ id: data.id });
      navigate("exercise");
      return;
    }
    rememberDailyTrainingState({ id: data.id, exerciseSessionId: item.exerciseSessionId });
    exerciseRequestedSessionId = item.exerciseSessionId;
    recordPilotTelemetry(
      "EXERCISE_STARTED",
      { sessionId: item.exerciseSessionId },
      "exercise-started",
    );
    navigate("exercise");
  } catch (error) {
    if (status) {
      status.textContent = formatDailyTrainingError(error);
      status.classList.remove("hidden");
    }
  } finally {
    if (button) {
      button.disabled = false;
      if (!dailyTrainingSummary) button.textContent = "Antrenmana Başla";
    }
  }
};

function showOnboarding(state) {
  if (state && state.profile) {
    if (state.profile.displayName) $("onboard-displayName").value = state.profile.displayName;
    if (state.profile.birthYear) $("onboard-birthYear").value = state.profile.birthYear;
    if (state.profile.learningGoal) {
      onboardingSelectedGoal = state.profile.learningGoal;
      for (var g of document.querySelectorAll(".goal-card")) {
        var selected = g.dataset.goal === onboardingSelectedGoal;
        g.classList.toggle("active", selected);
        g.setAttribute("aria-checked", String(selected));
      }
    }
    if (state.profile.currentLevelId) {
      // will be selected after levels load
      setTimeout(function () {
        var sel = $("onboard-level");
        if (sel) sel.value = state.profile.currentLevelId;
      }, 300);
    }
    if (state.consents) {
      for (var c of state.consents) {
        if (c.type === "TERMS_OF_SERVICE") $("onboard-consent-terms").checked = true;
        if (c.type === "DATA_PROCESSING") $("onboard-consent-data").checked = true;
        if (c.type === "PARENTAL_CONSENT") $("onboard-consent-parental").checked = true;
      }
    }
    var age = state.profile.birthYear ? new Date().getFullYear() - state.profile.birthYear : 25;
    var needsParental = Array.isArray(state.requiredConsents)
      ? state.requiredConsents.includes("PARENTAL_CONSENT")
      : age < 18;
    $("onboard-parental-wrap").classList.toggle("hidden", !needsParental);
  }
  onboardingStep = 1;
  updateOnboardingStep();
  void loadOnboardingLevels();
  navigate("onboarding");
}

function updateOnboardingStep() {
  for (var i = 1; i <= 3; i++) {
    var el = $("onboarding-step-" + i);
    if (el) el.classList.toggle("hidden", i !== onboardingStep);
  }
  $("onboarding-ready").classList.add("hidden");
  $("onboarding-step-num").textContent = String(onboardingStep);
  var dots = document.querySelectorAll(".onboarding-dot");
  for (var d = 0; d < dots.length; d++) {
    dots[d].classList.toggle("active", d === onboardingStep - 1);
    dots[d].classList.toggle("complete", d < onboardingStep - 1);
  }
  var labels = ["Başlangıç", "Hedefin", "Son dokunuş"];
  var progressLabel = document.querySelector(".onboarding-progress-label");
  if (progressLabel) progressLabel.textContent = labels[onboardingStep - 1] || labels[0];
  $("onboarding-prev").classList.toggle("hidden", onboardingStep === 1);
  $("onboarding-next").classList.toggle("hidden", onboardingStep === 3);
  $("onboarding-complete").classList.toggle("hidden", onboardingStep !== 3);
  $("onboarding-error").classList.add("hidden");
  $("onboarding-retry-load")?.classList.add("hidden");
}

async function loadOnboardingLevels() {
  var sel = $("onboard-level");
  var retry = $("onboarding-level-retry");
  if (!sel || sel.options.length > 1) return;
  retry?.classList.add("hidden");
  try {
    var res = await authenticatedFetch("/student/onboarding/levels");
    var data = await parseResponse(res);
    var items = data.levels || data || [];
    sel.dataset.loadError = "false";
    sel.innerHTML =
      '<option value="">Seviye seçin…</option>' +
      items
        .map(function (l) {
          return '<option value="' + l.id + '">' + escapeHtml(l.name) + "</option>";
        })
        .join("");
    retry?.classList.add("hidden");
  } catch (_e) {
    void _e;
    sel.dataset.loadError = "true";
    sel.innerHTML = '<option value="">Seviyeler yüklenemedi — tekrar dene</option>';
    retry?.classList.remove("hidden");
  }
}

async function saveOnboardingStep() {
  if (onboardingStep === 1) {
    var name = $("onboard-displayName").value.trim();
    var by = $("onboard-birthYear").value.trim();
    if (!name) throw new Error("Ad gerekli");
    var payload = { displayName: name };
    if (by) payload.birthYear = Number(by);
    var res = await authenticatedFetch("/student/profile", {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    await parseResponse(res);
    var age = by ? new Date().getFullYear() - Number(by) : 25;
    $("onboard-parental-wrap").classList.toggle("hidden", age >= 18);
  } else if (onboardingStep === 2) {
    if ($("onboard-level").dataset.loadError === "true") {
      await loadOnboardingLevels();
      if ($("onboard-level").dataset.loadError === "true") throw new Error("Seviyeler yüklenemedi");
    }
    var levelId = $("onboard-level").value;
    if (!levelId) throw new Error("Sınıf seviyesi gerekli");
    if (!onboardingSelectedGoal) throw new Error("Öğrenme amacı seçin");
    var res2 = await authenticatedFetch("/student/profile", {
      method: "PATCH",
      body: JSON.stringify({ currentLevelId: levelId, learningGoal: onboardingSelectedGoal }),
    });
    await parseResponse(res2);
  } else if (onboardingStep === 3) {
    if (!$("onboard-consent-terms").checked || !$("onboard-consent-data").checked)
      throw new Error("Gerekli onaylar verilmeli");
    // grant consents
    await authenticatedFetch("/student/consents", {
      method: "POST",
      body: JSON.stringify({ type: "TERMS_OF_SERVICE", version: "v1" }),
    }).then(function (r) {
      return parseResponse(r);
    });
    await authenticatedFetch("/student/consents", {
      method: "POST",
      body: JSON.stringify({ type: "DATA_PROCESSING", version: "v1" }),
    }).then(function (r) {
      return parseResponse(r);
    });
    if (
      !$("onboard-parental-wrap").classList.contains("hidden") &&
      $("onboard-consent-parental").checked
    ) {
      await authenticatedFetch("/student/consents", {
        method: "POST",
        body: JSON.stringify({ type: "PARENTAL_CONSENT", version: "v1" }),
      }).then(function (r) {
        return parseResponse(r);
      });
    }
  }
}

function setupOnboardingEvents() {
  var next = $("onboarding-next");
  var prev = $("onboarding-prev");
  var complete = $("onboarding-complete");
  if (next)
    next.addEventListener("click", async function () {
      var errEl = $("onboarding-error");
      errEl.classList.add("hidden");
      next.disabled = true;
      next.setAttribute("aria-busy", "true");
      try {
        await saveOnboardingStep();
        onboardingStep++;
        updateOnboardingStep();
      } catch (e) {
        errEl.textContent = formatStudentError(e, "Bu adım kaydedilemedi. Tekrar deneyebilirsin.");
        errEl.classList.remove("hidden");
      } finally {
        next.disabled = false;
        next.removeAttribute("aria-busy");
      }
    });
  if (prev)
    prev.addEventListener("click", function () {
      if (onboardingStep > 1) {
        onboardingStep--;
        updateOnboardingStep();
      }
    });
  if (complete)
    complete.addEventListener("click", async function () {
      var errEl = $("onboarding-error");
      errEl.classList.add("hidden");
      complete.disabled = true;
      complete.setAttribute("aria-busy", "true");
      try {
        await saveOnboardingStep();
        var res = await authenticatedFetch("/student/onboarding/complete", {
          method: "POST",
          body: JSON.stringify({}),
        });
        await parseResponse(res);
        $("onboarding-step-3").classList.add("hidden");
        $("onboarding-ready").classList.remove("hidden");
        $("onboarding-prev").classList.add("hidden");
        $("onboarding-next").classList.add("hidden");
        $("onboarding-complete").classList.add("hidden");
        $("onboarding-step-num").textContent = "✓";
        recordPilotTelemetry("ONBOARDING_COMPLETED");
      } catch (e) {
        errEl.textContent = formatStudentError(
          e,
          "Onboarding tamamlanamadı. Tekrar deneyebilirsin.",
        );
        errEl.classList.remove("hidden");
      }
      complete.disabled = false;
      complete.removeAttribute("aria-busy");
    });
  $("onboarding-retry-load")?.addEventListener("click", function () {
    void maybeShowOnboarding();
  });
  $("onboarding-level-retry")?.addEventListener("click", function () {
    void loadOnboardingLevels();
  });
  for (var btn of document.querySelectorAll(".goal-card")) {
    btn.addEventListener("click", function (e) {
      onboardingSelectedGoal = e.currentTarget.dataset.goal;
      for (var b of document.querySelectorAll(".goal-card")) {
        var selected = b === e.currentTarget;
        b.classList.toggle("active", selected);
        b.setAttribute("aria-checked", String(selected));
      }
      e.currentTarget.focus();
    });
  }
  var quick = $("onboard-quickstart");
  if (quick)
    quick.addEventListener("click", async function () {
      quick.disabled = true;
      quick.setAttribute("aria-busy", "true");
      quick.textContent = "Hazırlanıyor…";
      try {
        var res = await authenticatedFetch("/student/onboarding/quick-start");
        var data = await parseResponse(res);

        // Prefer the student's current published learning-path station. The
        // first station is a lesson, so the onboarding flow teaches before it
        // asks the student to practise or answer assessment questions.
        if (data.contentVersionId && (data.type === "TEACHING" || data.type === "SMALL_STUDY")) {
          if (!data.stepId) throw new Error("İlk öğrenme adımı bulunamadı");
          activeLearningStepNode = {
            id: data.stepId,
            type: data.type,
            title: data.title || "Öğrenme adımı",
            templateVersionId: data.templateVersionId,
            contentVersionId: data.contentVersionId,
            assessmentId: data.assessmentId,
            status: "active",
          };
          learningPathEntryMode = true;
          navigate("lessons");
          return;
        }
        if (data.assessmentId && !data.templateVersionId) {
          void window.startTodayAssessment(data.assessmentId);
          return;
        }
        if (!data.templateVersionId) throw new Error("Uygun egzersiz bulunamadı");
        var startRes = await authenticatedFetch("/student/exercises/start", {
          method: "POST",
          body: JSON.stringify({
            templateVersionId: data.templateVersionId,
            clientSessionId: "onboard-" + Date.now(),
          }),
        });
        var started = await parseResponse(startRes);
        if (!started.sessionId) throw new Error("İlk çalışma başlatılamadı");
        exerciseRequestedSessionId = started.sessionId;
        if (typeof rememberExerciseSession === "function")
          rememberExerciseSession(started.sessionId);
        recordPilotTelemetry(
          "EXERCISE_STARTED",
          { sessionId: started.sessionId },
          "first-training-started",
        );
        navigate("exercise");
        // trigger exercise load if needed
        if (typeof loadExercisePage === "function") void loadExercisePage();
      } catch (_e) {
        void _e;
        showOnboardingError("İlk çalışman başlatılamadı. Tekrar deneyebilirsin.", false);
      } finally {
        quick.disabled = false;
        quick.removeAttribute("aria-busy");
        quick.textContent = "Hızlı Başla →";
      }
    });
  var place = $("onboard-placement");
  if (place)
    place.addEventListener("click", async function () {
      place.disabled = true;
      place.setAttribute("aria-busy", "true");
      place.textContent = "Hazırlanıyor…";
      try {
        var res = await authenticatedFetch("/student/onboarding/placement");
        var data = await parseResponse(res);
        if (!data.assessmentId) {
          showOnboardingNotice(
            "Seviye ölçümü şu anda kullanıma açık değil. Hızlı Başla ile ilk öğrenme adımına geçebilirsin.",
          );
          return;
        }
        var startRes = await authenticatedFetch(
          "/student/assessments/" + data.assessmentId + "/start",
          {
            method: "POST",
            body: JSON.stringify({}),
          },
        );
        var started = await parseResponse(startRes);
        if (!started.sessionId) throw new Error("Seviye ölçümü başlatılamadı");
        exerciseRequestedSessionId = started.sessionId;
        if (typeof rememberExerciseSession === "function")
          rememberExerciseSession(started.sessionId);
        recordPilotTelemetry(
          "ASSESSMENT_STARTED",
          { sessionId: started.sessionId },
          "placement-started",
        );
        navigate("exercise");
      } catch (_e) {
        void _e;
        showOnboardingError("Seviye ölçümü başlatılamadı. Tekrar deneyebilirsin.", false);
      } finally {
        place.disabled = false;
        place.removeAttribute("aria-busy");
        place.textContent = "Seviyemi Ölç";
      }
    });
}
void setupOnboardingEvents();

// ---------- Ders deneyimi ----------

function learningPathProgressLabel(node) {
  const position = Number(node?.learningPathPosition || 0);
  const total = Number(node?.learningPathTotal || 0);
  return position > 0 && total > 0 ? `${position} / ${total}` : null;
}

function learningPathTargetWithProgress(current, target, direction) {
  const currentPosition = Number(current?.learningPathPosition || 0);
  if (!target || currentPosition <= 0) return target;
  return {
    ...target,
    learningPathPosition: currentPosition + (direction === "previous" ? -1 : 1),
    learningPathTotal: current.learningPathTotal,
  };
}

function syncLearningPathView(
  focused = Boolean($("page-lessons")?.classList?.contains("is-focused-lesson")),
) {
  const page = $("page-lessons");
  const switcher = $("learning-path-view-switch");
  const mapView = $("learning-path-map-view");
  const listView = $("learning-path-list-view");
  const transitionPending = Boolean(
    learningPathContinuation?.scope === insightScope() &&
    !learningPathContinuation.ready &&
    !learningPathTransitionRetryAction,
  );
  page?.classList.toggle("show-map", !focused && learningPathViewMode === "map");
  page?.classList.toggle("show-list", !focused && learningPathViewMode === "list");
  switcher?.classList.toggle("hidden", focused);
  mapView?.classList.toggle("hidden", focused || learningPathViewMode !== "map");
  listView?.classList.toggle("hidden", !focused && learningPathViewMode !== "list");
  for (const button of switcher?.querySelectorAll?.("[data-learning-path-view]") || []) {
    const selected = !focused && button.dataset.learningPathView === learningPathViewMode;
    button.setAttribute("aria-pressed", String(selected));
    button.disabled = button.dataset.learningPathView === "list" && transitionPending;
  }
}

function scrollLearningPathViewToTop() {
  if (typeof window.scrollTo !== "function") return;
  const rootStyle = document.documentElement?.style;
  const previousBehavior = rootStyle?.scrollBehavior;
  if (rootStyle) rootStyle.scrollBehavior = "auto";
  window.scrollTo(0, 0);
  if (rootStyle) rootStyle.scrollBehavior = previousBehavior || "";
}

function setLearningPathView(view) {
  if (
    !new Set(["map", "list"]).has(view) ||
    $("page-lessons")?.classList?.contains("is-focused-lesson")
  )
    return false;
  if (
    view === "list" &&
    learningPathContinuation?.scope === insightScope() &&
    !learningPathContinuation.ready &&
    !learningPathTransitionRetryAction
  )
    return false;
  const changed = learningPathViewMode !== view;
  learningPathViewMode = view;
  syncLearningPathView(false);
  if (!changed || currentPage !== "lessons") return true;
  learningPathNavigationRevision++;
  if (view === "map") void loadLearningPath();
  else {
    scrollLearningPathViewToTop();
    void loadLessons({ scrollToTop: true });
  }
  return true;
}

function setLessonPageMode(focused) {
  $("page-lessons")?.classList.toggle("is-focused-lesson", focused);
  $("lesson-layout")?.classList.toggle("is-learning-path", focused);
  $("lesson-list-panel")?.classList.toggle("hidden", focused);
  $("lessons-refresh")?.classList.toggle("hidden", focused);
  $("learning-path-course-summary")?.classList.toggle("hidden", focused);
  const heading = $("lessons-heading");
  const description = $("lessons-description");
  const eyebrow = $("lessons-eyebrow");
  const listTitle = $("lesson-list-title");
  if (eyebrow) eyebrow.textContent = focused ? "ÖĞRENME ADIMI" : "ÖĞRENME YOLU";
  if (heading) heading.textContent = focused ? "Öğrenme adımı" : "Öğrenme Yolu";
  if (description) {
    description.textContent = focused
      ? "Bu adımı tamamla; ardından sıradaki durağa geç."
      : "Bölümünü seç, adımlarını sırayla tamamla.";
  }
  if (listTitle) listTitle.textContent = "Bölümler";
  syncLearningPathView(focused);
}

function learningPathAdjacentSteps(nodes, currentStepId) {
  const ordered = Array.isArray(nodes) ? nodes.filter(Boolean) : [];
  const currentIndex = ordered.findIndex((node) => node.id === currentStepId);
  if (currentIndex < 0) return { previousStep: null, nextStep: null };
  const isAvailable = (node) =>
    node && ["active", "completed", "available"].includes(node.status) ? node : null;
  return {
    previousStep: isAvailable(ordered[currentIndex - 1]),
    nextStep: isAvailable(ordered[currentIndex + 1]),
  };
}

function normalizeLearningPathNavigation(navigation, learningStep) {
  if (!navigation || !learningStep?.id) return { previousStep: null, nextStep: null };
  const previousStep = navigation.previousStep || null;
  const nextStep = navigation.nextStep || null;
  const bounded = learningPathAdjacentSteps(
    [previousStep, learningStep, nextStep],
    learningStep.id,
  );
  return {
    previousStep: bounded.previousStep?.id === previousStep?.id ? previousStep : null,
    nextStep: bounded.nextStep?.id === nextStep?.id ? nextStep : null,
  };
}

function renderFocusedLesson(lesson, learningStep, serverNavigation) {
  const detail = $("lesson-detail");
  if (!detail) return false;
  const completed = Boolean(lesson?.completion?.completed);
  const lessonType = learningStep?.type === "SMALL_STUDY" ? "SMALL_STUDY" : "TEACHING";
  const stepTypeLabel = lessonType === "SMALL_STUDY" ? "Kısa çalışma" : "Öğretim";
  const progressLabel = learningPathProgressLabel(learningStep);
  const navigation = normalizeLearningPathNavigation(serverNavigation, learningStep);
  const canNavigateAdjacentSteps =
    String(learningStep?.status || "").toLowerCase() === "completed" ||
    lesson?.completion?.completed === true;
  const navigationMarkup =
    canNavigateAdjacentSteps && (navigation.previousStep || navigation.nextStep)
      ? `<nav class="lesson-navigation" aria-label="Öğrenme yolu gezinmesi">
          ${navigation.previousStep ? '<button type="button" class="btn btn-secondary" data-learning-step-previous><span class="btn-label">Önceki</span></button>' : ""}
          ${navigation.nextStep ? '<button type="button" class="btn btn-primary" data-learning-step-next><span class="btn-label">Sonraki</span></button>' : ""}
        </nav>`
      : "";
  detail.innerHTML = lesson
    ? `
    <article class="station-lesson-v2 station-lesson-v2--${lessonType.toLowerCase()}">
      <header class="station-lesson-heading">
        <div class="station-lesson-meta">
          <span class="station-lesson-type">${escapeHtml(stepTypeLabel)}</span>
          <span class="station-lesson-unit">${escapeHtml(studentFacingLearningPathLabel(learningStep?.unitTitle || "Öğrenme yolu"))}</span>
          ${progressLabel ? `<span class="learning-path-step-progress" aria-label="Öğrenme yolu ilerlemesi">${escapeHtml(progressLabel)}</span>` : ""}
        </div>
        <h3 class="station-lesson-title">${escapeHtml(lesson.title)}</h3>
        <p class="lesson-objective"><span class="station-lesson-objective-label">Bu adımda</span>${escapeHtml(lesson.objective)}</p>
      </header>
      <section class="station-lesson-section station-lesson-section--explanation"><h4>Kısa anlatım</h4><p>${escapeHtml(lesson.explanation)}</p></section>
      <section class="station-lesson-section station-lesson-section--example"><h4>Örnek</h4><p>${escapeHtml(lesson.workedExample)}</p></section>
      <section class="station-lesson-section station-lesson-section--practice"><h4>Şimdi sen düşün</h4><p>${escapeHtml(lesson.guidedPractice)}</p></section>
      <div class="lesson-actions station-lesson-actions">
        ${completed ? '<span class="lesson-completed-state" role="status">✓ Bu adım tamamlandı</span>' : '<button type="button" class="btn btn-primary" data-learning-step-complete>Dersi tamamla <span aria-hidden="true">→</span></button>'}
        <button type="button" class="btn btn-secondary" data-learning-step-back>Yol haritasına dön</button>
      </div>
      <p id="lesson-detail-status" class="muted" role="status" aria-live="polite"></p>
      ${navigationMarkup}
    </article>`
    : '<p class="muted">Bu öğrenme adımı için yayınlanmış ders bulunamadı.</p>';
  return true;
}

function renderLearningPathTerminalStep(node) {
  const detail = $("lesson-detail");
  if (!detail) return false;
  const position = learningPathProgressLabel(node);
  detail.innerHTML = `
    <div class="learning-path-terminal" role="status" aria-live="polite">
      <span class="learning-path-terminal-icon" aria-hidden="true">✓</span>
      <p class="insight-eyebrow">ÖĞRENME YOLU · SON DURAK</p>
      <h3>Bu öğrenme döngüsünü tamamladın</h3>
      <p>${position ? `${escapeHtml(position)} adımı tamamladın. ` : ""}Yeni bir öğrenme döngüsü açıldığında yoluna buradan devam edeceksin.</p>
      <div class="lesson-actions">
        <button type="button" class="btn btn-secondary" data-learning-step-back>Yol haritasına dön</button>
        <button type="button" class="btn btn-primary" data-learning-terminal-complete>Öğrenme yolunu tamamla <span aria-hidden="true">→</span></button>
      </div>
      <p id="lesson-detail-status" class="muted" role="status" aria-live="polite"></p>
    </div>`;
  return true;
}

function learningPathStepApi(stepId, suffix, options) {
  options = options || {};
  const { navigationFromStepId, ...requestOptions } = options;
  const query = navigationFromStepId
    ? "?fromStepId=" + encodeURIComponent(navigationFromStepId)
    : "";
  return authenticatedFetch(
    "/student/learning-path/steps/" +
      encodeURIComponent(stepId) +
      "/lesson" +
      (suffix || "") +
      query,
    Object.assign({}, requestOptions, {
      headers: Object.assign(
        {},
        requestOptions.method && requestOptions.method !== "GET" ? csrfHeaders() : {},
        requestOptions.headers || {},
      ),
    }),
  );
}

async function loadFocusedLearningPathStep(transitionRevision = null) {
  const status = $("lessons-status");
  const error = $("lessons-error");
  const detail = $("lesson-detail");
  const layout = $("lesson-layout");
  if (currentPage !== "lessons") return;
  if (transitionRevision !== null && !ownsStationTransition(transitionRevision, "lessons")) return;
  if (!status) {
    if (transitionRevision !== null) {
      if (error) {
        error.textContent =
          "Öğrenme adımı ekranı açılamadı. Yol haritasına dönüp tekrar deneyebilirsin.";
        error.classList.remove("hidden");
      }
      hideStationTransitionOverlay(transitionRevision);
    }
    return;
  }
  const loadRevision = ++learningPathFocusedLessonRevision;
  const mayCommit = () =>
    loadRevision === learningPathFocusedLessonRevision &&
    currentPage === "lessons" &&
    (transitionRevision === null || ownsStationTransition(transitionRevision, "lessons"));
  if (layout) layout.classList.remove("hidden");
  setLessonPageMode(true);
  if (detail) detail.innerHTML = "";
  status.textContent = "Sıradaki öğrenme adımın hazırlanıyor…";
  error?.classList.add("hidden");
  try {
    if (!activeLearningStepNode) {
      const path = await insightApi("learning-path");
      if (!mayCommit()) return;
      activeLearningStepNode = activeLearningPathNodeFromData(path);
    }
    let node = activeLearningStepNode;
    if (!mayCommit()) return;
    if (!node) {
      activeLearningStepNavigation = null;
      status.textContent = "Öğrenme yolundaki tüm durakları tamamladın.";
      const rendered = renderFocusedLesson(null, null);
      if (transitionRevision !== null) {
        if (!rendered) {
          if (error) {
            error.textContent =
              "Öğrenme yolu ekranı açılamadı. Yol haritasına dönüp tekrar deneyebilirsin.";
            error.classList.remove("hidden");
          }
        }
        hideStationTransitionOverlay(transitionRevision);
      }
      return;
    }
    if (node.type === "NEXT_LEARNING") {
      const rendered = renderLearningPathTerminalStep(node);
      status.textContent = "";
      if (transitionRevision !== null && !rendered && error) {
        error.textContent = "Öğrenme adımı açılamadı. Yol haritasına dönüp tekrar deneyebilirsin.";
        error.classList.remove("hidden");
      }
      if (transitionRevision !== null) hideStationTransitionOverlay(transitionRevision);
      return;
    }
    if (node.type !== "TEACHING" && node.type !== "SMALL_STUDY") {
      status.textContent = "";
      await startLearningPathNode(node, null);
      return;
    }
    const data = await parseResponse(
      await learningPathStepApi(node.id, "", {
        navigationFromStepId: activeLearningStepNavigationFromStepId,
      }),
    );
    if (!mayCommit() || activeLearningStepNode?.id !== node.id) return;
    const learningStep = { ...node, ...(data?.learningStep || {}) };
    activeLearningStepNode = learningStep;
    activeLearningStepNavigation = normalizeLearningPathNavigation(data?.navigation, learningStep);
    activeLearningStepNavigationFromStepId = null;
    const rendered = renderFocusedLesson(
      data?.lesson || null,
      learningStep,
      activeLearningStepNavigation,
    );
    status.textContent = "";
    if (transitionRevision !== null && !rendered && error) {
      error.textContent = "Öğrenme adımı açılamadı. Yol haritasına dönüp tekrar deneyebilirsin.";
      error.classList.remove("hidden");
    }
    if (transitionRevision !== null) hideStationTransitionOverlay(transitionRevision);
  } catch (err) {
    if (!mayCommit()) return;
    status.textContent = "";
    if (error) {
      error.textContent = formatStudentError(
        err,
        "Öğrenme adımı yüklenemedi. Tekrar deneyebilirsin.",
      );
      error.classList.remove("hidden");
    }
    if (transitionRevision !== null) hideStationTransitionOverlay(transitionRevision);
  }
}

function setLearningPathTransitionStatus(
  message,
  { retry = false, error = false, retryAction = null, retryLabel = null } = {},
) {
  const status = $("learning-path-transition-status");
  const retryButton = $("learning-path-transition-retry");
  if (status) {
    status.textContent = message || "";
    status.classList.toggle("hidden", !message);
    status.classList.toggle("error", error);
  }
  retryButton?.classList.toggle("hidden", !retry);
  if (retry) {
    learningPathTransitionRetryAction = retryAction || "reconcile";
    if (retryButton && retryLabel) retryButton.textContent = retryLabel;
  } else {
    learningPathTransitionRetryAction = null;
    if (retryButton) retryButton.textContent = "Yeni öğrenme yolunu tekrar kontrol et";
  }
  if (typeof syncLearningPathView === "function") syncLearningPathView();
}

function clearLearningPathTransitionStatus() {
  setLearningPathTransitionStatus("");
}

function retryLearningPathTransition() {
  if (learningPathContinuation?.starting) return;
  if (learningPathTransitionRetryAction === "start") {
    const continuation = learningPathContinuation;
    if (
      !continuation?.targetNode ||
      continuation.starting ||
      continuation.scope !== insightScope() ||
      !isLearningPathMapPage()
    )
      return;
    continuation.starting = true;
    setLearningPathTransitionStatus("Sıradaki istasyon açılıyor…");
    void startLearningPathNode(continuation.targetNode, null, continuation.fromId, {
      continuation,
    });
    return;
  }
  if (learningPathTransitionRetryAction === "refresh") {
    void loadLearningPath();
    return;
  }
  void retryPendingLearningPathReconcile();
}

async function reconcileP0ToP1(p0LearningPathId) {
  return parseResponse(
    await authenticatedFetch("/student/learning-path/p1/reconcile", {
      method: "POST",
      body: JSON.stringify({ p0LearningPathId }),
    }),
  );
}

async function reconcileP1ToNextCycle(p1LearningPathId) {
  return parseResponse(
    await authenticatedFetch("/student/learning-path/p1/cycle/reconcile", {
      method: "POST",
      body: JSON.stringify({ p1LearningPathId }),
    }),
  );
}

function p1CycleTransitionReviewMessage(result) {
  switch (result?.readiness?.status) {
    case "CURRENT_CYCLE_NOT_COMPLETED":
      return "Bu öğrenme döngüsünün tüm adımları henüz tamamlanmadı. İlerlemen korunuyor; eksik adımlar tamamlandığında yeniden kontrol edilecek.";
    case "NEXT_CYCLE_UNAVAILABLE":
      return "Bu öğrenme döngüsü tamamlandı. Sonraki bölüm yayınlandığında yoluna buradan devam edeceksin; ilerlemen korunuyor.";
    case "ACTIVE_P1_ROUTE_CONFLICT":
      return "Başka bir öğrenme döngün hâlâ etkin. İlerlemen korunuyor; ikinci bir döngü açılmadan önce etkin yolun kontrol edilmesi gerekiyor.";
    case "NEXT_CYCLE_REQUIRES_REVIEW":
      return "Sonraki öğrenme döngüsü daha önce duraklatılmış veya yeniden yönlendirilmiş. İlerlemen korunuyor; bu kayıt incelenmeden yeniden açılmayacak.";
    default:
      return "Bu öğrenme döngüsünün sonraki adımı şu anda hazır değil. İlerlemen korunuyor; daha sonra yeniden kontrol edilecek.";
  }
}

function p1TransitionReviewMessage(result) {
  switch (result?.readiness?.status) {
    case "P0_GRAPH_NOT_READY":
      return "Öğrenme yolunun 22 istasyonluk içeriği şu anda doğrulanamadı. İlerlemelerin korunuyor; daha sonra tekrar deneyebilirsin.";
    case "P0_LEVEL_SCOPE_NOT_READY":
      return "Öğrenme yolunun seviye kapsamı doğrulanamadı. İlerlemelerin korunuyor; yeni yol açılmadan önce kayıtlar güvenle yeniden kontrol edilecek.";
    case "P0_NOT_COMPLETED":
      return "Öğrenme yolundaki 22 istasyon henüz tamamlanmadı. Eksik adımları tamamladığında yeni öğrenme yolu yeniden kontrol edilecek.";
    case "FINAL_MEASUREMENT_MISSING":
      return "22 istasyon tamamlandı; son ölçüm sonucu henüz bulunamadı. Ölçme-Değerlendirme sonucu oluştuğunda yeni öğrenme yolu açılabilir.";
    case "P1_CURRICULUM_UNAVAILABLE":
      return "P0 ve ölçüm tamamlandı; uygun yeni öğrenme yolu veya ilk istasyon şu anda yayınlanmış değil.";
    case "MEASUREMENT_REVIEW_REQUIRED":
      return "P0 tamamlandı; ölçüm sonucu otomatik yeni öğrenme yolu seçimi için henüz yeterli değil. Ölçüm incelemesi tamamlanmadan yeni yol açılmadı.";
    default:
      return "Yeni öğrenme yolu şu anda açılamadı. Mevcut ilerlemen korunuyor; daha sonra tekrar deneyebilirsin.";
  }
}

function isUsableLearningPathNode(node) {
  if (!node?.id || node.status !== "active") return false;
  if (node.type === "TEACHING") {
    return Boolean(node.contentVersionId);
  }
  if (node.type === "SMALL_STUDY") {
    return Boolean(node.contentVersionId || node.templateVersionId);
  }
  if (node.type === "PRACTICE" || node.type === "REINFORCEMENT") {
    return Boolean(node.templateVersionId);
  }
  if (node.type === "ASSESSMENT") return Boolean(node.assessmentId);
  return node.type !== "NEXT_LEARNING";
}

async function openAssignedP1FirstStep() {
  const path = await freshLearningPathForTransition();
  const node = activeLearningPathNodeFromData(path);
  if (!node || !String(node.learningPathCode || "").startsWith("EDUCATION_V2_P1_")) {
    throw new Error("Yeni öğrenme yolunun ilk istasyonu henüz hazır değil.");
  }
  if (!isUsableLearningPathNode(node)) {
    throw new Error("Yeni öğrenme yolunun ilk istasyonu henüz kullanıma hazır değil.");
  }
  activeLearningStepNode = node;
  learningPathEntryMode = true;
  await startLearningPathNode(node, null);
}

async function finishP1Reconcile(p0LearningPathId, result) {
  const assigned = result?.outcome === "ASSIGNED" || result?.outcome === "ALREADY_ASSIGNED";
  if (assigned) {
    pendingP1Reconcile = null;
    try {
      await openAssignedP1FirstStep();
      clearLearningPathTransitionStatus();
      return;
    } catch {
      // The assignment is durable; keep the retry idempotent if the fresh
      // path read or first-station opening is temporarily unavailable.
      pendingP1Reconcile = { p0LearningPathId };
    }
  } else if (result?.outcome === "REVIEW_REQUIRED") {
    pendingP1Reconcile = null;
  }

  resetInsights();
  learningPathEntryMode = false;
  activeLearningStepNode = null;
  activeLearningStepNavigation = null;
  activeLearningStepNavigationFromStepId = null;
  navigate("dashboard");
  if (result?.outcome === "REVIEW_REQUIRED") {
    setLearningPathTransitionStatus(p1TransitionReviewMessage(result), { error: true });
  } else if (pendingP1Reconcile) {
    setLearningPathTransitionStatus(
      "P0 tamamlandı. Yeni öğrenme yolun hazırlanıyor; bağlantı düzelince tekrar kontrol edebilirsin.",
      { retry: true, error: true },
    );
  } else {
    setLearningPathTransitionStatus(
      "P0 tamamlandı. Yeni öğrenme yolunun ilk istasyonu henüz kullanıma hazır değil.",
      { error: true },
    );
  }
}

async function retryPendingP1Reconcile() {
  const pending = pendingP1Reconcile;
  const button = $("learning-path-transition-retry");
  if (!pending || !button) return;
  setAsyncButtonState(button, true, "Kontrol ediliyor…");
  setLearningPathTransitionStatus("Yeni öğrenme yolun kontrol ediliyor…");
  try {
    const result = await reconcileP0ToP1(pending.p0LearningPathId);
    await finishP1Reconcile(pending.p0LearningPathId, result);
  } catch {
    resetInsights();
    setLearningPathTransitionStatus(
      "Yeni öğrenme yolu şu anda kontrol edilemedi. İlerlemelerin kaybolmadı; tekrar deneyebilirsin.",
      { retry: true, error: true },
    );
  } finally {
    setAsyncButtonState(button, false, "Kontrol ediliyor…");
  }
}

async function retryPendingP1CycleReconcile() {
  const pending = pendingP1CycleReconcile;
  const button = $("learning-path-transition-retry");
  if (!pending || !button) return;
  setAsyncButtonState(button, true, "Kontrol ediliyor…");
  setLearningPathTransitionStatus("Öğrenme döngüsünün sonraki adımı kontrol ediliyor…");
  try {
    const result = await reconcileP1ToNextCycle(pending.p1LearningPathId);
    pendingP1CycleReconcile = null;
    if (result?.outcome === "ASSIGNED" || result?.outcome === "ALREADY_ASSIGNED") {
      resetInsights();
      navigate("dashboard");
      clearLearningPathTransitionStatus();
      return;
    }
    setLearningPathTransitionStatus(p1CycleTransitionReviewMessage(result), { error: true });
  } catch {
    setLearningPathTransitionStatus(
      "Sonraki öğrenme döngüsü şu anda kontrol edilemedi. İlerlemen korunuyor; tekrar deneyebilirsin.",
      { retry: true, error: true },
    );
  } finally {
    setAsyncButtonState(button, false, "Kontrol ediliyor…");
  }
}

async function retryPendingLearningPathReconcile() {
  if (pendingP1CycleReconcile) {
    await retryPendingP1CycleReconcile();
    return;
  }
  await retryPendingP1Reconcile();
}

async function completeLearningPathTerminalStep() {
  const node = activeLearningStepNode;
  const button = $("lesson-detail")?.querySelector("[data-learning-terminal-complete]");
  const status = $("lesson-detail-status");
  if (!node?.id || !button || button.disabled) return;
  const revision = learningPathNavigationRevision;
  const scope = insightScope();
  setAsyncButtonState(button, true, "Tamamlanıyor…");
  if (status) status.textContent = "Son durak tamamlanıyor…";
  try {
    const response = await authenticatedFetch(
      "/student/learning-path/steps/" + encodeURIComponent(node.id) + "/complete",
      {
        method: "POST",
        body: "{}",
      },
    );
    await parseResponse(response);
    if (revision !== learningPathNavigationRevision || scope !== insightScope()) return;
    let reconcileResult = null;
    if (node.learningPathId && String(node.learningPathCode || "").startsWith("EDUCATION_V2_P0_")) {
      try {
        reconcileResult = await reconcileP0ToP1(node.learningPathId);
      } catch {
        // P0 completion is authoritative. A transient P1 recommendation
        // failure must not roll back or hide the completed P0 terminal step.
        pendingP1Reconcile = { p0LearningPathId: node.learningPathId };
      }
    }
    if (revision !== learningPathNavigationRevision || scope !== insightScope()) return;
    if (reconcileResult) pendingP1Reconcile = null;
    returnToLearningPathAfterStep(node);
    if (reconcileResult?.outcome === "REVIEW_REQUIRED") {
      setLearningPathTransitionStatus(p1TransitionReviewMessage(reconcileResult), { error: true });
    }
    if (pendingP1Reconcile) {
      setLearningPathTransitionStatus(
        "P0 tamamlandı. Yeni öğrenme yolu hazırlanırken bağlantı sorunu oluştu; tekrar deneyebilirsin.",
        { retry: true, error: true },
      );
    }
  } catch (error) {
    setAsyncButtonState(button, false, "Tamamlanıyor…");
    if (status) status.textContent = formatStudentError(error, "Son durak tamamlanamadı.");
  }
}

async function recoverCompletedP1CycleOnLearningPathLoad(
  data,
  timingSequence = learningPathTimingSequence,
) {
  const plannedNext = data?.routeContinuation?.futureCycles?.[0];
  if (plannedNext && (!plannedNext.publicationApproved || !plannedNext.graphAvailable)) return data;
  const groups =
    Array.isArray(data?.paths) && data.paths.length
      ? data.paths
      : data?.path
        ? [{ path: data.path, nodes: data.nodes || [] }]
        : [];
  const completedCycle = [...groups].reverse().find(function (group) {
    const code = String(group?.path?.code || "");
    const nodes = Array.isArray(group?.nodes) ? group.nodes : [];
    return (
      code.startsWith("EDUCATION_V2_P1_") &&
      group.path.nextCycleCode &&
      ["ACTIVE", "COMPLETED"].includes(group.path.routeStatus) &&
      !groups.some((candidate) => candidate?.path?.code === group.path.nextCycleCode) &&
      group?.path?.id &&
      nodes.length > 0 &&
      nodes.every(function (node) {
        return node?.status === "completed";
      })
    );
  });
  if (!completedCycle) return data;

  let result;
  markLearningPathTiming("cycle-reconcile-start", timingSequence);
  try {
    result = await reconcileP1ToNextCycle(completedCycle.path.id);
  } catch {
    markLearningPathTiming("cycle-reconcile-end", timingSequence);
    measureLearningPathTiming(
      "cycle-reconcile",
      "cycle-reconcile-start",
      "cycle-reconcile-end",
      timingSequence,
    );
    pendingP1CycleReconcile = { p1LearningPathId: completedCycle.path.id };
    setLearningPathTransitionStatus(
      "Öğrenme döngüsünün sonraki adımı şu anda kontrol edilemedi. İlerlemen korunuyor; tekrar deneyebilirsin.",
      {
        retry: true,
        error: true,
        retryAction: "reconcile",
        retryLabel: "Sonraki adımı yeniden kontrol et",
      },
    );
    return data;
  }
  markLearningPathTiming("cycle-reconcile-end", timingSequence);
  measureLearningPathTiming(
    "cycle-reconcile",
    "cycle-reconcile-start",
    "cycle-reconcile-end",
    timingSequence,
  );
  if (result?.outcome === "ASSIGNED" || result?.outcome === "ALREADY_ASSIGNED") {
    markLearningPathTiming("cycle-refresh-start", timingSequence);
    try {
      return await insightApi("learning-path");
    } catch {
      setLearningPathTransitionStatus(
        "Sonraki öğrenme adımı hazır; yol güncellenemedi. İlerlemen korundu, yeniden deneyebilirsin.",
        {
          retry: true,
          error: true,
          retryAction: "refresh",
          retryLabel: "Öğrenme yolunu yeniden yükle",
        },
      );
      return data;
    } finally {
      markLearningPathTiming("cycle-refresh-end", timingSequence);
      measureLearningPathTiming(
        "cycle-refresh",
        "cycle-refresh-start",
        "cycle-refresh-end",
        timingSequence,
      );
    }
  }
  if (result?.outcome === "REVIEW_REQUIRED") {
    setLearningPathTransitionStatus(p1CycleTransitionReviewMessage(result), { error: true });
  }
  return data;
}

async function freshLearningPathForTransition() {
  resetInsights();
  return insightApi("learning-path");
}

async function navigateLearningPathAdjacent(direction) {
  const currentStepId = activeLearningStepNode?.id || null;
  const target =
    direction === "previous"
      ? activeLearningStepNavigation?.previousStep
      : activeLearningStepNavigation?.nextStep;
  const button = $("lesson-detail")?.querySelector(
    direction === "previous" ? "[data-learning-step-previous]" : "[data-learning-step-next]",
  );
  if (!target || !button) return;
  setAsyncButtonState(button, true, "Yükleniyor…");
  try {
    const targetWithProgress = learningPathTargetWithProgress(
      activeLearningStepNode,
      target,
      direction,
    );
    activeLearningStepNode = targetWithProgress;
    learningPathEntryMode = true;
    await startLearningPathNode(targetWithProgress, null, currentStepId);
  } catch (error) {
    setAsyncButtonState(button, false, "Yükleniyor…");
    const status = $("lesson-detail-status");
    if (status) status.textContent = formatStudentError(error, "Sonraki adım açılamadı.");
  }
}

async function completeFocusedLearningStep() {
  const node = activeLearningStepNode;
  const button = $("lesson-detail")?.querySelector("[data-learning-step-complete]");
  const status = $("lesson-detail-status");
  if (!node || !button || button.disabled) return;
  const revision = learningPathNavigationRevision;
  const scope = insightScope();
  beginLearningPathTiming();
  markLearningPathTiming("completion-request-start");
  setAsyncButtonState(button, true, "Yükleniyor…");
  if (status) status.textContent = "Adım tamamlanıyor…";
  try {
    const data = await parseResponse(
      await learningPathStepApi(node.id, "/complete", { method: "POST", body: "{}" }),
    );
    if (revision !== learningPathNavigationRevision || scope !== insightScope()) return;
    markLearningPathCompletionConfirmed();
    returnToLearningPathAfterStep(node, data?.nextStep || null);
  } catch (err) {
    setAsyncButtonState(button, false, "Yükleniyor…");
    if (status) {
      status.textContent = formatStudentError(err, "Ders tamamlanamadı. Tekrar deneyebilirsin.");
    }
  }
}

async function loadLessons({ scrollToTop = false } = {}) {
  const status = $("lessons-status");
  const error = $("lessons-error");
  if (!status) return;
  learningPathViewMode = "list";
  learningPathEntryMode = false;
  activeLearningStepNode = null;
  activeLearningStepNavigation = null;
  activeLearningStepNavigationFromStepId = null;
  setLessonPageMode(false);
  $("lesson-layout")?.classList.remove("hidden");
  const revision = learningPathNavigationRevision;
  const scope = insightScope();
  const isCurrent = () =>
    revision === learningPathNavigationRevision &&
    scope === insightScope() &&
    currentPage === "lessons" &&
    learningPathViewMode === "list" &&
    !learningPathEntryMode;
  status.textContent = "Öğrenme yolun yükleniyor…";
  status.classList.remove("hidden");
  error?.classList.add("hidden");
  try {
    const data = await insightApi("learning-path");
    if (!isCurrent()) return;
    renderLearningPathCourse(data);
    status.textContent = "";
    if (scrollToTop) scrollLearningPathViewToTop();
  } catch (err) {
    if (!isCurrent()) return;
    status.textContent = "";
    if (error) {
      error.textContent = formatStudentError(
        err,
        "Öğrenme yolu yüklenemedi. Tekrar deneyebilirsin.",
      );
      error.classList.remove("hidden");
    }
  }
}

function setupLessonEvents() {
  $("learning-path-view-switch")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-learning-path-view]");
    if (button && !button.disabled) setLearningPathView(button.dataset.learningPathView);
  });
  $("lessons-refresh")?.addEventListener("click", () => void loadLessons());
  $("lesson-list")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-learning-path-module]");
    if (!button) return;
    selectedLearningPathModuleKey = button.dataset.learningPathModule;
    for (const item of $("lesson-list").querySelectorAll("[data-learning-path-module]")) {
      const selected = item === button;
      item.classList.toggle("active", selected);
      item.setAttribute("aria-selected", String(selected));
    }
    renderLearningPathCourseModule(
      learningPathCourseModules.find((module) => module.key === selectedLearningPathModuleKey),
    );
  });
  $("lesson-detail")?.addEventListener("click", (event) => {
    const stepButton = event.target.closest("[data-learning-path-course-step]");
    if (stepButton && !stepButton.disabled) {
      const node = learningPathCourseModules
        .flatMap((module) => module.nodes)
        .find((item) => item.id === stepButton.dataset.nodeId);
      if (node) void startLearningPathNode(node, stepButton);
    }
  });
  $("lesson-detail")?.addEventListener("click", (event) => {
    if (event.target.closest("[data-learning-step-complete]")) void completeFocusedLearningStep();
    if (event.target.closest("[data-learning-terminal-complete]"))
      void completeLearningPathTerminalStep();
    if (event.target.closest("[data-learning-step-previous]"))
      void navigateLearningPathAdjacent("previous");
    if (event.target.closest("[data-learning-step-next]"))
      void navigateLearningPathAdjacent("next");
    if (event.target.closest("[data-learning-step-back]")) {
      learningPathEntryMode = false;
      activeLearningStepNode = null;
      activeLearningStepNavigation = null;
      activeLearningStepNavigationFromStepId = null;
      learningPathViewMode = "map";
      navigate("lessons");
    }
  });
}

// ---------- Navigasyon ----------

async function loadPlatformDashboardSummary() {
  if (currentPlatformRole !== "SUPER_ADMIN") return;
  const requestRevision = ++platformDashboardRequestRevision;
  const status = $("platform-dashboard-status");
  if (!status) return;

  status.textContent = "Son 30 günün yönetim verileri yükleniyor…";
  status.dataset.state = "loading";
  try {
    const to = new Date();
    const from = new Date(to);
    from.setDate(from.getDate() - 29);
    const query = new URLSearchParams({
      from: analyticsDateValue(from),
      to: analyticsDateValue(to),
    });
    const data = await parseResponse(
      await authenticatedFetch(`/admin/analytics/overview?${query.toString()}`, {
        cache: "no-store",
      }),
    );
    if (requestRevision !== platformDashboardRequestRevision) return;
    const overview = data?.overview;
    if (!overview) throw new Error("Yönetim özeti sunucudan alınamadı.");

    const setMetric = (id, value) => {
      const target = $(id);
      if (target) {
        target.textContent = Number.isFinite(value) ? value.toLocaleString("tr-TR") : "—";
      }
    };
    setMetric("platform-dashboard-registered-students", overview.registeredStudents);
    setMetric("platform-dashboard-active-students", overview.activeStudents);
    setMetric(
      "platform-dashboard-sessions",
      Number(overview.exerciseSessions || 0) + Number(overview.trainingSessions || 0),
    );
    setMetric("platform-dashboard-not-continued", overview.startedNotContinuedStudents);
    setMetric("platform-dashboard-technical-errors", overview.technicalErrors);

    const duration = $("platform-dashboard-duration");
    if (duration) duration.textContent = analyticsDuration(overview.averageExerciseDurationMs);
    const sessionBreakdown = $("platform-dashboard-session-breakdown");
    if (sessionBreakdown) {
      sessionBreakdown.textContent =
        `${Number(overview.exerciseSessions || 0).toLocaleString("tr-TR")} egzersiz · ` +
        `${Number(overview.trainingSessions || 0).toLocaleString("tr-TR")} antrenman`;
    }
    status.textContent = `Son 30 gün · ${formatDateTime(data.period.from)} – ${formatDateTime(data.period.to)}`;
    status.dataset.state = "ready";
  } catch (error) {
    if (requestRevision !== platformDashboardRequestRevision) return;
    status.textContent = error?.message || "Yönetim özeti yüklenemedi. Yeniden deneyin.";
    status.dataset.state = "error";
  }
}

$("platform-dashboard-refresh")?.addEventListener("click", () => {
  void loadPlatformDashboardSummary();
});

const PAGES = [
  "dashboard",
  "organization-dashboard",
  "branch-dashboard",
  "analytics",
  "onboarding",
  "premium-info",
  "billing-account",
  "tenants",
  "users",
  "account-deletion-requests",
  "support-tickets",
  "students",
  "teachers",
  "branches",
  "classes",
  "academic-years",
  "contents",
  "questions",
  "curriculum-drafts",
  "templates",
  "exercise",
  "lessons",
  "skills",
  "levels",
  "teacher-classes",
  "assignments",
  "assessments",
  "progress",
  "badges",
  "settings",
];

const PLATFORM_PAGES = new Set([
  "dashboard",
  "tenants",
  "users",
  "account-deletion-requests",
  "support-tickets",
  "contents",
  "questions",
  "curriculum-drafts",
  "templates",
  "skills",
  "levels",
  "students",
  "analytics",
  "settings",
]);
const ORGANIZATION_ADMIN_PAGES = new Set([
  "organization-dashboard",
  "branches",
  "teachers",
  "students",
  "classes",
  "academic-years",
  "assignments",
  "analytics",
  "settings",
  "billing-account",
]);
const BRANCH_MANAGER_PAGES = new Set([
  "branch-dashboard",
  "branches",
  "teachers",
  "students",
  "classes",
  "assignments",
  "analytics",
  "settings",
]);
const TEACHER_PAGES = new Set(["teacher-classes", "assignments", "settings"]);
const LEARNER_PAGES = new Set([
  "dashboard",
  "onboarding",
  "premium-info",
  "billing-account",
  "exercise",
  "lessons",
  "assignments",
  "assessments",
  "progress",
  "badges",
  "settings",
]);

function roleHomePage() {
  if (isPlatformUser) return "dashboard";
  if (isBranchManagerUser) return "branch-dashboard";
  if (isOrganizationAdminUser) return "organization-dashboard";
  if (isTeacherUser) return "teacher-classes";
  return "dashboard";
}

function canAccessPage(page) {
  if (isPlatformUser === null) return true;
  if (page === "account-deletion-requests") return currentPlatformRole === "SUPER_ADMIN";
  if (page === "support-tickets") return currentPlatformRole === "SUPER_ADMIN";
  if (page === "curriculum-drafts") return currentPlatformRole === "SUPER_ADMIN";
  if (page === "premium-info") return isPersonalBillingUser;
  if (page === "billing-account") return isPersonalBillingUser || isOrganizationAdminUser;
  if (isPlatformUser) return PLATFORM_PAGES.has(page);
  if (isBranchManagerUser) return BRANCH_MANAGER_PAGES.has(page);
  if (isOrganizationAdminUser) return ORGANIZATION_ADMIN_PAGES.has(page);
  if (isTeacherUser) return TEACHER_PAGES.has(page);
  if (isLearnerShellUser) return LEARNER_PAGES.has(page);
  return false;
}

function studentBottomNavigationTarget(page, isLearningPathExercise) {
  if (page === "dashboard" || (page === "exercise" && !isLearningPathExercise)) return "dashboard";
  if (page === "lessons" || (page === "exercise" && isLearningPathExercise)) return "lessons";
  if (["assignments", "assessments", "badges", "settings"].includes(page)) return "settings";
  return page;
}

function updatePlatformAdminHeading(page) {
  const title = $("admin-page-title");
  const breadcrumb = $("admin-page-breadcrumb");
  if (!title || !breadcrumb) return;
  const navItem = [...document.querySelectorAll(".nav-item")].find(
    (item) => item.dataset.page === page,
  );
  const pageTitle =
    navItem?.querySelector(".nav-label")?.textContent?.trim() ||
    {
      settings: "Yönetici ayarları",
    }[page] ||
    "Yönetim";
  title.textContent = pageTitle;
  breadcrumb.textContent = `Yönetim Masası / ${pageTitle}`;
}

function setStudentBottomNavigation(page) {
  const activeTarget = studentBottomNavigationTarget(
    page,
    isPlatformUser === false && learningPathEntryMode,
  );
  for (const item of document.querySelectorAll("#student-bottom-nav .bottom-nav-item")) {
    const active = item.dataset.bottomPage === activeTarget;
    item.classList.toggle("active", active);
    item.toggleAttribute("aria-current", active);
    if (active) item.setAttribute("aria-current", "page");
  }
}

function navigate(
  page,
  {
    continuation = null,
    learningPathReturnPosition: returnPosition = null,
    stationTransitionRevision: transitionRevision = null,
  } = {},
) {
  if (!PAGES.includes(page)) return;
  if (!canAccessPage(page)) {
    const fallback = roleHomePage();
    if (fallback !== page) navigate(fallback);
    return;
  }
  if (page === "premium-info" && isPlatformUser !== false) return;
  if (page === "billing-account" && !canAccessPage(page)) return;

  if (transitionRevision !== null && !ownsStationTransition(transitionRevision, page)) return;
  if (stationTransitionOwner && stationTransitionOwner.revision !== transitionRevision) {
    hideStationTransitionOverlay(stationTransitionOwner.revision);
  }
  if (page !== "exercise") {
    exercisePageLoadRevision += 1;
    pendingExercisePageLoad = null;
  }

  uiMotion.cancel();
  learningPathNavigationRevision++;
  learningPathContinuation = continuation;
  const returnsToLearningPathMap =
    page === "dashboard" ||
    (page === "lessons" && learningPathViewMode === "map" && !learningPathEntryMode);
  learningPathReturnPosition =
    returnsToLearningPathMap && returnPosition?.scope === insightScope() ? returnPosition : null;
  if (page !== "dashboard") clearLearningPathTransitionStatus();
  else if (!continuation) clearLearningPathTransitionStatus();

  if (page !== "settings") {
    profileView = null;
    $("profile-deletion-confirm")?.close?.();
    $("profile-deletion-cancel-confirm")?.close?.();
  }
  currentPage = page;
  if (currentPlatformRole === "SUPER_ADMIN") updatePlatformAdminHeading(page);

  setUserMenuOpen(false);
  document.querySelector?.(".student-home-notifications")?.removeAttribute("open");
  for (const name of PAGES) {
    $("page-" + name)?.classList.toggle("hidden", name !== page);
  }
  for (const item of document.querySelectorAll(".nav-item")) {
    const active = item.dataset.page === page;
    item.classList.toggle("active", active);
    item.toggleAttribute("aria-current", active);
    if (active) item.setAttribute("aria-current", "page");
  }
  setStudentBottomNavigation(page);
  if (page === "dashboard") {
    if (Number.isFinite(learningPathReturnPosition?.viewportTop))
      restoreLearningPathVisualPosition(learningPathReturnPosition);
    if (isPlatformUser === false) recordPilotTelemetry("TODAY_OPENED", {}, "return-session");
    if (!isPlatformUser) {
      void loadLearningPath();
      void loadEntitlements();
    }
    if (currentPlatformRole === "SUPER_ADMIN") void loadPlatformDashboardSummary();
  } else if (page === "premium-info") {
    recordPremiumTelemetry("PREMIUM_INFO_VIEWED");
    void loadBillingCatalog();
    void loadBillingSubscription();
  } else if (page === "billing-account") {
    void loadBillingAccount();
  } else if (page === "settings") {
    openProfileView();
  } else if (page === "tenants") {
    void loadTenants();
  } else if (page === "users") {
    void loadUsers();
  } else if (page === "account-deletion-requests") {
    void loadAdminAccountDeletionRequests();
  } else if (page === "support-tickets") {
    void loadAdminSupportTickets();
  } else if (page === "students") {
    void loadStudents();
    void populateStudentTenantFilter();
  } else if (page === "teachers") {
    void loadTeachers();
    void populateTeacherTenantFilter();
  } else if (page === "branches") {
    void loadBranches();
    void populateBranchTenantFilter();
  } else if (page === "classes") {
    void loadClasses();
    void populateClassTenantFilter();
  } else if (page === "academic-years") {
    void loadAcademicYears();
  } else if (page === "contents") {
    void loadContents();
    void populateContentFilters();
  } else if (page === "questions") {
    void loadQuestions();
    void populateQuestionFilters();
  } else if (page === "curriculum-drafts") {
    void loadCurriculumDrafts();
  } else if (page === "templates") {
    void loadTemplates();
    void populateTemplateFilters();
  } else if (page === "exercise") {
    void loadExercisePage({ stationTransitionRevision: transitionRevision });
  } else if (page === "lessons") {
    if (isPlatformUser === false && learningPathEntryMode) {
      const lessonDetail = $("lesson-detail");
      if (lessonDetail) lessonDetail.innerHTML = "";
      const lessonStatus = $("lessons-status");
      if (lessonStatus) lessonStatus.textContent = "Sıradaki öğrenme adımın hazırlanıyor…";
      void loadFocusedLearningPathStep(transitionRevision);
    } else if (isStudentUser && learningPathViewMode === "map") {
      setLessonPageMode(false);
      if (Number.isFinite(learningPathReturnPosition?.viewportTop))
        restoreLearningPathVisualPosition(learningPathReturnPosition);
      void loadLearningPath();
    } else {
      void loadLessons();
    }
  } else if (page === "skills") {
    void loadSkills();
  } else if (page === "levels") {
    void loadLevels();
  } else if (page === "teacher-classes") {
    if (isTeacherUser) void loadTeacherManagedClasses();
  } else if (page === "assignments") {
    void loadAssignments();
  } else if (page === "organization-dashboard") {
    void loadManagementDashboard(page);
  } else if (page === "branch-dashboard") {
    void loadManagementDashboard(page);
  } else if (page === "analytics") {
    void loadAnalyticsPage();
  } else if (page === "assessments") {
    void loadAssessments();
  } else if (page === "progress") {
    if (isPlatformUser === false)
      recordPilotTelemetry("LEARNING_PATH_OPENED", {}, "progress-viewed");
    void loadProgress();
  } else if (page === "badges") {
    void loadGamification();
  }
  closeSidebar();
}

globalThis.__OKUPRATIK_NATIVE_BACK_HANDLER__ = () => {
  const fallbackPage = roleHomePage();
  if (currentPage && currentPage !== fallbackPage) navigate(fallbackPage);
  else {
    const appPlugin = globalThis.Capacitor?.registerPlugin?.("App");
    void appPlugin?.exitApp?.();
  }
};

function setUserMenuOpen(open) {
  const menu = $("user-menu");
  const toggle = $("user-menu-toggle");
  if (!menu || !toggle) return;
  menu.classList.toggle("hidden", !open);
  menu.hidden = !open;
  menu.setAttribute("aria-hidden", String(!open));
  toggle.setAttribute("aria-expanded", String(open));
}

function closeSidebar() {
  $("sidebar")?.classList.remove("open");
  $("sidebar-backdrop")?.classList.remove("open");
  $("sidebar-toggle")?.setAttribute("aria-expanded", "false");
}

function openSidebar() {
  $("sidebar")?.classList.add("open");
  $("sidebar-backdrop")?.classList.add("open");
  $("sidebar-toggle")?.setAttribute("aria-expanded", "true");
}

const modalFocusTriggers = new WeakMap();
function setupModalAccessibility() {
  const modals = document.querySelectorAll(".modal-backdrop");
  for (const modal of modals) {
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    const title = modal.querySelector("h2[id], h3[id]");
    if (title) modal.setAttribute("aria-labelledby", title.id);

    // Form modals are intentionally not dismissible through the backdrop.
    // This prevents an accidental click from discarding entered data.
    modal.addEventListener("click", (event) => {
      if (event.target === modal) {
        event.preventDefault();
        event.stopPropagation();
      }
    });

    const panel = modal.querySelector(".modal");
    const header = panel?.querySelector(".modal-head");
    if (!panel || !header) continue;
    let drag = null;
    const controls = 'button, input, select, textarea, a, [contenteditable="true"]';
    const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

    header.addEventListener("pointerdown", (event) => {
      if ((event.button !== 0 && event.pointerType !== "touch") || event.target.closest(controls))
        return;
      const rect = panel.getBoundingClientRect();
      const currentX = parseFloat(getComputedStyle(panel).getPropertyValue("--modal-x")) || 0;
      const currentY = parseFloat(getComputedStyle(panel).getPropertyValue("--modal-y")) || 0;
      drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        currentX,
        currentY,
        baseLeft: rect.left - currentX,
        baseTop: rect.top - currentY,
      };
      panel.classList.add("is-dragging");
      document.body.classList.add("modal-dragging");
      header.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    });
    header.addEventListener("pointermove", (event) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      const width = panel.getBoundingClientRect().width;
      const height = panel.getBoundingClientRect().height;
      const nextX = drag.currentX + event.clientX - drag.startX;
      const nextY = drag.currentY + event.clientY - drag.startY;
      const left = clamp(drag.baseLeft + nextX, 12, window.innerWidth - width - 12);
      const top = clamp(drag.baseTop + nextY, 12, window.innerHeight - height - 12);
      panel.style.setProperty("--modal-x", `${left - drag.baseLeft}px`);
      panel.style.setProperty("--modal-y", `${top - drag.baseTop}px`);
    });
    const stopDrag = (event) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      header.releasePointerCapture?.(event.pointerId);
      drag = null;
      panel.classList.remove("is-dragging");
      document.body.classList.remove("modal-dragging");
    };
    header.addEventListener("pointerup", stopDrag);
    header.addEventListener("pointercancel", stopDrag);
  }
  const focusableSelector =
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
  const focusModal = (modal) => {
    if (modal.contains(document.activeElement)) return;
    modal.querySelector(focusableSelector)?.focus();
  };
  const restoreFocus = (modal) => {
    const trigger = modalFocusTriggers.get(modal);
    modalFocusTriggers.delete(modal);
    if (trigger?.isConnected && typeof trigger.focus === "function") trigger.focus();
  };
  const observer = new MutationObserver((entries) => {
    for (const entry of entries) {
      if (!(entry.target instanceof HTMLElement) || !entry.target.matches(".modal-backdrop"))
        continue;
      const wasHidden = (entry.oldValue || "").split(/\s+/).includes("hidden");
      const isHidden = entry.target.classList.contains("hidden");
      if (wasHidden && !isHidden) {
        const active = document.activeElement;
        if (active && active !== document.body && !entry.target.contains(active))
          modalFocusTriggers.set(entry.target, active);
        focusModal(entry.target);
      } else if (!wasHidden && isHidden) {
        restoreFocus(entry.target);
      }
    }
  });
  observer.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["class"],
    attributeOldValue: true,
  });
}

// ---------- Tenant / Kurum yönetimi ----------

const TENANT_STATUS_LABELS = {
  ACTIVE: "Aktif",
  SUSPENDED: "Askıda",
  CLOSED: "Kapatıldı",
};

const TENANT_TYPE_LABELS = {
  ORGANIZATION: "Kurum",
  INDIVIDUAL: "Bireysel",
};

let tenantPage = 1;
const TENANT_PAGE_SIZE = 20;
let tenantTotal = 0;
let tenantData = [];
let tenantFormMode = "create";
let tenantEditingId = null;
let tenantDetailCurrent = null;

function tenantApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = {
    ...authHeaders(accessToken, tenantId),
    ...(method !== "GET" ? csrfHeaders() : {}),
    ...(options.headers ?? {}),
  };
  // DELETE body'sizdir; boş JSON body Fastify'da FST_ERR_CTP_EMPTY_JSON_BODY
  // verir, bu yüzden content-type header'ı eklenmez.
  if (method === "DELETE") {
    delete headers["content-type"];
  }
  return fetch(`/admin/tenants${path}`, {
    ...options,
    method,
    headers,
  });
}

function showTenantError(message) {
  const el = $("tenant-error");
  el.textContent = message;
  el.classList.remove("hidden");
}

function hideTenantError() {
  $("tenant-error").classList.add("hidden");
}

function tenantStatusBadge(status) {
  const cls = {
    ACTIVE: "badge badge-success",
    SUSPENDED: "badge badge-warning",
    CLOSED: "badge badge-danger",
  }[status];
  return `<span class="${cls ?? "badge"}">${TENANT_STATUS_LABELS[status] ?? status}</span>`;
}

function tenantTypeLabel(type) {
  return TENANT_TYPE_LABELS[type] ?? type;
}

async function loadTenants() {
  hideTenantError();
  const tbody = $("tenant-list-body");
  tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Yükleniyor…</td></tr>';

  const search = $("tenant-search").value.trim();
  const status = $("tenant-status-filter").value;
  const params = new URLSearchParams({
    page: tenantPage,
    pageSize: TENANT_PAGE_SIZE,
  });
  if (search) params.set("search", search);
  if (status) params.set("status", status);

  try {
    const res = await tenantApi(`?${params.toString()}`);
    const body = await parseResponse(res);
    tenantData = body.items;
    tenantTotal = body.total;

    renderTenantList();
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">—</td></tr>';
    showTenantError(err.message || "Kurumlar yüklenemedi.");
  }
}

function renderTenantList() {
  const tbody = $("tenant-list-body");

  if (tenantData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Kurum bulunamadı.</td></tr>';
  } else {
    tbody.innerHTML = tenantData
      .map(
        (t) => `
      <tr>
        <td>
          <button type="button" class="link-btn" data-detail-id="${t.id}">
            ${escapeHtml(t.name)}
          </button>
          ${t.slug ? `<div class="cell-muted mono">${escapeHtml(t.slug)}</div>` : ""}
        </td>
        <td>${tenantTypeLabel(t.type)}</td>
        <td>${tenantStatusBadge(t.status)}</td>
        <td>${t.membershipCount}</td>
        <td>${new Date(t.createdAt).toLocaleDateString("tr-TR")}</td>
        <td class="text-right">
          <button type="button" class="btn btn-ghost btn-sm" data-edit-id="${t.id}">Düzenle</button>
          <button type="button" class="btn btn-ghost btn-sm" data-delete-id="${t.id}">Sil</button>
        </td>
      </tr>`,
      )
      .join("");
  }

  const totalPages = Math.max(1, Math.ceil(tenantTotal / TENANT_PAGE_SIZE));
  $("tenant-page-info").textContent = `${tenantTotal} kurum · sayfa ${tenantPage}/${totalPages}`;
  $("tenant-prev-btn").disabled = tenantPage <= 1;
  $("tenant-next-btn").disabled = tenantPage >= totalPages;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normalizeTurkishPhoneValue(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.startsWith("0090") && digits.length === 14) return "0" + digits.slice(4);
  if (digits.startsWith("90") && digits.length === 12) return "0" + digits.slice(2);
  if (digits.length === 10 && digits.startsWith("5")) return "0" + digits;
  if (digits.length === 11 && digits.startsWith("05")) return digits;
  return "";
}

function formatTurkishPhoneValue(value) {
  const digits = normalizeTurkishPhoneValue(value);
  return digits
    ? digits.slice(0, 1) +
        " (" +
        digits.slice(1, 4) +
        ") " +
        digits.slice(4, 7) +
        " " +
        digits.slice(7, 9) +
        " " +
        digits.slice(9, 11)
    : "";
}

function openTenantForm(mode, tenant = null) {
  tenantFormMode = mode;
  tenantEditingId = tenant?.id ?? null;
  $("tenant-form-title").textContent = mode === "create" ? "Yeni kurum" : "Kurumu düzenle";
  $("tenant-form-id").value = tenant?.id ?? "";
  $("tenant-form-name").value = tenant?.name ?? "";
  $("tenant-form-type").value = tenant?.type ?? "ORGANIZATION";
  $("tenant-form-slug").value = tenant?.slug ?? "";
  $("tenant-form-logo").value = tenant?.logoUrl ?? "";
  $("tenant-form-admin-name").value = "";
  $("tenant-form-admin-email").value = "";
  $("tenant-form-admin-phone").value = "";
  $("tenant-form-admin-password").value = "";
  updateTenantAdminFields();
  $("tenant-form-error").classList.add("hidden");
  $("tenant-form-modal").classList.remove("hidden");
  $("tenant-form-name").focus();
}

function updateTenantAdminFields() {
  const fields = $("tenant-form-admin-fields");
  if (!fields) return;
  const visible = tenantFormMode === "create" && $("tenant-form-type").value === "ORGANIZATION";
  fields.classList.toggle("hidden", !visible);
  for (const input of fields.querySelectorAll("input")) input.required = visible;
}

function closeTenantForm() {
  $("tenant-form-modal").classList.add("hidden");
}

function setTenantFormLoading(isLoading) {
  setAsyncButtonState($("tenant-form-submit"), isLoading, "Kaydediliyor…");
}

async function submitTenantForm(event) {
  event.preventDefault();
  const errorEl = $("tenant-form-error");
  errorEl.classList.add("hidden");

  const payload = {
    type: $("tenant-form-type").value,
    name: $("tenant-form-name").value.trim(),
  };
  const slug = $("tenant-form-slug").value.trim();
  const logoUrl = $("tenant-form-logo").value.trim();
  if (slug) payload.slug = slug;
  if (logoUrl) payload.logoUrl = logoUrl;

  if (tenantFormMode === "create" && payload.type === "ORGANIZATION") {
    const admin = {
      displayName: $("tenant-form-admin-name").value.trim(),
      email: $("tenant-form-admin-email").value.trim(),
      password: $("tenant-form-admin-password").value,
    };
    const adminPhone = $("tenant-form-admin-phone").value.trim();
    if (adminPhone) admin.phone = adminPhone;
    if (!admin.displayName || !admin.email || admin.password.length < 8) {
      errorEl.textContent =
        "Kurum yöneticisi adı, e-postası ve en az 8 karakterli ilk şifre gereklidir.";
      errorEl.classList.remove("hidden");
      return;
    }
    payload.admin = admin;
  }

  if (!payload.name) {
    errorEl.textContent = "Kurum adı gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }

  setTenantFormLoading(true);
  try {
    const isCreate = tenantFormMode === "create";
    const res = isCreate
      ? await tenantApi("", { method: "POST", body: JSON.stringify(payload) })
      : await tenantApi(`/${tenantEditingId}`, { method: "PATCH", body: JSON.stringify(payload) });
    await parseResponse(res);
    closeTenantForm();
    tenantPage = 1;
    await loadTenants();
  } catch (err) {
    errorEl.textContent = err.message || "Kayıt başarısız.";
    errorEl.classList.remove("hidden");
  } finally {
    setTenantFormLoading(false);
  }
}

async function openTenantDetail(id) {
  const modal = $("tenant-detail-modal");
  $("tenant-detail-body").innerHTML = '<p class="muted">Yükleniyor…</p>';
  modal.classList.remove("hidden");

  try {
    const res = await tenantApi(`/${encodeURIComponent(id)}`);
    const detail = await parseResponse(res);
    tenantDetailCurrent = detail;
    renderTenantDetail(detail);
  } catch (err) {
    tenantDetailCurrent = null;
    $("tenant-detail-body").innerHTML =
      `<p class="error">${escapeHtml(err.message || "Detay yüklenemedi.")}</p>`;
  }
}

function renderTenantDetail(t) {
  $("tenant-detail-title").textContent = t.name;

  const rows = [
    ["Kurum kimliği", `<span class="mono">${escapeHtml(t.id)}</span>`],
    ["Tip", tenantTypeLabel(t.type)],
    ["Slug", t.slug ? `<span class="mono">${escapeHtml(t.slug)}</span>` : "—"],
    ["Durum", tenantStatusBadge(t.status)],
    ["Logo", t.logoUrl ? `<span class="mono">${escapeHtml(t.logoUrl)}</span>` : "—"],
    ["Oluşturulma", new Date(t.createdAt).toLocaleDateString("tr-TR")],
    ["Üyeler", String(t.counts.memberships)],
    ["Şubeler", String(t.counts.branches)],
    ["Sınıflar", String(t.counts.classes)],
    ["İçerikler", String(t.counts.contents)],
    ["Ödevler", String(t.counts.assignments)],
  ];

  $("tenant-detail-body").innerHTML = `<dl class="info-grid">${rows
    .map(
      ([k, v]) => `
        <div class="info-item">
          <dt>${k}</dt>
          <dd>${v}</dd>
        </div>`,
    )
    .join("")}</dl>`;

  // Durum değiştirme (yazma işlemi) platform yetkisiyle yapılır; açılır menü.
  const statusSelect = `
    <div class="detail-status-row">
      <label class="field inline-field">
        <span>Durum değiştir</span>
        <select id="tenant-detail-status">
          <option value="ACTIVE" ${t.status === "ACTIVE" ? "selected" : ""}>Aktif</option>
          <option value="SUSPENDED" ${t.status === "SUSPENDED" ? "selected" : ""}>Askıda</option>
          <option value="CLOSED" ${t.status === "CLOSED" ? "selected" : ""}>Kapatıldı</option>
        </select>
      </label>
      <button id="tenant-detail-status-btn" type="button" class="btn btn-ghost btn-sm">Uygula</button>
    </div>`;
  $("tenant-detail-body").insertAdjacentHTML("beforeend", statusSelect);

  $("tenant-detail-status-btn").addEventListener("click", async () => {
    const status = $("tenant-detail-status").value;
    if (status === t.status) return;
    try {
      const res = await tenantApi(`/${encodeURIComponent(t.id)}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      const updated = await parseResponse(res);
      tenantDetailCurrent = updated;
      renderTenantDetail(updated);
      await loadTenants();
    } catch (err) {
      showTenantError(err.message || "Durum güncellenemedi.");
    }
  });
}

async function deleteTenant(id) {
  const tenant = tenantData.find((t) => t.id === id);
  const label = tenant ? tenant.name : id;
  if (!window.confirm(`"${label}" kurumu silmek istediğinize emin misiniz?`)) return;

  try {
    const res = await tenantApi(`/${encodeURIComponent(id)}`, { method: "DELETE" });
    await parseResponse(res);
    tenantPage = 1;
    await loadTenants();
  } catch (err) {
    showTenantError(err.message || "Kurum silinemedi.");
  }
}

function setupTenantEvents() {
  $("tenant-list-body").addEventListener("click", (event) => {
    const detailBtn = event.target.closest("[data-detail-id]");
    const editBtn = event.target.closest("[data-edit-id]");
    const deleteBtn = event.target.closest("[data-delete-id]");

    if (detailBtn) {
      void openTenantDetail(detailBtn.dataset.detailId);
    } else if (editBtn) {
      const tenant = tenantData.find((t) => t.id === editBtn.dataset.editId);
      if (tenant) openTenantForm("edit", tenant);
    } else if (deleteBtn) {
      void deleteTenant(deleteBtn.dataset.deleteId);
    }
  });

  $("tenant-search").addEventListener("input", () => {
    tenantPage = 1;
    void loadTenants();
  });
  $("tenant-status-filter").addEventListener("change", () => {
    tenantPage = 1;
    void loadTenants();
  });
  $("tenant-prev-btn").addEventListener("click", () => {
    if (tenantPage > 1) {
      tenantPage -= 1;
      void loadTenants();
    }
  });
  $("tenant-next-btn").addEventListener("click", () => {
    tenantPage += 1;
    void loadTenants();
  });

  $("tenant-create-btn").addEventListener("click", () => openTenantForm("create"));
  $("tenant-form").addEventListener("submit", submitTenantForm);
  $("tenant-form-close").addEventListener("click", closeTenantForm);
  $("tenant-form-cancel").addEventListener("click", closeTenantForm);
  $("tenant-form-type").addEventListener("change", updateTenantAdminFields);

  $("tenant-detail-close").addEventListener("click", () => {
    $("tenant-detail-modal").classList.add("hidden");
  });
  $("tenant-detail-edit").addEventListener("click", () => {
    if (!tenantDetailCurrent) return;
    $("tenant-detail-modal").classList.add("hidden");
    openTenantForm("edit", tenantDetailCurrent);
  });
  $("tenant-detail-delete").addEventListener("click", () => {
    if (!tenantDetailCurrent) return;
    $("tenant-detail-modal").classList.add("hidden");
    void deleteTenant(tenantDetailCurrent.id);
  });
}

// ---------- Login formu ----------

setupPasswordVisibilityToggle($("login-password"), $("login-password-toggle"));

function setLoading(isLoading) {
  const submitBtn = $("login-submit");
  submitBtn.disabled = isLoading;
  submitBtn.querySelector(".btn-label")?.classList.toggle("hidden", isLoading);
  submitBtn.querySelector(".btn-spinner")?.classList.toggle("hidden", !isLoading);
  if (isLoading) $("login-error").classList.add("hidden");
}

function setSignupLoading(isLoading) {
  const submitBtn = $("signup-submit");
  submitBtn.disabled = isLoading;
  submitBtn.querySelector(".btn-label")?.classList.toggle("hidden", isLoading);
  submitBtn.querySelector(".btn-spinner")?.classList.toggle("hidden", !isLoading);
  if (isLoading) $("signup-error").classList.add("hidden");
}

function showSignupForm() {
  $("login-form").classList.add("hidden");
  $("signup-form").classList.remove("hidden");
  $("signup-display-name").focus();
}

function showLoginForm() {
  $("signup-form").classList.add("hidden");
  $("login-form").classList.remove("hidden");
  $("login-email").focus();
}

$("show-signup-btn").addEventListener("click", showSignupForm);
$("show-login-btn").addEventListener("click", showLoginForm);
$("guest-answer-submit")?.addEventListener("click", () => void submitGuestAnswer());
$("guest-start")?.addEventListener("click", () => void startGuestDiagnostic());
$("guest-header-login-btn")?.addEventListener("click", showLogin);
$("guest-retry")?.addEventListener("click", () => {
  void startGuestDiagnostic();
});
$("guest-signup-btn")?.addEventListener("click", () => {
  showLogin();
  showSignupForm();
});
$("guest-login-btn")?.addEventListener("click", showLogin);
$("guest-diagnostic-home-path")?.addEventListener("click", () => {
  $("learning-path-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
});

$("signup-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (inFlight) return;

  const displayName = $("signup-display-name").value.trim();
  const email = $("signup-email").value.trim();
  const password = $("signup-password").value;
  const phone = $("signup-phone").value.trim();

  if (!displayName || !email || password.length < 8) {
    $("signup-error").textContent = "Ad, geçerli e-posta ve en az 8 karakter şifre gereklidir.";
    $("signup-error").classList.remove("hidden");
    return;
  }

  inFlight = true;
  setSignupLoading(true);
  try {
    const session = await signup(displayName, email, password, phone);
    await setStoredSession(session);
    await claimGuestDiagnosticForCurrentUser();
    showDashboard(session);
    recordPilotTelemetry("SIGNUP_COMPLETED");
  } catch (err) {
    $("signup-error").textContent = formatStudentError(err, "Hesap oluşturulamadı. Tekrar dene.");
    $("signup-error").classList.remove("hidden");
  } finally {
    inFlight = false;
    setSignupLoading(false);
  }
});

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (inFlight) return;

  const email = $("login-email").value.trim();
  const password = $("login-password").value;

  if (!email || !password) {
    $("login-error").textContent = "E-posta ve şifre gereklidir.";
    $("login-error").classList.remove("hidden");
    return;
  }

  inFlight = true;
  setLoading(true);
  try {
    const session = await login(email, password);
    await setStoredSession(session);
    await claimGuestDiagnosticForCurrentUser();
    showDashboard(session);
  } catch (err) {
    $("login-error").textContent = formatLoginError(err);
    $("login-error").classList.remove("hidden");
  } finally {
    inFlight = false;
    setLoading(false);
  }
});

// ---------- Logout ----------

async function handleLogout() {
  const { refreshToken, tenantId } = getStoredTokens();
  try {
    await logout(refreshToken, tenantId);
  } catch (_e) {
    void _e;
    // Sunucu tarafı iptal başarısız olsa bile yerel session temizlenir.
  } finally {
    clearStoredSession();
    showLogin();
  }
}

// ---------- Navigasyon (menü) ----------

const sidebarBackdrop = document.createElement("div");
sidebarBackdrop.className = "sidebar-backdrop";
sidebarBackdrop.id = "sidebar-backdrop";
document.body.appendChild(sidebarBackdrop);

function navigateFromMenu(page) {
  if (!canAccessPage(page)) {
    navigate(page);
    return;
  }
  if (page === "lessons" && isStudentUser) {
    const alreadyOnMap =
      currentPage === "lessons" && learningPathViewMode === "map" && !learningPathEntryMode;
    activeLearningStepNode = null;
    activeLearningStepNavigation = null;
    activeLearningStepNavigationFromStepId = null;
    // The sidebar opens the Learning Path course browser. The focused-step
    // mode is reserved for entering a lesson from the homepage map or from a
    // course step card.
    learningPathEntryMode = false;
    learningPathViewMode = "map";
    if (alreadyOnMap) {
      setStudentBottomNavigation("lessons");
      closeSidebar();
      return;
    }
  }
  navigate(page);
}

for (const item of document.querySelectorAll(".nav-item")) {
  item.addEventListener("click", () => navigateFromMenu(item.dataset.page));
}
for (const item of document.querySelectorAll(
  "#student-bottom-nav .bottom-nav-item[data-bottom-page]",
)) {
  item.addEventListener("click", () =>
    navigateFromMenu(item.dataset.bottomPage || item.dataset.page),
  );
}
for (const item of document.querySelectorAll("[data-page].dashboard-link-card")) {
  item.addEventListener("click", () => navigateFromMenu(item.dataset.page));
}

$("analytics-refresh")?.addEventListener("click", () => {
  analyticsStudentPage = 1;
  void loadAnalyticsPage();
});
$("analytics-student-search")?.addEventListener("input", () => {
  analyticsStudentPage = 1;
  void loadAnalyticsPage();
});
$("analytics-tenant-type-filter")?.addEventListener("change", () => {
  analyticsStudentPage = 1;
  void loadAnalyticsPage();
});
$("curriculum-draft-route")?.addEventListener("change", () => void loadCurriculumDrafts());
$("curriculum-draft-sequence")?.addEventListener("change", () => void loadCurriculumDrafts());
$("curriculum-draft-refresh")?.addEventListener("click", () => void loadCurriculumDrafts());
let curriculumDraftSearchTimer;
$("curriculum-draft-search")?.addEventListener("input", () => {
  clearTimeout(curriculumDraftSearchTimer);
  curriculumDraftSearchTimer = setTimeout(() => void loadCurriculumDrafts(), 250);
});
$("curriculum-draft-list")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-curriculum-draft-station]");
  if (button) {
    void loadCurriculumDraftStation(
      button.dataset.route,
      button.dataset.sequence,
      button.dataset.stationKey,
    );
  }
});
$("curriculum-draft-detail")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-draft-question-open]");
  if (!button) return;
  const form = [
    ...$("curriculum-draft-detail").querySelectorAll("[data-draft-question-edit]"),
  ].find((candidate) => candidate.dataset.draftQuestionEdit === button.dataset.draftQuestionOpen);
  if (form) {
    form.hidden = !form.hidden;
    if (!form.hidden) form.querySelector('[name="prompt"]').focus();
  }
});
$("curriculum-draft-detail")?.addEventListener("submit", (event) => {
  const form = event.target.closest("[data-draft-question-edit]");
  if (!form) return;
  event.preventDefault();
  void saveCurriculumDraftQuestion(form);
});
$("analytics-student-body")?.addEventListener("click", handleAnalyticsStudentClick);
$("student-detail-analytics-content")?.addEventListener("change", (event) => {
  if (
    event.target.matches(
      "#analytics-question-skill, #analytics-question-source, #analytics-question-result",
    )
  )
    void loadAnalyticsStudentQuestions(1);
});
$("student-detail-analytics-content")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-analytics-question-page]");
  if (!button || button.disabled) return;
  void loadAnalyticsStudentQuestions(
    analyticsQuestionPage + (button.dataset.analyticsQuestionPage === "next" ? 1 : -1),
  );
});
$("analytics-student-pagination")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-analytics-page]");
  if (!button || button.disabled) return;
  analyticsStudentPage += button.dataset.analyticsPage === "next" ? 1 : -1;
  void loadAnalyticsPage();
});
$("user-menu-toggle")?.addEventListener("click", () => {
  const menu = $("user-menu");
  if (!menu) return;
  setUserMenuOpen(menu.classList.contains("hidden"));
});

document.addEventListener("click", (event) => {
  const menu = $("user-menu");
  const toggle = $("user-menu-toggle");
  if (!menu || menu.classList.contains("hidden")) return;
  if (menu.contains(event.target) || toggle?.contains(event.target)) return;
  setUserMenuOpen(false);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") setUserMenuOpen(false);
});

for (const item of document.querySelectorAll("[data-user-menu-page]")) {
  item.addEventListener("click", () => navigateFromMenu(item.dataset.userMenuPage));
}
for (const item of document.querySelectorAll('[data-user-menu-action="logout"]')) {
  item.addEventListener("click", () => {
    setUserMenuOpen(false);
    void handleLogout();
  });
}

$("sidebar-toggle").addEventListener("click", () => {
  const isOpen = $("sidebar").classList.contains("open");
  if (isOpen) {
    closeSidebar();
  } else {
    openSidebar();
  }
});

$("sidebar-backdrop").addEventListener("click", closeSidebar);

// ---------- Kullanıcı / Üyelik yönetimi ----------

const USER_STATUS_LABELS = {
  ACTIVE: "Aktif",
  INVITED: "Davetli",
  SUSPENDED: "Askıda",
  CLOSED: "Kapatıldı",
};

const MEMBERSHIP_ROLE_LABELS = {
  OWNER: "Sahip",
  ORG_ADMIN: "Kurum Yöneticisi",
  BRANCH_MANAGER: "Şube Müdürü",
  TEACHER: "Öğretmen",
  STUDENT: "Öğrenci",
  PARENT: "Veli",
};

const MEMBERSHIP_STATUS_LABELS = {
  PENDING: "Beklemede",
  ACTIVE: "Aktif",
  INACTIVE: "Pasif",
  REMOVED: "Kaldırıldı",
};

let userPage = 1;
let userSegment = "ORGANIZATION";
let userListState = "ACTIVE";
const USER_PAGE_SIZE = 20;
let userTotal = 0;
let userData = [];
let userFormMode = "create";
let userEditingId = null;
let userDetailCurrent = null;
let userDetailRequest = 0;
let userEntitlementSaving = false;
let permanentDeleteTarget = null;
let permanentDeleteSaving = false;

function userApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = {
    ...authHeaders(accessToken, tenantId),
    ...(method !== "GET" ? csrfHeaders() : {}),
    ...(options.body ? { "content-type": "application/json" } : {}),
    ...(options.headers ?? {}),
  };
  if (method === "DELETE" && !options.body) {
    delete headers["content-type"];
  }
  return fetch(`/admin/users${path}`, { ...options, method, headers });
}

function entitlementAdminApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = {
    ...authHeaders(accessToken, tenantId),
    ...(method !== "GET" ? csrfHeaders() : {}),
    ...(options.headers ?? {}),
  };
  if (options.body) headers["content-type"] = "application/json";
  return fetch(`/admin/entitlements${path}`, { ...options, method, headers });
}

function membershipApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = {
    ...authHeaders(accessToken, tenantId),
    ...(method !== "GET" ? csrfHeaders() : {}),
    ...(options.headers ?? {}),
  };
  if (method === "DELETE") {
    delete headers["content-type"];
  }
  return fetch(`/admin/memberships${path}`, { ...options, method, headers });
}

function showUserError(message) {
  const el = $("user-error");
  el.textContent = message;
  el.classList.remove("hidden");
}

function hideUserError() {
  $("user-error").classList.add("hidden");
}

function userStatusBadge(status) {
  const cls = {
    ACTIVE: "badge badge-success",
    INVITED: "badge badge-info",
    SUSPENDED: "badge badge-warning",
    CLOSED: "badge badge-danger",
  }[status];
  return `<span class="${cls ?? "badge"}">${USER_STATUS_LABELS[status] ?? status}</span>`;
}

function membershipStatusBadge(status) {
  const cls = {
    PENDING: "badge badge-warning",
    ACTIVE: "badge badge-success",
    INACTIVE: "badge badge-neutral",
    REMOVED: "badge badge-danger",
  }[status];
  return `<span class="${cls ?? "badge"}">${MEMBERSHIP_STATUS_LABELS[status] ?? status}</span>`;
}

function personalContextMembershipBadge(context) {
  return context.membershipDeleted
    ? '<span class="badge badge-danger">Üyelik kaldırıldı</span>'
    : membershipStatusBadge(context.membershipStatus);
}

function userAuditEventLabel(item) {
  const specificLabels = {
    USER_SOFT_DELETE: "Kullanıcı silinenlere taşındı",
    USER_RESTORED: "Kullanıcı geri yüklendi",
    USER_PERMANENT_DELETE: "Kullanıcı kalıcı olarak silindi",
    USER_PASSWORD: "Kullanıcı parolası yenilendi",
    PERSONAL_CONTEXT_RECOVERY: "Kişisel çalışma alanı geri yüklendi",
  };
  if (specificLabels[item.entityType]) return specificLabels[item.entityType];

  const entityLabels = {
    ENTITLEMENT: "Paket erişimi",
    MEMBERSHIP: "Kurum üyeliği",
    USER: "Kullanıcı hesabı",
    CONTENT: "İçerik",
    CONTENT_VERSION: "İçerik sürümü",
    QUESTION: "Soru",
    QUESTION_VERSION: "Soru sürümü",
    RELATION: "İçerik bağlantısı",
  };
  const actionLabels = {
    CREATE: "oluşturuldu",
    UPDATE: "güncellendi",
    DELETE: "silindi",
    SUBMITTED_FOR_REVIEW: "incelemeye gönderildi",
    APPROVED: "onaylandı",
    PUBLISH: "yayımlandı",
    RETIRED: "kullanımdan kaldırıldı",
    VERSION_CREATED: "yeni sürümü oluşturuldu",
    ROLE_CHANGED: "rolü değiştirildi",
    ENROLLMENT_CHANGED: "kaydı güncellendi",
    CONSENT_GRANTED: "onayı verildi",
    CONSENT_REVOKED: "onayı geri çekildi",
    EXPORT_REQUESTED: "veri dışa aktarma isteği oluşturuldu",
    ERASURE_REQUESTED: "silme talebi oluşturuldu",
  };
  const entityLabel = entityLabels[item.entityType] ?? "Yönetim kaydı";
  const actionLabel = actionLabels[item.action] ?? "işlendi";
  return `${entityLabel} ${actionLabel}`;
}

async function loadUsers() {
  hideUserError();
  const tbody = $("user-list-body");
  tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Yükleniyor…</td></tr>';

  const search = $("user-search").value.trim();
  const status = $("user-status-filter").value;
  const params = new URLSearchParams({
    page: userPage,
    pageSize: USER_PAGE_SIZE,
  });
  if (userListState === "ACTIVE") params.set("segment", userSegment);
  if (search) params.set("search", search);
  if (status) params.set("status", status);

  try {
    const path =
      userListState === "DELETED" ? `/deleted?${params.toString()}` : `?${params.toString()}`;
    const res = await userApi(path);
    const body = await parseResponse(res);
    userData = body.items;
    userTotal = body.total;

    renderUserList();
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">—</td></tr>';
    showUserError(err.message || "Kullanıcılar yüklenemedi.");
  }
}

function renderUserList() {
  const tbody = $("user-list-body");
  if (typeof document !== "undefined") {
    for (const tab of document.querySelectorAll("[data-user-list-state]")) {
      const selected = tab.dataset.userListState === userListState;
      tab.setAttribute("aria-pressed", String(selected));
      tab.classList.toggle("active", selected);
    }
    $("user-segment-tabs")?.classList.toggle("hidden", userListState === "DELETED");
    $("user-create-btn")?.classList.toggle("hidden", userListState === "DELETED");
    $("user-list-title").textContent =
      userListState === "DELETED" ? "Silinen Kullanıcılar" : "Kullanıcı Hesapları";
    $("user-list-description").textContent =
      userListState === "DELETED"
        ? "Silinen hesapları geri yükleyin veya ek onayla kalıcı olarak silin."
        : "Bireysel, kurumsal ve platform hesaplarını; paket ve erişim durumlarını tek yerden yönetin.";
    $("user-list-extra-heading").textContent =
      userListState === "DELETED" ? "Silinme tarihi" : "Kurum rolleri";
    for (const tab of document.querySelectorAll("[data-user-segment]")) {
      const selected = tab.dataset.userSegment === userSegment;
      tab.setAttribute("aria-pressed", String(selected));
      tab.classList.toggle("active", selected);
    }
  }

  if (userData.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-cell">${userListState === "DELETED" ? "Silinen kullanıcı yok." : "Kullanıcı bulunamadı."}</td></tr>`;
  } else {
    tbody.innerHTML = userData
      .map((u) => {
        const deleted = userListState === "DELETED";
        const userCell = deleted
          ? `<strong>${escapeHtml(u.displayName)}</strong>${u.email ? `<div class="cell-muted">${escapeHtml(u.email)}</div>` : ""}`
          : `<button type="button" class="link-btn" data-user-detail-id="${escapeHtml(u.id)}">${escapeHtml(u.displayName)}</button>${u.email ? `<div class="cell-muted">${escapeHtml(u.email)}</div>` : ""}`;
        const extraCell = deleted
          ? u.deletedAt
            ? new Date(u.deletedAt).toLocaleString("tr-TR")
            : "—"
          : `<div class="user-list-memberships">${renderUserMembershipSummary(u)}<small>${Number(u.membershipCount ?? 0)} kurum bağlantısı</small></div>`;
        const statusCell = deleted
          ? '<span class="badge badge-warning">Silindi</span>'
          : userStatusBadge(u.status);
        const actions = deleted
          ? `<div class="user-deleted-actions"><button type="button" class="btn btn-secondary btn-sm" data-user-restore-id="${escapeHtml(u.id)}">Geri yükle</button><button type="button" class="btn btn-danger btn-sm" data-user-permanent-delete-id="${escapeHtml(u.id)}" ${u.platformRole ? 'disabled title="Platform hesapları bu ekrandan kalıcı silinemez"' : ""}>Kalıcı sil</button></div>`
          : `<button type="button" class="btn btn-secondary btn-sm" data-user-detail-id="${escapeHtml(u.id)}">Ayrıntı</button>`;
        return `<tr>
            <td data-label="Kullanıcı">${userCell}</td>
            <td data-label="Hesap türü">${renderUserAccountType(u)}</td>
            <td data-label="Kurum / kişisel alan">${renderUserAccountLocations(u)}</td>
            <td data-label="Paket ve erişim">${renderUserPackageSummary(u)}</td>
            <td data-label="Hesap durumu">${statusCell}</td>
            <td data-label="${deleted ? "Silinme tarihi" : "Kurum bağlantıları"}">${extraCell}</td>
            <td data-label="İşlemler" class="text-right">${actions}</td>
          </tr>`;
      })
      .join("");
  }

  const totalPages = Math.max(1, Math.ceil(userTotal / USER_PAGE_SIZE));
  $("user-page-info").textContent =
    `${userTotal} ${userListState === "DELETED" ? "silinen kullanıcı" : "kullanıcı"} · sayfa ${userPage}/${totalPages}`;
  $("user-prev-btn").disabled = userPage <= 1;
  $("user-next-btn").disabled = userPage >= totalPages;
}

function renderUserAccountType(user) {
  if (user.platformRole) {
    return `<span class="badge badge-info">${escapeHtml(platformRoleLabel(user.platformRole))}</span>`;
  }
  const hasOrganization = (user.roleConnections ?? []).some(
    (connection) =>
      connection.tenantType === "ORGANIZATION" &&
      connection.status === "ACTIVE" &&
      (!connection.tenantStatus || connection.tenantStatus === "ACTIVE"),
  );
  return hasOrganization
    ? '<span class="badge badge-info">Kurumsal</span>'
    : '<span class="badge badge-neutral">Bireysel</span>';
}

function renderUserAccountLocations(user) {
  const organizations = (user.roleConnections ?? [])
    .filter((connection) => connection.tenantType === "ORGANIZATION")
    .map((connection) => {
      const status = MEMBERSHIP_STATUS_LABELS[connection.status] ?? connection.status;
      const role = MEMBERSHIP_ROLE_LABELS[connection.role] ?? connection.role;
      return `<span><strong>${escapeHtml(connection.tenantName)}</strong><small>${escapeHtml(role)} · ${escapeHtml(status)}</small></span>`;
    });
  const personal = (user.accountContexts ?? []).some(
    (context) => context.tenantType === "INDIVIDUAL",
  );
  const labels = [...new Set(organizations)];
  if (personal)
    labels.push(
      "<span><strong>Kişisel çalışma alanı</strong><small>Kurum üyeliği değildir</small></span>",
    );
  return labels.length
    ? `<div class="user-list-contexts">${labels.slice(0, 2).join("")}${labels.length > 2 ? `<span class="muted">+${labels.length - 2} diğer</span>` : ""}</div>`
    : '<span class="muted">Bağlı alan yok</span>';
}

function renderUserMembershipSummary(user) {
  const connections = (user.roleConnections ?? []).filter(
    (connection) => connection.tenantType === "ORGANIZATION",
  );
  if (!connections.length) return '<span class="muted">Kurum rolü yok</span>';
  return connections
    .slice(0, 2)
    .map((connection) => {
      const role = MEMBERSHIP_ROLE_LABELS[connection.role] ?? connection.role;
      const status = MEMBERSHIP_STATUS_LABELS[connection.status] ?? connection.status;
      return `<span class="user-membership-summary-item">${escapeHtml(role)} <em class="badge ${connection.status === "ACTIVE" ? "badge-success" : "badge-neutral"}">${escapeHtml(status)}</em></span>`;
    })
    .join("");
}

function renderUserPackageSummary(user) {
  const contexts = (user.accountContexts ?? []).filter(
    (context) => context.packageRight && context.packageRight.status !== "DEFAULT",
  );
  const unlinked = user.unlinkedPackageRights ?? [];
  const labels = contexts.map((context) => {
    const status = entitlementStatusLabel(context.packageRight.status);
    const location = context.tenantType === "INDIVIDUAL" ? "Kişisel" : context.tenantName;
    return `<span class="user-list-package"><strong>${escapeHtml(planLabel(context.packageRight.plan))}</strong><small>${escapeHtml(location)} · ${escapeHtml(status)}</small></span>`;
  });
  for (const item of unlinked) {
    labels.push(
      `<span class="user-list-package"><strong>${escapeHtml(planLabel(item.plan))}</strong><small>${escapeHtml(item.tenantType === "INDIVIDUAL" ? "Kişisel alan doğrulanmalı" : item.tenantName)} · ${escapeHtml(entitlementStatusLabel(item.status))}</small></span>`,
    );
  }
  return labels.length
    ? labels.slice(0, 2).join("")
    : '<span class="muted">Varsayılan erişim</span>';
}

function entitlementStatusLabel(status) {
  return (
    {
      DEFAULT: "Varsayılan",
      ACTIVE: "Erişim açık",
      SCHEDULED: "Planlandı",
      EXPIRED: "Süresi doldu",
      INACTIVE: "Sonlandırıldı",
      INVALID: "Doğrulanamıyor",
    }[status] ??
    status ??
    "Durum bilinmiyor"
  );
}

const INDIVIDUAL_ALLOWED_ROLES = ["STUDENT", "PARENT"];

function membershipRoleOptions(tenantType) {
  const entries = Object.entries(MEMBERSHIP_ROLE_LABELS);
  const allowed = tenantType === "INDIVIDUAL" ? INDIVIDUAL_ALLOWED_ROLES : null;
  return entries
    .filter(([value]) => !allowed || allowed.includes(value))
    .map(([value, label]) => `<option value="${value}">${label}</option>`)
    .join("");
}

function openUserForm(mode, user = null) {
  userFormMode = mode;
  userEditingId = user?.id ?? null;
  $("user-form-title").textContent = mode === "create" ? "Yeni kullanıcı" : "Kullanıcıyı düzenle";
  $("user-form-id").value = user?.id ?? "";
  $("user-form-name").value = user?.displayName ?? "";
  $("user-form-email").value = user?.email ?? "";
  $("user-form-phone").value = user?.phone ?? "";
  $("user-form-birthyear").value = user?.birthYear ?? "";
  $("user-form-status").value = user?.status ?? "ACTIVE";
  $("user-form-password").value = "";
  // Parola yalnızca oluştururken istenir.
  const isCreate = mode === "create";
  $("user-form-password-field").classList.toggle("hidden", !isCreate);
  $("user-form-password").required = isCreate;
  // İlk kurum üyeliği yalnızca oluştururken sunulur.
  $("user-form-initial-membership").classList.toggle("hidden", !isCreate);
  if (isCreate) {
    $("user-form-account-type").value = "INDIVIDUAL";
    $("user-form-tenant").value = "";
    $("user-form-role").innerHTML = `<option value="">Rol seçin…</option>`;
    void populateUserFormTenantSelect();
  }
  updateUserFormAccountType();
  $("user-form-error").classList.add("hidden");
  $("user-form-modal").classList.remove("hidden");
  $("user-form-name").focus();
}

function updateUserFormAccountType() {
  const organization = $("user-form-account-type")?.value === "ORGANIZATION";
  $("user-form-organization-membership")?.classList.toggle("hidden", !organization);
  const tenant = $("user-form-tenant");
  const role = $("user-form-role");
  if (tenant) tenant.required = organization;
  if (role) role.required = organization;
  const status = $("user-form-status");
  if (status) {
    const individualCreate = userFormMode === "create" && !organization;
    for (const option of status.options) {
      option.disabled = individualCreate && option.value !== "ACTIVE";
    }
    if (individualCreate) status.value = "ACTIVE";
  }
}

async function populateUserFormTenantSelect() {
  const select = $("user-form-tenant");
  select.innerHTML = `<option value="">Kurum seçin…</option>`;
  try {
    const res = await tenantApi("?page=1&pageSize=100");
    const body = await parseResponse(res);
    const options = body.items
      .map(
        (t) =>
          `<option value="${t.id}" data-type="${t.type}">${escapeHtml(t.name)} (${tenantTypeLabel(t.type)})</option>`,
      )
      .join("");
    select.innerHTML = options
      ? `<option value="">Kurum seçin…</option>${options}`
      : `<option value="">Kurum bulunamadı</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Kurumlar yüklenemedi</option>`;
  }
}

function closeUserForm() {
  $("user-form-modal").classList.add("hidden");
}

function setUserFormLoading(isLoading) {
  setAsyncButtonState($("user-form-submit"), isLoading, "Kaydediliyor…");
}

async function submitUserForm(event) {
  event.preventDefault();
  const errorEl = $("user-form-error");
  errorEl.classList.add("hidden");

  const payload = {
    displayName: $("user-form-name").value.trim(),
    email: $("user-form-email").value.trim(),
    status: $("user-form-status").value,
  };
  const phone = $("user-form-phone").value.trim();
  const birthYear = $("user-form-birthyear").value.trim();
  payload.phone = userFormMode === "create" ? phone || undefined : phone || null;
  if (birthYear) payload.birthYear = Number(birthYear);
  if (userFormMode === "create") {
    payload.password = $("user-form-password").value;
    const accountType = $("user-form-account-type").value;
    const tenantSelect = $("user-form-tenant");
    const tenantId = tenantSelect.value;
    const tenantType = tenantSelect.selectedOptions?.[0]?.dataset?.type ?? "";
    const role = $("user-form-role").value;
    if (accountType === "ORGANIZATION") {
      if (!tenantId || tenantType !== "ORGANIZATION" || !role) {
        $("user-form-error").textContent = "Kurumsal hesap için gerçek bir kurum ve rol seçin.";
        $("user-form-error").classList.remove("hidden");
        return;
      }
      payload.accountType = "ORGANIZATION";
      payload.tenantId = tenantId;
      payload.membershipRole = role;
    } else {
      payload.accountType = "INDIVIDUAL";
      delete payload.tenantId;
      delete payload.membershipRole;
    }
  }

  if (!payload.displayName) {
    errorEl.textContent = "Ad gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (!payload.email) {
    errorEl.textContent = "E-posta gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (userFormMode === "create" && !payload.password) {
    errorEl.textContent = "Parola gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }

  setUserFormLoading(true);
  try {
    const isCreate = userFormMode === "create";
    const res = isCreate
      ? await userApi("", { method: "POST", body: JSON.stringify(payload) })
      : await userApi(`/${userEditingId}`, { method: "PATCH", body: JSON.stringify(payload) });
    const savedUser = await parseResponse(res);

    closeUserForm();
    if (isCreate) {
      userSegment = savedUser.platformRole
        ? "PLATFORM"
        : savedUser.memberships?.some((membership) => membership.tenantType === "ORGANIZATION")
          ? "ORGANIZATION"
          : "INDIVIDUAL";
    }
    userPage = 1;
    await loadUsers();
  } catch (err) {
    errorEl.textContent = err.message || "Kayıt başarısız.";
    errorEl.classList.remove("hidden");
  } finally {
    setUserFormLoading(false);
  }
}

async function openUserDetail(id, notice = "") {
  const requestId = ++userDetailRequest;
  analyticsStudentDetailRequest += 1;
  const profile = $("user-detail-modal");
  const directory = $("user-directory-view");
  directory?.classList.add("hidden");
  $("user-detail-title").textContent = "Kullanıcı ayrıntısı yükleniyor…";
  $("user-profile-email").textContent = "";
  $("user-profile-status").innerHTML = "";
  $("user-profile-avatar").textContent = "…";
  $("user-detail-body").innerHTML = '<p class="muted">Yükleniyor…</p>';
  profile.classList.remove("hidden");

  try {
    const res = await userApi(`/${encodeURIComponent(id)}`);
    const detail = await parseResponse(res);
    if (requestId !== userDetailRequest) return;
    if (detail.id !== id) throw new Error("Açılan kullanıcı kaydı istenen kullanıcıyla eşleşmedi.");
    userDetailCurrent = detail;
    renderUserDetail(detail, notice);
  } catch (err) {
    if (requestId !== userDetailRequest) return;
    userDetailCurrent = null;
    $("user-detail-title").textContent = "Kullanıcı ayrıntısı açılamadı";
    $("user-detail-body").innerHTML =
      `<p class="error">${escapeHtml(err.message || "Detay yüklenemedi.")}</p>`;
  }
}

function returnToUserList() {
  userDetailRequest += 1;
  analyticsStudentDetailRequest += 1;
  userDetailCurrent = null;
  $("user-detail-modal")?.classList.add("hidden");
  $("user-directory-view")?.classList.remove("hidden");
}

function renderUserDetail(u, notice = "") {
  $("user-detail-title").textContent = u.displayName;
  $("user-profile-email").textContent = u.email ?? "E-posta yok";
  $("user-profile-status").innerHTML = userStatusBadge(u.status);
  $("user-profile-avatar").textContent = u.displayName
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("")
    .toLocaleUpperCase("tr-TR");
  const statusOptions = Object.entries(MEMBERSHIP_STATUS_LABELS)
    .map(([value, label]) => `<option value="${value}">${label}</option>`)
    .join("");
  const memberships = (u.memberships ?? []).filter((item) => item.tenantType === "ORGANIZATION");
  const personalContexts = u.personalContexts ?? [];
  const branches = u.branches ?? [];
  const classAssignments = u.classAssignments ?? [];
  const enrollments = u.enrollments ?? [];
  const entitlements = u.entitlements ?? [];
  const accountContexts = u.accountContexts ?? [];
  const hasStudentRole =
    memberships.some((membership) => membership.role === "STUDENT") ||
    personalContexts.some((context) => context.membershipRole === "STUDENT");
  const validPersonalContext = personalContexts.some(
    (context) =>
      !context.tenantDeleted &&
      context.tenantStatus === "ACTIVE" &&
      !context.membershipDeleted &&
      context.membershipStatus === "ACTIVE" &&
      context.membershipRole === "STUDENT",
  );
  const validOrganizationMemberships = memberships.filter(
    (item) =>
      item.status === "ACTIVE" &&
      !item.deleted &&
      !item.tenantDeleted &&
      item.tenantStatus === "ACTIVE",
  );
  const startButton = $("user-detail-entitlement-start");
  if (startButton) {
    startButton.disabled =
      u.status !== "ACTIVE" ||
      u.platformRole === "SUPER_ADMIN" ||
      (!validPersonalContext && validOrganizationMemberships.length === 0);
  }
  const personalContextCards = personalContexts.length
    ? personalContexts
        .map((context) => {
          const packageContext = accountContexts.find((item) => item.tenantId === context.tenantId);
          const contextState = context.tenantDeleted
            ? "Silinmiş alan"
            : generalStatusLabel(context.tenantStatus);
          const membershipState = personalContextMembershipBadge(context);
          const packageRight = packageContext?.packageRight;
          const restoreAction =
            context.tenantDeleted && u.status === "ACTIVE"
              ? `<div class="personal-context-recovery">${personalContextRecoveryAction(context.tenantId)}</div>`
              : "";
          return `<article class="personal-context-card"><div class="personal-context-card-heading"><div><span class="eyebrow">Bireysel hesap alanı</span><h4>Kişisel çalışma alanı</h4></div><span class="badge ${context.tenantDeleted || context.tenantStatus !== "ACTIVE" ? "badge-warning" : "badge-success"}">${escapeHtml(contextState)}</span></div><dl class="compact-definition-list"><div><dt>Öğrenci bağlantısı</dt><dd>${escapeHtml(context.membershipRole === "STUDENT" ? "Öğrenci" : (MEMBERSHIP_ROLE_LABELS[context.membershipRole] ?? context.membershipRole))} · ${membershipState}</dd></div><div><dt>Oluşturulma</dt><dd>${context.createdAt ? new Date(context.createdAt).toLocaleDateString("tr-TR") : "—"}</dd></div><div><dt>Kişisel paket</dt><dd>${packageRight ? `${escapeHtml(planLabel(packageRight.plan))} · ${escapeHtml(entitlementStatusLabel(packageRight.status))}` : "Varsayılan erişim"}</dd></div><div><dt>Alan kimliği</dt><dd><code>${escapeHtml(context.tenantId)}</code></dd></div></dl>${restoreAction}</article>`;
        })
        .join("")
    : '<div class="user-empty-state"><strong>Kişisel çalışma alanı yok</strong><p>Bu hesap bireysel olarak kurulmamış. Kurum üyelikleri ayrı bölümde gösterilir.</p></div>';
  const entitlementRows = entitlements.length
    ? entitlements
        .map((item) => {
          const managerGrant = item.source === "ADMIN";
          const canChange = managerGrant && item.active && item.adminStatus === "ACTIVE";
          const actions = canChange
            ? `<div class="user-entitlement-actions"><button type="button" class="btn btn-ghost btn-sm" data-entitlement-action="extend" data-entitlement-id="${escapeHtml(item.id)}">Süreyi uzat</button><button type="button" class="btn btn-ghost btn-sm" data-entitlement-action="change" data-entitlement-id="${escapeHtml(item.id)}">Paketi değiştir</button><button type="button" class="btn btn-danger btn-sm" data-entitlement-action="end" data-entitlement-id="${escapeHtml(item.id)}">Erişimi bitir</button></div>`
            : managerGrant && item.active && item.adminStatus === "SCHEDULED"
              ? '<span class="muted">Başlaması bekleniyor</span>'
              : '<span class="muted">Ödeme kaynaklı veya geçmiş kayıt · buradan değiştirilemez</span>';
          const period = `${item.effectiveAt ? new Date(item.effectiveAt).toLocaleDateString("tr-TR") : "—"} – ${item.expiresAt ? new Date(item.expiresAt).toLocaleDateString("tr-TR") : "Süresiz"}`;
          return `<article class="user-entitlement-card"><div class="user-entitlement-card-main"><div><span class="eyebrow">${item.scope === "PERSONAL" ? "Kişisel erişim" : `Kurum · ${escapeHtml(item.tenantName)}`}</span><h4>${escapeHtml(planLabel(item.plan))}</h4></div><span class="badge ${item.adminStatus === "ACTIVE" ? "badge-success" : item.adminStatus === "SCHEDULED" ? "badge-info" : item.adminStatus === "EXPIRED" ? "badge-warning" : "badge-neutral"}">${escapeHtml(entitlementStatusLabel(item.adminStatus))}</span></div><div class="user-entitlement-meta"><span>${escapeHtml(entitlementSourceLabel(item.source))}</span><span>${escapeHtml(period)}</span></div>${item.features?.length ? `<ul class="entitlement-feature-list">${item.features.map((feature) => `<li>${escapeHtml(feature)}</li>`).join("")}</ul>` : ""}${actions}</article>`;
        })
        .join("")
    : '<div class="user-empty-state"><strong>Yönetici paketi yok</strong><p>Varsayılan ücretsiz erişim dışında tanımlı bir hak bulunmuyor.</p></div>';
  const currentAccessRows = accountContexts.length
    ? accountContexts
        .map((context) => {
          const right = context.packageRight;
          const contextLabel =
            context.tenantType === "INDIVIDUAL"
              ? "Kişisel çalışma alanı"
              : `Kurum · ${context.tenantName}`;
          const statusClass =
            right.status === "ACTIVE" || right.status === "DEFAULT"
              ? "badge-success"
              : right.status === "SCHEDULED"
                ? "badge-info"
                : right.status === "EXPIRED"
                  ? "badge-warning"
                  : "badge-neutral";
          const period = right.effectiveAt
            ? `${new Date(right.effectiveAt).toLocaleDateString("tr-TR")} – ${right.expiresAt ? new Date(right.expiresAt).toLocaleDateString("tr-TR") : "Süresiz"}`
            : "Varsayılan erişim dönemi";
          return `<article class="user-current-access-card"><div class="user-entitlement-card-main"><div><span class="eyebrow">${escapeHtml(contextLabel)}</span><h4>${escapeHtml(planLabel(right.plan))}</h4></div><span class="badge ${statusClass}">${escapeHtml(entitlementStatusLabel(right.status))}</span></div><div class="user-entitlement-meta"><span>${escapeHtml(entitlementSourceLabel(right.source))}</span><span>${escapeHtml(period)}</span></div>${right.features?.length ? `<ul class="entitlement-feature-list">${right.features.map((feature) => `<li>${escapeHtml(feature)}</li>`).join("")}</ul>` : ""}</article>`;
        })
        .join("")
    : '<div class="user-empty-state"><strong>Doğrulanmış hesap alanı bulunamadı</strong><p>Bu nedenle bu kullanıcı için paket kapsamı belirlenemiyor.</p></div>';
  const activity = u.activity ?? [];
  const billingSubscriptions = u.billingSubscriptions ?? [];
  const billingPayments = u.billingPayments ?? [];
  $("user-detail-body").innerHTML = `
    ${hasStudentRole && canAccessPage("students") && canAccessPage("analytics") ? `<section class="user-profile-student-link"><div><span class="eyebrow">Öğrenci kaydı</span><strong>Öğrenci çalışma alanı ve ilerleme verileri</strong><p>Öğrenci verileri korunur; incelemek için mevcut öğrenci ayrıntısını açın.</p></div><button type="button" class="btn btn-secondary" data-user-open-student="${escapeHtml(u.id)}">Öğrenci ayrıntılarını aç</button></section>` : ""}
    <p id="user-profile-action-status" class="user-profile-action-status" role="status" aria-live="polite">${escapeHtml(notice)}</p>
    <div class="user-profile-layout">
      <div class="user-profile-main-column">
        <section class="user-profile-panel" aria-labelledby="user-general-title"><div class="user-profile-panel-heading"><div><span class="eyebrow">Hesap</span><h3 id="user-general-title">Genel bilgiler</h3></div><span>${u.platformRole ? `<span class="badge badge-info">${escapeHtml(platformRoleLabel(u.platformRole))}</span>` : ""}</span></div><form id="user-detail-form" class="detail-edit-form" novalidate><div class="form-grid"><label class="field"><span>Ad soyad *</span><input id="user-detail-name" type="text" maxlength="120" required value="${escapeHtml(u.displayName ?? "")}" /></label><label class="field"><span>E-posta *</span><input id="user-detail-email" type="email" maxlength="254" required value="${escapeHtml(u.email ?? "")}" /></label><label class="field"><span>Telefon</span><input id="user-detail-phone" type="text" maxlength="30" value="${escapeHtml(u.phone ?? "")}" /></label><label class="field"><span>Doğum yılı</span><input id="user-detail-birthyear" type="number" min="1900" max="${new Date().getFullYear()}" value="${u.birthYear ?? ""}" /></label><label class="field"><span>Hesap durumu</span><select id="user-detail-status">${setSelectedOption(
          Object.entries(USER_STATUS_LABELS)
            .map(([value, label]) => `<option value="${value}">${label}</option>`)
            .join(""),
          u.status,
        )}</select></label></div><div class="user-profile-form-footer"><span id="user-detail-save-status" class="muted" role="status" aria-live="polite">${escapeHtml(notice)}</span><button id="user-detail-save" type="submit" class="btn btn-primary"><span class="btn-label">Bilgileri kaydet</span><span class="btn-spinner hidden" aria-hidden="true"></span></button></div></form><dl class="user-profile-facts"><div><dt>E-posta doğrulaması</dt><dd>${u.emailVerifiedAt ? `Doğrulandı · ${new Date(u.emailVerifiedAt).toLocaleDateString("tr-TR")}` : "Doğrulanmadı"}</dd></div><div><dt>Son giriş</dt><dd>${u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString("tr-TR") : "Henüz giriş yok"}</dd></div><div><dt>Kayıt tarihi</dt><dd>${u.createdAt ? new Date(u.createdAt).toLocaleDateString("tr-TR") : "—"}</dd></div><div><dt>Kullanıcı kimliği</dt><dd><code>${escapeHtml(u.id)}</code></dd></div>${u.nationalId ? `<div><dt>Kimlik bilgisi</dt><dd>•••••••••${escapeHtml(u.nationalId.slice(-2))}</dd></div>` : ""}</dl></section>
        <section class="user-profile-panel" aria-labelledby="personal-context-title"><div class="user-profile-panel-heading"><div><span class="eyebrow">Bireysel hesap</span><h3 id="personal-context-title">Kişisel hesap alanı</h3><p>Kişisel çalışma alanı kurum değildir; teknik bağlantı ve öğrenci verileri korunur.</p></div></div><div class="personal-context-grid">${personalContextCards}</div></section>
        <section class="user-profile-panel" aria-labelledby="organization-membership-title"><div class="user-profile-panel-heading"><div><span class="eyebrow">Kurum ilişkileri</span><h3 id="organization-membership-title">Kurum üyelikleri <span class="count-pill">${memberships.length}</span></h3></div></div>${memberships.length ? `<div class="table-wrap"><table class="data-table membership-table"><thead><tr><th>Kurum</th><th>Rol</th><th>Üyelik durumu</th><th>Tarih</th><th>İşlem</th></tr></thead><tbody>${memberships.map((m) => `<tr><td><strong>${escapeHtml(m.tenantName)}</strong><small class="cell-muted">${escapeHtml(tenantTypeLabel(m.tenantType))}${m.tenantDeleted ? " · silinmiş kurum" : ""}</small></td><td><select class="mem-role-select" data-mem-role="${escapeHtml(m.id)}">${setSelectedOption(membershipRoleOptions("ORGANIZATION"), m.role)}</select></td><td><div>${membershipStatusBadge(m.status)}<select class="mem-status-select" data-mem-status="${escapeHtml(m.id)}">${setSelectedOption(statusOptions, m.status)}</select></div></td><td>${m.startedAt ? new Date(m.startedAt).toLocaleDateString("tr-TR") : "—"}${m.endedAt ? `<small class="cell-muted">Bitiş: ${new Date(m.endedAt).toLocaleDateString("tr-TR")}</small>` : ""}</td><td><div class="membership-row-actions"><button type="button" class="btn btn-ghost btn-sm" data-mem-update="${escapeHtml(m.id)}">Uygula</button><button type="button" class="btn btn-danger btn-sm" data-mem-remove="${escapeHtml(m.id)}">Kaldır</button></div></td></tr>`).join("")}</tbody></table></div>` : '<div class="user-empty-state"><strong>Kurum üyeliği yok</strong><p>Kişisel hesap alanı bu listede gösterilmez ve kurum üyeliği sayılmaz.</p></div>'}<details class="user-secondary-disclosure"><summary>Kurum üyeliği ekle</summary><div class="membership-add-row"><label class="field"><span>Gerçek kurum</span><select id="membership-add-tenant"><option value="">Kurumlar yükleniyor…</option></select></label><label class="field"><span>Rol</span><select id="membership-add-role"><option value="">Rol seçin…</option></select></label><label class="field"><span>Durum</span><select id="membership-add-status">${statusOptions}</select></label><button id="membership-add-btn" type="button" class="btn btn-secondary">Üyelik ekle</button></div></details></section>
        <section class="user-profile-panel" aria-labelledby="user-password-title"><details class="user-secondary-disclosure"><summary id="user-password-title">Parola yönetimi</summary><div class="membership-add-row"><label class="field"><span>Yeni parola</span><input id="user-detail-new-password" type="password" minlength="8" maxlength="128" autocomplete="new-password" /></label><button id="user-detail-password-btn" type="button" class="btn btn-secondary">Parolayı yenile</button></div><p id="user-detail-password-status" class="muted" role="status" aria-live="polite"></p></details></section>
        <section class="user-profile-panel" aria-labelledby="user-education-relations-title"><div class="user-profile-panel-heading"><div><span class="eyebrow">Bağlantılar</span><h3 id="user-education-relations-title">Eğitim ilişkileri</h3></div></div><div class="user-related-grid"><article><h4>Şube bağlantıları <span class="count-pill">${branches.length}</span></h4>${branches.length ? `<ul class="compact-list">${branches.map((item) => `<li><strong>${escapeHtml(item.name)}</strong> · ${escapeHtml(item.tenantName)} · ${escapeHtml(generalStatusLabel(item.status))}</li>`).join("")}</ul>` : '<p class="muted">Şube bağlantısı yok.</p>'}</article><article><h4>Öğretmen sınıf atamaları <span class="count-pill">${classAssignments.length}</span></h4>${classAssignments.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Kurum</th><th>Sınıf</th><th>Şube / yıl</th><th>Durum</th></tr></thead><tbody>${classAssignments.map((item) => `<tr><td>${escapeHtml(item.tenantName)}</td><td>${escapeHtml(item.className)}</td><td>${escapeHtml(item.branchName)} · ${escapeHtml(item.academicYearName)}</td><td>${escapeHtml(generalStatusLabel(item.status))}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">Sınıf ataması yok.</p>'}</article><article><h4>Öğrenci kayıtları <span class="count-pill">${enrollments.length}</span></h4>${enrollments.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Kurum</th><th>Sınıf</th><th>Durum</th></tr></thead><tbody>${enrollments.map((item) => `<tr><td>${escapeHtml(item.tenantName)}</td><td>${escapeHtml(item.className)}</td><td>${escapeHtml(generalStatusLabel(item.status))}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">Öğrenci kaydı yok.</p>'}</article></div></section>
      </div>
      <aside class="user-profile-side-column">
        <section class="user-profile-panel user-entitlements-panel" aria-labelledby="user-current-access-title"><div class="user-profile-panel-heading"><div><span class="eyebrow">Paket ve erişim</span><h3 id="user-current-access-title">Güncel paket durumu</h3><p>Paket hakkı, ödeme aboneliğinden ayrı değerlendirilir.</p></div></div><div class="user-current-access-list">${currentAccessRows}</div></section>
        <section class="user-profile-panel user-entitlements-panel" aria-labelledby="user-entitlements-title"><div class="user-profile-panel-heading"><div><span class="eyebrow">Yönetici paketleri</span><h3 id="user-entitlements-title">Paket geçmişi <span class="count-pill">${entitlements.length}</span></h3></div></div><div class="user-entitlement-list">${entitlementRows}</div><p class="user-profile-note">Yalnızca yönetici tarafından tanımlanan paketler buradan değiştirilebilir. Ödeme sağlayıcısı abonelikleri ayrı gösterilir.</p></section>
        <section class="user-profile-panel" aria-labelledby="billing-title"><div class="user-profile-panel-heading"><div><span class="eyebrow">Ödeme sistemi</span><h3 id="billing-title">Ödeme abonelikleri</h3></div></div>${billingSubscriptions.length ? `<div class="billing-summary-list">${billingSubscriptions.map((subscription) => `<article><div><strong>${escapeHtml(subscription.tenantName)}</strong><span class="badge ${subscription.status === "ACTIVE" ? "badge-success" : "badge-neutral"}">${escapeHtml(generalStatusLabel(subscription.status))}</span></div><p>${escapeHtml(formatBillingPeriod(subscription.billingPeriod))} · ${subscription.currentPeriodStart ? new Date(subscription.currentPeriodStart).toLocaleDateString("tr-TR") : "—"} – ${subscription.currentPeriodEnd ? new Date(subscription.currentPeriodEnd).toLocaleDateString("tr-TR") : "—"}</p><small>${subscription.cancelRequestedAt ? `Yenileme iptal talebi: ${new Date(subscription.cancelRequestedAt).toLocaleDateString("tr-TR")}` : subscription.canceledAt ? `Sonlandırıldı: ${new Date(subscription.canceledAt).toLocaleDateString("tr-TR")}` : "Otomatik yenileme bilgisi bu kayıtta sunulmuyor."}</small></article>`).join("")}</div>` : '<p class="user-empty-state compact">Ödeme sağlayıcısında kayıtlı abonelik yok.</p>'}<h4 class="billing-subheading">Gerçek ödeme kayıtları</h4>${billingPayments.length ? `<div class="billing-summary-list">${billingPayments.map((payment) => `<article><div><strong>${payment.amountMinor !== null && payment.currency ? escapeHtml(new Intl.NumberFormat("tr-TR", { style: "currency", currency: payment.currency }).format(payment.amountMinor / 100)) : "Tutar belirtilmemiş"}</strong><span class="badge ${payment.status === "SUCCEEDED" ? "badge-success" : "badge-neutral"}">${escapeHtml(generalStatusLabel(payment.status))}</span></div><p>${escapeHtml(payment.tenantName)} · ${payment.occurredAt ? new Date(payment.occurredAt).toLocaleString("tr-TR") : new Date(payment.createdAt).toLocaleString("tr-TR")}</p></article>`).join("")}</div>` : '<p class="user-empty-state compact">Henüz doğrulanmış ödeme kaydı yok.</p>'}</section>
        <section class="user-profile-panel" aria-labelledby="user-activity-title"><div class="user-profile-panel-heading"><div><span class="eyebrow">Denetim izi</span><h3 id="user-activity-title">Yönetim geçmişi</h3></div></div>${activity.length ? `<ol class="user-activity-list">${activity.map((item) => `<li><span class="user-activity-dot"></span><div><strong>${escapeHtml(userAuditEventLabel(item))}</strong><p>${new Date(item.createdAt).toLocaleString("tr-TR")}${item.actor?.displayName ? ` · ${escapeHtml(item.actor.displayName)}` : ""}</p></div></li>`).join("")}</ol>` : '<p class="user-empty-state compact">Gösterilebilen işlem geçmişi yok.</p>'}</section>
      </aside>
    </div>`;
  void populateMembershipTenantSelect();
}

function setUserDetailLoading(isLoading) {
  setAsyncButtonState($("user-detail-save"), isLoading, "Kaydediliyor…");
}

async function submitUserDetailForm(event) {
  event.preventDefault();
  if (!userDetailCurrent) return;
  const status = $("user-detail-save-status");
  if (status) status.textContent = "";
  const payload = {
    displayName: $("user-detail-name").value.trim(),
    email: $("user-detail-email").value.trim(),
    phone: $("user-detail-phone").value.trim() || null,
    status: $("user-detail-status").value,
  };
  const birthYear = $("user-detail-birthyear").value.trim();
  payload.birthYear = birthYear ? Number(birthYear) : null;
  if (!payload.displayName || !payload.email) {
    if (status) status.textContent = "Ad soyad ve e-posta gereklidir.";
    return;
  }
  setUserDetailLoading(true);
  try {
    const updated = await parseResponse(
      await userApi(`/${encodeURIComponent(userDetailCurrent.id)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    );
    userDetailCurrent = updated;
    renderUserDetail(updated, "Değişiklikler kaydedildi.");
    void loadUsers();
  } catch (err) {
    if (status) status.textContent = err.message || "Değişiklikler kaydedilemedi.";
  } finally {
    setUserDetailLoading(false);
  }
}

async function resetAdminUserPassword() {
  const button = $("user-detail-password-btn");
  const input = $("user-detail-new-password");
  const status = $("user-detail-password-status");
  if (!button || !input || !userDetailCurrent) return;
  const password = input.value;
  if (password.length < 8) {
    status.textContent = "Parola en az 8 karakter olmalı.";
    return;
  }
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  status.textContent = "Parola güncelleniyor…";
  try {
    await parseResponse(
      await userApi(`/${encodeURIComponent(userDetailCurrent.id)}/password`, {
        method: "POST",
        body: JSON.stringify({ password }),
      }),
    );
    input.value = "";
    status.textContent = "Yeni parola kaydedildi.";
  } catch (err) {
    status.textContent = err.message || "Parola güncellenemedi.";
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

async function createAdminUserEntitlement() {
  openUserEntitlementDialog("start");
}

function localDateTimeValue(value = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function openUserEntitlementDialog(action, entitlement = null) {
  if (!userDetailCurrent) return;
  const dialog = $("user-entitlement-dialog");
  const form = $("user-entitlement-form");
  const scope = $("user-entitlement-scope");
  const organization = $("user-entitlement-organization");
  const scopes = [];
  const personalContexts = userDetailCurrent.personalContexts ?? [];
  const hasPersonalContext = personalContexts.some(
    (context) =>
      !context.tenantDeleted &&
      context.tenantStatus === "ACTIVE" &&
      !context.membershipDeleted &&
      context.membershipStatus === "ACTIVE" &&
      context.membershipRole === "STUDENT",
  );
  const organizations = [
    ...new Map(
      (userDetailCurrent.memberships ?? [])
        .filter(
          (item) =>
            item.tenantType === "ORGANIZATION" &&
            item.status === "ACTIVE" &&
            !item.deleted &&
            !item.tenantDeleted &&
            item.tenantStatus === "ACTIVE",
        )
        .map((item) => [item.tenantId, item]),
    ).values(),
  ];
  if (action === "start") {
    if (hasPersonalContext) scopes.push(["PERSONAL", "Yalnızca bu kişinin hesabı"]);
    if (organizations.length) scopes.push(["ORGANIZATION", "Kurumun tamamı"]);
  }
  if (action === "start" && !scopes.length) {
    const status = $("user-profile-action-status");
    if (status)
      status.textContent =
        "Paket başlatılamadı: etkin ve doğrulanmış kişisel alan veya kurum üyeliği yok.";
    return;
  }

  $("user-entitlement-action").value = action;
  $("user-entitlement-id").value = entitlement?.id ?? "";
  $("user-entitlement-dialog-title").textContent =
    action === "start"
      ? "Paket başlat"
      : action === "extend"
        ? "Paket süresini uzat"
        : "Paketi değiştir";
  $("user-entitlement-submit").textContent =
    action === "start"
      ? "Paketi başlat"
      : action === "extend"
        ? "Süreyi uzat"
        : "Değişikliği kaydet";
  $("user-entitlement-scope-field").classList.toggle(
    "hidden",
    action !== "start" || scopes.length < 2,
  );
  scope.innerHTML =
    action === "start"
      ? scopes.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")
      : `<option value="${entitlement?.scope ?? "PERSONAL"}">${entitlement?.scope === "ORGANIZATION" ? "Kurumun tamamı" : "Kişisel hesap"}</option>`;
  scope.disabled = action !== "start" || scopes.length < 2;
  if (action === "start" && scopes.length === 1) scope.value = scopes[0][0];
  organization.innerHTML = `<option value="">Kurum seçin…</option>${organizations.map((item) => `<option value="${escapeHtml(item.tenantId)}">${escapeHtml(item.tenantName)}</option>`).join("")}`;
  if (entitlement?.scope === "ORGANIZATION") organization.value = entitlement.tenantId;
  $("user-entitlement-organization-field").classList.toggle(
    "hidden",
    action !== "start" || scope.value !== "ORGANIZATION",
  );
  $("user-entitlement-plan-field").classList.toggle("hidden", action === "extend");
  $("user-entitlement-effective-field").classList.toggle("hidden", action === "extend");
  const expiresField = $("user-entitlement-expires-field");
  expiresField.classList.remove("hidden");
  $("user-entitlement-plan").value = entitlement?.plan ?? "PLAN_PREMIUM";
  $("user-entitlement-effective").value = localDateTimeValue(
    action === "change" ? new Date() : (entitlement?.effectiveAt ?? new Date()),
  );
  $("user-entitlement-expires").value = entitlement?.expiresAt
    ? localDateTimeValue(entitlement.expiresAt)
    : "";
  $("user-entitlement-expires").required = action === "extend";
  const status = $("user-entitlement-form-status");
  status.textContent =
    action === "start" && scope.value === "ORGANIZATION"
      ? "Kurum kapsamındaki mevcut üyeler bu paketten etkilenir. Kaydetmeden önce kurum adını kontrol edin."
      : action === "change"
        ? "Değişiklik yeni bir paket kaydı oluşturur; önceki paket geçmişte korunur."
        : action === "extend"
          ? "Yeni bitiş tarihi mevcut tarihten ileri olmalıdır. Süresiz paket bu işlemle uzatılamaz."
          : "Yönetici tarafından tanımlanan manuel paket oluşturulur. Ödeme aboneliği başlatılmaz.";
  dialog.classList.remove("hidden");
  form.dataset.action = action;
}

function updateUserEntitlementScope() {
  const organizationField = $("user-entitlement-organization-field");
  const action = $("user-entitlement-action").value;
  organizationField.classList.toggle(
    "hidden",
    action !== "start" || $("user-entitlement-scope").value !== "ORGANIZATION",
  );
  const status = $("user-entitlement-form-status");
  if (action === "start") {
    status.textContent =
      $("user-entitlement-scope").value === "ORGANIZATION"
        ? "Kurum kapsamındaki mevcut üyeler bu paketten etkilenir. Kaydetmeden önce kurum adını kontrol edin."
        : "Yönetici tarafından tanımlanan kişisel paket oluşturulur. Kurum seçilmez.";
  }
}

function closeUserEntitlementDialog() {
  $("user-entitlement-dialog").classList.add("hidden");
  $("user-entitlement-form").reset();
}

function buildUserEntitlementRequest({
  action,
  id,
  userId,
  scope,
  plan,
  effectiveAt,
  expiresAt,
  tenantId,
}) {
  const toIso = (value) => {
    if (!value) return undefined;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw new Error("Geçerli bir tarih seçin.");
    return date.toISOString();
  };

  if (action === "start") {
    const payload = {
      scope,
      plan,
      ...(toIso(effectiveAt) ? { effectiveAt: toIso(effectiveAt) } : {}),
      ...(toIso(expiresAt) ? { expiresAt: toIso(expiresAt) } : {}),
      ...(scope === "PERSONAL" ? { userId } : { tenantId }),
    };
    if (scope === "PERSONAL" && !userId) throw new Error("Kullanıcı kaydı doğrulanamadı.");
    if (scope === "ORGANIZATION" && !tenantId) throw new Error("Paket için kurum seçin.");
    return { path: "", method: "POST", payload };
  }
  if (action === "extend") {
    const nextExpiry = toIso(expiresAt);
    if (!nextExpiry) throw new Error("Yeni bitiş tarihini seçin.");
    return {
      path: `/${encodeURIComponent(id)}`,
      method: "PATCH",
      payload: { expiresAt: nextExpiry },
    };
  }
  if (action === "change") {
    const transitionAt = toIso(effectiveAt);
    if (!transitionAt) throw new Error("Paket geçiş tarihini seçin.");
    const nextExpiry = toIso(expiresAt);
    return {
      path: `/${encodeURIComponent(id)}/change-plan`,
      method: "POST",
      payload: {
        plan,
        effectiveAt: transitionAt,
        ...(nextExpiry ? { expiresAt: nextExpiry } : {}),
      },
    };
  }
  if (action === "end") {
    return { path: `/${encodeURIComponent(id)}`, method: "PATCH", payload: { active: false } };
  }
  throw new Error("Desteklenmeyen paket işlemi.");
}

async function submitUserEntitlementForm(event) {
  event.preventDefault();
  const action = $("user-entitlement-action").value;
  const id = $("user-entitlement-id").value;
  const status = $("user-entitlement-form-status");
  const button = $("user-entitlement-submit");
  if (!userDetailCurrent || !action || userEntitlementSaving) return;
  try {
    const request = buildUserEntitlementRequest({
      action,
      id,
      userId: userDetailCurrent.id,
      scope: $("user-entitlement-scope").value,
      plan: $("user-entitlement-plan").value,
      effectiveAt: $("user-entitlement-effective").value,
      expiresAt: $("user-entitlement-expires").value,
      tenantId: $("user-entitlement-organization").value,
    });
    userEntitlementSaving = true;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    status.textContent = "İşlem kaydediliyor…";
    await parseResponse(
      await entitlementAdminApi(request.path, {
        method: request.method,
        body: JSON.stringify(request.payload),
      }),
    );
    const userId = userDetailCurrent.id;
    closeUserEntitlementDialog();
    const successMessage =
      action === "start"
        ? "Paket başlatıldı."
        : action === "extend"
          ? "Paket süresi uzatıldı."
          : "Paket değiştirildi; önceki kayıt geçmişte korundu.";
    await openUserDetail(userId, successMessage);
    void loadUsers();
  } catch (err) {
    status.textContent = err.message || "Paket işlemi tamamlanamadı.";
  } finally {
    userEntitlementSaving = false;
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

async function endManagedUserEntitlement(id, button = null) {
  const entitlement = (userDetailCurrent?.entitlements ?? []).find((item) => item.id === id);
  if (
    !entitlement ||
    entitlement.source !== "ADMIN" ||
    !entitlement.active ||
    userEntitlementSaving
  )
    return;
  if (
    !window.confirm(
      "Bu yönetici paketinin erişimini sonlandırmak istiyor musunuz? Geçmiş kayıt korunur.",
    )
  )
    return;
  const status = $("user-profile-action-status");
  userEntitlementSaving = true;
  if (button) {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
  }
  if (status) status.textContent = "Erişim sonlandırılıyor…";
  try {
    const request = buildUserEntitlementRequest({ action: "end", id });
    await parseResponse(
      await entitlementAdminApi(request.path, {
        method: request.method,
        body: JSON.stringify(request.payload),
      }),
    );
    const userId = userDetailCurrent.id;
    await openUserDetail(userId, "Paket erişimi sonlandırıldı. Kayıt geçmişte korundu.");
    void loadUsers();
  } catch (err) {
    if (status) status.textContent = err.message || "Erişim sonlandırılamadı.";
  } finally {
    userEntitlementSaving = false;
    if (button) {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  }
}

function handleUserEntitlementAction(event) {
  const button = event.target.closest("[data-entitlement-action]");
  if (!button) return;
  const item = (userDetailCurrent?.entitlements ?? []).find(
    (entitlement) => entitlement.id === button.dataset.entitlementId,
  );
  if (!item || item.source !== "ADMIN") return;
  if (button.dataset.entitlementAction === "end") {
    void endManagedUserEntitlement(item.id, button);
  } else {
    openUserEntitlementDialog(button.dataset.entitlementAction, item);
  }
}

function setPersonalContextRecoveryStatus(message, state = "", panel = null) {
  const status =
    panel?.querySelector("[data-personal-context-recovery-status]") ??
    $("user-profile-action-status");
  if (!status) return;
  status.textContent = message;
  if (state) status.dataset.state = state;
  else delete status.dataset.state;
}

function personalContextRecoveryPrompt(tenantId) {
  const safeTenantId = escapeHtml(tenantId);
  return `<p>Yalnızca sunucunun aynı öğrenciye ait olduğunu doğruladığı kişisel alan yeniden açılır. Öğrenci profili ve ilerleme kayıtları korunur.</p><div class="personal-context-recovery-actions"><button type="button" class="btn btn-primary btn-sm" data-personal-context-restore-confirm="${safeTenantId}">Geri yüklemeyi onayla</button><button type="button" class="btn btn-ghost btn-sm" data-personal-context-restore-cancel="${safeTenantId}">Vazgeç</button></div><p class="personal-context-recovery-status" data-personal-context-recovery-status role="status" aria-live="polite"></p>`;
}

function personalContextRecoveryAction(tenantId) {
  const safeTenantId = escapeHtml(tenantId);
  return `<p>Sunucu, bu alanın aynı öğrenciye ait olduğunu ve açık silme talebi bulunmadığını doğrulayacaktır.</p><button type="button" class="btn btn-secondary btn-sm" data-personal-context-restore="${safeTenantId}">Kişisel alanı geri yükle</button><p class="personal-context-recovery-status" data-personal-context-recovery-status role="status" aria-live="polite"></p>`;
}

function beginPersonalContextRestore(tenantId, button) {
  const panel = button.closest(".personal-context-recovery");
  if (!userDetailCurrent) {
    setPersonalContextRecoveryStatus(
      "Kullanıcı ayrıntısı güncel değil. Ayrıntıyı yenileyip tekrar deneyin.",
      "error",
      panel,
    );
    return;
  }
  if (userDetailCurrent.status !== "ACTIVE") {
    setPersonalContextRecoveryStatus(
      "Hesap etkin olmadığı için kişisel alan geri yüklenemez.",
      "error",
      panel,
    );
    return;
  }
  if (userEntitlementSaving) {
    setPersonalContextRecoveryStatus(
      "Başka bir kullanıcı işlemi sürüyor. Tamamlanınca tekrar deneyin.",
      "loading",
      panel,
    );
    return;
  }
  if (!panel) {
    setPersonalContextRecoveryStatus(
      "Kurtarma alanı yenilenemedi. Kullanıcı ayrıntısını yenileyip tekrar deneyin.",
      "error",
    );
    return;
  }
  panel.innerHTML = personalContextRecoveryPrompt(tenantId);
  setPersonalContextRecoveryStatus(
    "Geri yükleme henüz yapılmadı. Devam etmek için aşağıda onaylayın.",
    "",
    panel,
  );
}

function cancelPersonalContextRestore(tenantId, button) {
  const panel = button.closest(".personal-context-recovery");
  if (panel) panel.innerHTML = personalContextRecoveryAction(tenantId);
  setPersonalContextRecoveryStatus(
    "Geri yükleme iptal edildi; hiçbir kayıt değiştirilmedi.",
    "",
    panel,
  );
}

async function restoreUserPersonalContext(tenantId, button) {
  const panel = button.closest(".personal-context-recovery");
  if (!userDetailCurrent) {
    setPersonalContextRecoveryStatus(
      "Kullanıcı ayrıntısı güncel değil. Ayrıntıyı yenileyip tekrar deneyin.",
      "error",
      panel,
    );
    return;
  }
  if (userDetailCurrent.status !== "ACTIVE") {
    setPersonalContextRecoveryStatus(
      "Hesap etkin olmadığı için kişisel alan geri yüklenemez.",
      "error",
      panel,
    );
    return;
  }
  if (userEntitlementSaving) {
    setPersonalContextRecoveryStatus(
      "Başka bir kullanıcı işlemi sürüyor. Tamamlanınca tekrar deneyin.",
      "loading",
      panel,
    );
    return;
  }
  const userId = userDetailCurrent.id;
  userEntitlementSaving = true;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  setPersonalContextRecoveryStatus("Kişisel alan güvenli biçimde doğrulanıyor…", "loading", panel);
  try {
    await parseResponse(
      await userApi(`/${encodeURIComponent(userId)}/personal-context/restore`, {
        method: "POST",
        body: JSON.stringify({ tenantId }),
      }),
    );
    await openUserDetail(
      userId,
      "Aynı kişisel çalışma alanı geri yüklendi. Mevcut öğrenci kayıtları korundu.",
    );
    void loadUsers();
  } catch (err) {
    setPersonalContextRecoveryStatus(
      err.message || "Kişisel alan geri yüklenemedi; kayıtlar değiştirilmedi.",
      "error",
      panel,
    );
  } finally {
    userEntitlementSaving = false;
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

async function populateMembershipTenantSelect() {
  const select = $("membership-add-tenant");
  if (!select) return;
  try {
    const res = await fetch("/admin/tenants?page=1&pageSize=100", {
      headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
    });
    const body = await parseResponse(res);
    const options = body.items
      .map(
        (t) =>
          `<option value="${t.id}" data-type="${t.type}">${escapeHtml(t.name)} (${tenantTypeLabel(t.type)})</option>`,
      )
      .join("");
    select.innerHTML = options
      ? `<option value="">Kurum seçin…</option>${options}`
      : `<option value="">Kurum bulunamadı</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Kurumlar yüklenemedi</option>`;
  }
}

function setSelectedOption(html, value) {
  return html
    .split("</option>")
    .join("</option>")
    .replace(new RegExp(`value="${value}"`), `value="${value}" selected`);
}

async function updateMembership(membershipId) {
  const roleSelect = document.querySelector(`[data-mem-role="${membershipId}"]`);
  const statusSelect = document.querySelector(`[data-mem-status="${membershipId}"]`);
  if (!roleSelect || !statusSelect) return;

  const payload = {};
  const role = roleSelect.value;
  const status = statusSelect.value;
  if (role) payload.role = role;
  if (status) payload.status = status;

  try {
    const res = await membershipApi(`/${encodeURIComponent(membershipId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    await parseResponse(res);
    await openUserDetail(userDetailCurrent.id);
    void loadUsers();
  } catch (err) {
    showUserError(err.message || "Üyelik güncellenemedi.");
  }
}

async function removeMembership(membershipId) {
  if (!window.confirm("Bu üyeliği kaldırmak istediğinize emin misiniz?")) return;
  try {
    const res = await membershipApi(`/${encodeURIComponent(membershipId)}`, {
      method: "DELETE",
    });
    await parseResponse(res);
    await openUserDetail(userDetailCurrent.id);
    void loadUsers();
  } catch (err) {
    showUserError(err.message || "Üyelik kaldırılamadı.");
  }
}

async function addMembership() {
  const tenantId = $("membership-add-tenant").value;
  const role = $("membership-add-role").value;
  const status = $("membership-add-status").value;

  if (!tenantId) {
    showUserError("Lütfen bir kurum seçin.");
    return;
  }

  try {
    const res = await membershipApi("", {
      method: "POST",
      body: JSON.stringify({ userId: userDetailCurrent.id, tenantId, role, status }),
    });
    await parseResponse(res);
    await openUserDetail(userDetailCurrent.id);
    void loadUsers();
  } catch (err) {
    showUserError(err.message || "Üyelik eklenemedi.");
  }
}

async function deleteUser(id) {
  const user = userDetailCurrent?.id === id ? userDetailCurrent : userData.find((u) => u.id === id);
  const label = user ? user.displayName : id;
  if (
    !window.confirm(
      `"${label}" hesabı silinen kullanıcılara taşınacak. Hesap gizlenecek ve oturumları kapatılacak; bu ekrandan geri yükleyebilirsiniz. Devam edilsin mi?`,
    )
  )
    return;

  try {
    const res = await userApi(`/${encodeURIComponent(id)}`, { method: "DELETE" });
    await parseResponse(res);
    if (userDetailCurrent?.id === id) returnToUserList();
    userPage = 1;
    await loadUsers();
  } catch (err) {
    showUserError(err.message || "Kullanıcı silinemedi.");
  }
}

async function restoreDeletedUser(id, button = null) {
  if (button) {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
  }
  try {
    await parseResponse(await userApi(`/${encodeURIComponent(id)}/restore`, { method: "POST" }));
    await loadUsers();
  } catch (err) {
    showUserError(err.message || "Kullanıcı geri yüklenemedi.");
  } finally {
    if (button) {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  }
}

function openPermanentDeleteDialog(user) {
  if (!user || user.deletedAt == null || user.platformRole || permanentDeleteSaving) return;
  permanentDeleteTarget = { id: user.id, displayName: user.displayName, email: user.email };
  $("permanent-user-delete-name").textContent = user.displayName || "İsimsiz kullanıcı";
  $("permanent-user-delete-email").textContent = user.email || "E-posta yok";
  $("permanent-user-delete-confirmation").value = "";
  $("permanent-user-delete-submit").disabled = true;
  $("permanent-user-delete-status").textContent = "";
  $("permanent-user-delete-status").classList.add("hidden");
  $("permanent-user-delete-dialog").classList.remove("hidden");
  $("permanent-user-delete-confirmation").focus();
}

function closePermanentDeleteDialog() {
  if (permanentDeleteSaving) return;
  $("permanent-user-delete-dialog").classList.add("hidden");
  $("permanent-user-delete-form").reset();
  permanentDeleteTarget = null;
}

function updatePermanentDeleteConfirmation() {
  const confirmed = $("permanent-user-delete-confirmation").value.trim() === "KALICI SİL";
  $("permanent-user-delete-submit").disabled = !confirmed || permanentDeleteSaving;
}

async function submitPermanentUserDelete(event) {
  event.preventDefault();
  if (!permanentDeleteTarget || permanentDeleteSaving) return;
  if ($("permanent-user-delete-confirmation").value.trim() !== "KALICI SİL") {
    updatePermanentDeleteConfirmation();
    return;
  }
  const targetId = permanentDeleteTarget.id;
  const button = $("permanent-user-delete-submit");
  const status = $("permanent-user-delete-status");
  permanentDeleteSaving = true;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  status.textContent = "Kalıcı silme kontrol ediliyor…";
  status.classList.remove("hidden");
  try {
    await parseResponse(
      await userApi(`/${encodeURIComponent(targetId)}/permanent`, {
        method: "DELETE",
        body: JSON.stringify({ confirmation: "KALICI_SIL" }),
      }),
    );
    permanentDeleteSaving = false;
    closePermanentDeleteDialog();
    await loadUsers();
  } catch (err) {
    status.textContent = err.message || "Kullanıcı kalıcı olarak silinemedi.";
  } finally {
    permanentDeleteSaving = false;
    button.disabled = $("permanent-user-delete-confirmation").value.trim() !== "KALICI SİL";
    button.removeAttribute("aria-busy");
  }
}

function handleUserListClick(event) {
  const detailBtn = event.target.closest("[data-user-detail-id]");
  const deleteBtn = event.target.closest("[data-user-delete-id]");
  const restoreBtn = event.target.closest("[data-user-restore-id]");
  const permanentDeleteBtn = event.target.closest("[data-user-permanent-delete-id]");

  if (restoreBtn) {
    void restoreDeletedUser(restoreBtn.dataset.userRestoreId, restoreBtn);
  } else if (permanentDeleteBtn) {
    const user = userData.find(
      (item) => item.id === permanentDeleteBtn.dataset.userPermanentDeleteId,
    );
    openPermanentDeleteDialog(user);
  } else if (detailBtn) {
    void openUserDetail(detailBtn.dataset.userDetailId);
  } else if (deleteBtn) {
    void deleteUser(deleteBtn.dataset.userDeleteId);
  }
}

function setupUserEvents() {
  $("user-list-body").addEventListener("click", handleUserListClick);

  $("user-list-state-tabs").addEventListener("click", (event) => {
    const tab = event.target.closest("[data-user-list-state]");
    if (!tab || !["ACTIVE", "DELETED"].includes(tab.dataset.userListState)) return;
    userListState = tab.dataset.userListState;
    userPage = 1;
    void loadUsers();
  });

  $("user-search").addEventListener("input", () => {
    userPage = 1;
    void loadUsers();
  });
  $("user-status-filter").addEventListener("change", () => {
    userPage = 1;
    void loadUsers();
  });
  $("user-segment-tabs").addEventListener("click", (event) => {
    const tab = event.target.closest("[data-user-segment]");
    if (!tab || !["ORGANIZATION", "INDIVIDUAL", "PLATFORM"].includes(tab.dataset.userSegment))
      return;
    userSegment = tab.dataset.userSegment;
    userPage = 1;
    void loadUsers();
  });
  $("user-prev-btn").addEventListener("click", () => {
    if (userPage > 1) {
      userPage -= 1;
      void loadUsers();
    }
  });
  $("user-next-btn").addEventListener("click", () => {
    userPage += 1;
    void loadUsers();
  });

  $("user-create-btn").addEventListener("click", () => openUserForm("create"));
  $("user-form").addEventListener("submit", submitUserForm);
  $("user-form-close").addEventListener("click", closeUserForm);
  $("user-form-cancel").addEventListener("click", closeUserForm);
  $("user-form-account-type").addEventListener("change", updateUserFormAccountType);

  // Kurum seçildiğinde rol seçenekleri tenant tipine göre filtrelenir.
  $("user-form-tenant").addEventListener("change", (event) => {
    const option = event.target.selectedOptions[0];
    const tenantType = option?.dataset?.type ?? "";
    $("user-form-role").innerHTML =
      `<option value="">Rol seçin…</option>${membershipRoleOptions(tenantType)}`;
  });

  // Üyelik ekleme bölümünde de kurum tipine göre rol filtresi.
  $("user-detail-body").addEventListener("change", (event) => {
    if (event.target.id !== "membership-add-tenant") return;
    const option = event.target.selectedOptions[0];
    const tenantType = option?.dataset?.type ?? "";
    $("membership-add-role").innerHTML =
      `<option value="">Rol seçin…</option>${membershipRoleOptions(tenantType)}`;
  });
  $("user-detail-body").addEventListener("submit", (event) => {
    if (event.target.id === "user-detail-form") void submitUserDetailForm(event);
  });

  $("user-detail-close").addEventListener("click", () => {
    returnToUserList();
  });
  $("user-detail-delete").addEventListener("click", () => {
    if (!userDetailCurrent) return;
    void deleteUser(userDetailCurrent.id);
  });

  $("permanent-user-delete-form").addEventListener("submit", submitPermanentUserDelete);
  $("permanent-user-delete-confirmation").addEventListener(
    "input",
    updatePermanentDeleteConfirmation,
  );
  $("permanent-user-delete-close").addEventListener("click", closePermanentDeleteDialog);
  $("permanent-user-delete-cancel").addEventListener("click", closePermanentDeleteDialog);

  $("user-detail-entitlement-start").addEventListener("click", createAdminUserEntitlement);
  $("user-entitlement-form").addEventListener("submit", submitUserEntitlementForm);
  $("user-entitlement-dialog-close").addEventListener("click", closeUserEntitlementDialog);
  $("user-entitlement-cancel").addEventListener("click", closeUserEntitlementDialog);
  $("user-entitlement-scope").addEventListener("change", updateUserEntitlementScope);

  // Profil içindeki kurum, parola ve öğrenci bağlantısı işlemleri.
  $("user-detail-body").addEventListener("click", (event) => {
    const addBtn = event.target.closest("#membership-add-btn");
    const updateBtn = event.target.closest("[data-mem-update]");
    const removeBtn = event.target.closest("[data-mem-remove]");
    const passwordBtn = event.target.closest("#user-detail-password-btn");
    const studentWorkspaceBtn = event.target.closest("[data-user-open-student]");
    const restorePersonalContextBtn = event.target.closest("[data-personal-context-restore]");
    const restorePersonalContextConfirmBtn = event.target.closest(
      "[data-personal-context-restore-confirm]",
    );
    const restorePersonalContextCancelBtn = event.target.closest(
      "[data-personal-context-restore-cancel]",
    );

    if (event.target.closest("[data-entitlement-action]")) {
      handleUserEntitlementAction(event);
    } else if (restorePersonalContextConfirmBtn) {
      void restoreUserPersonalContext(
        restorePersonalContextConfirmBtn.dataset.personalContextRestoreConfirm,
        restorePersonalContextConfirmBtn,
      );
    } else if (restorePersonalContextCancelBtn) {
      cancelPersonalContextRestore(
        restorePersonalContextCancelBtn.dataset.personalContextRestoreCancel,
        restorePersonalContextCancelBtn,
      );
    } else if (restorePersonalContextBtn) {
      beginPersonalContextRestore(
        restorePersonalContextBtn.dataset.personalContextRestore,
        restorePersonalContextBtn,
      );
    } else if (studentWorkspaceBtn) {
      void openAnalyticsStudentWorkspace(studentWorkspaceBtn.dataset.userOpenStudent, {
        closeUserDetail: true,
      });
    } else if (passwordBtn) {
      void resetAdminUserPassword();
    } else if (addBtn) {
      void addMembership();
    } else if (updateBtn) {
      void updateMembership(updateBtn.dataset.memUpdate);
    } else if (removeBtn) {
      void removeMembership(removeBtn.dataset.memRemove);
    }
  });
}

// ---------- Öğrenci / sınıf kayıtları yönetimi ----------

const ENROLLMENT_STATUS_LABELS = {
  ACTIVE: "Aktif",
  LEFT: "Ayrıldı",
  COMPLETED: "Tamamlandı",
};

let studentPage = 1;
const STUDENT_PAGE_SIZE = 20;
let studentTotal = 0;
let studentData = [];
let studentFormMode = "create";
let studentEditingId = null;
let studentDetailCurrent = null;
let studentDetailRequest = 0;
let studentFilterTenantsLoaded = false;

function studentApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = {
    ...authHeaders(accessToken, tenantId),
    ...(method !== "GET" ? csrfHeaders() : {}),
    ...(options.headers ?? {}),
  };
  if (method === "DELETE") {
    delete headers["content-type"];
  }
  return fetch(`/admin/students${path}`, { ...options, method, headers });
}

function studentOptionsApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = { ...authHeaders(accessToken, tenantId), ...(options.headers ?? {}) };
  return fetch(`/admin/student-options${path}`, { ...options, method, headers });
}

function showStudentError(message) {
  const el = $("student-error");
  el.textContent = message;
  el.classList.remove("hidden");
}

function hideStudentError() {
  $("student-error").classList.add("hidden");
}

function enrollmentStatusBadge(status) {
  const cls = {
    ACTIVE: "badge badge-success",
    LEFT: "badge badge-neutral",
    COMPLETED: "badge badge-info",
  }[status];
  return `<span class="${cls ?? "badge"}">${ENROLLMENT_STATUS_LABELS[status] ?? status}</span>`;
}

async function populateStudentTenantFilter() {
  const select = $("student-tenant-filter");
  if (organizationTenantOption(select)) {
    select.disabled = true;
    select.closest("label.field")?.classList.add("hidden");
    return;
  }
  if (studentFilterTenantsLoaded) return;
  try {
    const res = await fetch("/admin/tenants?page=1&pageSize=100", {
      headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
    });
    const body = await parseResponse(res);
    const options = body.items
      .map(
        (t) =>
          `<option value="${t.id}" data-type="${t.type}">${escapeHtml(t.name)} (${tenantTypeLabel(t.type)})</option>`,
      )
      .join("");
    select.innerHTML = options
      ? `<option value="">Tüm kurumlar</option>${options}`
      : `<option value="">Kurum bulunamadı</option>`;
    studentFilterTenantsLoaded = true;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Kurumlar yüklenemedi</option>`;
  }
}

async function loadStudents() {
  hideStudentError();
  const tbody = $("student-list-body");
  tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Yükleniyor…</td></tr>';

  const search = $("student-search").value.trim();
  const tenantId = $("student-tenant-filter").value;
  const tenantType = $("student-tenant-type-filter").value;
  const status = $("student-status-filter").value;
  const params = new URLSearchParams({
    page: studentPage,
    pageSize: STUDENT_PAGE_SIZE,
  });
  if (search) params.set("search", search);
  if (tenantId) params.set("tenantId", tenantId);
  if (tenantType) params.set("tenantType", tenantType);
  if (status) params.set("status", status);

  try {
    const res = await studentApi(`?${params.toString()}`);
    const body = await parseResponse(res);
    studentData = body.items;
    studentTotal = body.total;

    renderStudentList();
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">—</td></tr>';
    showStudentError(err.message || "Öğrenciler yüklenemedi.");
  }
}

function renderStudentList() {
  const tbody = $("student-list-body");

  if (studentData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Öğrenci bulunamadı.</td></tr>';
  } else {
    tbody.innerHTML = studentData
      .map(
        (s) => `
      <tr>
        <td>
          <button type="button" class="link-btn" data-student-detail-id="${s.id}">
            ${escapeHtml(s.displayName)}
          </button>
        </td>
        <td>${s.email ? escapeHtml(s.email) : "—"}</td>
        <td>${escapeHtml(s.tenantName)} (${tenantTypeLabel(s.tenantType)})${s.tenantConnections?.length > 1 ? `<span class="muted analytics-secondary-line">${s.tenantConnections.length} tenant bağlantısı</span>` : ""}</td>
        <td>${s.className ? escapeHtml(s.className) : "—"}</td>
        <td>${userStatusBadge(s.status)}</td>
        <td class="text-right">
          <button type="button" class="btn btn-ghost btn-sm" data-student-edit-id="${s.id}">Düzenle</button>
          <button type="button" class="btn btn-ghost btn-sm" data-student-delete-id="${s.id}">Sil</button>
        </td>
      </tr>`,
      )
      .join("");
  }

  const totalPages = Math.max(1, Math.ceil(studentTotal / STUDENT_PAGE_SIZE));
  $("student-page-info").textContent =
    `${studentTotal} öğrenci · sayfa ${studentPage}/${totalPages}`;
  $("student-prev-btn").disabled = studentPage <= 1;
  $("student-next-btn").disabled = studentPage >= totalPages;
}

async function populateStudentLevelSelects() {
  const select = $("student-form-current-level");
  const target = $("student-form-target-level");
  try {
    const res = await studentOptionsApi("/levels");
    const body = await parseResponse(res);
    const options = body
      .map((l) => `<option value="${l.id}">${escapeHtml(l.name)}</option>`)
      .join("");
    const empty = `<option value="">Seviye seçin…</option>`;
    select.innerHTML = options ? empty + options : `<option value="">Seviye bulunamadı</option>`;
    target.innerHTML = options ? empty + options : `<option value="">Seviye bulunamadı</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Seviyeler yüklenemedi</option>`;
    target.innerHTML = `<option value="">Seviyeler yüklenemedi</option>`;
  }
}

async function populateStudentTenantSelect() {
  const select = $("student-form-tenant");
  if (organizationTenantOption(select)) return;
  select.innerHTML = `<option value="">Kurum seçin…</option>`;
  try {
    const res = await fetch("/admin/tenants?page=1&pageSize=100", {
      headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
    });
    const body = await parseResponse(res);
    const options = body.items
      .map(
        (t) =>
          `<option value="${t.id}" data-type="${t.type}">${escapeHtml(t.name)} (${tenantTypeLabel(t.type)})</option>`,
      )
      .join("");
    select.innerHTML = options
      ? `<option value="">Kurum seçin…</option>${options}`
      : `<option value="">Kurum bulunamadı</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Kurumlar yüklenemedi</option>`;
  }
}

async function loadStudentAcademicYears(tenantId) {
  const select = $("student-form-academic-year");
  select.innerHTML = `<option value="">Akademik yıl seçin…</option>`;
  if (!tenantId) return;
  try {
    const res = await studentOptionsApi(`/academic-years?tenantId=${encodeURIComponent(tenantId)}`);
    const body = await parseResponse(res);
    const options = body
      .map(
        (y) =>
          `<option value="${y.id}">${escapeHtml(y.name)}${y.status === "ACTIVE" ? " (Aktif)" : ""}</option>`,
      )
      .join("");
    select.innerHTML = options
      ? `<option value="">Akademik yıl seçin…</option>${options}`
      : `<option value="">Akademik yıl bulunamadı</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Akademik yıllar yüklenemedi</option>`;
  }
}

async function loadStudentClasses(tenantId, academicYearId) {
  const select = $("student-form-class");
  select.innerHTML = `<option value="">Sınıf seçin…</option>`;
  if (!tenantId) return;
  try {
    const params = new URLSearchParams({ tenantId });
    if (academicYearId) params.set("academicYearId", academicYearId);
    const res = await studentOptionsApi(`/classes?${params.toString()}`);
    const body = await parseResponse(res);
    const options = body
      .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`)
      .join("");
    select.innerHTML = options
      ? `<option value="">Sınıf seçin…</option>${options}`
      : `<option value="">Sınıf bulunamadı</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Sınıflar yüklenemedi</option>`;
  }
}

async function openStudentForm(mode, student = null) {
  studentFormMode = mode;
  studentEditingId = student?.id ?? null;
  $("student-form-title").textContent = mode === "create" ? "Yeni öğrenci" : "Öğrenciyi düzenle";
  $("student-form-id").value = student?.id ?? "";
  $("student-form-name").value = student?.user?.displayName ?? "";
  $("student-form-email").value = student?.user?.email ?? "";
  $("student-form-phone").value = student?.user?.phone ?? "";
  $("student-form-birthyear").value = student?.user?.birthYear ?? "";
  $("student-form-status").value = student?.user?.status ?? "ACTIVE";
  $("student-form-password").value = "";

  const isCreate = mode === "create";
  $("student-form-password-field").classList.toggle("hidden", !isCreate);
  $("student-form-password").required = isCreate;
  $("student-form-tenant-field").classList.toggle("hidden", !isCreate);
  $("student-form-enrollment").classList.remove("hidden");
  $("student-form-started-field").classList.toggle("hidden", isCreate);

  if (isCreate) {
    $("student-form-tenant").value = isOrganizationUser ? currentTenantId : "";
    $("student-form-academic-year").innerHTML = `<option value="">Akademik yıl seçin…</option>`;
    $("student-form-class").innerHTML = `<option value="">Sınıf seçin…</option>`;
    if (isOrganizationUser) {
      void loadStudentAcademicYears(currentTenantId);
      void loadStudentClasses(currentTenantId, "");
    } else {
      void populateStudentTenantSelect();
    }
  } else {
    $("student-form-tenant").value = student?.tenant?.id ?? currentTenantId ?? "";
    $("student-form-current-level").value = student?.profile?.currentLevel?.id ?? "";
    $("student-form-target-level").value = student?.profile?.targetLevel?.id ?? "";
    const started = student?.profile?.startedAt;
    $("student-form-started").value = started ? new Date(started).toISOString().slice(0, 10) : "";
    $("student-form-academic-year").innerHTML = '<option value="">Akademik yıl seçin…</option>';
    $("student-form-class").innerHTML = '<option value="">Sınıfsız / kayıt yok</option>';
    const activeEnrollment = (student?.enrollments ?? []).find((item) => item.status === "ACTIVE");
    await loadStudentAcademicYears(student?.tenant?.id ?? currentTenantId);
    if (activeEnrollment) {
      $("student-form-academic-year").value = activeEnrollment.academicYearId ?? "";
      await loadStudentClasses(
        student?.tenant?.id ?? currentTenantId,
        activeEnrollment.academicYearId ?? "",
      );
      $("student-form-class").value = activeEnrollment.classId ?? "";
    }
  }

  void populateStudentLevelSelects();
  $("student-form-error").classList.add("hidden");
  $("student-form-modal").classList.remove("hidden");
  $("student-form-name").focus();
}

function closeStudentForm() {
  $("student-form-modal").classList.add("hidden");
}

function setStudentFormLoading(isLoading) {
  setAsyncButtonState($("student-form-submit"), isLoading, "Kaydediliyor…");
}

async function submitStudentForm(event) {
  event.preventDefault();
  const errorEl = $("student-form-error");
  errorEl.classList.add("hidden");

  const isCreate = studentFormMode === "create";
  const payload = {
    displayName: $("student-form-name").value.trim(),
    email: $("student-form-email").value.trim(),
    status: $("student-form-status").value,
  };
  const phone = $("student-form-phone").value.trim();
  const birthYear = $("student-form-birthyear").value.trim();
  payload.phone = isCreate ? phone || undefined : phone || null;
  if (birthYear) payload.birthYear = Number(birthYear);

  if (!payload.displayName) {
    errorEl.textContent = "Ad gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (!payload.email) {
    errorEl.textContent = "E-posta gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }

  if (isCreate) {
    const tenantId = $("student-form-tenant").value;
    if (!tenantId) {
      errorEl.textContent = "Kurum gereklidir.";
      errorEl.classList.remove("hidden");
      return;
    }
    const password = $("student-form-password").value;
    if (!password) {
      errorEl.textContent = "Parola gereklidir.";
      errorEl.classList.remove("hidden");
      return;
    }
    payload.tenantId = tenantId;
    payload.password = password;
    const currentLevelId = $("student-form-current-level").value;
    const targetLevelId = $("student-form-target-level").value;
    if (currentLevelId) payload.currentLevelId = currentLevelId;
    if (targetLevelId) payload.targetLevelId = targetLevelId;
    const classId = $("student-form-class").value;
    if (classId) payload.classId = classId;
    const academicYearId = $("student-form-academic-year").value;
    if (academicYearId) payload.academicYearId = academicYearId;
  } else {
    const currentLevelId = $("student-form-current-level").value;
    const targetLevelId = $("student-form-target-level").value;
    if (currentLevelId) payload.currentLevelId = currentLevelId;
    else payload.currentLevelId = null;
    if (targetLevelId) payload.targetLevelId = targetLevelId;
    else payload.targetLevelId = null;
    const started = $("student-form-started").value;
    if (started) payload.startedAt = started;
  }

  setStudentFormLoading(true);
  try {
    const res = isCreate
      ? await studentApi("", { method: "POST", body: JSON.stringify(payload) })
      : await studentApi(`/${studentEditingId}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
    await parseResponse(res);
    if (!isCreate) {
      const activeEnrollment = (studentDetailCurrent?.enrollments ?? []).find(
        (item) => item.status === "ACTIVE",
      );
      const classId = $("student-form-class").value;
      if (classId) {
        const body = {
          status: "ACTIVE",
          classId,
          academicYearId: $("student-form-academic-year").value,
        };
        const enrollmentRes = activeEnrollment
          ? await fetch("/admin/enrollments/" + encodeURIComponent(activeEnrollment.id), {
              method: "PATCH",
              headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
              body: JSON.stringify(body),
            })
          : await studentApi("/" + studentEditingId + "/enrollments", {
              method: "POST",
              body: JSON.stringify({ classId }),
            });
        await parseResponse(enrollmentRes);
      } else if (activeEnrollment) {
        const enrollmentRes = await fetch(
          "/admin/enrollments/" + encodeURIComponent(activeEnrollment.id),
          {
            method: "PATCH",
            headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
            body: JSON.stringify({ status: "LEFT" }),
          },
        );
        await parseResponse(enrollmentRes);
      }
    }
    closeStudentForm();
    studentPage = 1;
    await loadStudents();
  } catch (err) {
    errorEl.textContent = err.message || "Kayıt başarısız.";
    errorEl.classList.remove("hidden");
  } finally {
    setStudentFormLoading(false);
  }
}

async function openStudentDetail(id, options = {}) {
  const requestId = ++studentDetailRequest;
  const modal = $("student-detail-modal");
  studentDetailCurrent = null;
  $("student-detail-title").textContent = "Öğrenci detayı yükleniyor…";
  $("student-detail-body").innerHTML = '<p class="muted">Yükleniyor…</p>';
  modal.classList.remove("hidden");

  try {
    const res = await studentApi(`/${encodeURIComponent(id)}`);
    const detail = await parseResponse(res);
    if (requestId !== studentDetailRequest || (options.isCurrent && !options.isCurrent()))
      return false;
    if (detail.id !== id) throw new Error("Açılan öğrenci kaydı istenen öğrenciyle eşleşmedi.");
    if (
      options.analyticsData?.student &&
      (options.analyticsData.student.profileId !== detail.id ||
        options.analyticsData.student.id !== detail.user.id)
    ) {
      throw new Error("Öğrenci ve analitik bilgileri eşleşmedi. Ayrıntıyı yeniden açın.");
    }
    studentDetailCurrent = detail;
    renderStudentDetail(detail, { analyticsMode: Boolean(options.analyticsData) });
    if (options.analyticsData) renderStudentDetailAnalytics(options.analyticsData);
  } catch (err) {
    if (requestId !== studentDetailRequest || (options.isCurrent && !options.isCurrent()))
      return false;
    studentDetailCurrent = null;
    $("student-detail-title").textContent = "Öğrenci ayrıntısı açılamadı";
    $("student-detail-body").innerHTML =
      `<p class="error">${escapeHtml(err.message || "Detay yüklenemedi.")}</p>`;
    return false;
  }
  return requestId === studentDetailRequest;
}

function renderStudentDetail(d, options = {}) {
  const analyticsMode = options.analyticsMode === true;
  $("student-detail-title").textContent = d.user.displayName;

  const infoRows = [
    ["Ad Soyad", escapeHtml(d.user.displayName)],
    ["E-posta", d.user.email ? escapeHtml(d.user.email) : "—"],
    ["Telefon", d.user.phone ? escapeHtml(formatTurkishPhoneValue(d.user.phone)) : "—"],
    [
      "TC Kimlik No",
      d.user.nationalId ? `•••••••••${escapeHtml(d.user.nationalId.slice(-2))}` : "—",
    ],
    ["Doğum yılı", d.user.birthYear ?? "—"],
    ["Hesap durumu", userStatusBadge(d.user.status)],
    [
      "Kayıt tarihi",
      d.user.createdAt ? new Date(d.user.createdAt).toLocaleDateString("tr-TR") : "—",
    ],
  ];

  const memberships = d.memberships ?? [];
  const activeInstitutionMemberships = memberships.filter(
    (membership) => membership.tenantType === "ORGANIZATION" && membership.status === "ACTIVE",
  );
  const membershipRows = memberships.length
    ? memberships
        .map(
          (m) => `
      <tr>
        <td>${escapeHtml(m.tenantName)}</td>
        <td>${tenantTypeLabel(m.tenantType)}</td>
        <td>${MEMBERSHIP_ROLE_LABELS[m.role] ?? m.role}</td>
        <td>${membershipStatusBadge(m.status)}</td>
      </tr>`,
        )
        .join("")
    : '<tr><td colspan="4" class="empty-cell">Üyelik yok.</td></tr>';
  const activeInstitutionRows = activeInstitutionMemberships
    .map(
      (membership) => `
      <tr>
        <td>${escapeHtml(membership.tenantName)}</td>
        <td>${tenantTypeLabel(membership.tenantType)}</td>
        <td>${MEMBERSHIP_ROLE_LABELS[membership.role] ?? escapeHtml(membership.role)}</td>
        <td>${membershipStatusBadge(membership.status)}</td>
      </tr>`,
    )
    .join("");

  const profile = d.profile;
  const profileRows = [
    ["Mevcut seviye", profile.currentLevel ? escapeHtml(profile.currentLevel.name) : "—"],
    ["Hedef seviye", profile.targetLevel ? escapeHtml(profile.targetLevel.name) : "—"],
    [
      "Başlangıç tarihi",
      profile.startedAt ? new Date(profile.startedAt).toLocaleDateString("tr-TR") : "—",
    ],
  ];

  const enrollments = d.enrollments ?? [];
  const enrollmentRows = enrollments.length
    ? enrollments
        .map(
          (e) => `
      <tr>
        <td>${escapeHtml(e.academicYearName)}</td>
        <td>${escapeHtml(e.className)}</td>
        <td>${enrollmentStatusBadge(e.status)}</td>
        <td>${e.enrolledAt ? new Date(e.enrolledAt).toLocaleDateString("tr-TR") : "—"}</td>
        <td>${e.leftAt ? new Date(e.leftAt).toLocaleDateString("tr-TR") : "—"}</td>
        <td class="text-right">
          <select class="enr-status-select" data-enr-status="${e.id}">
            ${setSelectedOption(enrollmentStatusOptions(), e.status)}
          </select>
          <button type="button" class="btn btn-ghost btn-sm" data-enr-update="${e.id}">Uygula</button>
        </td>
      </tr>`,
        )
        .join("")
    : '<tr><td colspan="6" class="empty-cell">Sınıf kaydı yok.</td></tr>';

  const personalInfoSection = `
    <section class="detail-section">
      <h4>Kişisel Bilgiler</h4>
      <dl class="info-grid">${infoRows
        .slice(0, analyticsMode ? 3 : 4)
        .map(([k, v]) => `<div class="info-item"><dt>${k}</dt><dd>${v}</dd></div>`)
        .join("")}</dl>
    </section>`;
  const analyticsSection = canAccessPage("analytics")
    ? `<section class="detail-section student-analytics-workspace" aria-labelledby="student-detail-analytics-title"><div class="detail-section-heading"><div><h4 id="student-detail-analytics-title">Öğrenci analitiği</h4><p class="muted">Öğrenme yolu, başarı ve uygulama kullanımı.</p></div>${analyticsMode ? "" : `<button type="button" class="btn btn-ghost btn-sm" data-student-analytics-id="${escapeHtml(d.user.id)}">Analitiği yükle</button>`}</div><div id="student-detail-analytics-content" class="student-detail-analytics-content"><p class="muted">Analitiği görüntülemek için “Analitiği yükle”yi seçin.</p></div></section>`
    : "";
  const accountSection = `
    <section class="detail-section">
      <h4>Hesap Bilgileri</h4>
      <dl class="info-grid">${infoRows
        .slice(4)
        .map(([k, v]) => `<div class="info-item"><dt>${k}</dt><dd>${v}</dd></div>`)
        .join("")}</dl>
    </section>`;
  const institutionSection = `
    <section class="detail-section">
      <h4>Kurumlar</h4>
      <div class="card table-card">
        <table class="data-table">
          <thead>
            <tr><th>Kurum</th><th>Tip</th><th>Rol</th><th>Durum</th></tr>
          </thead>
          <tbody>${membershipRows}</tbody>
        </table>
      </div>
    </section>`;
  const analyticsInstitutionSection = activeInstitutionMemberships.length
    ? `<section class="detail-section">
      <h4>Kurumlar</h4>
      <div class="card table-card">
        <table class="data-table">
          <thead><tr><th>Kurum</th><th>Tip</th><th>Rol</th><th>Durum</th></tr></thead>
          <tbody>${activeInstitutionRows}</tbody>
        </table>
      </div>
    </section>`
    : "";
  const profileSection = `
    <section class="detail-section">
      <h4>Öğrenci Profili</h4>
      <dl class="info-grid">${profileRows
        .map(([k, v]) => `<div class="info-item"><dt>${k}</dt><dd>${v}</dd></div>`)
        .join("")}</dl>
    </section>`;
  const enrollmentSection = `
    <section class="detail-section">
      <h4>Sınıf Kayıtları</h4>
      <div class="enrollment-add-row">
        <label class="field">
          <span>Akademik yıl</span>
          <select id="enroll-add-year"><option value="">Yükleniyor…</option></select>
        </label>
        <label class="field">
          <span>Sınıf</span>
          <select id="enroll-add-class"><option value="">Sınıf seçin…</option></select>
        </label>
        <button id="enroll-add-btn" type="button" class="btn btn-primary">Kayıt ekle</button>
      </div>
      <div class="card table-card">
        <table class="data-table">
          <thead>
            <tr><th>Akademik Yıl</th><th>Sınıf</th><th>Durum</th><th>Başlangıç</th><th>Ayrılma</th><th class="text-right">İşlemler</th></tr>
          </thead>
          <tbody>${enrollmentRows}</tbody>
        </table>
      </div>
    </section>`;

  $("student-detail-body").innerHTML = analyticsMode
    ? `${personalInfoSection}${analyticsSection}${analyticsInstitutionSection}`
    : `${analyticsSection}${personalInfoSection}${accountSection}${institutionSection}${profileSection}${enrollmentSection}`;

  if (!analyticsMode) void populateEnrollmentAddYear(d.tenant.id);
}

function enrollmentStatusOptions() {
  return Object.entries(ENROLLMENT_STATUS_LABELS)
    .map(([value, label]) => `<option value="${value}">${label}</option>`)
    .join("");
}

function renderStudentDetailAnalytics(data) {
  const panel = $("student-detail-analytics-content");
  if (!panel) return;
  const profile = studentDetailCurrent?.profile;
  const currentLevel = profile?.currentLevel?.name
    ? escapeHtml(profile.currentLevel.name)
    : "Belirlenmedi";
  const targetLevel = profile?.targetLevel?.name
    ? escapeHtml(profile.targetLevel.name)
    : "Belirlenmedi";
  const performance = data.performance;
  const correctRatio =
    performance.correctRatio === null ? "Veri yok" : `%${performance.correctRatio}`;
  const baselineScore = Number.isFinite(performance.baselineScore)
    ? `%${Math.round(performance.baselineScore * 100)}`
    : "Veri yok";
  const latestScore = Number.isFinite(performance.latestMeasurementScore)
    ? `%${Math.round(performance.latestMeasurementScore * 100)}`
    : "Veri yok";
  const measurementSummary =
    baselineScore === "Veri yok" && latestScore === "Veri yok"
      ? "Veri yok"
      : `${baselineScore} → ${latestScore}`;
  const improvement = !Number.isFinite(performance.improvementFromBaseline)
    ? "Veri yok"
    : `${performance.improvementFromBaseline > 0 ? "+" : ""}${Math.round(performance.improvementFromBaseline * 100)} puan`;
  const readingSpeed = performance.readingSpeed.available
    ? `${performance.readingSpeed.points.at(-1)?.value ?? "—"} sözcük/dk`
    : "Veri yok";
  const comprehension = performance.readingComprehension.available
    ? `%${Math.round(performance.readingComprehension.points.at(-1)?.value ?? 0)}`
    : "Veri yok";
  const areaRows = data.journey.areas.length
    ? data.journey.areas
        .map((area) => {
          const percentage = Number.isFinite(area.percentage)
            ? Math.min(100, Math.max(0, area.percentage))
            : null;
          const progress =
            percentage === null
              ? '<span class="student-analytics-progress-value">Veri yok</span>'
              : `<span class="student-analytics-progress-value">%${percentage}</span><span class="student-analytics-progress" role="img" aria-label="Tamamlanma yüzde ${percentage}"><span style="width:${percentage}%"></span></span>`;
          return `<tr><td>${escapeHtml(learningPathAreaLabel(area.area, area.area))}</td><td><div class="student-analytics-progress-cell"><span>${area.completed} / ${area.total}</span>${progress}</div></td><td>${area.inProgress}</td><td>${area.locked}</td></tr>`;
        })
        .join("")
    : '<tr><td colspan="4" class="empty-cell">Öğrenme yolu kaydı yok.</td></tr>';
  const pathRows = data.journey.paths
    .map((path) => {
      const completedSteps = path.steps.filter((step) => step.status === "COMPLETED").length;
      const pathState =
        path.steps.length > 0 && completedSteps === path.steps.length
          ? "Tamamlandı"
          : path.currentStep
            ? `#${path.currentStep.position} · ${path.currentStep.title}`
            : "Bekleyen istasyon yok";
      return `<tr><td>${escapeHtml(studentFacingLearningPathLabel(path.title))}</td><td>${escapeHtml(pathState)}</td><td>${completedSteps} / ${path.steps.length}</td></tr>`;
    })
    .join("");
  const activityResultLabels = {
    ABANDONED: "Yarıda bırakıldı",
    EXPIRED: "Süresi doldu",
    IN_PROGRESS: "Devam ediyor",
  };
  const activityRows = data.activity.items.length
    ? data.activity.items
        .map(
          (item) =>
            `<tr><td>${escapeHtml(formatDateTime(item.at))}</td><td>${escapeHtml(item.type)}</td><td>${escapeHtml(item.result ? activityResultLabels[item.result] || generalStatusLabel(item.result) : "—")}</td></tr>`,
        )
        .join("")
    : '<tr><td colspan="3" class="empty-cell">Son etkinlik kaydı yok.</td></tr>';
  const limitations = data.activity.limitations?.length
    ? `<p class="muted">${data.activity.limitations.map((item) => escapeHtml(item)).join(" ")}</p>`
    : "";

  panel.innerHTML = `
    <section class="student-analytics-levels" aria-label="Öğrenci gelişim seviyesi">
      <article class="student-analytics-level-card"><span>Gelişim seviyesi</span><strong>${currentLevel}</strong></article>
      <article class="student-analytics-level-card"><span>Hedef seviye</span><strong>${targetLevel}</strong></article>
    </section>
    <p class="student-analytics-period">Analiz dönemi <strong>${escapeHtml(formatDateTime(data.period.from))} – ${escapeHtml(formatDateTime(data.period.to))}</strong></p>
    <section class="student-analytics-summary" aria-labelledby="student-analytics-summary-title">
      <h5 id="student-analytics-summary-title">Performans özeti</h5>
      <div class="student-analytics-metrics">
        <article><span>Doğru oranı</span><strong>${correctRatio}</strong><small>${performance.correct} doğru · ${performance.wrong} yanlış / ${performance.attempts} yanıt</small></article>
        <article><span>Tamamlanan alıştırma</span><strong>${performance.completedExercises}</strong><small>${performance.exerciseSessions} toplam oturum · ${performance.abandonedExercises} yarıda kalan</small></article>
        <article><span>Okuma hızı</span><strong>${readingSpeed}</strong><small>En son kayıtlı ölçüm</small></article>
        <article><span>Okuduğunu anlama</span><strong>${comprehension}</strong><small>En son kayıtlı beceri sonucu</small></article>
        <article><span>Ölçme sonuçları</span><strong>${measurementSummary}</strong><small>Başlangıç → en son ölçüm</small></article>
        <article><span>Başlangıca göre değişim</span><strong>${improvement}</strong><small>${Number.isFinite(performance.improvementFromBaseline) ? "Karşılaştırılabilir ölçümler arasındaki fark" : "Karşılaştırılabilir ölçüm yok"}</small></article>
      </div>
    </section>
    <div class="student-analytics-columns">
      <section class="student-analytics-panel" aria-labelledby="student-analytics-journey-title">
        <div class="student-analytics-panel-heading"><h5 id="student-analytics-journey-title">Öğrenme yolu ilerlemesi</h5><span>${data.journey.paths.length} rota</span></div>
        <div class="table-wrap"><table class="data-table student-analytics-table"><thead><tr><th>Alan</th><th>Tamamlanan</th><th>Sürüyor</th><th>Kilitli</th></tr></thead><tbody>${areaRows}</tbody></table></div>
        <div class="table-wrap"><table class="data-table student-analytics-table"><thead><tr><th>Öğrenme yolu</th><th>Mevcut istasyon</th><th>İstasyon</th></tr></thead><tbody>${pathRows || '<tr><td colspan="3" class="empty-cell">Rota kaydı yok.</td></tr>'}</tbody></table></div>
      </section>
      <section class="student-analytics-panel" aria-labelledby="student-analytics-activity-title">
        <div class="student-analytics-panel-heading"><h5 id="student-analytics-activity-title">Etkinlik geçmişi</h5><span>${data.activity.total} kayıt</span></div>
        <div class="table-wrap"><table class="data-table student-analytics-table"><thead><tr><th>Zaman</th><th>Etkinlik</th><th>Sonuç</th></tr></thead><tbody>${activityRows}</tbody></table></div>
        ${data.activity.truncated ? '<p class="muted">En güncel kayıtlar gösteriliyor.</p>' : ""}
      </section>
    </div>
    ${performance.skillsNeedingReview.length ? `<div class="analytics-review-note"><strong>İnceleme sinyalleri</strong><ul>${performance.skillsNeedingReview.map((item) => `<li>${escapeHtml(item.name)}: ${escapeHtml(item.reason)}</li>`).join("")}</ul></div>` : ""}
    <details class="student-analytics-notes"><summary>Veri kapsamı ve sınırlamalar</summary><div>${limitations || '<p class="muted">Bu görünüm seçili analiz döneminde kaydedilmiş sunucu verilerini gösterir.</p>'}</div></details>
    <section class="student-analytics-question-section" aria-labelledby="analytics-question-history-title">
      <div class="student-analytics-panel-heading"><div><h5 id="analytics-question-history-title">Soru ve deneme kayıtları</h5><p class="muted">Yanıtlar, doğruluk ve süreler soru bazında incelenebilir.</p></div></div>
      <div class="analytics-filter-controls" role="group" aria-label="Soru kayıtları filtreleri">
        <label class="field"><span>Beceri</span><select id="analytics-question-skill"><option value="">Tüm beceriler</option><option value="RC_MAIN_IDEA">Ana düşünce</option><option value="RC_DETAIL">Ayrıntı</option><option value="RC_INFERENCE">Çıkarım</option><option value="FAST_ATTENTION">Görsel dikkat</option><option value="FAST_RECOGNITION">Hızlı tanıma</option><option value="FAST_CHUNKING">Gruplama</option></select></label>
        <label class="field"><span>Etkinlik türü</span><select id="analytics-question-source"><option value="">Tüm etkinlikler</option><option value="LEARNING_PATH">Öğrenme yolu</option><option value="TRAINING">Antrenman</option><option value="ASSESSMENT">Ölçme</option><option value="ASSIGNMENT">Ödev</option><option value="PRACTICE">Bağımsız çalışma</option></select></label>
        <label class="field"><span>Sonuç</span><select id="analytics-question-result"><option value="">Tüm sonuçlar</option><option value="CORRECT">Doğru</option><option value="INCORRECT">Yanlış</option><option value="UNSCORED">Puanlanmamış</option></select></label>
      </div>
      <p id="analytics-question-summary" class="muted" role="status"></p>
      <div id="analytics-question-history" class="stack" aria-live="polite"></div>
      <div class="insight-pagination"><button type="button" class="btn btn-secondary" id="analytics-question-prev" data-analytics-question-page="prev" disabled>Önceki</button><span id="analytics-question-page" aria-live="polite"></span><button type="button" class="btn btn-secondary" id="analytics-question-next" data-analytics-question-page="next" disabled>Sonraki</button></div>
    </section>
    `;
  analyticsQuestionStudentId = data.student.id;
  analyticsQuestionPage = 1;
  void loadAnalyticsStudentQuestions(1);
}

async function loadAnalyticsStudentQuestions(page = 1) {
  const studentId = analyticsQuestionStudentId;
  if (!studentId) return;
  const run = ++analyticsQuestionRequest;
  const query = analyticsQuery();
  query.set("page", String(page));
  query.set("pageSize", "10");
  for (const [id, key] of [
    ["analytics-question-skill", "skillCode"],
    ["analytics-question-source", "source"],
    ["analytics-question-result", "result"],
  ]) {
    const value = $(id)?.value;
    if (value) query.set(key, value);
    else query.delete(key);
  }
  const container = $("analytics-question-history");
  if (!container) return;
  container.innerHTML = '<p class="muted" role="status">Soru kayıtları yükleniyor…</p>';
  try {
    const data = await parseResponse(
      await authenticatedFetch(
        `/admin/analytics/students/${encodeURIComponent(studentId)}/questions?${query.toString()}`,
      ),
    );
    if (run !== analyticsQuestionRequest || studentId !== analyticsQuestionStudentId) return;
    analyticsQuestionPage = data.page;
    const first = data.firstAttempt;
    $("analytics-question-summary").textContent =
      `${data.uniqueQuestionCount} farklı soru · ${data.totalAttempts} yanıt · ilk deneme başarısı ${first.scored ? `${Math.round(first.accuracy)}%` : "veri yok"}`;
    container.innerHTML = data.items.length
      ? data.items
          .map((item) => {
            const version = item.questionVersion || {};
            const session = item.session || {};
            const state =
              item.isCorrect === null ? "Puanlanmadı" : item.isCorrect ? "Doğru" : "Yanlış";
            const stateClass =
              item.isCorrect === null
                ? "is-unscored"
                : item.isCorrect
                  ? "is-correct"
                  : "is-incorrect";
            const time =
              item.measuredDurationMs === null || item.measuredDurationMs === undefined
                ? "Süre ölçülmedi"
                : analyticsDuration(item.measuredDurationMs);
            const sourceLabel = questionSourceLabel(item.source);
            const activityName =
              session.learningStep?.title || session.templateVersion?.template?.title;
            const skillName = version.question?.skill?.name || version.question?.skill?.code;
            const metadata = [
              sourceLabel,
              activityName,
              skillName,
              Number.isFinite(version.difficulty) ? `Güçlük ${version.difficulty}` : null,
              `Soru v${version.version}`,
              formatDateTime(item.answeredAt),
            ]
              .filter(Boolean)
              .map((value) => escapeHtml(value))
              .join(" · ");
            const firstAttempt =
              item.firstAttemptCorrect === null
                ? "Veri yok"
                : item.firstAttemptCorrect
                  ? "Doğru"
                  : "Yanlış";
            const finalResult =
              item.finalResult === null ? state : item.finalResult ? "Doğru" : "Yanlış";
            const interactionTime =
              item.interactionDurationMs === null || item.interactionDurationMs === undefined
                ? "Süre ölçülmedi"
                : analyticsDuration(item.interactionDurationMs);
            const readingText = version.contentVersion?.body
              ? `<details class="analytics-question-passage"><summary>İlgili okuma metni</summary><p>${escapeHtml(version.contentVersion.body)}</p></details>`
              : "";
            const explanation = version.explanation
              ? `<div class="analytics-question-explanation"><strong>Açıklama</strong><p>${escapeHtml(version.explanation)}</p></div>`
              : "";
            return `
              <article class="analytics-question-card">
                <div class="analytics-question-card-head">
                  <div>
                    <span class="analytics-question-attempt">
                      ${item.responseOrder === 1 ? "İlk deneme" : `Tekrar ${item.responseOrder}`}
                    </span>
                    <h6>${escapeHtml(version.prompt || "Soru metni bulunamadı")}</h6>
                  </div>
                  <span class="analytics-question-result ${stateClass}">${state}</span>
                </div>
                <p class="analytics-question-meta">${metadata}</p>
                <details class="analytics-question-details">
                  <summary>Yanıt ve değerlendirme ayrıntıları</summary>
                  <div class="analytics-question-details-body">
                    <dl class="analytics-question-facts">
                      <div><dt>Öğrenci cevabı</dt><dd>${escapeHtml(analyticsResponseLabel(item.answer, version.options))}</dd></div>
                      <div><dt>Doğru cevap</dt><dd>${escapeHtml(correctAnswerLabel(version.correctAnswer, version.options))}</dd></div>
                      <div><dt>İlk deneme sonucu</dt><dd>${firstAttempt}</dd></div>
                      <div><dt>Son değerlendirme</dt><dd>${finalResult}</dd></div>
                      <div><dt>Yanıt süresi</dt><dd>${escapeHtml(time)}</dd></div>
                      <div><dt>Etkileşim süresi</dt><dd>${escapeHtml(interactionTime)}</dd></div>
                      <div><dt>İpucu</dt><dd>${item.hintUsed ? "Kullanıldı" : "Kullanılmadı"}</dd></div>
                    </dl>
                    ${readingText}
                    ${explanation}
                  </div>
                </details>
              </article>`;
          })
          .join("")
      : '<p class="muted">Bu filtrelerle eşleşen yanıtlanmış soru yok.</p>';
    $("analytics-question-page").textContent = data.totalAttempts
      ? `${data.page} / ${Math.ceil(data.totalAttempts / data.pageSize)} sayfa`
      : "0 soru";
    $("analytics-question-prev").disabled = data.page <= 1;
    $("analytics-question-next").disabled = data.page * data.pageSize >= data.totalAttempts;
  } catch (error) {
    if (run === analyticsQuestionRequest)
      container.innerHTML = `<p class="error" role="alert">${escapeHtml(error?.message || "Soru kayıtları yüklenemedi.")}</p>`;
  }
}

async function loadStudentDetailAnalytics(studentId) {
  const panel = $("student-detail-analytics-content");
  if (!panel) return;
  panel.innerHTML = '<p class="muted" role="status">Öğrenci analitiği yükleniyor…</p>';
  const button = $("student-detail-body").querySelector("[data-student-analytics-id]");
  if (button) button.disabled = true;
  try {
    const query = analyticsQuery();
    const data = await parseResponse(
      await authenticatedFetch(
        `/admin/analytics/students/${encodeURIComponent(studentId)}?${query.toString()}`,
      ),
    );
    if (studentDetailCurrent?.user?.id === studentId) {
      renderStudentDetail(studentDetailCurrent, { analyticsMode: true });
      renderStudentDetailAnalytics(data);
    }
  } catch (error) {
    if (studentDetailCurrent?.user?.id === studentId) {
      panel.innerHTML = `<p class="error" role="alert">${escapeHtml(error?.message ?? "Öğrenci analitiği yüklenemedi.")}</p>`;
    }
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}

async function populateEnrollmentAddYear(tenantId) {
  const year = $("enroll-add-year");
  const cls = $("enroll-add-class");
  if (!year) return;
  try {
    const res = await studentOptionsApi(`/academic-years?tenantId=${encodeURIComponent(tenantId)}`);
    const body = await parseResponse(res);
    const options = body
      .map(
        (y) =>
          `<option value="${y.id}">${escapeHtml(y.name)}${y.status === "ACTIVE" ? " (Aktif)" : ""}</option>`,
      )
      .join("");
    year.innerHTML = options
      ? `<option value="">Akademik yıl seçin…</option>${options}`
      : `<option value="">Akademik yıl bulunamadı</option>`;
  } catch (_e) {
    void _e;
    year.innerHTML = `<option value="">Akademik yıllar yüklenemedi</option>`;
  }
  cls.innerHTML = `<option value="">Sınıf seçin…</option>`;
}

async function populateEnrollmentAddClasses(tenantId, academicYearId) {
  const cls = $("enroll-add-class");
  if (!cls) return;
  const params = new URLSearchParams({ tenantId });
  if (academicYearId) params.set("academicYearId", academicYearId);
  try {
    const res = await studentOptionsApi(`/classes?${params.toString()}`);
    const body = await parseResponse(res);
    const options = body
      .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`)
      .join("");
    cls.innerHTML = options
      ? `<option value="">Sınıf seçin…</option>${options}`
      : `<option value="">Sınıf bulunamadı</option>`;
  } catch (_e) {
    void _e;
    cls.innerHTML = `<option value="">Sınıflar yüklenemedi</option>`;
  }
}

async function addEnrollment() {
  const classId = $("enroll-add-class")?.value;
  if (!classId || !studentDetailCurrent) {
    showStudentError("Lütfen bir sınıf seçin.");
    return;
  }
  try {
    const res = await studentApi(`/${studentDetailCurrent.id}/enrollments`, {
      method: "POST",
      body: JSON.stringify({ classId }),
    });
    await parseResponse(res);
    await openStudentDetail(studentDetailCurrent.id);
  } catch (err) {
    showStudentError(err.message || "Sınıf kaydı eklenemedi.");
  }
}

async function updateEnrollment(enrollmentId) {
  const statusSelect = document.querySelector(`[data-enr-status="${enrollmentId}"]`);
  if (!statusSelect) return;
  try {
    const res = await fetch(`/admin/enrollments/${encodeURIComponent(enrollmentId)}`, {
      method: "PATCH",
      headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
      body: JSON.stringify({ status: statusSelect.value }),
    });
    await parseResponse(res);
    await openStudentDetail(studentDetailCurrent.id);
  } catch (err) {
    showStudentError(err.message || "Sınıf kaydı güncellenemedi.");
  }
}

async function deleteStudent(id) {
  const student = studentData.find((s) => s.id === id);
  const label = student ? student.displayName : id;
  if (!window.confirm(`"${label}" öğrencisini silmek istediğinize emin misiniz?`)) return;

  try {
    const res = await studentApi(`/${encodeURIComponent(id)}`, { method: "DELETE" });
    await parseResponse(res);
    studentPage = 1;
    await loadStudents();
  } catch (err) {
    showStudentError(err.message || "Öğrenci silinemedi.");
  }
}

function setupStudentEvents() {
  $("student-list-body").addEventListener("click", (event) => {
    const detailBtn = event.target.closest("[data-student-detail-id]");
    const editBtn = event.target.closest("[data-student-edit-id]");
    const deleteBtn = event.target.closest("[data-student-delete-id]");

    if (detailBtn) {
      void openStudentDetail(detailBtn.dataset.studentDetailId);
    } else if (editBtn) {
      const student = studentData.find((s) => s.id === editBtn.dataset.studentEditId);
      if (student) {
        // Düzenleme detay gerektirir (profil/hesap alanları listede yok).
        void openStudentDetail(editBtn.dataset.studentEditId).then(() => {
          $("student-detail-modal").classList.add("hidden");
          openStudentForm("edit", studentDetailCurrent);
        });
      }
    } else if (deleteBtn) {
      void deleteStudent(deleteBtn.dataset.studentDeleteId);
    }
  });

  $("student-search").addEventListener("input", () => {
    studentPage = 1;
    void loadStudents();
  });
  $("student-tenant-filter").addEventListener("change", () => {
    studentPage = 1;
    void loadStudents();
  });
  $("student-tenant-type-filter").addEventListener("change", () => {
    studentPage = 1;
    void loadStudents();
  });
  $("student-status-filter").addEventListener("change", () => {
    studentPage = 1;
    void loadStudents();
  });
  $("student-prev-btn").addEventListener("click", () => {
    if (studentPage > 1) {
      studentPage -= 1;
      void loadStudents();
    }
  });
  $("student-next-btn").addEventListener("click", () => {
    studentPage += 1;
    void loadStudents();
  });

  $("student-create-btn").addEventListener("click", () => openStudentForm("create"));
  $("student-form").addEventListener("submit", submitStudentForm);
  $("student-form-close").addEventListener("click", closeStudentForm);
  $("student-form-cancel").addEventListener("click", closeStudentForm);

  // Kurum seçilince akademik yıl + sınıf yüklenir.
  $("student-form-tenant").addEventListener("change", (event) => {
    const tenantId = event.target.value;
    void loadStudentAcademicYears(tenantId);
    void loadStudentClasses(tenantId, "");
  });
  // Akademik yıl seçilince sınıflar filtrelenir.
  $("student-form-academic-year").addEventListener("change", (event) => {
    const tenantId = $("student-form-tenant").value;
    void loadStudentClasses(tenantId, event.target.value);
  });

  $("student-detail-close").addEventListener("click", () => {
    studentDetailRequest += 1;
    analyticsStudentDetailRequest += 1;
    studentDetailCurrent = null;
    $("student-detail-modal").classList.add("hidden");
  });
  $("student-detail-edit").addEventListener("click", () => {
    if (!studentDetailCurrent) return;
    $("student-detail-modal").classList.add("hidden");
    openStudentForm("edit", studentDetailCurrent);
  });
  $("student-detail-delete").addEventListener("click", () => {
    if (!studentDetailCurrent) return;
    $("student-detail-modal").classList.add("hidden");
    void deleteStudent(studentDetailCurrent.id);
  });

  // Detay içi olaylar: kayıt ekleme, durum değiştirme.
  $("student-detail-body").addEventListener("click", (event) => {
    const addBtn = event.target.closest("#enroll-add-btn");
    const updateBtn = event.target.closest("[data-enr-update]");
    const analyticsButton = event.target.closest("[data-student-analytics-id]");

    if (addBtn) {
      void addEnrollment();
    } else if (updateBtn) {
      void updateEnrollment(updateBtn.dataset.enrUpdate);
    } else if (analyticsButton && canAccessPage("analytics")) {
      void loadStudentDetailAnalytics(analyticsButton.dataset.studentAnalyticsId);
    }
  });
  $("student-detail-body").addEventListener("change", (event) => {
    if (event.target.id === "enroll-add-year" && studentDetailCurrent) {
      void populateEnrollmentAddClasses(studentDetailCurrent.tenant.id, event.target.value);
    }
  });
}

// ---------- Öğretmen yönetimi ----------

let teacherPage = 1;
const TEACHER_PAGE_SIZE = 20;
let teacherTotal = 0;
let teacherData = [];
let teacherFormMode = "create";
let teacherEditingId = null;
let teacherDetailCurrent = null;

function teacherAssignmentResourceApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = {
    ...authHeaders(accessToken, tenantId),
    ...(method !== "GET" ? csrfHeaders() : {}),
    ...(options.headers ?? {}),
  };
  if (method === "DELETE") {
    delete headers["content-type"];
  }
  return fetch(`/admin/teachers${path}`, { ...options, method, headers });
}

// Kurum yönetimi öğretmen CRUD'u /teacher uçlarından ayrıdır. /teacher uçları
// yalnızca giriş yapmış öğretmenin kendi çalışma alanına aittir.
function teacherAdminApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = {
    ...authHeaders(accessToken, tenantId),
    ...(method !== "GET" ? csrfHeaders() : {}),
    ...(options.headers ?? {}),
  };
  if (method === "DELETE") delete headers["content-type"];
  return fetch(`/admin/teachers${path}`, { ...options, method, headers });
}

function teacherOptionsApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = { ...authHeaders(accessToken, tenantId), ...(options.headers ?? {}) };
  return fetch(`/admin/teacher-options${path}`, { ...options, method, headers });
}

// /admin/teacher-branches ve /admin/teacher-class-assignments alt uçları için.
function teacherSubApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = { ...authHeaders(accessToken, tenantId), ...(options.headers ?? {}) };
  if (method === "DELETE") {
    delete headers["content-type"];
  }
  return fetch(`/admin${path}`, { ...options, method, headers });
}

function showTeacherError(message) {
  const el = $("teacher-error");
  el.textContent = message;
  el.classList.remove("hidden");
}

function hideTeacherError() {
  $("teacher-error").classList.add("hidden");
}

async function populateTeacherTenantFilter() {
  const select = $("teacher-tenant-filter");
  if (organizationTenantOption(select)) {
    select.disabled = true;
    select.closest("label.field")?.classList.add("hidden");
    return;
  }
  try {
    const res = await fetch("/admin/tenants?page=1&pageSize=100", {
      headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
    });
    const body = await parseResponse(res);
    const options = body.items
      .map(
        (t) =>
          `<option value="${t.id}" data-type="${t.type}">${escapeHtml(t.name)} (${tenantTypeLabel(t.type)})</option>`,
      )
      .join("");
    select.innerHTML = options
      ? `<option value="">Tüm kurumlar</option>${options}`
      : `<option value="">Kurum bulunamadı</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Kurumlar yüklenemedi</option>`;
  }
}

async function loadTeachers() {
  hideTeacherError();
  const tbody = $("teacher-list-body");
  tbody.setAttribute("aria-busy", "true");
  tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Yükleniyor…</td></tr>';

  const search = $("teacher-search").value.trim();
  const tenantId = $("teacher-tenant-filter").value;
  const status = $("teacher-status-filter").value;
  const params = new URLSearchParams({
    page: teacherPage,
    pageSize: TEACHER_PAGE_SIZE,
  });
  if (search) params.set("search", search);
  if (tenantId) params.set("tenantId", tenantId);
  if (status) params.set("status", status);

  try {
    const res = await teacherAdminApi(`?${params.toString()}`);
    const body = await parseResponse(res);
    teacherData = body.items;
    teacherTotal = body.total;
    renderTeacherList();
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">—</td></tr>';
    showTeacherError(err.message || "Öğretmenler yüklenemedi.");
  } finally {
    tbody.removeAttribute("aria-busy");
  }
}

function renderTeacherList() {
  const tbody = $("teacher-list-body");

  if (teacherData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Öğretmen bulunamadı.</td></tr>';
  } else {
    tbody.innerHTML = teacherData
      .map(
        (t) => `
      <tr>
        <td>
          <button type="button" class="link-btn" data-teacher-detail-id="${t.userId}">
            ${escapeHtml(t.displayName)}
          </button>
        </td>
        <td>${t.email ? escapeHtml(t.email) : "—"}</td>
        <td>${escapeHtml(t.tenantName)}</td>
        <td>${t.branchCount > 0 ? `${t.branchCount} şube` : "—"}</td>
        <td>${t.classCount > 0 ? `${t.classCount} sınıf` : "—"}</td>
        <td>${userStatusBadge(t.status)}</td>
        <td class="text-right">
          <button type="button" class="btn btn-ghost btn-sm" data-teacher-edit-id="${t.userId}">Düzenle</button>
          <button type="button" class="btn btn-ghost btn-sm" data-teacher-delete-id="${t.userId}">Sil</button>
        </td>
      </tr>`,
      )
      .join("");
  }

  const totalPages = Math.max(1, Math.ceil(teacherTotal / TEACHER_PAGE_SIZE));
  $("teacher-page-info").textContent =
    `${teacherTotal} öğretmen · sayfa ${teacherPage}/${totalPages}`;
  $("teacher-prev-btn").disabled = teacherPage <= 1;
  $("teacher-next-btn").disabled = teacherPage >= totalPages;
}

async function populateTeacherTenantSelect() {
  const select = $("teacher-form-tenant");
  if (organizationTenantOption(select)) return;
  select.innerHTML = `<option value="">Kurum seçin…</option>`;
  try {
    const res = await fetch("/admin/tenants?page=1&pageSize=100", {
      headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
    });
    const body = await parseResponse(res);
    const options = body.items
      .map(
        (t) =>
          `<option value="${t.id}" data-type="${t.type}">${escapeHtml(t.name)} (${tenantTypeLabel(t.type)})</option>`,
      )
      .join("");
    select.innerHTML = options
      ? `<option value="">Kurum seçin…</option>${options}`
      : `<option value="">Kurum bulunamadı</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Kurumlar yüklenemedi</option>`;
  }
}

function openTeacherForm(mode, teacher = null) {
  teacherFormMode = mode;
  teacherEditingId = teacher?.user?.id ?? null;
  $("teacher-form-title").textContent = mode === "create" ? "Yeni öğretmen" : "Öğretmeni düzenle";
  $("teacher-form-id").value = teacher?.user?.id ?? "";
  $("teacher-form-name").value = teacher?.user?.displayName ?? "";
  $("teacher-form-email").value = teacher?.user?.email ?? "";
  $("teacher-form-phone").value = teacher?.user?.phone ?? "";
  $("teacher-form-birthyear").value = teacher?.user?.birthYear ?? "";
  $("teacher-form-status").value = teacher?.user?.status ?? "ACTIVE";
  $("teacher-form-password").value = "";
  $("teacher-form-individual-hint").classList.add("hidden");

  const isCreate = mode === "create";
  $("teacher-form-password-field").classList.toggle("hidden", !isCreate);
  $("teacher-form-password").required = isCreate;
  $("teacher-form-tenant-field").classList.toggle("hidden", !isCreate);

  if (isCreate) {
    $("teacher-form-tenant").value = isOrganizationUser ? currentTenantId : "";
    if (isOrganizationUser) {
      organizationTenantOption($("teacher-form-tenant"));
    } else {
      void populateTeacherTenantSelect();
    }
  }

  $("teacher-form-error").classList.add("hidden");
  $("teacher-form-modal").classList.remove("hidden");
  $("teacher-form-name").focus();
}

function closeTeacherForm() {
  $("teacher-form-modal").classList.add("hidden");
}

function setTeacherFormLoading(isLoading) {
  setAsyncButtonState($("teacher-form-submit"), isLoading, "Kaydediliyor…");
}

async function submitTeacherForm(event) {
  event.preventDefault();
  const errorEl = $("teacher-form-error");
  errorEl.classList.add("hidden");

  const isCreate = teacherFormMode === "create";
  const payload = {
    displayName: $("teacher-form-name").value.trim(),
    email: $("teacher-form-email").value.trim(),
    status: $("teacher-form-status").value,
  };
  const phone = $("teacher-form-phone").value.trim();
  const birthYear = $("teacher-form-birthyear").value.trim();
  payload.phone = isCreate ? phone || undefined : phone || null;
  if (birthYear) payload.birthYear = Number(birthYear);

  if (!payload.displayName) {
    errorEl.textContent = "Ad gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (!payload.email) {
    errorEl.textContent = "E-posta gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }

  if (isCreate) {
    const tenantId = $("teacher-form-tenant").value;
    if (!tenantId) {
      errorEl.textContent = "Kurum gereklidir.";
      errorEl.classList.remove("hidden");
      return;
    }
    const password = $("teacher-form-password").value;
    if (!password) {
      errorEl.textContent = "Parola gereklidir.";
      errorEl.classList.remove("hidden");
      return;
    }
    const opt = $("teacher-form-tenant").selectedOptions[0];
    if (opt?.dataset?.type === "INDIVIDUAL") {
      errorEl.textContent = "Bireysel kurumda öğretmen rolü kullanılamaz.";
      errorEl.classList.remove("hidden");
      return;
    }
    payload.tenantId = tenantId;
    payload.password = password;
  }

  setTeacherFormLoading(true);
  try {
    const res = isCreate
      ? await teacherAdminApi("", { method: "POST", body: JSON.stringify(payload) })
      : await teacherAdminApi(`/${teacherEditingId}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
    await parseResponse(res);
    closeTeacherForm();
    teacherPage = 1;
    await loadTeachers();
  } catch (err) {
    errorEl.textContent = err.message || "Kayıt başarısız.";
    errorEl.classList.remove("hidden");
  } finally {
    setTeacherFormLoading(false);
  }
}

async function openTeacherDetail(userId) {
  const modal = $("teacher-detail-modal");
  $("teacher-detail-body").innerHTML = '<p class="muted">Yükleniyor…</p>';
  modal.classList.remove("hidden");

  try {
    const res = await teacherAdminApi(`/${encodeURIComponent(userId)}`);
    const detail = await parseResponse(res);
    teacherDetailCurrent = detail;
    renderTeacherDetail(detail);
  } catch (err) {
    teacherDetailCurrent = null;
    $("teacher-detail-body").innerHTML =
      `<p class="error">${escapeHtml(err.message || "Detay yüklenemedi.")}</p>`;
  }
}

function teacherMembershipStatusOptions() {
  return Object.entries(MEMBERSHIP_STATUS_LABELS)
    .filter(([value]) => ["ACTIVE", "INACTIVE", "REMOVED"].includes(value))
    .map(([value, label]) => `<option value="${value}">${label}</option>`)
    .join("");
}

function renderTeacherDetail(d) {
  $("teacher-detail-title").textContent = d.user.displayName;

  const infoRows = [
    ["Ad Soyad", escapeHtml(d.user.displayName)],
    ["E-posta", d.user.email ? escapeHtml(d.user.email) : "—"],
    ["Telefon", d.user.phone ? escapeHtml(formatTurkishPhoneValue(d.user.phone)) : "—"],
    [
      "TC Kimlik No",
      d.user.nationalId ? `•••••••••${escapeHtml(d.user.nationalId.slice(-2))}` : "—",
    ],
    ["Doğum yılı", d.user.birthYear ?? "—"],
    ["Hesap durumu", userStatusBadge(d.user.status)],
    [
      "Kayıt tarihi",
      d.user.createdAt ? new Date(d.user.createdAt).toLocaleDateString("tr-TR") : "—",
    ],
  ];

  const memberships = d.memberships ?? [];
  const membershipRows = memberships.length
    ? memberships
        .map(
          (m) => `
      <tr>
        <td>${escapeHtml(m.tenantName)}</td>
        <td>${tenantTypeLabel(m.tenantType)}</td>
        <td>${MEMBERSHIP_ROLE_LABELS[m.role] ?? m.role}</td>
        <td>${membershipStatusBadge(m.status)}</td>
      </tr>`,
        )
        .join("")
    : '<tr><td colspan="4" class="empty-cell">Üyelik yok.</td></tr>';

  // Öğretmen kurumları (kurum seçimi için TEACHER üyelikleri).
  const teacherTenants = memberships.filter((m) => m.role === "TEACHER");
  const tenantOptions = teacherTenants.length
    ? teacherTenants
        .map((m) => `<option value="${m.tenantId}">${escapeHtml(m.tenantName)}</option>`)
        .join("")
    : '<option value="">Kurum yok</option>';

  const branches = d.branches ?? [];
  const branchRows = branches.length
    ? branches
        .map(
          (b) => `
      <tr>
        <td>${escapeHtml(b.tenantName)}</td>
        <td>${escapeHtml(b.branchName)}</td>
        <td>${membershipStatusBadge(b.status)}</td>
        <td class="text-right">
          <select class="enr-status-select" data-tbranch-status="${b.id}">
            ${setSelectedOption(teacherMembershipStatusOptions(), b.status)}
          </select>
          <button type="button" class="btn btn-ghost btn-sm" data-tbranch-update="${b.id}">Uygula</button>
          <button type="button" class="btn btn-ghost btn-sm" data-tbranch-remove="${b.id}">Kaldır</button>
        </td>
      </tr>`,
        )
        .join("")
    : '<tr><td colspan="4" class="empty-cell">Şube üyeliği yok.</td></tr>';

  const assignments = d.classAssignments ?? [];
  const assignmentRows = assignments.length
    ? assignments
        .map(
          (c) => `
      <tr>
        <td>${escapeHtml(c.tenantName)}</td>
        <td>${escapeHtml(c.academicYearName)}</td>
        <td>${escapeHtml(c.className)}</td>
        <td>${escapeHtml(c.branchName)}</td>
        <td>${c.subject ? escapeHtml(c.subject) : "—"}</td>
        <td>${membershipStatusBadge(c.status)}</td>
        <td class="text-right">
          <select class="enr-status-select" data-tclass-status="${c.id}">
            ${setSelectedOption(teacherMembershipStatusOptions(), c.status)}
          </select>
          <button type="button" class="btn btn-ghost btn-sm" data-tclass-update="${c.id}">Uygula</button>
          <button type="button" class="btn btn-ghost btn-sm" data-tclass-remove="${c.id}">Kaldır</button>
        </td>
      </tr>`,
        )
        .join("")
    : '<tr><td colspan="7" class="empty-cell">Sınıf ataması yok.</td></tr>';

  $("teacher-detail-body").innerHTML = `
    <section class="detail-section">
      <h4>Kişisel Bilgiler</h4>
      <dl class="info-grid">${infoRows
        .slice(0, 4)
        .map(([k, v]) => `<div class="info-item"><dt>${k}</dt><dd>${v}</dd></div>`)
        .join("")}</dl>
    </section>

    <section class="detail-section">
      <h4>Hesap Bilgileri</h4>
      <dl class="info-grid">${infoRows
        .slice(4)
        .map(([k, v]) => `<div class="info-item"><dt>${k}</dt><dd>${v}</dd></div>`)
        .join("")}</dl>
    </section>

    <section class="detail-section">
      <h4>Kurumlar</h4>
      <div class="card table-card">
        <table class="data-table">
          <thead>
            <tr><th>Kurum</th><th>Tip</th><th>Rol</th><th>Durum</th></tr>
          </thead>
          <tbody>${membershipRows}</tbody>
        </table>
      </div>
    </section>

    <section class="detail-section">
      <h4>Şube Üyelikleri</h4>
      <label class="field">
        <span>Kurum</span>
        <select id="teacher-detail-tenant">${tenantOptions}</select>
      </label>
      <div class="enrollment-add-row">
        <label class="field">
          <span>Şube</span>
          <select id="tbranch-add-branch"><option value="">Yükleniyor…</option></select>
        </label>
        <button data-tbranch-add type="button" class="btn btn-primary">Şube ekle</button>
      </div>
      <div class="card table-card">
        <table class="data-table">
          <thead>
            <tr><th>Kurum</th><th>Şube</th><th>Durum</th><th class="text-right">İşlemler</th></tr>
          </thead>
          <tbody>${branchRows}</tbody>
        </table>
      </div>
    </section>

    <section class="detail-section">
      <h4>Sınıf Atamaları</h4>
      <div class="enrollment-add-row">
        <label class="field">
          <span>Şube</span>
          <select id="teacher-class-branch"><option value="">Tüm şubeler</option></select>
        </label>
        <label class="field">
          <span>Akademik yıl</span>
          <select id="teacher-class-year"><option value="">Yükleniyor…</option></select>
        </label>
        <label class="field">
          <span>Sınıf</span>
          <select id="teacher-class-select"><option value="">Sınıf seçin…</option></select>
        </label>
        <label class="field">
          <span>Ders</span>
          <input id="teacher-class-subject" type="text" maxlength="120" placeholder="Matematik" />
        </label>
        <button data-tclass-add type="button" class="btn btn-primary">Sınıf ata</button>
      </div>
      <div class="card table-card">
        <table class="data-table">
          <thead>
            <tr><th>Kurum</th><th>Akademik Yıl</th><th>Sınıf</th><th>Şube</th><th>Ders</th><th>Durum</th><th class="text-right">İşlemler</th></tr>
          </thead>
          <tbody>${assignmentRows}</tbody>
        </table>
      </div>
    </section>`;

  // Kurum seçimine göre şube + sınıf listelerini yükle.
  const defaultTenantId = teacherTenants[0]?.tenantId ?? "";
  const tenantSelect = $("teacher-detail-tenant");
  if (defaultTenantId) {
    tenantSelect.value = defaultTenantId;
    void populateTeacherDetailBranches(defaultTenantId);
    void populateTeacherDetailYears(defaultTenantId);
  } else {
    $("tbranch-add-branch").innerHTML = `<option value="">Kurum yok</option>`;
    $("teacher-class-year").innerHTML = `<option value="">Kurum yok</option>`;
  }
}

async function populateTeacherDetailBranches(tenantId) {
  const select = $("tbranch-add-branch");
  const classBranchSelect = $("teacher-class-branch");
  if (!select) return;
  if (!tenantId) {
    select.innerHTML = `<option value="">Kurum seçin…</option>`;
    if (classBranchSelect) classBranchSelect.innerHTML = `<option value="">Şube seçin…</option>`;
    return;
  }
  try {
    const res = await teacherOptionsApi(`/branches?tenantId=${encodeURIComponent(tenantId)}`);
    const body = await parseResponse(res);
    const options = body
      .map((b) => `<option value="${b.id}">${escapeHtml(b.name)}</option>`)
      .join("");
    select.innerHTML = options
      ? `<option value="">Şube seçin…</option>${options}`
      : `<option value="">Şube bulunamadı</option>`;
    if (classBranchSelect) {
      classBranchSelect.innerHTML = options
        ? `<option value="">Tüm şubeler</option>${options}`
        : `<option value="">Şube bulunamadı</option>`;
    }
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Şubeler yüklenemedi</option>`;
    if (classBranchSelect)
      classBranchSelect.innerHTML = `<option value="">Şubeler yüklenemedi</option>`;
  }
}

async function populateTeacherDetailYears(tenantId) {
  const year = $("teacher-class-year");
  const cls = $("teacher-class-select");
  if (!year) return;
  if (!tenantId) {
    year.innerHTML = `<option value="">Kurum seçin…</option>`;
    cls.innerHTML = `<option value="">Sınıf seçin…</option>`;
    return;
  }
  try {
    const res = await teacherOptionsApi(`/classes?tenantId=${encodeURIComponent(tenantId)}`);
    const body = await parseResponse(res);
    const years = [];
    for (const c of body) {
      if (!years.some((y) => y.id === c.academicYearId)) {
        years.push({ id: c.academicYearId, name: c.academicYear.name });
      }
    }
    year.innerHTML = years.length
      ? `<option value="">Tüm akademik yıllar</option>${years
          .map((y) => `<option value="${y.id}">${escapeHtml(y.name)}</option>`)
          .join("")}`
      : `<option value="">Akademik yıl bulunamadı</option>`;
    cls.innerHTML = `<option value="">Sınıf seçin…</option>${body
      .map(
        (c) =>
          `<option value="${c.id}" data-year="${c.academicYearId}" data-branch="${c.branchId}">${escapeHtml(c.name)}</option>`,
      )
      .join("")}`;
  } catch (_e) {
    void _e;
    year.innerHTML = `<option value="">Akademik yıllar yüklenemedi</option>`;
    cls.innerHTML = `<option value="">Sınıf seçin…</option>`;
  }
}

async function populateTeacherDetailClasses(tenantId, academicYearId, branchId) {
  const cls = $("teacher-class-select");
  if (!cls) return;
  const params = new URLSearchParams({ tenantId });
  if (academicYearId) params.set("academicYearId", academicYearId);
  if (branchId) params.set("branchId", branchId);
  try {
    const res = await teacherOptionsApi(`/classes?${params.toString()}`);
    const body = await parseResponse(res);
    cls.innerHTML = `<option value="">Sınıf seçin…</option>${body
      .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`)
      .join("")}`;
  } catch (_e) {
    void _e;
    cls.innerHTML = `<option value="">Sınıflar yüklenemedi</option>`;
  }
}

async function addTeacherBranch() {
  const branchId = $("tbranch-add-branch")?.value;
  const button = document.querySelector("[data-tbranch-add]");
  if (!branchId || !teacherDetailCurrent) {
    showTeacherError("Lütfen bir şube seçin.");
    return;
  }
  button?.setAttribute("aria-busy", "true");
  if (button) button.disabled = true;
  try {
    const res = await teacherAdminApi(`/${teacherDetailCurrent.user.id}/branches`, {
      method: "POST",
      body: JSON.stringify({ branchId }),
    });
    await parseResponse(res);
    await openTeacherDetail(teacherDetailCurrent.user.id);
  } catch (err) {
    showTeacherError(err.message || "Şube üyeliği eklenemedi.");
  } finally {
    button?.removeAttribute("aria-busy");
    if (button) button.disabled = false;
  }
}

async function addTeacherClass() {
  const classId = $("teacher-class-select")?.value;
  const button = document.querySelector("[data-tclass-add]");
  if (!classId || !teacherDetailCurrent) {
    showTeacherError("Lütfen bir sınıf seçin.");
    return;
  }
  const subject = $("teacher-class-subject").value.trim();
  const payload = { classId };
  if (subject) payload.subject = subject;
  button?.setAttribute("aria-busy", "true");
  if (button) button.disabled = true;
  try {
    const res = await teacherAdminApi(`/${teacherDetailCurrent.user.id}/classes`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    await parseResponse(res);
    await openTeacherDetail(teacherDetailCurrent.user.id);
  } catch (err) {
    showTeacherError(err.message || "Sınıf ataması eklenemedi.");
  } finally {
    button?.removeAttribute("aria-busy");
    if (button) button.disabled = false;
  }
}

async function updateTeacherBranch(branchMembershipId) {
  const statusSelect = document.querySelector(`[data-tbranch-status="${branchMembershipId}"]`);
  const button = document.querySelector(`[data-tbranch-update="${branchMembershipId}"]`);
  if (!statusSelect) return;
  button?.setAttribute("aria-busy", "true");
  if (button) button.disabled = true;
  try {
    const res = await teacherSubApi(`/teacher-branches/${encodeURIComponent(branchMembershipId)}`, {
      method: "PATCH",
      body: JSON.stringify({ status: statusSelect.value }),
    });
    await parseResponse(res);
    await openTeacherDetail(teacherDetailCurrent.user.id);
  } catch (err) {
    showTeacherError(err.message || "Şube üyeliği güncellenemedi.");
  } finally {
    button?.removeAttribute("aria-busy");
    if (button) button.disabled = false;
  }
}

async function removeTeacherBranch(branchMembershipId) {
  const branch = teacherDetailCurrent?.branches?.find((b) => b.id === branchMembershipId);
  const label = branch ? branch.branchName : branchMembershipId;
  if (!window.confirm(`"${label}" şube üyeliğini kaldırmak istediğinize emin misiniz?`)) return;
  const button = document.querySelector(`[data-tbranch-remove="${branchMembershipId}"]`);
  button?.setAttribute("aria-busy", "true");
  if (button) button.disabled = true;
  try {
    const res = await teacherSubApi(`/teacher-branches/${encodeURIComponent(branchMembershipId)}`, {
      method: "DELETE",
    });
    await parseResponse(res);
    await openTeacherDetail(teacherDetailCurrent.user.id);
  } catch (err) {
    showTeacherError(err.message || "Şube üyeliği kaldırılamadı.");
  } finally {
    button?.removeAttribute("aria-busy");
    if (button) button.disabled = false;
  }
}

async function updateTeacherClass(assignmentId) {
  const statusSelect = document.querySelector(`[data-tclass-status="${assignmentId}"]`);
  const button = document.querySelector(`[data-tclass-update="${assignmentId}"]`);
  if (!statusSelect) return;
  button?.setAttribute("aria-busy", "true");
  if (button) button.disabled = true;
  try {
    const res = await teacherSubApi(
      `/teacher-class-assignments/${encodeURIComponent(assignmentId)}`,
      { method: "PATCH", body: JSON.stringify({ status: statusSelect.value }) },
    );
    await parseResponse(res);
    await openTeacherDetail(teacherDetailCurrent.user.id);
  } catch (err) {
    showTeacherError(err.message || "Sınıf ataması güncellenemedi.");
  } finally {
    button?.removeAttribute("aria-busy");
    if (button) button.disabled = false;
  }
}

async function removeTeacherClass(assignmentId) {
  const assignment = teacherDetailCurrent?.classAssignments?.find((c) => c.id === assignmentId);
  const label = assignment ? assignment.className : assignmentId;
  if (!window.confirm(`"${label}" sınıf atamasını kaldırmak istediğinize emin misiniz?`)) return;
  const button = document.querySelector(`[data-tclass-remove="${assignmentId}"]`);
  button?.setAttribute("aria-busy", "true");
  if (button) button.disabled = true;
  try {
    const res = await teacherSubApi(
      `/teacher-class-assignments/${encodeURIComponent(assignmentId)}`,
      { method: "DELETE" },
    );
    await parseResponse(res);
    await openTeacherDetail(teacherDetailCurrent.user.id);
  } catch (err) {
    showTeacherError(err.message || "Sınıf ataması kaldırılamadı.");
  } finally {
    button?.removeAttribute("aria-busy");
    if (button) button.disabled = false;
  }
}

async function deleteTeacher(userId) {
  const teacher = teacherData.find((t) => t.userId === userId);
  const label = teacher ? teacher.displayName : userId;
  if (!window.confirm(`"${label}" öğretmenini silmek istediğinize emin misiniz?`)) return;

  try {
    const res = await teacherAdminApi(`/${encodeURIComponent(userId)}`, { method: "DELETE" });
    await parseResponse(res);
    teacherPage = 1;
    await loadTeachers();
  } catch (err) {
    showTeacherError(err.message || "Öğretmen silinemedi.");
  }
}

function setupTeacherEvents() {
  $("teacher-list-body").addEventListener("click", (event) => {
    const detailBtn = event.target.closest("[data-teacher-detail-id]");
    const editBtn = event.target.closest("[data-teacher-edit-id]");
    const deleteBtn = event.target.closest("[data-teacher-delete-id]");

    if (detailBtn) {
      void openTeacherDetail(detailBtn.dataset.teacherDetailId);
    } else if (editBtn) {
      const teacher = teacherData.find((t) => t.userId === editBtn.dataset.teacherEditId);
      if (teacher) {
        // Düzenleme detay gerektirir (hesap/telefon alanları listede yok).
        void openTeacherDetail(editBtn.dataset.teacherEditId).then(() => {
          $("teacher-detail-modal").classList.add("hidden");
          openTeacherForm("edit", teacherDetailCurrent);
        });
      }
    } else if (deleteBtn) {
      void deleteTeacher(deleteBtn.dataset.teacherDeleteId);
    }
  });

  $("teacher-search").addEventListener("input", () => {
    teacherPage = 1;
    void loadTeachers();
  });
  $("teacher-tenant-filter").addEventListener("change", () => {
    teacherPage = 1;
    void loadTeachers();
  });
  $("teacher-status-filter").addEventListener("change", () => {
    teacherPage = 1;
    void loadTeachers();
  });
  $("teacher-prev-btn").addEventListener("click", () => {
    if (teacherPage > 1) {
      teacherPage -= 1;
      void loadTeachers();
    }
  });
  $("teacher-next-btn").addEventListener("click", () => {
    teacherPage += 1;
    void loadTeachers();
  });

  $("teacher-create-btn").addEventListener("click", () => openTeacherForm("create"));
  $("teacher-form").addEventListener("submit", submitTeacherForm);
  $("teacher-form-close").addEventListener("click", closeTeacherForm);
  $("teacher-form-cancel").addEventListener("click", closeTeacherForm);

  // Kurum seçilince bireysel kurum uyarısı gösterilir.
  $("teacher-form-tenant").addEventListener("change", (event) => {
    const opt = event.target.selectedOptions[0];
    const isIndividual = opt?.dataset?.type === "INDIVIDUAL";
    $("teacher-form-individual-hint").classList.toggle("hidden", !isIndividual);
  });

  $("teacher-detail-close").addEventListener("click", () => {
    $("teacher-detail-modal").classList.add("hidden");
  });
  $("teacher-detail-edit").addEventListener("click", () => {
    if (!teacherDetailCurrent) return;
    $("teacher-detail-modal").classList.add("hidden");
    openTeacherForm("edit", teacherDetailCurrent);
  });
  $("teacher-detail-delete").addEventListener("click", () => {
    if (!teacherDetailCurrent) return;
    $("teacher-detail-modal").classList.add("hidden");
    void deleteTeacher(teacherDetailCurrent.user.id);
  });

  // Detay içi olaylar: şube ekleme, sınıf atama, durum/kaldırma.
  $("teacher-detail-body").addEventListener("click", (event) => {
    const addBranchBtn = event.target.closest("[data-tbranch-add]");
    const addClassBtn = event.target.closest("[data-tclass-add]");
    const branchUpdateBtn = event.target.closest("[data-tbranch-update]");
    const branchRemoveBtn = event.target.closest("[data-tbranch-remove]");
    const classUpdateBtn = event.target.closest("[data-tclass-update]");
    const classRemoveBtn = event.target.closest("[data-tclass-remove]");

    if (addBranchBtn) {
      void addTeacherBranch();
    } else if (addClassBtn) {
      void addTeacherClass();
    } else if (branchUpdateBtn) {
      void updateTeacherBranch(branchUpdateBtn.dataset.tbranchUpdate);
    } else if (branchRemoveBtn) {
      void removeTeacherBranch(branchRemoveBtn.dataset.tbranchRemove);
    } else if (classUpdateBtn) {
      void updateTeacherClass(classUpdateBtn.dataset.tclassUpdate);
    } else if (classRemoveBtn) {
      void removeTeacherClass(classRemoveBtn.dataset.tclassRemove);
    }
  });
  $("teacher-detail-body").addEventListener("change", (event) => {
    if (!teacherDetailCurrent) return;
    if (event.target.id === "teacher-detail-tenant") {
      const tenantId = event.target.value;
      void populateTeacherDetailBranches(tenantId);
      void populateTeacherDetailYears(tenantId);
    } else if (
      event.target.id === "teacher-class-year" ||
      event.target.id === "teacher-class-branch"
    ) {
      const tenantId = $("teacher-detail-tenant").value;
      void populateTeacherDetailClasses(
        tenantId,
        $("teacher-class-year").value,
        $("teacher-class-branch").value,
      );
    }
  });
}

// ---------- Şube / Branch yönetimi ----------

const BRANCH_STATUS_LABELS = {
  ACTIVE: "Aktif",
  INACTIVE: "Pasif",
  CLOSED: "Kapalı",
};

let branchPage = 1;
const BRANCH_PAGE_SIZE = 20;
let branchTotal = 0;
let branchData = [];
let branchFormMode = "create";
let branchEditingId = null;
let branchDetailCurrent = null;

function branchApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = {
    ...authHeaders(accessToken, tenantId),
    ...(method !== "GET" ? csrfHeaders() : {}),
    ...(options.headers ?? {}),
  };
  if (method === "DELETE") {
    delete headers["content-type"];
  }
  return fetch(`/admin/branches${path}`, { ...options, method, headers });
}

function branchOptionsApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = { ...authHeaders(accessToken, tenantId), ...(options.headers ?? {}) };
  return fetch(`/admin/branch-options${path}`, { ...options, method, headers });
}

function showBranchError(message) {
  const el = $("branch-error");
  el.textContent = message;
  el.classList.remove("hidden");
}

function hideBranchError() {
  $("branch-error").classList.add("hidden");
}

function branchStatusBadge(status) {
  const cls = {
    ACTIVE: "badge badge-success",
    INACTIVE: "badge badge-neutral",
    CLOSED: "badge badge-danger",
  }[status];
  return `<span class="${cls ?? "badge"}">${BRANCH_STATUS_LABELS[status] ?? status}</span>`;
}

async function populateBranchTenantFilter() {
  const select = $("branch-tenant-filter");
  if (organizationTenantOption(select)) {
    select.disabled = true;
    select.closest("label.field")?.classList.add("hidden");
    return;
  }
  try {
    const res = await fetch("/admin/tenants?page=1&pageSize=100", {
      headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
    });
    const body = await parseResponse(res);
    const options = body.items
      .filter((t) => t.type === "ORGANIZATION")
      .map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`)
      .join("");
    select.innerHTML = options
      ? `<option value="">Tüm kurumlar</option>${options}`
      : `<option value="">Kurum bulunamadı</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Kurumlar yüklenemedi</option>`;
  }
}

async function loadBranches() {
  hideBranchError();
  const tbody = $("branch-list-body");
  tbody.innerHTML = '<tr><td colspan="8" class="empty-cell">Yükleniyor…</td></tr>';

  const search = $("branch-search").value.trim();
  const tenantId = $("branch-tenant-filter").value;
  const status = $("branch-status-filter").value;
  const params = new URLSearchParams({
    page: branchPage,
    pageSize: BRANCH_PAGE_SIZE,
  });
  if (search) params.set("search", search);
  if (tenantId) params.set("tenantId", tenantId);
  if (status) params.set("status", status);

  try {
    const res = await branchApi(`?${params.toString()}`);
    const body = await parseResponse(res);
    branchData = body.items;
    branchTotal = body.total;
    renderBranchList();
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty-cell">—</td></tr>';
    showBranchError(err.message || "Şubeler yüklenemedi.");
  }
}

function renderBranchList() {
  const tbody = $("branch-list-body");

  if (branchData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty-cell">Şube bulunamadı.</td></tr>';
  } else {
    tbody.innerHTML = branchData
      .map(
        (b) => `
      <tr>
        <td>
          <button type="button" class="link-btn" data-branch-detail-id="${b.id}">
            ${escapeHtml(b.name)}
          </button>
        </td>
        <td><span class="mono">${escapeHtml(b.code)}</span></td>
        <td>${escapeHtml(b.tenantName)}</td>
        <td>${b.managerName ? escapeHtml(b.managerName) : "—"}</td>
        <td class="numeric">${b.classCount ?? 0}</td>
        <td class="numeric">${b.teacherCount ?? 0}</td>
        <td>${branchStatusBadge(b.status)}</td>
        <td class="text-right">
          <button type="button" class="btn btn-ghost btn-sm" data-branch-edit-id="${b.id}">Düzenle</button>
          <button type="button" class="btn btn-ghost btn-sm" data-branch-delete-id="${b.id}">Sil</button>
        </td>
      </tr>`,
      )
      .join("");
  }

  const totalPages = Math.max(1, Math.ceil(branchTotal / BRANCH_PAGE_SIZE));
  $("branch-page-info").textContent = `${branchTotal} şube · sayfa ${branchPage}/${totalPages}`;
  $("branch-prev-btn").disabled = branchPage <= 1;
  $("branch-next-btn").disabled = branchPage >= totalPages;
}

async function populateBranchFormTenantSelect() {
  const select = $("branch-form-tenant");
  if (organizationTenantOption(select)) return;
  select.innerHTML = `<option value="">Kurum seçin…</option>`;
  try {
    const res = await fetch("/admin/tenants?page=1&pageSize=100", {
      headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
    });
    const body = await parseResponse(res);
    const options = body.items
      .filter((t) => t.type === "ORGANIZATION")
      .map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`)
      .join("");
    select.innerHTML = options
      ? `<option value="">Kurum seçin…</option>${options}`
      : `<option value="">Kurum bulunamadı</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Kurumlar yüklenemedi</option>`;
  }
}

async function populateBranchFormManagers(tenantId) {
  const select = $("branch-form-manager");
  if (!tenantId) {
    select.innerHTML = `<option value="">Kurum seçin…</option>`;
    return;
  }
  select.innerHTML = `<option value="">Yükleniyor…</option>`;
  try {
    const res = await branchOptionsApi(`/managers?tenantId=${encodeURIComponent(tenantId)}`);
    const body = await parseResponse(res);
    const options = body
      .map(
        (m) =>
          `<option value="${m.id}">${escapeHtml(m.displayName)}${m.email ? ` (${escapeHtml(m.email)})` : ""}</option>`,
      )
      .join("");
    select.innerHTML = options
      ? `<option value="">Müdür seçin…</option>${options}`
      : `<option value="">Bu kurumda şube müdürü yok</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Müdürler yüklenemedi</option>`;
  }
}

function openBranchForm(mode, branch = null) {
  branchFormMode = mode;
  branchEditingId = branch?.id ?? null;
  $("branch-form-title").textContent = mode === "create" ? "Yeni Şube" : "Şubeyi düzenle";
  $("branch-form-name").value = branch?.name ?? "";
  $("branch-form-code").value = branch?.code ?? "";
  $("branch-form-address").value = branch?.address ?? "";
  $("branch-form-phone").value = branch?.phone ?? "";

  const isCreate = mode === "create";
  $("branch-form-tenant").closest("label.field").classList.toggle("hidden", !isCreate);
  $("branch-form-manager-field").classList.toggle("hidden", !isCreate);

  if (isCreate) {
    $("branch-form-tenant").value = isOrganizationUser ? currentTenantId : "";
    if (isOrganizationUser) {
      organizationTenantOption($("branch-form-tenant"));
      void populateBranchFormManagers(currentTenantId);
    } else {
      void populateBranchFormTenantSelect();
      $("branch-form-manager").innerHTML = `<option value="">Kurum seçin…</option>`;
    }
  }

  $("branch-form-error").classList.add("hidden");
  $("branch-form-modal").classList.remove("hidden");
  $("branch-form-name").focus();
}

function closeBranchForm() {
  $("branch-form-modal").classList.add("hidden");
}

function setBranchFormLoading(isLoading) {
  setAsyncButtonState($("branch-form-submit"), isLoading, "Kaydediliyor…");
}

async function submitBranchForm(event) {
  event.preventDefault();
  const errorEl = $("branch-form-error");
  errorEl.classList.add("hidden");

  const isCreate = branchFormMode === "create";
  const payload = {
    name: $("branch-form-name").value.trim(),
    code: $("branch-form-code").value.trim(),
  };
  const address = $("branch-form-address").value.trim();
  const phone = $("branch-form-phone").value.trim();
  if (address) payload.address = address;
  if (phone) payload.phone = phone;

  if (!payload.name) {
    errorEl.textContent = "Şube adı gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (!payload.code) {
    errorEl.textContent = "Şube kodu gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }

  if (isCreate) {
    const tenantId = $("branch-form-tenant").value;
    if (!tenantId) {
      errorEl.textContent = "Kurum gereklidir.";
      errorEl.classList.remove("hidden");
      return;
    }
    payload.tenantId = tenantId;
    const managerUserId = $("branch-form-manager").value;
    if (managerUserId) payload.managerUserId = managerUserId;
  }

  setBranchFormLoading(true);
  try {
    const res = isCreate
      ? await branchApi("", { method: "POST", body: JSON.stringify(payload) })
      : await branchApi(`/${encodeURIComponent(branchEditingId)}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
    await parseResponse(res);
    closeBranchForm();
    branchPage = 1;
    await loadBranches();
  } catch (err) {
    errorEl.textContent = err.message || "Kayıt başarısız.";
    errorEl.classList.remove("hidden");
  } finally {
    setBranchFormLoading(false);
  }
}

async function openBranchDetail(id) {
  const modal = $("branch-detail-modal");
  $("branch-detail-body").innerHTML = '<p class="muted">Yükleniyor…</p>';
  modal.classList.remove("hidden");

  try {
    const res = await branchApi(`/${encodeURIComponent(id)}`);
    const detail = await parseResponse(res);
    branchDetailCurrent = detail;
    renderBranchDetail(detail);
  } catch (err) {
    branchDetailCurrent = null;
    $("branch-detail-body").innerHTML =
      `<p class="error">${escapeHtml(err.message || "Detay yüklenemedi.")}</p>`;
  }
}

function renderBranchDetail(d) {
  $("branch-detail-title").textContent = d.name;

  const infoRows = [
    ["Şube adı", escapeHtml(d.name)],
    ["Şube kodu", `<span class="mono">${escapeHtml(d.code)}</span>`],
    ["Kurum", `${escapeHtml(d.tenantName)} (${tenantTypeLabel(d.tenantType)})`],
    ["Adres", d.address ? escapeHtml(d.address) : "—"],
    ["Telefon", d.phone ? escapeHtml(formatTurkishPhoneValue(d.phone)) : "—"],
    ["Durum", branchStatusBadge(d.status)],
    ["Oluşturulma", d.createdAt ? new Date(d.createdAt).toLocaleDateString("tr-TR") : "—"],
  ];

  const manager = d.manager;
  const managerInfo = manager
    ? `<div class="info-item"><dt>Şube Müdürü</dt><dd>${escapeHtml(manager.displayName)}${manager.email ? ` (${escapeHtml(manager.email)})` : ""}</dd></div>`
    : '<div class="info-item"><dt>Şube Müdürü</dt><dd>Atanmamış</dd></div>';
  const removeManagerBtn = manager
    ? `<button data-branch-manager-remove type="button" class="btn btn-ghost btn-sm">Müdürü kaldır</button>`
    : "";

  $("branch-detail-body").innerHTML = `
    <section class="detail-section">
      <h4>Şube Bilgileri</h4>
      <dl class="info-grid">${infoRows
        .map(([k, v]) => `<div class="info-item"><dt>${k}</dt><dd>${v}</dd></div>`)
        .join("")}</dl>
    </section>

    <section class="detail-section">
      <h4>İstatistikler</h4>
      <dl class="info-grid">
        <div class="info-item"><dt>Sınıf sayısı</dt><dd>${d.classCount ?? 0}</dd></div>
        <div class="info-item"><dt>Öğretmen sayısı</dt><dd>${d.teacherCount ?? 0}</dd></div>
      </dl>
    </section>

    <section class="detail-section">
      <h4>Şube Müdürü</h4>
      <dl class="info-grid">${managerInfo}</dl>
      <div class="enrollment-add-row">
        <label class="field">
          <span>Müdür</span>
          <select id="branch-detail-manager"><option value="">Yükleniyor…</option></select>
        </label>
        <button data-branch-manager-assign type="button" class="btn btn-primary">Ata</button>
        ${removeManagerBtn}
      </div>
    </section>

    <section class="detail-section">
      <h4>Şube Durumu</h4>
      <div class="enrollment-add-row">
        <label class="field">
          <span>Durum</span>
          <select id="branch-detail-status">
            <option value="ACTIVE" ${d.status === "ACTIVE" ? "selected" : ""}>Aktif</option>
            <option value="INACTIVE" ${d.status === "INACTIVE" ? "selected" : ""}>Pasif</option>
            <option value="CLOSED" ${d.status === "CLOSED" ? "selected" : ""}>Kapalı</option>
          </select>
        </label>
        <button data-branch-status-apply type="button" class="btn btn-ghost">Uygula</button>
      </div>
      <p class="muted field-hint">"Kapalı" durumu şubeyi silmez; geçmişi korunur. Şubeyi tamamen silmek için "Şubeyi Sil" butonunu kullanın.</p>
    </section>`;

  void populateBranchDetailManagers(d.tenantId);
}

async function populateBranchDetailManagers(tenantId) {
  const select = $("branch-detail-manager");
  if (!select) return;
  select.innerHTML = `<option value="">Yükleniyor…</option>`;
  try {
    const res = await branchOptionsApi(`/managers?tenantId=${encodeURIComponent(tenantId)}`);
    const body = await parseResponse(res);
    const current = branchDetailCurrent?.managerUserId;
    const options = body
      .map(
        (m) =>
          `<option value="${m.id}" ${m.id === current ? "selected" : ""}>${escapeHtml(m.displayName)}${m.email ? ` (${escapeHtml(m.email)})` : ""}</option>`,
      )
      .join("");
    select.innerHTML = options
      ? `<option value="">Müdür seçin…</option>${options}`
      : `<option value="">Bu kurumda şube müdürü yok</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Müdürler yüklenemedi</option>`;
  }
}

async function assignBranchManager(branchId) {
  const managerId = $("branch-detail-manager")?.value;
  if (!managerId) {
    showBranchError("Lütfen bir müdür seçin.");
    return;
  }
  try {
    const res = await branchApi(`/${encodeURIComponent(branchId)}/manager`, {
      method: "PATCH",
      body: JSON.stringify({ managerUserId: managerId }),
    });
    await parseResponse(res);
    await openBranchDetail(branchId);
    await loadBranches();
  } catch (err) {
    showBranchError(err.message || "Müdür atanamadı.");
  }
}

async function removeBranchManager(branchId) {
  if (!window.confirm("Şube müdürünü kaldırmak istediğinize emin misiniz?")) return;
  try {
    const res = await branchApi(`/${encodeURIComponent(branchId)}/manager`, {
      method: "PATCH",
      body: JSON.stringify({ managerUserId: null }),
    });
    await parseResponse(res);
    await openBranchDetail(branchId);
    await loadBranches();
  } catch (err) {
    showBranchError(err.message || "Müdür kaldırılamadı.");
  }
}

async function applyBranchStatus(branchId) {
  const status = $("branch-detail-status")?.value;
  if (!status || !branchDetailCurrent) return;
  if (status === branchDetailCurrent.status) return;
  try {
    const res = await branchApi(`/${encodeURIComponent(branchId)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
    await parseResponse(res);
    await openBranchDetail(branchId);
    await loadBranches();
  } catch (err) {
    showBranchError(err.message || "Şube durumu güncellenemedi.");
  }
}

async function deleteBranch(branchId) {
  if (!window.confirm("Bu şubeyi silmek istediğinize emin misiniz?")) return;

  try {
    const res = await branchApi(`/${encodeURIComponent(branchId)}`, { method: "DELETE" });
    await parseResponse(res);
    branchPage = 1;
    await loadBranches();
  } catch (err) {
    showBranchError(err.message || "Şube silinemedi.");
  }
}

// ---------- Sınıf / Class yönetimi ----------

const CLASS_STATUS_LABELS = {
  ACTIVE: "Aktif",
  ARCHIVED: "Arşivlenmiş",
};

let classPage = 1;
const CLASS_PAGE_SIZE = 20;
let classTotal = 0;
let classData = [];
let classFormMode = "create";
let classEditingId = null;
let classDetailCurrent = null;
let classDetailStudents = [];
let classDetailTeachers = [];

function classApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = {
    ...authHeaders(accessToken, tenantId),
    ...(method !== "GET" ? csrfHeaders() : {}),
    ...(options.headers ?? {}),
  };
  if (method === "DELETE") {
    delete headers["content-type"];
  }
  return fetch(`/admin/classes${path}`, { ...options, method, headers });
}

// /admin/enrollments ve /admin/teacher-class-assignments gibi alt uçlar için.
function classSubApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = {
    ...authHeaders(accessToken, tenantId),
    ...(method !== "GET" ? csrfHeaders() : {}),
    ...(options.headers ?? {}),
  };
  if (method === "DELETE") {
    delete headers["content-type"];
  }
  return fetch(`/admin${path}`, { ...options, method, headers });
}

const ACADEMIC_YEAR_STATUS_LABELS = {
  UPCOMING: "Yaklaşan",
  ACTIVE: "Aktif",
  CLOSED: "Kapalı",
};

let academicYearData = [];
let academicYearFormMode = "create";
let academicYearEditingId = null;
let managementDashboardRequest = 0;

function academicYearApi(path = "", options = {}) {
  const method = options.method ?? "GET";
  return authenticatedFetch(`/admin/academic-years${path}`, { ...options, method });
}

function academicYearStatusBadge(status) {
  const cls = {
    UPCOMING: "badge badge-warning",
    ACTIVE: "badge badge-success",
    CLOSED: "badge badge-neutral",
  }[status];
  return `<span class="${cls ?? "badge"}">${ACADEMIC_YEAR_STATUS_LABELS[status] ?? status}</span>`;
}

function dateInputValue(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

function showAcademicYearError(message) {
  const error = $("academic-year-error");
  if (!error) return;
  error.textContent = message;
  error.classList.remove("hidden");
}

function hideAcademicYearError() {
  $("academic-year-error")?.classList.add("hidden");
}

function renderAcademicYearList() {
  const tbody = $("academic-year-list-body");
  const table = $("academic-year-table-card");
  const empty = $("academic-year-empty");
  if (!tbody || !table || !empty) return;

  if (academicYearData.length === 0) {
    tbody.innerHTML = "";
    table.classList.add("hidden");
    empty.classList.remove("hidden");
    return;
  }

  table.classList.remove("hidden");
  empty.classList.add("hidden");
  tbody.innerHTML = academicYearData
    .map(
      (year) => `
        <tr>
          <td><strong>${escapeHtml(year.name)}</strong></td>
          <td>${escapeHtml(formatDateTime(year.startDate))}</td>
          <td>${escapeHtml(formatDateTime(year.endDate))}</td>
          <td>${academicYearStatusBadge(year.status)}</td>
          <td class="text-right"><button type="button" class="btn btn-ghost btn-sm" data-academic-year-edit="${escapeHtml(year.id)}">Düzenle</button></td>
        </tr>`,
    )
    .join("");
}

async function loadAcademicYears() {
  hideAcademicYearError();
  const tbody = $("academic-year-list-body");
  if (tbody) tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">Yükleniyor…</td></tr>';
  try {
    academicYearData = await parseResponse(await academicYearApi());
    renderAcademicYearList();
  } catch (err) {
    academicYearData = [];
    renderAcademicYearList();
    showAcademicYearError(err.message || "Akademik yıllar yüklenemedi.");
  }
}

function openAcademicYearForm(mode, year = null) {
  academicYearFormMode = mode;
  academicYearEditingId = year?.id ?? null;
  $("academic-year-form-title").textContent =
    mode === "create" ? "Yeni akademik yıl" : "Akademik yılı düzenle";
  $("academic-year-form-name").value = year?.name ?? "";
  $("academic-year-form-start").value = dateInputValue(year?.startDate);
  $("academic-year-form-end").value = dateInputValue(year?.endDate);
  $("academic-year-form-status").value = year?.status ?? "UPCOMING";
  $("academic-year-form-error").classList.add("hidden");
  $("academic-year-form-modal").classList.remove("hidden");
  $("academic-year-form-name").focus();
}

function closeAcademicYearForm() {
  $("academic-year-form-modal")?.classList.add("hidden");
}

async function submitAcademicYearForm(event) {
  event.preventDefault();
  const error = $("academic-year-form-error");
  error.classList.add("hidden");
  const name = $("academic-year-form-name").value.trim();
  const startDate = $("academic-year-form-start").value;
  const endDate = $("academic-year-form-end").value;
  if (!name || !startDate || !endDate) {
    error.textContent = "Ad, başlangıç ve bitiş tarihleri gereklidir.";
    error.classList.remove("hidden");
    return;
  }
  if (endDate <= startDate) {
    error.textContent = "Bitiş tarihi başlangıç tarihinden sonra olmalı.";
    error.classList.remove("hidden");
    return;
  }

  const submit = $("academic-year-form-submit");
  submit.disabled = true;
  submit.querySelector(".btn-label")?.classList.add("hidden");
  submit.querySelector(".btn-spinner")?.classList.remove("hidden");
  try {
    const payload = {
      name,
      startDate,
      endDate,
      status: $("academic-year-form-status").value,
    };
    const path =
      academicYearFormMode === "create" ? "" : `/${encodeURIComponent(academicYearEditingId)}`;
    await parseResponse(
      await academicYearApi(path, {
        method: academicYearFormMode === "create" ? "POST" : "PATCH",
        body: JSON.stringify(payload),
      }),
    );
    closeAcademicYearForm();
    await loadAcademicYears();
  } catch (err) {
    error.textContent = err.message || "Akademik yıl kaydedilemedi.";
    error.classList.remove("hidden");
  } finally {
    submit.disabled = false;
    submit.querySelector(".btn-label")?.classList.remove("hidden");
    submit.querySelector(".btn-spinner")?.classList.add("hidden");
  }
}

function setupAcademicYearEvents() {
  $("academic-year-create-btn")?.addEventListener("click", () => openAcademicYearForm("create"));
  $("academic-year-form")?.addEventListener("submit", submitAcademicYearForm);
  $("academic-year-form-close")?.addEventListener("click", closeAcademicYearForm);
  $("academic-year-form-cancel")?.addEventListener("click", closeAcademicYearForm);
  $("academic-year-list-body")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-academic-year-edit]");
    if (!button) return;
    const year = academicYearData.find((item) => item.id === button.dataset.academicYearEdit);
    if (year) openAcademicYearForm("edit", year);
  });
  $("class-form-create-year")?.addEventListener("click", () => {
    closeClassForm();
    navigate("academic-years");
    openAcademicYearForm("create");
  });
}

async function loadManagementDashboard(pageId) {
  const root = $(
    pageId === "branch-dashboard" ? "page-branch-dashboard" : "page-organization-dashboard",
  );
  if (!root) return;
  const requestId = ++managementDashboardRequest;
  const status = root.querySelector("[data-management-status]");
  if (status) {
    status.textContent = "Özet yükleniyor…";
    status.classList.remove("hidden");
  }
  const resources = [
    ["branches", "/admin/branches?page=1&pageSize=1"],
    ["teachers", "/admin/teachers?page=1&pageSize=1"],
    ["students", "/admin/students?page=1&pageSize=1"],
    ["classes", "/admin/classes?page=1&pageSize=1"],
    ["assignments", "/admin/assignments?page=1&pageSize=1&status=ACTIVE"],
  ];
  if (pageId === "organization-dashboard") {
    resources.push(["academic-years", "/admin/academic-years"]);
  }
  const results = await Promise.allSettled(
    resources.map(async ([key, path]) => [
      key,
      await parseResponse(await authenticatedFetch(path)),
    ]),
  );
  if (requestId !== managementDashboardRequest) return;
  let failures = 0;
  for (const result of results) {
    if (result.status === "rejected") {
      failures += 1;
      continue;
    }
    const [key, value] = result.value;
    const total = Array.isArray(value) ? value.length : Number(value?.total ?? 0);
    root
      .querySelector(`[data-management-kpi="${key}"]`)
      ?.replaceChildren(document.createTextNode(String(total)));
  }
  if (status) {
    status.textContent = failures
      ? "Bazı özetler yüklenemedi; ilgili yönetim alanından tekrar deneyebilirsiniz."
      : "Güncel kurum özeti";
    status.classList.toggle("hidden", failures === 0);
  }
}

let analyticsRequest = 0;
let analyticsStudentDetailRequest = 0;
let analyticsStudentPage = 1;
let analyticsQuestionPage = 1;
let analyticsQuestionStudentId = null;
let analyticsQuestionRequest = 0;
const ANALYTICS_PAGE_SIZE = 20;

function analyticsDateValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function analyticsQuery() {
  const params = new URLSearchParams();
  const from = $("analytics-from")?.value;
  const to = $("analytics-to")?.value;
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  const search = $("analytics-student-search")?.value.trim();
  const tenantType = $("analytics-tenant-type-filter")?.value;
  if (search) params.set("search", search);
  if (tenantType) params.set("tenantType", tenantType);
  return params;
}

let curriculumDraftRequest = 0;
function curriculumDraftQuery() {
  const query = new URLSearchParams();
  const routeFamily = $("curriculum-draft-route")?.value;
  const sequence = $("curriculum-draft-sequence")?.value.trim();
  const search = $("curriculum-draft-search")?.value.trim();
  if (routeFamily) query.set("routeFamily", routeFamily);
  if (sequence) query.set("sequence", sequence);
  if (search) query.set("search", search);
  return query;
}

async function loadCurriculumDrafts() {
  if (currentPlatformRole !== "SUPER_ADMIN") return;
  const requestId = ++curriculumDraftRequest;
  const list = $("curriculum-draft-list");
  const error = $("curriculum-draft-error");
  const summary = $("curriculum-draft-summary");
  error.classList.add("hidden");
  list.setAttribute("aria-busy", "true");
  list.innerHTML = '<p class="muted">Taslaklar yükleniyor…</p>';
  try {
    const query = curriculumDraftQuery();
    const data = await parseResponse(
      await authenticatedFetch(`/admin/curriculum-drafts?${query.toString()}`),
    );
    if (requestId !== curriculumDraftRequest) return;
    summary.textContent = `${data.totalStations} istasyon gösteriliyor · Taslak içerikler öğrenci erişimine kapalı`;
    $("curriculum-draft-coverage").innerHTML = data.coverage
      .map(
        (item) =>
          `<section class="curriculum-draft-coverage-card"><h3>${escapeHtml(item.routeFamily)} rotası</h3><p>${item.authoredStationCount} hazırlanmış · ${item.sourceVerifiedDraftCount} kaynak kanıtı kayıtlı · ${item.sourceReviewRequiredCount} inceleme bekliyor</p><p>${item.sourceQualifiedCount}/200 kaynak niteliği · ${item.sourceQualifiedRemaining} kalan</p><p class="muted">Yayın izni kaydı: ${item.releaseApprovedSourceCount} · Üretim grafiği: doğrulanmadı</p><p class="muted">Kategori açıkları: ${
            Object.entries(item.categoryTargetGaps)
              .filter(([, count]) => count > 0)
              .map(([category, count]) => `${category} ${count}`)
              .join(" · ") || "yok"
          }</p><p class="muted">Kategori fazlaları: ${
            Object.entries(item.categoryTargetExcesses)
              .filter(([, count]) => count > 0)
              .map(([category, count]) => `${category} ${count}`)
              .join(" · ") || "yok"
          }</p></section>`,
      )
      .join("");
    list.innerHTML = data.cycles.length
      ? data.cycles
          .map((cycle) => {
            const positions = ["A", "B", "C", "D"]
              .map(
                (position) =>
                  `${position} ${cycle.questionQuality.correctPositionCounts[position] ?? 0}`,
              )
              .join(" · ");
            return `<section class="curriculum-draft-cycle"><div class="curriculum-draft-cycle-head"><div><span class="eyebrow">${escapeHtml(cycle.routeFamily)} ROTASI · GRUP ${cycle.sequence}</span><h3>${escapeHtml(cycle.title)}</h3><p class="muted curriculum-draft-quality">${cycle.questionQuality.questionCount} soru · doğru şık konumları ${positions} · belirgin uzunluk uyarısı ${cycle.questionQuality.clearLengthOutlierCount}</p></div><span class="badge badge-neutral">Taslak · ${cycle.stations.length}/${cycle.stationCount}</span></div><ul>${cycle.stations
              .map(
                (station) =>
                  `<li><button type="button" class="curriculum-draft-station" data-curriculum-draft-station data-route="${escapeHtml(cycle.routeFamily)}" data-sequence="${cycle.sequence}" data-station-key="${escapeHtml(station.key)}"><span><strong>${escapeHtml(station.title)}</strong><small>${escapeHtml(station.category)} · ${escapeHtml(station.provenanceStatus === "SOURCE_VERIFIED" ? "Kaynak bilgisi kayıtlı" : "Kaynak incelemesi bekliyor")}${station.sourcePageUseCount > 1 ? ` · kaynak ${station.sourcePageUseCount} istasyonda kullanılıyor` : ""}</small></span><span aria-hidden="true">›</span></button></li>`,
              )
              .join("")}</ul></section>`;
          })
          .join("")
      : '<div class="management-empty-state"><strong>Eşleşen taslak bulunamadı.</strong><span>Rota, grup veya arama ölçütünü değiştirebilirsiniz.</span></div>';
  } catch (cause) {
    if (requestId !== curriculumDraftRequest) return;
    list.innerHTML = "";
    error.textContent = cause?.message ?? "Taslaklar yüklenemedi.";
    error.classList.remove("hidden");
  } finally {
    if (requestId === curriculumDraftRequest) list.removeAttribute("aria-busy");
  }
}

async function loadCurriculumDraftStation(route, sequence, stationKey) {
  if (currentPlatformRole !== "SUPER_ADMIN") return false;
  const detail = $("curriculum-draft-detail");
  detail.setAttribute("aria-busy", "true");
  detail.innerHTML = '<p class="muted" role="status">İstasyon yükleniyor…</p>';
  try {
    const path = `/admin/curriculum-drafts/${encodeURIComponent(route)}/${encodeURIComponent(sequence)}/${encodeURIComponent(stationKey)}`;
    const data = await parseResponse(await authenticatedFetch(path));
    const station = data.station;
    let sourceLink = "Kaynak bağlantısı kayıtlı değil.";
    if (station.sourceEvidence?.url) {
      try {
        const safeUrl = new URL(station.sourceEvidence.url);
        if (safeUrl.protocol === "https:") {
          sourceLink = `<a href="${escapeHtml(safeUrl.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(station.sourceTitle || safeUrl.hostname)} ↗</a>`;
        }
      } catch (_error) {
        void _error;
      }
    }
    const quality = data.cycle.questionQuality;
    const answerPositions = ["A", "B", "C", "D"]
      .map((position) => `${position} ${quality.correctPositionCounts[position] ?? 0}`)
      .join(" · ");
    detail.innerHTML = `
      <div class="curriculum-draft-detail-head">
        <div><span class="eyebrow">${escapeHtml(data.cycle.routeFamily)} ROTASI · GRUP ${data.cycle.sequence} · YAYINLANMAMIŞ TASLAK</span><h3>${escapeHtml(station.title)}</h3></div>
        <span class="badge badge-warning">Öğrenciye atanmadı</span>
      </div>
      <p class="notice-card curriculum-draft-quality-note">Otomatik biçim sinyalleri: doğru şık konumları ${answerPositions}; belirgin uzunluk uyarısı ${quality.clearLengthOutlierCount}/${quality.questionCount}. Bu ölçümler anlam ve cevap doğruluğunu kanıtlamaz; editoryal incelemenin yerini tutmaz.</p>
      <p class="notice-card curriculum-draft-save-note">Düzenlemeler sürümlü taslak kaydı olarak saklanır; öğrencilere açılmaz ve yayımlanmış soru geçmişini değiştirmez.</p>
      <dl class="info-grid"><div class="info-item"><dt>Kategori</dt><dd>${escapeHtml(station.category)}</dd></div><div class="info-item"><dt>Zorluk</dt><dd>${escapeHtml(station.difficulty)}</dd></div><div class="info-item"><dt>Beceriler</dt><dd>${station.skillCodes.map(escapeHtml).join(", ")}</dd></div><div class="info-item"><dt>Kaynak durumu</dt><dd>${escapeHtml(station.provenanceStatus === "SOURCE_VERIFIED" ? "Kaynak bilgisi kayıtlı" : "Kaynak incelemesi bekliyor")}</dd></div></dl>
      <p class="curriculum-draft-outcome"><strong>Öğrenme amacı:</strong> ${escapeHtml(station.outcome)}</p>
      <section class="curriculum-draft-text"><h4>${escapeHtml(station.textTitle)}</h4><p>${escapeHtml(station.text).replaceAll("\n", "<br>")}</p></section>
      <section class="curriculum-draft-source"><h4>Kaynak</h4><p>${sourceLink}</p>${station.sourceEvidence?.checkedOn ? `<p class="muted">Kaynak kontrol tarihi: ${escapeHtml(station.sourceEvidence.checkedOn)}</p>` : ""}${station.sourcePageUseCount > 1 ? `<p class="notice-card">Bu kaynak ${station.sourcePageUseCount} istasyonda kullanılıyor. Bu tek başına içerik tekrarı olduğunu göstermez; istasyonların metin ve beceri hedeflerinin ayrı olduğunu kontrol edin.</p>` : ""}${station.sourceEvidence?.contentRelation ? `<p class="muted">${escapeHtml(station.sourceEvidence.contentRelation)}</p>` : ""}${station.sourceEvidence?.verifiedFacts?.length ? `<ul>${station.sourceEvidence.verifiedFacts.map((fact) => `<li>${escapeHtml(fact)}</li>`).join("")}</ul>` : ""}</section>
      <section class="curriculum-draft-questions"><h4>Sorular ve cevap anahtarı <span class="muted">· yalnızca yönetici önizlemesi</span></h4>${station.questions.map((question, index) => renderCurriculumDraftQuestion(question, index, { route, sequence, stationKey })).join("")}</section>`;
    return true;
  } catch (cause) {
    detail.innerHTML = `<p class="error" role="alert">${escapeHtml(cause?.message ?? "İstasyon önizlemesi yüklenemedi.")}</p>`;
    return false;
  } finally {
    detail.removeAttribute("aria-busy");
  }
}

function renderCurriculumDraftQuestion(question, index, identity) {
  const optionLabels = ["A", "B", "C", "D"];
  const options = question.options
    .map(
      (option, optionIndex) =>
        `<label class="field"><span>Seçenek ${optionLabels[optionIndex] ?? optionIndex + 1}</span><textarea data-draft-option-id="${escapeHtml(option.id)}" maxlength="500" required>${escapeHtml(option.text)}</textarea></label>`,
    )
    .join("");
  const correctOptions = question.options
    .map(
      (option, optionIndex) =>
        `<option value="${escapeHtml(option.id)}" ${option.id === question.correctOptionId ? "selected" : ""}>${optionLabels[optionIndex] ?? optionIndex + 1}</option>`,
    )
    .join("");
  const answerList = question.options
    .map(
      (option, optionIndex) =>
        `<li class="${option.id === question.correctOptionId ? "is-correct" : ""}"><span>${optionLabels[optionIndex] ?? optionIndex + 1}. ${escapeHtml(option.text)}</span>${option.id === question.correctOptionId ? "<strong>Doğru cevap</strong>" : ""}</li>`,
    )
    .join("");
  return `<article class="curriculum-draft-question">
    <div class="curriculum-draft-question-heading"><h5>${index + 1}. ${escapeHtml(question.prompt)}</h5><div><span class="badge badge-neutral">${question.revision > 0 ? `Taslak sürüm ${question.revision}` : "Kaynak taslak"}</span> <button type="button" class="btn btn-ghost btn-sm" data-draft-question-open="${escapeHtml(question.key)}" ${question.sourceChanged ? "disabled" : ""}>Düzenle</button></div></div>
    ${question.sourceChanged ? '<p class="error" role="alert">Kaynak soru bu sırada değişmiş. Bu kayıt düzenleme için güncel kaynakla yeniden eşleştirilmelidir.</p>' : ""}
    <ul>${answerList}</ul><p><strong>Açıklama:</strong> ${escapeHtml(question.explanation)}</p><p><strong>Soru kaynağı:</strong> ${escapeHtml(question.sourceReference || "Kaynak bilgisi kayıtlı değil.")}</p>${question.hint ? `<p><strong>İpucu:</strong> ${escapeHtml(question.hint)}</p>` : ""}
    <form class="curriculum-draft-question-editor" data-draft-question-edit="${escapeHtml(question.key)}" data-route="${escapeHtml(identity.route)}" data-sequence="${escapeHtml(identity.sequence)}" data-station-key="${escapeHtml(identity.stationKey)}" data-version-id="${escapeHtml(question.versionId)}" hidden>
      <label class="field"><span>Soru metni</span><textarea name="prompt" maxlength="2000" required>${escapeHtml(question.prompt)}</textarea></label>
      ${options}
      <label class="field"><span>Doğru cevap</span><select name="correctOptionId">${correctOptions}</select></label>
      <label class="field"><span>İpucu</span><textarea name="hint" maxlength="1000">${escapeHtml(question.hint ?? "")}</textarea></label>
      <label class="field"><span>Açıklama</span><textarea name="explanation" maxlength="2000" required>${escapeHtml(question.explanation)}</textarea></label>
      <label class="field"><span>Kaynak bilgisi</span><textarea name="sourceReference" maxlength="1200">${escapeHtml(question.sourceReference ?? "")}</textarea></label>
      <p class="error hidden" data-draft-save-error role="alert"></p>
      <button type="submit" class="btn btn-primary">Taslak değişikliğini kaydet</button>
    </form>
  </article>`;
}

async function saveCurriculumDraftQuestion(form) {
  const error = form.querySelector("[data-draft-save-error]");
  const button = form.querySelector('button[type="submit"]');
  error.textContent = "";
  error.classList.add("hidden");
  button.disabled = true;
  const questionKey = form.dataset.draftQuestionEdit;
  const path = `/admin/curriculum-drafts/${encodeURIComponent(form.dataset.route)}/${encodeURIComponent(form.dataset.sequence)}/${encodeURIComponent(form.dataset.stationKey)}/questions/${encodeURIComponent(questionKey)}`;
  const payload = {
    expectedVersionId: form.dataset.versionId,
    prompt: form.elements.prompt.value,
    options: [...form.querySelectorAll("[data-draft-option-id]")].map((option) => ({
      id: option.dataset.draftOptionId,
      text: option.value,
    })),
    correctOptionId: form.elements.correctOptionId.value,
    hint: form.elements.hint.value.trim() || null,
    explanation: form.elements.explanation.value,
    sourceReference: form.elements.sourceReference.value,
  };
  try {
    await parseResponse(
      await authenticatedFetch(path, { method: "PATCH", body: JSON.stringify(payload) }),
    );
    const reloaded = await loadCurriculumDraftStation(
      form.dataset.route,
      form.dataset.sequence,
      form.dataset.stationKey,
    );
    const status = document.createElement("p");
    status.className = `notice-card ${reloaded ? "curriculum-draft-save-success" : "curriculum-draft-save-note"}`;
    status.setAttribute("role", "status");
    status.textContent = reloaded
      ? "Taslak sürümü kaydedildi ve önizleme yenilendi. İçerik yayımlanmadı."
      : "Kaydetme isteği tamamlandı; ancak güncel önizleme yüklenemedi. Yeniden yükleyerek kayıt durumunu doğrulayın.";
    $("curriculum-draft-detail").prepend(status);
  } catch (cause) {
    error.textContent = cause?.message ?? "Taslak değişikliği kaydedilemedi. Yeniden deneyin.";
    error.classList.remove("hidden");
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}

function analyticsDuration(value) {
  if (value === null || value === undefined) return "Veri mevcut değil";
  const seconds = Math.round(Number(value) / 1000);
  if (seconds < 60) return `${seconds} sn`;
  return `${Math.floor(seconds / 60)} dk ${seconds % 60} sn`;
}

function renderAnalyticsOverview(data) {
  const overview = data.overview;
  $("analytics-registered").textContent = String(overview.registeredStudents);
  $("analytics-active").textContent = String(overview.activeStudents);
  $("analytics-exercise-sessions").textContent =
    `${overview.exerciseSessions} / ${overview.trainingSessions} antrenman`;
  $("analytics-duration").textContent = analyticsDuration(overview.averageExerciseDurationMs);
  $("analytics-not-continued").textContent = String(overview.startedNotContinuedStudents);
  $("analytics-errors").textContent = String(overview.technicalErrors);
  $("analytics-definition").textContent = data.definitions.activeStudent;
  const usageGroups = [
    ["Günlük", overview.usageByDay ?? []],
    ["Haftalık", overview.usageByWeek ?? []],
    ["Aylık", overview.usageByMonth ?? []],
  ];
  const featureRows = (overview.featureUsage ?? []).map(
    (item) =>
      `<tr><td>${escapeHtml(item.feature)}</td><td>${item.sessions} oturum</td><td>${item.students} öğrenci</td></tr>`,
  );
  const periodRows = usageGroups.flatMap(([label, items]) =>
    items
      .slice(-3)
      .map(
        (item) =>
          `<tr><td>${label} · ${escapeHtml(formatDateTime(item.bucket))}</td><td>${item.events} etkinlik</td><td>${item.activeStudents} öğrenci</td></tr>`,
      ),
  );
  const rows = [...featureRows, ...periodRows];
  $("analytics-feature-body").innerHTML = rows.length
    ? rows.join("")
    : '<tr><td colspan="3" class="empty-cell">Veri mevcut değil.</td></tr>';
}

async function loadAnalyticsStudents(requestId = analyticsRequest) {
  const query = analyticsQuery();
  query.set("page", String(analyticsStudentPage));
  query.set("pageSize", String(ANALYTICS_PAGE_SIZE));
  const students = await parseResponse(
    await authenticatedFetch(`/admin/analytics/students?${query.toString()}`),
  );
  if (requestId !== analyticsRequest) return;
  const body = $("analytics-student-body");
  body.innerHTML = students.items.length
    ? students.items
        .map(
          (student) =>
            `<tr><td><button type="button" class="link-btn analytics-student-name" data-analytics-student="${escapeHtml(student.studentId)}">${escapeHtml(student.displayName)}</button><span class="muted analytics-secondary-line">${escapeHtml(student.status)}</span></td><td>${escapeHtml(student.classNames.join(", ") || "Sınıf bilgisi yok")}</td><td>${escapeHtml(student.tenantConnections?.map((tenant) => `${tenant.name} (${tenant.type === "INDIVIDUAL" ? "Bireysel" : "Kurumsal"})`).join(", ") || "Kurum bağlantısı yok")}</td><td>${student.lastActivityAt ? escapeHtml(formatDateTime(student.lastActivityAt)) : "Veri mevcut değil"}</td><td class="text-right"><button type="button" class="btn btn-primary btn-sm" data-analytics-student="${escapeHtml(student.studentId)}" data-analytics-student-open="true"><span data-analytics-detail-label aria-live="polite">Ayrıntıları aç</span><span class="btn-spinner hidden" data-analytics-detail-spinner aria-hidden="true"></span></button></td></tr>`,
        )
        .join("")
    : '<tr><td colspan="5" class="empty-cell">Bu kapsamda gösterilecek öğrenci bulunamadı.</td></tr>';
  $("analytics-student-pagination").innerHTML =
    `<span class="muted">${students.total} öğrenci</span><div><button type="button" class="btn btn-ghost btn-sm" data-analytics-page="prev" ${students.page <= 1 ? "disabled" : ""}>Önceki</button><button type="button" class="btn btn-ghost btn-sm" data-analytics-page="next" ${students.page * students.pageSize >= students.total ? "disabled" : ""}>Sonraki</button></div>`;
}

async function fetchAnalyticsStudentDetail(studentId) {
  const query = analyticsQuery();
  return parseResponse(
    await authenticatedFetch(
      `/admin/analytics/students/${encodeURIComponent(studentId)}?${query.toString()}`,
    ),
  );
}

function setAnalyticsStudentButtonLoading(button, isLoading) {
  const label = button.querySelector("[data-analytics-detail-label]");
  const spinner = button.querySelector("[data-analytics-detail-spinner]");
  button.disabled = isLoading;
  if (isLoading) button.setAttribute("aria-busy", "true");
  else button.removeAttribute("aria-busy");
  if (label) label.textContent = isLoading ? "Ayrıntılar yükleniyor…" : "Ayrıntıları aç";
  spinner?.classList.toggle("hidden", !isLoading);
}

function handleAnalyticsStudentClick(event) {
  const button = event.target.closest("[data-analytics-student]");
  if (!button || button.disabled) return;
  const studentId = button.dataset.analyticsStudent;
  if (!studentId) {
    showAnalyticsStudentError("Öğrenci kimliği alınamadı. Listeyi yenileyip tekrar deneyin.");
    return;
  }
  const actionButton =
    button.dataset.analyticsStudentOpen === "true"
      ? button
      : button.closest?.("tr")?.querySelector?.("[data-analytics-student-open]");
  if (actionButton?.disabled) return;
  if (actionButton) setAnalyticsStudentButtonLoading(actionButton, true);
  const pending = loadAnalyticsStudentDetail(studentId);
  return actionButton && pending && typeof pending.finally === "function"
    ? pending.finally(() => setAnalyticsStudentButtonLoading(actionButton, false))
    : pending;
}

function showAnalyticsStudentError(message) {
  const error = $("analytics-error");
  if (!error) return;
  error.textContent = message;
  error.classList.remove("hidden");
}

async function openAnalyticsStudentWorkspace(studentId, options = {}) {
  const selectionId = ++analyticsStudentDetailRequest;
  const requestId = options.requestId ?? analyticsRequest;
  $("analytics-error")?.classList.add("hidden");
  try {
    const data = await fetchAnalyticsStudentDetail(studentId);
    if (selectionId !== analyticsStudentDetailRequest || requestId !== analyticsRequest) return;
    if (!data.student?.profileId) throw new Error("Öğrenci profili bulunamadı.");
    const opened = await openStudentDetail(data.student.profileId, {
      analyticsData: data,
      isCurrent: () =>
        selectionId === analyticsStudentDetailRequest && requestId === analyticsRequest,
    });
    if (selectionId !== analyticsStudentDetailRequest || requestId !== analyticsRequest) return;
    if (!opened) {
      const detailError = $("student-detail-body")?.querySelector(".error")?.textContent;
      showAnalyticsStudentError(
        detailError || "Öğrenci ayrıntısı yüklenemedi. Lütfen tekrar deneyin.",
      );
      return;
    }
    if (opened && options.closeUserDetail) returnToUserList();
  } catch (cause) {
    if (selectionId !== analyticsStudentDetailRequest || requestId !== analyticsRequest) return;
    const message = cause?.message ?? "Öğrenci ayrıntısı yüklenemedi.";
    if (options.closeUserDetail) {
      showUserError(message);
    } else {
      showAnalyticsStudentError(message);
    }
  }
}

async function loadAnalyticsStudentDetail(studentId, requestId = analyticsRequest) {
  return openAnalyticsStudentWorkspace(studentId, { requestId });
}

async function loadAnalyticsPage() {
  if (!isPlatformUser && !isOrganizationUser) return;
  const requestId = ++analyticsRequest;
  analyticsStudentDetailRequest += 1;
  const status = $("analytics-status");
  const error = $("analytics-error");
  if (!$("analytics-from").value) {
    const today = new Date();
    $("analytics-to").value = analyticsDateValue(today);
    const start = new Date(today);
    start.setDate(start.getDate() - 30);
    $("analytics-from").value = analyticsDateValue(start);
  }
  error.classList.add("hidden");
  status.textContent = "Analitik yükleniyor…";
  status.classList.remove("hidden");
  try {
    const query = analyticsQuery();
    const [overview] = await Promise.all([
      parseResponse(await authenticatedFetch(`/admin/analytics/overview?${query.toString()}`)),
      loadAnalyticsStudents(requestId),
    ]);
    if (requestId !== analyticsRequest) return;
    renderAnalyticsOverview(overview);
    status.textContent = "Sunucu kayıtlarından güncellendi.";
  } catch (cause) {
    if (requestId !== analyticsRequest) return;
    error.textContent = cause?.message ?? "Analitik yüklenemedi.";
    error.classList.remove("hidden");
    status.textContent = "Analitik yüklenemedi; tarih aralığını veya yetkinizi kontrol edin.";
  }
}

function showClassError(message) {
  const el = $("class-error");
  el.textContent = message;
  el.classList.remove("hidden");
}

function hideClassError() {
  $("class-error").classList.add("hidden");
}

function classStatusBadge(status) {
  const cls = {
    ACTIVE: "badge badge-success",
    ARCHIVED: "badge badge-neutral",
  }[status];
  return `<span class="${cls ?? "badge"}">${CLASS_STATUS_LABELS[status] ?? status}</span>`;
}

async function populateClassTenantFilter() {
  const select = $("class-tenant-filter");
  const yearSelect = $("class-year-filter");
  if (organizationTenantOption(select)) {
    select.disabled = true;
    select.closest("label.field")?.classList.add("hidden");
    void populateClassYearFilter(currentTenantId);
    return;
  }
  yearSelect.innerHTML = `<option value="">Tüm akademik yıllar</option>`;
  yearSelect.disabled = true;
  try {
    const res = await fetch("/admin/tenants?page=1&pageSize=100", {
      headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
    });
    const body = await parseResponse(res);
    const options = body.items
      .filter((t) => t.type === "ORGANIZATION")
      .map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`)
      .join("");
    select.innerHTML = options
      ? `<option value="">Tüm kurumlar</option>${options}`
      : `<option value="">Kurum bulunamadı</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Kurumlar yüklenemedi</option>`;
  }
}

async function populateClassYearFilter(tenantId) {
  const select = $("class-year-filter");
  if (!tenantId) {
    select.innerHTML = `<option value="">Tüm akademik yıllar</option>`;
    select.disabled = true;
    return;
  }
  select.innerHTML = `<option value="">Yükleniyor…</option>`;
  try {
    const res = await fetch(
      `/admin/student-options/academic-years?tenantId=${encodeURIComponent(tenantId)}`,
      { headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId) },
    );
    const body = await parseResponse(res);
    const options = body
      .map((y) => `<option value="${y.id}">${escapeHtml(y.name)}</option>`)
      .join("");
    select.innerHTML = options
      ? `<option value="">Tüm akademik yıllar</option>${options}`
      : `<option value="">Akademik yıl bulunamadı</option>`;
    select.disabled = false;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Akademik yıllar yüklenemedi</option>`;
  }
}

async function loadClasses() {
  hideClassError();
  const tbody = $("class-list-body");
  tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Yükleniyor…</td></tr>';

  const search = $("class-search").value.trim();
  const tenantId = $("class-tenant-filter").value;
  const yearId = $("class-year-filter").value;
  const status = $("class-status-filter").value;
  const params = new URLSearchParams({
    page: classPage,
    pageSize: CLASS_PAGE_SIZE,
  });
  if (search) params.set("search", search);
  if (tenantId) params.set("tenantId", tenantId);
  if (yearId) params.set("academicYearId", yearId);
  if (status) params.set("status", status);

  try {
    const res = await classApi(`?${params.toString()}`);
    const body = await parseResponse(res);
    classData = body.items;
    classTotal = body.total;
    renderClassList();
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">—</td></tr>';
    showClassError(err.message || "Sınıflar yüklenemedi.");
  }
}

function renderClassList() {
  const tbody = $("class-list-body");

  if (classData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Sınıf bulunamadı.</td></tr>';
  } else {
    tbody.innerHTML = classData
      .map(
        (c) => `
      <tr>
        <td>
          <button type="button" class="link-btn" data-class-detail-id="${c.id}">
            ${escapeHtml(c.name)}
          </button>
        </td>
        <td>${escapeHtml(c.tenantName)}</td>
        <td>${escapeHtml(c.branchName)}</td>
        <td>${escapeHtml(c.academicYearName)}</td>
        <td class="numeric">${c.gradeLevel}. sınıf</td>
        <td>${classStatusBadge(c.status)}</td>
        <td class="text-right">
          <button type="button" class="btn btn-ghost btn-sm" data-class-edit-id="${c.id}">Düzenle</button>
          <button type="button" class="btn btn-ghost btn-sm" data-class-delete-id="${c.id}">Sil</button>
        </td>
      </tr>`,
      )
      .join("");
  }

  const totalPages = Math.max(1, Math.ceil(classTotal / CLASS_PAGE_SIZE));
  $("class-page-info").textContent = `${classTotal} sınıf · sayfa ${classPage}/${totalPages}`;
  $("class-prev-btn").disabled = classPage <= 1;
  $("class-next-btn").disabled = classPage >= totalPages;
}

async function populateClassFormTenantSelect() {
  const select = $("class-form-tenant");
  if (organizationTenantOption(select)) return;
  select.innerHTML = `<option value="">Kurum seçin…</option>`;
  try {
    const res = await fetch("/admin/tenants?page=1&pageSize=100", {
      headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
    });
    const body = await parseResponse(res);
    const options = body.items
      .map(
        (t) =>
          `<option value="${t.id}" data-type="${t.type}">${escapeHtml(t.name)} (${tenantTypeLabel(t.type)})</option>`,
      )
      .join("");
    select.innerHTML = options
      ? `<option value="">Kurum seçin…</option>${options}`
      : `<option value="">Kurum bulunamadı</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Kurumlar yüklenemedi</option>`;
  }
}

async function populateClassFormBranches(tenantId) {
  const select = $("class-form-branch");
  if (!tenantId) {
    select.innerHTML = `<option value="">Önce kurum seçin…</option>`;
    select.disabled = true;
    return;
  }
  select.innerHTML = `<option value="">Yükleniyor…</option>`;
  try {
    const params = new URLSearchParams({ tenantId, status: "ACTIVE", page: "1", pageSize: "100" });
    const res = await fetch(`/admin/branches?${params.toString()}`, {
      headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
    });
    const body = await parseResponse(res);
    const options = body.items
      .map((b) => `<option value="${b.id}">${escapeHtml(b.name)}</option>`)
      .join("");
    select.innerHTML = options
      ? `<option value="">Şube seçin…</option>${options}`
      : `<option value="">Aktif şube bulunamadı</option>`;
    select.disabled = false;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Şubeler yüklenemedi</option>`;
  }
}

async function populateClassFormYears(tenantId) {
  const select = $("class-form-year");
  if (!tenantId) {
    select.innerHTML = `<option value="">Önce kurum seçin…</option>`;
    select.disabled = true;
    setClassAcademicYearEmptyState(false);
    return;
  }
  select.innerHTML = `<option value="">Yükleniyor…</option>`;
  try {
    const res = await fetch(
      `/admin/student-options/academic-years?tenantId=${encodeURIComponent(tenantId)}`,
      { headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId) },
    );
    const body = await parseResponse(res);
    const options = body
      .map(
        (y) =>
          `<option value="${y.id}">${escapeHtml(y.name)}${y.status === "ACTIVE" ? " (Aktif)" : ""}</option>`,
      )
      .join("");
    select.innerHTML = options
      ? `<option value="">Akademik yıl seçin…</option>${options}`
      : `<option value="">Akademik yıl seçilmedi</option>`;
    select.disabled = false;
    setClassAcademicYearEmptyState(body.length === 0);
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Akademik yıllar yüklenemedi</option>`;
    setClassAcademicYearEmptyState(false);
  }
}

function setClassAcademicYearEmptyState(isEmpty) {
  const empty = $("class-form-year-empty");
  if (!empty) return;
  empty.classList.toggle("hidden", !isEmpty || !isOrganizationUser);
  $("class-form-create-year")?.classList.toggle("hidden", !isOrganizationAdminUser);
}

function openClassForm(mode, cls = null) {
  classFormMode = mode;
  classEditingId = cls?.id ?? null;
  $("class-form-title").textContent = mode === "create" ? "Yeni Sınıf" : "Sınıfı düzenle";
  $("class-form-name").value = cls?.name ?? "";
  $("class-form-grade").value = cls?.gradeLevel ? String(cls.gradeLevel) : "";

  const isCreate = mode === "create";
  $("class-form-tenant-field").classList.toggle("hidden", !isCreate);
  $("class-form-branch-field").classList.toggle("hidden", !isCreate);
  $("class-form-year-field").classList.toggle("hidden", !isCreate);

  if (isCreate) {
    $("class-form-tenant").value = isOrganizationUser ? currentTenantId : "";
    $("class-form-branch").innerHTML = `<option value="">Önce kurum seçin…</option>`;
    $("class-form-branch").disabled = true;
    $("class-form-year").innerHTML = `<option value="">Önce kurum seçin…</option>`;
    $("class-form-year").disabled = true;
    setClassAcademicYearEmptyState(false);
    $("class-form-individual-hint").classList.add("hidden");
    if (isOrganizationUser) {
      organizationTenantOption($("class-form-tenant"));
      void populateClassFormBranches(currentTenantId);
      void populateClassFormYears(currentTenantId);
    } else {
      void populateClassFormTenantSelect();
    }
  }

  $("class-form-error").classList.add("hidden");
  $("class-form-modal").classList.remove("hidden");
  $("class-form-name").focus();
}

function closeClassForm() {
  $("class-form-modal").classList.add("hidden");
}

function setClassFormLoading(isLoading) {
  setAsyncButtonState($("class-form-submit"), isLoading, "Kaydediliyor…");
}

async function submitClassForm(event) {
  event.preventDefault();
  const errorEl = $("class-form-error");
  errorEl.classList.add("hidden");

  const isCreate = classFormMode === "create";
  const payload = {
    name: $("class-form-name").value.trim(),
    gradeLevel: Number($("class-form-grade").value),
  };

  if (!payload.name) {
    errorEl.textContent = "Sınıf adı gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (!payload.gradeLevel) {
    errorEl.textContent = "Kademe/Sınıf düzeyi gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }

  if (isCreate) {
    const tenantId = $("class-form-tenant").value;
    const branchId = $("class-form-branch").value;
    const academicYearId = $("class-form-year").value;
    if (!tenantId) {
      errorEl.textContent = "Kurum gereklidir.";
      errorEl.classList.remove("hidden");
      return;
    }
    if (!branchId) {
      errorEl.textContent = "Şube gereklidir.";
      errorEl.classList.remove("hidden");
      return;
    }
    if (!academicYearId) {
      errorEl.textContent = "Akademik yıl gereklidir.";
      errorEl.classList.remove("hidden");
      return;
    }
    payload.tenantId = tenantId;
    payload.branchId = branchId;
    payload.academicYearId = academicYearId;
  }

  setClassFormLoading(true);
  try {
    const res = isCreate
      ? await classApi("", { method: "POST", body: JSON.stringify(payload) })
      : await classApi(`/${encodeURIComponent(classEditingId)}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
    await parseResponse(res);
    closeClassForm();
    classPage = 1;
    await loadClasses();
  } catch (err) {
    errorEl.textContent = err.message || "Kayıt başarısız.";
    errorEl.classList.remove("hidden");
  } finally {
    setClassFormLoading(false);
  }
}

async function openClassDetail(id) {
  const modal = $("class-detail-modal");
  $("class-detail-body").innerHTML = '<p class="muted">Yükleniyor…</p>';
  modal.classList.remove("hidden");

  try {
    const res = await classApi(`/${encodeURIComponent(id)}`);
    const detail = await parseResponse(res);
    classDetailCurrent = detail;
    renderClassDetail(detail);
  } catch (err) {
    classDetailCurrent = null;
    $("class-detail-body").innerHTML =
      `<p class="error">${escapeHtml(err.message || "Detay yüklenemedi.")}</p>`;
  }
}

function renderClassDetail(d) {
  $("class-detail-title").textContent = d.name;

  $("class-detail-body").innerHTML = `
    <section class="detail-section">
      <h4>Sınıf Bilgileri</h4>
      <dl class="info-grid">
        <div class="info-item"><dt>Sınıf adı</dt><dd>${escapeHtml(d.name)}</dd></div>
        <div class="info-item"><dt>Kademe/Sınıf</dt><dd>${d.gradeLevel}. sınıf</dd></div>
        <div class="info-item"><dt>Durum</dt><dd>${classStatusBadge(d.status)}</dd></div>
        <div class="info-item"><dt>Öğrenci sayısı</dt><dd>${d.studentCount ?? 0}</dd></div>
        <div class="info-item"><dt>Öğretmen sayısı</dt><dd>${d.teacherCount ?? 0}</dd></div>
        <div class="info-item"><dt>Oluşturulma</dt><dd>${d.createdAt ? new Date(d.createdAt).toLocaleDateString("tr-TR") : "—"}</dd></div>
      </dl>
    </section>

    <section class="detail-section">
      <h4>Kurum / Şube</h4>
      <dl class="info-grid">
        <div class="info-item"><dt>Kurum</dt><dd>${escapeHtml(d.tenantName)} (${tenantTypeLabel(d.tenantType)})</dd></div>
        <div class="info-item"><dt>Şube</dt><dd>${escapeHtml(d.branchName)}</dd></div>
      </dl>
    </section>

    <section class="detail-section">
      <h4>Akademik Yıl</h4>
      <dl class="info-grid">
        <div class="info-item"><dt>Akademik yıl</dt><dd>${escapeHtml(d.academicYearName)}</dd></div>
      </dl>
    </section>

    <section class="detail-section">
      <h4>Sınıf Durumu</h4>
      <div class="enrollment-add-row">
        <label class="field">
          <span>Durum</span>
          <select id="class-detail-status">
            <option value="ACTIVE" ${d.status === "ACTIVE" ? "selected" : ""}>Aktif</option>
            <option value="ARCHIVED" ${d.status === "ARCHIVED" ? "selected" : ""}>Arşivlenmiş</option>
          </select>
        </label>
        <button data-class-status-apply type="button" class="btn btn-ghost">Uygula</button>
      </div>
      <p class="muted field-hint">"Arşivlenmiş" durumu sınıfı silmez; tarihçe korunur. Sınıfı tamamen silmek için "Sınıfı Sil" butonunu kullanın.</p>
    </section>

    <section class="detail-section">
      <h4>Öğrenciler</h4>
      <div class="enrollment-add-row">
        <label class="field">
          <span>Öğrenci</span>
          <select id="class-detail-student"><option value="">Yükleniyor…</option></select>
        </label>
        <button data-class-student-add type="button" class="btn btn-primary">Kayıt ekle</button>
      </div>
      <div class="card table-card">
        <table class="data-table">
          <thead>
            <tr><th>Öğrenci</th><th>E-posta</th><th>Kayıt Durumu</th><th>Başlangıç</th><th>Ayrılma</th><th class="text-right">İşlemler</th></tr>
          </thead>
          <tbody id="class-detail-students"><tr><td colspan="6" class="empty-cell">Yükleniyor…</td></tr></tbody>
        </table>
      </div>
    </section>

    <section class="detail-section">
      <h4>Öğretmenler</h4>
      <div class="enrollment-add-row">
        <label class="field">
          <span>Öğretmen</span>
          <select id="class-detail-teacher"><option value="">Yükleniyor…</option></select>
        </label>
        <label class="field">
          <span>Ders</span>
          <input id="class-detail-subject" type="text" maxlength="120" placeholder="Matematik" />
        </label>
        <button data-class-teacher-add type="button" class="btn btn-primary">Sınıf ata</button>
      </div>
      <div class="card table-card">
        <table class="data-table">
          <thead>
            <tr><th>Öğretmen</th><th>E-posta</th><th>Ders</th><th>Durum</th><th class="text-right">İşlemler</th></tr>
          </thead>
          <tbody id="class-detail-teachers"><tr><td colspan="5" class="empty-cell">Yükleniyor…</td></tr></tbody>
        </table>
      </div>
    </section>`;

  void populateClassDetailStudents();
  void populateClassDetailTeachers();
}

async function populateClassDetailStudents() {
  const tbody = $("class-detail-students");
  if (!tbody || !classDetailCurrent) return;
  tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Yükleniyor…</td></tr>';
  try {
    const res = await classApi(`/${encodeURIComponent(classDetailCurrent.id)}/students`);
    const students = await parseResponse(res);
    classDetailStudents = students;
    tbody.innerHTML = students.length
      ? students
          .map(
            (s) => `
      <tr>
        <td>${escapeHtml(s.displayName)}</td>
        <td>${s.email ? escapeHtml(s.email) : "—"}</td>
        <td>${enrollmentStatusBadge(s.enrollmentStatus)}</td>
        <td>${s.enrolledAt ? new Date(s.enrolledAt).toLocaleDateString("tr-TR") : "—"}</td>
        <td>${s.leftAt ? new Date(s.leftAt).toLocaleDateString("tr-TR") : "—"}</td>
        <td class="text-right">
          <button type="button" class="btn btn-ghost btn-sm" data-class-student-remove="${s.id}">Kaldır</button>
        </td>
      </tr>`,
          )
          .join("")
      : '<tr><td colspan="6" class="empty-cell">Bu sınıfta öğrenci yok.</td></tr>';
  } catch (err) {
    classDetailStudents = [];
    tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">${escapeHtml(err.message || "Öğrenciler yüklenemedi.")}</td></tr>`;
  }
  void populateClassStudentPicker();
}

async function populateClassStudentPicker() {
  const select = $("class-detail-student");
  if (!select || !classDetailCurrent) return;
  try {
    const params = new URLSearchParams({
      tenantId: classDetailCurrent.tenantId,
      page: "1",
      pageSize: "100",
    });
    const res = await fetch(`/admin/students?${params.toString()}`, {
      headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
    });
    const body = await parseResponse(res);
    const activeIds = new Set(
      classDetailStudents.filter((s) => s.enrollmentStatus === "ACTIVE").map((s) => s.studentId),
    );
    const options = body.items
      .filter((s) => !activeIds.has(s.studentId))
      .map(
        (s) =>
          `<option value="${s.id}">${escapeHtml(s.displayName)}${s.email ? ` (${escapeHtml(s.email)})` : ""}</option>`,
      )
      .join("");
    select.innerHTML = options
      ? `<option value="">Öğrenci seçin…</option>${options}`
      : `<option value="">Uygun öğrenci yok</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Öğrenciler yüklenemedi</option>`;
  }
}

async function populateClassDetailTeachers() {
  const tbody = $("class-detail-teachers");
  if (!tbody || !classDetailCurrent) return;
  tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">Yükleniyor…</td></tr>';
  try {
    const res = await classApi(`/${encodeURIComponent(classDetailCurrent.id)}/teachers`);
    const teachers = await parseResponse(res);
    classDetailTeachers = teachers;
    tbody.innerHTML = teachers.length
      ? teachers
          .map(
            (t) => `
      <tr>
        <td>${escapeHtml(t.displayName)}</td>
        <td>${t.email ? escapeHtml(t.email) : "—"}</td>
        <td>${t.subject ? escapeHtml(t.subject) : "—"}</td>
        <td>${membershipStatusBadge(t.status)}</td>
        <td class="text-right">
          <select class="enr-status-select" data-class-tstatus="${t.id}">
            ${setSelectedOption(teacherMembershipStatusOptions(), t.status)}
          </select>
          <button type="button" class="btn btn-ghost btn-sm" data-class-tupdate="${t.id}">Uygula</button>
          <button type="button" class="btn btn-ghost btn-sm" data-class-tremove="${t.id}">Kaldır</button>
        </td>
      </tr>`,
          )
          .join("")
      : '<tr><td colspan="5" class="empty-cell">Bu sınıfta öğretmen yok.</td></tr>';
  } catch (err) {
    classDetailTeachers = [];
    tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">${escapeHtml(err.message || "Öğretmenler yüklenemedi.")}</td></tr>`;
  }
  void populateClassTeacherPicker();
}

async function populateClassTeacherPicker() {
  const select = $("class-detail-teacher");
  if (!select || !classDetailCurrent) return;
  try {
    const params = new URLSearchParams({
      tenantId: classDetailCurrent.tenantId,
      page: "1",
      pageSize: "100",
    });
    const res = await fetch(`/admin/teachers?${params.toString()}`, {
      headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
    });
    const body = await parseResponse(res);
    const activeIds = new Set(
      classDetailTeachers.filter((t) => t.status === "ACTIVE").map((t) => t.teacherId),
    );
    const options = body.items
      .filter((t) => !activeIds.has(t.userId))
      .map(
        (t) =>
          `<option value="${t.userId}">${escapeHtml(t.displayName)}${t.email ? ` (${escapeHtml(t.email)})` : ""}</option>`,
      )
      .join("");
    select.innerHTML = options
      ? `<option value="">Öğretmen seçin…</option>${options}`
      : `<option value="">Uygun öğretmen yok</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Öğretmenler yüklenemedi</option>`;
  }
}

async function addClassStudent() {
  const profileId = $("class-detail-student")?.value;
  if (!profileId || !classDetailCurrent) {
    showClassError("Lütfen bir öğrenci seçin.");
    return;
  }
  try {
    const res = await classSubApi(`/students/${encodeURIComponent(profileId)}/enrollments`, {
      method: "POST",
      body: JSON.stringify({ classId: classDetailCurrent.id }),
    });
    await parseResponse(res);
    await openClassDetail(classDetailCurrent.id);
  } catch (err) {
    showClassError(err.message || "Öğrenci kaydı eklenemedi.");
  }
}

async function removeClassStudent(enrollmentId) {
  const student = classDetailStudents.find((s) => s.id === enrollmentId);
  const label = student ? student.displayName : enrollmentId;
  if (
    !window.confirm(
      `"${label}" öğrencisinin bu sınıftaki kaydını kaldırmak istediğinize emin misiniz?`,
    )
  )
    return;
  try {
    const res = await classSubApi(`/enrollments/${encodeURIComponent(enrollmentId)}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "LEFT" }),
    });
    await parseResponse(res);
    await openClassDetail(classDetailCurrent.id);
  } catch (err) {
    showClassError(err.message || "Öğrenci kaydı kaldırılamadı.");
  }
}

async function addClassTeacher() {
  const teacherId = $("class-detail-teacher")?.value;
  if (!teacherId || !classDetailCurrent) {
    showClassError("Lütfen bir öğretmen seçin.");
    return;
  }
  const subject = $("class-detail-subject").value.trim();
  const payload = { teacherId };
  if (subject) payload.subject = subject;
  try {
    const res = await classApi(`/${encodeURIComponent(classDetailCurrent.id)}/teachers`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    await parseResponse(res);
    await openClassDetail(classDetailCurrent.id);
  } catch (err) {
    showClassError(err.message || "Öğretmen atanamadı.");
  }
}

async function updateClassTeacher(assignmentId) {
  const statusSelect = document.querySelector(`[data-class-tstatus="${assignmentId}"]`);
  if (!statusSelect) return;
  try {
    const res = await classSubApi(
      `/teacher-class-assignments/${encodeURIComponent(assignmentId)}`,
      { method: "PATCH", body: JSON.stringify({ status: statusSelect.value }) },
    );
    await parseResponse(res);
    await openClassDetail(classDetailCurrent.id);
  } catch (err) {
    showClassError(err.message || "Sınıf ataması güncellenemedi.");
  }
}

async function removeClassTeacher(assignmentId) {
  const teacher = classDetailTeachers.find((t) => t.id === assignmentId);
  const label = teacher ? teacher.displayName : assignmentId;
  if (!window.confirm(`"${label}" öğretmenini bu sınıftan kaldırmak istediğinize emin misiniz?`))
    return;
  try {
    const res = await classSubApi(
      `/teacher-class-assignments/${encodeURIComponent(assignmentId)}`,
      { method: "DELETE" },
    );
    await parseResponse(res);
    await openClassDetail(classDetailCurrent.id);
  } catch (err) {
    showClassError(err.message || "Öğretmen kaldırılamadı.");
  }
}

async function applyClassStatus(classId) {
  const status = $("class-detail-status")?.value;
  if (!status || !classDetailCurrent) return;
  if (status === classDetailCurrent.status) return;
  try {
    const res = await classApi(`/${encodeURIComponent(classId)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
    await parseResponse(res);
    await openClassDetail(classId);
    await loadClasses();
  } catch (err) {
    showClassError(err.message || "Sınıf durumu güncellenemedi.");
  }
}

async function deleteClass(classId) {
  if (!window.confirm("Bu sınıfı silmek istediğinize emin misiniz?")) return;

  try {
    const res = await classApi(`/${encodeURIComponent(classId)}`, { method: "DELETE" });
    await parseResponse(res);
    classPage = 1;
    await loadClasses();
  } catch (err) {
    showClassError(err.message || "Sınıf silinemedi.");
  }
}

function setupClassEvents() {
  $("class-list-body").addEventListener("click", (event) => {
    const detailBtn = event.target.closest("[data-class-detail-id]");
    const editBtn = event.target.closest("[data-class-edit-id]");
    const deleteBtn = event.target.closest("[data-class-delete-id]");

    if (detailBtn) {
      void openClassDetail(detailBtn.dataset.classDetailId);
    } else if (editBtn) {
      const cls = classData.find((c) => c.id === editBtn.dataset.classEditId);
      if (cls) openClassForm("edit", cls);
    } else if (deleteBtn) {
      void deleteClass(deleteBtn.dataset.classDeleteId);
    }
  });

  $("class-search").addEventListener("input", () => {
    classPage = 1;
    void loadClasses();
  });
  $("class-tenant-filter").addEventListener("change", (event) => {
    classPage = 1;
    void populateClassYearFilter(event.target.value);
    void loadClasses();
  });
  $("class-year-filter").addEventListener("change", () => {
    classPage = 1;
    void loadClasses();
  });
  $("class-status-filter").addEventListener("change", () => {
    classPage = 1;
    void loadClasses();
  });
  $("class-prev-btn").addEventListener("click", () => {
    if (classPage > 1) {
      classPage -= 1;
      void loadClasses();
    }
  });
  $("class-next-btn").addEventListener("click", () => {
    classPage += 1;
    void loadClasses();
  });

  $("class-create-btn").addEventListener("click", () => openClassForm("create"));
  $("class-form").addEventListener("submit", submitClassForm);
  $("class-form-close").addEventListener("click", closeClassForm);
  $("class-form-cancel").addEventListener("click", closeClassForm);

  // Kurum seçilince şube + akademik yıl yüklenir; bireysel kurum uyarısı gösterilir.
  $("class-form-tenant").addEventListener("change", (event) => {
    const tenantId = event.target.value;
    const opt = event.target.selectedOptions[0];
    const isIndividual = opt?.dataset?.type === "INDIVIDUAL";
    $("class-form-individual-hint").classList.toggle("hidden", !isIndividual);
    if (isIndividual) {
      $("class-form-branch").innerHTML = `<option value="">Bireysel kurumda şube yok</option>`;
      $("class-form-branch").disabled = true;
      $("class-form-year").innerHTML =
        `<option value="">Bireysel kurumda akademik yıl yok</option>`;
      $("class-form-year").disabled = true;
    } else {
      void populateClassFormBranches(tenantId);
      void populateClassFormYears(tenantId);
    }
  });

  $("class-detail-close").addEventListener("click", () => {
    $("class-detail-modal").classList.add("hidden");
  });
  $("class-detail-edit").addEventListener("click", () => {
    if (!classDetailCurrent) return;
    $("class-detail-modal").classList.add("hidden");
    openClassForm("edit", classDetailCurrent);
  });
  $("class-detail-delete").addEventListener("click", () => {
    if (!classDetailCurrent) return;
    $("class-detail-modal").classList.add("hidden");
    void deleteClass(classDetailCurrent.id);
  });

  // Detay içi olaylar: öğrenci/öğretmen ekleme-kaldırma, durum uygulama.
  $("class-detail-body").addEventListener("click", (event) => {
    const studentAdd = event.target.closest("[data-class-student-add]");
    const studentRemove = event.target.closest("[data-class-student-remove]");
    const teacherAdd = event.target.closest("[data-class-teacher-add]");
    const teacherUpdate = event.target.closest("[data-class-tupdate]");
    const teacherRemove = event.target.closest("[data-class-tremove]");
    const statusApply = event.target.closest("[data-class-status-apply]");

    if (studentAdd) {
      void addClassStudent();
    } else if (studentRemove) {
      void removeClassStudent(studentRemove.dataset.classStudentRemove);
    } else if (teacherAdd) {
      void addClassTeacher();
    } else if (teacherUpdate) {
      void updateClassTeacher(teacherUpdate.dataset.classTupdate);
    } else if (teacherRemove) {
      void removeClassTeacher(teacherRemove.dataset.classTremove);
    } else if (statusApply) {
      void applyClassStatus(classDetailCurrent?.id);
    }
  });
}

// ---------- İçerik Yönetimi ----------

const CONTENT_TYPE_LABELS = {
  PASSAGE: "Okuma Parçası",
  STORY: "Hikâye",
  POEM: "Şiir",
  ARTICLE: "Makale",
  DIALOGUE: "Diyalog",
};

const CONTENT_STATUS_LABELS = {
  DRAFT: "Taslak",
  REVIEW: "İncelemede",
  APPROVED: "Onaylandı",
  PUBLISHED: "Yayında",
  RETIRED: "Emekli",
  ARCHIVED: "Arşivlenmiş",
};

const VERSION_STATUS_LABELS = {
  DRAFT: "Taslak",
  REVIEW: "İncelemede",
  APPROVED: "Onaylandı",
  PUBLISHED: "Yayında",
  RETIRED: "Emekli",
  ARCHIVED: "Arşivlenmiş",
};

const SKILL_CATEGORY_LABELS = {
  MAIN_IDEA: "Ana Fikir",
  DETAIL: "Ayrıntı",
  INFERENCE: "Çıkarım",
  VOCABULARY: "Kelime Bilgisi",
  FACTUAL: "Gerçek Bilgi",
  COMPREHENSION: "Anlama",
};

const SCOPE_LABELS = {
  GLOBAL: "Global",
  TENANT: "Kurum",
};

let contentPage = 1;
const CONTENT_PAGE_SIZE = 10;
let contentTotal = 0;
let contentData = [];
let contentFormMode = "create";
let contentEditingId = null;
let contentDetailCurrent = null;
let contentDetailVersions = [];
let contentDetailSkills = [];
let contentDetailAudit = [];
let contentAuthoringCurrent = null;
let contentAuthoringVersions = [];
let contentAuthoringQuestions = [];
let contentAuthoringAudit = [];
let contentAuthoringVersion = null;
let contentAuthoringQuestionDetails = [];
let contentAuthoringReadinessReady = false;
let contentAuthoringDirty = false;
let questionAuthoringContext = null;
let contentAuthoringReturnAfterVersion = false;
let currentUserId = null;
let currentPlatformRole = null;
let isOrganizationUser = false;
let isOrganizationAdminUser = false;
let isBranchManagerUser = false;
let isStudentUser = false;
let isParentUser = false;
let isLearnerShellUser = false;

const QUESTION_TYPE_LABELS = {
  MULTIPLE_CHOICE: "Çoktan Seçmeli",
  TRUE_FALSE: "Doğru / Yanlış",
  OPEN_ENDED: "Açık Uçlu",
  MATCHING: "Eşleştirme",
  FILL_BLANK: "Boşluk Doldurma",
};

const QUESTION_STATUS_LABELS = {
  DRAFT: "Taslak",
  REVIEW: "İncelemede",
  APPROVED: "Onaylandı",
  PUBLISHED: "Yayında",
  RETIRED: "Emekli",
  ARCHIVED: "Arşivlenmiş",
};

let questionPage = 1;
let questionPageSize = 10;
let questionTotal = 0;
let questionData = [];
let currentQuestionId = null;
let currentQuestionType = null;
let currentQuestionContentId = null;
let currentVersionId = null;
let questionVersionData = [];
let questionAuditData = [];
let questionFormMode = "createQuestion";
let editingVersionId = null;
let editingQuestionId = null;
let templatePage = 1;
let templatePageSize = 10;
let templateTotal = 0;
let templateData = [];
let currentTemplateId = null;
let templateVersionData = [];
let currentTemplateVersionId = null;
let exerciseSession = null;
let exerciseQuestions = [];
let questionMediaData = [];
let questionVersionMediaData = [];
let currentExerciseQuestionIndex = 0;
let exerciseAttempts = new Map();
let exerciseQuestionTelemetry = new Map();
let exerciseRetryingQuestionVersionId = null;
let exerciseAwaitingNext = false;
let exerciseBusy = false;
let exerciseLoading = false;
let exercisePageLoadRevision = 0;
let pendingExercisePageLoad = null;
let exerciseGamification = null;
let exerciseGamificationRequest = 0;
let exerciseRequest = null;
let exerciseRequestedSessionId = null;
let exerciseScope = null;
let exerciseQuestionRenderToken = 0;
let activeFastReadingMeasurement = null;
let fastReadingTimerTicker = null;
let fastReadingMeasurementEventsBound = false;
let exerciseReviewMode = false;
let dailyTrainingSessionId = null;
let dailyTrainingSummary = null;
let trainingActivities = [];
let trainingActivityLoading = false;
let trainingActivitiesState = "idle";
let trainingActivitiesStateMessage = "";
let activeTrainingActivityId = null;
let exerciseMode = null;
let activeLearningStepNode = null;
let learningPathFocusedLessonRevision = 0;
let activeLearningStepVisualPosition = null;
let activeLearningStepNavigation = null;
let activeLearningStepNavigationFromStepId = null;
let learningPathEntryMode = false;
let learningPathViewMode = "map";

let skillPage = 1;
const SKILL_PAGE_SIZE = 50;
let skillTotal = 0;
let skillData = [];
let skillFormMode = "create";
let skillEditingId = null;

let levelPage = 1;
const LEVEL_PAGE_SIZE = 50;
let levelTotal = 0;
let levelData = [];
let levelFormMode = "create";
let levelEditingId = null;

function contentApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = {
    ...authHeaders(accessToken, tenantId),
    ...(method !== "GET" ? csrfHeaders() : {}),
    ...(options.headers ?? {}),
  };
  if (method === "DELETE") {
    delete headers["content-type"];
  }
  return fetch(`/admin${path}`, { ...options, method, headers });
}

function showContentError(message) {
  const el = $("content-error");
  el.textContent = message;
  el.classList.remove("hidden");
}

function hideContentError() {
  $("content-error").classList.add("hidden");
}

function contentStatusBadge(status) {
  const cls = {
    DRAFT: "badge badge-neutral",
    REVIEW: "badge badge-info",
    APPROVED: "badge badge-info",
    PUBLISHED: "badge badge-success",
    RETIRED: "badge badge-warning",
    ARCHIVED: "badge badge-warning",
  }[status];
  return `<span class="${cls ?? "badge"}">${CONTENT_STATUS_LABELS[status] ?? status}</span>`;
}

function hasContentRole(...roles) {
  return currentPlatformRole !== null && roles.includes(currentPlatformRole);
}

function canAuthorContent() {
  return hasContentRole("SUPER_ADMIN", "CONTENT_EDITOR");
}

function canReviewContent() {
  return hasContentRole("SUPER_ADMIN", "CONTENT_REVIEWER");
}

function versionStatusBadge(status) {
  const cls = {
    DRAFT: "badge badge-neutral",
    REVIEW: "badge badge-info",
    APPROVED: "badge badge-info",
    PUBLISHED: "badge badge-success",
    RETIRED: "badge badge-warning",
    ARCHIVED: "badge badge-warning",
  }[status];
  return `<span class="${cls ?? "badge"}">${VERSION_STATUS_LABELS[status] ?? status}</span>`;
}

function scopeBadge(tenantId) {
  const isGlobal = tenantId == null;
  const cls = isGlobal ? "badge scope-badge-global" : "badge scope-badge-tenant";
  const label = isGlobal ? SCOPE_LABELS.GLOBAL : SCOPE_LABELS.TENANT;
  return `<span class="${cls}">${label}</span>`;
}

function contentTypeLabel(type) {
  return CONTENT_TYPE_LABELS[type] ?? type;
}

function skillCategoryLabel(category) {
  return SKILL_CATEGORY_LABELS[category] ?? category;
}

function difficultyLabel(value) {
  if (value == null) return "—";
  return `%${Math.round(Number(value) * 100)}`;
}

async function populateContentFilters() {
  const tenantSelect = $("content-tenant-filter");
  const skillSelect = $("content-skill-filter");
  const authorSelect = $("content-author-filter");
  const typeSelect = $("content-type-filter");

  try {
    const res = await fetch("/admin/tenants?page=1&pageSize=100", {
      headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
    });
    const body = await parseResponse(res);
    const options = body.items
      .map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`)
      .join("");
    tenantSelect.innerHTML = options
      ? `<option value="">Tüm kurumlar</option>${options}`
      : `<option value="">Kurum bulunamadı</option>`;
  } catch (_e) {
    void _e;
    tenantSelect.innerHTML = `<option value="">Kurumlar yüklenemedi</option>`;
  }

  try {
    const res = await contentApi("/skills?page=1&pageSize=100");
    const body = await parseResponse(res);
    const options = body.items
      .map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`)
      .join("");
    skillSelect.innerHTML = options
      ? `<option value="">Tüm beceriler</option>${options}`
      : `<option value="">Beceri bulunamadı</option>`;
  } catch (_e) {
    void _e;
    skillSelect.innerHTML = `<option value="">Beceriler yüklenemedi</option>`;
  }

  try {
    const res = await contentApi("/contents/authors");
    const body = await parseResponse(res);
    const options = body
      .map(
        (user) => `<option value="${user.id}">${escapeHtml(user.displayName || user.id)}</option>`,
      )
      .join("");
    authorSelect.innerHTML = options
      ? `<option value="">Tüm oluşturanlar</option>${options}`
      : `<option value="">Oluşturan bulunamadı</option>`;
  } catch (_e) {
    void _e;
    authorSelect.innerHTML = `<option value="">Oluşturanlar yüklenemedi</option>`;
  }

  const typeOptions = Object.entries(CONTENT_TYPE_LABELS)
    .map(([value, label]) => `<option value="${value}">${label}</option>`)
    .join("");
  typeSelect.innerHTML = `<option value="">Tüm türler</option>${typeOptions}`;
}

async function loadContents() {
  hideContentError();
  const tbody = $("content-list-body");
  tbody.innerHTML = '<tr><td colspan="11" class="empty-cell">Yükleniyor…</td></tr>';

  const search = $("content-search").value.trim();
  const scope = $("content-scope-filter").value;
  const tenantId = $("content-tenant-filter").value;
  const type = $("content-type-filter").value;
  const status = $("content-status-filter").value;
  const skillId = $("content-skill-filter").value;
  const authorId = $("content-author-filter").value;
  const sort = $("content-sort").value;
  const sortDirection = $("content-sort-direction").value;

  const params = new URLSearchParams({
    page: contentPage,
    pageSize: CONTENT_PAGE_SIZE,
  });
  if (search) params.set("search", search);
  if (scope) params.set("scope", scope);
  if (tenantId && scope !== "GLOBAL") params.set("tenantId", tenantId);
  if (type) params.set("type", type);
  if (status) params.set("status", status);
  if (skillId) params.set("skillId", skillId);
  if (authorId) params.set("authorId", authorId);
  if (sort) params.set("sort", sort);
  if (sortDirection) params.set("sortDirection", sortDirection);

  try {
    const res = await contentApi(`/contents?${params.toString()}`);
    const body = await parseResponse(res);
    contentData = body.items;
    contentTotal = body.total;
    renderContentList();
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="11" class="empty-cell">—</td></tr>';
    showContentError(err.message || "İçerikler yüklenemedi.");
  }
}

function renderContentList() {
  const tbody = $("content-list-body");

  if (contentData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="11" class="empty-cell">İçerik bulunamadı.</td></tr>';
  } else {
    tbody.innerHTML = contentData
      .map(
        (c) => `
      <tr>
        <td>
          <button type="button" class="link-btn" data-content-detail-id="${c.id}">
            ${escapeHtml(c.title)}
          </button>
        </td>
        <td>${scopeBadge(c.tenantId)}</td>
        <td>${escapeHtml(contentTypeLabel(c.type))}</td>
        <td>${c.skillNames?.length ? c.skillNames.map(escapeHtml).join("<br>") : "—"}</td>
        <td class="numeric">${c.currentVersionNumber ?? "—"}</td>
        <td>${contentStatusBadge(c.status)}</td>
        <td>${c.createdByName ? escapeHtml(c.createdByName) : "—"}</td>
        <td>${formatContentDate(c.updatedAt)}</td>
        <td>${formatContentDate(c.publishedAt)}</td>
        <td>${formatContentAudit(c.lastAction)}</td>
        <td class="text-right">
          ${canAuthorContent() ? `<button type="button" class="btn btn-primary btn-sm" data-content-authoring-id="${c.id}">İçerik Üretimi</button>` : ""}
          ${c.status === "DRAFT" && canAuthorContent() ? `<button type="button" class="btn btn-ghost btn-sm" data-content-edit-id="${c.id}">Düzenle</button>` : ""}
          ${canAuthorContent() || canReviewContent() ? `<button type="button" class="btn btn-ghost btn-sm" data-content-delete-id="${c.id}">Sil</button>` : ""}
        </td>
      </tr>`,
      )
      .join("");
  }

  const totalPages = Math.max(1, Math.ceil(contentTotal / CONTENT_PAGE_SIZE));
  $("content-page-info").textContent =
    `${contentTotal} içerik · sayfa ${contentPage}/${totalPages}`;
  $("content-prev-btn").disabled = contentPage <= 1;
  $("content-next-btn").disabled = contentPage >= totalPages;
}

function formatContentDate(value) {
  return value ? new Date(value).toLocaleDateString("tr-TR") : "—";
}

function formatContentAudit(action) {
  if (!action) return "—";
  const transition =
    action.fromStatus && action.toStatus
      ? `${action.fromStatus} → ${action.toStatus}`
      : action.toStatus || "";
  const actor = action.actorName ? ` · ${escapeHtml(action.actorName)}` : "";
  return `<span title="${formatContentDate(action.createdAt)}">${escapeHtml(action.action)}${transition ? ` (${escapeHtml(transition)})` : ""}${actor}</span>`;
}

// ---------- Soru Bankası ----------
function questionTypeLabel(type) {
  return QUESTION_TYPE_LABELS[type] ?? type;
}
function questionStatusBadge(status) {
  const cls = {
    DRAFT: "badge badge-neutral",
    REVIEW: "badge badge-info",
    APPROVED: "badge badge-info",
    PUBLISHED: "badge badge-success",
    RETIRED: "badge badge-warning",
    ARCHIVED: "badge badge-warning",
  }[status];
  return `<span class="${cls ?? "badge"}">${QUESTION_STATUS_LABELS[status] ?? status}</span>`;
}
function questionApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = {
    ...authHeaders(accessToken, tenantId),
    ...(method !== "GET" ? csrfHeaders() : {}),
    ...(options.headers ?? {}),
  };
  if (options.method === "DELETE") delete headers["content-type"];
  return fetch(`/admin${path}`, { ...options, headers });
}
function showQuestionError(message) {
  const el = $("question-error");
  el.textContent = message;
  el.classList.remove("hidden");
}
function hideQuestionError() {
  $("question-error").classList.add("hidden");
}
async function populateQuestionFilters() {
  const contentSelect = $("question-content-filter");
  const skillSelect = $("question-skill-filter");
  const authorSelect = $("question-author-filter");
  $("question-create-btn").classList.toggle("hidden", !canAuthorContent());
  try {
    const res = await contentApi("/contents?page=1&pageSize=100");
    const body = await parseResponse(res);
    const options = body.items
      .map((c) => `<option value="${c.id}">${escapeHtml(c.title)}</option>`)
      .join("");
    contentSelect.innerHTML = options
      ? `<option value="">Tüm içerikler</option>${options}`
      : `<option value="">İçerik bulunamadı</option>`;
  } catch (_e) {
    void _e;
    contentSelect.innerHTML = `<option value="">İçerikler yüklenemedi</option>`;
  }
  try {
    const res = await questionApi("/skills?page=1&pageSize=100");
    const body = await parseResponse(res);
    const options = body.items
      .map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`)
      .join("");
    skillSelect.innerHTML = options
      ? `<option value="">Tüm beceriler</option>${options}`
      : `<option value="">Beceri bulunamadı</option>`;
  } catch (_e) {
    void _e;
    skillSelect.innerHTML = `<option value="">Beceriler yüklenemedi</option>`;
  }
  try {
    const res = await questionApi("/questions/authors");
    const body = await parseResponse(res);
    const options = body
      .map((author) => `<option value="${author.id}">${escapeHtml(author.displayName)}</option>`)
      .join("");
    authorSelect.innerHTML = options
      ? `<option value="">Tüm yazarlar</option>${options}`
      : `<option value="">Yazar bulunamadı</option>`;
  } catch (_e) {
    void _e;
    authorSelect.innerHTML = `<option value="">Yazarlar yüklenemedi</option>`;
  }
}
async function loadQuestions() {
  hideQuestionError();
  const tbody = $("question-list-body");
  tbody.innerHTML = '<tr><td colspan="11" class="empty-cell">Yükleniyor…</td></tr>';
  const search = $("question-search").value.trim();
  const contentId = $("question-content-filter").value;
  const type = $("question-type-filter").value;
  const skillId = $("question-skill-filter").value;
  const status = $("question-status-filter").value;
  const difficulty = $("question-difficulty-filter").value;
  const authorId = $("question-author-filter").value;
  const pageSize = Number($("question-page-size").value) || 10;
  questionPageSize = pageSize;
  const params = new URLSearchParams({ page: String(questionPage), pageSize: String(pageSize) });
  if (search) params.set("search", search);
  if (contentId) params.set("contentId", contentId);
  if (type) params.set("type", type);
  if (skillId) params.set("skillId", skillId);
  if (status) params.set("status", status);
  if (authorId) params.set("authorId", authorId);
  if (difficulty === "easy") {
    params.set("difficultyMin", "0");
    params.set("difficultyMax", "0.33");
  } else if (difficulty === "medium") {
    params.set("difficultyMin", "0.34");
    params.set("difficultyMax", "0.66");
  } else if (difficulty === "hard") {
    params.set("difficultyMin", "0.67");
    params.set("difficultyMax", "1");
  }
  params.set("sort", "updatedAt");
  params.set("sortDirection", "desc");
  try {
    const res = await questionApi(`/questions?${params.toString()}`);
    const body = await parseResponse(res);
    questionData = body.items;
    questionTotal = body.total;
    renderQuestionList();
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="11" class="empty-cell">Sorular yüklenemedi.</td></tr>';
    showQuestionError(err.message || "Sorular yüklenirken bir hata oluştu.");
  }
}
function renderQuestionList() {
  const tbody = $("question-list-body");
  if (questionData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="11" class="empty-cell">Henüz soru bulunmuyor.</td></tr>';
  } else {
    tbody.innerHTML = questionData
      .map(
        (q) => `
      <tr>
        <td>
          <button type="button" class="link-btn" data-question-detail-id="${q.id}">${escapeHtml((q.currentVersion?.prompt ?? q.id).slice(0, 60))}</button>
          <div class="muted mono">${escapeHtml(q.id)}</div>
        </td>
        <td>${escapeHtml(q.contentTitle ?? q.contentId ?? "—")}<div class="muted">${q.currentVersion?.contentVersion ? `v${q.currentVersion.contentVersion.version} · ${escapeHtml(q.currentVersion.contentVersion.title)}` : "İçerik sürümü yok"}</div></td>
        <td>${escapeHtml(q.skill?.name ?? "—")}</td>
        <td>${escapeHtml(questionTypeLabel(q.type))}</td>
        <td class="numeric">${q.currentVersion?.difficulty != null ? difficultyLabel(q.currentVersion.difficulty) : "—"}</td>
        <td>${questionStatusBadge(q.status)}</td>
        <td class="numeric">${q.currentVersion?.version ?? q.versionCount ?? "—"}</td>
        <td>${escapeHtml(q.createdByName ?? "—")}</td>
        <td>${escapeHtml(formatDateTime(q.updatedAt))}</td>
        <td>${escapeHtml(formatDateTime(q.publishedAt))}</td>
        <td class="text-right"><button type="button" class="btn btn-ghost btn-sm" data-question-detail-id="${q.id}">Detay</button></td>
      </tr>`,
      )
      .join("");
  }
  const totalPages = Math.max(1, Math.ceil(questionTotal / questionPageSize));
  $("question-page-info").textContent =
    `Toplam ${questionTotal} soru · Sayfa ${questionPage}/${totalPages}`;
  $("question-prev-btn").disabled = questionPage <= 1;
  $("question-next-btn").disabled = questionPage >= totalPages;
}
async function openQuestionDetail(id) {
  currentQuestionId = id;
  const modal = $("question-detail-modal");
  const body = $("question-detail-body");
  const title = $("question-detail-title");
  body.innerHTML = '<p class="muted">Yükleniyor…</p>';
  title.textContent = "Soru detayı";
  $("question-version-list").innerHTML = "Yükleniyor…";
  $("question-version-error").classList.add("hidden");
  modal.classList.remove("hidden");
  try {
    const res = await questionApi(`/questions/${id}`);
    const data = await parseResponse(res);
    const q = data;
    currentQuestionType = q.type;
    currentQuestionContentId = q.contentId;
    const current = q.currentVersion ?? (q.versions && q.versions[0]) ?? null;
    let currentDetail = null;
    if (current) {
      try {
        currentDetail = await parseResponse(await questionApi(`/questions/versions/${current.id}`));
      } catch (_e) {
        void _e;
      }
    }
    title.textContent = (q.prompt ?? "Soru detayı").slice(0, 80);
    body.innerHTML = `
      <div class="detail-grid">
        <div class="info-item"><dt>Soru</dt><dd>${escapeHtml(q.prompt ?? current?.prompt ?? "—")}</dd></div>
        <div class="info-item"><dt>Tür</dt><dd>${escapeHtml(questionTypeLabel(q.type))}</dd></div>
        <div class="info-item"><dt>İçerik</dt><dd>${escapeHtml(q.contentTitle ?? q.contentId ?? "—")}</dd></div>
        <div class="info-item"><dt>ContentVersion</dt><dd>${current?.contentVersion ? `v${current.contentVersion.version} · ${escapeHtml(current.contentVersion.title)}` : "—"}</dd></div>
        <div class="info-item"><dt>Beceri</dt><dd>${escapeHtml(q.skill?.name ?? "—")}</dd></div>
        <div class="info-item"><dt>Zorluk</dt><dd>${current?.difficulty != null ? escapeHtml(difficultyLabel(current.difficulty)) : q.contentDifficulty != null ? escapeHtml(difficultyLabel(q.contentDifficulty)) : "—"}</dd></div>
        <div class="info-item"><dt>Durum</dt><dd>${questionStatusBadge(q.status)}</dd></div>
        <div class="info-item"><dt>Sürüm</dt><dd>${current ? `v${current.version} · ${QUESTION_STATUS_LABELS[current.status] ?? current.status}` : "—"}</dd></div>
        <div class="info-item"><dt>Oluşturan</dt><dd>${escapeHtml(q.createdByName ?? "—")}</dd></div>
        <div class="info-item"><dt>Güncellenme</dt><dd>${escapeHtml(formatDateTime(q.updatedAt))}</dd></div>
        <div class="info-item"><dt>Yayınlanma</dt><dd>${escapeHtml(formatDateTime(q.publishedAt))}</dd></div>
        ${current?.reviewedByName ? `<div class="info-item"><dt>İnceleyen</dt><dd>${escapeHtml(current.reviewedByName)} · ${escapeHtml(formatDateTime(current.reviewedAt))}</dd></div>` : ""}
        ${current?.approvedByName ? `<div class="info-item"><dt>Onaylayan</dt><dd>${escapeHtml(current.approvedByName)} · ${escapeHtml(formatDateTime(current.approvedAt))}</dd></div>` : ""}
        ${current?.prompt ? `<div class="info-item"><dt>Mevcut sürüm soru metni</dt><dd>${escapeHtml(current.prompt)}</dd></div>` : ""}
        ${currentDetail ? `<div class="info-item detail-wide"><dt>Seçenekler</dt><dd>${renderQuestionOptions(currentDetail)}</dd></div><div class="info-item"><dt>Doğru cevap</dt><dd>${escapeHtml(formatQuestionCorrectAnswer(currentDetail.correctAnswer))}</dd></div><div class="info-item"><dt>Açıklama</dt><dd>${escapeHtml(currentDetail.explanation ?? "—")}</dd></div><div class="info-item"><dt>İpucu</dt><dd>${escapeHtml(currentDetail.hint ?? "—")}</dd></div>` : ""}
      </div>
      ${current?.status === "PUBLISHED" ? '<p class="field-hint muted">Yayınlanmış sürüm değiştirilemez. Değişiklik için yeni bir taslak sürüm oluşturun.</p>' : ""}`;
    $("question-new-version-btn").disabled =
      q.status === "RETIRED" ||
      !canAuthorContent() ||
      (currentPlatformRole !== "SUPER_ADMIN" && q.createdById !== currentUserId);
    void loadQuestionVersions(id);
    void loadQuestionAudit(id);
    if (current) {
      currentVersionId = current.id;
      void loadQuestionMedia(current.id);
    } else {
      currentVersionId = null;
      $("question-media-list").innerHTML = '<p class="muted">Sürüm bulunamadı.</p>';
    }
  } catch (err) {
    body.innerHTML = `<p class="error">${escapeHtml(err.message || "Soru detayı yüklenemedi.")}</p>`;
    $("question-version-list").innerHTML = '<p class="error">Sürümler yüklenemedi.</p>';
  }
}
function renderQuestionOptions(version) {
  const options = Array.isArray(version?.options) ? version.options : [];
  if (options.length === 0) return "—";
  const correctIds = new Set(version?.correctAnswer?.correctOptionIds ?? []);
  return `<ul class="question-option-list">${options
    .map(
      (option) =>
        `<li>${escapeHtml(option.text ?? option.id)}${correctIds.has(option.id) ? ' <span class="badge badge-success">Doğru</span>' : ""}</li>`,
    )
    .join("")}</ul>`;
}
function formatQuestionCorrectAnswer(answer) {
  if (!answer || typeof answer !== "object") return "—";
  if (answer.type === "MULTIPLE_CHOICE") return (answer.correctOptionIds ?? []).join(", ");
  if (answer.type === "TRUE_FALSE") return answer.answer ? "Doğru" : "Yanlış";
  return "Tanımlı";
}
function closeQuestionDetail() {
  $("question-detail-modal").classList.add("hidden");
}
async function loadQuestionVersions(questionId) {
  const listEl = $("question-version-list");
  const errEl = $("question-version-error");
  errEl.classList.add("hidden");
  listEl.innerHTML = "Yükleniyor…";
  try {
    const res = await questionApi(`/questions/${questionId}/versions`);
    const data = await parseResponse(res);
    questionVersionData = Array.isArray(data) ? data : (data.items ?? data.versions ?? []);
    renderQuestionVersionList();
  } catch (err) {
    listEl.innerHTML = '<p class="error">Sürümler yüklenemedi.</p>';
    errEl.textContent = err.message || "Sürümler yüklenemedi.";
    errEl.classList.remove("hidden");
  }
}
async function loadQuestionAudit(questionId) {
  const listEl = $("question-audit-list");
  if (!listEl) return;
  listEl.innerHTML = "Yükleniyor…";
  try {
    const res = await questionApi(`/questions/${questionId}/audit`);
    questionAuditData = await parseResponse(res);
    renderQuestionAudit();
  } catch (err) {
    listEl.innerHTML = `<p class="error">${escapeHtml(err.message || "Denetim geçmişi yüklenemedi.")}</p>`;
  }
}
function renderQuestionAudit() {
  const listEl = $("question-audit-list");
  if (!listEl) return;
  if (!Array.isArray(questionAuditData) || questionAuditData.length === 0) {
    listEl.innerHTML = '<p class="muted">Henüz denetim kaydı bulunmuyor.</p>';
    return;
  }
  listEl.innerHTML = questionAuditData
    .map(
      (entry) => `
        <div class="question-audit-row">
          <div><strong>${escapeHtml(entry.action ?? "İşlem")}</strong> · v${escapeHtml(String(entry.version ?? "—"))}</div>
          <div class="muted">${escapeHtml(entry.fromStatus ?? "—")} → ${escapeHtml(entry.toStatus ?? "—")} · ${escapeHtml(entry.actorName ?? "Bilinmeyen aktör")} · ${escapeHtml(formatDateTime(entry.createdAt))}</div>
        </div>`,
    )
    .join("");
}
function formatDateTime(value) {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleString("tr-TR");
  } catch (_e) {
    void _e;
    return String(value);
  }
}
function questionVersionActions(v) {
  const canEdit =
    canAuthorContent() &&
    (currentPlatformRole === "SUPER_ADMIN" || v.createdById === currentUserId);
  const canReview = canReviewContent();
  const actions = [
    `<button type="button" class="btn btn-ghost btn-sm" data-qversion-view="${escapeHtml(v.id)}">Detay</button>`,
  ];
  if (v.status === "DRAFT" && canEdit) {
    actions.push(
      `<button type="button" class="btn btn-ghost btn-sm" data-qversion-edit="${escapeHtml(v.id)}">Düzenle</button>`,
      `<button type="button" class="btn btn-ghost btn-sm" data-qversion-review="${escapeHtml(v.id)}">İncelemeye Al</button>`,
    );
  }
  if (v.status === "REVIEW" && canReview) {
    if (v.createdById !== currentUserId) {
      actions.push(
        `<button type="button" class="btn btn-ghost btn-sm" data-qversion-approve="${escapeHtml(v.id)}">Onayla</button>`,
      );
    } else {
      actions.push('<span class="field-hint">Kendi oluşturduğunuz soruyu onaylayamazsınız.</span>');
    }
  }
  if (v.status === "APPROVED" && canReview) {
    actions.push(
      `<button type="button" class="btn btn-primary btn-sm" data-qversion-publish="${escapeHtml(v.id)}">Yayınla</button>`,
    );
  }
  if (v.status === "PUBLISHED" && canReview) {
    actions.push(
      `<button type="button" class="btn btn-ghost btn-sm" data-qversion-retire="${escapeHtml(v.id)}">Emekliye Ayır</button>`,
    );
  }
  return actions.join("");
}
function renderQuestionVersionList() {
  const listEl = $("question-version-list");
  if (!questionVersionData || questionVersionData.length === 0) {
    listEl.innerHTML = '<p class="muted">Henüz sürüm bulunmuyor.</p>';
    return;
  }
  listEl.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Sürüm</th><th>İçerik sürümü</th><th>Durum</th><th>Oluşturan</th><th>Oluşturulma</th><th>Yayınlanma</th><th>İşlemler</th></tr></thead>
        <tbody>
          ${questionVersionData
            .map(
              (v) => `
            <tr>
              <td>v${escapeHtml(String(v.version))}</td>
              <td>${v.contentVersion ? `v${escapeHtml(String(v.contentVersion.version))} · ${escapeHtml(v.contentVersion.title)}` : "—"}</td>
              <td>${versionStatusBadge(v.status)}</td>
              <td>${escapeHtml(v.createdByName ?? "—")}</td>
              <td>${escapeHtml(formatDateTime(v.createdAt))}</td>
              <td>${escapeHtml(formatDateTime(v.publishedAt))}</td>
              <td>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                  ${questionVersionActions(v)}
                </div>
              </td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>`;
}
async function openQuestionVersionDetail(versionId) {
  currentVersionId = versionId;
  const modal = $("question-version-detail-modal");
  const body = $("question-version-detail-body");
  const title = $("question-version-detail-title");
  body.innerHTML = '<p class="muted">Yükleniyor…</p>';
  title.textContent = "Sürüm detayı";
  modal.classList.remove("hidden");
  void loadQuestionVersionMedia(versionId);
  try {
    const res = await questionApi(`/questions/versions/${versionId}`);
    const v = await parseResponse(res);
    title.textContent = `v${v.version} · ${VERSION_STATUS_LABELS[v.status] ?? v.status}`;
    const safeJson = (val) => {
      try {
        return escapeHtml(JSON.stringify(val, null, 2));
      } catch (_e) {
        void _e;
        return escapeHtml(String(val));
      }
    };
    body.innerHTML = `
      <div class="detail-grid">
        <div class="info-item"><dt>Sürüm</dt><dd>v${escapeHtml(String(v.version))}</dd></div>
        <div class="info-item"><dt>Durum</dt><dd>${versionStatusBadge(v.status)}</dd></div>
        <div class="info-item"><dt>Oluşturulma</dt><dd>${escapeHtml(formatDateTime(v.createdAt))}</dd></div>
        <div class="info-item"><dt>Yayınlanma</dt><dd>${escapeHtml(formatDateTime(v.publishedAt))}</dd></div>
        <div class="info-item"><dt>Soru metni</dt><dd>${escapeHtml(v.prompt ?? "—")}</dd></div>
        <div class="info-item"><dt>Soru Tipi</dt><dd>${escapeHtml(v.questionType ?? currentQuestionType ?? "—")}</dd></div>
        <div class="info-item"><dt>Seçenekler</dt><dd><pre style="white-space:pre-wrap; max-height:180px; overflow:auto;">${safeJson(v.options)}</pre></dd></div>
        <div class="info-item"><dt>Doğru Cevap</dt><dd><pre style="white-space:pre-wrap; max-height:180px; overflow:auto;">${safeJson(v.correctAnswer)}</pre></dd></div>
        <div class="info-item"><dt>Açıklama</dt><dd>${escapeHtml(v.explanation ?? "—")}</dd></div>
        <div class="info-item"><dt>İpucu</dt><dd>${escapeHtml(v.hint ?? "—")}</dd></div>
        <div class="info-item"><dt>Zorluk</dt><dd>${v.difficulty != null ? escapeHtml(String(v.difficulty)) : "—"}</dd></div>
        <div class="info-item"><dt>Kısmi Puan</dt><dd>${v.partialCreditEnabled ? "Evet" : "Hayır"}</dd></div>
        <div class="info-item"><dt>Oluşturan</dt><dd>${escapeHtml(v.createdByName ?? "—")}</dd></div>
        ${v.generationMetadata ? `<div class="info-item"><dt>Üretim Metadatası</dt><dd><pre style="white-space:pre-wrap; max-height:120px; overflow:auto;">${safeJson(v.generationMetadata)}</pre></dd></div>` : ""}
      </div>`;
  } catch (err) {
    body.innerHTML = `<p class="error">${escapeHtml(err.message || "Sürüm detayı yüklenemedi.")}</p>`;
  }
}
function closeQuestionVersionDetail() {
  $("question-version-detail-modal").classList.add("hidden");
}
async function handleQuestionVersionReview(versionId) {
  const errEl = $("question-version-error");
  errEl.classList.add("hidden");
  try {
    const res = await questionApi(`/questions/versions/${versionId}/review`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    await parseResponse(res);
    if (currentQuestionId) {
      void loadQuestionVersions(currentQuestionId);
      void loadQuestions();
    }
    showQuestionError("Sürüm incelemeye alındı.");
    setTimeout(hideQuestionError, 3000);
  } catch (err) {
    errEl.textContent = err.message || "İncelemeye alma başarısız.";
    errEl.classList.remove("hidden");
    showQuestionError(err.message || "İncelemeye alma başarısız.");
  }
}
async function handleQuestionVersionApprove(versionId) {
  const errEl = $("question-version-error");
  errEl.classList.add("hidden");
  try {
    const res = await questionApi(`/questions/versions/${versionId}/approve`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    await parseResponse(res);
    if (currentQuestionId) {
      void loadQuestionVersions(currentQuestionId);
      void loadQuestions();
    }
    showQuestionError("Sürüm onaylandı.");
    setTimeout(hideQuestionError, 3000);
  } catch (err) {
    errEl.textContent = err.message || "Onaylama başarısız.";
    errEl.classList.remove("hidden");
  }
}
async function handleQuestionVersionPublish(versionId) {
  const errEl = $("question-version-error");
  errEl.classList.add("hidden");
  try {
    const res = await questionApi(`/questions/versions/${versionId}/publish`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    await parseResponse(res);
    if (currentQuestionId) {
      void loadQuestionVersions(currentQuestionId);
      void loadQuestions();
    }
    showQuestionError("Sürüm yayınlandı.");
    setTimeout(hideQuestionError, 3000);
  } catch (err) {
    errEl.textContent = err.message || "Yayınlama başarısız.";
    errEl.classList.remove("hidden");
    showQuestionError(err.message || "Yayınlama başarısız.");
  }
}
async function handleQuestionVersionRetire(versionId) {
  const errEl = $("question-version-error");
  errEl.classList.add("hidden");
  try {
    const res = await questionApi(`/questions/versions/${versionId}/retire`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    await parseResponse(res);
    if (currentQuestionId) {
      void loadQuestionVersions(currentQuestionId);
      void loadQuestions();
    }
    showQuestionError("Sürüm emekliye ayrıldı.");
    setTimeout(hideQuestionError, 3000);
  } catch (err) {
    errEl.textContent = err.message || "Sürüm emekliye ayrılamadı.";
    errEl.classList.remove("hidden");
  }
}
async function handleQuestionNewVersion() {
  if (!currentQuestionId) return;
  const authoringContext = questionAuthoringContext;
  const errEl = $("question-version-error");
  errEl.classList.add("hidden");
  try {
    const res = await questionApi(`/questions/${currentQuestionId}/versions`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    const createdVersion = await parseResponse(res);
    if (authoringContext) {
      questionAuthoringContext = null;
      closeQuestionDetail();
      await openContentAuthoring(authoringContext.contentId, authoringContext.contentVersionId);
      if (createdVersion?.id) await handleQuestionVersionEdit(createdVersion.id);
      return;
    }
    await loadQuestionVersions(currentQuestionId);
    void loadQuestions();
    if (createdVersion?.id) {
      await handleQuestionVersionEdit(createdVersion.id);
    } else {
      showQuestionError("Yeni sürüm oluşturuldu; ayrıntılar yenilendi.");
      setTimeout(hideQuestionError, 3000);
    }
  } catch (err) {
    errEl.textContent = err.message || "Yeni sürüm oluşturulamadı.";
    errEl.classList.remove("hidden");
  }
}
async function handleQuestionVersionEdit(versionId) {
  try {
    const res = await questionApi(`/questions/versions/${versionId}`);
    const v = await parseResponse(res);
    if (v.status !== "DRAFT") {
      const errEl = $("question-version-error");
      errEl.textContent = "Yalnızca taslak sürüm düzenlenebilir.";
      errEl.classList.remove("hidden");
      return;
    }
    questionFormMode = "editVersion";
    editingVersionId = versionId;
    editingQuestionId = v.questionId ?? currentQuestionId;
    await populateQuestionFormForVersion(v);
    $("question-form-modal").classList.remove("hidden");
  } catch (err) {
    const errEl = $("question-version-error");
    errEl.textContent = err.message || "Sürüm yüklenemedi.";
    errEl.classList.remove("hidden");
  }
}
async function populateQuestionFormForVersion(v) {
  resetQuestionForm();
  const versionGuidance = $("question-form-version-guidance");
  if (versionGuidance) {
    versionGuidance.innerHTML = `<strong>Yeni sürüm taslağı</strong><span>Yayımlanmış sürümler değiştirilemez. Soru metni, cevap, ipucu, açıklama ve kaynak bu taslak sürümde saklanır; eski sürüm ve ona bağlı cevap/puan kayıtları korunur. Beceri etiketi soru kaydına uygulanır.</span>`;
    versionGuidance.classList.remove("hidden");
  }
  await populateQuestionFormSelects(currentQuestionContentId ?? "", v.contentVersionId ?? "");
  const type = currentQuestionType ?? v.questionType ?? $("question-form-type").value;
  $("question-form-type").value = type;
  $("question-form-type").disabled = true;
  $("question-form-content").closest(".field").classList.add("hidden");
  $("question-form-content-version").closest(".field").classList.remove("hidden");
  $("question-form-skill").closest(".field").classList.remove("hidden");
  $("question-form-position").closest(".field").classList.add("hidden");
  $("question-form-title").textContent = `Sürüm Düzenle v${v.version}`;
  $("question-form-prompt").value = v.prompt ?? "";
  $("question-form-explanation").value = v.explanation ?? "";
  $("question-form-hint").value = v.hint ?? "";
  $("question-form-source-reference").value =
    v.sourceReference ?? v.generationMetadata?.sourceReference ?? "";
  $("question-form-difficulty").value = v.difficulty != null ? String(v.difficulty) : "";
  const questionId = v.questionId ?? editingQuestionId ?? currentQuestionId;
  if (questionId) {
    const question = await parseResponse(
      await questionApi(`/questions/${encodeURIComponent(questionId)}`),
    );
    $("question-form-skill").value = question.skillId ?? "";
  }
  const correctAnswer = v.correctAnswer;
  const options = v.options ?? [];
  $("question-form-mc-options").innerHTML = "";
  $("question-form-matching-options").innerHTML = "";
  $("question-form-matching-pairs").innerHTML = "";
  $("question-form-blank-list").innerHTML = "";
  $("question-form-oe-rubric-list").innerHTML = "";
  if (type === "MULTIPLE_CHOICE") {
    const allowMultiple = correctAnswer?.allowMultiple ?? false;
    const partialCredit = correctAnswer?.partialCredit ?? true;
    $("question-form-mc-allow-multiple").checked = allowMultiple;
    $("question-form-mc-partial").checked = partialCredit;
    for (const opt of options) {
      const isCorrect =
        Array.isArray(correctAnswer?.correctOptionIds) &&
        correctAnswer.correctOptionIds.includes(opt.id);
      addMcOption(opt.id, opt.text, isCorrect);
    }
    if (options.length === 0) {
      addMcOption("", "", false);
      addMcOption("", "", false);
    }
  } else if (type === "TRUE_FALSE") {
    const ans = correctAnswer?.answer;
    $("question-form-tf-answer").value = ans === false ? "false" : "true";
  } else if (type === "OPEN_ENDED") {
    $("question-form-oe-expected").value = correctAnswer?.expectedAnswer ?? "";
    $("question-form-oe-variants").value = (correctAnswer?.acceptableVariants ?? []).join(", ");
    $("question-form-oe-case").checked = !!correctAnswer?.caseSensitive;
    const rubric = correctAnswer?.rubric ?? [];
    for (const r of rubric) addOeRubric(r.criteria, r.points);
    if (rubric.length === 0) addOeRubric("", 1);
  } else if (type === "MATCHING") {
    for (const opt of options) addMatchingOption(opt.id, opt.text, opt.matchGroup ?? "left");
    const pairs = correctAnswer?.pairs ?? [];
    $("question-form-matching-pairs").innerHTML = "";
    $("question-form-matching-partial").checked = correctAnswer?.partialCredit ?? true;
    for (const p of pairs) addMatchingPair(p.leftId, p.rightId);
    if (pairs.length === 0) addMatchingPair("", "");
  } else if (type === "FILL_BLANK") {
    const blanks = correctAnswer?.blanks ?? [];
    $("question-form-blank-partial").checked = correctAnswer?.partialCredit ?? true;
    for (const b of blanks) addBlankField(b.blankId, (b.acceptedAnswers ?? []).join(", "));
    const rows = document.querySelectorAll("#question-form-blank-list .blank-row");
    blanks.forEach((b, idx) => {
      const row = rows[idx];
      if (!row) return;
      const caseEl = row.querySelector("[data-blank-case]");
      const regexEl = row.querySelector("[data-blank-regex]");
      if (caseEl) caseEl.checked = !!b.caseSensitive;
      if (regexEl) regexEl.value = b.regex ?? "";
    });
    if (blanks.length === 0) addBlankField("", "");
  }
  updateQuestionFormTypeVisibility();
  $("question-form-content").focus();
}
function setupQuestionEvents() {
  $("question-search").addEventListener("input", () => {
    questionPage = 1;
    void loadQuestions();
  });
  $("question-content-filter").addEventListener("change", () => {
    questionPage = 1;
    void loadQuestions();
  });
  $("question-type-filter").addEventListener("change", () => {
    questionPage = 1;
    void loadQuestions();
  });
  $("question-skill-filter").addEventListener("change", () => {
    questionPage = 1;
    void loadQuestions();
  });
  $("question-difficulty-filter").addEventListener("change", () => {
    questionPage = 1;
    void loadQuestions();
  });
  $("question-author-filter").addEventListener("change", () => {
    questionPage = 1;
    void loadQuestions();
  });
  $("question-status-filter").addEventListener("change", () => {
    questionPage = 1;
    void loadQuestions();
  });
  $("question-page-size").addEventListener("change", () => {
    questionPage = 1;
    void loadQuestions();
  });
  $("question-prev-btn").addEventListener("click", () => {
    if (questionPage > 1) {
      questionPage--;
      void loadQuestions();
    }
  });
  $("question-next-btn").addEventListener("click", () => {
    const totalPages = Math.max(1, Math.ceil(questionTotal / questionPageSize));
    if (questionPage < totalPages) {
      questionPage++;
      void loadQuestions();
    }
  });
  $("question-list-body").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-question-detail-id]");
    if (btn) void openQuestionDetail(btn.dataset.questionDetailId);
  });
  $("question-detail-close").addEventListener("click", closeQuestionDetail);
  $("question-detail-close-action").addEventListener("click", closeQuestionDetail);
  $("question-create-btn").addEventListener("click", openQuestionForm);
  const cancelQuestionAuthoring = () => {
    questionAuthoringContext = null;
    closeQuestionForm();
  };
  $("question-form-close").addEventListener("click", cancelQuestionAuthoring);
  $("question-form-cancel").addEventListener("click", cancelQuestionAuthoring);
  const form = $("question-form");
  if (form) {
    form.addEventListener("submit", submitQuestionForm);
  }
  $("question-form-content").addEventListener("change", (event) => {
    void populateQuestionContentVersions(event.target.value);
  });
  $("question-form-type").addEventListener("change", updateQuestionFormTypeVisibility);
  $("question-form-mc-add").addEventListener("click", () => addMcOption());
  $("question-form-matching-add").addEventListener("click", () => addMatchingOption());
  $("question-form-matching-pair-add").addEventListener("click", () => addMatchingPair());
  $("question-form-blank-add").addEventListener("click", () => addBlankField());
  $("question-form-oe-rubric-add").addEventListener("click", () => addOeRubric());
  $("question-form-mc-options").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-mc-remove]");
    if (btn) btn.closest(".mc-option-row").remove();
  });
  $("question-form-matching-options").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-matching-opt-remove]");
    if (btn) btn.closest(".matching-opt-row").remove();
  });
  $("question-form-matching-pairs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pair-remove]");
    if (btn) btn.closest(".pair-row").remove();
  });
  $("question-form-blank-list").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-blank-remove]");
    if (btn) btn.closest(".blank-row").remove();
  });
  $("question-form-oe-rubric-list").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-rubric-remove]");
    if (btn) btn.closest(".rubric-row").remove();
  });
  $("question-new-version-btn").addEventListener("click", handleQuestionNewVersion);
  $("question-version-list").addEventListener("click", (e) => {
    const viewBtn = e.target.closest("[data-qversion-view]");
    if (viewBtn) void openQuestionVersionDetail(viewBtn.dataset.qversionView);
    const editBtn = e.target.closest("[data-qversion-edit]");
    if (editBtn) void handleQuestionVersionEdit(editBtn.dataset.qversionEdit);
    const reviewBtn = e.target.closest("[data-qversion-review]");
    if (reviewBtn) void handleQuestionVersionReview(reviewBtn.dataset.qversionReview);
    const approveBtn = e.target.closest("[data-qversion-approve]");
    if (approveBtn) void handleQuestionVersionApprove(approveBtn.dataset.qversionApprove);
    const publishBtn = e.target.closest("[data-qversion-publish]");
    if (publishBtn) void handleQuestionVersionPublish(publishBtn.dataset.qversionPublish);
    const retireBtn = e.target.closest("[data-qversion-retire]");
    if (retireBtn) void handleQuestionVersionRetire(retireBtn.dataset.qversionRetire);
  });
  $("question-version-detail-close").addEventListener("click", closeQuestionVersionDetail);
  $("question-version-detail-close-action").addEventListener("click", closeQuestionVersionDetail);
  // Question Media events
  const qmAddBtn = $("question-media-add-btn");
  if (qmAddBtn) qmAddBtn.addEventListener("click", handleQuestionMediaAttach);
  const qmList = $("question-media-list");
  if (qmList) {
    qmList.addEventListener("click", (e) => {
      const viewBtn = e.target.closest("[data-qmedia-view]");
      if (viewBtn) void openQuestionMediaDetail(viewBtn.dataset.qmediaView);
      const detachBtn = e.target.closest("[data-qmedia-detach]");
      if (detachBtn) void handleQuestionMediaDetach(detachBtn.dataset.qmediaDetach);
    });
  }
  const qvmDetailClose = $("question-version-media-detail-close");
  if (qvmDetailClose) qvmDetailClose.addEventListener("click", closeQuestionVersionMediaDetail);
  const qvmDetailCloseAction = $("question-version-media-detail-close-action");
  if (qvmDetailCloseAction)
    qvmDetailCloseAction.addEventListener("click", closeQuestionVersionMediaDetail);
  const qmDetailClose = $("question-media-detail-close");
  if (qmDetailClose) qmDetailClose.addEventListener("click", closeQuestionMediaDetail);
  const qmDetailCloseAction = $("question-media-detail-close-action");
  if (qmDetailCloseAction) qmDetailCloseAction.addEventListener("click", closeQuestionMediaDetail);
}
// ========== Question Media ==========
const MEDIA_ROLE_LABELS = {
  MAIN: "Ana Görsel",
  OPTION: "Seçenek Medyası",
  EXPLANATION: "Açıklama",
  HINT: "İpucu",
};
function mediaRoleLabel(role) {
  return MEDIA_ROLE_LABELS[role] ?? role;
}
async function loadQuestionMedia(versionId) {
  const listEl = $("question-media-list");
  const errEl = $("question-media-error");
  errEl.classList.add("hidden");
  listEl.innerHTML = "Yükleniyor…";
  if (!versionId) {
    listEl.innerHTML = '<p class="muted">Sürüm seçilmedi.</p>';
    return;
  }
  try {
    const res = await questionApi(`/questions/versions/${versionId}/media`);
    const data = await parseResponse(res);
    questionMediaData = Array.isArray(data) ? data : (data.items ?? data.media ?? []);
    renderQuestionMediaList();
  } catch (err) {
    listEl.innerHTML = '<p class="error">Medya yüklenemedi.</p>';
    errEl.textContent = err.message || "Medya yüklenemedi.";
    errEl.classList.remove("hidden");
  }
}
function renderQuestionMediaList() {
  const listEl = $("question-media-list");
  if (!questionMediaData || questionMediaData.length === 0) {
    listEl.innerHTML = '<p class="muted">Henüz medya bulunmuyor.</p>';
    return;
  }
  listEl.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Tip</th><th>Rol</th><th>Pozisyon</th><th>Yüklenme</th><th>İşlemler</th></tr></thead>
        <tbody>
          ${questionMediaData
            .map(
              (m) => `
            <tr>
              <td>${escapeHtml(m.type)}</td>
              <td>${mediaRoleLabel(m.role)}</td>
              <td>${m.position}</td>
              <td>${escapeHtml(formatDateTime(m.createdAt))}</td>
              <td>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                  <button type="button" class="btn btn-ghost btn-sm" data-qmedia-view="${escapeHtml(m.id)}">Detay</button>
                  <button type="button" class="btn btn-ghost btn-sm" data-qmedia-detach="${escapeHtml(m.id)}">Kaldır</button>
                </div>
              </td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>`;
}
async function loadQuestionVersionMedia(versionId) {
  const listEl = $("question-version-media-list");
  const errEl = $("question-version-media-error");
  if (errEl) errEl.classList.add("hidden");
  if (listEl) listEl.innerHTML = "Yükleniyor…";
  if (!versionId) {
    if (listEl) listEl.innerHTML = '<p class="muted">Sürüm seçilmedi.</p>';
    return;
  }
  try {
    const res = await questionApi(`/questions/versions/${versionId}/media`);
    const data = await parseResponse(res);
    questionVersionMediaData = Array.isArray(data) ? data : (data.items ?? data.media ?? []);
    renderQuestionVersionMediaList();
  } catch (err) {
    if (listEl) listEl.innerHTML = '<p class="error">Medya yüklenemedi.</p>';
    if (errEl) {
      errEl.textContent = err.message || "Medya yüklenemedi.";
      errEl.classList.remove("hidden");
    }
  }
}
function renderQuestionVersionMediaList() {
  const listEl = $("question-version-media-list");
  if (!listEl) return;
  if (!questionVersionMediaData || questionVersionMediaData.length === 0) {
    listEl.innerHTML = '<p class="muted">Henüz medya bulunmuyor.</p>';
    return;
  }
  listEl.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Tip</th><th>Rol</th><th>Pozisyon</th><th>İşlemler</th></tr></thead>
        <tbody>
          ${questionVersionMediaData
            .map(
              (m) => `
            <tr>
              <td>${escapeHtml(m.type ?? m.media?.type ?? "—")}</td>
              <td>${qvMediaRoleLabel(m.role)}</td>
              <td>${m.position}</td>
              <td>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                  <button type="button" class="btn btn-ghost btn-sm" data-qvmedia-view="${escapeHtml(m.mediaId)}">Detay</button>
                  <button type="button" class="btn btn-ghost btn-sm" data-qvmedia-detach="${escapeHtml(m.mediaId)}">Kaldır</button>
                </div>
              </td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>`;
}
async function openQuestionMediaDetail(mediaId) {
  const modal = $("question-media-detail-modal");
  const body = $("question-media-detail-body");
  const title = $("question-media-detail-title");
  if (!body) return;
  body.innerHTML = '<p class="muted">Yükleniyor…</p>';
  title.textContent = "Medya detayı";
  modal.classList.remove("hidden");
  try {
    const res = await questionApi(`/media/${mediaId}`);
    const m = await parseResponse(res);
    title.textContent = `${m.type} · ${mediaRoleLabel(m.role)}`;
    body.innerHTML = `
      <div class="detail-grid">
        <div class="info-item"><dt>Tip</dt><dd>${escapeHtml(m.type)}</dd></div>
        <div class="info-item"><dt>Rol</dt><dd>${mediaRoleLabel(m.role)}</dd></div>
        <div class="info-item"><dt>Pozisyon</dt><dd>${m.position}</dd></div>
        <div class="info-item"><dt>URL</dt><dd>${escapeHtml(m.url)}</dd></div>
        <div class="info-item"><dt>MIME</dt><dd>${escapeHtml(m.mimeType)}</dd></div>
        <div class="info-item"><dt>Boyut</dt><dd>${m.width ?? "—"} × ${m.height ?? "—"}</dd></div>
        <div class="info-item"><dt>Süre</dt><dd>${m.durationMs ? m.durationMs + " ms" : "—"}</dd></div>
        <div class="info-item"><dt>Alt Metin</dt><dd>${escapeHtml(m.altText ?? "—")}</dd></div>
        <div class="info-item"><dt>Altyazı</dt><dd>${escapeHtml(m.caption ?? "—")}</dd></div>
        <div class="info-item"><dt>Boyut</dt><dd>${m.sizeBytes ?? "—"} byte</dd></div>
        <div class="info-item"><dt>Hash</dt><dd>${escapeHtml(m.hash)}</dd></div>
        <div class="info-item"><dt>Oluşturulma</dt><dd>${escapeHtml(formatDateTime(m.createdAt))}</dd></div>
        <div class="info-item"><dt>Oluşturan</dt><dd>${escapeHtml(m.createdByName ?? "—")}</dd></div>
      </div>`;
  } catch (err) {
    body.innerHTML = `<p class="error">${escapeHtml(err.message || "Medya detayı yüklenemedi.")}</p>`;
  }
}
async function handleQuestionMediaAttach() {
  if (!currentVersionId) return;
  const sel = $("question-media-select");
  const posEl = $("question-media-position");
  const errEl = $("question-media-error");
  errEl.classList.add("hidden");
  const mediaId = sel?.value?.trim();
  const position = Number(posEl?.value) || 0;
  if (!mediaId) {
    errEl.textContent = "Medya seçin.";
    errEl.classList.remove("hidden");
    return;
  }
  try {
    const res = await questionApi(`/questions/versions/${currentVersionId}/media`, {
      method: "POST",
      body: JSON.stringify({ mediaId, position }),
    });
    await parseResponse(res);
    showQuestionError("Medya bağlandı.");
    setTimeout(hideQuestionError, 3000);
    void loadQuestionMedia(currentVersionId);
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || "Medya bağlanamadı.";
      errEl.classList.remove("hidden");
    }
  }
}
async function handleQuestionMediaDetach(mediaId) {
  if (!currentVersionId) return;
  const errEl = $("question-media-error");
  errEl.classList.add("hidden");
  try {
    const res = await questionApi(`/questions/versions/${currentVersionId}/media/${mediaId}`, {
      method: "DELETE",
    });
    await parseResponse(res);
    showQuestionError("Medya kaldırıldı.");
    setTimeout(hideQuestionError, 3000);
    void loadQuestionMedia(currentVersionId);
  } catch (err) {
    errEl.textContent = err.message || "Medya kaldırılamadı.";
    errEl.classList.remove("hidden");
  }
}
async function handleVersionMediaAttach() {
  if (!currentVersionId) return;
  const sel = $("question-version-media-select");
  const posEl = $("question-version-media-position");
  const errEl = $("question-version-media-error");
  if (errEl) errEl.classList.add("hidden");
  const mediaId = sel?.value?.trim();
  const position = Number(posEl?.value) || 0;
  if (!mediaId) {
    if (errEl) {
      errEl.textContent = "Medya seçin.";
      errEl.classList.remove("hidden");
    }
    return;
  }
  try {
    const res = await questionApi(`/questions/versions/${currentVersionId}/media`, {
      method: "POST",
      body: JSON.stringify({ mediaId, position }),
    });
    await parseResponse(res);
    void loadQuestionVersionMedia(currentVersionId);
    void loadQuestionMedia(currentVersionId);
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || "Medya bağlanamadı.";
      errEl.classList.remove("hidden");
    }
  }
}
async function handleVersionMediaDetach(mediaId) {
  if (!currentVersionId) return;
  const errEl = $("question-version-media-error");
  if (errEl) errEl.classList.add("hidden");
  try {
    const res = await questionApi(`/questions/versions/${currentVersionId}/media/${mediaId}`, {
      method: "DELETE",
    });
    await parseResponse(res);
    void loadQuestionVersionMedia(currentVersionId);
    void loadQuestionMedia(currentVersionId);
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || "Medya kaldırılamadı.";
      errEl.classList.remove("hidden");
    }
  }
}
async function populateQuestionContentVersions(contentId, selectedVersionId = "") {
  const versionSel = $("question-form-content-version");
  if (!versionSel) return;
  if (!contentId) {
    versionSel.innerHTML = '<option value="">Önce içerik seçin…</option>';
    return;
  }
  versionSel.innerHTML = '<option value="">İçerik sürümleri yükleniyor…</option>';
  try {
    const res = await contentApi(`/contents/${encodeURIComponent(contentId)}/versions`);
    const body = await parseResponse(res);
    const versions = Array.isArray(body) ? body : (body.items ?? body.versions ?? []);
    versionSel.innerHTML =
      '<option value="">İçerik sürümü seçin…</option>' +
      versions
        .map(
          (version) =>
            `<option value="${escapeHtml(version.id)}" ${version.id === selectedVersionId ? "selected" : ""}>v${escapeHtml(String(version.version))} · ${escapeHtml(version.title ?? "İçerik sürümü")} · ${escapeHtml(CONTENT_STATUS_LABELS[version.status] ?? version.status ?? "")}</option>`,
        )
        .join("");
    if (selectedVersionId && !versions.some((version) => version.id === selectedVersionId)) {
      versionSel.value = "";
    }
  } catch (_e) {
    void _e;
    versionSel.innerHTML = '<option value="">İçerik sürümleri yüklenemedi</option>';
  }
}
async function populateQuestionFormSelects(selectedContentId = "", selectedContentVersionId = "") {
  const contentSel = $("question-form-content");
  const skillSel = $("question-form-skill");
  try {
    const res = await contentApi("/contents?page=1&pageSize=100");
    const body = await parseResponse(res);
    contentSel.innerHTML =
      '<option value="">İçerik seçin…</option>' +
      body.items.map((c) => `<option value="${c.id}">${escapeHtml(c.title)}</option>`).join("");
    if (selectedContentId) {
      contentSel.value = selectedContentId;
      await populateQuestionContentVersions(selectedContentId, selectedContentVersionId);
    } else {
      await populateQuestionContentVersions("");
    }
  } catch (_e) {
    void _e;
    contentSel.innerHTML = '<option value="">İçerikler yüklenemedi</option>';
    await populateQuestionContentVersions("");
  }
  try {
    const res = await questionApi("/skills?page=1&pageSize=100");
    const body = await parseResponse(res);
    skillSel.innerHTML =
      '<option value="">Beceri seçin…</option>' +
      body.items.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join("");
  } catch (_e) {
    void _e;
    skillSel.innerHTML = '<option value="">Beceriler yüklenemedi</option>';
  }
}
function openQuestionForm() {
  questionFormMode = "createQuestion";
  editingVersionId = null;
  editingQuestionId = null;
  resetQuestionForm();
  $("question-form-title").textContent = "Yeni Soru";
  $("question-form-submit").querySelector(".btn-label").textContent = "Oluştur";
  $("question-form-content").closest(".field").classList.remove("hidden");
  $("question-form-content-version").closest(".field").classList.remove("hidden");
  $("question-form-skill").closest(".field").classList.remove("hidden");
  $("question-form-position").closest(".field").classList.remove("hidden");
  $("question-form-content").disabled = false;
  $("question-form-content-version").disabled = false;
  $("question-form-type").disabled = false;
  void populateQuestionFormSelects();
  $("question-form-modal").classList.remove("hidden");
  $("question-form-content").focus();
}
function closeQuestionForm() {
  $("question-form-modal").classList.add("hidden");
  $("question-form-version-guidance")?.classList.add("hidden");
  questionFormMode = "createQuestion";
  editingVersionId = null;
  editingQuestionId = null;
  $("question-form-content").closest(".field").classList.remove("hidden");
  $("question-form-content-version").closest(".field").classList.remove("hidden");
  $("question-form-skill").closest(".field").classList.remove("hidden");
  $("question-form-position").closest(".field").classList.remove("hidden");
  $("question-form-content").disabled = false;
  $("question-form-content-version").disabled = false;
  $("question-form-type").disabled = false;
  $("question-form-title").textContent = "Yeni Soru";
  $("question-form-submit").querySelector(".btn-label").textContent = "Oluştur";
}
function resetQuestionForm() {
  $("question-form").reset();
  $("question-form-version-guidance")?.classList.add("hidden");
  $("question-form-error").classList.add("hidden");
  $("question-form-error").textContent = "";
  $("question-form-mc-options").innerHTML = "";
  $("question-form-matching-options").innerHTML = "";
  $("question-form-matching-pairs").innerHTML = "";
  $("question-form-blank-list").innerHTML = "";
  $("question-form-oe-rubric-list").innerHTML = "";
  $("question-form-difficulty").value = "";
  $("question-form-position").value = "0";
  $("question-form-mc-allow-multiple").checked = false;
  $("question-form-mc-partial").checked = true;
  $("question-form-matching-partial").checked = true;
  $("question-form-blank-partial").checked = true;
  $("question-form-content").closest(".field").classList.remove("hidden");
  $("question-form-content-version").closest(".field").classList.remove("hidden");
  $("question-form-skill").closest(".field").classList.remove("hidden");
  $("question-form-position").closest(".field").classList.remove("hidden");
  $("question-form-type").disabled = false;
  updateQuestionFormTypeVisibility();
  // varsayılan 2 seçenek ekle
  addMcOption("a", "Seçenek A", true);
  addMcOption("b", "Seçenek B", false);
  addMatchingOption("l1", "Sol 1", "left");
  addMatchingOption("r1", "Sağ 1", "right");
  addMatchingPair("l1", "r1");
  addBlankField("blank1", "cevap1, cevap2");
  addOeRubric("doğruluk", 1);
}
function updateQuestionFormTypeVisibility() {
  const type = $("question-form-type").value;
  $("question-form-mc-field").classList.toggle("hidden", type !== "MULTIPLE_CHOICE");
  $("question-form-tf-field").classList.toggle("hidden", type !== "TRUE_FALSE");
  $("question-form-oe-field").classList.toggle("hidden", type !== "OPEN_ENDED");
  $("question-form-matching-field").classList.toggle("hidden", type !== "MATCHING");
  $("question-form-blank-field").classList.toggle("hidden", type !== "FILL_BLANK");
}
function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
function addMcOption(id = "", text = "", checked = false) {
  const rowId = uid("opt");
  const div = document.createElement("div");
  div.className = "mc-option-row form-grid";
  div.innerHTML = `<label class="field"><span>ID</span><input type="text" value="${escapeHtml(id || rowId)}" data-mc-id required></label><label class="field"><span>Metin</span><input type="text" value="${escapeHtml(text)}" data-mc-text required></label><label class="field"><span><input type="checkbox" data-mc-correct ${checked ? "checked" : ""}> Doğru</span></label><button type="button" class="btn btn-ghost btn-sm" data-mc-remove>Sil</button>`;
  $("question-form-mc-options").appendChild(div);
}
function addMatchingOption(id = "", text = "", group = "left") {
  const div = document.createElement("div");
  div.className = "matching-opt-row form-grid";
  div.innerHTML = `<label class="field"><span>ID</span><input type="text" value="${escapeHtml(id || uid("mopt"))}" data-mopt-id required></label><label class="field"><span>Metin</span><input type="text" value="${escapeHtml(text)}" data-mopt-text required></label><label class="field"><span>Grup</span><select data-mopt-group><option value="left" ${group === "left" ? "selected" : ""}>Sol</option><option value="right" ${group === "right" ? "selected" : ""}>Sağ</option></select></label><button type="button" class="btn btn-ghost btn-sm" data-matching-opt-remove>Sil</button>`;
  $("question-form-matching-options").appendChild(div);
}
function addMatchingPair(leftId = "", rightId = "") {
  const div = document.createElement("div");
  div.className = "pair-row form-grid";
  div.innerHTML = `<label class="field"><span>Sol ID</span><input type="text" value="${escapeHtml(leftId)}" data-pair-left placeholder="leftId" required></label><label class="field"><span>Sağ ID</span><input type="text" value="${escapeHtml(rightId)}" data-pair-right placeholder="rightId" required></label><button type="button" class="btn btn-ghost btn-sm" data-pair-remove>Sil</button>`;
  $("question-form-matching-pairs").appendChild(div);
}
function addBlankField(blankId = "", accepted = "") {
  const div = document.createElement("div");
  div.className = "blank-row fieldset-group";
  div.innerHTML = `<label class="field"><span>Boşluk kimliği</span><input type="text" value="${escapeHtml(blankId || uid("blank"))}" data-blank-id required></label><label class="field"><span>Kabul edilen cevaplar (virgülle)</span><input type="text" value="${escapeHtml(accepted)}" data-blank-accepted required></label><label class="field"><span>Biçim kuralı</span><input type="text" data-blank-regex placeholder="^\\d+$"></label><label class="field"><span><input type="checkbox" data-blank-case> Büyük/küçük duyarlı</span></label><button type="button" class="btn btn-ghost btn-sm" data-blank-remove>Sil</button>`;
  $("question-form-blank-list").appendChild(div);
}
function addOeRubric(criteria = "", points = 1) {
  const div = document.createElement("div");
  div.className = "rubric-row form-grid";
  div.innerHTML = `<label class="field"><span>Kriter</span><input type="text" value="${escapeHtml(criteria)}" data-rubric-criteria required></label><label class="field"><span>Puan (0–1)</span><input type="number" min="0" max="1" step="0.1" value="${points}" data-rubric-points required></label><button type="button" class="btn btn-ghost btn-sm" data-rubric-remove>Sil</button>`;
  $("question-form-oe-rubric-list").appendChild(div);
}
function setQuestionFormLoading(isLoading) {
  setAsyncButtonState($("question-form-submit"), isLoading, "Kaydediliyor…");
}
async function submitQuestionForm(event) {
  event.preventDefault();
  const errorEl = $("question-form-error");
  errorEl.classList.add("hidden");
  const authoringContext = questionAuthoringContext;
  const isVersionMode = questionFormMode === "editVersion" || questionFormMode === "createVersion";
  const contentId = $("question-form-content").value.trim();
  const contentVersionId = $("question-form-content-version").value.trim();
  const type = isVersionMode ? currentQuestionType : $("question-form-type").value;
  const prompt = $("question-form-prompt").value.trim();
  const explanation = $("question-form-explanation").value.trim() || null;
  const hint = $("question-form-hint").value.trim() || null;
  const sourceReference = $("question-form-source-reference").value.trim() || null;
  const difficultyRaw = $("question-form-difficulty").value.trim();
  const difficulty = difficultyRaw === "" ? null : Number(difficultyRaw);
  const skillId = $("question-form-skill").value || null;
  const position = Number($("question-form-position").value);
  if (!isVersionMode && !contentId) {
    errorEl.textContent = "İçerik seçimi zorunludur.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (!isVersionMode && !contentVersionId) {
    errorEl.textContent = "İçerik sürümü seçimi zorunludur.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (!type) {
    errorEl.textContent = "Soru tipi seçimi zorunludur.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (!prompt) {
    errorEl.textContent = "Soru metni zorunludur.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (!isVersionMode && (!Number.isFinite(position) || position < 0)) {
    errorEl.textContent = "Pozisyon 0 veya daha büyük bir tam sayı olmalı.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (difficulty !== null && (!Number.isFinite(difficulty) || difficulty < 0 || difficulty > 1)) {
    errorEl.textContent = "Zorluk 0 ile 1 arasında olmalı.";
    errorEl.classList.remove("hidden");
    return;
  }
  let options = [];
  let correctAnswer = null;
  try {
    if (type === "MULTIPLE_CHOICE") {
      const rows = [...document.querySelectorAll("#question-form-mc-options .mc-option-row")];
      if (rows.length === 0) throw new Error("En az bir seçenek ekleyin.");
      options = rows.map((row, idx) => {
        const id = row.querySelector("[data-mc-id]").value.trim();
        const text = row.querySelector("[data-mc-text]").value.trim();
        if (!id) throw new Error("Seçenek ID boş olamaz.");
        if (!text) throw new Error("Seçenek metni boş olamaz.");
        return { id, text, position: idx };
      });
      const ids = options.map((o) => o.id);
      if (new Set(ids).size !== ids.length) throw new Error("Seçenek ID'leri benzersiz olmalı.");
      const correctOptionIds = rows
        .filter((r) => r.querySelector("[data-mc-correct]").checked)
        .map((r) => r.querySelector("[data-mc-id]").value.trim())
        .filter(Boolean);
      if (correctOptionIds.length === 0) throw new Error("En az bir doğru seçenek seçin.");
      const allowMultiple = $("question-form-mc-allow-multiple").checked;
      const partialCredit = $("question-form-mc-partial").checked;
      if (!allowMultiple && correctOptionIds.length !== 1)
        throw new Error("Tek seçimli soruda tek doğru olmalı.");
      correctAnswer = { type, correctOptionIds, allowMultiple, partialCredit };
    } else if (type === "TRUE_FALSE") {
      options = [];
      const answer = $("question-form-tf-answer").value === "true";
      correctAnswer = { type, answer };
    } else if (type === "OPEN_ENDED") {
      options = [];
      const expectedAnswer = $("question-form-oe-expected").value.trim();
      if (!expectedAnswer) throw new Error("Beklenen cevap zorunludur.");
      const variantsRaw = $("question-form-oe-variants").value.trim();
      const acceptableVariants = variantsRaw
        ? variantsRaw
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
      const caseSensitive = $("question-form-oe-case").checked || undefined;
      const rubricRows = [
        ...document.querySelectorAll("#question-form-oe-rubric-list .rubric-row"),
      ];
      let rubric = undefined;
      if (rubricRows.length > 0) {
        rubric = rubricRows.map((r) => {
          const criteria = r.querySelector("[data-rubric-criteria]").value.trim();
          const points = Number(r.querySelector("[data-rubric-points]").value);
          if (!criteria) throw new Error("Rubrik kriter boş olamaz.");
          if (!Number.isFinite(points) || points < 0 || points > 1)
            throw new Error("Rubrik puanı 0–1 arasında olmalı.");
          return { criteria, points };
        });
      }
      correctAnswer = {
        type,
        expectedAnswer,
        ...(acceptableVariants ? { acceptableVariants } : {}),
        ...(caseSensitive ? { caseSensitive } : {}),
        ...(rubric ? { rubric } : {}),
      };
    } else if (type === "MATCHING") {
      const optRows = [
        ...document.querySelectorAll("#question-form-matching-options .matching-opt-row"),
      ];
      if (optRows.length === 0) throw new Error("En az bir seçenek ekleyin.");
      options = optRows.map((row, idx) => {
        const id = row.querySelector("[data-mopt-id]").value.trim();
        const text = row.querySelector("[data-mopt-text]").value.trim();
        const matchGroup = row.querySelector("[data-mopt-group]").value;
        if (!id || !text) throw new Error("Eşleştirme seçenek ID/metin boş olamaz.");
        return { id, text, matchGroup, position: idx };
      });
      const pairRows = [...document.querySelectorAll("#question-form-matching-pairs .pair-row")];
      if (pairRows.length === 0) throw new Error("En az bir doğru eşleşme ekleyin.");
      const pairs = pairRows.map((r) => {
        const leftId = r.querySelector("[data-pair-left]").value.trim();
        const rightId = r.querySelector("[data-pair-right]").value.trim();
        if (!leftId || !rightId) throw new Error("Eşleşme sol/sağ ID boş olamaz.");
        return { leftId, rightId };
      });
      const partialCredit = $("question-form-matching-partial").checked;
      correctAnswer = { type, pairs, partialCredit };
    } else if (type === "FILL_BLANK") {
      options = [];
      const blankRows = [...document.querySelectorAll("#question-form-blank-list .blank-row")];
      if (blankRows.length === 0) throw new Error("En az bir boşluk ekleyin.");
      const blanks = blankRows.map((r) => {
        const blankId = r.querySelector("[data-blank-id]").value.trim();
        const acceptedRaw = r.querySelector("[data-blank-accepted]").value.trim();
        const acceptedAnswers = acceptedRaw
          ? acceptedRaw
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
        if (!blankId) throw new Error("Boşluk kimliği boş olamaz.");
        if (acceptedAnswers.length === 0) throw new Error("Kabul edilen cevap boş olamaz.");
        const caseSensitive = r.querySelector("[data-blank-case]").checked || undefined;
        const regex = r.querySelector("[data-blank-regex]").value.trim() || null;
        return {
          blankId,
          acceptedAnswers,
          ...(caseSensitive ? { caseSensitive } : {}),
          ...(regex ? { regex } : {}),
        };
      });
      const partialCredit = $("question-form-blank-partial").checked;
      correctAnswer = { type, blanks, partialCredit };
    }
  } catch (e) {
    errorEl.textContent = e.message || "Form verileri hatalı.";
    errorEl.classList.remove("hidden");
    return;
  }
  const versionPayload = {
    ...(contentVersionId ? { contentVersionId } : {}),
    skillId,
    prompt,
    options,
    correctAnswer,
    ...(explanation !== null || questionFormMode !== "createQuestion" ? { explanation } : {}),
    ...(hint !== null || questionFormMode !== "createQuestion" ? { hint } : {}),
    sourceReference,
    ...(difficulty !== null ? { difficulty } : {}),
  };
  const payload = {
    type,
    prompt,
    options,
    correctAnswer,
    ...(explanation ? { explanation } : {}),
    ...(hint ? { hint } : {}),
    sourceReference,
    ...(difficulty !== null ? { difficulty } : {}),
    ...(skillId ? { skillId } : {}),
    position,
    contentId,
    ...(contentVersionId ? { contentVersionId } : {}),
  };
  setQuestionFormLoading(true);
  try {
    if (questionFormMode === "editVersion" && editingVersionId) {
      const res = await questionApi(`/questions/versions/${editingVersionId}`, {
        method: "PATCH",
        body: JSON.stringify(versionPayload),
      });
      await parseResponse(res);
      closeQuestionForm();
      if (authoringContext) {
        questionAuthoringContext = null;
        await openContentAuthoring(authoringContext.contentId, authoringContext.contentVersionId);
        return;
      }
      if (editingQuestionId) {
        currentQuestionId = editingQuestionId;
        void loadQuestionVersions(editingQuestionId);
        void loadQuestions();
      } else if (currentQuestionId) {
        void loadQuestionVersions(currentQuestionId);
        void loadQuestions();
      }
      showQuestionError("Sürüm başarıyla güncellendi.");
      setTimeout(hideQuestionError, 3000);
    } else if (questionFormMode === "createVersion" && editingQuestionId) {
      const res = await questionApi(`/questions/${editingQuestionId}/versions`, {
        method: "POST",
        body: JSON.stringify(versionPayload),
      });
      await parseResponse(res);
      closeQuestionForm();
      if (authoringContext) {
        questionAuthoringContext = null;
        await openContentAuthoring(authoringContext.contentId, authoringContext.contentVersionId);
        return;
      }
      void loadQuestionVersions(editingQuestionId);
      void loadQuestions();
      showQuestionError("Yeni sürüm oluşturuldu.");
      setTimeout(hideQuestionError, 3000);
    } else {
      const res = await fetch(`/admin/contents/${encodeURIComponent(contentId)}/questions`, {
        method: "POST",
        headers: {
          ...authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
          "content-type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      await parseResponse(res);
      closeQuestionForm();
      if (authoringContext) {
        questionAuthoringContext = null;
        await openContentAuthoring(authoringContext.contentId, authoringContext.contentVersionId);
        return;
      }
      hideQuestionError();
      questionPage = 1;
      void loadQuestions();
      showQuestionError("Soru başarıyla oluşturuldu.");
      setTimeout(hideQuestionError, 3000);
    }
  } catch (err) {
    errorEl.textContent = err.message || "Soru oluşturulurken bir hata oluştu.";
    errorEl.classList.remove("hidden");
  } finally {
    setQuestionFormLoading(false);
  }
}

// ========== Exercise Template ==========
function templateApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = {
    ...authHeaders(accessToken, tenantId),
    ...(method !== "GET" ? csrfHeaders() : {}),
    ...(options.headers ?? {}),
  };
  if (options.method === "DELETE") delete headers["content-type"];
  return fetch(`/admin${path}`, { ...options, headers });
}
function showTemplateError(message) {
  const el = $("template-error");
  if (!el) return;
  el.textContent = message;
  el.classList.remove("hidden");
}
function hideTemplateError() {
  const el = $("template-error");
  if (el) el.classList.add("hidden");
}
const TEMPLATE_TYPE_LABELS = {
  COMPREHENSION: "Kavrama",
  FLUENCY: "Akıcılık",
  INFERENCE: "Çıkarım",
  VOCABULARY: "Kelime",
  MIXED: "Karışık",
};
function templateTypeLabel(type) {
  return TEMPLATE_TYPE_LABELS[type] ?? type;
}
const TEMPLATE_STATUS_LABELS = {
  DRAFT: "Taslak",
  PUBLISHED: "Yayında",
  ARCHIVED: "Arşivlenmiş",
};
function templateStatusBadge(status) {
  const cls = {
    DRAFT: "badge badge-neutral",
    PUBLISHED: "badge badge-success",
    ARCHIVED: "badge badge-warning",
  }[status];
  return `<span class="${cls ?? "badge"}">${TEMPLATE_STATUS_LABELS[status] ?? status}</span>`;
}
async function populateTemplateFilters() {
  const skillSel = $("template-skill-filter");
  const formSkill = $("template-form-skill");
  try {
    const res = await questionApi("/skills?page=1&pageSize=100");
    const body = await parseResponse(res);
    const opts = body.items
      .map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`)
      .join("");
    if (skillSel)
      skillSel.innerHTML = opts
        ? `<option value="">Tüm beceriler</option>${opts}`
        : `<option value="">Beceri bulunamadı</option>`;
    if (formSkill) formSkill.innerHTML = `<option value="">Beceri seçin…</option>${opts}`;
  } catch (_e) {
    void _e;
    if (skillSel) skillSel.innerHTML = `<option value="">Beceriler yüklenemedi</option>`;
    if (formSkill) formSkill.innerHTML = `<option value="">Beceriler yüklenemedi</option>`;
  }
}
async function loadTemplates() {
  hideTemplateError();
  const tbody = $("template-list-body");
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="6" class="muted">Yükleniyor…</td></tr>';
  const search = ($("template-search")?.value ?? "").trim();
  const type = $("template-type-filter")?.value ?? "";
  const status = $("template-status-filter")?.value ?? "";
  const skillId = $("template-skill-filter")?.value ?? "";
  const pageSize = Number($("template-page-size")?.value) || 10;
  templatePageSize = pageSize;
  const params = new URLSearchParams({ page: String(templatePage), pageSize: String(pageSize) });
  if (search) params.set("search", search);
  if (type) params.set("type", type);
  if (status) params.set("status", status);
  if (skillId) params.set("skillId", skillId);
  try {
    const res = await templateApi(`/templates?${params.toString()}`);
    const body = await parseResponse(res);
    templateData = body.items;
    templateTotal = body.total;
    renderTemplateList();
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="6" class="error">—</td></tr>';
    showTemplateError(err.message || "Şablonlar yüklenirken bir hata oluştu.");
  }
}
function renderTemplateList() {
  const tbody = $("template-list-body");
  if (!tbody) return;
  if (templateData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="muted">Henüz şablon bulunmuyor.</td></tr>';
  } else {
    tbody.innerHTML = templateData
      .map(
        (t) => `
      <tr>
        <td><button type="button" class="link-btn" data-template-detail-id="${t.id}">${escapeHtml(t.title.slice(0, 60))}</button></td>
        <td>${escapeHtml(templateTypeLabel(t.type))}</td>
        <td>${escapeHtml(t.skillName ?? "—")}</td>
        <td>${templateStatusBadge(t.status)}</td>
        <td class="numeric">${t.versionCount ?? "—"}</td>
        <td class="text-right"><button type="button" class="btn btn-ghost btn-sm" data-template-detail-id="${t.id}">Detay</button></td>
      </tr>`,
      )
      .join("");
  }
  const totalPages = Math.max(1, Math.ceil(templateTotal / templatePageSize));
  const info = $("template-page-info");
  if (info)
    info.textContent = `Toplam ${templateTotal} şablon · Sayfa ${templatePage}/${totalPages}`;
  const prev = $("template-prev-btn");
  const next = $("template-next-btn");
  if (prev) prev.disabled = templatePage <= 1;
  if (next) next.disabled = templatePage >= totalPages;
}
async function openTemplateDetail(id) {
  currentTemplateId = id;
  const modal = $("template-detail-modal");
  const body = $("template-detail-body");
  const title = $("template-detail-title");
  if (body) body.innerHTML = '<p class="muted">Yükleniyor…</p>';
  if (title) title.textContent = "Şablon detayı";
  const listEl = $("template-version-list");
  const errEl = $("template-version-error");
  if (listEl) listEl.innerHTML = "Yükleniyor…";
  if (errEl) errEl.classList.add("hidden");
  if (modal) modal.classList.remove("hidden");
  try {
    const res = await templateApi(`/templates/${id}`);
    const t = await parseResponse(res);
    if (title) title.textContent = t.title.slice(0, 80);
    if (body)
      body.innerHTML = `
      <div class="detail-grid">
        <div class="info-item"><dt>Başlık</dt><dd>${escapeHtml(t.title)}</dd></div>
        <div class="info-item"><dt>Tür</dt><dd>${escapeHtml(templateTypeLabel(t.type))}</dd></div>
        <div class="info-item"><dt>Beceri</dt><dd>${escapeHtml(t.skillName ?? "—")}</dd></div>
        <div class="info-item"><dt>Durum</dt><dd>${templateStatusBadge(t.status)}</dd></div>
        <div class="info-item"><dt>Yapılandırma</dt><dd><pre style="white-space:pre-wrap; max-height:120px; overflow:auto;">${escapeHtml(JSON.stringify(t.config ?? {}, null, 2))}</pre></dd></div>
        <div class="info-item"><dt>Oluşturulma</dt><dd>${escapeHtml(formatDateTime(t.createdAt))}</dd></div>
      </div>`;
    void loadTemplateVersions(id);
  } catch (err) {
    if (body)
      body.innerHTML = `<p class="error">${escapeHtml(err.message || "Şablon detayı yüklenemedi.")}</p>`;
    if (listEl) listEl.innerHTML = '<p class="error">Sürümler yüklenemedi.</p>';
  }
}
function closeTemplateDetail() {
  const m = $("template-detail-modal");
  if (m) m.classList.add("hidden");
}
async function loadTemplateVersions(templateId) {
  const listEl = $("template-version-list");
  const errEl = $("template-version-error");
  if (errEl) errEl.classList.add("hidden");
  if (listEl) listEl.innerHTML = "Yükleniyor…";
  try {
    const res = await templateApi(`/templates/${templateId}/versions`);
    const data = await parseResponse(res);
    templateVersionData = Array.isArray(data) ? data : (data.items ?? data.versions ?? []);
    renderTemplateVersionList();
  } catch (err) {
    if (listEl) listEl.innerHTML = '<p class="error">Sürümler yüklenemedi.</p>';
    if (errEl) {
      errEl.textContent = err.message || "Sürümler yüklenemedi.";
      errEl.classList.remove("hidden");
    }
  }
}
function renderTemplateVersionList() {
  const listEl = $("template-version-list");
  if (!listEl) return;
  if (!templateVersionData || templateVersionData.length === 0) {
    listEl.innerHTML = '<p class="muted">Henüz sürüm bulunmuyor.</p>';
    return;
  }
  listEl.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Sürüm</th><th>Durum</th><th>Oluşturulma</th><th>Yayınlanma</th><th>İşlemler</th></tr></thead>
        <tbody>
          ${templateVersionData
            .map(
              (v) => `
            <tr>
              <td>v${escapeHtml(String(v.version))}</td>
              <td>${versionStatusBadge(v.status)}</td>
              <td>${escapeHtml(formatDateTime(v.createdAt))}</td>
              <td>${escapeHtml(formatDateTime(v.publishedAt))}</td>
              <td>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                  <button type="button" class="btn btn-ghost btn-sm" data-tversion-view="${escapeHtml(v.id)}">Detay</button>
                  ${v.status === "DRAFT" ? `<button type="button" class="btn btn-ghost btn-sm" data-tversion-edit="${escapeHtml(v.id)}">Düzenle</button>` : ""}
                  ${v.status === "DRAFT" ? `<button type="button" class="btn btn-ghost btn-sm" data-tversion-review="${escapeHtml(v.id)}">İncelemeye Al</button>` : ""}
                  ${v.status === "DRAFT" || v.status === "REVIEW" ? `<button type="button" class="btn btn-primary btn-sm" data-tversion-publish="${escapeHtml(v.id)}">Yayınla</button>` : ""}
                </div>
              </td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>`;
}
async function openTemplateVersionDetail(versionId) {
  currentTemplateVersionId = versionId;
  const modal = $("template-version-detail-modal");
  const body = $("template-version-detail-body");
  const title = $("template-version-detail-title");
  if (body) body.innerHTML = '<p class="muted">Yükleniyor…</p>';
  if (title) title.textContent = "Sürüm detayı";
  if (modal) modal.classList.remove("hidden");
  try {
    const res = await templateApi(`/templates/versions/${versionId}`);
    const v = await parseResponse(res);
    if (title) title.textContent = `v${v.version} · ${VERSION_STATUS_LABELS[v.status] ?? v.status}`;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const safeJson = (val) => {
      try {
        return escapeHtml(JSON.stringify(val, null, 2));
      } catch (_e) {
        void _e;
        return escapeHtml(String(val));
      }
    };
    if (body)
      body.innerHTML = `
      <div class="detail-grid">
        <div class="info-item"><dt>Sürüm</dt><dd>v${escapeHtml(String(v.version))}</dd></div>
        <div class="info-item"><dt>Durum</dt><dd>${versionStatusBadge(v.status)}</dd></div>
        <div class="info-item"><dt>Oluşturulma</dt><dd>${escapeHtml(formatDateTime(v.createdAt))}</dd></div>
        <div class="info-item"><dt>Yayınlanma</dt><dd>${escapeHtml(formatDateTime(v.publishedAt))}</dd></div>
        <div class="info-item"><dt>Oluşturan</dt><dd>${escapeHtml(v.createdByName ?? "—")}</dd></div>
      </div>`;
    // Load bindings
    const contentsEl = $("template-version-contents");
    const questionsEl = $("template-version-questions");
    if (contentsEl) {
      if (!v.contents || v.contents.length === 0)
        contentsEl.innerHTML = '<p class="muted">Bağlı içerik yok.</p>';
      else
        contentsEl.innerHTML = v.contents
          .map(
            (c) =>
              `<div class="info-item" style="display:flex; justify-content:space-between; align-items:center; padding:6px 0; border-bottom:1px solid var(--border);">
                <span>${escapeHtml(c.contentTitle ?? c.contentVersionTitle ?? c.contentVersionId)} (v${c.contentVersionVersion ?? "?"}) pos:${c.position}</span>
                <button type="button" class="btn btn-ghost btn-sm" data-tcontent-remove="${escapeHtml(c.contentVersionId)}">Kaldır</button>
              </div>`,
          )
          .join("");
    }
    if (questionsEl) {
      if (!v.questions || v.questions.length === 0)
        questionsEl.innerHTML = '<p class="muted">Bağlı soru yok.</p>';
      else
        questionsEl.innerHTML = v.questions
          .map(
            (q) =>
              `<div class="info-item" style="display:flex; justify-content:space-between; align-items:center; padding:6px 0; border-bottom:1px solid var(--border);">
                <span>${escapeHtml(q.questionVersionPrompt ?? q.questionVersionId)} (v${q.questionVersionVersion ?? "?"}) pos:${q.position}</span>
                <button type="button" class="btn btn-ghost btn-sm" data-tquestion-remove="${escapeHtml(q.questionVersionId)}">Kaldır</button>
              </div>`,
          )
          .join("");
    }
    // Populate selects for adding
    void populateTemplateVersionSelects();
  } catch (err) {
    if (body)
      body.innerHTML = `<p class="error">${escapeHtml(err.message || "Sürüm detayı yüklenemedi.")}</p>`;
  }
}
function closeTemplateVersionDetail() {
  const m = $("template-version-detail-modal");
  if (m) m.classList.add("hidden");
}
async function populateTemplateVersionSelects() {
  const cSel = $("template-version-content-select");
  const qSel = $("template-version-question-select");
  if (cSel) {
    try {
      const res = await contentApi("/contents?page=1&pageSize=100");
      const body = await parseResponse(res);
      const opts = [];
      for (const c of body.items) {
        try {
          const vRes = await contentApi(`/contents/${c.id}/versions`);
          const versions = await parseResponse(vRes);
          for (const v of versions) {
            if (v.status === "PUBLISHED") {
              opts.push(
                `<option value="${v.id}">${escapeHtml(c.title)} - v${v.version} (${v.id.slice(0, 8)})</option>`,
              );
            }
          }
        } catch (_e) {
          void _e;
          // ignore per-content version fetch errors
        }
      }
      cSel.innerHTML = opts.length
        ? `<option value="">Seçin…</option>${opts.join("")}`
        : `<option value="">PUBLISHED içerik sürümü yok</option>`;
    } catch (_e) {
      void _e;
      cSel.innerHTML = `<option value="">Yüklenemedi</option>`;
    }
  }
  if (qSel) {
    try {
      const res = await questionApi("/questions?page=1&pageSize=100");
      const body = await parseResponse(res);
      const qOpts = [];
      for (const q of body.items) {
        try {
          const vRes = await questionApi(`/questions/${q.id}/versions`);
          const versions = await parseResponse(vRes);
          const vs = Array.isArray(versions) ? versions : versions;
          for (const v of vs) {
            if (v.status === "PUBLISHED") {
              qOpts.push(
                `<option value="${v.id}">${escapeHtml(v.prompt?.slice(0, 40) ?? q.id.slice(0, 8))} - v${v.version}</option>`,
              );
            }
          }
        } catch (_e) {
          void _e;
          // ignore per-question version fetch errors
        }
      }
      qSel.innerHTML = qOpts.length
        ? `<option value="">Seçin…</option>${qOpts.join("")}`
        : `<option value="">PUBLISHED soru sürümü yok</option>`;
    } catch (_e) {
      void _e;
      qSel.innerHTML = `<option value="">Yüklenemedi</option>`;
    }
  }
}
async function handleTemplateVersionReview(versionId) {
  const errEl = $("template-version-error");
  if (errEl) errEl.classList.add("hidden");
  try {
    const res = await templateApi(`/templates/versions/${versionId}/review`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    await parseResponse(res);
    if (currentTemplateId) {
      void loadTemplateVersions(currentTemplateId);
      void loadTemplates();
    }
    showTemplateError("Sürüm incelemeye alındı.");
    setTimeout(hideTemplateError, 3000);
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || "İncelemeye alma başarısız.";
      errEl.classList.remove("hidden");
    }
    showTemplateError(err.message || "İncelemeye alma başarısız.");
  }
}
async function handleTemplateVersionPublish(versionId) {
  const errEl = $("template-version-error");
  if (errEl) errEl.classList.add("hidden");
  try {
    const res = await templateApi(`/templates/versions/${versionId}/publish`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    await parseResponse(res);
    if (currentTemplateId) {
      void loadTemplateVersions(currentTemplateId);
      void loadTemplates();
    }
    showTemplateError("Sürüm yayınlandı.");
    setTimeout(hideTemplateError, 3000);
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || "Yayınlama başarısız.";
      errEl.classList.remove("hidden");
    }
    showTemplateError(err.message || "Yayınlama başarısız.");
  }
}
async function handleTemplateNewVersion() {
  if (!currentTemplateId) return;
  const errEl = $("template-version-error");
  if (errEl) errEl.classList.add("hidden");
  try {
    const res = await templateApi(`/templates/${currentTemplateId}/versions`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    await parseResponse(res);
    void loadTemplateVersions(currentTemplateId);
    void loadTemplates();
    showTemplateError("Yeni sürüm oluşturuldu.");
    setTimeout(hideTemplateError, 3000);
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || "Yeni sürüm oluşturulamadı.";
      errEl.classList.remove("hidden");
    }
  }
}
async function handleTemplateVersionContentAdd() {
  if (!currentTemplateVersionId) return;
  const sel = $("template-version-content-select");
  const posEl = $("template-version-content-position");
  const errEl = $("template-version-content-error");
  if (errEl) errEl.classList.add("hidden");
  const contentVersionId = sel?.value?.trim();
  const position = Number(posEl?.value);
  if (!contentVersionId) {
    if (errEl) {
      errEl.textContent = "İçerik sürümü seçin.";
      errEl.classList.remove("hidden");
    }
    return;
  }
  try {
    const detailRes = await templateApi(`/templates/versions/${currentTemplateVersionId}`);
    const detail = await parseResponse(detailRes);
    const existing = detail.contents || [];
    const payload = {
      contents: [
        ...existing.map((c) => ({ contentVersionId: c.contentVersionId, position: c.position })),
        { contentVersionId, position: Number.isFinite(position) ? position : existing.length },
      ],
    };
    const res = await templateApi(`/template-versions/${currentTemplateVersionId}/contents`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    await parseResponse(res);
    void openTemplateVersionDetail(currentTemplateVersionId);
    if (currentTemplateId) void loadTemplateVersions(currentTemplateId);
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || "İçerik bağlanamadı.";
      errEl.classList.remove("hidden");
    }
  }
}
async function handleTemplateVersionQuestionAdd() {
  if (!currentTemplateVersionId) return;
  const sel = $("template-version-question-select");
  const posEl = $("template-version-question-position");
  const errEl = $("template-version-question-error");
  if (errEl) errEl.classList.add("hidden");
  const questionVersionId = sel?.value?.trim();
  const position = Number(posEl?.value);
  if (!questionVersionId) {
    if (errEl) {
      errEl.textContent = "Soru sürümü seçin.";
      errEl.classList.remove("hidden");
    }
    return;
  }
  try {
    const detailRes = await templateApi(`/templates/versions/${currentTemplateVersionId}`);
    const detail = await parseResponse(detailRes);
    const existing = detail.questions || [];
    const payload = {
      questions: [
        ...existing.map((q) => ({ questionVersionId: q.questionVersionId, position: q.position })),
        { questionVersionId, position: Number.isFinite(position) ? position : existing.length },
      ],
    };
    const res = await templateApi(`/template-versions/${currentTemplateVersionId}/questions`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    await parseResponse(res);
    void openTemplateVersionDetail(currentTemplateVersionId);
    if (currentTemplateId) void loadTemplateVersions(currentTemplateId);
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || "Soru bağlanamadı.";
      errEl.classList.remove("hidden");
    }
  }
}
async function handleTemplateVersionContentRemove(contentVersionId) {
  if (!currentTemplateVersionId) return;
  try {
    const detailRes = await templateApi(`/templates/versions/${currentTemplateVersionId}`);
    const detail = await parseResponse(detailRes);
    const existing = detail.contents || [];
    const payload = {
      contents: existing
        .filter((c) => c.contentVersionId !== contentVersionId)
        .map((c) => ({ contentVersionId: c.contentVersionId, position: c.position })),
    };
    const res = await templateApi(`/template-versions/${currentTemplateVersionId}/contents`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    await parseResponse(res);
    void openTemplateVersionDetail(currentTemplateVersionId);
  } catch (err) {
    const errEl = $("template-version-content-error");
    if (errEl) {
      errEl.textContent = err.message || "İçerik kaldırılamadı.";
      errEl.classList.remove("hidden");
    }
  }
}
async function handleTemplateVersionQuestionRemove(questionVersionId) {
  if (!currentTemplateVersionId) return;
  try {
    const detailRes = await templateApi(`/templates/versions/${currentTemplateVersionId}`);
    const detail = await parseResponse(detailRes);
    const existing = detail.questions || [];
    const payload = {
      questions: existing
        .filter((q) => q.questionVersionId !== questionVersionId)
        .map((q) => ({ questionVersionId: q.questionVersionId, position: q.position })),
    };
    const res = await templateApi(`/template-versions/${currentTemplateVersionId}/questions`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    await parseResponse(res);
    void openTemplateVersionDetail(currentTemplateVersionId);
  } catch (err) {
    const errEl = $("template-version-question-error");
    if (errEl) {
      errEl.textContent = err.message || "Soru kaldırılamadı.";
      errEl.classList.remove("hidden");
    }
  }
}
function openTemplateForm() {
  resetTemplateForm();
  void populateTemplateFilters();
  $("template-form-modal").classList.remove("hidden");
  $("template-form-title-input").focus();
}
function closeTemplateForm() {
  const m = $("template-form-modal");
  if (m) m.classList.add("hidden");
}
function resetTemplateForm() {
  const form = $("template-form");
  if (form) form.reset();
  const err = $("template-form-error");
  if (err) {
    err.classList.add("hidden");
    err.textContent = "";
  }
  const title = $("template-form-title");
  if (title) title.textContent = "Yeni Şablon";
  const btn = $("template-form-submit");
  if (btn) {
    const lbl = btn.querySelector(".btn-label");
    if (lbl) lbl.textContent = "Kaydet";
  }
  const tId = $("template-form-id");
  if (tId) tId.value = "";
}
function setTemplateFormLoading(isLoading) {
  setAsyncButtonState($("template-form-submit"), isLoading, "Kaydediliyor…");
}
async function submitTemplateForm(event) {
  event.preventDefault();
  const errEl = $("template-form-error");
  if (errEl) errEl.classList.add("hidden");
  const id = ($("template-form-id")?.value ?? "").trim();
  const title = ($("template-form-title-input")?.value ?? "").trim();
  const type = ($("template-form-type")?.value ?? "").trim();
  const skillId = ($("template-form-skill")?.value ?? "").trim() || null;
  const configRaw = ($("template-form-config")?.value ?? "").trim();
  let config = null;
  if (configRaw) {
    try {
      config = JSON.parse(configRaw);
    } catch (_e) {
      void _e;
      if (errEl) {
        errEl.textContent = "Yapılandırma geçerli JSON olmalı.";
        errEl.classList.remove("hidden");
      }
      return;
    }
  }
  if (!title) {
    if (errEl) {
      errEl.textContent = "Başlık gerekli.";
      errEl.classList.remove("hidden");
    }
    return;
  }
  if (!type) {
    if (errEl) {
      errEl.textContent = "Tür seçin.";
      errEl.classList.remove("hidden");
    }
    return;
  }
  const payload = { title, type, skillId, config };
  setTemplateFormLoading(true);
  try {
    let res;
    if (id) {
      res = await templateApi(`/templates/${id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
    } else {
      res = await templateApi("/templates", { method: "POST", body: JSON.stringify(payload) });
    }
    await parseResponse(res);
    closeTemplateForm();
    hideTemplateError();
    templatePage = 1;
    void loadTemplates();
    showTemplateError(id ? "Şablon güncellendi." : "Şablon oluşturuldu.");
    setTimeout(hideTemplateError, 3000);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Şablon kaydedilemedi.";
    if (errEl) {
      errEl.textContent = msg;
      errEl.classList.remove("hidden");
    }
  } finally {
    setTemplateFormLoading(false);
  }
}
function setupTemplateEvents() {
  const search = $("template-search");
  if (search)
    search.addEventListener("input", () => {
      templatePage = 1;
      void loadTemplates();
    });
  const typeF = $("template-type-filter");
  if (typeF)
    typeF.addEventListener("change", () => {
      templatePage = 1;
      void loadTemplates();
    });
  const statusF = $("template-status-filter");
  if (statusF)
    statusF.addEventListener("change", () => {
      templatePage = 1;
      void loadTemplates();
    });
  const skillF = $("template-skill-filter");
  if (skillF)
    skillF.addEventListener("change", () => {
      templatePage = 1;
      void loadTemplates();
    });
  const sizeF = $("template-page-size");
  if (sizeF)
    sizeF.addEventListener("change", () => {
      templatePage = 1;
      void loadTemplates();
    });
  const prev = $("template-prev-btn");
  if (prev)
    prev.addEventListener("click", () => {
      if (templatePage > 1) {
        templatePage--;
        void loadTemplates();
      }
    });
  const next = $("template-next-btn");
  if (next)
    next.addEventListener("click", () => {
      const totalPages = Math.max(1, Math.ceil(templateTotal / templatePageSize));
      if (templatePage < totalPages) {
        templatePage++;
        void loadTemplates();
      }
    });
  const listBody = $("template-list-body");
  if (listBody)
    listBody.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-template-detail-id]");
      if (btn) void openTemplateDetail(btn.dataset.templateDetailId);
    });
  const detailClose = $("template-detail-close");
  if (detailClose) detailClose.addEventListener("click", closeTemplateDetail);
  const detailCloseAction = $("template-detail-close-action");
  if (detailCloseAction) detailCloseAction.addEventListener("click", closeTemplateDetail);
  const newVerBtn = $("template-new-version-btn");
  if (newVerBtn) newVerBtn.addEventListener("click", handleTemplateNewVersion);
  const verList = $("template-version-list");
  if (verList)
    verList.addEventListener("click", (e) => {
      const view = e.target.closest("[data-tversion-view]");
      if (view) void openTemplateVersionDetail(view.dataset.tversionView);
      const edit = e.target.closest("[data-tversion-edit]");
      if (edit) void openTemplateEditForVersion(edit.dataset.tversionEdit);
      const rev = e.target.closest("[data-tversion-review]");
      if (rev) void handleTemplateVersionReview(rev.dataset.tversionReview);
      const pub = e.target.closest("[data-tversion-publish]");
      if (pub) void handleTemplateVersionPublish(pub.dataset.tversionPublish);
    });
  const verDetailClose = $("template-version-detail-close");
  if (verDetailClose) verDetailClose.addEventListener("click", closeTemplateVersionDetail);
  const verDetailCloseAction = $("template-version-detail-close-action");
  if (verDetailCloseAction)
    verDetailCloseAction.addEventListener("click", closeTemplateVersionDetail);
  const cAdd = $("template-version-content-add");
  if (cAdd) cAdd.addEventListener("click", handleTemplateVersionContentAdd);
  const qAdd = $("template-version-question-add");
  if (qAdd) qAdd.addEventListener("click", handleTemplateVersionQuestionAdd);
  const vContents = $("template-version-contents");
  if (vContents)
    vContents.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-tcontent-remove]");
      if (btn) void handleTemplateVersionContentRemove(btn.dataset.tcontentRemove);
    });
  const vQuestions = $("template-version-questions");
  if (vQuestions)
    vQuestions.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-tquestion-remove]");
      if (btn) void handleTemplateVersionQuestionRemove(btn.dataset.tquestionRemove);
    });
  const createBtn = $("template-create-btn");
  if (createBtn) createBtn.addEventListener("click", openTemplateForm);
  const formClose = $("template-form-close");
  if (formClose) formClose.addEventListener("click", closeTemplateForm);
  const formCancel = $("template-form-cancel");
  if (formCancel) formCancel.addEventListener("click", closeTemplateForm);
  const form = $("template-form");
  if (form) form.addEventListener("submit", submitTemplateForm);
}
async function openTemplateEditForVersion(versionId) {
  try {
    const res = await templateApi(`/templates/versions/${versionId}`);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const v = await parseResponse(res);
    // Template version has no editable fields except via template; for now just show info and allow no-op edit
    // We reuse template form for template itself, not version. So just show message.
    showTemplateError(
      "Sürüm düzenleme: şablon sürümünde düzenlenebilir alan yok, yeni sürüm oluşturun.",
    );
    setTimeout(hideTemplateError, 3000);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Sürüm yüklenemedi.";
    showTemplateError(msg);
  }
}

// ========== Exercise / Öğrenci Oturumu ==========
function exerciseApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const headers = {
    ...authHeaders(accessToken, tenantId),
    ...csrfHeaders(),
    ...(options.headers ?? {}),
  };
  let route = `/admin${path}`;
  if (isPlatformUser === false) {
    route = path
      .replace(/^\/exercise-sessions\/([^/]+)\/questions$/, "/student/sessions/$1/questions")
      .replace(/^\/exercise-sessions\/([^/]+)\/complete$/, "/student/sessions/$1/complete")
      .replace(/^\/questions\/([^/]+)\/attempts$/, "/student/questions/$1/attempts");
  }
  return authenticatedFetch(route, { signal: AbortSignal.timeout(15000), ...options, headers });
}
function showExerciseError(msg) {
  const el = $("exercise-error");
  if (el) {
    el.textContent = msg;
    el.classList.remove("hidden");
  }
}
function hideExerciseError() {
  const el = $("exercise-error");
  if (el) el.classList.add("hidden");
}
function formatExerciseSubmissionError(error) {
  const status = Number.isInteger(error?.status) ? error.status : null;
  if (status === 401)
    return "Cevap gönderilemedi. Oturum süren dolmuş olabilir; tekrar giriş yapıp yeniden dene.";
  if (status === 403)
    return "Cevap gönderilemedi. Güvenlik doğrulaması başarısız; sayfayı yenileyip yeniden dene.";
  if (status === 409)
    return "Cevap gönderilemedi. Gönderim sunucuya ulaşmış olabilir; tekrar denediğinde kontrol edilecek.";
  if (status === 414)
    return "Cevap gönderilemedi. İstek adresi geçersiz; sayfayı yenileyip tekrar dene. Cevabın korunuyor.";
  if (status === 429)
    return "Cevap gönderilemedi. Çok kısa sürede fazla istek gönderildi; biraz bekleyip tekrar dene.";
  return "Cevap gönderilemedi. Cevabın korunuyor; tekrar denediğinde önceki gönderim kontrol edilecek.";
}
function formatExerciseCompletionError(error) {
  const status = Number.isInteger(error?.status) ? error.status : null;
  if (status === 400)
    return "Alıştırma tamamlanamadı. Bu çalışmadaki tüm soruları yanıtla; ilk cevabın yanlışsa aynı soruyu bir kez daha dene.";
  if (status === 401)
    return "Alıştırma tamamlanamadı. Oturumun süresi dolmuş olabilir; tekrar giriş yapıp yeniden dene.";
  if (status === 403)
    return "Alıştırma tamamlanamadı. Bu çalışmayı tamamlama yetkin doğrulanamadı; sayfayı yenileyip yeniden dene.";
  if (status === 409)
    return "Alıştırma tamamlanamadı. Gönderim sunucuya ulaşmış olabilir; sayfayı yenileyip durumunu kontrol et.";
  return "Alıştırma tamamlanamadı. Cevapların korunuyor; tekrar denediğinde durum yeniden kontrol edilecek.";
}
async function populateExerciseStudentSelect() {
  const sel = $("exercise-student-select");
  if (!sel) return;
  try {
    const res = await exerciseApi("/exercise-options");
    const body = await parseResponse(res);
    const opts = body.students
      .map(
        (u) =>
          `<option value="${u.id}">${escapeHtml(u.displayName)} (${escapeHtml(u.email ?? "")})</option>`,
      )
      .join("");
    sel.innerHTML = `<option value="">Öğrenci seçin…</option>${opts}`;
    if (body.students.length === 1) sel.value = body.students[0].id;
  } catch (_e) {
    void _e;
    sel.innerHTML = `<option value="">Öğrenciler yüklenemedi</option>`;
  }
}
async function populateExerciseTemplateVersionSelect() {
  const sel = $("exercise-template-version-select");
  if (!sel) return;
  sel.innerHTML = `<option value="">Yükleniyor…</option>`;
  try {
    const res = await exerciseApi("/exercise-options");
    const body = await parseResponse(res);
    const opts = body.templateVersions.map(
      (v) =>
        `<option value="${v.id}">${escapeHtml(v.title)} - v${v.version} (${v.id.slice(0, 8)})</option>`,
    );
    sel.innerHTML = opts.length
      ? `<option value="">Şablon sürümü seçin…</option>${opts.join("")}`
      : `<option value="">Yayınlanmış şablon yok</option>`;
  } catch (_e) {
    void _e;
    sel.innerHTML = `<option value="">Yüklenemedi</option>`;
  }
}
function exerciseStorageKey() {
  return "oku.exercise." + getStoredTokens().tenantId;
}
function rememberExerciseSession(id) {
  try {
    if (id) sessionStorage.setItem(exerciseStorageKey(), id);
    else sessionStorage.removeItem(exerciseStorageKey());
  } catch {
    /* Storage may be unavailable; server recovery still works. */
  }
}
function isDailyTrainingExercise() {
  return typeof dailyTrainingSessionId !== "undefined" && Boolean(dailyTrainingSessionId);
}
function resetDailyTrainingState() {
  dailyTrainingSessionId = null;
  dailyTrainingSummary = null;
  rememberDailyTrainingState(null);
}
function resetExerciseState() {
  stopFastReadingMeasurement();
  exerciseQuestionRenderToken++;
  exerciseSession = null;
  exerciseQuestions = [];
  exerciseAttempts.clear();
  exerciseQuestionTelemetry.clear();
  exerciseRetryingQuestionVersionId = null;
  exerciseAwaitingNext = false;
  exerciseRequest = null;
  exerciseGamification = null;
  exerciseGamificationRequest++;
  currentExerciseQuestionIndex = 0;
}
function setExerciseSubmitButtonState(busy, label) {
  const button = $("exercise-submit-attempt");
  if (!button) return;
  const labelEl = button.querySelector(".btn-label");
  const spinner = button.querySelector(".btn-spinner");
  if (labelEl) labelEl.textContent = label;
  else button.textContent = label;
  button.disabled = busy;
  button.classList.toggle("is-pending", busy);
  if (busy) button.setAttribute("aria-busy", "true");
  else button.removeAttribute("aria-busy");
  spinner?.classList.toggle("hidden", !busy);
}
async function refreshExerciseGamification() {
  const requestId = ++exerciseGamificationRequest;
  let next = null;
  try {
    const t = getStoredTokens();
    next = await parseResponse(
      await authenticatedFetch("/student/gamification", {
        signal: AbortSignal.timeout(15000),
        headers: authHeaders(t.accessToken, t.tenantId),
      }),
    );
  } catch {
    /* Optional points must not block answer feedback. */
  }
  if (requestId !== exerciseGamificationRequest) return null;
  exerciseGamification = next;
  if (next) observeInsightAwards(next);
  const g = exerciseGamification;
  const pointsLabel = "GP";
  $("exercise-gp").textContent = g
    ? "⭐ " + g.totalPoints + " " + pointsLabel
    : "⭐ — " + pointsLabel;
  $("exercise-streak").textContent = g ? "🔥 " + g.currentDays : "🔥 —";
  if (g) {
    $("topbar-gp").textContent = String(g.totalPoints);
    $("topbar-streak").textContent = String(g.currentDays);
  }
  return g;
}
async function fetchStudentExercise(id) {
  const t = getStoredTokens();
  return parseResponse(
    await authenticatedFetch("/student/sessions/" + encodeURIComponent(id), {
      signal: AbortSignal.timeout(15000),
      headers: authHeaders(t.accessToken, t.tenantId),
    }),
  );
}
function latestExerciseAttempt(attempts, questionVersionId, clientAttemptId) {
  const matching = (attempts || []).filter(
    (attempt) => attempt.questionVersionId === questionVersionId,
  );
  if (clientAttemptId) {
    const exact = matching.find((attempt) => attempt.clientAttemptId === clientAttemptId);
    if (exact) return exact;
  }
  return matching.reduce((latest, attempt) => {
    if (!latest) return attempt;
    const latestOrder = Number(latest.responseOrder) || 0;
    const attemptOrder = Number(attempt.responseOrder) || 0;
    return attemptOrder >= latestOrder ? attempt : latest;
  }, null);
}
function restoreExerciseAttempts(session) {
  const previous = exerciseAttempts;
  exerciseAttempts = new Map();
  for (const attempt of session.attempts || []) {
    const known = previous.get(attempt.questionVersionId);
    const current = exerciseAttempts.get(attempt.questionVersionId);
    if (current && (Number(current.responseOrder) || 0) > (Number(attempt.responseOrder) || 0)) {
      continue;
    }
    exerciseAttempts.set(attempt.questionVersionId, {
      ...(known?.id === attempt.id || current?.id === attempt.id ? known || current : {}),
      ...attempt,
    });
  }
}

function renderLearningPathExerciseNavigation() {
  const nav = $("exercise-learning-path-navigation");
  if (!nav) return;
  const navigation =
    typeof activeLearningStepNavigation !== "undefined" ? activeLearningStepNavigation : null;
  const isCompletedStep =
    String(activeLearningStepNode?.status || "").toLowerCase() === "completed";
  const visible =
    isPlatformUser === false &&
    typeof learningPathEntryMode !== "undefined" &&
    learningPathEntryMode &&
    Boolean(exerciseSession?.learningStepId) &&
    isCompletedStep &&
    Boolean(navigation?.previousStep || navigation?.nextStep);
  if (!visible) {
    nav.innerHTML = "";
    nav.classList.add("hidden");
    return;
  }
  nav.classList.remove("hidden");
  nav.innerHTML = `
    ${navigation.previousStep ? '<button type="button" class="btn btn-secondary" data-learning-path-previous><span class="btn-label">Önceki</span><span class="btn-spinner hidden" aria-hidden="true"></span></button>' : ""}
    ${navigation.nextStep ? '<button type="button" class="btn btn-primary" data-learning-path-next><span class="btn-label">Sonraki</span><span class="btn-spinner hidden" aria-hidden="true"></span></button>' : ""}`;
}

async function navigateLearningPathExerciseAdjacent(direction) {
  if (exerciseBusy || !learningPathEntryMode) return;
  const currentStepId = exerciseSession?.learningStepId || activeLearningStepNode?.id || null;
  const target =
    direction === "previous"
      ? activeLearningStepNavigation?.previousStep
      : activeLearningStepNavigation?.nextStep;
  const button = $("exercise-learning-path-navigation")?.querySelector(
    direction === "previous" ? "[data-learning-path-previous]" : "[data-learning-path-next]",
  );
  if (!currentStepId || !target || !button) return;
  setAsyncButtonState(button, true, "Yükleniyor…");
  activeLearningStepNode = learningPathTargetWithProgress(
    activeLearningStepNode,
    target,
    direction,
  );
  activeLearningStepNavigation = null;
  activeLearningStepNavigationFromStepId = currentStepId;
  learningPathEntryMode = true;
  exerciseMode = null;
  activeTrainingActivityId = null;
  rememberExerciseSession(null);
  resetExerciseState();
  try {
    await startLearningPathNode(activeLearningStepNode, null, currentStepId);
  } catch (error) {
    setAsyncButtonState(button, false, "Yükleniyor…");
    if (!isPremiumLimitError(error)) alert(error.message || "Sonraki adım açılamadı.");
  }
}

async function loadExercisePage({ stationTransitionRevision: transitionRevision = null } = {}) {
  const loadRevision = ++exercisePageLoadRevision;
  const mayCommit = () =>
    loadRevision === exercisePageLoadRevision &&
    (transitionRevision === null ||
      (currentPage === "exercise" && ownsStationTransition(transitionRevision, "exercise")));
  if (transitionRevision !== null && !ownsStationTransition(transitionRevision, "exercise")) return;
  if (exerciseBusy) {
    if (transitionRevision !== null && mayCommit()) {
      const status = $("exercise-load-status");
      const retryButton = $("exercise-retry-load");
      if (status)
        status.textContent = "Açık çalışmandaki işlem bitince istasyonu yeniden deneyebilirsin.";
      if (retryButton) {
        retryButton.textContent = "Tekrar dene";
        retryButton.classList.remove("hidden");
      }
      hideStationTransitionOverlay(transitionRevision);
    }
    return;
  }
  if (exerciseLoading) {
    pendingExercisePageLoad = { loadRevision, transitionRevision };
    return;
  }
  exerciseLoading = true;
  syncExerciseSubmitAvailability();
  let rendered = false;
  hideExerciseError();
  const isStudent = isPlatformUser === false;
  $("exercise-admin-card").classList.toggle("hidden", isStudent);
  $("exercise-load-status").textContent = "Alıştırma yükleniyor…";
  const retryButton = $("exercise-retry-load");
  retryButton.classList.add("hidden");
  retryButton.textContent = "Tekrar dene";
  try {
    if (isStudent) {
      const scope = getStoredTokens().tenantId;
      if (exerciseScope && scope !== exerciseScope) {
        resetExerciseState();
        resetDailyTrainingState();
      }
      exerciseScope = scope;
      let dailySession = null;
      if (dailyTrainingSessionId) {
        dailySession = await fetchDailyTraining(dailyTrainingSessionId);
        if (!mayCommit()) return;
      }
      const dailyItem = nextDailyTrainingItem(dailySession);
      if (dailySession) dailyTrainingSummary = dailySession;
      if (dailySession) $("exercise-gp").textContent = "⭐ — GP";
      let savedId = null;
      try {
        savedId = sessionStorage.getItem(exerciseStorageKey());
      } catch {
        /* optional */
      }
      const requestedSessionId = exerciseRequestedSessionId;
      if (
        requestedSessionId &&
        dailySession &&
        requestedSessionId !== dailyItem?.exerciseSessionId
      ) {
        resetDailyTrainingState();
        dailySession = null;
      }
      const id =
        requestedSessionId ||
        dailyItem?.exerciseSessionId ||
        (dailySession ? null : exerciseSession?.id || (exerciseMode ? savedId : null));
      exerciseRequestedSessionId = null;
      if (id) {
        let session;
        try {
          session = await fetchStudentExercise(id);
        } catch (err) {
          if (!mayCommit()) return;
          if (err.status === 403 || err.status === 404) {
            resetExerciseState();
            rememberExerciseSession(null);
          }
          throw err;
        }
        if (!mayCommit()) return;
        if (exerciseSession?.id !== session.id) resetExerciseState();
        exerciseSession = session;
        if (session.learningStepId && learningPathEntryMode) {
          activeLearningStepNode =
            activeLearningStepNode?.id === session.learningStepId
              ? { ...activeLearningStepNode, id: session.learningStepId }
              : {
                  id: session.learningStepId,
                  status:
                    session.deviceInfo?.source === "LEARNING_PATH_REPLAY" ? "completed" : "active",
                };
          activeLearningStepNavigation = normalizeLearningPathNavigation(
            session.learningPathNavigation,
            activeLearningStepNode,
          );
          activeLearningStepNavigationFromStepId = null;
        }
        if (session.deviceInfo?.source === "INDEPENDENT_TRAINING") {
          exerciseMode = "activity";
          activeTrainingActivityId = session.deviceInfo.activityId || activeTrainingActivityId;
        }
        restoreExerciseAttempts(session);
        rememberExerciseSession(session.id);
        if (Array.isArray(session.questions)) applyExerciseQuestions(session.questions);
        else {
          await loadExerciseQuestions({
            loadRevision,
            stationTransitionRevision: transitionRevision,
          });
          if (!mayCommit()) return;
        }
      } else {
        resetExerciseState();
        if (dailyTrainingSummary) rememberExerciseSession(null);
        else {
          await loadTrainingActivities();
          if (!mayCommit()) return;
        }
      }
      // Points are supplementary UI data; do not delay the first question
      // paint while the gamification summary is fetched.
      void refreshExerciseGamification();
    } else {
      await Promise.all([populateExerciseStudentSelect(), populateExerciseTemplateVersionSelect()]);
      if (exerciseSession) await loadExerciseQuestions();
    }
    if (!mayCommit()) return;
    rendered = renderExerciseSession();
    if (exerciseSession) $("exercise-load-status").textContent = "";
    renderTrainingActivities();
    if (transitionRevision !== null && !rendered) {
      throw new Error("The learning-path exercise did not render usable session content");
    }
  } catch (error) {
    if (!mayCommit()) return;
    const activityListError =
      !dailyTrainingSessionId && !exerciseSession && trainingActivitiesState === "error";
    if (activityListError) {
      $("exercise-load-status").textContent = "";
      retryButton.classList.add("hidden");
    } else {
      $("exercise-load-status").textContent = dailyTrainingSessionId
        ? formatDailyTrainingError(error)
        : "Alıştırma yüklenemedi. Bağlantını kontrol edip tekrar dene.";
      retryButton.textContent = "Tekrar dene";
      retryButton.classList.remove("hidden");
    }
  } finally {
    exerciseLoading = false;
    if (mayCommit()) {
      if (rendered) syncExerciseSubmitAvailability();
      if (transitionRevision !== null) hideStationTransitionOverlay(transitionRevision);
    }
    const pendingLoad = pendingExercisePageLoad;
    pendingExercisePageLoad = null;
    if (
      pendingLoad &&
      pendingLoad.loadRevision === exercisePageLoadRevision &&
      currentPage === "exercise" &&
      (pendingLoad.transitionRevision === null ||
        ownsStationTransition(pendingLoad.transitionRevision, "exercise"))
    ) {
      void loadExercisePage({ stationTransitionRevision: pendingLoad.transitionRevision });
    }
  }
}
function returnToExercisePath() {
  if (exerciseBusy) return;
  const returningToActivities = exerciseMode === "activity";
  const returningToMap =
    isPlatformUser === false &&
    !returningToActivities &&
    !isDailyTrainingExercise() &&
    !exerciseSession?.assignmentId &&
    exerciseSession?.deviceInfo?.source !== "INDEPENDENT_TRAINING" &&
    Boolean(
      exerciseSession?.learningStepId || (learningPathEntryMode && activeLearningStepNode?.id),
    );
  const returnPosition = activeLearningStepVisualPosition;
  exerciseReviewMode = false;
  learningPathEntryMode = false;
  activeLearningStepNode = null;
  activeLearningStepVisualPosition = null;
  activeLearningStepNavigation = null;
  activeLearningStepNavigationFromStepId = null;
  rememberExerciseSession(null);
  resetDailyTrainingState();
  resetExerciseState();
  renderExerciseSession();
  if (returningToActivities) {
    navigate("exercise");
    return;
  }
  if (returningToMap) {
    learningPathViewMode = "map";
    navigate("lessons", { learningPathReturnPosition: returnPosition });
    return;
  }
  navigate("dashboard");
}
function returnToLearningPathAfterGuidedExercise(node, nextStep, replay) {
  if (exerciseBusy) return;
  exerciseReviewMode = false;
  learningPathEntryMode = false;
  exerciseMode = null;
  activeTrainingActivityId = null;
  rememberExerciseSession(null);
  resetDailyTrainingState();
  resetExerciseState();
  returnToLearningPathAfterStep(node, nextStep, replay);
}

async function finishGuidedExerciseCompletion(originalSession, node, isCurrent, daily) {
  const stepId = exerciseSession?.learningStepId || originalSession.learningStepId;
  if (
    isPlatformUser !== false ||
    daily ||
    !stepId ||
    exerciseSession?.status !== "COMPLETED" ||
    originalSession.assignmentId ||
    originalSession.deviceInfo?.source === "INDEPENDENT_TRAINING"
  )
    return false;
  if (!isCurrent()) return true;
  const nextStep = exerciseSession.nextLearningStep || null;
  const replay =
    originalSession.deviceInfo?.source === "LEARNING_PATH_REPLAY" || node?.status === "completed";
  const nextCycleTransition = exerciseSession.nextLearningCycle || null;
  if (!isCurrent()) return true;
  exerciseBusy = false;
  // The original server session link survives a lost completion response.
  // Return to the route before cycle recovery. loadLearningPath owns the single
  // authoritative reconciliation and fresh-route read; waiting here used to
  // serialize a reconciliation before a second reconciliation on map loading.
  returnToLearningPathAfterGuidedExercise({ ...node, id: stepId }, nextStep, replay);
  if (nextCycleTransition?.outcome === "REVIEW_REQUIRED") {
    setLearningPathTransitionStatus(p1CycleTransitionReviewMessage(nextCycleTransition), {
      error: true,
    });
  } else if (pendingP1CycleReconcile) {
    setLearningPathTransitionStatus(
      "Öğrenme döngün tamamlandı. Sonraki döngü şu anda kontrol edilemedi; ilerlemen korunuyor.",
      { retry: true, error: true },
    );
  }
  return true;
}
function renderDailyTrainingResult() {
  const resultCard = $("exercise-result-card");
  const body = $("exercise-result-body");
  if (!resultCard || !body || !dailyTrainingSummary) return;
  const summary = dailyTrainingSummary;
  const completed =
    summary.completedItems ??
    summary.items?.filter((item) => item.status === "COMPLETED").length ??
    0;
  const total = summary.totalItems ?? summary.items?.length ?? 6;
  const streak = exerciseGamification?.currentDays;
  body.innerHTML = `
    <div class="completion-card">
      <div aria-hidden="true" style="font-size:48px">🎉</div>
      <h3 tabindex="-1" id="exercise-completion-title">${summary.firstDay ? "İlk antrenmanını tamamladın! 🎉" : "Bugünkü antrenmanı tamamladın!"}</h3>
      <p>Bugünkü çalışman kaydedildi. Her küçük adım gelişimine katkı sağlar.</p>
      <dl class="exercise-result-stats">
        <div><dt>Egzersiz</dt><dd>${completed} / ${total}</dd></div>
        <div><dt>Gelişim Puanı (GP)</dt><dd>${summary.totalGP ?? exerciseGamification?.totalPoints ?? "—"}</dd></div>
        ${streak != null ? `<div><dt>Günlük seri</dt><dd>${streak}</dd></div>` : ""}
      </dl>
      <p>Yarın kaldığın yerden devam edebilirsin.</p>
      <button id="exercise-return-path" type="button" class="btn btn-primary">Öğrenme Yoluna Dön</button>
    </div>`;
  resultCard.style.display = "block";
  $("exercise-return-path").addEventListener("click", returnToExercisePath);
}
function studentFacingTrainingInstructions(exerciseSession) {
  const instructions = exerciseSession?.templateVersion?.training?.instructions;
  if (typeof instructions !== "string" || !instructions.trim()) return "";

  // P1-A expansion cycles 4–20 currently map learning outcomes into the
  // generic training.instructions field. Their template IDs identify that
  // source context, so do not present those outcome notes as task directions.
  const templateVersionId = exerciseSession?.templateVersion?.id || "";
  const expansionCycle = /^edu-v2-p1-a-cycle-(\d+)-templateVersion-/iu.exec(templateVersionId);
  if (expansionCycle) {
    const sequence = Number(expansionCycle[1]);
    if (sequence >= 4 && sequence <= 20) return "";
  }
  return instructions;
}

function renderStudentTrainingInstructions(element, exerciseSession) {
  if (!element) return;
  const instructions = studentFacingTrainingInstructions(exerciseSession);
  element.textContent = instructions;
  element.style.display = instructions ? "block" : "none";
}

function renderExerciseSession() {
  // student header visibility
  var sh = $("student-exercise-header");
  const inLearningPath =
    isPlatformUser === false && learningPathEntryMode && Boolean(exerciseSession?.learningStepId);
  const pageKicker = $("exercise-page-kicker");
  const pageTitle = $("exercise-page-title");
  const pageDescription = $("exercise-page-description");
  if (pageKicker) pageKicker.textContent = inLearningPath ? "ÖĞRENME YOLU · UYGULAMA" : "ANTRENMAN";
  if (pageTitle) pageTitle.textContent = inLearningPath ? "Uygulama" : "Antrenman";
  if (pageDescription) {
    pageDescription.textContent = inLearningPath
      ? "Bu öğrenme adımında öğrendiğini uygula; sonra yoluna devam et."
      : "İstediğin beceriyi kısa çalışmalarla geliştir.";
  }
  if (sh) {
    var isStudent = isPlatformUser === false;
    sh.classList.toggle("hidden", !isStudent || (!exerciseSession && !dailyTrainingSummary));
  }
  const learningPathContext = $("exercise-learning-path-context");
  const learningPathProgress = learningPathProgressLabel(activeLearningStepNode);
  if (learningPathContext) {
    learningPathContext.classList.toggle("hidden", !inLearningPath);
    const knownStepTypes = ["TEACHING", "SMALL_STUDY", "PRACTICE", "REINFORCEMENT", "ASSESSMENT"];
    const rawStepType = String(activeLearningStepNode?.type || "").toUpperCase();
    const visualStepType =
      exerciseSession?.assessmentId || exerciseSession?.sessionType === "ASSESSMENT"
        ? "ASSESSMENT"
        : knownStepTypes.includes(rawStepType)
          ? rawStepType
          : "PRACTICE";
    if (inLearningPath) learningPathContext.setAttribute("data-station-type", visualStepType);
    else learningPathContext.removeAttribute("data-station-type");
    learningPathContext.innerHTML = inLearningPath
      ? `<span class="learning-path-exercise-label">${escapeHtml(learningPathExerciseContextLabel(activeLearningStepNode))}</span>${learningPathProgress ? `<strong class="learning-path-exercise-progress">${escapeHtml(learningPathProgress)}</strong>` : ""}`
      : "";
  }
  const method = $("exercise-method");
  if (method)
    method.setAttribute(
      "aria-label",
      inLearningPath ? "Öğrenme yolu uygulama akışı" : "Antrenman akışı",
    );
  const info = $("exercise-session-info");
  const detail = $("exercise-session-detail");
  if (!exerciseSession) {
    if (method) method.style.display = "none";
    if (info) info.style.display = "none";
    renderStudentReading(null);
    $("exercise-training-instructions").style.display = "none";
    $("exercise-questions-card").style.display = "none";
    if (dailyTrainingSummary?.status === "COMPLETED") renderDailyTrainingResult();
    else $("exercise-result-card").style.display = "none";
    renderTrainingActivities();
    renderLearningPathExerciseNavigation();
    return false;
  }
  if (method) method.style.display = "flex";
  const activities = $("training-activities-list");
  if (activities) activities.style.display = "none";
  renderStudentReading(exerciseSession);
  const readingCard = $("student-reading-card");
  const isCompletedStudentResult =
    isPlatformUser === false &&
    exerciseSession.status === "COMPLETED" &&
    Boolean(exerciseSession.scoreSummary);
  if (readingCard && isCompletedStudentResult) readingCard.style.display = "none";
  const instructionsEl = $("exercise-training-instructions");
  renderStudentTrainingInstructions(instructionsEl, exerciseSession);
  if (instructionsEl && isCompletedStudentResult) instructionsEl.style.display = "none";
  if (info) info.style.display = "block";
  if (detail) {
    const s = exerciseSession;
    detail.innerHTML = `
      <div class="info-item"><dt>Oturum</dt><dd>${escapeHtml(s.id.slice(0, 8))}</dd></div>
      <div class="info-item"><dt>Öğrenci</dt><dd>${escapeHtml(s.student?.displayName ?? s.studentId.slice(0, 8))}</dd></div>
      <div class="info-item"><dt>Şablon</dt><dd>${escapeHtml(s.templateVersion?.template?.title ?? s.templateVersionId.slice(0, 8))} v${s.templateVersion?.version ?? "?"}</dd></div>
      <div class="info-item"><dt>Durum</dt><dd>${escapeHtml(s.status)}</dd></div>
      <div class="info-item"><dt>Başlangıç</dt><dd>${escapeHtml(formatDateTime(s.startedAt))}</dd></div>
      ${s.scoreSummary ? `<div class="info-item"><dt>Puan Özeti</dt><dd><pre style="white-space:pre-wrap;">${escapeHtml(JSON.stringify(s.scoreSummary, null, 2))}</pre></dd></div>` : ""}
    `;
  }
  const qCard = $("exercise-questions-card");
  const readingMeasurement = currentFastReadingMeasurement();
  const readingPending = Boolean(readingMeasurement && !readingMeasurement.completed);
  if (qCard)
    qCard.style.display =
      exerciseSession &&
      exerciseQuestions.length &&
      exerciseSession.status === "IN_PROGRESS" &&
      !readingPending
        ? "block"
        : "none";
  const resultCard = $("exercise-result-card");
  if (resultCard)
    resultCard.style.display =
      exerciseSession?.status === "COMPLETED" && exerciseSession?.scoreSummary ? "block" : "none";
  if (exerciseSession?.status === "COMPLETED" && exerciseSession?.scoreSummary) {
    renderExerciseResult();
  }
  if (dailyTrainingSessionId) {
    const item = dailyTrainingSummary?.items?.find(
      (entry) => entry.exerciseSessionId === exerciseSession.id,
    );
    const position = item?.position;
    const total = dailyTrainingSummary?.totalItems ?? 6;
    if (position) {
      const progressText = $("exercise-progress-text");
      const progressBar = $("exercise-progress-bar");
      if (progressText) progressText.textContent = `Egzersiz ${position} / ${total}`;
      if (progressBar) {
        progressBar.style.width = `${(position / total) * 100}%`;
        progressBar.parentElement.setAttribute("aria-valuenow", String(position));
        progressBar.parentElement.setAttribute("aria-valuemax", String(total));
        progressBar.parentElement.setAttribute("aria-valuetext", progressText?.textContent ?? "");
      }
    }
  }
  renderLearningPathExerciseNavigation();
  return Boolean(
    exerciseSession &&
    (exerciseQuestions.length > 0 ||
      (exerciseSession.status === "COMPLETED" && Boolean(exerciseSession.scoreSummary)) ||
      (readingCard && readingCard.style.display !== "none")),
  );
}
function isFastReadingExercise() {
  const family = exerciseSession?.templateVersion?.training?.family;
  return ["ATTENTION_BURST", "RAPID_RECOGNITION", "PHRASE_CHUNKING"].includes(family);
}

function currentFastReadingMeasurement(session = exerciseSession) {
  if (
    isPlatformUser !== false ||
    session?.status !== "IN_PROGRESS" ||
    !["ATTENTION_BURST", "RAPID_RECOGNITION", "PHRASE_CHUNKING"].includes(
      session?.templateVersion?.training?.family,
    )
  ) {
    return null;
  }
  if (activeFastReadingMeasurement?.sessionId !== session.id) {
    stopFastReadingMeasurement();
    activeFastReadingMeasurement = {
      sessionId: session.id,
      timer: createForegroundReadingTimer(),
      completed: false,
      durationMs: null,
    };
  }
  return activeFastReadingMeasurement;
}

function fastReadingCardIsVisible() {
  const card = $("student-reading-card");
  if (
    !card ||
    document.visibilityState === "hidden" ||
    getComputedStyle(card).display === "none" ||
    card.getClientRects().length === 0
  ) {
    return false;
  }
  const rect = card.getBoundingClientRect();
  const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.bottom > 0 &&
    rect.top < viewportHeight &&
    rect.right > 0 &&
    rect.left < viewportWidth
  );
}

function formatActiveReadingDuration(durationMs) {
  const seconds = Math.floor(Math.max(0, durationMs) / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function updateFastReadingClock() {
  const measurement = currentFastReadingMeasurement();
  if (!measurement || measurement.completed) {
    measurement?.timer.pause();
    if (fastReadingTimerTicker) {
      clearInterval(fastReadingTimerTicker);
      fastReadingTimerTicker = null;
    }
    return;
  }
  if (fastReadingCardIsVisible()) measurement.timer.resume();
  else measurement.timer.pause();
  const status = $("fast-reading-timer-status");
  if (status) {
    status.textContent = `Etkin okuma süresi: ${formatActiveReadingDuration(measurement.timer.elapsedMs())}`;
  }
  if (!fastReadingTimerTicker) {
    fastReadingTimerTicker = setInterval(updateFastReadingClock, 500);
  }
}

function stopFastReadingMeasurement() {
  activeFastReadingMeasurement?.timer.pause();
  activeFastReadingMeasurement = null;
  if (fastReadingTimerTicker) {
    clearInterval(fastReadingTimerTicker);
    fastReadingTimerTicker = null;
  }
}

function setupFastReadingMeasurementEvents() {
  if (fastReadingMeasurementEventsBound) return;
  fastReadingMeasurementEventsBound = true;
  document.addEventListener("visibilitychange", updateFastReadingClock);
  window.addEventListener("pagehide", () => activeFastReadingMeasurement?.timer.pause());
  window.addEventListener("pageshow", updateFastReadingClock);
  window.addEventListener("scroll", updateFastReadingClock, { passive: true });
  window.addEventListener("resize", updateFastReadingClock);
  document.addEventListener("click", (event) => {
    const button = event.target?.closest?.("#student-reading-continue");
    if (!button || exerciseBusy) return;
    const measurement = currentFastReadingMeasurement();
    if (!measurement || measurement.completed) return;
    updateFastReadingClock();
    measurement.durationMs = measurement.timer.finish();
    measurement.completed = true;
    if (fastReadingTimerTicker) {
      clearInterval(fastReadingTimerTicker);
      fastReadingTimerTicker = null;
    }
    renderExerciseSession();
    renderExerciseQuestion();
  });
}
function fastReadingFamilyClass(family) {
  if (!isFastReadingExercise()) return "";
  return `exercise-fast-reading exercise-fast-reading-${String(family).toLowerCase().replaceAll("_", "-")}`;
}

function renderStudentReading(session, question = exerciseQuestions[currentExerciseQuestionIndex]) {
  const card = $("student-reading-card");
  const heading = $("student-reading-heading");
  const bodyEl = $("student-reading-body");
  if (!card || !heading || !bodyEl) return;
  const contents = session?.templateVersion?.contents ?? [];
  const current =
    contents.find((item) => {
      const contentVersion = item?.contentVersion;
      return (
        (question?.contentVersionId && contentVersion?.id === question.contentVersionId) ||
        (question?.contentId && contentVersion?.contentId === question.contentId)
      );
    })?.contentVersion ?? null;
  if (!current?.body) {
    card.style.display = "none";
    heading.textContent = "Metin";
    bodyEl.innerHTML = "";
    return;
  }
  heading.textContent = current.title || "Metin";
  bodyEl.innerHTML = String(current.body)
    .split(/\n\s*\n/)
    .filter((paragraph) => paragraph.trim())
    .map((paragraph) => `<p>${escapeHtml(paragraph.trim())}</p>`)
    .join("");
  card.style.display = "block";
  const measurement = currentFastReadingMeasurement(session);
  const timerStatus = $("fast-reading-timer-status");
  const continueButton = $("student-reading-continue");
  const stage = $("fast-reading-reading-stage");
  if (stage) stage.hidden = !measurement;
  if (measurement) {
    if (measurement.completed) {
      if (timerStatus) timerStatus.textContent = "Metin okundu; sorulara geçebilirsin.";
      if (continueButton) continueButton.hidden = true;
      measurement.timer.pause();
    } else {
      if (continueButton) continueButton.hidden = false;
      updateFastReadingClock();
    }
  }
}
function renderExerciseResult() {
  const body = $("exercise-result-body");
  if (!body || !exerciseSession?.scoreSummary) return;
  const s = exerciseSession.scoreSummary;
  var isStudent = isPlatformUser === false;
  if (isStudent) {
    const isIndependentActivity =
      typeof exerciseMode !== "undefined" && exerciseMode === "activity";
    const pointsLabel = "Toplam GP";
    const isAssessment = Boolean(exerciseSession.assessmentId);
    const isDailyReview = Boolean(
      dailyTrainingSummary?.items?.find((item) => item.exerciseSessionId === exerciseSession.id)
        ?.review,
    );
    const isReview = exerciseReviewMode || isDailyReview;
    const nextLearningStep =
      typeof learningPathEntryMode !== "undefined" && learningPathEntryMode
        ? exerciseSession.nextLearningStep
        : null;
    const hasBottomLearningPathNavigation =
      typeof learningPathEntryMode !== "undefined" &&
      learningPathEntryMode &&
      Boolean(exerciseSession.learningStepId) &&
      String(activeLearningStepNode?.status || "").toLowerCase() === "completed" &&
      typeof activeLearningStepNavigation !== "undefined" &&
      Boolean(activeLearningStepNavigation?.previousStep || activeLearningStepNavigation?.nextStep);
    const pending = Math.max(0, (s.attempted ?? 0) - (s.scoredCount ?? 0));
    const fastReading = s.fastReadingMeasurement;
    const fastReadingResult = fastReading
      ? fastReading.status !== "RECORDED"
        ? "Okuma süresi ölçülemedi."
        : fastReading.speedEligible
          ? `Etkin okuma: ${formatActiveReadingDuration(fastReading.activeReadingDurationMs)} · ${fastReading.wordsPerMinute} kelime/dk · anlama doğruluğu %${Math.round((fastReading.comprehensionAccuracy ?? 0) * 100)}`
          : `Etkin okuma süresi kaydedildi; anlama doğruluğu %${Math.round((fastReading.comprehensionAccuracy ?? 0) * 100)} olduğu için hız göstergesi sunulmuyor.`
      : "";
    const g = exerciseGamification;
    const hasScoredResult = Number(s.scoredCount) > 0 && typeof s.averageScore === "number";
    const completionScore = hasScoredResult
      ? `<p class="exercise-completion-score"><span>Değerlendirilen cevapların ortalaması</span><strong>%${Math.round(s.averageScore * 100)}</strong></p>`
      : pending
        ? '<p class="exercise-completion-score">Yanıtların değerlendirmesi sürüyor.</p>'
        : "";
    if (isIndependentActivity) {
      body.innerHTML = `
      <div class="completion-card station-completion-card">
        <span class="station-completion-mark" aria-hidden="true">✓</span>
        <h3 tabindex="-1" id="exercise-completion-title">Aktiviteyi tamamladın!</h3>
        <p>Çalışman antrenman geçmişine kaydedildi. İstersen aynı aktiviteyi tekrar oynayabilirsin.</p>
        ${completionScore}
        <details class="exercise-result-details">
          <summary>Çalışma ayrıntıları</summary>
          <dl class="exercise-result-stats">
            <div><dt>Toplam soru</dt><dd>${s.totalQuestions ?? "—"}</dd></div>
            <div><dt>Puanlanan cevap</dt><dd>${s.scoredCount == null ? "—" : s.scoredCount}</dd></div>
            <div><dt>Ortalama puan</dt><dd>${s.averageScore == null ? "—" : Math.round(s.averageScore * 100) + "%"}</dd></div>
            ${fastReadingResult ? `<div class="exercise-result-wide"><dt>Okuma ve anlama</dt><dd>${escapeHtml(fastReadingResult)}</dd></div>` : ""}
          </dl>
        </details>
        <div class="training-home-actions">
          <button id="exercise-replay" type="button" class="btn btn-secondary">Tekrar oyna</button>
          <button id="exercise-return-path" type="button" class="btn btn-primary">Antrenmanlara dön</button>
        </div>
      </div>`;
      $("exercise-replay")?.addEventListener("click", () => {
        if (activeTrainingActivityId) void startTrainingActivity(activeTrainingActivityId);
      });
      $("exercise-return-path")?.addEventListener("click", returnToExercisePath);
      return;
    }
    body.innerHTML = `
      <div class="completion-card station-completion-card">
        <span class="station-completion-mark" aria-hidden="true">✓</span>
        <h3 tabindex="-1" id="exercise-completion-title">${isReview ? "Tekrarını tamamladın." : isAssessment ? "Değerlendirmeyi tamamladın!" : "Alıştırmayı tamamladın!"}</h3>
        <p>${pending ? pending + " cevap için değerlendirme bekleniyor. Puan yalnızca değerlendirilen cevapları içerir." : isReview ? "Bu çalışma gelişimini pekiştirmek için kaydedildi." : isAssessment ? "Sonuçların öğrenme yolunu kişiselleştirmek için kaydedildi." : "Çalışman kaydedildi."}</p>
        <p class="exercise-completion-progress">${s.attempted ?? 0} / ${s.totalQuestions ?? 0} soru yanıtlandı.</p>
        ${completionScore}
        <details class="exercise-result-details">
          <summary>Çalışma ayrıntıları</summary>
          <dl class="exercise-result-stats">
            <div><dt>Toplam soru</dt><dd>${s.totalQuestions ?? "—"}</dd></div>
            <div><dt>Cevaplanan</dt><dd>${s.attempted ?? "—"}</dd></div>
            <div><dt>Puanlanan</dt><dd>${s.scoredCount ?? "—"}</dd></div>
            <div><dt>Bekleyen</dt><dd>${pending}</dd></div>
            <div><dt>Toplam puan</dt><dd>${s.totalRawScore ?? "—"}</dd></div>
            <div><dt>Ortalama puan</dt><dd>${s.averageScore == null ? "—" : Math.round(s.averageScore * 100) + "%"}</dd></div>
            <div><dt>${pointsLabel}</dt><dd>${g ? g.totalPoints : "—"}</dd></div>
            <div><dt>Günlük seri</dt><dd>${g ? g.currentDays : "—"}</dd></div>
          </dl>
        </details>
        <div class="training-home-actions">
          ${hasBottomLearningPathNavigation ? '<p class="muted">Öğrenme yolu gezinmesi aşağıda.</p>' : nextLearningStep ? '<button id="exercise-next-step" type="button" class="btn btn-primary"><span class="btn-label">Sonraki</span><span class="btn-spinner hidden" aria-hidden="true"></span></button>' : '<button id="exercise-return-path" type="button" class="btn btn-primary">Öğrenme Yoluna Dön</button>'}
        </div>
      </div>`;
    if (nextLearningStep && !hasBottomLearningPathNavigation) {
      $("exercise-next-step")?.addEventListener("click", () => void continueToNextLearningStep());
    } else if (!hasBottomLearningPathNavigation) {
      $("exercise-return-path")?.addEventListener("click", returnToExercisePath);
    }
    return;
  }
  body.innerHTML = `
    <div class="info-item"><dt>Toplam Soru</dt><dd>${s.totalQuestions ?? "—"}</dd></div>
    <div class="info-item"><dt>Cevaplanan</dt><dd>${s.attempted ?? s.scoredCount ?? "—"}</dd></div>
    <div class="info-item"><dt>Toplam Puan</dt><dd>${s.totalRawScore != null ? Number(s.totalRawScore).toFixed(2) : "—"}</dd></div>
    <div class="info-item"><dt>Ortalama Puan</dt><dd>${s.averageScore != null ? Number(s.averageScore).toFixed(2) : "—"}</dd></div>
    <div class="info-item"><dt>Açık Uçlu Bekleyen</dt><dd>${(s.openEndedPending ?? s.pendingEvaluation) ? "Var" : "Yok"}</dd></div>
    <div class="info-item"><dt>Durum</dt><dd>${escapeHtml(exerciseSession.status)}</dd></div>
  `;
}
async function continueToNextLearningStep() {
  if (exerciseBusy || !learningPathEntryMode) return;
  const next = exerciseSession?.nextLearningStep;
  const currentStepId = exerciseSession?.learningStepId || activeLearningStepNode?.id || null;
  const button = $("exercise-next-step");
  if (!next || !button) return;
  setAsyncButtonState(button, true, "Yükleniyor…");
  activeLearningStepNode = learningPathTargetWithProgress(activeLearningStepNode, next, "next");
  activeLearningStepNavigationFromStepId = currentStepId;
  learningPathEntryMode = true;
  rememberExerciseSession(null);
  resetExerciseState();
  try {
    await startLearningPathNode(activeLearningStepNode, null, currentStepId);
    if ($("exercise-next-step")) setAsyncButtonState(button, false, "Yükleniyor…");
  } catch (error) {
    setAsyncButtonState(button, false, "Yükleniyor…");
    if (!isPremiumLimitError(error)) alert(error.message || "Sonraki adım açılamadı.");
  }
}
async function handleExerciseCreate() {
  hideExerciseError();
  const studentId = $("exercise-student-select")?.value?.trim();
  const templateVersionId = $("exercise-template-version-select")?.value?.trim();
  const clientSessionId =
    $("exercise-client-session-id")?.value?.trim() ||
    `E2E-SESSION-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const sessionType = $("exercise-session-type")?.value ?? "PRACTICE";
  if (!studentId) {
    showExerciseError("Öğrenci seçin.");
    return;
  }
  if (!templateVersionId) {
    showExerciseError("Şablon sürümü seçin.");
    return;
  }
  const btn = $("exercise-create-btn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Oluşturuluyor…";
  }
  try {
    const res = await exerciseApi("/exercise-sessions", {
      method: "POST",
      body: JSON.stringify({ studentId, templateVersionId, clientSessionId, sessionType }),
    });
    const data = await parseResponse(res);
    exerciseSession = data;
    exerciseQuestions = [];
    currentExerciseQuestionIndex = 0;
    exerciseAttempts.clear();
    renderExerciseSession();
    void loadExerciseQuestions();
    showExerciseError("Oturum oluşturuldu.");
    setTimeout(hideExerciseError, 3000);
    // Clear clientSessionId for next
    const cidEl = $("exercise-client-session-id");
    if (cidEl) cidEl.value = "";
  } catch (err) {
    showExerciseError(err.message || "Oturum oluşturulamadı.");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Oturum Başlat";
    }
  }
}
function applyExerciseQuestions(questions) {
  exerciseQuestions = Array.isArray(questions) ? questions : [];
  exerciseQuestions.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const unanswered = exerciseQuestions.findIndex((q) => !exerciseAttempts.has(q.questionVersionId));
  currentExerciseQuestionIndex =
    unanswered < 0 ? Math.max(0, exerciseQuestions.length - 1) : unanswered;
  renderExerciseQuestion();
  renderExerciseSession();
}
async function loadExerciseQuestions({
  loadRevision = null,
  stationTransitionRevision: transitionRevision = null,
  sessionId = exerciseSession?.id,
} = {}) {
  if (!sessionId) return;
  const data = await parseResponse(
    await exerciseApi(`/exercise-sessions/${encodeURIComponent(sessionId)}/questions`),
  );
  if (
    loadRevision !== null &&
    (loadRevision !== exercisePageLoadRevision ||
      currentPage !== "exercise" ||
      (transitionRevision !== null && !ownsStationTransition(transitionRevision, "exercise")))
  )
    return null;
  applyExerciseQuestions(data.questions);
  return data.questions;
}
function renderExerciseQuestion() {
  const container = $("exercise-current-question");
  const counter = $("exercise-question-counter");
  const feedbackEl = $("exercise-attempt-feedback");
  const statusEl = $("exercise-attempt-status");
  if (!container) return;
  clearExerciseAnswerFeedback();
  if (!exerciseQuestions.length) {
    container.innerHTML = '<p class="muted">Bu oturum için soru bulunmuyor.</p>';
    if (counter) counter.textContent = "";
    return;
  }
  const q = exerciseQuestions[currentExerciseQuestionIndex];
  if (!q) return;
  const readingMeasurement = currentFastReadingMeasurement();
  if (readingMeasurement && !readingMeasurement.completed) {
    container.innerHTML = "";
    if (counter) counter.textContent = "";
    return;
  }
  const renderToken = ++exerciseQuestionRenderToken;
  const renderedQuestionVersionId = q.questionVersionId;
  if (isPlatformUser === false && typeof recordPilotTelemetry === "function")
    recordPilotTelemetry("QUESTION_VIEWED", {
      sessionId: exerciseSession?.id,
      questionVersionId: q.questionVersionId,
    });
  renderStudentReading(exerciseSession, q);
  if (counter)
    counter.textContent = `Soru ${currentExerciseQuestionIndex + 1} / ${exerciseQuestions.length}`;
  if (feedbackEl) feedbackEl.style.display = "none";
  if (statusEl) statusEl.textContent = "";
  // student progress bar
  var isStudentLocal = isPlatformUser === false;
  if (isStudentLocal) {
    var progText = $("exercise-progress-text");
    var progBar = $("exercise-progress-bar");
    if (progText)
      progText.textContent = `Soru ${currentExerciseQuestionIndex + 1} / ${exerciseQuestions.length}`;
    if (progBar) {
      progBar.style.width = `${((currentExerciseQuestionIndex + 1) / exerciseQuestions.length) * 100}%`;
      progBar.parentElement.setAttribute("aria-valuenow", String(currentExerciseQuestionIndex + 1));
      progBar.parentElement.setAttribute("aria-valuemax", String(exerciseQuestions.length));
      progBar.parentElement.setAttribute("aria-valuetext", progText.textContent);
    }
  }
  // Soru verisi session endpoint'inden gelir; doğru cevap asla istemciye verilmez.
  void (async () => {
    try {
      const type = q.type;
      const trainingFamily = exerciseSession?.templateVersion?.training?.family;
      const rendererKey = exerciseSession?.templateVersion?.training?.rendererKey;
      const fastClass = fastReadingFamilyClass(trainingFamily);
      const disclosureSuffix = String(q.questionVersionId).replace(/[^a-zA-Z0-9_-]/g, "-");
      let html = "";
      if (isStudentLocal) {
        html += `<div class="student-exercise-content"><p id="exercise-prompt" class="exercise-question-prompt" tabindex="-1">${escapeHtml(q.prompt ?? "—")}</p></div>`;
        if (q.hint) {
          html += `<details class="exercise-hint" data-exercise-disclosure><summary data-exercise-disclosure-summary aria-controls="exercise-hint-${disclosureSuffix}">İpucunu göster</summary><p id="exercise-hint-${disclosureSuffix}">${escapeHtml(q.hint)}</p></details>`;
        }
        if (type === "MULTIPLE_CHOICE") {
          const opts = Array.isArray(q.options) ? q.options : [];
          const allowMultiple = q.allowMultiple === true;
          html +=
            `<div class="stack ${fastClass}" style="gap:12px" id="exercise-mc-options" data-training-family="${escapeHtml(trainingFamily ?? "")}" data-renderer-key="${escapeHtml(rendererKey ?? "")}" data-allow-multiple="${allowMultiple ? "true" : "false"}" role="${allowMultiple ? "group" : "radiogroup"}" aria-labelledby="exercise-prompt">` +
            opts
              .map(
                (o) =>
                  `<label class="answer-card" tabindex="0" role="${allowMultiple ? "checkbox" : "radio"}" aria-checked="false"><input type="${allowMultiple ? "checkbox" : "radio"}" name="exercise-mc" value="${escapeHtml(o.id)}" data-exercise-opt hidden><span>${escapeHtml(o.text)}</span></label>`,
              )
              .join("") +
            `</div>`;
        } else if (type === "TRUE_FALSE") {
          html += `<div role="radiogroup" aria-labelledby="exercise-prompt" style="display:grid; gap:12px; grid-template-columns:1fr 1fr"><label tabindex="0" role="radio" aria-checked="false" class="answer-card" style="justify-content:center; min-height:80px"><input type="radio" name="exercise-tf" value="true" data-exercise-tf hidden><span>Doğru</span></label><label tabindex="0" role="radio" aria-checked="false" class="answer-card" style="justify-content:center; min-height:80px"><input type="radio" name="exercise-tf" value="false" data-exercise-tf hidden><span>Yanlış</span></label></div>`;
        } else if (type === "OPEN_ENDED") {
          html += `<label class="field"><span>Cevabınız</span><textarea id="exercise-oe-answer" rows="4" placeholder="Cevabınızı yazın…" style="min-height:120px; border-radius:16px; padding:16px"></textarea></label>`;
        } else if (type === "MATCHING") {
          const opts = Array.isArray(q.options) ? q.options : [];
          const lefts = opts.filter((o) => o.matchGroup === "left");
          const rights = opts.filter((o) => o.matchGroup === "right");
          html +=
            `<div class="stack" id="exercise-matching-inputs" style="gap:12px">` +
            lefts
              .map(
                (o) =>
                  `<label class="field"><span>${escapeHtml(o.text)} eşleşmesi</span><select class="answer-card" style="padding:16px" data-exercise-match-left="${escapeHtml(o.id)}"><option value="">Seçin…</option>` +
                  rights
                    .map(
                      (r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.text)}</option>`,
                    )
                    .join("") +
                  `</select></label>`,
              )
              .join("") +
            `</div>`;
        } else if (type === "FILL_BLANK") {
          const blanks = Array.isArray(q.blankIds)
            ? q.blankIds.map((blankId) => ({ blankId }))
            : [];
          html +=
            `<div class="stack" id="exercise-blank-inputs" style="gap:12px">` +
            blanks
              .map(
                (b) =>
                  `<label class="field"><span>Boşluk ${escapeHtml(b.blankId)}</span><input type="text" data-exercise-blank="${escapeHtml(b.blankId)}" placeholder="Cevap" style="padding:16px; border-radius:16px; min-height:56px"></label>`,
              )
              .join("") +
            `</div>`;
        }
      } else {
        html += `<div class="info-item"><dt>Soru metni</dt><dd>${escapeHtml(q.prompt ?? "—")}</dd></div>`;
        html += `<div class="info-item"><dt>Tip</dt><dd>${escapeHtml(type)}</dd></div>`;
        if (type === "MULTIPLE_CHOICE") {
          const opts = Array.isArray(q.options) ? q.options : [];
          const isMultiple = q.allowMultiple === true;
          html +=
            `<div class="stack" id="exercise-mc-options">` +
            opts
              .map(
                (o) =>
                  `<label class="field"><span><input type="${isMultiple ? "checkbox" : "radio"}" name="exercise-mc" value="${escapeHtml(o.id)}" data-exercise-opt> ${escapeHtml(o.text)}</span></label>`,
              )
              .join("") +
            `</div>`;
        } else if (type === "TRUE_FALSE") {
          html += `<div class="stack"><label class="field"><span><input type="radio" name="exercise-tf" value="true" data-exercise-tf> Doğru</span></label><label class="field"><span><input type="radio" name="exercise-tf" value="false" data-exercise-tf> Yanlış</span></label></div>`;
        } else if (type === "OPEN_ENDED") {
          html += `<label class="field"><span>Cevabınız</span><textarea id="exercise-oe-answer" rows="3" placeholder="Cevabınızı yazın…"></textarea></label>`;
        } else if (type === "MATCHING") {
          const opts = Array.isArray(q.options) ? q.options : [];
          const lefts = opts.filter((o) => o.matchGroup === "left");
          const rights = opts.filter((o) => o.matchGroup === "right");
          html += `<div class="form-grid" style="grid-template-columns:1fr 1fr; gap:12px;">`;
          html +=
            `<div><strong>Sol</strong>` +
            lefts
              .map((o) => `<div class="muted">${escapeHtml(o.text)} (${escapeHtml(o.id)})</div>`)
              .join("") +
            `</div>`;
          html +=
            `<div><strong>Sağ</strong>` +
            rights
              .map((o) => `<div class="muted">${escapeHtml(o.text)} (${escapeHtml(o.id)})</div>`)
              .join("") +
            `</div>`;
          html += `</div>`;
          html +=
            `<div class="stack" id="exercise-matching-inputs">` +
            lefts
              .map(
                (o) =>
                  `<label class="field"><span>${escapeHtml(o.text)} eşleşmesi</span><select data-exercise-match-left="${escapeHtml(o.id)}"><option value="">Seçin…</option>` +
                  rights
                    .map(
                      (r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.text)}</option>`,
                    )
                    .join("") +
                  `</select></label>`,
              )
              .join("") +
            `</div>`;
        } else if (type === "FILL_BLANK") {
          const blanks = Array.isArray(q.blankIds)
            ? q.blankIds.map((blankId) => ({ blankId }))
            : [];
          html +=
            `<div class="stack" id="exercise-blank-inputs">` +
            blanks
              .map(
                (b) =>
                  `<label class="field"><span>Boşluk ${escapeHtml(b.blankId)}</span><input type="text" data-exercise-blank="${escapeHtml(b.blankId)}" placeholder="Cevap"></label>`,
              )
              .join("") +
            `</div>`;
        }
      }
      // Store current version for submit
      if (
        renderToken !== exerciseQuestionRenderToken ||
        exerciseQuestions[currentExerciseQuestionIndex]?.questionVersionId !==
          renderedQuestionVersionId
      )
        return;
      container.dataset.questionVersionId = renderedQuestionVersionId;
      container.dataset.questionType = type;
      container.innerHTML = html;
      uiMotion.enter(container, `${exerciseSession?.id || ""}:${renderedQuestionVersionId}`);
      if (!exerciseQuestionTelemetry.has(q.questionVersionId)) {
        exerciseQuestionTelemetry.set(q.questionVersionId, {
          exposureStartedAt: new Date().toISOString(),
          answerStartedAt: null,
          hintUsed: false,
        });
      }
      syncExerciseDisclosures(container);
      if (isStudentLocal) {
        const cards = [...container.querySelectorAll("label.answer-card")];
        const allowMultiple = q.allowMultiple === true;
        cards.forEach((card, index) => {
          const input = card.querySelector("input");
          card.addEventListener("click", (event) => {
            event.preventDefault();
            if (exerciseBusy || exerciseAwaitingNext) return;
            if (allowMultiple) {
              input.checked = !input.checked;
              card.classList.toggle("selected", input.checked);
              card.setAttribute("aria-checked", String(input.checked));
              card.tabIndex = 0;
              recordExerciseQuestionInteraction(q.questionVersionId);
              syncExerciseSubmitAvailability();
              return;
            }
            input.checked = true;
            for (const c of cards) {
              const checked = c === card;
              c.classList.toggle("selected", checked);
              c.setAttribute("aria-checked", String(checked));
              c.tabIndex = checked ? 0 : -1;
            }
            recordExerciseQuestionInteraction(q.questionVersionId);
            syncExerciseSubmitAvailability();
          });
          card.addEventListener("keydown", (event) => {
            if (
              ["Enter", " ", "ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)
            ) {
              event.preventDefault();
              if (exerciseBusy || exerciseAwaitingNext) return;
              const delta = ["ArrowRight", "ArrowDown"].includes(event.key)
                ? 1
                : ["ArrowLeft", "ArrowUp"].includes(event.key)
                  ? -1
                  : 0;
              const target = cards[(index + delta + cards.length) % cards.length];
              if (allowMultiple) target.focus();
              else target.click();
              target.focus();
            }
          });
        });
        container.querySelector("#exercise-prompt")?.focus({ preventScroll: true });
      }
      exerciseAwaitingNext = false;
      $("exercise-attempt-error").classList.add("hidden");
      if (!exerciseBusy) setExerciseSubmitButtonState(false, "Cevabı kontrol et");
      const previous = exerciseAttempts.get(q.questionVersionId);
      const isRetrying = exerciseRetryingQuestionVersionId === q.questionVersionId;
      if (previous && !isRetrying) showExerciseFeedback(previous);
      if (isRetrying) exerciseRetryingQuestionVersionId = null;
      syncExerciseSubmitAvailability();
    } catch (err) {
      const message = isDailyTrainingExercise()
        ? formatDailyTrainingError(err)
        : "Soru yüklenemedi. Bağlantını kontrol edip tekrar dene.";
      container.innerHTML = `<p class="error">${escapeHtml(message)}</p>`;
      syncExerciseSubmitAvailability();
    }
  })();
}
function lockExerciseInputs(locked) {
  $("exercise-current-question")
    .querySelectorAll("input, textarea, select")
    .forEach((el) => {
      el.disabled = locked;
    });
  $("exercise-current-question")
    .querySelectorAll("label.answer-card")
    .forEach((el) => {
      el.setAttribute("aria-disabled", String(locked));
      if (locked) {
        if (!el.dataset.enabledTabIndex) el.dataset.enabledTabIndex = el.tabIndex;
        el.tabIndex = -1;
      } else {
        el.tabIndex = Number(el.dataset.enabledTabIndex ?? 0);
        delete el.dataset.enabledTabIndex;
      }
    });
}
function syncExerciseDisclosures(root) {
  root.querySelectorAll("details[data-exercise-disclosure]").forEach((details) => {
    const summary = details.querySelector("[data-exercise-disclosure-summary]");
    if (!summary) return;
    const sync = () => summary.setAttribute("aria-expanded", String(details.open));
    details.addEventListener("toggle", () => {
      sync();
      if (details.open) {
        const questionId = root.dataset.questionVersionId;
        const telemetry = questionId ? exerciseQuestionTelemetry.get(questionId) : null;
        if (telemetry) telemetry.hintUsed = true;
      }
    });
    sync();
  });
}
function recordExerciseQuestionInteraction(questionVersionId) {
  const telemetry = exerciseQuestionTelemetry.get(questionVersionId);
  if (telemetry && !telemetry.answerStartedAt) {
    telemetry.answerStartedAt = new Date().toISOString();
  }
}
function pauseExerciseQuestionClock(pausedAt) {
  const questionId = $("exercise-current-question")?.dataset.questionVersionId;
  const telemetry = questionId ? exerciseQuestionTelemetry.get(questionId) : null;
  if (telemetry) telemetry.pausedAt = pausedAt;
}
function resumeExerciseQuestionClock(resumedAt) {
  const questionId = $("exercise-current-question")?.dataset.questionVersionId;
  const telemetry = questionId ? exerciseQuestionTelemetry.get(questionId) : null;
  const pausedAt = Number(telemetry?.pausedAt);
  if (!telemetry || !Number.isFinite(pausedAt)) return;
  const pausedDuration = Math.max(0, Math.min(24 * 60 * 60 * 1000, resumedAt - pausedAt));
  for (const key of ["exposureStartedAt", "answerStartedAt"]) {
    if (!telemetry[key]) continue;
    const startedAt = Date.parse(telemetry[key]);
    if (Number.isFinite(startedAt))
      telemetry[key] = new Date(startedAt + pausedDuration).toISOString();
  }
  delete telemetry.pausedAt;
}
function exerciseFeedbackText(feedback) {
  if (typeof feedback === "string") {
    const text = feedback.trim();
    return /^(Bu kez olmadı|Bu defa olmadı|Tekrar düşün)\.?$/.test(text) ? "" : feedback;
  }
  if (!feedback || typeof feedback !== "object") return "";
  const explanation = typeof feedback.explanation === "string" ? feedback.explanation.trim() : "";
  if (explanation) return explanation;
  const message = typeof feedback.message === "string" ? feedback.message.trim() : "";
  if (!message || /^(Bu kez olmadı|Bu defa olmadı|Tekrar düşün)\.?$/.test(message)) {
    return "";
  }
  return message;
}

function exerciseMultipleChoiceOptionIds(answer) {
  if (Array.isArray(answer)) return answer.filter((value) => typeof value === "string");
  if (!answer || typeof answer !== "object") return [];
  if (Array.isArray(answer.correctOptionIds)) {
    return answer.correctOptionIds.filter((value) => typeof value === "string");
  }
  if (Array.isArray(answer.answers)) {
    return answer.answers.filter((value) => typeof value === "string");
  }
  return [];
}

function clearExerciseAnswerFeedback() {
  $("exercise-current-question")
    ?.querySelectorAll("label.answer-card")
    .forEach((card) => card.classList.remove("correct", "wrong"));
}

function applyExerciseAnswerFeedback(data, question) {
  clearExerciseAnswerFeedback();
  const container = $("exercise-current-question");
  if (
    !container ||
    !question ||
    question.type !== "MULTIPLE_CHOICE" ||
    typeof data.isCorrect !== "boolean" ||
    (container.dataset?.questionVersionId &&
      container.dataset.questionVersionId !== data.questionVersionId)
  )
    return;

  const selectedIds = new Set(exerciseMultipleChoiceOptionIds(data.answer));
  const revealedAnswer = data.correctAnswer ?? data.revealedAnswer ?? data.feedback?.revealedAnswer;
  const correctIds = new Set(exerciseMultipleChoiceOptionIds(revealedAnswer));
  if (!selectedIds.size && data.isCorrect === false && !correctIds.size) return;

  container.querySelectorAll("label.answer-card").forEach((card) => {
    const optionId = card.querySelector("input")?.value;
    if (!optionId) return;
    if (correctIds.has(optionId) || (data.isCorrect === true && selectedIds.has(optionId))) {
      card.classList.add("correct");
    } else if (data.isCorrect === false && selectedIds.has(optionId)) {
      card.classList.add("wrong");
    }
  });
}

function showExerciseFeedback(data) {
  const el = $("exercise-attempt-feedback");
  const question = exerciseQuestions.find((q) => q.questionVersionId === data.questionVersionId);
  const pending = data.isCorrect === null;
  const kind = pending ? "pending" : data.isCorrect === true ? "correct" : "wrong";
  const secondWrong = data.isCorrect === false && Number(data.responseOrder) > 1;
  const firstWrong = data.isCorrect === false && !secondWrong;
  const title = pending
    ? "⌛ Değerlendirme bekleniyor"
    : data.isCorrect === true
      ? "✓ Güzel yakaladın."
      : secondWrong
        ? "Bu defa olmadı."
        : "Tekrar düşün.";
  const event = exerciseGamification?.recentPointEvents?.find(
    (e) => e.sourceType === "ATTEMPT" && e.sourceId === data.id,
  );
  const pointsLabel = "GP";
  const correctAnswer =
    secondWrong && data.correctAnswer != null
      ? `<div>Doğru cevap: ${escapeHtml(exerciseAnswerLabel(data.correctAnswer, question))}</div>`
      : "";
  const feedbackText = exerciseFeedbackText(data.feedback);
  const duplicateSuccessMessage =
    data.isCorrect === true && /^(?:✓\s*)?Güzel yakaladın[.!]?$/iu.test(feedbackText.trim());
  const feedbackState = secondWrong ? "final-wrong" : firstWrong ? "retry" : "";
  el.className = `feedback-panel ${kind}${feedbackState ? ` ${feedbackState}` : ""}`;
  applyExerciseAnswerFeedback(data, question);
  const disclosureSuffix = String(data.questionVersionId).replace(/[^a-zA-Z0-9_-]/g, "-");
  el.innerHTML = `<div class="feedback-panel-summary"><strong>${title}</strong><span id="exercise-feedback-gp" class="feedback-panel-points">${event ? `+${event.points} ${pointsLabel}` : ""}</span>${data.rawScore != null ? `<span class="feedback-panel-score">Puan: ${Number(data.rawScore).toFixed(2)}</span>` : ""}</div>${feedbackText && !duplicateSuccessMessage ? `<div>${escapeHtml(feedbackText)}</div>` : ""}${correctAnswer}${question?.explanation ? `<details class="exercise-explanation" data-exercise-disclosure><summary data-exercise-disclosure-summary aria-controls="exercise-explanation-${disclosureSuffix}">Kısa açıklamayı göster</summary><p id="exercise-explanation-${disclosureSuffix}">${escapeHtml(question.explanation)}</p></details>` : ""}`;
  syncExerciseDisclosures(el);
  el.style.display = "block";
  uiMotion.enter(el, data.id);
  exerciseAwaitingNext = true;
  lockExerciseInputs(true);
  setExerciseSubmitButtonState(
    false,
    firstWrong
      ? "Tekrar Cevapla"
      : currentExerciseQuestionIndex < exerciseQuestions.length - 1
        ? "Devam Et"
        : "Tamamla",
  );
}

function exerciseAnswerLabel(answer, question) {
  const values = Array.isArray(answer)
    ? answer
    : answer && typeof answer === "object"
      ? Array.isArray(answer.correctOptionIds)
        ? answer.correctOptionIds
        : Array.isArray(answer.answers)
          ? answer.answers
          : answer.answer != null && ["string", "number"].includes(typeof answer.answer)
            ? [answer.answer]
            : []
      : answer == null
        ? []
        : [answer];
  const options = Array.isArray(question?.options) ? question.options : [];
  return values
    .map((value) => options.find((option) => option.id === value)?.text ?? String(value))
    .join(", ");
}

function readExerciseAnswer(container) {
  const type = container.dataset.questionType;
  if (type === "MULTIPLE_CHOICE") {
    const selected = Array.from(
      container.querySelectorAll("[data-exercise-opt]:checked"),
      (el) => el.value,
    );
    return selected.length ? selected : undefined;
  }
  if (type === "TRUE_FALSE") {
    const selected = container.querySelector("[data-exercise-tf]:checked");
    return selected ? selected.value === "true" : undefined;
  }
  if (type === "OPEN_ENDED") {
    return container.querySelector("#exercise-oe-answer")?.value.trim() || undefined;
  }
  if (type === "MATCHING" || type === "FILL_BLANK") {
    const attribute = type === "MATCHING" ? "data-exercise-match-left" : "data-exercise-blank";
    const inputs = container.querySelectorAll(`[${attribute}]`);
    if (!inputs.length) return undefined;
    const answer = {};
    for (const input of inputs) {
      const value = input.value.trim();
      if (!value) return undefined;
      answer[input.getAttribute(attribute)] = value;
    }
    return answer;
  }
  return undefined;
}

function syncExerciseSubmitAvailability() {
  const button = $("exercise-submit-attempt");
  if (!button) return;
  const container = $("exercise-current-question");
  const questionId = container?.dataset?.questionVersionId;
  button.disabled = !(
    !exerciseLoading &&
    !exerciseBusy &&
    exerciseSession?.status === "IN_PROGRESS" &&
    questionId &&
    questionId === exerciseQuestions[currentExerciseQuestionIndex]?.questionVersionId &&
    (exerciseAwaitingNext || readExerciseAnswer(container) !== undefined)
  );
}

async function handleExerciseSubmitAttempt() {
  const container = $("exercise-current-question");
  const errEl = $("exercise-attempt-error");
  if (
    !container ||
    !exerciseSession ||
    exerciseBusy ||
    exerciseLoading ||
    exerciseSession.status !== "IN_PROGRESS"
  )
    return;
  if (exerciseAwaitingNext) {
    const currentQuestionId = container.dataset.questionVersionId;
    const latest = currentQuestionId ? exerciseAttempts.get(currentQuestionId) : null;
    if (latest?.isCorrect === false && Number(latest.responseOrder) === 1) {
      exerciseRetryingQuestionVersionId = currentQuestionId;
      const telemetry = currentQuestionId ? exerciseQuestionTelemetry.get(currentQuestionId) : null;
      if (telemetry) {
        telemetry.exposureStartedAt = new Date().toISOString();
        telemetry.answerStartedAt = null;
        delete telemetry.pausedAt;
      }
      exerciseAwaitingNext = false;
      lockExerciseInputs(false);
      container.querySelectorAll("input, textarea, select").forEach((input) => {
        if (input.type === "radio" || input.type === "checkbox") input.checked = false;
        else if (input.tagName === "SELECT") input.value = "";
        else input.value = "";
      });
      container.querySelectorAll("label.answer-card").forEach((card) => {
        card.classList.remove("selected", "correct", "wrong");
        card.setAttribute("aria-checked", "false");
        card.tabIndex = 0;
      });
      $("exercise-attempt-feedback").style.display = "none";
      setExerciseSubmitButtonState(false, "Cevabı kontrol et");
      syncExerciseSubmitAvailability();
      return;
    }
    if (currentExerciseQuestionIndex === exerciseQuestions.length - 1) {
      await handleExerciseComplete();
      return;
    }
    currentExerciseQuestionIndex++;
    renderExerciseQuestion();
    return;
  }
  errEl.classList.add("hidden");
  const questionVersionId = container.dataset.questionVersionId;
  if (
    !questionVersionId ||
    questionVersionId !== exerciseQuestions[currentExerciseQuestionIndex]?.questionVersionId
  )
    return;
  const answer = readExerciseAnswer(container);
  if (answer === undefined) {
    if (errEl) {
      errEl.textContent = "Cevap biçimi geçersiz. Lütfen tekrar dene.";
      errEl.classList.remove("hidden");
    }
    return;
  }

  const btn = $("exercise-submit-attempt");
  exerciseBusy = true;
  setExerciseSubmitButtonState(true, "Cevap kontrol ediliyor…");
  lockExerciseInputs(true);
  const sessionId = exerciseSession.id;
  const previousAttempt = exerciseAttempts.get(questionVersionId);
  const telemetry = exerciseQuestionTelemetry.get(questionVersionId) || {
    exposureStartedAt: new Date().toISOString(),
    answerStartedAt: null,
    hintUsed: false,
  };
  const answerStartedAt = telemetry.answerStartedAt || undefined;
  telemetry.hintUsed =
    telemetry.hintUsed ||
    Array.from(container.querySelectorAll("details.exercise-hint")).some((details) => details.open);
  exerciseQuestionTelemetry.set(questionVersionId, telemetry);
  const retrying =
    previousAttempt?.isCorrect === false && Number(previousAttempt.responseOrder) === 1;
  if (isPlatformUser === false && typeof recordPilotTelemetry === "function")
    recordPilotTelemetry("QUESTION_ATTEMPTED", { sessionId, questionVersionId });
  // Reuse the exact logical request after an uncertain network failure.
  const retry =
    exerciseRequest?.sessionId === sessionId &&
    exerciseRequest?.questionVersionId === questionVersionId;
  if (!retry)
    exerciseRequest = {
      sessionId,
      questionVersionId,
      answer,
      clientAttemptId: crypto.randomUUID(),
      exposureStartedAt: telemetry.exposureStartedAt,
      answerStartedAt,
      hintUsed: telemetry.hintUsed,
      isFinal: retrying,
    };
  try {
    let data;
    if (retry && isPlatformUser === false) {
      const session = await fetchStudentExercise(sessionId);
      data = latestExerciseAttempt(
        session.attempts,
        questionVersionId,
        exerciseRequest?.clientAttemptId,
      );
    }
    if (!data) {
      const {
        clientAttemptId,
        answer: submittedAnswer,
        exposureStartedAt,
        answerStartedAt: submittedAnswerStartedAt,
        hintUsed: submittedHintUsed,
        isFinal: submittedIsFinal,
      } = exerciseRequest;
      const response = await exerciseApi(
        `/questions/${encodeURIComponent(questionVersionId)}/attempts`,
        {
          method: "POST",
          body: JSON.stringify({
            sessionId,
            answer: submittedAnswer,
            clientAttemptId,
            exposureStartedAt,
            answerStartedAt: submittedAnswerStartedAt,
            hintUsed: submittedHintUsed,
            isFinal: submittedIsFinal,
          }),
        },
      );
      // A replay can return 409: reconcile from the server, never manufacture success.
      if (response.status === 409 && isPlatformUser === false) {
        const session = await fetchStudentExercise(sessionId);
        data = latestExerciseAttempt(session.attempts, questionVersionId, clientAttemptId);
        if (!data) await parseResponse(response);
      } else data = await parseResponse(response);
    }
    if (!data?.id || ![true, false, null].includes(data.isCorrect))
      throw new Error("Geçersiz cevap yanıtı");
    exerciseAttempts.set(questionVersionId, data);
    exerciseRequest = null;
    if (isPlatformUser === false && typeof recordPilotTelemetry === "function")
      recordPilotTelemetry("QUESTION_ANSWERED", { sessionId, questionVersionId });
    showExerciseFeedback(data);
    if (isPlatformUser === false) {
      void refreshExerciseGamification().then(() => {
        if (
          exerciseSession?.id === sessionId &&
          exerciseAwaitingNext &&
          exerciseQuestions[currentExerciseQuestionIndex]?.questionVersionId === questionVersionId
        ) {
          const event = exerciseGamification?.recentPointEvents?.find(
            (e) => e.sourceType === "ATTEMPT" && e.sourceId === data.id,
          );
          const gp = $("exercise-feedback-gp");
          const pointsLabel = "GP";
          if (gp) gp.textContent = event ? "+" + event.points + " " + pointsLabel : "";
          // Ara cevaplar yalnızca inline mikro feedback gösterir; kutlama
          // günlük antrenman/başarı tamamlanmasına ayrılır.
        }
      });
    }
  } catch (err) {
    if (isPremiumLimitError(err)) {
      errEl.textContent = "Günlük ücretsiz soru hakkın doldu.";
      errEl.classList.remove("hidden");
      exerciseRequest = null;
      lockExerciseInputs(false);
      setExerciseSubmitButtonState(false, "Cevabı kontrol et");
      return;
    }
    errEl.textContent = isDailyTrainingExercise()
      ? formatDailyTrainingError(err)
      : formatExerciseSubmissionError(err);
    errEl.classList.remove("hidden");
    setExerciseSubmitButtonState(false, "Tekrar dene");
    lockExerciseInputs(exerciseRequest !== null);
  } finally {
    exerciseBusy = false;
    syncExerciseSubmitAvailability();
    btn.removeAttribute("aria-busy");
    btn.querySelector(".btn-spinner")?.classList.add("hidden");
  }
}
async function handleExerciseComplete() {
  if (!exerciseSession || exerciseBusy || exerciseSession.status !== "IN_PROGRESS") return;
  exerciseBusy = true;
  let completionConfirmed = false;
  const student = isPlatformUser === false;
  const originalSession = exerciseSession;
  const originalNode = activeLearningStepNode;
  const scope = insightScope();
  const revision = learningPathNavigationRevision;
  const daily = student && isDailyTrainingExercise();
  const timesGuidedCompletion = Boolean(
    student &&
    !daily &&
    (exerciseSession?.learningStepId || originalSession.learningStepId || originalNode?.id) &&
    !originalSession.assignmentId &&
    originalSession.deviceInfo?.source !== "INDEPENDENT_TRAINING",
  );
  const isCurrent = () =>
    scope === insightScope() &&
    revision === learningPathNavigationRevision &&
    exerciseSession?.id === originalSession.id;
  const btn = $(student ? "exercise-submit-attempt" : "exercise-complete-btn");
  const errEl = $(student ? "exercise-attempt-error" : "exercise-complete-error");
  errEl.classList.add("hidden");
  if (student) setExerciseSubmitButtonState(true, "Tamamlanıyor…");
  else {
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    btn.textContent = "Tamamlanıyor…";
  }
  try {
    if (timesGuidedCompletion) {
      beginLearningPathTiming();
      markLearningPathTiming("completion-request-start");
    }
    // The completion POST is authoritative. Avoid a redundant preflight GET
    // on the normal path; if its response is lost, the recovery read below
    // still reconciles the server's final session state.
    const fastReadingMeasurement = currentFastReadingMeasurement(originalSession);
    const completionBody =
      fastReadingMeasurement?.completed && Number.isInteger(fastReadingMeasurement.durationMs)
        ? { readingDurationMs: fastReadingMeasurement.durationMs }
        : {};
    const completed = await parseResponse(
      await exerciseApi(`/exercise-sessions/${encodeURIComponent(exerciseSession.id)}/complete`, {
        method: "POST",
        body: JSON.stringify(completionBody),
      }),
    );
    if (!isCurrent()) return;
    exerciseSession = completed;
    completionConfirmed = exerciseSession?.status === "COMPLETED";
    if (!completionConfirmed) throw new Error("Tamamlanma durumu doğrulanamadı");
    if (timesGuidedCompletion) markLearningPathCompletionConfirmed();

    if (student && typeof recordPilotTelemetry === "function") {
      try {
        recordPilotTelemetry(
          "EXERCISE_COMPLETED",
          { sessionId: exerciseSession.id },
          daily ? "training-completed" : "exercise-completed",
        );
        if (exerciseSession.assessmentId)
          recordPilotTelemetry(
            "ASSESSMENT_COMPLETED",
            { sessionId: exerciseSession.id },
            "placement-completed",
          );
      } catch {
        // Telemetry is best effort and must not block the learning path.
      }
    }

    if (await finishGuidedExerciseCompletion(originalSession, originalNode, isCurrent, daily))
      return;

    if (student && !daily) {
      const isAssessment = Boolean(exerciseSession.assessmentId);
      const beforeBadges = new Set((exerciseGamification?.badges || []).map((badge) => badge.id));
      const gamification = await refreshExerciseGamification();
      const freshBadges = insightNewAwards.get(insightsIdentity) || new Set();
      const newBadge = (gamification?.badges || []).find(
        (badge) => !beforeBadges.has(badge.id) || freshBadges.has(badge.id),
      );
      const pointsLabel = "toplam GP";
      const reward = [
        gamification ? gamification.totalPoints + " " + pointsLabel : "",
        gamification ? "🔥 " + gamification.currentDays + " günlük seri" : "",
        newBadge ? "🏆 " + newBadge.name : "",
      ]
        .filter(Boolean)
        .join(" · ");
      showCelebration({
        icon: newBadge ? "🏆" : "🎉",
        eyebrow: newBadge
          ? "YENİ BAŞARI"
          : isAssessment
            ? "DEĞERLENDİRME TAMAMLANDI"
            : "ÇALIŞMA TAMAMLANDI",
        title: newBadge
          ? "Başarıyı kazandın!"
          : isAssessment
            ? "Değerlendirme tamamlandı!"
            : "Harika, çalışmayı tamamladın!",
        detail: newBadge
          ? newBadge.description || "Emeğin görünür oldu."
          : isAssessment
            ? "Sonuçların kaydedildi; Ölçme ve Değerlendirme alanından inceleyebilirsin."
            : exerciseMode === "activity"
              ? "Bağımsız antrenmanın kaydedildi."
              : "Çalışman kaydedildi.",
        reward,
        kind: newBadge ? "badge" : "completion",
        major: Boolean(newBadge || isAssessment),
        duration: newBadge || isAssessment ? 2200 : 1400,
        key: "completion-" + exerciseSession.id,
      });
    }
    if (daily) {
      const dailySession = await fetchDailyTraining(dailyTrainingSessionId);
      dailyTrainingSummary = dailySession;
      const next = nextDailyTrainingItem(dailySession);
      if (next) {
        rememberDailyTrainingState({
          id: dailyTrainingSessionId,
          exerciseSessionId: next.exerciseSessionId,
        });
        exerciseRequestedSessionId = next.exerciseSessionId;
        rememberExerciseSession(null);
        resetExerciseState();
        exerciseBusy = false;
        await loadExercisePage();
        return;
      }
      rememberDailyTrainingState({ id: dailyTrainingSessionId });
      rememberExerciseSession(null);
      exerciseSession = null;
      resetExerciseState();
      renderExerciseSession();
      $("exercise-completion-title")?.focus();
      return;
    }
    renderExerciseSession();
    $("exercise-completion-title")?.focus();
  } catch (error) {
    // The completion endpoint can finish the authoritative session update
    // before a response or a non-critical follow-up operation fails. Re-read
    // the session before showing a failure so a lost response does not turn a
    // completed exercise into a misleading retry prompt.
    if (!isCurrent()) return;
    if (!completionConfirmed && student && exerciseSession?.id) {
      try {
        const reconciled = await fetchStudentExercise(exerciseSession.id);
        if (!isCurrent()) return;
        if (reconciled?.status === "COMPLETED") {
          exerciseSession = reconciled;
          completionConfirmed = true;
          if (timesGuidedCompletion) markLearningPathCompletionConfirmed();
        }
      } catch {
        // Keep the original failure when the authoritative status cannot be
        // read back.
      }
    }
    if (completionConfirmed) {
      if (await finishGuidedExerciseCompletion(originalSession, originalNode, isCurrent, daily))
        return;
      exerciseAwaitingNext = true;
      try {
        renderExerciseSession();
        $("exercise-completion-title")?.focus();
      } catch {
        errEl.textContent = isDailyTrainingExercise()
          ? "Günlük antrenman tamamlandı; sonucu görmek için sayfayı yenileyebilirsin."
          : "Alıştırma tamamlandı; sonucu görmek için sayfayı yenileyebilirsin.";
        errEl.classList.remove("hidden");
      }
      return;
    }
    errEl.textContent = isDailyTrainingExercise()
      ? "Günlük antrenman tamamlanamadı. Cevapların kaydedildi; tekrar dene."
      : formatExerciseCompletionError(error);
    errEl.classList.remove("hidden");
    exerciseAwaitingNext = true;
  } finally {
    exerciseBusy = false;
    if (student) {
      setExerciseSubmitButtonState(false, "Tekrar dene");
      syncExerciseSubmitAvailability();
    } else {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      btn.textContent = "Oturumu Tamamla";
    }
  }
}
function setupExerciseEvents() {
  setupFastReadingMeasurementEvents();
  $("start-daily-training")?.addEventListener("click", () => void window.startDailyTraining());
  $("today-training-retry")?.addEventListener("click", () => void loadToday());
  $("learning-path-retry")?.addEventListener("click", () => void loadLearningPath());
  $("learning-path-transition-retry")?.addEventListener("click", retryLearningPathTransition);
  $("training-activities-grid")?.addEventListener("click", (event) => {
    const target =
      event.target instanceof Element
        ? event.target.closest("[data-training-activity-start]")
        : null;
    const activityId = target?.getAttribute("data-training-activity-start");
    const resumeSessionId = target?.getAttribute("data-training-activity-session") || null;
    if (activityId && !target.hasAttribute("disabled"))
      void startTrainingActivity(activityId, resumeSessionId);
  });
  $("training-activities-status")?.addEventListener("click", (event) => {
    const target =
      event.target instanceof Element
        ? event.target.closest("[data-training-empty-learning-path]")
        : null;
    if (target) returnToLearningPathFromTrainingEmpty();
  });
  $("training-activities-status")?.addEventListener("click", (event) => {
    const target =
      event.target instanceof Element
        ? event.target.closest("[data-training-activities-retry]")
        : null;
    if (target) void loadTrainingActivities();
  });
  $("exercise-back-btn").addEventListener("click", returnToExercisePath);
  $("exercise-retry-load").addEventListener("click", () => void loadExercisePage());
  const createBtn = $("exercise-create-btn");
  if (createBtn) createBtn.addEventListener("click", handleExerciseCreate);
  const refreshBtn = $("exercise-refresh-templates-btn");
  if (refreshBtn)
    refreshBtn.addEventListener("click", () => {
      void populateExerciseTemplateVersionSelect();
      void populateExerciseStudentSelect();
    });
  const completeBtn = $("exercise-complete-btn");
  if (completeBtn) completeBtn.addEventListener("click", handleExerciseComplete);
  const loadQBtn = $("exercise-load-questions-btn");
  if (loadQBtn) loadQBtn.addEventListener("click", () => void loadExerciseQuestions());
  const submitBtn = $("exercise-submit-attempt");
  if (submitBtn) submitBtn.addEventListener("click", handleExerciseSubmitAttempt);
  const question = $("exercise-current-question");
  const handleExerciseQuestionInteraction = () => {
    const questionVersionId = question?.dataset.questionVersionId;
    if (questionVersionId) recordExerciseQuestionInteraction(questionVersionId);
    syncExerciseSubmitAvailability();
  };
  question?.addEventListener("input", handleExerciseQuestionInteraction);
  question?.addEventListener("change", handleExerciseQuestionInteraction);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pauseExerciseQuestionClock(Date.now());
    else resumeExerciseQuestionClock(Date.now());
  });
  window.addEventListener("pagehide", () => pauseExerciseQuestionClock(Date.now()));
  window.addEventListener("pageshow", () => resumeExerciseQuestionClock(Date.now()));
  const prevBtn = $("exercise-prev-question");
  if (prevBtn)
    prevBtn.addEventListener("click", () => {
      if (currentExerciseQuestionIndex > 0) {
        currentExerciseQuestionIndex--;
        renderExerciseQuestion();
      }
    });
  const nextBtn = $("exercise-next-question");
  if (nextBtn)
    nextBtn.addEventListener("click", () => {
      if (currentExerciseQuestionIndex < exerciseQuestions.length - 1) {
        currentExerciseQuestionIndex++;
        renderExerciseQuestion();
      }
    });
  $("exercise-learning-path-navigation")?.addEventListener("click", (event) => {
    if (event.target.closest("[data-learning-path-previous]")) {
      void navigateLearningPathExerciseAdjacent("previous");
    } else if (event.target.closest("[data-learning-path-next]")) {
      void navigateLearningPathExerciseAdjacent("next");
    }
  });
}

function setupPremiumExperienceEvents() {
  document.addEventListener("click", (event) => {
    const target =
      event.target instanceof Element ? event.target.closest("[data-premium-action]") : null;
    if (!target) return;
    const action = target.getAttribute("data-premium-action");
    if (action === "OPEN_BILLING_ACCOUNT") {
      event.preventDefault();
      if (!isPersonalBillingUser && !isOrganizationAdminUser) return;
      const dialog = $("premium-paywall-dialog");
      if (dialog?.open) dialog.close();
      navigate("billing-account");
      return;
    }
    if (action !== "OPEN_PREMIUM_INFO") return;
    event.preventDefault();
    if (!isPersonalBillingUser) return;
    const dialog = $("premium-paywall-dialog");
    if (dialog?.open) dialog.close();
    recordPremiumTelemetry("PREMIUM_CTA_CLICKED");
    navigate("premium-info");
  });

  const closePaywall = () => {
    const dialog = $("premium-paywall-dialog");
    if (dialog?.open) dialog.close();
    else dialog?.classList.add("hidden");
  };
  $("premium-paywall-close")?.addEventListener("click", closePaywall);
  $("premium-paywall-close-secondary")?.addEventListener("click", closePaywall);
  $("premium-info-back")?.addEventListener("click", () => navigate("dashboard"));
  $("billing-account-back")?.addEventListener("click", () =>
    navigate(isOrganizationAdminUser ? "organization-dashboard" : "premium-info"),
  );
  $("premium-checkout-start")?.addEventListener("click", () => void startPremiumSandboxCheckout());
  $("billing-account-checkout-start")?.addEventListener(
    "click",
    () =>
      void startPremiumSandboxCheckout({
        account: true,
        start: $("billing-account-checkout-start"),
        status: $("billing-account-state"),
        feedback: $("billing-account-management"),
      }),
  );
  $("premium-subscription-cancel")?.addEventListener("click", () =>
    openBillingCancellationDialog(),
  );
  $("billing-account-cancel")?.addEventListener("click", openBillingCancellationDialog);
  $("billing-account-refresh")?.addEventListener("click", () => void loadBillingAccount());
  $("billing-organization-plan-save")?.addEventListener(
    "click",
    () => void updateOrganizationPlan(),
  );
  $("billing-cancel-close")?.addEventListener("click", closeBillingCancellationDialog);
  $("billing-cancel-secondary")?.addEventListener("click", closeBillingCancellationDialog);
  $("billing-cancel-confirm")?.addEventListener("click", () => void submitBillingCancellation());
  $("billing-cancel-dialog")?.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeBillingCancellationDialog();
  });
  window.addEventListener("focus", () => {
    if (!$("page-billing-account")?.classList.contains("hidden")) void loadBillingAccount();
  });
}

function setupCelebrationEvents() {
  document.addEventListener(
    "pointerdown",
    () => {
      rewardAudioPrimed = true;
    },
    { once: true },
  );
  document.addEventListener(
    "keydown",
    () => {
      rewardAudioPrimed = true;
    },
    { once: true },
  );
  $("celebration-close")?.addEventListener("click", hideCelebration);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$("celebration-layer")?.classList.contains("hidden"))
      hideCelebration();
  });
  const toggle = $("sound-effects-toggle");
  if (toggle) {
    toggle.checked = soundEffectsEnabled();
    toggle.addEventListener("change", () => {
      localStorage.setItem(STORAGE_KEYS.soundEffects, String(toggle.checked));
      rewardAudioPrimed = true;
      if (toggle.checked) playRewardSound("success");
    });
  }
}

async function populateContentFormTenantSelect() {
  const select = $("content-form-tenant");
  select.innerHTML = `<option value="">Kurum seçin…</option>`;
  try {
    const res = await fetch("/admin/tenants?page=1&pageSize=100", {
      headers: authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId),
    });
    const body = await parseResponse(res);
    const options = body.items
      .map(
        (t) =>
          `<option value="${t.id}">${escapeHtml(t.name)} (${tenantTypeLabel(t.type)})</option>`,
      )
      .join("");
    select.innerHTML = options
      ? `<option value="">Kurum seçin…</option>${options}`
      : `<option value="">Kurum bulunamadı</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Kurumlar yüklenemedi</option>`;
  }
}

function openContentForm(mode, content = null) {
  contentFormMode = mode;
  contentEditingId = content?.id ?? null;
  $("content-form-title").textContent = mode === "create" ? "Yeni İçerik" : "İçeriği düzenle";

  const isCreate = mode === "create";
  $("content-form-scope-field").classList.toggle("hidden", !isCreate);
  $("content-form-type-field").classList.toggle("hidden", !isCreate);
  $("content-form-status-field").classList.toggle("hidden", !isCreate);

  if (isCreate) {
    $("content-form-scope").value = "GLOBAL";
    $("content-form-tenant-field").classList.add("hidden");
    $("content-form-tenant").innerHTML = `<option value="">Kurum seçin…</option>`;
    $("content-form-type").innerHTML = `<option value="">Tür seçin…</option>`;
    for (const [value, label] of Object.entries(CONTENT_TYPE_LABELS)) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label;
      $("content-form-type").appendChild(opt);
    }
    $("content-form-title-input").value = "";
    $("content-form-difficulty").value = "";
    $("content-form-status").value = "DRAFT";
    $("content-form-skill").value = "";
    $("content-form-body").value = "";
    $("content-form-metadata").value = "";
    void populateContentFormTenantSelect();
    void populateContentFormSkillSelect();
  } else if (content) {
    $("content-form-title-input").value = content.title ?? "";
    $("content-form-difficulty").value = content.difficulty ?? "";
    $("content-form-body").value = "";
    $("content-form-metadata").value = "";
    $("content-form-skill").value = "";
  }

  $("content-form-error").classList.add("hidden");
  $("content-form-modal").classList.remove("hidden");
  $("content-form-title-input").focus();
}

function closeContentForm() {
  $("content-form-modal").classList.add("hidden");
}

function setContentFormLoading(isLoading) {
  setAsyncButtonState($("content-form-submit"), isLoading, "Kaydediliyor…");
}

async function submitContentForm(event) {
  event.preventDefault();
  const errorEl = $("content-form-error");
  errorEl.classList.add("hidden");

  const title = $("content-form-title-input").value.trim();
  const difficulty = Number($("content-form-difficulty").value);

  if (!title) {
    errorEl.textContent = "İçerik başlığı gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (!Number.isFinite(difficulty) || difficulty < 0 || difficulty > 1) {
    errorEl.textContent = "Zorluk 0 ile 1 arasında bir sayı olmalıdır.";
    errorEl.classList.remove("hidden");
    return;
  }

  const isCreate = contentFormMode === "create";
  const payload = { title, difficulty };

  if (isCreate) {
    const scope = $("content-form-scope").value;
    const type = $("content-form-type").value;
    if (!type) {
      errorEl.textContent = "Tür gereklidir.";
      errorEl.classList.remove("hidden");
      return;
    }
    if (scope === "TENANT" && !$("content-form-tenant").value) {
      errorEl.textContent = "Kurum kapsamı için kurum seçilmelidir.";
      errorEl.classList.remove("hidden");
      return;
    }
    payload.type = type;
    payload.status = $("content-form-status").value;
    const metadataText = $("content-form-metadata").value.trim();
    if (metadataText) {
      try {
        const metadata = JSON.parse(metadataText);
        if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
          throw new Error("Metadata bir JSON nesnesi olmalı.");
        }
        payload.metadata = metadata;
      } catch (err) {
        errorEl.textContent = err.message || "Metadata JSON biçimi geçersiz.";
        errorEl.classList.remove("hidden");
        return;
      }
    } else {
      payload.metadata = null;
    }
    if (scope === "TENANT") {
      payload.tenantId = $("content-form-tenant").value;
    } else {
      payload.tenantId = null;
    }
  }

  setContentFormLoading(true);
  try {
    const res = isCreate
      ? await contentApi("/contents", { method: "POST", body: JSON.stringify(payload) })
      : await contentApi(`/contents/${encodeURIComponent(contentEditingId)}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
    const saved = await parseResponse(res);
    if (isCreate) {
      const skillId = $("content-form-skill").value;
      if (skillId) {
        const skillRes = await contentApi(`/contents/${encodeURIComponent(saved.id)}/skills`, {
          method: "PUT",
          body: JSON.stringify({ skillIds: [skillId] }),
        });
        await parseResponse(skillRes);
      }
      const body = $("content-form-body").value.trim();
      if (body) {
        const versionRes = await contentApi(`/contents/${encodeURIComponent(saved.id)}/versions`, {
          method: "POST",
          body: JSON.stringify({ body }),
        });
        await parseResponse(versionRes);
      }
    }
    closeContentForm();
    contentPage = 1;
    await loadContents();
  } catch (err) {
    errorEl.textContent = err.message || "Kayıt başarısız.";
    errorEl.classList.remove("hidden");
  } finally {
    setContentFormLoading(false);
  }
}

async function populateContentFormSkillSelect() {
  const select = $("content-form-skill");
  if (!select) return;
  try {
    const res = await contentApi("/skills?page=1&pageSize=100");
    const body = await parseResponse(res);
    const options = body.items
      .map(
        (skill) =>
          `<option value="${skill.id}">${escapeHtml(skill.name)} (${escapeHtml(skill.code)})</option>`,
      )
      .join("");
    select.innerHTML = `<option value="">Beceri seçmeden devam et</option>${options}`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Beceriler yüklenemedi</option>`;
  }
}

async function openContentDetail(id) {
  const modal = $("content-detail-modal");
  $("content-detail-body").innerHTML = '<p class="muted">Yükleniyor…</p>';
  modal.classList.remove("hidden");

  try {
    const res = await contentApi(`/contents/${encodeURIComponent(id)}`);
    const detail = await parseResponse(res);
    contentDetailCurrent = detail;
    contentDetailSkills = detail.skills ?? [];
    contentDetailAudit = [];
    renderContentDetail(detail);
    void loadContentVersions(id);
    void loadContentAudit(id);
  } catch (err) {
    contentDetailCurrent = null;
    $("content-detail-body").innerHTML =
      `<p class="error">${escapeHtml(err.message || "Detay yüklenemedi.")}</p>`;
  }
}

// ---------- İçerik Üretimi çalışma alanı ----------
function showContentAuthoringError(message) {
  const errorEl = $("content-authoring-error");
  if (!errorEl) return;
  errorEl.textContent = message;
  errorEl.classList.remove("hidden");
}

function hideContentAuthoringError() {
  const errorEl = $("content-authoring-error");
  if (!errorEl) return;
  errorEl.textContent = "";
  errorEl.classList.add("hidden");
}

function setContentAuthoringStatus(message, state = "") {
  const statusEl = $("content-authoring-status");
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.dataset.state = state;
}

function authoringVersionForId(versionId) {
  return contentAuthoringVersions.find((version) => version.id === versionId) ?? null;
}

function authoringLinkedQuestions() {
  const versionId = contentAuthoringVersion?.id;
  if (!versionId) return [];
  return contentAuthoringQuestions.filter(
    (question) => question.currentVersion?.contentVersionId === versionId,
  );
}

function setContentAuthoringFields() {
  const content = contentAuthoringCurrent;
  const version = contentAuthoringVersion;
  if (!content) return;
  const versionStatus = version?.status ?? null;
  const canEditVersion = versionStatus === "DRAFT" && canAuthorContent();
  const canEditParent = content.status === "DRAFT" && canAuthorContent();

  $("content-authoring-title-input").value = version?.title ?? content.title ?? "";
  $("content-authoring-body").value = version?.body ?? "";
  $("content-authoring-difficulty").value = content.difficulty ?? "";
  $("content-authoring-wordcount").textContent = `${version?.wordCount ?? 0} kelime`;
  $("content-authoring-version-state").innerHTML = version
    ? versionStatusBadge(version.status)
    : '<span class="badge badge-warning">Sürüm yok</span>';

  const title = $("content-authoring-title-input");
  const body = $("content-authoring-body");
  const difficulty = $("content-authoring-difficulty");
  const skill = $("content-authoring-skill");
  title.disabled = !canEditVersion;
  body.disabled = !canEditVersion;
  difficulty.disabled = !canEditParent;

  // Güvenli detay endpoint'i metadata değerlerini değil yalnız anahtarlarını döndürür.
  // Değerleri uydurmamak veya mevcut metadata'yı yanlışlıkla silmemek için bu alan read-only'dir.
  const metadata = $("content-authoring-metadata");
  metadata.value = content.metadataKeys?.length ? content.metadataKeys.join(", ") : "";
  metadata.disabled = true;
  metadata.title = "Mevcut endpoint yalnızca metadata anahtarlarını döndürür";

  skill.disabled = !canEditParent;
  $("content-authoring-save").disabled = !canEditVersion;
  $("content-authoring-new-question").disabled = content.status !== "DRAFT" || !canAuthorContent();
  $("content-authoring-new-version").disabled = content.status === "RETIRED" || !canAuthorContent();
}

async function populateContentAuthoringSkillSelect() {
  const select = $("content-authoring-skill");
  if (!select || !contentAuthoringCurrent) return;
  try {
    const res = await contentApi("/skills?page=1&pageSize=100");
    const body = await parseResponse(res);
    const currentSkillId = contentAuthoringCurrent.skills?.[0]?.id ?? "";
    select.innerHTML =
      '<option value="">Beceri seçin…</option>' +
      body.items
        .map(
          (skill) =>
            `<option value="${escapeHtml(skill.id)}" ${skill.id === currentSkillId ? "selected" : ""}>${escapeHtml(skill.name)} (${escapeHtml(skill.code)})</option>`,
        )
        .join("");
  } catch (err) {
    select.innerHTML = '<option value="">Beceriler yüklenemedi</option>';
    showContentAuthoringError(err.message || "Beceriler yüklenemedi.");
  }
}

function renderContentAuthoringMeta() {
  const content = contentAuthoringCurrent;
  const version = contentAuthoringVersion;
  const meta = $("content-authoring-meta");
  if (!content) {
    meta.innerHTML = '<p class="muted">İçerik bulunamadı.</p>';
    return;
  }
  meta.innerHTML = `
    <div class="authoring-meta-item"><span>İçerik</span><strong>${escapeHtml(content.title)}</strong></div>
    <div class="authoring-meta-item"><span>İçerik kimliği</span><code>${escapeHtml(content.id)}</code></div>
    <div class="authoring-meta-item"><span>Sürüm</span><strong>${version ? `v${escapeHtml(String(version.version))}` : "—"}</strong></div>
    <div class="authoring-meta-item"><span>Durum</span>${content.status ? contentStatusBadge(content.status) : "—"}</div>
    <div class="authoring-meta-item"><span>Yetkinlik</span><strong>${content.skills?.length ? escapeHtml(content.skills.map((skill) => skill.code).join(", ")) : "Tanımlı değil"}</strong></div>
    <div class="authoring-meta-item"><span>Zorluk</span><strong>${content.difficulty != null ? escapeHtml(difficultyLabel(content.difficulty)) : "Tanımlı değil"}</strong></div>
    <div class="authoring-meta-item"><span>Yazar</span><strong>${escapeHtml(version?.createdByName ?? content.createdByName ?? "—")}</strong></div>
    <div class="authoring-meta-item"><span>Son güncelleme</span><strong>${escapeHtml(formatDateTime(content.updatedAt))}</strong></div>`;
}

function renderContentAuthoringQuestions() {
  const list = $("content-authoring-question-list");
  if (!list) return;
  if (!contentAuthoringVersion) {
    list.innerHTML = '<p class="muted">Önce bir ContentVersion oluşturun.</p>';
    return;
  }
  const linked = authoringLinkedQuestions();
  const mismatched = contentAuthoringQuestions.filter(
    (question) =>
      !question.currentVersion ||
      question.currentVersion.contentVersionId !== contentAuthoringVersion.id,
  );
  const rows = linked
    .map((question) => {
      const version = question.currentVersion;
      const edit =
        version?.status === "DRAFT" && canAuthorContent()
          ? `<button type="button" class="btn btn-ghost btn-sm" data-authoring-question-edit="${escapeHtml(version.id)}" data-question-id="${escapeHtml(question.id)}">Düzenle</button>`
          : "";
      const newVersion =
        version && question.status !== "RETIRED" && canAuthorContent()
          ? `<button type="button" class="btn btn-ghost btn-sm" data-authoring-question-version="${escapeHtml(question.id)}">Yeni sürüm</button>`
          : "";
      return `
        <div class="authoring-question-row">
          <div class="authoring-question-position">${escapeHtml(String(question.position + 1))}</div>
          <div class="authoring-question-main">
            <strong>${escapeHtml((version?.prompt ?? question.id).slice(0, 120))}</strong>
            <span class="muted">${escapeHtml(question.skill?.code ?? "Beceri yok")} · ${version?.difficulty != null ? escapeHtml(difficultyLabel(version.difficulty)) : "Zorluk yok"} · v${escapeHtml(String(version?.version ?? "—"))}</span>
          </div>
          <div class="authoring-question-status">${questionStatusBadge(question.status)}</div>
          <div class="authoring-question-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-authoring-question-view="${escapeHtml(question.id)}">Görüntüle</button>
            ${edit}${newVersion}
          </div>
        </div>`;
    })
    .join("");
  list.innerHTML = rows || '<p class="muted">Seçili ContentVersion’a bağlı soru bulunmuyor.</p>';
  if (mismatched.length > 0) {
    list.insertAdjacentHTML(
      "beforeend",
      `<p class="authoring-warning">${mismatched.length} soru başka bir ContentVersion’a bağlı veya sürümsüz. Yayınlama öncesi bağlantıyı kontrol edin.</p>`,
    );
  }
}

function authoringQuestionDetailFor(questionId) {
  return (
    contentAuthoringQuestionDetails.find((item) => item.questionId === questionId)?.detail ?? null
  );
}

function renderContentAuthoringReadiness() {
  const list = $("content-authoring-readiness");
  const badge = $("content-authoring-readiness-badge");
  const content = contentAuthoringCurrent;
  const version = contentAuthoringVersion;
  if (!list || !badge) return;
  if (!content || !version) {
    contentAuthoringReadinessReady = false;
    badge.className = "badge badge-warning";
    badge.textContent = "Yayınlamaya hazır değil";
    list.innerHTML = '<div class="readiness-item readiness-fail">✕ İçerik sürümü bulunamadı</div>';
    return;
  }
  const linked = authoringLinkedQuestions();
  const detailsReady =
    linked.length === 0 || contentAuthoringQuestionDetails.length === linked.length;
  const checks = [
    { ok: Boolean(version.body?.trim()), label: "İçerik metni mevcut" },
    { ok: (content.skills?.length ?? 0) > 0, label: "Competency / beceri tanımlı" },
    { ok: Number.isFinite(Number(content.difficulty)), label: "Difficulty tanımlı" },
    { ok: linked.length > 0, label: "En az bir soru bağlı" },
    {
      ok:
        linked.length > 0 &&
        linked.every((question) => question.currentVersion?.contentVersionId === version.id),
      label: "Soru ContentVersion bağlantıları geçerli",
    },
    { ok: detailsReady, label: "Soru ayrıntıları doğrulandı" },
    {
      ok:
        detailsReady &&
        linked.every((question) => {
          const detail = authoringQuestionDetailFor(question.id);
          const options = Array.isArray(detail?.options) ? detail.options : [];
          const ids = options.map((option) => option.id).filter(Boolean);
          const correctIds = detail?.correctAnswer?.correctOptionIds ?? [];
          return (
            question.type === "MULTIPLE_CHOICE" &&
            options.length === 4 &&
            new Set(ids).size === 4 &&
            correctIds.length === 1 &&
            ids.includes(correctIds[0])
          );
        }),
      label: "Her çoktan seçmeli soruda 4 seçenek ve tek doğru cevap var",
    },
    { ok: Array.isArray(content.metadataKeys), label: "Metadata alanı kontrol edildi (varsa)" },
  ];
  contentAuthoringReadinessReady = checks.every((check) => check.ok);
  badge.className = contentAuthoringReadinessReady ? "badge badge-success" : "badge badge-warning";
  badge.textContent = contentAuthoringReadinessReady
    ? "Yayınlamaya hazır"
    : "Yayınlamaya hazır değil";
  list.innerHTML = checks
    .map(
      (check) =>
        `<div class="readiness-item ${check.ok ? "readiness-pass" : "readiness-fail"}">${check.ok ? "✓" : "✕"} ${escapeHtml(check.label)}</div>`,
    )
    .join("");
}

function renderContentAuthoringLifecycle() {
  const container = $("content-authoring-lifecycle");
  const version = contentAuthoringVersion;
  if (!container) return;
  if (!version) {
    container.innerHTML = '<p class="muted">Lifecycle için sürüm bulunmuyor.</p>';
    return;
  }
  const actions = [];
  if (version.status === "DRAFT" && canAuthorContent()) {
    actions.push(
      '<button type="button" class="btn btn-primary btn-sm" data-authoring-action="review">İncelemeye Gönder</button>',
    );
  }
  if (version.status === "REVIEW" && canReviewContent()) {
    actions.push(
      '<button type="button" class="btn btn-primary btn-sm" data-authoring-action="approve">Onayla</button>',
    );
  }
  if (version.status === "APPROVED" && canReviewContent()) {
    actions.push(
      `<button type="button" class="btn btn-primary btn-sm" data-authoring-action="publish" ${contentAuthoringReadinessReady ? "" : 'disabled title="Önce yayınlama hazırlığı tamamlanmalı"'}>Yayınla</button>`,
    );
  }
  if (version.status === "PUBLISHED") {
    if (canAuthorContent())
      actions.push(
        '<button type="button" class="btn btn-primary btn-sm" data-authoring-action="new-version">Yeni Sürüm Oluştur</button>',
      );
    if (canReviewContent())
      actions.push(
        '<button type="button" class="btn btn-ghost btn-sm" data-authoring-action="retire">Emekliye Ayır</button>',
      );
  }
  const note =
    version.status === "PUBLISHED"
      ? "Yayınlanmış sürüm immutable’dır. Değişiklik için yeni bir taslak sürüm oluşturun."
      : version.status === "RETIRED"
        ? "Emekliye ayrılmış sürüm salt okunurdur."
        : "Durum değişiklikleri ve self-approval kuralları backend tarafından da doğrulanır.";
  container.innerHTML = `
    <div class="authoring-lifecycle-status">${versionStatusBadge(version.status)} <span>${escapeHtml(note)}</span></div>
    <div class="authoring-lifecycle-actions">${actions.join("") || '<span class="muted">Bu rol ve durum için bekleyen işlem yok.</span>'}</div>`;
}

function renderContentAuthoringAudit() {
  const container = $("content-authoring-audit");
  if (!container) return;
  if (!contentAuthoringAudit.length) {
    container.innerHTML = '<p class="muted">Henüz lifecycle işlemi kaydı yok.</p>';
    return;
  }
  container.innerHTML = contentAuthoringAudit
    .map(
      (entry) => `
      <div class="audit-row">
        <strong>${escapeHtml(entry.action)}</strong>
        ${entry.version ? `<span>v${escapeHtml(String(entry.version))}</span>` : ""}
        <span>${entry.fromStatus && entry.toStatus ? `${escapeHtml(entry.fromStatus)} → ${escapeHtml(entry.toStatus)}` : ""}</span>
        <span class="muted">${entry.actorName ? escapeHtml(entry.actorName) : "Sistem"} · ${escapeHtml(formatDateTime(entry.createdAt))}</span>
      </div>`,
    )
    .join("");
}

async function refreshContentAuthoringQuestionDetails() {
  const versionId = contentAuthoringVersion?.id;
  const linked = authoringLinkedQuestions();
  contentAuthoringQuestionDetails = [];
  renderContentAuthoringReadiness();
  if (!versionId || linked.length === 0) return;
  try {
    const details = await Promise.all(
      linked.map(async (question) => ({
        questionId: question.id,
        detail: await parseResponse(
          await questionApi(
            `/questions/versions/${encodeURIComponent(question.currentVersion.id)}`,
          ),
        ),
      })),
    );
    if (contentAuthoringVersion?.id !== versionId) return;
    contentAuthoringQuestionDetails = details;
    renderContentAuthoringReadiness();
    renderContentAuthoringLifecycle();
  } catch (err) {
    contentAuthoringQuestionDetails = [];
    showContentAuthoringError(err.message || "Soru ayrıntıları doğrulanamadı.");
    renderContentAuthoringReadiness();
  }
}

async function loadContentAuthoringPreview() {
  const preview = $("content-authoring-preview");
  if (!preview || !contentAuthoringVersion) return;
  preview.classList.remove("hidden");
  preview.innerHTML = '<p class="muted">Önizleme hazırlanıyor…</p>';
  const linked = authoringLinkedQuestions();
  try {
    const details = await Promise.all(
      linked.map(async (question) => ({
        question,
        detail:
          authoringQuestionDetailFor(question.id) ??
          (await parseResponse(
            await questionApi(
              `/questions/versions/${encodeURIComponent(question.currentVersion.id)}`,
            ),
          )),
      })),
    );
    preview.innerHTML = `
      <article class="authoring-preview-passage">
        <h5>${escapeHtml(contentAuthoringVersion.title)}</h5>
        <div class="version-body-view">${escapeHtml(contentAuthoringVersion.body)}</div>
      </article>
      <div class="authoring-preview-questions">
        ${
          details.length
            ? details
                .map(
                  ({ question, detail }, index) => `
          <article class="authoring-preview-question">
            <p><strong>${index + 1}. ${escapeHtml(detail.prompt ?? question.currentVersion?.prompt ?? "Soru")}</strong></p>
            <ul class="question-option-list">${(Array.isArray(detail.options) ? detail.options : []).map((option) => `<li>${escapeHtml(option.text ?? option.id)}</li>`).join("")}</ul>
          </article>`,
                )
                .join("")
            : '<p class="muted">Bu sürümde önizlenecek soru yok.</p>'
        }
      </div>
      <p class="field-hint muted">Bu önizleme salt okunurdur; TrainingSession, GP, streak veya progress üretmez.</p>`;
  } catch (err) {
    preview.innerHTML = `<p class="error">${escapeHtml(err.message || "Önizleme yüklenemedi.")}</p>`;
  }
}

async function openContentAuthoring(id, preferredVersionId = null) {
  const modal = $("content-authoring-modal");
  if (!modal) return;
  hideContentAuthoringError();
  modal.classList.remove("hidden");
  setContentAuthoringStatus("Yükleniyor…", "loading");
  $("content-authoring-meta").innerHTML = '<p class="muted">İçerik bilgileri yükleniyor…</p>';
  $("content-authoring-question-list").innerHTML = '<p class="muted">Sorular yükleniyor…</p>';
  $("content-authoring-audit").innerHTML = '<p class="muted">Denetim geçmişi yükleniyor…</p>';
  try {
    const [content, versionsResponse, questions, audit] = await Promise.all([
      parseResponse(await contentApi(`/contents/${encodeURIComponent(id)}`)),
      parseResponse(await contentApi(`/contents/${encodeURIComponent(id)}/versions`)),
      parseResponse(await questionApi(`/contents/${encodeURIComponent(id)}/questions`)),
      parseResponse(await contentApi(`/contents/${encodeURIComponent(id)}/audit`)),
    ]);
    const versions = Array.isArray(versionsResponse)
      ? versionsResponse
      : (versionsResponse.items ?? versionsResponse.versions ?? []);
    contentAuthoringCurrent = content;
    contentAuthoringVersions = versions;
    contentAuthoringQuestions = Array.isArray(questions) ? questions : (questions.items ?? []);
    contentAuthoringAudit = Array.isArray(audit) ? audit : (audit.items ?? []);
    const selectedId =
      preferredVersionId ??
      content.currentVersionId ??
      content.currentVersion?.id ??
      versions[0]?.id ??
      null;
    contentAuthoringVersion = authoringVersionForId(selectedId);
    if (contentAuthoringVersion) {
      contentAuthoringVersion = await parseResponse(
        await contentApi(`/content-versions/${encodeURIComponent(contentAuthoringVersion.id)}`),
      );
    }
    contentAuthoringQuestionDetails = [];
    contentAuthoringReadinessReady = false;
    contentAuthoringDirty = false;
    renderContentAuthoringMeta();
    const versionSelect = $("content-authoring-version-select");
    versionSelect.innerHTML = versions.length
      ? versions
          .map(
            (version) =>
              `<option value="${escapeHtml(version.id)}" ${version.id === contentAuthoringVersion?.id ? "selected" : ""}>v${escapeHtml(String(version.version))} · ${escapeHtml(version.title)} · ${escapeHtml(VERSION_STATUS_LABELS[version.status] ?? version.status)}</option>`,
          )
          .join("")
      : '<option value="">Sürüm bulunamadı</option>';
    await populateContentAuthoringSkillSelect();
    setContentAuthoringFields();
    renderContentAuthoringMeta();
    renderContentAuthoringQuestions();
    renderContentAuthoringReadiness();
    renderContentAuthoringLifecycle();
    renderContentAuthoringAudit();
    setContentAuthoringStatus("Hazır", "ready");
    void refreshContentAuthoringQuestionDetails();
  } catch (err) {
    contentAuthoringCurrent = null;
    contentAuthoringVersion = null;
    setContentAuthoringStatus("İçerik yüklenemedi", "error");
    showContentAuthoringError(err.message || "İçerik üretim alanı yüklenemedi.");
  }
}

async function selectContentAuthoringVersion(versionId) {
  const version = authoringVersionForId(versionId);
  if (!version) return;
  try {
    setContentAuthoringStatus("Sürüm yükleniyor…", "loading");
    contentAuthoringVersion = await parseResponse(
      await contentApi(`/content-versions/${encodeURIComponent(version.id)}`),
    );
    contentAuthoringQuestionDetails = [];
    contentAuthoringReadinessReady = false;
    setContentAuthoringFields();
    renderContentAuthoringQuestions();
    renderContentAuthoringReadiness();
    renderContentAuthoringLifecycle();
    $("content-authoring-preview").classList.add("hidden");
    $("content-authoring-preview-btn").textContent = "Önizlemeyi Göster";
    setContentAuthoringStatus("Hazır", "ready");
    void refreshContentAuthoringQuestionDetails();
  } catch (err) {
    showContentAuthoringError(err.message || "Sürüm yüklenemedi.");
  }
}

function markContentAuthoringDirty() {
  if (!contentAuthoringCurrent) return;
  contentAuthoringDirty = true;
  setContentAuthoringStatus("Kaydedilmemiş değişiklikler var", "dirty");
}

function updateContentAuthoringWordCount() {
  const text = $("content-authoring-body")?.value ?? "";
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  $("content-authoring-wordcount").textContent = `${words} kelime`;
}

function setContentAuthoringSaveLoading(isLoading) {
  const button = $("content-authoring-save");
  if (!button) return;
  button.disabled = isLoading || contentAuthoringVersion?.status !== "DRAFT" || !canAuthorContent();
  button.querySelector(".btn-label")?.classList.toggle("hidden", isLoading);
  button.querySelector(".btn-spinner")?.classList.toggle("hidden", !isLoading);
}

async function saveContentAuthoring(event) {
  event.preventDefault();
  hideContentAuthoringError();
  const content = contentAuthoringCurrent;
  const version = contentAuthoringVersion;
  if (!content || !version)
    return showContentAuthoringError("Kaydedilecek içerik sürümü bulunamadı.");
  if (version.status !== "DRAFT")
    return showContentAuthoringError(
      "Yayınlanmış veya incelemedeki sürüm düzenlenemez. Yeni sürüm oluşturun.",
    );
  const title = $("content-authoring-title-input").value.trim();
  const body = $("content-authoring-body").value;
  const difficulty = Number($("content-authoring-difficulty").value);
  if (!title) return showContentAuthoringError("Başlık gereklidir.");
  if (!body.trim()) return showContentAuthoringError("Passage metni gereklidir.");
  if (!Number.isFinite(difficulty) || difficulty < 0 || difficulty > 1)
    return showContentAuthoringError("Zorluk 0 ile 1 arasında olmalı.");
  const selectedSkillId = $("content-authoring-skill").value;
  setContentAuthoringSaveLoading(true);
  setContentAuthoringStatus("Kaydediliyor…", "saving");
  try {
    if (content.status === "DRAFT" && canAuthorContent()) {
      await parseResponse(
        await contentApi(`/contents/${encodeURIComponent(content.id)}`, {
          method: "PATCH",
          body: JSON.stringify({ title, difficulty }),
        }),
      );
      const currentSkillIds = content.skills?.map((skill) => skill.id) ?? [];
      const nextSkillIds = selectedSkillId ? [selectedSkillId] : [];
      if (JSON.stringify(currentSkillIds) !== JSON.stringify(nextSkillIds)) {
        await parseResponse(
          await contentApi(`/contents/${encodeURIComponent(content.id)}/skills`, {
            method: "PUT",
            body: JSON.stringify({ skillIds: nextSkillIds }),
          }),
        );
      }
    }
    await parseResponse(
      await contentApi(`/content-versions/${encodeURIComponent(version.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ title, body }),
      }),
    );
    contentAuthoringDirty = false;
    await openContentAuthoring(content.id, version.id);
    setContentAuthoringStatus("Kaydedildi", "saved");
  } catch (err) {
    setContentAuthoringStatus("Kaydedilemedi", "error");
    showContentAuthoringError(err.message || "İçerik kaydedilemedi.");
  } finally {
    setContentAuthoringSaveLoading(false);
  }
}

async function runContentAuthoringLifecycle(action) {
  const contentId = contentAuthoringCurrent?.id;
  const versionId = contentAuthoringVersion?.id;
  if (!contentId || !versionId) return;
  if (action === "publish" && !contentAuthoringReadinessReady) {
    showContentAuthoringError("Yayınlama hazırlığı tamamlanmadan yayınlama yapılamaz.");
    return;
  }
  if (action === "publish" && !window.confirm("Bu sürümü yayınlamak istediğinize emin misiniz?"))
    return;
  if (
    action === "retire" &&
    !window.confirm("Bu sürümü emekliye ayırmak istediğinize emin misiniz?")
  )
    return;
  if (action === "new-version") {
    contentDetailCurrent = contentAuthoringCurrent;
    contentAuthoringReturnAfterVersion = true;
    window.__versionFormMode = "new";
    window.__versionFormId = null;
    await openVersionForm("new");
    return;
  }
  const suffix = { review: "review", approve: "approve", publish: "publish", retire: "retire" }[
    action
  ];
  if (!suffix) return;
  try {
    setContentAuthoringStatus(
      action === "publish" ? "Yayınlanıyor…" : "İşlem uygulanıyor…",
      "saving",
    );
    await parseResponse(
      await contentApi(`/content-versions/${encodeURIComponent(versionId)}/${suffix}`, {
        method: "POST",
        body: JSON.stringify({}),
      }),
    );
    await openContentAuthoring(contentId, versionId);
  } catch (err) {
    showContentAuthoringError(err.message || "Lifecycle işlemi uygulanamadı.");
    setContentAuthoringStatus("İşlem başarısız", "error");
  }
}

async function openAuthoringQuestionBuilder() {
  const contentId = contentAuthoringCurrent?.id;
  const versionId = contentAuthoringVersion?.id;
  if (!contentId || !versionId)
    return showContentAuthoringError("Önce bir ContentVersion oluşturun.");
  if (contentAuthoringCurrent.status !== "DRAFT" || !canAuthorContent())
    return showContentAuthoringError(
      "Yeni soru yalnızca taslak içerikte yetkili editör tarafından oluşturulabilir.",
    );
  questionAuthoringContext = { contentId, contentVersionId: versionId };
  openQuestionForm();
  await populateQuestionFormSelects(contentId, versionId);
  $("question-form-content").value = contentId;
  $("question-form-content-version").value = versionId;
  $("question-form-content").disabled = true;
  $("question-form-content-version").disabled = true;
  $("question-form-type").value = "MULTIPLE_CHOICE";
  $("question-form-type").disabled = true;
  updateQuestionFormTypeVisibility();
}

async function openAuthoringQuestionEdit(questionId, versionId) {
  try {
    const question = await parseResponse(
      await questionApi(`/questions/${encodeURIComponent(questionId)}`),
    );
    currentQuestionId = question.id;
    currentQuestionType = question.type;
    currentQuestionContentId = question.contentId;
    questionAuthoringContext = {
      contentId: contentAuthoringCurrent?.id ?? question.contentId,
      contentVersionId: contentAuthoringVersion?.id ?? "",
    };
    await handleQuestionVersionEdit(versionId);
  } catch (err) {
    showContentAuthoringError(err.message || "Soru sürümü yüklenemedi.");
  }
}

async function openAuthoringQuestionNewVersion(questionId) {
  try {
    const question = await parseResponse(
      await questionApi(`/questions/${encodeURIComponent(questionId)}`),
    );
    currentQuestionId = question.id;
    currentQuestionType = question.type;
    currentQuestionContentId = question.contentId;
    questionAuthoringContext = {
      contentId: contentAuthoringCurrent?.id ?? question.contentId,
      contentVersionId: contentAuthoringVersion?.id ?? "",
    };
    await handleQuestionNewVersion();
  } catch (err) {
    showContentAuthoringError(err.message || "Yeni soru sürümü oluşturulamadı.");
  }
}

function closeContentAuthoring() {
  if (
    contentAuthoringDirty &&
    !window.confirm("Kaydedilmemiş değişiklikler var. Kapatmak istediğinize emin misiniz?")
  )
    return;
  $("content-authoring-modal").classList.add("hidden");
  contentAuthoringDirty = false;
  questionAuthoringContext = null;
  contentAuthoringReturnAfterVersion = false;
}

function renderContentDetail(d) {
  $("content-detail-title").textContent = d.title;
  const canEditDetails = d.status === "DRAFT" && canAuthorContent();
  const canManageLifecycle = hasContentRole("SUPER_ADMIN", "CONTENT_EDITOR", "CONTENT_REVIEWER");

  const currentVersion = d.currentVersion
    ? `
      <div class="version-row">
        <div class="version-row-meta">
          <strong>v${d.currentVersion.version}</strong>
          ${versionStatusBadge(d.currentVersion.status)}
          <span>${escapeHtml(d.currentVersion.title)}</span>
          <span class="muted">${d.currentVersion.wordCount ?? 0} kelime</span>
          <span class="muted">Oluşturan: ${d.currentVersion.createdByName ? escapeHtml(d.currentVersion.createdByName) : "—"}</span>
          <span class="muted">Onaylayan: ${d.currentVersion.approvedByName ? escapeHtml(d.currentVersion.approvedByName) : "—"}</span>
        </div>
        <div class="version-row-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-version-view="${d.currentVersion.id}">Görüntüle</button>
        </div>
      </div>`
    : '<p class="muted">Henüz yayınlanmış sürüm yok.</p>';

  const skillChips = d.skills.length
    ? d.skills
        .map(
          (s) =>
            `<span class="chip chip-info">${escapeHtml(s.name)} (${escapeHtml(s.code)})${canEditDetails ? `<button type="button" class="chip-remove" data-skill-remove="${s.id}" aria-label="Beceriyi çıkar">✕</button>` : ""}</span>`,
        )
        .join("")
    : '<span class="muted">Bu içeriğe bağlı beceri yok.</span>';

  $("content-detail-body").innerHTML = `
    <section class="detail-section">
      <div class="enrollment-add-row">
        <h4 style="margin:0">İçerik Bilgileri</h4>
        <button id="content-authoring-open" type="button" class="btn btn-primary btn-sm">İçerik Üretimi</button>
      </div>
      <dl class="info-grid">
        <div class="info-item"><dt>Başlık</dt><dd>${escapeHtml(d.title)}</dd></div>
        <div class="info-item"><dt>Kapsam</dt><dd>${scopeBadge(d.tenantId)}</dd></div>
        <div class="info-item"><dt>Tür</dt><dd>${escapeHtml(contentTypeLabel(d.type))}</dd></div>
        <div class="info-item"><dt>Zorluk</dt><dd>${difficultyLabel(d.difficulty)}</dd></div>
        <div class="info-item"><dt>Durum</dt><dd>${contentStatusBadge(d.status)}</dd></div>
        <div class="info-item"><dt>İçerik kimliği</dt><dd><code>${escapeHtml(d.id)}</code></dd></div>
        <div class="info-item"><dt>Oluşturan</dt><dd>${d.createdByName ? escapeHtml(d.createdByName) : "—"}</dd></div>
        <div class="info-item"><dt>Sürüm sayısı</dt><dd>${d.versionCount}</dd></div>
        <div class="info-item"><dt>Soru sayısı</dt><dd>${d.questionCount}</dd></div>
        <div class="info-item"><dt>Beceri sayısı</dt><dd>${d.skillCount}</dd></div>
        <div class="info-item"><dt>Oluşturulma</dt><dd>${new Date(d.createdAt).toLocaleDateString("tr-TR")}</dd></div>
        <div class="info-item"><dt>Güncellenme</dt><dd>${new Date(d.updatedAt).toLocaleDateString("tr-TR")}</dd></div>
        <div class="info-item"><dt>Yayınlanma</dt><dd>${formatContentDate(d.publishedAt)}</dd></div>
        <div class="info-item"><dt>Metadata anahtarları</dt><dd>${d.metadataKeys?.length ? d.metadataKeys.map(escapeHtml).join(", ") : "—"}</dd></div>
      </dl>
    </section>

    <section class="detail-section">
      <div class="enrollment-add-row">
        <h4 style="margin:0">Mevcut Sürüm</h4>
        <button id="content-new-version-btn" type="button" class="btn btn-primary btn-sm">Yeni Sürüm</button>
      </div>
      ${currentVersion}
    </section>

    <section class="detail-section">
      <h4>Beceriler</h4>
      <div class="enrollment-add-row">
        <label class="field">
          <span>Beceri ekle</span>
          <select id="content-skill-picker" ${canEditDetails ? "" : "disabled"}><option value="">Yükleniyor…</option></select>
        </label>
        <button data-content-skill-add type="button" class="btn btn-ghost" ${canEditDetails ? "" : "disabled"}>Ekle</button>
      </div>
      <div class="chip-list">${skillChips}</div>
    </section>

    <section class="detail-section">
      <h4>Sürüm Geçmişi</h4>
      <div id="content-version-history"><p class="muted">Yükleniyor…</p></div>
    </section>

    <section class="detail-section">
      <h4>İçerik Durumu</h4>
      <div class="enrollment-add-row">
        <label class="field">
          <span>Durum</span>
          <select id="content-detail-status" ${canManageLifecycle ? "" : "disabled"}>
            ${Object.entries(CONTENT_STATUS_LABELS)
              .map(
                ([status, label]) =>
                  `<option value="${status}" ${d.status === status ? "selected" : ""}>${label}</option>`,
              )
              .join("")}
          </select>
        </label>
        <button data-content-status-apply type="button" class="btn btn-ghost" ${canManageLifecycle ? "" : "disabled"}>Uygula</button>
      </div>
      <p class="muted field-hint">
        "Yayında" durumu için içeriğin yayınlanmış bir sürümü olmalıdır. "Arşivlenmiş" içerik
        yalnızca "Taslak" durumuna geri alınabilir. İçeriği tamamen silmek için "İçeriği Sil"
        butonunu kullanın (soft-delete; sürüm geçmişi korunur).
      </p>
    </section>

    <section class="detail-section">
      <h4>Denetim geçmişi</h4>
      <div id="content-audit-history"><p class="muted">Yükleniyor…</p></div>
      <p class="field-hint muted">Yalnız lifecycle işlemleri ve sorumlu bilgisi gösterilir. İçerik metni ve cevaplar gösterilmez.</p>
    </section>`;

  void populateContentSkillPicker();
  $("content-new-version-btn").disabled = d.status === "RETIRED" || !canAuthorContent();
  $("content-detail-edit").disabled = !canEditDetails;
  $("content-detail-delete").disabled =
    d.status === "RETIRED" || !(canAuthorContent() || canReviewContent());
}

async function populateContentSkillPicker() {
  const select = $("content-skill-picker");
  if (!select || !contentDetailCurrent) return;
  try {
    const res = await contentApi("/skills?page=1&pageSize=100");
    const body = await parseResponse(res);
    const currentIds = new Set(contentDetailSkills.map((s) => s.id));
    const options = body.items
      .filter((s) => !currentIds.has(s.id))
      .map((s) => `<option value="${s.id}">${escapeHtml(s.name)} (${escapeHtml(s.code)})</option>`)
      .join("");
    select.innerHTML = options
      ? `<option value="">Beceri seçin…</option>${options}`
      : `<option value="">Eklenecek beceri yok</option>`;
  } catch (_e) {
    void _e;
    select.innerHTML = `<option value="">Beceriler yüklenemedi</option>`;
  }
}

async function loadContentVersions(contentId) {
  const container = $("content-version-history");
  if (!container) return;
  container.innerHTML = '<p class="muted">Yükleniyor…</p>';
  try {
    const res = await contentApi(`/contents/${encodeURIComponent(contentId)}/versions`);
    const versions = await parseResponse(res);
    contentDetailVersions = versions;
    renderVersionHistory();
  } catch (err) {
    container.innerHTML = `<p class="error">${escapeHtml(err.message || "Sürümler yüklenemedi.")}</p>`;
  }
}

async function loadContentAudit(contentId) {
  const container = $("content-audit-history");
  if (!container) return;
  container.innerHTML = '<p class="muted">Yükleniyor…</p>';
  try {
    const res = await contentApi(`/contents/${encodeURIComponent(contentId)}/audit`);
    contentDetailAudit = await parseResponse(res);
    renderContentAudit();
  } catch (err) {
    container.innerHTML = `<p class="error">${escapeHtml(err.message || "Denetim geçmişi yüklenemedi.")}</p>`;
  }
}

function renderContentAudit() {
  const container = $("content-audit-history");
  if (!container) return;
  if (!contentDetailAudit.length) {
    container.innerHTML = '<p class="muted">Henüz lifecycle işlemi kaydı yok.</p>';
    return;
  }
  container.innerHTML = `
    <div class="audit-list">
      ${contentDetailAudit
        .map(
          (entry) => `
            <div class="audit-row">
              <strong>${escapeHtml(entry.action)}</strong>
              ${entry.version ? `<span>v${entry.version}</span>` : ""}
              <span>${entry.fromStatus && entry.toStatus ? `${escapeHtml(entry.fromStatus)} → ${escapeHtml(entry.toStatus)}` : ""}</span>
              <span class="muted">${entry.actorName ? escapeHtml(entry.actorName) : "Sistem"} · ${new Date(entry.createdAt).toLocaleString("tr-TR")}</span>
            </div>`,
        )
        .join("")}
    </div>`;
}

function renderVersionHistory() {
  const container = $("content-version-history");
  if (!container) return;
  if (contentDetailVersions.length === 0) {
    container.innerHTML = '<p class="muted">Bu içerik için henüz sürüm oluşturulmadı.</p>';
    return;
  }

  container.innerHTML = contentDetailVersions
    .map(
      (v) => `
    <div class="version-row">
      <div class="version-row-meta">
        <strong>v${v.version}</strong>
        ${versionStatusBadge(v.status)}
        <span>${escapeHtml(v.title)}</span>
        <span class="muted">${v.wordCount ?? 0} kelime</span>
        <span class="muted">Oluşturan: ${v.createdByName ? escapeHtml(v.createdByName) : "—"} · ${new Date(v.createdAt).toLocaleDateString("tr-TR")}</span>
        <span class="muted">İnceleyen: ${v.reviewedByName ? escapeHtml(v.reviewedByName) : "—"} · Onaylayan: ${v.approvedByName ? escapeHtml(v.approvedByName) : "—"}</span>
      </div>
      <div class="version-row-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-version-view="${v.id}">Görüntüle</button>
        ${v.status === "DRAFT" && canAuthorContent() ? `<button type="button" class="btn btn-ghost btn-sm" data-version-edit="${v.id}">Düzenle</button>` : ""}
        ${v.status === "DRAFT" && canAuthorContent() ? `<button type="button" class="btn btn-ghost btn-sm" data-version-review="${v.id}">İncelemeye Al</button>` : ""}
        ${v.status === "REVIEW" && canReviewContent() ? `<button type="button" class="btn btn-ghost btn-sm" data-version-approve="${v.id}">Onayla</button>` : ""}
        ${v.status === "APPROVED" && canReviewContent() ? `<button type="button" class="btn btn-primary btn-sm" data-version-publish="${v.id}">Yayınla</button>` : ""}
        ${v.status === "PUBLISHED" && canReviewContent() ? `<button type="button" class="btn btn-ghost btn-sm" data-version-retire="${v.id}">Emekliye ayır</button>` : ""}
      </div>
    </div>`,
    )
    .join("");
}

async function openVersionForm(mode, version = null) {
  $("version-form-title").textContent = mode === "new" ? "Yeni Sürüm" : "Sürümü düzenle";
  $("version-form-title-input").value = version?.title ?? "";
  $("version-form-body").value = version?.body ?? "";
  $("version-form-license").value = version?.license ?? "";
  $("version-form-changelog").value = version?.changelog ?? "";
  updateVersionWordCount();
  $("version-form-error").classList.add("hidden");
  $("version-form-modal").classList.remove("hidden");
  $("version-form-title-input").focus();
}

function closeVersionForm() {
  $("version-form-modal").classList.add("hidden");
}

function updateVersionWordCount() {
  const text = $("version-form-body")?.value ?? "";
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const el = $("version-form-wordcount");
  if (el) el.textContent = `${words} kelime`;
}

function setVersionFormLoading(isLoading) {
  setAsyncButtonState($("version-form-submit"), isLoading, "Kaydediliyor…");
}

async function submitVersionForm(event) {
  event.preventDefault();
  const errorEl = $("version-form-error");
  errorEl.classList.add("hidden");

  const contentId = contentDetailCurrent?.id;
  if (!contentId) {
    errorEl.textContent = "İçerik bilgisi yüklenemedi.";
    errorEl.classList.remove("hidden");
    return;
  }

  const payload = {
    title: $("version-form-title-input").value.trim() || undefined,
    body: $("version-form-body").value,
    license: $("version-form-license").value.trim() || null,
    changelog: $("version-form-changelog").value.trim() || null,
  };

  if (!payload.body || !payload.body.trim()) {
    errorEl.textContent = "Metin gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }

  const mode = window.__versionFormMode ?? "new";
  setVersionFormLoading(true);
  try {
    const res =
      mode === "new"
        ? await contentApi(`/contents/${encodeURIComponent(contentId)}/versions`, {
            method: "POST",
            body: JSON.stringify(payload),
          })
        : await contentApi(`/content-versions/${encodeURIComponent(window.__versionFormId)}`, {
            method: "PATCH",
            body: JSON.stringify(payload),
          });
    const savedVersion = await parseResponse(res);
    closeVersionForm();
    if (contentAuthoringReturnAfterVersion) {
      contentAuthoringReturnAfterVersion = false;
      await openContentAuthoring(contentId, savedVersion?.id ?? null);
      return;
    }
    await openContentDetail(contentId);
    await loadContents();
  } catch (err) {
    errorEl.textContent = err.message || "Sürüm kaydedilemedi.";
    errorEl.classList.remove("hidden");
  } finally {
    setVersionFormLoading(false);
  }
}

async function viewVersion(versionId) {
  const modal = $("version-detail-modal");
  $("version-detail-body").innerHTML = '<p class="muted">Yükleniyor…</p>';
  modal.classList.remove("hidden");
  try {
    const res = await contentApi(`/content-versions/${encodeURIComponent(versionId)}`);
    const v = await parseResponse(res);
    $("version-detail-title").textContent = `v${v.version} — ${v.title}`;
    $("version-detail-body").innerHTML = `
      <dl class="info-grid">
        <div class="info-item"><dt>Sürüm</dt><dd>v${v.version}</dd></div>
        <div class="info-item"><dt>Durum</dt><dd>${versionStatusBadge(v.status)}</dd></div>
        <div class="info-item"><dt>Kelime sayısı</dt><dd>${v.wordCount ?? 0}</dd></div>
        <div class="info-item"><dt>Yayınlanma</dt><dd>${v.publishedAt ? new Date(v.publishedAt).toLocaleString("tr-TR") : "—"}</dd></div>
        <div class="info-item"><dt>İnceleyen</dt><dd>${v.reviewedByName ? escapeHtml(v.reviewedByName) : "—"}</dd></div>
        <div class="info-item"><dt>İnceleme tarihi</dt><dd>${formatContentDate(v.reviewedAt)}</dd></div>
        <div class="info-item"><dt>Onaylayan</dt><dd>${v.approvedByName ? escapeHtml(v.approvedByName) : "—"}</dd></div>
        <div class="info-item"><dt>Onay tarihi</dt><dd>${formatContentDate(v.approvedAt)}</dd></div>
        <div class="info-item"><dt>Emekli edilme</dt><dd>${formatContentDate(v.retiredAt)}</dd></div>
        <div class="info-item"><dt>Oluşturan</dt><dd>${v.createdByName ? escapeHtml(v.createdByName) : "—"}</dd></div>
        <div class="info-item"><dt>Oluşturulma</dt><dd>${new Date(v.createdAt).toLocaleDateString("tr-TR")}</dd></div>
      </dl>
      ${v.license ? `<p><strong>Lisans:</strong> ${escapeHtml(v.license)}</p>` : ""}
      ${v.changelog ? `<p><strong>Değişiklik notu:</strong> ${escapeHtml(v.changelog)}</p>` : ""}
      <h4>Metin</h4>
      <div class="version-body-view">${escapeHtml(v.body)}</div>`;
  } catch (err) {
    $("version-detail-body").innerHTML =
      `<p class="error">${escapeHtml(err.message || "Sürüm yüklenemedi.")}</p>`;
  }
}

async function reviewVersion(versionId) {
  const contentId = contentDetailCurrent?.id;
  if (!contentId) return;
  try {
    const res = await contentApi(`/content-versions/${encodeURIComponent(versionId)}/review`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    await parseResponse(res);
    await openContentDetail(contentId);
  } catch (err) {
    showContentError(err.message || "Sürüm incelemeye alınamadı.");
  }
}

async function approveVersion(versionId) {
  const contentId = contentDetailCurrent?.id;
  if (!contentId) return;
  try {
    const res = await contentApi(`/content-versions/${encodeURIComponent(versionId)}/approve`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    await parseResponse(res);
    await openContentDetail(contentId);
  } catch (err) {
    showContentError(err.message || "Sürüm onaylanamadı.");
  }
}

async function publishVersion(versionId) {
  const contentId = contentDetailCurrent?.id;
  if (!contentId) return;
  if (!window.confirm("Bu sürümü yayınlamak istediğinize emin misiniz?")) return;
  try {
    const res = await contentApi(`/content-versions/${encodeURIComponent(versionId)}/publish`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    await parseResponse(res);
    await openContentDetail(contentId);
    await loadContents();
  } catch (err) {
    showContentError(err.message || "Sürüm yayınlanamadı.");
  }
}

async function retireVersion(versionId) {
  const contentId = contentDetailCurrent?.id;
  if (!contentId) return;
  if (!window.confirm("Bu sürümü emekliye ayırmak istediğinize emin misiniz?")) return;
  try {
    const res = await contentApi(`/content-versions/${encodeURIComponent(versionId)}/retire`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    await parseResponse(res);
    await openContentDetail(contentId);
    await loadContents();
  } catch (err) {
    showContentError(err.message || "Sürüm emekliye ayrılamadı.");
  }
}

async function updateContentSkills(skillIds) {
  const contentId = contentDetailCurrent?.id;
  if (!contentId) return;
  try {
    const res = await contentApi(`/contents/${encodeURIComponent(contentId)}/skills`, {
      method: "PUT",
      body: JSON.stringify({ skillIds }),
    });
    const detail = await parseResponse(res);
    contentDetailCurrent = detail;
    contentDetailSkills = detail.skills ?? [];
    renderContentDetail(detail);
    void loadContentVersions(contentId);
  } catch (err) {
    showContentError(err.message || "Beceri bağlantıları güncellenemedi.");
  }
}

async function addContentSkill() {
  const picker = $("content-skill-picker");
  if (!picker || !contentDetailCurrent) return;
  const skillId = picker.value;
  if (!skillId) {
    showContentError("Lütfen bir beceri seçin.");
    return;
  }
  const next = contentDetailSkills.map((s) => s.id);
  next.push(skillId);
  await updateContentSkills(next);
}

async function removeContentSkill(skillId) {
  if (!contentDetailCurrent) return;
  const next = contentDetailSkills.filter((s) => s.id !== skillId).map((s) => s.id);
  await updateContentSkills(next);
}

async function applyContentStatus(contentId) {
  const status = $("content-detail-status")?.value;
  if (!status || !contentDetailCurrent) return;
  if (status === contentDetailCurrent.status) return;
  try {
    const res = await contentApi(`/contents/${encodeURIComponent(contentId)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
    await parseResponse(res);
    await openContentDetail(contentId);
    await loadContents();
  } catch (err) {
    showContentError(err.message || "İçerik durumu güncellenemedi.");
  }
}

async function deleteContent(contentId) {
  const content = contentData.find((c) => c.id === contentId);
  const label = content ? content.title : contentId;
  if (
    !window.confirm(
      `"${label}" içeriğini silmek istediğinize emin misiniz? Bu işlem sürüm geçmişini korur; içerik listeden kaybolur.`,
    )
  )
    return;
  try {
    const res = await contentApi(`/contents/${encodeURIComponent(contentId)}`, {
      method: "DELETE",
    });
    await parseResponse(res);
    $("content-detail-modal").classList.add("hidden");
    contentPage = 1;
    await loadContents();
  } catch (err) {
    showContentError(err.message || "İçerik silinemedi.");
  }
}

// ---------- Beceri kataloğu ----------

async function loadSkills() {
  hideSkillError();
  const tbody = $("skill-list-body");
  tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Yükleniyor…</td></tr>';

  const search = $("skill-search").value.trim();
  const category = $("skill-category-filter").value;
  const params = new URLSearchParams({
    page: skillPage,
    pageSize: SKILL_PAGE_SIZE,
  });
  if (search) params.set("search", search);
  if (category) params.set("category", category);

  try {
    const res = await contentApi(`/skills?${params.toString()}`);
    const body = await parseResponse(res);
    skillData = body.items;
    skillTotal = body.total;
    renderSkillList();
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">—</td></tr>';
    showSkillError(err.message || "Beceriler yüklenemedi.");
  }
}

function showSkillError(message) {
  const el = $("skill-error");
  el.textContent = message;
  el.classList.remove("hidden");
}

function hideSkillError() {
  $("skill-error").classList.add("hidden");
}

function populateSkillCategoryFilter() {
  const select = $("skill-category-filter");
  const options = Object.entries(SKILL_CATEGORY_LABELS)
    .map(([value, label]) => `<option value="${value}">${label}</option>`)
    .join("");
  select.innerHTML = `<option value="">Tüm kategoriler</option>${options}`;
}

function renderSkillList() {
  const tbody = $("skill-list-body");

  if (skillData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Beceri bulunamadı.</td></tr>';
  } else {
    tbody.innerHTML = skillData
      .map(
        (s) => `
      <tr>
        <td><code>${escapeHtml(s.code)}</code></td>
        <td>${escapeHtml(s.name)}</td>
        <td>${escapeHtml(skillCategoryLabel(s.category))}</td>
        <td class="numeric">${s.displayOrder ?? 0}</td>
        <td class="numeric">${s.contentCount ?? 0}</td>
        <td class="text-right">
          <button type="button" class="btn btn-ghost btn-sm" data-skill-edit-id="${s.id}">Düzenle</button>
          <button type="button" class="btn btn-ghost btn-sm" data-skill-delete-id="${s.id}">Sil</button>
        </td>
      </tr>`,
      )
      .join("");
  }

  const totalPages = Math.max(1, Math.ceil(skillTotal / SKILL_PAGE_SIZE));
  $("skill-page-info").textContent = `${skillTotal} beceri · sayfa ${skillPage}/${totalPages}`;
  $("skill-prev-btn").disabled = skillPage <= 1;
  $("skill-next-btn").disabled = skillPage >= totalPages;
}

function openSkillForm(mode, skill = null) {
  skillFormMode = mode;
  skillEditingId = skill?.id ?? null;
  $("skill-form-title").textContent = mode === "create" ? "Yeni Beceri" : "Beceriyi düzenle";
  $("skill-form-code").value = skill?.code ?? "";
  $("skill-form-name").value = skill?.name ?? "";
  $("skill-form-category").value = skill?.category ?? "";
  $("skill-form-description").value = skill?.description ?? "";
  $("skill-form-display-order").value = skill?.displayOrder ?? 0;
  if ($("skill-form-category").options.length <= 1) {
    for (const [value, label] of Object.entries(SKILL_CATEGORY_LABELS)) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label;
      $("skill-form-category").appendChild(opt);
    }
  }
  $("skill-form-error").classList.add("hidden");
  $("skill-form-modal").classList.remove("hidden");
  $("skill-form-code").focus();
}

function closeSkillForm() {
  $("skill-form-modal").classList.add("hidden");
}

function setSkillFormLoading(isLoading) {
  setAsyncButtonState($("skill-form-submit"), isLoading, "Kaydediliyor…");
}

async function submitSkillForm(event) {
  event.preventDefault();
  const errorEl = $("skill-form-error");
  errorEl.classList.add("hidden");

  const payload = {
    code: $("skill-form-code").value.trim(),
    name: $("skill-form-name").value.trim(),
    category: $("skill-form-category").value,
    description: $("skill-form-description").value.trim() || null,
    displayOrder: Number($("skill-form-display-order").value) || 0,
  };

  if (!payload.code) {
    errorEl.textContent = "Kod gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (!payload.name) {
    errorEl.textContent = "Ad gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (!payload.category) {
    errorEl.textContent = "Kategori gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }

  setSkillFormLoading(true);
  try {
    const res =
      skillFormMode === "create"
        ? await contentApi("/skills", { method: "POST", body: JSON.stringify(payload) })
        : await contentApi(`/skills/${encodeURIComponent(skillEditingId)}`, {
            method: "PATCH",
            body: JSON.stringify(payload),
          });
    await parseResponse(res);
    closeSkillForm();
    skillPage = 1;
    await loadSkills();
    void populateContentFilters();
  } catch (err) {
    errorEl.textContent = err.message || "Beceri kaydedilemedi.";
    errorEl.classList.remove("hidden");
  } finally {
    setSkillFormLoading(false);
  }
}

async function deleteSkill(skillId) {
  const skill = skillData.find((s) => s.id === skillId);
  const label = skill ? `${skill.name} (${skill.code})` : skillId;
  if (!window.confirm(`"${label}" becerisini silmek istediğinize emin misiniz?`)) return;
  try {
    const res = await contentApi(`/skills/${encodeURIComponent(skillId)}`, { method: "DELETE" });
    await parseResponse(res);
    skillPage = 1;
    await loadSkills();
    void populateContentFilters();
  } catch (err) {
    showSkillError(err.message || "Beceri silinemedi.");
  }
}

// ---------- Seviye kataloğu ----------

async function loadLevels() {
  hideLevelError();
  const tbody = $("level-list-body");
  tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Yükleniyor…</td></tr>';

  const search = $("level-search").value.trim();
  const params = new URLSearchParams({
    page: levelPage,
    pageSize: LEVEL_PAGE_SIZE,
  });
  if (search) params.set("search", search);

  try {
    const res = await contentApi(`/levels?${params.toString()}`);
    const body = await parseResponse(res);
    levelData = body.items;
    levelTotal = body.total;
    renderLevelList();
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">—</td></tr>';
    showLevelError(err.message || "Seviyeler yüklenemedi.");
  }
}

function showLevelError(message) {
  const el = $("level-error");
  el.textContent = message;
  el.classList.remove("hidden");
}

function hideLevelError() {
  $("level-error").classList.add("hidden");
}

function renderLevelList() {
  const tbody = $("level-list-body");

  if (levelData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Seviye bulunamadı.</td></tr>';
  } else {
    tbody.innerHTML = levelData
      .map(
        (l) => `
      <tr>
        <td><code>${escapeHtml(l.code)}</code></td>
        <td>${escapeHtml(l.name)}</td>
        <td>${l.minScore} – ${l.maxScore}</td>
        <td>${l.gradeBand ? escapeHtml(l.gradeBand) : "—"}</td>
        <td>${l.difficultyMin} – ${l.difficultyMax}</td>
        <td class="numeric">${l.displayOrder ?? 0}</td>
        <td class="text-right">
          <button type="button" class="btn btn-ghost btn-sm" data-level-edit-id="${l.id}">Düzenle</button>
          <button type="button" class="btn btn-ghost btn-sm" data-level-delete-id="${l.id}">Sil</button>
        </td>
      </tr>`,
      )
      .join("");
  }

  const totalPages = Math.max(1, Math.ceil(levelTotal / LEVEL_PAGE_SIZE));
  $("level-page-info").textContent = `${levelTotal} seviye · sayfa ${levelPage}/${totalPages}`;
  $("level-prev-btn").disabled = levelPage <= 1;
  $("level-next-btn").disabled = levelPage >= totalPages;
}

function openLevelForm(mode, level = null) {
  levelFormMode = mode;
  levelEditingId = level?.id ?? null;
  $("level-form-title").textContent = mode === "create" ? "Yeni Seviye" : "Seviyeyi düzenle";
  $("level-form-code").value = level?.code ?? "";
  $("level-form-name").value = level?.name ?? "";
  $("level-form-min-score").value = level?.minScore ?? "";
  $("level-form-max-score").value = level?.maxScore ?? "";
  $("level-form-grade-band").value = level?.gradeBand ?? "";
  $("level-form-difficulty-min").value = level?.difficultyMin ?? "";
  $("level-form-difficulty-max").value = level?.difficultyMax ?? "";
  $("level-form-display-order").value = level?.displayOrder ?? 0;
  $("level-form-error").classList.add("hidden");
  $("level-form-modal").classList.remove("hidden");
  $("level-form-code").focus();
}

function closeLevelForm() {
  $("level-form-modal").classList.add("hidden");
}

function setLevelFormLoading(isLoading) {
  setAsyncButtonState($("level-form-submit"), isLoading, "Kaydediliyor…");
}

async function submitLevelForm(event) {
  event.preventDefault();
  const errorEl = $("level-form-error");
  errorEl.classList.add("hidden");

  const payload = {
    code: $("level-form-code").value.trim(),
    name: $("level-form-name").value.trim(),
    minScore: Number($("level-form-min-score").value),
    maxScore: Number($("level-form-max-score").value),
    gradeBand: $("level-form-grade-band").value.trim() || null,
    difficultyMin: Number($("level-form-difficulty-min").value),
    difficultyMax: Number($("level-form-difficulty-max").value),
    displayOrder: Number($("level-form-display-order").value) || 0,
  };

  if (!payload.code) {
    errorEl.textContent = "Kod gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (!payload.name) {
    errorEl.textContent = "Ad gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (!Number.isFinite(payload.minScore) || !Number.isFinite(payload.maxScore)) {
    errorEl.textContent = "Puan aralığı gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }
  if (!Number.isFinite(payload.difficultyMin) || !Number.isFinite(payload.difficultyMax)) {
    errorEl.textContent = "Zorluk aralığı gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }

  setLevelFormLoading(true);
  try {
    const res =
      levelFormMode === "create"
        ? await contentApi("/levels", { method: "POST", body: JSON.stringify(payload) })
        : await contentApi(`/levels/${encodeURIComponent(levelEditingId)}`, {
            method: "PATCH",
            body: JSON.stringify(payload),
          });
    await parseResponse(res);
    closeLevelForm();
    levelPage = 1;
    await loadLevels();
  } catch (err) {
    errorEl.textContent = err.message || "Seviye kaydedilemedi.";
    errorEl.classList.remove("hidden");
  } finally {
    setLevelFormLoading(false);
  }
}

async function deleteLevel(levelId) {
  const level = levelData.find((l) => l.id === levelId);
  const label = level ? `${level.name} (${level.code})` : levelId;
  if (!window.confirm(`"${label}" seviyesini silmek istediğinize emin misiniz?`)) return;
  try {
    const res = await contentApi(`/levels/${encodeURIComponent(levelId)}`, { method: "DELETE" });
    await parseResponse(res);
    levelPage = 1;
    await loadLevels();
  } catch (err) {
    showLevelError(err.message || "Seviye silinemedi.");
  }
}

// ---------- İçerik / Beceri / Seviye olayları ----------

function setupContentEvents() {
  $("content-list-body").addEventListener("click", (event) => {
    const authoringBtn = event.target.closest("[data-content-authoring-id]");
    const detailBtn = event.target.closest("[data-content-detail-id]");
    const editBtn = event.target.closest("[data-content-edit-id]");
    const deleteBtn = event.target.closest("[data-content-delete-id]");

    if (authoringBtn) {
      void openContentAuthoring(authoringBtn.dataset.contentAuthoringId);
    } else if (detailBtn) {
      void openContentDetail(detailBtn.dataset.contentDetailId);
    } else if (editBtn) {
      const content = contentData.find((c) => c.id === editBtn.dataset.contentEditId);
      if (content) openContentForm("edit", content);
    } else if (deleteBtn) {
      void deleteContent(deleteBtn.dataset.contentDeleteId);
    }
  });

  $("content-search").addEventListener("input", () => {
    contentPage = 1;
    void loadContents();
  });
  $("content-scope-filter").addEventListener("change", () => {
    contentPage = 1;
    const scope = $("content-scope-filter").value;
    $("content-tenant-filter").disabled = scope === "GLOBAL";
    if (scope === "GLOBAL") $("content-tenant-filter").value = "";
    void loadContents();
  });
  $("content-tenant-filter").addEventListener("change", () => {
    contentPage = 1;
    void loadContents();
  });
  $("content-type-filter").addEventListener("change", () => {
    contentPage = 1;
    void loadContents();
  });
  $("content-status-filter").addEventListener("change", () => {
    contentPage = 1;
    void loadContents();
  });
  $("content-skill-filter").addEventListener("change", () => {
    contentPage = 1;
    void loadContents();
  });
  $("content-author-filter").addEventListener("change", () => {
    contentPage = 1;
    void loadContents();
  });
  $("content-sort").addEventListener("change", () => {
    contentPage = 1;
    void loadContents();
  });
  $("content-sort-direction").addEventListener("change", () => {
    contentPage = 1;
    void loadContents();
  });
  $("content-prev-btn").addEventListener("click", () => {
    if (contentPage > 1) {
      contentPage -= 1;
      void loadContents();
    }
  });
  $("content-next-btn").addEventListener("click", () => {
    contentPage += 1;
    void loadContents();
  });

  $("content-create-btn").addEventListener("click", () => openContentForm("create"));
  $("content-form").addEventListener("submit", submitContentForm);
  $("content-form-close").addEventListener("click", closeContentForm);
  $("content-form-cancel").addEventListener("click", closeContentForm);

  $("content-form-scope").addEventListener("change", (event) => {
    $("content-form-tenant-field").classList.toggle("hidden", event.target.value !== "TENANT");
  });

  $("content-detail-close").addEventListener("click", () => {
    $("content-detail-modal").classList.add("hidden");
    void loadContents();
  });
  $("content-detail-edit").addEventListener("click", () => {
    if (!contentDetailCurrent) return;
    $("content-detail-modal").classList.add("hidden");
    openContentForm("edit", contentDetailCurrent);
  });
  $("content-detail-delete").addEventListener("click", () => {
    if (!contentDetailCurrent) return;
    $("content-detail-modal").classList.add("hidden");
    void deleteContent(contentDetailCurrent.id);
  });

  $("content-detail-body").addEventListener("click", (event) => {
    const authoringOpen = event.target.closest("#content-authoring-open");
    const versionView = event.target.closest("[data-version-view]");
    const versionEdit = event.target.closest("[data-version-edit]");
    const versionReview = event.target.closest("[data-version-review]");
    const versionApprove = event.target.closest("[data-version-approve]");
    const versionPublish = event.target.closest("[data-version-publish]");
    const versionRetire = event.target.closest("[data-version-retire]");
    const skillRemove = event.target.closest("[data-skill-remove]");
    const skillAdd = event.target.closest("[data-content-skill-add]");
    const statusApply = event.target.closest("[data-content-status-apply]");
    const newVersion = event.target.closest("#content-new-version-btn");

    if (authoringOpen) {
      void openContentAuthoring(contentDetailCurrent?.id);
    } else if (newVersion) {
      window.__versionFormMode = "new";
      window.__versionFormId = null;
      openVersionForm("new");
    } else if (versionView) {
      void viewVersion(versionView.dataset.versionView);
    } else if (versionEdit) {
      void (async () => {
        try {
          const res = await contentApi(
            `/content-versions/${encodeURIComponent(versionEdit.dataset.versionEdit)}`,
          );
          const v = await parseResponse(res);
          window.__versionFormMode = "edit";
          window.__versionFormId = v.id;
          openVersionForm("edit", v);
        } catch (err) {
          showContentError(err.message || "Sürüm yüklenemedi.");
        }
      })();
    } else if (versionReview) {
      void reviewVersion(versionReview.dataset.versionReview);
    } else if (versionApprove) {
      void approveVersion(versionApprove.dataset.versionApprove);
    } else if (versionPublish) {
      void publishVersion(versionPublish.dataset.versionPublish);
    } else if (versionRetire) {
      void retireVersion(versionRetire.dataset.versionRetire);
    } else if (skillRemove) {
      void removeContentSkill(skillRemove.dataset.skillRemove);
    } else if (skillAdd) {
      void addContentSkill();
    } else if (statusApply) {
      void applyContentStatus(contentDetailCurrent?.id);
    }
  });

  $("version-form").addEventListener("submit", submitVersionForm);
  const cancelVersionAuthoring = () => {
    contentAuthoringReturnAfterVersion = false;
    closeVersionForm();
  };
  $("version-form-close").addEventListener("click", cancelVersionAuthoring);
  $("version-form-cancel").addEventListener("click", cancelVersionAuthoring);
  $("version-form-body").addEventListener("input", updateVersionWordCount);

  $("version-detail-close").addEventListener("click", () => {
    $("version-detail-modal").classList.add("hidden");
  });
  $("version-detail-close-action").addEventListener("click", () => {
    $("version-detail-modal").classList.add("hidden");
  });

  $("content-authoring-passage-form").addEventListener("submit", saveContentAuthoring);
  for (const id of [
    "content-authoring-title-input",
    "content-authoring-difficulty",
    "content-authoring-body",
    "content-authoring-skill",
  ]) {
    $(id).addEventListener("input", markContentAuthoringDirty);
    $(id).addEventListener("change", markContentAuthoringDirty);
  }
  $("content-authoring-body").addEventListener("input", updateContentAuthoringWordCount);
  $("content-authoring-version-select").addEventListener("change", (event) => {
    if (
      contentAuthoringDirty &&
      !window.confirm("Kaydedilmemiş değişiklikler var. Başka bir sürüme geçilsin mi?")
    ) {
      event.target.value = contentAuthoringVersion?.id ?? "";
      return;
    }
    contentAuthoringDirty = false;
    void selectContentAuthoringVersion(event.target.value);
  });
  $("content-authoring-preview-btn").addEventListener("click", () => {
    const preview = $("content-authoring-preview");
    const hidden = preview.classList.toggle("hidden");
    $("content-authoring-preview-btn").textContent = hidden
      ? "Önizlemeyi Göster"
      : "Önizlemeyi Gizle";
    if (!hidden) void loadContentAuthoringPreview();
  });
  $("content-authoring-new-question").addEventListener("click", () => {
    void openAuthoringQuestionBuilder();
  });
  $("content-authoring-new-version").addEventListener("click", () => {
    void runContentAuthoringLifecycle("new-version");
  });
  $("content-authoring-question-list").addEventListener("click", (event) => {
    const view = event.target.closest("[data-authoring-question-view]");
    const edit = event.target.closest("[data-authoring-question-edit]");
    const newVersion = event.target.closest("[data-authoring-question-version]");
    if (view) void openQuestionDetail(view.dataset.authoringQuestionView);
    else if (edit)
      void openAuthoringQuestionEdit(edit.dataset.questionId, edit.dataset.authoringQuestionEdit);
    else if (newVersion)
      void openAuthoringQuestionNewVersion(newVersion.dataset.authoringQuestionVersion);
  });
  $("content-authoring-lifecycle").addEventListener("click", (event) => {
    const action = event.target.closest("[data-authoring-action]");
    if (action) void runContentAuthoringLifecycle(action.dataset.authoringAction);
  });
  $("content-authoring-close").addEventListener("click", closeContentAuthoring);
  $("content-authoring-close-action").addEventListener("click", closeContentAuthoring);
  window.addEventListener("beforeunload", (event) => {
    if (!contentAuthoringDirty) return;
    event.preventDefault();
    event.returnValue = "";
  });
}

function setupSkillEvents() {
  $("skill-list-body").addEventListener("click", (event) => {
    const editBtn = event.target.closest("[data-skill-edit-id]");
    const deleteBtn = event.target.closest("[data-skill-delete-id]");

    if (editBtn) {
      const skill = skillData.find((s) => s.id === editBtn.dataset.skillEditId);
      if (skill) openSkillForm("edit", skill);
    } else if (deleteBtn) {
      void deleteSkill(deleteBtn.dataset.skillDeleteId);
    }
  });

  $("skill-search").addEventListener("input", () => {
    skillPage = 1;
    void loadSkills();
  });
  $("skill-category-filter").addEventListener("change", () => {
    skillPage = 1;
    void loadSkills();
  });
  $("skill-prev-btn").addEventListener("click", () => {
    if (skillPage > 1) {
      skillPage -= 1;
      void loadSkills();
    }
  });
  $("skill-next-btn").addEventListener("click", () => {
    skillPage += 1;
    void loadSkills();
  });

  $("skill-create-btn").addEventListener("click", () => openSkillForm("create"));
  $("skill-form").addEventListener("submit", submitSkillForm);
  $("skill-form-close").addEventListener("click", closeSkillForm);
  $("skill-form-cancel").addEventListener("click", closeSkillForm);

  populateSkillCategoryFilter();
}

function setupLevelEvents() {
  $("level-list-body").addEventListener("click", (event) => {
    const editBtn = event.target.closest("[data-level-edit-id]");
    const deleteBtn = event.target.closest("[data-level-delete-id]");

    if (editBtn) {
      const level = levelData.find((l) => l.id === editBtn.dataset.levelEditId);
      if (level) openLevelForm("edit", level);
    } else if (deleteBtn) {
      void deleteLevel(deleteBtn.dataset.levelDeleteId);
    }
  });

  $("level-search").addEventListener("input", () => {
    levelPage = 1;
    void loadLevels();
  });
  $("level-prev-btn").addEventListener("click", () => {
    if (levelPage > 1) {
      levelPage -= 1;
      void loadLevels();
    }
  });
  $("level-next-btn").addEventListener("click", () => {
    levelPage += 1;
    void loadLevels();
  });

  $("level-create-btn").addEventListener("click", () => openLevelForm("create"));
  $("level-form").addEventListener("submit", submitLevelForm);
  $("level-form-close").addEventListener("click", closeLevelForm);
  $("level-form-cancel").addEventListener("click", closeLevelForm);
}

function setupBranchEvents() {
  $("branch-list-body").addEventListener("click", (event) => {
    const detailBtn = event.target.closest("[data-branch-detail-id]");
    const editBtn = event.target.closest("[data-branch-edit-id]");
    const deleteBtn = event.target.closest("[data-branch-delete-id]");

    if (detailBtn) {
      void openBranchDetail(detailBtn.dataset.branchDetailId);
    } else if (editBtn) {
      const branch = branchData.find((b) => b.id === editBtn.dataset.branchEditId);
      if (branch) openBranchForm("edit", branch);
    } else if (deleteBtn) {
      void deleteBranch(deleteBtn.dataset.branchDeleteId);
    }
  });

  $("branch-search").addEventListener("input", () => {
    branchPage = 1;
    void loadBranches();
  });
  $("branch-tenant-filter").addEventListener("change", () => {
    branchPage = 1;
    void loadBranches();
  });
  $("branch-status-filter").addEventListener("change", () => {
    branchPage = 1;
    void loadBranches();
  });
  $("branch-prev-btn").addEventListener("click", () => {
    if (branchPage > 1) {
      branchPage -= 1;
      void loadBranches();
    }
  });
  $("branch-next-btn").addEventListener("click", () => {
    branchPage += 1;
    void loadBranches();
  });

  $("branch-create-btn").addEventListener("click", () => openBranchForm("create"));
  $("branch-form").addEventListener("submit", submitBranchForm);
  $("branch-form-close").addEventListener("click", closeBranchForm);
  $("branch-form-cancel").addEventListener("click", closeBranchForm);

  // Kurum seçilince uygun şube müdürleri yüklenir.
  $("branch-form-tenant").addEventListener("change", (event) => {
    void populateBranchFormManagers(event.target.value);
  });

  $("branch-detail-close").addEventListener("click", () => {
    $("branch-detail-modal").classList.add("hidden");
  });
  $("branch-detail-edit").addEventListener("click", () => {
    if (!branchDetailCurrent) return;
    $("branch-detail-modal").classList.add("hidden");
    openBranchForm("edit", branchDetailCurrent);
  });
  $("branch-detail-delete").addEventListener("click", () => {
    if (!branchDetailCurrent) return;
    $("branch-detail-modal").classList.add("hidden");
    void deleteBranch(branchDetailCurrent.id);
  });

  // Detay içi olaylar: müdür atama/kaldırma, durum uygulama.
  $("branch-detail-body").addEventListener("click", (event) => {
    const assignBtn = event.target.closest("[data-branch-manager-assign]");
    const removeBtn = event.target.closest("[data-branch-manager-remove]");
    const statusBtn = event.target.closest("[data-branch-status-apply]");

    if (assignBtn) {
      void assignBranchManager(branchDetailCurrent?.id);
    } else if (removeBtn) {
      void removeBranchManager(branchDetailCurrent?.id);
    } else if (statusBtn) {
      void applyBranchStatus(branchDetailCurrent?.id);
    }
  });
}

// Backdrop clicks are intentionally inert; modals close only through explicit actions.
// ========== Question Version Media Detail ==========
const QVMEDIA_ROLE_LABELS = {
  MAIN: "Ana Görsel",
  OPTION: "Seçenek Medyası",
  EXPLANATION: "Açıklama",
  HINT: "İpucu",
};
function qvMediaRoleLabel(role) {
  return QVMEDIA_ROLE_LABELS[role] ?? role;
}
async function openQuestionVersionMediaDetail(mediaId) {
  const modal = $("question-version-media-detail-modal");
  const body = $("question-version-media-detail-body");
  const title = $("question-version-media-detail-title");
  if (!body) return;
  body.innerHTML = '<p class="muted">Yükleniyor…</p>';
  title.textContent = "Sürüm medyası detayı";
  modal.classList.remove("hidden");
  try {
    const res = await questionApi(`/media/${mediaId}`);
    const m = await parseResponse(res);
    const binding = (questionVersionMediaData || []).find((b) => b.mediaId === mediaId);
    const role = binding?.role ?? m.role ?? "MAIN";
    const position = binding?.position ?? m.position ?? 0;
    title.textContent = `${m.type} · ${qvMediaRoleLabel(role)}`;
    body.innerHTML = `
      <div class="detail-grid">
        <div class="info-item"><dt>Tip</dt><dd>${escapeHtml(m.type)}</dd></div>
        <div class="info-item"><dt>Rol</dt><dd>${qvMediaRoleLabel(role)}</dd></div>
        <div class="info-item"><dt>Pozisyon</dt><dd>${position}</dd></div>
        <div class="info-item"><dt>Oluşturulma</dt><dd>${escapeHtml(formatDateTime(m.createdAt))}</dd></div>
        <div class="info-item"><dt>URL</dt><dd>${escapeHtml(m.url)}</dd></div>
        <div class="info-item"><dt>MIME</dt><dd>${escapeHtml(m.mimeType)}</dd></div>
        <div class="info-item"><dt>Boyut</dt><dd>${m.width ?? "—"} × ${m.height ?? "—"}</dd></div>
        <div class="info-item"><dt>Süre</dt><dd>${m.durationMs ? m.durationMs + " ms" : "—"}</dd></div>
        <div class="info-item"><dt>Alt Metin</dt><dd>${escapeHtml(m.altText ?? "—")}</dd></div>
        <div class="info-item"><dt>Altyazı</dt><dd>${escapeHtml(m.caption ?? "—")}</dd></div>
        <div class="info-item"><dt>Boyut</dt><dd>${m.sizeBytes ?? "—"} byte</dd></div>
        <div class="info-item"><dt>Hash</dt><dd>${escapeHtml(m.hash)}</dd></div>
        <div class="info-item"><dt>Oluşturan</dt><dd>${escapeHtml(m.createdByName ?? "—")}</dd></div>
      </div>`;
  } catch (err) {
    body.innerHTML = `<p class="error">${escapeHtml(err.message || "Sürüm medyası detayı yüklenemedi.")}</p>`;
  }
}
function closeQuestionMediaDetail() {
  const m = $("question-media-detail-modal");
  if (m) m.classList.add("hidden");
}
function closeQuestionVersionMediaDetail() {
  const m = $("question-version-media-detail-modal");
  if (m) m.classList.add("hidden");
}
function setupQuestionVersionMediaEvents() {
  const qvmList = $("question-version-media-list");
  if (qvmList) {
    qvmList.addEventListener("click", (e) => {
      const viewBtn = e.target.closest("[data-qvmedia-view]");
      if (viewBtn) void openQuestionVersionMediaDetail(viewBtn.dataset.qvmediaView);
      const detachBtn = e.target.closest("[data-qvmedia-detach]");
      if (detachBtn) void handleVersionMediaDetach(detachBtn.dataset.qvmediaDetach);
    });
  }
  const qvmAddBtn = $("question-version-media-add-btn");
  if (qvmAddBtn) qvmAddBtn.addEventListener("click", handleVersionMediaAttach);
}
// ---------------------------------------------------------------------------
// AŞAMA 6 — Assignment (Ödev) Yönetimi
// ---------------------------------------------------------------------------
const ASSIGNMENT_STATUS_LABELS = {
  DRAFT: "Taslak",
  SCHEDULED: "Zamanlanmış",
  ACTIVE: "Aktif",
  CLOSED: "Kapalı",
};
const ASSIGNMENT_PAGE_SIZE = 20;
let assignmentPage = 1;
let assignmentData = [];
let assignmentFormMode = "create";
let assignmentEditingId = null;
let assignmentDetailCurrent = null;
let isPlatformUser = null;
let isTeacherUser = false;
let isPersonalBillingUser = false;
let currentTenantId = null;
let currentTenantName = "Kurum";
let currentTenantType = null;
let teacherResultsPayload = null;
let teacherStudentProgressPayload = null;

function assignmentApi(path, options = {}) {
  const { accessToken, tenantId } = getStoredTokens();
  const method = options.method ?? "GET";
  const headers = { ...authHeaders(accessToken, tenantId), ...(options.headers ?? {}) };
  if (method === "DELETE") delete headers["content-type"];
  return fetch(`/admin/assignments${path}`, { ...options, method, headers });
}

function studentAssignmentApi(path, options = {}) {
  const method = options.method ?? "GET";
  return authenticatedFetch(`/student/assignments${path}`, { ...options, method });
}

function teacherAssignmentApi(path, options = {}) {
  const method = options.method ?? "GET";
  return authenticatedFetch(`/teacher/assignments${path}`, { ...options, method });
}

function teacherApi(path, options = {}) {
  const method = options.method ?? "GET";
  return authenticatedFetch(`/teacher${path}`, { ...options, method });
}

function studentRecommendationApi(path, options = {}) {
  const method = options.method ?? "GET";
  return authenticatedFetch(`/student/assignment-recommendations${path}`, { ...options, method });
}

function teacherRecommendationApi(path, options = {}) {
  const method = options.method ?? "GET";
  return authenticatedFetch(`/teacher/assignment-recommendations${path}`, { ...options, method });
}

function teacherAutomationApi(path, options = {}) {
  const method = options.method ?? "GET";
  return authenticatedFetch(`/teacher/assignment-automation${path}`, { ...options, method });
}

let teacherManagedClasses = [];
let teacherClassDetailCurrent = null;
let teacherClassEditingId = null;

function showTeacherClassError(message) {
  const error = $("teacher-class-error");
  if (!error) return;
  error.textContent = message;
  error.classList.remove("hidden");
}

function hideTeacherClassError() {
  $("teacher-class-error")?.classList.add("hidden");
}

function teacherClassStatusBadge(status) {
  const labels = { ACTIVE: "Aktif", ARCHIVED: "Arşivlendi" };
  const classes = { ACTIVE: "badge badge-success", ARCHIVED: "badge badge-neutral" };
  return `<span class="${classes[status] ?? "badge"}">${labels[status] ?? escapeHtml(status)}</span>`;
}

function enrollmentStatusBadgeForTeacher(status) {
  const labels = { ACTIVE: "Aktif", LEFT: "Ayrıldı", COMPLETED: "Tamamlandı" };
  const classes = {
    ACTIVE: "badge badge-success",
    LEFT: "badge badge-neutral",
    COMPLETED: "badge badge-info",
  };
  return `<span class="${classes[status] ?? "badge"}">${labels[status] ?? escapeHtml(status)}</span>`;
}

function renderTeacherManagedClasses() {
  const body = $("teacher-class-list-body");
  if (!body) return;
  if (teacherManagedClasses.length === 0) {
    body.innerHTML =
      '<tr><td colspan="7" class="empty-cell">Henüz yetkili olduğun bir sınıf yok.</td></tr>';
    return;
  }
  body.innerHTML = teacherManagedClasses
    .map(
      (item) => `<tr>
        <td><strong>${escapeHtml(item.name)}</strong><br><span class="muted">${item.gradeLevel}. sınıf</span></td>
        <td>${escapeHtml(item.branchName)}</td>
        <td>${escapeHtml(item.academicYearName)}</td>
        <td>${teacherClassStatusBadge(item.status)}</td>
        <td>${item.studentCount}</td>
        <td>${item.assignmentCount}</td>
        <td class="text-right"><div class="table-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-teacher-class-open="${escapeHtml(item.id)}">Öğrenciler</button>
          <button type="button" class="btn btn-ghost btn-sm" data-teacher-class-edit="${escapeHtml(item.id)}">Düzenle</button>
          <button type="button" class="btn btn-ghost btn-sm" data-teacher-class-assignments="${escapeHtml(item.id)}">Ödevler</button>
          <button type="button" class="btn btn-ghost btn-sm" data-teacher-class-status="${escapeHtml(item.id)}" data-status-target="${item.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE"}">${item.status === "ACTIVE" ? "Arşivle" : "Etkinleştir"}</button>
        </div></td>
      </tr>`,
    )
    .join("");
}

async function loadTeacherManagedClasses() {
  hideTeacherClassError();
  const body = $("teacher-class-list-body");
  if (body) body.innerHTML = '<tr><td colspan="7" class="empty-cell">Yükleniyor…</td></tr>';
  try {
    teacherManagedClasses = await parseResponse(await teacherApi("/managed-classes"));
    renderTeacherManagedClasses();
  } catch (err) {
    if (body) body.innerHTML = '<tr><td colspan="7" class="empty-cell">—</td></tr>';
    showTeacherClassError(err.message || "Sınıflar yüklenemedi.");
  }
}

async function openTeacherClassForm(item = null) {
  teacherClassEditingId = item?.id ?? null;
  $("teacher-class-form-title").textContent = "Sınıfı düzenle";
  $("teacher-class-form-name").value = item?.name ?? "";
  $("teacher-class-form-grade").value = item?.gradeLevel ?? "";
  $("teacher-class-form-error").classList.add("hidden");
  $("teacher-class-form-modal").classList.remove("hidden");
  $("teacher-class-form-name").focus();
}

function closeTeacherClassForm() {
  $("teacher-class-form-modal")?.classList.add("hidden");
}

async function submitTeacherClassForm(event) {
  event.preventDefault();
  const error = $("teacher-class-form-error");
  const button = $("teacher-class-form-submit");
  error.classList.add("hidden");
  const name = $("teacher-class-form-name").value.trim();
  const gradeLevel = Number($("teacher-class-form-grade").value);
  const payload = { name, gradeLevel };
  button.disabled = true;
  try {
    const options = {
      method: "PATCH",
      body: JSON.stringify(payload),
    };
    await parseResponse(
      await teacherApi(`/classes/${encodeURIComponent(teacherClassEditingId)}`, options),
    );
    closeTeacherClassForm();
    await loadTeacherManagedClasses();
  } catch (err) {
    error.textContent = err.message || "Sınıf kaydedilemedi.";
    error.classList.remove("hidden");
  } finally {
    button.disabled = false;
  }
}

function renderTeacherClassDetail(detail) {
  teacherClassDetailCurrent = detail;
  $("teacher-class-detail-title").textContent = `${detail.name} · Sınıfı`;
  const options = (detail.studentOptions ?? []).filter(
    (item) => item.enrollmentStatus !== "ACTIVE",
  );
  const optionMarkup = options.length
    ? options
        .map(
          (item) =>
            `<option value="${escapeHtml(item.studentId)}">${escapeHtml(item.displayName)}${item.enrollmentStatus ? ` (${item.enrollmentStatus === "LEFT" ? "yeniden ekle" : "tamamlandı"})` : ""}</option>`,
        )
        .join("")
    : '<option value="">Eklenebilecek öğrenci yok</option>';
  const students = detail.students?.length
    ? detail.students
        .map(
          (student) => `<tr>
            <td><strong>${escapeHtml(student.displayName)}</strong>${student.email ? `<br><span class="muted">${escapeHtml(student.email)}</span>` : ""}</td>
            <td>${enrollmentStatusBadgeForTeacher(student.enrollmentStatus)}</td>
            <td>${student.lastActivityAt ? escapeHtml(insightDate(student.lastActivityAt, true)) : "—"}</td>
            <td class="text-right">${student.enrollmentStatus === "ACTIVE" ? `<button type="button" class="btn btn-ghost btn-sm" data-teacher-class-progress="${escapeHtml(student.studentId)}">Gelişimi gör</button><button type="button" class="btn btn-ghost btn-sm" data-teacher-class-remove="${escapeHtml(student.studentId)}">Sınıftan çıkar</button>` : "—"}</td>
          </tr>`,
        )
        .join("")
    : '<tr><td colspan="4" class="empty-cell">Bu sınıfta henüz öğrenci yok.</td></tr>';
  $("teacher-class-detail-body").innerHTML = `
    <div class="info-grid">
      <div class="info-item"><dt>Durum</dt><dd>${teacherClassStatusBadge(detail.status)}</dd></div>
      <div class="info-item"><dt>Şube</dt><dd>${escapeHtml(detail.branchName)}</dd></div>
      <div class="info-item"><dt>Akademik yıl</dt><dd>${escapeHtml(detail.academicYearName)}</dd></div>
      <div class="info-item"><dt>Özet</dt><dd>${detail.studentCount} öğrenci · ${detail.assignmentCount} ödev</dd></div>
    </div>
    <div class="modal-actions" style="justify-content: flex-start; padding: 12px 0 0">
      <button type="button" class="btn btn-ghost btn-sm" data-teacher-class-detail-assignments="${escapeHtml(detail.id)}">Ödevlere git</button>
      <button type="button" class="btn btn-ghost btn-sm" data-teacher-class-detail-analytics="${escapeHtml(detail.id)}">Sınıf gelişimi</button>
    </div>
    <section class="detail-section"><h4>Öğrenci ekle</h4><div style="display:flex; gap:8px; align-items:end; flex-wrap:wrap"><label class="field" style="flex:1; min-width:220px; margin:0"><span>Öğrenci</span><select id="teacher-class-student-select">${optionMarkup}</select></label><button type="button" class="btn btn-primary" data-teacher-class-add-student="${escapeHtml(detail.id)}" ${options.length ? "" : "disabled"}>Öğrenciyi ekle</button></div><div id="teacher-class-detail-error" class="error-banner hidden" role="alert" style="margin-top:12px"></div></section>
    <section class="detail-section"><h4>Öğrenciler</h4><div class="table-wrap"><table class="data-table"><thead><tr><th>Öğrenci</th><th>Katılım</th><th>Son aktivite</th><th></th></tr></thead><tbody>${students}</tbody></table></div></section>`;
}

async function openTeacherClassDetail(classId) {
  $("teacher-class-detail-modal").classList.remove("hidden");
  $("teacher-class-detail-body").innerHTML = '<p class="muted">Sınıf bilgileri yükleniyor…</p>';
  try {
    renderTeacherClassDetail(
      await parseResponse(await teacherApi(`/classes/${encodeURIComponent(classId)}`)),
    );
  } catch (err) {
    $("teacher-class-detail-body").innerHTML =
      `<p class="error">${escapeHtml(err.message || "Sınıf bilgileri yüklenemedi.")}</p>`;
  }
}

async function addTeacherClassStudentFromDetail(classId) {
  const studentId = $("teacher-class-student-select")?.value;
  const error = $("teacher-class-detail-error");
  if (!studentId) return;
  error.classList.add("hidden");
  try {
    renderTeacherClassDetail(
      await parseResponse(
        await teacherApi(`/classes/${encodeURIComponent(classId)}/students`, {
          method: "POST",
          body: JSON.stringify({ studentId }),
        }),
      ),
    );
    await loadTeacherManagedClasses();
  } catch (err) {
    error.textContent = err.message || "Öğrenci sınıfa eklenemedi.";
    error.classList.remove("hidden");
  }
}

async function removeTeacherClassStudentFromDetail(classId, studentId) {
  if (
    !window.confirm(
      "Bu öğrenciyi sınıftan çıkarmak istediğine emin misin? Öğrencinin geçmiş verileri korunur.",
    )
  )
    return;
  try {
    renderTeacherClassDetail(
      await parseResponse(
        await teacherApi(
          `/classes/${encodeURIComponent(classId)}/students/${encodeURIComponent(studentId)}`,
          { method: "DELETE" },
        ),
      ),
    );
    await loadTeacherManagedClasses();
  } catch (err) {
    const error = $("teacher-class-detail-error");
    error.textContent = err.message || "Öğrenci sınıftan çıkarılamadı.";
    error.classList.remove("hidden");
  }
}

async function updateTeacherClassStatusFromList(classId, status) {
  try {
    await parseResponse(
      await teacherApi(`/classes/${encodeURIComponent(classId)}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
    );
    await loadTeacherManagedClasses();
  } catch (err) {
    showTeacherClassError(err.message || "Sınıf durumu güncellenemedi.");
  }
}

async function openTeacherClassRelatedPage(classId, mode) {
  navigate("assignments");
  try {
    await populateTeacherRecommendationClasses();
    const recommendation = $("teacher-recommendation-class");
    const filter = $("teacher-assignment-class-filter");
    if (recommendation) recommendation.value = classId;
    if (filter) filter.value = classId;
    assignmentPage = 1;
    await loadAssignments();
    if (mode === "analytics") await loadTeacherClassAnalytics(classId);
    else await loadTeacherRecommendations();
  } catch (err) {
    showAssignmentError(err.message || "Sınıf görünümü açılamadı.");
  }
}

function setupTeacherClassEvents() {
  $("teacher-class-form")?.addEventListener("submit", submitTeacherClassForm);
  $("teacher-class-form-close")?.addEventListener("click", closeTeacherClassForm);
  $("teacher-class-form-cancel")?.addEventListener("click", closeTeacherClassForm);
  $("teacher-class-detail-close")?.addEventListener("click", () =>
    $("teacher-class-detail-modal").classList.add("hidden"),
  );
  $("teacher-class-list-body")?.addEventListener("click", (event) => {
    const open = event.target.closest("[data-teacher-class-open]");
    if (open) {
      void openTeacherClassDetail(open.dataset.teacherClassOpen);
      return;
    }
    const edit = event.target.closest("[data-teacher-class-edit]");
    if (edit) {
      const item = teacherManagedClasses.find(
        (candidate) => candidate.id === edit.dataset.teacherClassEdit,
      );
      if (item) void openTeacherClassForm(item);
      return;
    }
    const status = event.target.closest("[data-teacher-class-status]");
    if (status) {
      void updateTeacherClassStatusFromList(
        status.dataset.teacherClassStatus,
        status.dataset.statusTarget,
      );
      return;
    }
    const assignments = event.target.closest("[data-teacher-class-assignments]");
    if (assignments) {
      void openTeacherClassRelatedPage(assignments.dataset.teacherClassAssignments, "assignments");
    }
  });
  $("teacher-class-detail-body")?.addEventListener("click", (event) => {
    if (!teacherClassDetailCurrent) return;
    const add = event.target.closest("[data-teacher-class-add-student]");
    if (add) {
      void addTeacherClassStudentFromDetail(add.dataset.teacherClassAddStudent);
      return;
    }
    const remove = event.target.closest("[data-teacher-class-remove]");
    if (remove) {
      void removeTeacherClassStudentFromDetail(
        teacherClassDetailCurrent.id,
        remove.dataset.teacherClassRemove,
      );
      return;
    }
    const progress = event.target.closest("[data-teacher-class-progress]");
    if (progress) {
      void loadTeacherStudentProgress(
        teacherClassDetailCurrent.id,
        progress.dataset.teacherClassProgress,
      );
      return;
    }
    const assignments = event.target.closest("[data-teacher-class-detail-assignments]");
    if (assignments) {
      $("teacher-class-detail-modal").classList.add("hidden");
      void openTeacherClassRelatedPage(
        assignments.dataset.teacherClassDetailAssignments,
        "assignments",
      );
      return;
    }
    const analytics = event.target.closest("[data-teacher-class-detail-analytics]");
    if (analytics) {
      $("teacher-class-detail-modal").classList.add("hidden");
      void openTeacherClassRelatedPage(analytics.dataset.teacherClassDetailAnalytics, "analytics");
    }
  });
}

function showRecommendationError(id, message) {
  const element = $(id);
  if (!element) return;
  element.textContent = message;
  element.classList.remove("hidden");
}

function hideRecommendationError(id) {
  $(id)?.classList.add("hidden");
}

function recommendationStatusLabel(status) {
  return status === "ACCEPTED" ? "Atandı" : status === "DISMISSED" ? "Gizlendi" : "Yeni";
}

function recommendationTemplateTypeLabel(type) {
  return (
    {
      MULTIPLE_CHOICE: "Çoktan seçmeli çalışma",
      TRUE_FALSE: "Doğru / yanlış çalışması",
      SHORT_ANSWER: "Kısa cevap çalışması",
    }[type] || "Ek çalışma"
  );
}

function renderStudentRecommendations(payload) {
  const list = $("student-recommendation-list");
  if (!list) return;
  const items = payload?.items ?? [];
  const unavailable = payload?.unavailable ?? [];
  const cards = items.map((item) => {
    const action =
      item.status === "PENDING"
        ? `<button type="button" class="btn btn-primary btn-sm" data-student-recommendation-accept="${escapeHtml(item.id)}">Çalışmayı ekle</button>`
        : `<span class="badge badge-success">${escapeHtml(recommendationStatusLabel(item.status))}</span>`;
    return `<article class="learning-card assignment-student-card"><div class="learning-card-icon" aria-hidden="true">💡</div><div class="learning-card-content"><div class="learning-card-topline"><span class="badge badge-info">${escapeHtml(item.skill.name)}</span><span class="muted">${escapeHtml(recommendationTemplateTypeLabel(item.template.type))}</span></div><h3>${escapeHtml(item.template.title)}</h3><p class="muted">${escapeHtml(item.reason)}</p><div class="learning-card-actions">${action}</div></div></article>`;
  });
  const unavailableMarkup = unavailable
    .map((item) => `<p class="muted">${escapeHtml(item.skillName)}: ${escapeHtml(item.reason)}</p>`)
    .join("");
  list.innerHTML =
    cards.join("") ||
    `<p class="muted">Şu an yeni bir çalışma önerisi yok.</p>${unavailableMarkup}`;
}

async function loadStudentRecommendations() {
  if (!isLearnerShellUser || isTeacherUser) return;
  $("student-recommendations-auto")?.classList.toggle(
    "hidden",
    currentTenantType === "ORGANIZATION",
  );
  hideRecommendationError("student-recommendations-error");
  const list = $("student-recommendation-list");
  if (list) list.innerHTML = '<p class="muted">Öneriler yükleniyor…</p>';
  try {
    renderStudentRecommendations(
      await parseResponse(
        await studentRecommendationApi("/refresh", {
          method: "POST",
          body: JSON.stringify({ studentId: currentUserId }),
        }),
      ),
    );
  } catch (err) {
    showRecommendationError(
      "student-recommendations-error",
      err.message || "Öneriler yüklenemedi.",
    );
    if (list) list.innerHTML = "";
  }
}

function renderTeacherRecommendations(payload) {
  const list = $("teacher-recommendation-list");
  if (!list) return;
  const items = payload?.items ?? [];
  list.innerHTML = items.length
    ? items
        .map(
          (item) =>
            `<article class="learning-card assignment-student-card"><div class="learning-card-icon" aria-hidden="true">🎯</div><div class="learning-card-content"><div class="learning-card-topline"><span class="badge badge-info">${escapeHtml(item.studentName || "Öğrenci")}</span><span class="muted">${escapeHtml(item.skill.name)}</span></div><h3>${escapeHtml(item.template.title)}</h3><p class="muted">${escapeHtml(item.reason)}</p><div class="learning-card-actions">${item.status === "PENDING" ? `<button type="button" class="btn btn-primary btn-sm" data-teacher-recommendation-accept="${escapeHtml(item.id)}">Ödevi ata</button><button type="button" class="btn btn-ghost btn-sm" data-teacher-recommendation-dismiss="${escapeHtml(item.id)}">Gizle</button>` : `<span class="badge badge-success">${escapeHtml(recommendationStatusLabel(item.status))}</span>`}</div></div></article>`,
        )
        .join("")
    : '<p class="muted">Yetki alanındaki öğrenciler için bekleyen öneri yok.</p>';
}

function formatTeacherDuration(ms) {
  return ms === null || ms === undefined ? "—" : formatAssignmentDuration(ms);
}

function renderTeacherClassAnalytics(payload) {
  const section = $("teacher-class-analytics");
  const body = $("teacher-class-analytics-body");
  if (!section || !body) return;
  const summary = payload.summary;
  const skills = payload.skills ?? [];
  const recommendations = payload.recommendations ?? [];
  body.innerHTML = `
    <div class="info-grid">
      <div class="info-item"><dt>Öğrenci</dt><dd>${summary.totalStudents}</dd></div>
      <div class="info-item"><dt>Ödev</dt><dd>${summary.totalAssignments}</dd></div>
      <div class="info-item"><dt>Başlanan</dt><dd>${summary.started}</dd></div>
      <div class="info-item"><dt>Tamamlanan</dt><dd>${summary.completed}</dd></div>
      <div class="info-item"><dt>Tamamlanma</dt><dd>%${summary.completionRate}</dd></div>
      <div class="info-item"><dt>Ortalama başarı</dt><dd>${summary.averagePercentage === null ? "—" : `%${summary.averagePercentage}`}</dd></div>
      <div class="info-item"><dt>Ortalama süre</dt><dd>${formatTeacherDuration(summary.averageDurationMs)}</dd></div>
    </div>
    <section class="detail-section"><h4>Öğrenci gelişimleri</h4>${payload.students?.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Öğrenci</th><th>Atandı</th><th>Başlandı</th><th>Tamamlandı</th><th>Oran</th><th>Başarı</th><th>Son çalışma</th><th></th></tr></thead><tbody>${payload.students.map((student) => `<tr><td><strong>${escapeHtml(student.name)}</strong>${student.email ? `<br><span class="muted">${escapeHtml(student.email)}</span>` : ""}</td><td>${student.assigned}</td><td>${student.started}</td><td>${student.completed}</td><td>%${student.completionRate}</td><td>${student.averagePercentage === null ? "—" : `%${student.averagePercentage}`}</td><td>${student.lastActivityAt ? escapeHtml(insightDate(student.lastActivityAt, true)) : "—"}</td><td class="text-right"><button type="button" class="btn btn-ghost btn-sm" data-teacher-student-progress-id="${escapeHtml(student.studentId)}">Gelişimi gör</button></td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">Bu sınıfta aktif öğrenci yok.</p>'}</section>
    <section class="detail-section"><h4>Beceri görünümü</h4>${skills.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Beceri</th><th>Ortalama</th><th>Öğrenci</th></tr></thead><tbody>${skills.map((skill) => `<tr><td>${escapeHtml(skill.name)}</td><td>%${skill.averagePercentage}</td><td>${skill.studentCount}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">Tamamlanmış beceri sonucu henüz yok.</p>'}</section>
    <section class="detail-section"><h4>Sınıf ödevleri</h4>${payload.assignments?.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Ödev</th><th>Durum</th><th>Atandı</th><th>Başlandı</th><th>Tamamlandı</th><th>Oran</th><th>Başarı</th></tr></thead><tbody>${payload.assignments.map((assignment) => `<tr><td>${escapeHtml(assignment.title)}</td><td>${assignmentStatusBadge(assignment.status)}</td><td>${assignment.assigned}</td><td>${assignment.started}</td><td>${assignment.completed}</td><td>%${assignment.completionRate}</td><td>${assignment.averagePercentage === null ? "—" : `%${assignment.averagePercentage}`}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">Bu sınıfta henüz ödev yok.</p>'}</section>
    <section class="detail-section"><h4>Sınıf önerileri</h4>${recommendations.length ? `<div class="stack">${recommendations.map((item) => `<div class="card" style="padding:12px"><div class="student-progress-label"><strong>${escapeHtml(item.skill.name)}</strong><span>${item.affectedStudentCount} öğrenci</span></div><p class="muted" style="margin:6px 0">${escapeHtml(item.template.title)}</p><button type="button" class="btn btn-primary btn-sm" data-teacher-bulk-recommendation="${escapeHtml(item.recommendationIds.join(","))}">Ödevi ata</button></div>`).join("")}</div>` : '<p class="muted">Bu sınıf için bekleyen öneri yok.</p>'}</section>`;
  section.classList.remove("hidden");
}

function teacherProgressSample(sample) {
  return sample ? `%${sample.score} · ${insightDate(sample.at)}` : "—";
}

function teacherProgressStatusLabel(status) {
  if (status === "active") return "Şu an";
  if (status === "locked") return "Kilitli";
  if (status === "completed" || status === "COMPLETED") return "Tamamlandı";
  if (status === "IN_PROGRESS") return "Başlandı";
  return "Atandı";
}

function renderTeacherStudentProgress(payload) {
  teacherStudentProgressPayload = payload;
  const student = payload.student;
  const path = payload.learningPath;
  const measurement = payload.measurement;
  const skills = payload.skills ?? [];
  const recommendations = payload.recommendations ?? [];
  const assignments = payload.assignments ?? [];
  $("teacher-student-progress-title").textContent = `${student.name} · Gelişim`;
  $("teacher-student-progress-body").innerHTML = `
    <p class="muted">${escapeHtml(student.className)}${student.email ? ` · ${escapeHtml(student.email)}` : ""}</p>
    <section class="detail-section"><h4>Öğrenme yolu</h4>${path ? `<div class="info-grid"><div class="info-item"><dt>Seviye</dt><dd>${escapeHtml(path.currentLevel?.name || "—")}</dd></div>${path.paths.map((item) => `<div class="info-item"><dt>${escapeHtml(item.title)}</dt><dd>${item.completed}/${item.total} · %${item.percent}</dd></div>`).join("")}</div><div class="stack" style="margin-top:12px">${path.paths.map((item) => `<div class="card" style="padding:12px"><div class="student-progress-label"><strong>${escapeHtml(item.title)}</strong><span>${item.currentStep ? escapeHtml(item.currentStep.title) : "Tamamlandı veya bekleyen adım yok"}</span></div>${item.currentStep ? `<p class="muted" style="margin:6px 0 0">${escapeHtml(item.currentStep.unitTitle)} · ${escapeHtml(teacherProgressStatusLabel(item.currentStep.status))}</p>` : ""}</div>`).join("")}</div>` : '<p class="muted">Bu öğrenci için yayınlanmış öğrenme yolu bulunamadı.</p>'}</section>
    <section class="detail-section"><h4>Ölçme-değerlendirme</h4>${measurement.history.length ? `<div class="stack">${measurement.history.map((item) => `<div class="card" style="padding:12px"><div class="student-progress-label"><strong>${escapeHtml(item.title)}</strong><span>${item.score === null ? "—" : `%${Math.round(item.score * 100)}`} · ${escapeHtml(insightDate(item.completedAt, true))}</span></div><p class="muted" style="margin:6px 0 0">${escapeHtml(item.source === "OFFICIAL_PLACEMENT" ? "Resmi başlangıç ölçümü" : item.source === "DEVELOPMENT_MEASUREMENT" ? "Gelişim ölçümü" : "Öğrenme yolu ölçümü")}</p></div>`).join("")}</div>` : '<p class="muted">Henüz tamamlanmış resmi ölçüm yok.</p>'}</section>
    <section class="detail-section"><h4>Beceri durumu</h4>${skills.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Beceri</th><th>Durum</th><th>Ödev son / önceki</th><th>Ölçüm son / önceki</th><th>Çalışma</th></tr></thead><tbody>${skills.map((skill) => `<tr><td>${escapeHtml(skill.name)}</td><td>${escapeHtml(skill.statusLabel)}</td><td>${teacherProgressSample(skill.assignment.latest)}<br><span class="muted">${skill.assignment.previous ? teacherProgressSample(skill.assignment.previous) : "Önceki sonuç yok"}</span></td><td>${teacherProgressSample(skill.measurement.latest)}<br><span class="muted">${skill.measurement.previous ? teacherProgressSample(skill.measurement.previous) : "Önceki ölçüm yok"}</span></td><td>${skill.assignment.studyCount} ödev · ${skill.measurement.measurementCount} ölçüm</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">Bu öğrenci için beceri sonucu henüz yok.</p>'}</section>
    <section class="detail-section"><h4>Ödev performansı</h4>${
      assignments.length
        ? `<div class="stack">${assignments
            .slice(0, 20)
            .map(
              (assignment) =>
                `<div class="card" style="padding:12px"><div class="student-progress-label"><strong>${escapeHtml(assignment.title)}</strong><span>${escapeHtml(teacherProgressStatusLabel(assignment.assignmentStatus))}</span></div><p class="muted" style="margin:6px 0">${escapeHtml(assignment.templateTitle)} · ${assignment.latest?.percentage === null || assignment.latest?.percentage === undefined ? "Başarı —" : `Başarı %${assignment.latest.percentage}`} · Süre ${formatTeacherDuration(assignment.latest?.timeSpentMs)}</p>${assignment.latest?.skills?.length ? `<p class="muted" style="margin:6px 0 0">${assignment.latest.skills.map((skill) => `${escapeHtml(skill.name)} %${skill.percentage ?? "—"}`).join(" · ")}</p>` : ""}${assignment.history.length > 1 ? `<small class="muted">${assignment.history.length} deneme kaydı</small>` : ""}</div>`,
            )
            .join("")}</div>`
        : '<p class="muted">Bu sınıfta bu öğrenciye ait ödev sonucu yok.</p>'
    }</section>
    <section class="detail-section"><h4>Önerilen çalışmalar</h4>${recommendations.length ? `<div class="stack">${recommendations.map((item) => `<div class="card" style="padding:12px"><div class="student-progress-label"><strong>${escapeHtml(item.skill.name)}</strong><span>${escapeHtml(item.template.title)}</span></div><p class="muted" style="margin:6px 0">${escapeHtml(item.reason)}</p><button type="button" class="btn btn-primary btn-sm" data-teacher-student-recommendation-accept="${escapeHtml(item.id)}">Ödevi ata</button></div>`).join("")}</div>` : '<p class="muted">Bu öğrenci için bekleyen ek çalışma önerisi yok.</p>'}</section>`;
}

async function loadTeacherStudentProgress(classId, studentId) {
  const modal = $("teacher-student-progress-modal");
  const body = $("teacher-student-progress-body");
  if (!modal || !body) return;
  teacherStudentProgressPayload = null;
  modal.classList.remove("hidden");
  body.innerHTML = '<p class="muted">Öğrenci gelişimi yükleniyor…</p>';
  try {
    renderTeacherStudentProgress(
      await parseResponse(
        await teacherApi(
          `/classes/${encodeURIComponent(classId)}/students/${encodeURIComponent(studentId)}/progress`,
        ),
      ),
    );
  } catch (err) {
    body.innerHTML = `<p class="error">${escapeHtml(err.message || "Öğrenci gelişimi yüklenemedi.")}</p>`;
  }
}

async function acceptTeacherStudentRecommendation(id) {
  const payload = teacherStudentProgressPayload;
  if (!payload) return;
  await parseResponse(
    await teacherRecommendationApi(`/${encodeURIComponent(id)}/accept`, {
      method: "POST",
      body: JSON.stringify({ classId: payload.student.classId }),
    }),
  );
  await loadTeacherStudentProgress(payload.student.classId, payload.student.id);
}

async function loadTeacherClassAnalytics(classId) {
  const section = $("teacher-class-analytics");
  const body = $("teacher-class-analytics-body");
  if (!section || !body) return;
  if (!classId) {
    section.classList.add("hidden");
    body.replaceChildren();
    return;
  }
  section.classList.remove("hidden");
  body.innerHTML = '<p class="muted">Sınıf görünümü yükleniyor…</p>';
  try {
    renderTeacherClassAnalytics(
      await parseResponse(await teacherApi(`/classes/${encodeURIComponent(classId)}/analytics`)),
    );
  } catch (err) {
    body.innerHTML = `<p class="error">${escapeHtml(err.message || "Sınıf görünümü yüklenemedi.")}</p>`;
  }
}

async function loadTeacherRecommendations() {
  if (!isTeacherUser) return;
  hideRecommendationError("teacher-recommendations-error");
  const list = $("teacher-recommendation-list");
  if (list) list.innerHTML = '<p class="muted">Öneriler yükleniyor…</p>';
  try {
    const classId = $("teacher-recommendation-class")?.value;
    const query = classId ? `?classId=${encodeURIComponent(classId)}` : "";
    renderTeacherRecommendations(await parseResponse(await teacherRecommendationApi(query)));
    await populateTeacherRecommendationClasses();
    if (classId) await loadTeacherClassAnalytics(classId);
  } catch (err) {
    showRecommendationError(
      "teacher-recommendations-error",
      err.message || "Öneriler yüklenemedi.",
    );
    if (list) list.innerHTML = "";
  }
}

async function refreshTeacherRecommendationsForTarget() {
  const classId = $("teacher-recommendation-class")?.value;
  if (!classId) throw new Error("Öneri üretmek için önce bir sınıf seçin.");
  renderTeacherRecommendations(
    await parseResponse(
      await teacherRecommendationApi("/refresh", {
        method: "POST",
        body: JSON.stringify({ classId }),
      }),
    ),
  );
  await loadTeacherClassAnalytics(classId);
}

async function populateTeacherRecommendationClasses() {
  const select = $("teacher-recommendation-class");
  const filter = $("teacher-assignment-class-filter");
  if (!select && !filter) return;
  const classes = await parseResponse(await teacherApi("/classes"));
  const options = (classes ?? [])
    .map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`)
    .join("");
  const selectedRecommendation = select?.value ?? "";
  const selectedFilter = filter?.value ?? "";
  if (select) {
    select.innerHTML = `<option value="">Sınıf seçin…</option>${options}`;
    select.value = selectedRecommendation;
  }
  if (filter) {
    filter.innerHTML = `<option value="">Tüm sınıflar</option>${options}`;
    filter.value = selectedFilter;
    filter.classList.toggle("hidden", !isTeacherUser);
  }
}

async function saveTeacherAutomation() {
  const classId = $("teacher-recommendation-class")?.value;
  if (!classId) throw new Error("Önce bir sınıf seçin.");
  await parseResponse(
    await teacherAutomationApi("", {
      method: "PUT",
      body: JSON.stringify({
        classId,
        enabled: Boolean($("teacher-recommendation-auto")?.checked),
        maxActiveAssignments: 1,
        cooldownHours: 168,
      }),
    }),
  );
}

async function runTeacherAutomation() {
  const classId = $("teacher-recommendation-class")?.value;
  if (!classId) throw new Error("Önce bir sınıf seçin.");
  await parseResponse(
    await teacherAutomationApi("/run", { method: "POST", body: JSON.stringify({ classId }) }),
  );
}

function assignmentStatusBadge(status) {
  const cls = {
    DRAFT: "badge badge-neutral",
    SCHEDULED: "badge badge-warning",
    ACTIVE: "badge badge-success",
    CLOSED: "badge badge-danger",
  }[status];
  return `<span class="${cls ?? "badge"}">${ASSIGNMENT_STATUS_LABELS[status] ?? status}</span>`;
}

function showAssignmentError(msg) {
  const e = $("assignment-error");
  e.textContent = msg;
  e.classList.remove("hidden");
}
function hideAssignmentError() {
  $("assignment-error").classList.add("hidden");
}

function formatAssignmentDate(d) {
  return d
    ? new Date(d).toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric" })
    : "—";
}
function formatStudentDueDate(d) {
  return d
    ? "Teslim: " + new Date(d).toLocaleDateString("tr-TR", { day: "numeric", month: "long" })
    : "";
}
function assignmentStudentState(a) {
  if (a.sessionStatus === "COMPLETED")
    return { label: "Tamamlandı", cls: "badge-success", cta: "Sonuçları Gör" };
  if (a.sessionStatus === "IN_PROGRESS")
    return { label: "Devam Ediyor", cls: "badge-warning", cta: "Devam Et" };
  if (a.status === "CLOSED")
    return { label: "Kapanmış", cls: "badge-danger", cta: "Sonuçları Gör" };
  if (a.dueDate && new Date(a.dueDate).getTime() < Date.now())
    return { label: "Süresi Geçmiş", cls: "badge-danger", cta: "Detayı Gör" };
  return {
    label: a.status === "SCHEDULED" ? "Yaklaşan" : "Aktif",
    cls: a.status === "SCHEDULED" ? "badge-info" : "badge-success",
    cta: "Başla",
  };
}
function studentProgressMarkup(item) {
  if (item.questionCount == null) return '<span class="muted">İlerleme bilgisi hazır değil</span>';
  var total = Number(item.questionCount) || 0;
  var attempted = Math.min(total, Number(item.attemptedCount) || 0);
  var percent = total ? Math.round((attempted / total) * 100) : 0;
  return (
    '<div class="student-progress-label"><span>' +
    attempted +
    " / " +
    total +
    " soru</span><span>" +
    percent +
    '%</span></div><div class="progress-track" role="progressbar" aria-label="Ödev ilerlemesi" aria-valuemin="0" aria-valuemax="' +
    total +
    '" aria-valuenow="' +
    attempted +
    '"><div class="progress-fill" style="width:' +
    percent +
    '%"></div></div>'
  );
}
function formatAssignmentDateTime(d) {
  return d
    ? new Date(d).toLocaleString("tr-TR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";
}

async function loadAssignments() {
  hideAssignmentError();
  const tbody = $("assignment-list-body");
  tbody.innerHTML = '<tr><td colspan="8" class="empty-cell">Yükleniyor…</td></tr>';
  $("student-assignment-view")?.classList.toggle("hidden", !isLearnerShellUser || isTeacherUser);
  $("teacher-assignment-view")?.classList.toggle("hidden", !isTeacherUser);
  $("teacher-assignment-create-btn")?.classList.toggle("hidden", !isTeacherUser);
  document
    .querySelectorAll("#page-assignments > .card")
    .forEach((panel) =>
      panel.classList.toggle("hidden", !isPlatformUser && !isOrganizationUser && !isTeacherUser),
    );
  const search = $("assignment-search").value.trim();
  const status = $("assignment-status-filter").value;
  const params = new URLSearchParams({ page: assignmentPage, pageSize: ASSIGNMENT_PAGE_SIZE });
  if (search) params.set("search", search);
  if (status) params.set("status", status);
  const classId = isTeacherUser ? $("teacher-assignment-class-filter")?.value : "";
  if (classId) params.set("classId", classId);
  try {
    const apiFn = isTeacherUser
      ? teacherAssignmentApi
      : isLearnerShellUser
        ? studentAssignmentApi
        : assignmentApi;
    const res = await apiFn(`?${params.toString()}`);
    const body = await parseResponse(res);
    assignmentData = body.items;
    renderAssignmentList(body.total);
    if (isTeacherUser) {
      void loadTeacherRecommendations();
    } else if (isLearnerShellUser) {
      void loadStudentRecommendations();
    }
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty-cell">—</td></tr>';
    showAssignmentError(err.message || "Ödevler yüklenemedi.");
  }
}

async function acceptStudentRecommendationFromCard(id) {
  try {
    await parseResponse(
      await studentRecommendationApi(`/${encodeURIComponent(id)}/accept`, { method: "POST" }),
    );
    await loadAssignments();
  } catch (err) {
    showRecommendationError(
      "student-recommendations-error",
      err.message || "Önerilen çalışma eklenemedi.",
    );
  }
}

async function acceptTeacherRecommendationFromCard(id) {
  try {
    const classId = $("teacher-recommendation-class")?.value;
    await parseResponse(
      await teacherRecommendationApi(`/${encodeURIComponent(id)}/accept`, {
        method: "POST",
        body: JSON.stringify(classId ? { classId } : {}),
      }),
    );
    await loadAssignments();
  } catch (err) {
    showRecommendationError(
      "teacher-recommendations-error",
      err.message || "Önerilen ödev atanamadı.",
    );
  }
}

async function acceptTeacherRecommendationsBatchFromCard(ids) {
  const classId = $("teacher-recommendation-class")?.value;
  if (!classId) throw new Error("Toplu atama için önce bir sınıf seçin.");
  await parseResponse(
    await teacherRecommendationApi("/bulk-accept", {
      method: "POST",
      body: JSON.stringify({ classId, recommendationIds: ids }),
    }),
  );
  await loadAssignments();
  await loadTeacherClassAnalytics(classId);
}

async function dismissTeacherRecommendationFromCard(id) {
  try {
    await parseResponse(
      await teacherRecommendationApi(`/${encodeURIComponent(id)}/dismiss`, { method: "POST" }),
    );
    await loadTeacherRecommendations();
  } catch (err) {
    showRecommendationError("teacher-recommendations-error", err.message || "Öneri gizlenemedi.");
  }
}

function renderAssignmentList(total) {
  const tbody = $("assignment-list-body");
  if (isTeacherUser) {
    tbody.innerHTML = assignmentData.length
      ? assignmentData
          .map(
            (a) => `
      <tr>
        <td>${escapeHtml(a.title)}</td>
        <td>${escapeHtml(a.className)}</td>
        <td>${escapeHtml(a.templateTitle)}</td>
        <td>${a.studentCount} öğrenci</td>
        <td>${assignmentStatusBadge(a.status)}</td>
        <td>${formatAssignmentDate(a.dueDate)}</td>
        <td class="numeric">${a.sessionCount}</td>
        <td class="text-right"><button type="button" class="btn btn-ghost btn-sm" data-teacher-results-id="${a.id}">Sonuçları Gör</button></td>
      </tr>`,
          )
          .join("")
      : '<tr><td colspan="8" class="empty-cell">Henüz atanmış ödev yok.</td></tr>';
    const totalPages = Math.max(1, Math.ceil(total / ASSIGNMENT_PAGE_SIZE));
    $("assignment-page-info").textContent = `${total} ödev · sayfa ${assignmentPage}/${totalPages}`;
    $("assignment-prev-btn").disabled = assignmentPage <= 1;
    $("assignment-next-btn").disabled = assignmentPage >= totalPages;
    return;
  }
  if (isLearnerShellUser) {
    const cards = $("student-assignment-cards");
    cards.innerHTML = assignmentData.length
      ? assignmentData
          .map((a) => {
            const state = assignmentStudentState(a);
            const canStart =
              ["SCHEDULED", "ACTIVE"].includes(a.status) &&
              !["COMPLETED", "CLOSED"].includes(a.sessionStatus);
            const cta =
              state.cta === "Sonuçları Gör"
                ? `<button type="button" class="btn btn-primary" data-assignment-result-id="${a.id}">${state.cta}</button>`
                : state.cta === "Devam Et"
                  ? `<button type="button" class="btn btn-primary" data-assignment-continue-id="${a.id}">${state.cta}</button>`
                  : canStart
                    ? `<button type="button" class="btn btn-primary" data-assignment-start-id="${a.id}">${state.cta}</button>`
                    : `<button type="button" class="btn btn-ghost" data-assignment-detail-id="${a.id}">Detayı Gör</button>`;
            return `<article class="learning-card assignment-student-card"><div class="learning-card-icon" aria-hidden="true">📝</div><div class="learning-card-content"><div class="learning-card-topline"><span class="badge ${state.cls}">${state.label}</span>${formatStudentDueDate(a.dueDate) ? `<span class="muted">${formatStudentDueDate(a.dueDate)}</span>` : ""}</div><h3>${escapeHtml(a.title)}</h3><p class="muted">${escapeHtml(a.teacherName)} · ${escapeHtml(a.organizationName || "Kurum çalışması")} · ${escapeHtml(a.className)}</p>${studentProgressMarkup(a)}<div class="learning-card-actions">${cta}<button type="button" class="btn btn-ghost" data-assignment-detail-id="${a.id}">Detay</button></div></div></article>`;
          })
          .join("")
      : '<div class="empty-learning-state"><div aria-hidden="true">🌱</div><h3>Henüz atanmış bir çalışman yok.</h3><p class="muted">Bugünkü öğrenme yoluna devam etmek için dashboard’a dönebilirsin.</p><button type="button" class="btn btn-primary" onclick="navigate(\'dashboard\')">Öğrenme yoluna git</button></div>';
    tbody.innerHTML = "";
    $("assignment-page-info").textContent = "";
    $("assignment-prev-btn").disabled = true;
    $("assignment-next-btn").disabled = true;
    return;
  }
  if (assignmentData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty-cell">Ödev bulunamadı.</td></tr>';
  } else if (isPlatformUser || isOrganizationUser) {
    tbody.innerHTML = assignmentData
      .map(
        (a) => `
      <tr>
        <td><button type="button" class="link-btn" data-assignment-detail-id="${a.id}">${escapeHtml(a.title)}</button></td>
        <td>${escapeHtml(a.className)}</td>
        <td>${escapeHtml(a.templateTitle)}</td>
        <td>${escapeHtml(a.teacherName)}</td>
        <td>${assignmentStatusBadge(a.status)}</td>
        <td>${formatAssignmentDate(a.dueDate)}</td>
        <td class="numeric">${a.sessionCount}</td>
        <td class="text-right">
          <button type="button" class="btn btn-ghost btn-sm" data-assignment-edit-id="${a.id}">Düzenle</button>
          <button type="button" class="btn btn-ghost btn-sm" data-assignment-delete-id="${a.id}">Sil</button>
        </td>
      </tr>`,
      )
      .join("");
  } else {
    tbody.innerHTML = assignmentData
      .map((a) => {
        const actionBtn = a.hasInProgressSession
          ? `<button type="button" class="btn btn-ghost btn-sm" data-assignment-continue-id="${a.id}">Devam Et</button>`
          : `<button type="button" class="btn btn-primary btn-sm" data-assignment-start-id="${a.id}">Başla</button>`;
        return `
      <tr>
        <td><button type="button" class="link-btn" data-assignment-detail-id="${a.id}">${escapeHtml(a.title)}</button></td>
        <td>${escapeHtml(a.className)}</td>
        <td>${escapeHtml(a.teacherName)}</td>
        <td>${assignmentStatusBadge(a.status)}</td>
        <td>${formatAssignmentDate(a.dueDate)}</td>
        <td class="numeric">${a.sessionCount}</td>
        <td class="text-right">${actionBtn}</td>
      </tr>`;
      })
      .join("");
  }
  const totalPages = Math.max(1, Math.ceil(total / ASSIGNMENT_PAGE_SIZE));
  $("assignment-page-info").textContent = `${total} ödev · sayfa ${assignmentPage}/${totalPages}`;
  $("assignment-prev-btn").disabled = assignmentPage <= 1;
  $("assignment-next-btn").disabled = assignmentPage >= totalPages;
}

function setAssignmentFormLoading(isLoading) {
  setAsyncButtonState($("assignment-form-submit"), isLoading, "Kaydediliyor…");
}

function closeAssignmentForm() {
  $("assignment-form-modal").classList.add("hidden");
}

async function populateAssignmentFormDropdowns() {
  const classSel = $("assignment-form-class");
  const templateSel = $("assignment-form-template");
  const teacherSel = $("assignment-form-teacher");
  classSel.innerHTML = '<option value="">Yükleniyor…</option>';
  templateSel.innerHTML = '<option value="">Yükleniyor…</option>';
  teacherSel.innerHTML = '<option value="">Yükleniyor…</option>';
  const hdrs = authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId);
  const [classRes, templateRes, teacherRes] = await Promise.all([
    fetch("/admin/classes?page=1&pageSize=100&status=ACTIVE", { headers: hdrs }).then((r) =>
      parseResponse(r),
    ),
    fetch("/admin/templates?page=1&pageSize=100&status=PUBLISHED", { headers: hdrs }).then((r) =>
      parseResponse(r),
    ),
    fetch("/admin/teachers?page=1&pageSize=100", { headers: hdrs }).then((r) => parseResponse(r)),
  ]);
  classSel.innerHTML = classRes.items.length
    ? `<option value="">Sınıf seçin…</option>${classRes.items.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("")}`
    : '<option value="">Aktif sınıf bulunamadı</option>';
  templateSel.innerHTML = templateRes.items.length
    ? `<option value="">Şablon seçin…</option>${templateRes.items.map((t) => `<option value="${t.id}">${escapeHtml(t.title)}</option>`).join("")}`
    : '<option value="">Yayınlanmış şablon bulunamadı</option>';
  teacherSel.innerHTML = teacherRes.items.length
    ? `<option value="">Öğretmen seçin…</option>${teacherRes.items.map((t) => `<option value="${t.id}">${escapeHtml(t.displayName || t.name)}</option>`).join("")}`
    : '<option value="">Öğretmen bulunamadı</option>';
}

async function openAssignmentForm(mode, a = null) {
  assignmentFormMode = mode;
  assignmentEditingId = a?.id ?? null;
  $("assignment-form-title").textContent = mode === "create" ? "Yeni Ödev" : "Ödevi düzenle";
  $("assignment-form-title-input").value = a?.title ?? "";
  $("assignment-form-due-date").value = a?.dueDate
    ? new Date(a.dueDate).toISOString().slice(0, 16)
    : "";
  $("assignment-form-error").classList.add("hidden");
  await populateAssignmentFormDropdowns();
  if (a) {
    $("assignment-form-class").value = a.classId ?? "";
    $("assignment-form-template").value = a.templateId ?? "";
    $("assignment-form-teacher").value = a.teacherId ?? "";
  }
  $("assignment-form-modal").classList.remove("hidden");
  $("assignment-form-title-input").focus();
}

async function submitAssignmentForm(event) {
  event.preventDefault();
  const errorEl = $("assignment-form-error");
  errorEl.classList.add("hidden");
  const isCreate = assignmentFormMode === "create";
  const payload = { title: $("assignment-form-title-input").value.trim() };
  const dueDateVal = $("assignment-form-due-date").value;
  if (dueDateVal) payload.dueDate = new Date(dueDateVal).toISOString();
  if (isCreate) {
    payload.classId = $("assignment-form-class").value;
    payload.templateId = $("assignment-form-template").value;
    payload.teacherId = $("assignment-form-teacher").value;
    if (!payload.classId) {
      errorEl.textContent = "Sınıf gereklidir.";
      errorEl.classList.remove("hidden");
      return;
    }
    if (!payload.templateId) {
      errorEl.textContent = "Şablon gereklidir.";
      errorEl.classList.remove("hidden");
      return;
    }
    if (!payload.teacherId) {
      errorEl.textContent = "Öğretmen gereklidir.";
      errorEl.classList.remove("hidden");
      return;
    }
  }
  if (!payload.title) {
    errorEl.textContent = "Başlık gereklidir.";
    errorEl.classList.remove("hidden");
    return;
  }
  setAssignmentFormLoading(true);
  try {
    const res = isCreate
      ? await assignmentApi("", { method: "POST", body: JSON.stringify(payload) })
      : await assignmentApi(`/${encodeURIComponent(assignmentEditingId)}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
    await parseResponse(res);
    closeAssignmentForm();
    assignmentPage = 1;
    await loadAssignments();
  } catch (err) {
    errorEl.textContent = err.message || "Kayıt başarısız.";
    errorEl.classList.remove("hidden");
  } finally {
    setAssignmentFormLoading(false);
  }
}

async function openAssignmentDetail(id) {
  $("assignment-detail-body").innerHTML = '<p class="muted">Yükleniyor…</p>';
  $("assignment-detail-modal").classList.remove("hidden");
  try {
    const apiFn = isTeacherUser
      ? teacherAssignmentApi
      : isLearnerShellUser
        ? studentAssignmentApi
        : assignmentApi;
    const res = await apiFn(`/${encodeURIComponent(id)}`);
    const d = await parseResponse(res);
    assignmentDetailCurrent = d;
    renderAssignmentDetail(d);
  } catch (err) {
    assignmentDetailCurrent = null;
    $("assignment-detail-body").innerHTML =
      `<p class="error">${escapeHtml(err.message || "Detay yüklenemedi.")}</p>`;
  }
}

function renderAssignmentDetail(d) {
  $("assignment-detail-title").textContent = d.title;
  const startBtn = $("assignment-detail-start");
  const editBtn = $("assignment-detail-edit");
  const deleteBtn = $("assignment-detail-delete");
  if (isTeacherUser) {
    startBtn.style.display = "none";
    editBtn.classList.add("hidden");
    deleteBtn.classList.add("hidden");
  } else if (isPlatformUser || isOrganizationUser) {
    const canEdit = d.status === "DRAFT" || d.status === "SCHEDULED";
    const canDelete = d.status === "DRAFT";
    startBtn.style.display = "none";
    editBtn.classList.toggle("hidden", !canEdit);
    deleteBtn.classList.toggle("hidden", !canDelete);
  } else {
    const completed = d.sessionStatus === "COMPLETED";
    const canStart =
      (d.status === "SCHEDULED" || d.status === "ACTIVE") && !d.hasInProgressSession && !completed;
    const canContinue = d.hasInProgressSession;
    startBtn.style.display = canStart || completed ? "inline-block" : "none";
    startBtn.textContent = completed ? "Sonuçları Gör" : canContinue ? "Devam Et" : "Başla";
    startBtn.dataset.assignmentStartId = d.id;
    delete startBtn.dataset.assignmentResultId;
    if (completed) startBtn.dataset.assignmentResultId = d.id;
    if (canContinue) startBtn.dataset.assignmentContinueId = d.id;
    editBtn.classList.add("hidden");
    deleteBtn.classList.add("hidden");
  }
  $("assignment-detail-body").innerHTML = `
    <section class="detail-section">
      <h4>Ödev Bilgileri</h4>
      <dl class="info-grid">
        <div class="info-item"><dt>Başlık</dt><dd>${escapeHtml(d.title)}</dd></div>
        <div class="info-item"><dt>Durum</dt><dd>${assignmentStatusBadge(d.status)}</dd></div>
        <div class="info-item"><dt>Sınıf</dt><dd>${escapeHtml(d.className)}</dd></div>
        ${isPlatformUser || isOrganizationUser ? `<div class="info-item"><dt>Şablon</dt><dd>${escapeHtml(d.templateTitle)} (${escapeHtml(d.templateType)})</dd></div>` : ""}
        <div class="info-item"><dt>Öğretmen</dt><dd>${escapeHtml(d.teacherName)}</dd></div>
        <div class="info-item"><dt>Son Tarih</dt><dd>${formatAssignmentDateTime(d.dueDate)}</dd></div>
        ${isPlatformUser || isOrganizationUser ? `<div class="info-item"><dt>Oturum Sayısı</dt><dd>${d.sessionCount}</dd></div>` : `<div class="info-item"><dt>İlerleme</dt><dd>${studentProgressMarkup(d)}</dd></div>`}
        ${d.inProgressSessionId ? `<div class="info-item"><dt>Oturum Durumu</dt><dd><span class="badge badge-warning">Devam Ediyor</span></dd></div>` : ""}
      </dl>
    </section>`;
}

async function deleteAssignment(id) {
  if (!window.confirm("Bu ödevi silmek istediğinize emin misiniz?")) return;
  try {
    const res = await assignmentApi(`/${encodeURIComponent(id)}`, { method: "DELETE" });
    await parseResponse(res);
    assignmentPage = 1;
    await loadAssignments();
  } catch (err) {
    showAssignmentError(err.message || "Ödev silinemedi.");
  }
}

async function startAssignmentSession(assignmentId) {
  hideAssignmentError();
  try {
    const res = await studentAssignmentApi(`/${encodeURIComponent(assignmentId)}/start`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    const data = await parseResponse(res);
    exerciseRequestedSessionId = data.sessionId;
    exerciseSession = { id: data.sessionId };
    exerciseQuestions = [];
    currentExerciseQuestionIndex = 0;
    exerciseAttempts.clear();
    navigate("exercise");
    void loadExerciseQuestions();
  } catch (err) {
    showAssignmentError(err.message || "Oturum başlatılamadı.");
  }
}

function formatAssignmentDuration(ms) {
  const totalSeconds = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes} dk ${String(seconds).padStart(2, "0")} sn`;
}

function assignmentResultStatsMarkup(result) {
  if (!result) return '<p class="muted">Bu ödev için henüz bir deneme yok.</p>';
  return `<div class="info-grid">
    <div class="info-item"><dt>Toplam soru</dt><dd>${result.totalQuestions}</dd></div>
    <div class="info-item"><dt>Doğru</dt><dd>${result.correct}</dd></div>
    <div class="info-item"><dt>Yanlış</dt><dd>${result.wrong}</dd></div>
    <div class="info-item"><dt>Boş</dt><dd>${result.blank}</dd></div>
    <div class="info-item"><dt>Başarı</dt><dd>${result.percentage === null ? "—" : `%${result.percentage}`}</dd></div>
    <div class="info-item"><dt>Süre</dt><dd>${formatAssignmentDuration(result.timeSpentMs)}</dd></div>
    <div class="info-item"><dt>Başlama</dt><dd>${formatAssignmentDateTime(result.startedAt)}</dd></div>
    <div class="info-item"><dt>Tamamlanma</dt><dd>${formatAssignmentDateTime(result.completedAt)}</dd></div>
  </div>`;
}

function assignmentGamificationMarkup(gamification) {
  if (!gamification) return "";
  const points = Number(gamification.pointsAwarded) || 0;
  const currentStreak = Number(gamification.currentStreak) || 0;
  const longestStreak = Number(gamification.longestStreak) || 0;
  const badges = Array.isArray(gamification.badges) ? gamification.badges : [];
  return `<section class="detail-section"><h4>Bu ödevden kazandıkların</h4><div class="info-grid">
    <div class="info-item"><dt>Gelişim puanı</dt><dd>+${points} GP</dd></div>
    <div class="info-item"><dt>Güncel seri</dt><dd>🔥 ${currentStreak} gün</dd></div>
    <div class="info-item"><dt>En uzun seri</dt><dd>${longestStreak} gün</dd></div>
  </div>${badges.length ? `<div class="stack" style="margin-top:12px"><strong>Kazanılan rozet</strong>${badges.map((badge) => `<div class="card" style="padding:12px"><strong>${escapeHtml(badge.name)}</strong>${badge.description ? `<span class="muted">${escapeHtml(badge.description)}</span>` : ""}</div>`).join("")}</div>` : ""}</section>`;
}

function renderStudentAssignmentResult(payload) {
  const result = payload.result;
  const latest = result.latest;
  const history = [...result.history].reverse();
  const skills = latest?.skills ?? [];
  $("assignment-detail-title").textContent = `${payload.assignment.title} · Sonuç`;
  $("assignment-detail-start").style.display = "none";
  $("assignment-detail-edit").classList.add("hidden");
  $("assignment-detail-delete").classList.add("hidden");
  $("assignment-detail-body").innerHTML = `
    <section class="detail-section"><h4>Son deneme</h4>${assignmentResultStatsMarkup(latest)}</section>
    ${assignmentGamificationMarkup(payload.gamification)}
    ${skills.length ? `<section class="detail-section"><h4>Beceri sonuçları</h4><div class="stack">${skills.map((skill) => `<div class="student-progress-label"><span>${escapeHtml(skill.name)}</span><strong>${skill.percentage === null ? "—" : `%${skill.percentage}`}</strong></div>`).join("")}</div></section>` : ""}
    ${history.length > 1 ? `<section class="detail-section"><h4>Deneme geçmişi</h4><div class="stack">${history.map((attempt, index) => `<div class="card" style="padding:12px"><strong>Deneme ${history.length - index}</strong><span class="muted">${attempt.percentage === null ? "—" : `%${attempt.percentage}`} · ${formatAssignmentDuration(attempt.timeSpentMs)}</span></div>`).join("")}</div></section>` : ""}`;
}

async function openStudentAssignmentResult(id) {
  $("assignment-detail-body").innerHTML = '<p class="muted">Sonuçların yükleniyor…</p>';
  $("assignment-detail-modal").classList.remove("hidden");
  try {
    const payload = await parseResponse(
      await studentAssignmentApi(`/${encodeURIComponent(id)}/result`),
    );
    renderStudentAssignmentResult(payload);
  } catch (err) {
    $("assignment-detail-body").innerHTML =
      `<p class="error">${escapeHtml(err.message || "Sonuçlar yüklenemedi.")}</p>`;
  }
}

function renderTeacherAssignmentResults(payload) {
  teacherResultsPayload = payload;
  const s = payload.summary;
  $("teacher-results-title").textContent = `${payload.assignment.title} · Sonuçlar`;
  $("teacher-results-body").innerHTML = `
    <section class="detail-section"><h4>Sınıf özeti</h4><div class="info-grid">
      <div class="info-item"><dt>Toplam öğrenci</dt><dd>${s.totalStudents}</dd></div>
      <div class="info-item"><dt>Atanmış</dt><dd>${s.assigned}</dd></div>
      <div class="info-item"><dt>Başlayan</dt><dd>${s.started}</dd></div>
      <div class="info-item"><dt>Tamamlayan</dt><dd>${s.completed}</dd></div>
      <div class="info-item"><dt>Tamamlanma</dt><dd>%${s.completionRate}</dd></div>
      <div class="info-item"><dt>Ortalama başarı</dt><dd>${s.averagePercentage === null ? "—" : `%${s.averagePercentage}`}</dd></div>
      <div class="info-item"><dt>Ortalama süre</dt><dd>${formatTeacherDuration(s.averageDurationMs)}</dd></div>
    </div></section>
    <section class="detail-section"><h4>Beceri özeti</h4>${payload.skills?.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Beceri</th><th>Ortalama</th><th>Öğrenci</th></tr></thead><tbody>${payload.skills.map((skill) => `<tr><td>${escapeHtml(skill.name)}</td><td>%${skill.averagePercentage}</td><td>${skill.studentCount}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">Tamamlanmış beceri sonucu henüz yok.</p>'}</section>
    <section class="detail-section"><h4>Öğrenci sonuçları</h4><div class="table-wrap"><table class="data-table"><thead><tr><th>Öğrenci</th><th>Durum</th><th>Doğru</th><th>Yanlış</th><th>Boş</th><th>Başarı</th><th>Süre</th><th>Beceriler</th><th></th></tr></thead><tbody>${payload.students
      .map((student, index) => {
        const r = student.latest;
        const status =
          r?.status === "COMPLETED" || student.assignmentStatus === "COMPLETED"
            ? "Tamamlandı"
            : student.assignmentStatus === "IN_PROGRESS"
              ? "Başlandı"
              : "Atandı";
        return `<tr><td>${escapeHtml(student.studentName || student.studentEmail || "Öğrenci")}</td><td>${status}</td><td>${r ? r.correct : "—"}</td><td>${r ? r.wrong : "—"}</td><td>${r ? r.blank : "—"}</td><td>${r?.percentage === null || r?.percentage === undefined ? "—" : `%${r.percentage}`}</td><td>${formatTeacherDuration(r?.timeSpentMs)}</td><td>${r?.skills?.length ? r.skills.map((skill) => `${escapeHtml(skill.name)} %${skill.percentage ?? "—"}`).join(" · ") : "—"}</td><td><button type="button" class="btn btn-ghost btn-sm" data-teacher-student-detail-index="${index}">Detay</button></td></tr>`;
      })
      .join(
        "",
      )}</tbody></table></div><div id="teacher-student-detail" class="hidden" style="margin-top:16px"></div></section>`;
}

function renderTeacherStudentDetail(student) {
  const detail = $("teacher-student-detail");
  if (!detail) return;
  const latest = student.latest;
  const history = [...(student.history ?? [])].reverse();
  detail.innerHTML = `<div class="card" style="padding:16px"><div class="student-progress-label"><h4 style="margin:0">${escapeHtml(student.studentName || student.studentEmail || "Öğrenci")}</h4><span>${student.assignmentStatus === "COMPLETED" ? "Tamamlandı" : student.assignmentStatus === "IN_PROGRESS" ? "Başlandı" : "Atandı"}</span></div><h4>Sonuç</h4>${assignmentResultStatsMarkup(latest)}${latest?.skills?.length ? `<h4>Beceri kırılımı</h4><div class="stack">${latest.skills.map((skill) => `<div class="student-progress-label"><span>${escapeHtml(skill.name)}</span><strong>${skill.percentage === null ? "—" : `%${skill.percentage}`}</strong></div>`).join("")}</div>` : ""}${history.length > 1 ? `<h4 style="margin-top:16px">Deneme geçmişi</h4><div class="stack">${history.map((attempt, index) => `<div class="student-progress-label"><span>Deneme ${history.length - index}</span><span>${attempt.percentage === null ? "—" : `%${attempt.percentage}`} · ${formatTeacherDuration(attempt.timeSpentMs)}</span></div>`).join("")}</div>` : ""}</div>`;
  detail.classList.remove("hidden");
}

async function openTeacherAssignmentResults(id) {
  $("teacher-results-body").innerHTML = '<p class="muted">Sonuçlar yükleniyor…</p>';
  $("teacher-results-modal").classList.remove("hidden");
  try {
    renderTeacherAssignmentResults(
      await parseResponse(await teacherAssignmentApi(`/${encodeURIComponent(id)}/results`)),
    );
  } catch (err) {
    $("teacher-results-body").innerHTML =
      `<p class="error">${escapeHtml(err.message || "Sonuçlar yüklenemedi.")}</p>`;
  }
}

let teacherAssignmentClasses = [];
async function populateTeacherAssignmentForm() {
  const classSelect = $("teacher-assignment-class");
  const studentSelect = $("teacher-assignment-student");
  const templateSelect = $("teacher-assignment-template");
  classSelect.innerHTML = '<option value="">Yükleniyor…</option>';
  templateSelect.innerHTML = '<option value="">Yükleniyor…</option>';
  try {
    const [classes, templates] = await Promise.all([
      parseResponse(await teacherAssignmentResourceApi("/classes")),
      parseResponse(await teacherAssignmentResourceApi("/templates")),
    ]);
    teacherAssignmentClasses = classes;
    classSelect.innerHTML = `<option value="">Sınıf seçin…</option>${classes.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join("")}`;
    templateSelect.innerHTML = `<option value="">Şablon seçin…</option>${templates.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.title)}</option>`).join("")}`;
    studentSelect.innerHTML = '<option value="">Tüm sınıf</option>';
  } catch (err) {
    $("teacher-assignment-form-error").textContent =
      err.message || "Sınıf ve şablonlar yüklenemedi.";
    $("teacher-assignment-form-error").classList.remove("hidden");
  }
}

function closeTeacherAssignmentForm() {
  $("teacher-assignment-form-modal").classList.add("hidden");
}

async function submitTeacherAssignmentForm(event) {
  event.preventDefault();
  const error = $("teacher-assignment-form-error");
  error.classList.add("hidden");
  const classId = $("teacher-assignment-class").value;
  const templateId = $("teacher-assignment-template").value;
  const title = $("teacher-assignment-title").value.trim();
  if (!classId || !templateId || !title) {
    error.textContent = "Sınıf, şablon ve başlık gereklidir.";
    error.classList.remove("hidden");
    return;
  }
  const dueDate = $("teacher-assignment-due-date").value;
  const payload = { classId, templateId, title, status: "ACTIVE" };
  const studentId = $("teacher-assignment-student").value;
  if (studentId) payload.studentId = studentId;
  if (dueDate) payload.dueDate = new Date(dueDate).toISOString();
  const button = $("teacher-assignment-form-submit");
  button.disabled = true;
  try {
    await parseResponse(
      await teacherAssignmentApi("", { method: "POST", body: JSON.stringify(payload) }),
    );
    closeTeacherAssignmentForm();
    assignmentPage = 1;
    await loadAssignments();
  } catch (err) {
    error.textContent = err.message || "Ödev atanamadı.";
    error.classList.remove("hidden");
  } finally {
    button.disabled = false;
  }
}

function setupAssignmentEvents() {
  $("student-recommendation-list")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-student-recommendation-accept]");
    if (button)
      void acceptStudentRecommendationFromCard(button.dataset.studentRecommendationAccept);
  });
  $("teacher-recommendation-list")?.addEventListener("click", (event) => {
    const accept = event.target.closest("[data-teacher-recommendation-accept]");
    const dismiss = event.target.closest("[data-teacher-recommendation-dismiss]");
    if (accept)
      void acceptTeacherRecommendationFromCard(accept.dataset.teacherRecommendationAccept);
    if (dismiss)
      void dismissTeacherRecommendationFromCard(dismiss.dataset.teacherRecommendationDismiss);
  });
  $("teacher-class-analytics-body")?.addEventListener("click", (event) => {
    const student = event.target.closest("[data-teacher-student-progress-id]");
    if (student) {
      const classId = $("teacher-recommendation-class")?.value;
      if (classId) {
        void loadTeacherStudentProgress(classId, student.dataset.teacherStudentProgressId);
      }
      return;
    }
    const button = event.target.closest("[data-teacher-bulk-recommendation]");
    if (!button) return;
    const ids = (button.dataset.teacherBulkRecommendation || "").split(",").filter(Boolean);
    button.disabled = true;
    void acceptTeacherRecommendationsBatchFromCard(ids).catch((err) => {
      showRecommendationError(
        "teacher-recommendations-error",
        err.message || "Önerilen ödevler atanamadı.",
      );
    });
  });
  $("student-recommendations-refresh")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    hideRecommendationError("student-recommendations-error");
    try {
      await parseResponse(
        await studentRecommendationApi("/refresh", {
          method: "POST",
          body: JSON.stringify({ studentId: currentUserId }),
        }),
      );
      await loadStudentRecommendations();
    } catch (err) {
      showRecommendationError(
        "student-recommendations-error",
        err.message || "Öneriler yenilenemedi.",
      );
    } finally {
      button.disabled = false;
    }
  });
  $("student-recommendations-auto")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await parseResponse(await studentRecommendationApi("/auto-assign", { method: "POST" }));
      await loadAssignments();
    } catch (err) {
      showRecommendationError(
        "student-recommendations-error",
        err.message || "Uygun çalışma atanamadı.",
      );
    } finally {
      button.disabled = false;
    }
  });
  $("teacher-recommendations-refresh")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await refreshTeacherRecommendationsForTarget();
    } catch (err) {
      showRecommendationError(
        "teacher-recommendations-error",
        err.message || "Öneriler yenilenemedi.",
      );
    } finally {
      button.disabled = false;
    }
  });
  $("teacher-recommendations-save")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await saveTeacherAutomation();
      await loadTeacherRecommendations();
    } catch (err) {
      showRecommendationError(
        "teacher-recommendations-error",
        err.message || "Otomasyon ayarı kaydedilemedi.",
      );
    } finally {
      button.disabled = false;
    }
  });
  $("teacher-recommendations-run")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await runTeacherAutomation();
      await loadAssignments();
    } catch (err) {
      showRecommendationError(
        "teacher-recommendations-error",
        err.message || "Otomasyon çalıştırılamadı.",
      );
    } finally {
      button.disabled = false;
    }
  });
  $("assignment-list-body").addEventListener("click", (event) => {
    const detailBtn = event.target.closest("[data-assignment-detail-id]");
    const editBtn = event.target.closest("[data-assignment-edit-id]");
    const deleteBtn = event.target.closest("[data-assignment-delete-id]");
    const startBtn = event.target.closest("[data-assignment-start-id]");
    const continueBtn = event.target.closest("[data-assignment-continue-id]");
    const resultBtn = event.target.closest("[data-assignment-result-id]");
    const teacherResultsBtn = event.target.closest("[data-teacher-results-id]");
    if (detailBtn) {
      void openAssignmentDetail(detailBtn.dataset.assignmentDetailId);
    } else if (resultBtn) {
      void openStudentAssignmentResult(resultBtn.dataset.assignmentResultId);
    } else if (teacherResultsBtn) {
      void openTeacherAssignmentResults(teacherResultsBtn.dataset.teacherResultsId);
    } else if (startBtn) {
      void startAssignmentSession(startBtn.dataset.assignmentStartId);
    } else if (continueBtn) {
      void startAssignmentSession(continueBtn.dataset.assignmentContinueId);
    } else if (editBtn) {
      const a = assignmentData.find((x) => x.id === editBtn.dataset.assignmentEditId);
      if (a) void openAssignmentForm("edit", a);
    } else if (deleteBtn) {
      void deleteAssignment(deleteBtn.dataset.assignmentDeleteId);
    }
  });
  $("student-assignment-cards")?.addEventListener("click", (event) => {
    const target = event.target.closest(
      "[data-assignment-detail-id], [data-assignment-result-id], [data-assignment-start-id], [data-assignment-continue-id]",
    );
    if (!target) return;
    if (target.dataset.assignmentDetailId)
      return void openAssignmentDetail(target.dataset.assignmentDetailId);
    if (target.dataset.assignmentResultId)
      return void openStudentAssignmentResult(target.dataset.assignmentResultId);
    void startAssignmentSession(
      target.dataset.assignmentStartId || target.dataset.assignmentContinueId,
    );
  });
  $("assignment-search").addEventListener("input", () => {
    assignmentPage = 1;
    void loadAssignments();
  });
  $("assignment-status-filter").addEventListener("change", () => {
    assignmentPage = 1;
    void loadAssignments();
  });
  $("assignment-prev-btn").addEventListener("click", () => {
    if (assignmentPage > 1) {
      assignmentPage -= 1;
      void loadAssignments();
    }
  });
  $("assignment-next-btn").addEventListener("click", () => {
    assignmentPage += 1;
    void loadAssignments();
  });
  $("assignment-create-btn").addEventListener("click", () => void openAssignmentForm("create"));
  $("assignment-form").addEventListener("submit", submitAssignmentForm);
  $("assignment-form-close").addEventListener("click", closeAssignmentForm);
  $("assignment-form-cancel").addEventListener("click", closeAssignmentForm);
  $("assignment-detail-close").addEventListener("click", () =>
    $("assignment-detail-modal").classList.add("hidden"),
  );
  $("assignment-detail-start").addEventListener("click", () => {
    if (!assignmentDetailCurrent) return;
    $("assignment-detail-modal").classList.add("hidden");
    if ($("assignment-detail-start").dataset.assignmentResultId) {
      void openStudentAssignmentResult(assignmentDetailCurrent.id);
    } else {
      void startAssignmentSession(assignmentDetailCurrent.id);
    }
  });
  $("assignment-detail-edit").addEventListener("click", () => {
    if (!assignmentDetailCurrent) return;
    $("assignment-detail-modal").classList.add("hidden");
    void openAssignmentForm("edit", assignmentDetailCurrent);
  });
  $("assignment-detail-delete").addEventListener("click", () => {
    if (!assignmentDetailCurrent) return;
    $("assignment-detail-modal").classList.add("hidden");
    void deleteAssignment(assignmentDetailCurrent.id);
  });
  $("teacher-assignment-create-btn")?.addEventListener("click", () => {
    $("teacher-assignment-form-error").classList.add("hidden");
    $("teacher-assignment-form-modal").classList.remove("hidden");
    void populateTeacherAssignmentForm();
  });
  $("teacher-assignment-form")?.addEventListener("submit", submitTeacherAssignmentForm);
  $("teacher-assignment-form-close")?.addEventListener("click", closeTeacherAssignmentForm);
  $("teacher-assignment-form-cancel")?.addEventListener("click", closeTeacherAssignmentForm);
  $("teacher-results-close")?.addEventListener("click", () =>
    $("teacher-results-modal").classList.add("hidden"),
  );
  $("teacher-student-progress-close")?.addEventListener("click", () =>
    $("teacher-student-progress-modal").classList.add("hidden"),
  );
  $("teacher-student-progress-body")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-teacher-student-recommendation-accept]");
    if (!button) return;
    button.disabled = true;
    void acceptTeacherStudentRecommendation(
      button.dataset.teacherStudentRecommendationAccept,
    ).catch((err) => {
      button.disabled = false;
      button.insertAdjacentHTML(
        "afterend",
        `<p class="error">${escapeHtml(err.message || "Ödev atanamadı.")}</p>`,
      );
    });
  });
  $("teacher-results-body")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-teacher-student-detail-index]");
    if (!button || !teacherResultsPayload) return;
    const index = Number(button.dataset.teacherStudentDetailIndex);
    const student = teacherResultsPayload.students[index];
    if (student) renderTeacherStudentDetail(student);
  });
  $("teacher-recommendation-class")?.addEventListener("change", () => {
    const classId = $("teacher-recommendation-class").value;
    const filter = $("teacher-assignment-class-filter");
    if (filter) filter.value = classId;
    assignmentPage = 1;
    void loadAssignments();
    void loadTeacherRecommendations();
  });
  $("teacher-assignment-class-filter")?.addEventListener("change", () => {
    const classId = $("teacher-assignment-class-filter").value;
    const recommendationClass = $("teacher-recommendation-class");
    if (recommendationClass) recommendationClass.value = classId;
    assignmentPage = 1;
    void loadAssignments();
    void loadTeacherClassAnalytics(classId);
  });
  $("teacher-assignment-class")?.addEventListener("change", (event) => {
    const classItem = teacherAssignmentClasses.find((item) => item.id === event.target.value);
    $("teacher-assignment-student").innerHTML =
      `<option value="">Tüm sınıf</option>${(classItem?.students ?? []).map((student) => `<option value="${escapeHtml(student.studentId)}">${escapeHtml(student.displayName)}</option>`).join("")}`;
  });
}
async function init() {
  await hydrateNativeSession();
  setupThemeEvents();
  setupPersonDataEvents();
  setupAccountProfileEvents();
  setupAccountDeletionRequestEvents();
  setupAdminAccountDeletionRequestEvents();
  setupSupportEvents();
  setupAdminSupportEvents();
  setupNotificationEvents();
  restoreSession();
  setupModalAccessibility();
  setupTenantEvents();
  setupUserEvents();
  setupStudentEvents();
  setupTeacherEvents();
  setupBranchEvents();
  setupClassEvents();
  setupAcademicYearEvents();
  setupContentEvents();
  setupQuestionEvents();
  setupTemplateEvents();
  setupExerciseEvents();
  setupLessonEvents();
  setupPremiumExperienceEvents();
  setupSkillEvents();
  setupLevelEvents();
  setupQuestionVersionMediaEvents();
  setupTeacherClassEvents();
  setupAssignmentEvents();
  setupProgressEvents();
  setupGamificationEvents();
  setupCelebrationEvents();
  setupAssessmentEvents();
  setupPilotExperienceEvents();
}
init();

// ---------- İlerleme ----------

function insightScope() {
  const t = getStoredTokens();
  return insightsIdentity + ":" + t.tenantId + ":" + t.accessToken;
}
function insightRequestCache() {
  if (typeof insightRequests !== "undefined") return insightRequests;
  if (!globalThis.__okuInsightRequests) globalThis.__okuInsightRequests = new Map();
  return globalThis.__okuInsightRequests;
}
function resetInsights() {
  studentHomeNextNode = null;
  studentHomeNextScope = null;
  const homeStart = $("home-start-next");
  if (homeStart) homeStart.disabled = true;
  const homePercent = $("home-work-percent");
  if (homePercent) homePercent.textContent = "—";
  const homeFill = $("home-work-fill");
  if (homeFill?.style) homeFill.style.width = "0%";
  const homeDescription = $("home-work-description");
  if (homeDescription) homeDescription.textContent = "Öğrenme yolun yükleniyor…";
  learningPathContinuation = null;
  learningPathNavigationRevision++;
  uiMotion.reset();
  progressRequest++;
  gamificationRequest++;
  historyRequest++;
  insightRequestCache().clear();
  if (typeof exerciseGamificationRequest === "number") exerciseGamificationRequest++;
  insightAwards = [];
  insightsIdentity = "";
  for (const id of [
    "progress-summary",
    "progress-path",
    "development-journey-summary",
    "progress-skills",
    "progress-study",
    "progress-history",
    "gamification-badges",
    "gamification-events",
    "home-insights-values",
    "home-recent-activity",
    "badge-celebration",
    "gamification-last-activity",
    "badge-detail-title",
    "badge-detail-description",
    "badge-detail-date",
    "badge-detail-source",
  ]) {
    if ($(id)) $(id).replaceChildren();
  }
  for (const id of [
    "gamification-total-points",
    "gamification-current-days",
    "gamification-longest-days",
    "gamification-badge-count",
    "topbar-gp",
    "topbar-streak",
  ])
    if ($(id)) $(id).textContent = "—";
  $("badge-detail")?.close();
  $("home-insights")?.classList.add("hidden");
}
function insightDate(value, withTime = false, utc = false) {
  if (!value) return "Tarih belirtilmemiş";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Tarih belirtilmemiş";
  return withTime
    ? date.toLocaleString("tr-TR")
    : date.toLocaleDateString("tr-TR", utc ? { timeZone: "UTC" } : undefined);
}
function formatAccuracy(value) {
  return Number.isFinite(value) ? Math.round(value * 100) + "%" : "—";
}
function formatAvgTime(value) {
  if (!Number.isFinite(value) || value < 0) return "";
  const seconds = value / 1000;
  return `${
    Number.isInteger(seconds)
      ? seconds
      : seconds.toLocaleString("tr-TR", { maximumFractionDigits: 1 })
  } sn`;
}
function insightMetric(icon, label, value, tone = "", id = "") {
  const iconNames = {
    "⭐": "star",
    "🔥": "flame",
    "🏆": "trophy",
    "📚": "book",
    "📈": "chart",
    "🧭": "compass",
    "📌": "target",
    "🧾": "clipboard",
    "↗": "chart",
    "✅": "check",
    "🎯": "target",
  };
  const iconMarkup = `<svg class="ui-icon" viewBox="0 0 24 24"><use href="/assets/ui-icons.svg#${iconNames[icon] || "chart"}"></use></svg>`;
  return `<article class="insight-stat ${tone}"><span aria-hidden="true">${iconMarkup}</span><span>${escapeHtml(label)}</span><strong${id ? ` id="${id}"` : ""}>${escapeHtml(String(value))}</strong></article>`;
}
function insightBar(accuracy, label) {
  if (!Number.isFinite(accuracy)) return '<p class="muted">Henüz yeterli veri yok.</p>';
  const value = Math.round(accuracy * 100);
  return `<div class="insight-bar" role="progressbar" aria-label="${escapeHtml(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${value}"><span style="width:${Math.min(100, Math.max(0, value))}%"></span></div>`;
}
function insightRequestSignal(path) {
  // Production learning-path responses include the persisted curriculum and can
  // take longer than lightweight progress endpoints on a cold database connection.
  const timeoutMs = path === "learning-path" ? 30000 : 15000;
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(timeoutMs);
  }
  return undefined;
}
async function insightApi(path) {
  const t = getStoredTokens();
  const key = insightScope() + "::" + path;
  const requests = insightRequestCache();
  const existing = requests.get(key);
  if (existing) return existing;
  const request = authenticatedFetch("/student/" + path, {
    headers: authHeaders(t.accessToken, t.tenantId),
    signal: insightRequestSignal(path),
  })
    .then(parseResponse)
    .finally(() => {
      if (requests.get(key) === request) requests.delete(key);
    });
  requests.set(key, request);
  return request;
}
function renderHomeInsights(path, progressData = null, historyData = null) {
  if (isPlatformUser || !path) return;
  const values = $("home-insights-values");
  const recent = $("home-recent-activity");
  if (!values || !recent) return;
  const groups = (
    Array.isArray(path.paths) && path.paths.length
      ? path.paths
      : [{ path: path.path, nodes: path.nodes || [] }]
  ).concat(path.upcomingPaths || [], path.plannedPaths || []);
  const nodes = groups.flatMap((group) => (Array.isArray(group?.nodes) ? group.nodes : []));
  studentHomeNextNode =
    nodes.find(
      (node) =>
        node?.status === "active" &&
        (!node.availability || node.availability === "READY") &&
        (isUsableLearningPathNode(node) || node.type === "NEXT_LEARNING"),
    ) || null;
  studentHomeNextScope = insightScope();
  const hasRouteProgress = Boolean(path.routeProgress);
  const progress = path.routeProgress || path.overallProgress;
  const progressLabel = hasRouteProgress ? "Rota ilerlemesi" : "Mevcut bölüm ilerlemesi";
  const hasProgress =
    Number.isFinite(progress?.completed) && Number.isFinite(progress?.total) && progress.total > 0;
  const percent = hasProgress
    ? Math.max(
        0,
        Math.min(
          100,
          Math.round(
            Number.isFinite(progress.percent)
              ? progress.percent
              : (progress.completed / progress.total) * 100,
          ),
        ),
      )
    : null;
  const track = $("home-work-progress");
  track?.setAttribute?.("aria-label", progressLabel);
  if (percent === null) track?.removeAttribute?.("aria-valuenow");
  else track?.setAttribute?.("aria-valuenow", String(percent));
  const fill = $("home-work-fill");
  if (fill?.style) fill.style.width = percent === null ? "0%" : `${percent}%`;
  const percentLabel = $("home-work-percent");
  if (percentLabel) percentLabel.textContent = percent === null ? "—" : `%${percent}`;
  const progressDescription = $("home-work-description");
  if (progressDescription)
    progressDescription.textContent = hasProgress
      ? hasRouteProgress
        ? `Rota genelinde ${progress.total} istasyondan ${progress.completed} tanesi tamamlandı`
        : `Mevcut bölümde ${progress.total} adımdan ${progress.completed} tanesi tamamlandı`
      : "Öğrenme yolun hazır olduğunda ilerlemen burada görünecek.";
  const startButton = $("home-start-next");
  if (startButton) {
    startButton.disabled = !studentHomeNextNode;
    startButton.removeAttribute?.("data-retry");
    const startLabel = startButton.querySelector?.(".btn-label");
    if (startLabel)
      startLabel.textContent = studentHomeNextNode
        ? "Sonraki istasyona başla"
        : "Yeni istasyon bekleniyor";
    startButton.title =
      studentHomeNextNode?.label ||
      studentHomeNextNode?.title ||
      "Şu anda açılabilir istasyon yok.";
  }
  const measurements = Array.isArray(progressData?.items) ? progressData.items : [];
  const newest = (items) =>
    [...items].sort((a, b) => new Date(b.lastAttemptAt || 0) - new Date(a.lastAttemptAt || 0))[0];
  const speed = newest(measurements.filter((item) => Number.isFinite(item.fluencyWcpm)));
  // StudentProgress is built from completed individual practice sessions, not formal assessments.
  const comprehension = newest(
    measurements.filter(
      (item) =>
        Number.isFinite(item.accuracy) &&
        (/^RC_/u.test(item.skillCode || "") ||
          ["COMPREHENSION", "MAIN_IDEA", "DETAIL", "INFERENCE"].includes(item.skillCategory)),
    ),
  );
  const level = path.currentLevel?.name || "Henüz belirlenmedi";
  const currentGroup = groups.find((group) =>
    group.nodes?.some((node) => node.id === studentHomeNextNode?.id),
  );
  const levelDetail = currentGroup?.path?.title || path.path?.title || "";
  const icon = (name) =>
    `<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/ui-icons.svg#${name}"></use></svg>`;
  values.innerHTML = `<div class="home-level"><span class="home-icon-tile" aria-hidden="true"><svg class="home-bars" viewBox="0 0 28 28"><rect x="3" y="17" width="5" height="9" rx="1.5"/><rect x="11" y="10" width="5" height="16" rx="1.5"/><rect x="19" y="3" width="5" height="23" rx="1.5"/></svg></span><span>Seviye</span><div class="home-level-value"><strong>${escapeHtml(level)}</strong>${levelDetail ? `<small>${escapeHtml(levelDetail)}</small>` : ""}</div></div>
    <div class="home-measurements">
      <article class="home-measurement" title="Kaydedilmiş beceri verisidir; resmi ölçme sonucu değildir."><svg viewBox="0 0 28 28" aria-hidden="true"><path d="M5 22a11 11 0 1 1 18 0M5 17l3-1M8 9l2 2M14 6v3M21 9l-2 2M23 17l-3-1M14 17l5-5"/><circle cx="14" cy="17" r="2"/></svg><div><small>Kayıtlı okuma hızı</small>${speed ? `<strong>${new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 0 }).format(speed.fluencyWcpm)}</strong><span class="home-unit">kelime/dk</span>` : '<strong class="home-no-measurement">Henüz kayıt yok</strong>'}</div></article>
      <article class="home-measurement home-comprehension"${comprehension ? ` title="Tamamlanan bireysel alıştırmalardaki puanlanan ${escapeHtml(comprehension.skillName || "okuduğunu anlama")} cevaplarının doğruluğu."` : ""}>${icon("book")}<div><small>Anlama alıştırması doğruluğu</small><strong${comprehension ? "" : ' class="home-no-measurement"'}>${comprehension ? `%${Math.round(comprehension.accuracy * 100)}` : "Henüz puanlanan alıştırma yok"}</strong></div></article>
    </div>`;
  const completedSessions = Array.isArray(historyData?.items)
    ? historyData.items.filter((item) => item.status === "COMPLETED")
    : [];
  const activities = (historyData ? completedSessions : path.today?.recentActivity || []).slice(
    0,
    2,
  );
  const dateLabel = (value) => {
    if (!value || Number.isNaN(new Date(value).getTime())) return "";
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const date = new Date(value);
    date.setHours(0, 0, 0, 0);
    const days = Math.round((today - date) / 86400000);
    return days === 0
      ? "Bugün"
      : days === 1
        ? "Dün"
        : days > 1 && days < 7
          ? `${days} gün önce`
          : new Date(value).toLocaleDateString("tr-TR");
  };
  recent.innerHTML = activities.length
    ? activities
        .map((activity) => {
          const title =
            activity.templateVersion?.template?.title || activity.title || "Okuma çalışması";
          const type =
            activity.assessmentId || activity.type === "ASSESSMENT"
              ? "Değerlendirme"
              : activity.assignmentId || activity.type === "ASSIGNMENT"
                ? "Ödev"
                : "Okuma Çalışması";
          const date = dateLabel(activity.completedAt);
          const score = activity.scoreSummary?.averageScore;
          return `<article class="home-activity"><span class="home-icon-tile" aria-hidden="true">${icon("clipboard")}</span><div class="home-activity-copy"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(type)}${date ? ` · ${escapeHtml(date)}` : ""}</span></div>${Number.isFinite(score) ? `<strong class="home-activity-score">%${Math.round(score * 100)}</strong>` : ""}</article>`;
        })
        .join("")
    : '<p class="home-empty">Henüz çalışma kaydın yok. İlk istasyonundan başlayabilirsin.</p>';
  $("home-insights")?.classList.remove("hidden");
}

function startStudentHomeNext() {
  if (currentPage !== "dashboard" || studentHomeNextScope !== insightScope()) return;
  if (!studentHomeNextNode || studentHomeNextNode.status !== "active") return;
  startLearningPathNodeFromMap(studentHomeNextNode, $("home-start-next"));
}

async function loadHomeProgress(path, scope) {
  const results = await Promise.allSettled([
    insightApi("progress"),
    insightApi("history?page=1&pageSize=5"),
  ]);
  if (scope !== insightScope() || currentPage !== "dashboard") return;
  renderHomeInsights(
    path,
    results[0].status === "fulfilled" ? results[0].value : null,
    results[1].status === "fulfilled" ? results[1].value : null,
  );
}

const DEVELOPMENT_SKILL_CARDS = [
  { label: "Dikkat", icon: "👀", aliases: ["FAST_ATTENTION", "ATTENTION_BURST"] },
  { label: "Hızlı Tanıma", icon: "⚡", aliases: ["FAST_RECOGNITION", "RAPID_RECOGNITION"] },
  { label: "Cümle Gruplama", icon: "🧩", aliases: ["FAST_CHUNKING", "PHRASE_CHUNKING"] },
  { label: "Ana Fikir", icon: "💡", aliases: ["RC_MAIN_IDEA", "MAIN_IDEA"] },
  { label: "Detay", icon: "🔎", aliases: ["RC_DETAIL", "DETAIL_EVIDENCE", "DETAIL"] },
  { label: "Çıkarım", icon: "🧠", aliases: ["RC_INFERENCE", "INFERENCE"] },
];
function developmentSkillState(progress) {
  if (progress && typeof progress.masteryState === "string") {
    const labels = {
      NOT_STARTED: "Yeni başlıyor",
      PRACTICING: "Pratik yapıyor",
      DEVELOPING: "Gelişiyor",
      STABLE: "Stabil / Ustalık",
      NEEDS_REVIEW: "Tekrar gerekli",
    };
    const recentAccuracy =
      typeof progress.recentAccuracy === "number" && Number.isFinite(progress.recentAccuracy)
        ? progress.recentAccuracy
        : null;
    const trendLabels = {
      DEVELOPING: "Gelişiyor",
      STABLE: "Stabil",
      NEEDS_REVIEW: "Tekrar gerekli",
    };
    const trend = trendLabels[progress.trend] || "";
    return {
      value: recentAccuracy,
      label: labels[progress.masteryState] || "Yeni başlıyor",
      detail:
        recentAccuracy === null
          ? "Henüz yeterli puanlanan çalışma yok."
          : `${trend ? trend + " · " : ""}Son çalışmalarında ${formatAccuracy(recentAccuracy)} doğruluk`,
    };
  }
  const mastery =
    typeof progress?.masteryScore === "number" && Number.isFinite(progress.masteryScore)
      ? progress.masteryScore
      : null;
  const accuracy =
    typeof progress?.accuracy === "number" && Number.isFinite(progress.accuracy)
      ? progress.accuracy
      : null;
  const value = mastery ?? accuracy;
  if (value === null) return { value: null, label: "Başlangıç", detail: "Henüz ölçüm yok." };
  if (value >= 0.85)
    return { value, label: "Stabil / Ustalık", detail: "Mastery göstergesi güçlü." };
  if (value >= 0.7) return { value, label: "İyi", detail: "Gelişimin iyi yönde ilerliyor." };
  if (value >= 0.5) return { value, label: "Gelişiyor", detail: "Düzenli pratikle güçleniyor." };
  return { value, label: "Başlangıç", detail: "Temel adımlarını güçlendiriyorsun." };
}
function findDevelopmentSkill(items, aliases, label) {
  return (items || []).find((item) => {
    const normalize = (value) =>
      String(value || "")
        .toUpperCase()
        .replaceAll("İ", "I")
        .replaceAll("İ", "I")
        .replaceAll("ı", "i");
    const code = normalize(item.skillCode);
    const name = normalize(item.skillName);
    return [label, ...aliases].some((alias) => {
      const candidate = normalize(alias);
      return code === candidate || code.includes(candidate) || name.includes(candidate);
    });
  });
}
function findTrainingSkill(skills, family, competency) {
  return (skills || []).find((item) => item.family === family || item.competency === competency);
}
function renderProgressList(items, trainingSkills) {
  const skillIcons = {
    FAST_ATTENTION: "eye",
    FAST_RECOGNITION: "bolt",
    FAST_CHUNKING: "layers",
    RC_MAIN_IDEA: "book",
    RC_DETAIL: "search",
    RC_INFERENCE: "spark",
  };
  $("progress-skills").innerHTML = DEVELOPMENT_SKILL_CARDS.map((card) => {
    const trainingProgress = findTrainingSkill(
      trainingSkills,
      card.aliases[1] || card.aliases[0],
      card.aliases[0],
    );
    const progress = trainingProgress || findDevelopmentSkill(items, card.aliases, card.label);
    const state = developmentSkillState(progress);
    const label = card.label + " gelişimi";
    const sessionCount = trainingProgress?.sessionCount ?? progress?.sessionCount;
    const attemptCount = trainingProgress?.scoredAttemptCount ?? progress?.attemptCount;
    const exposureCount = trainingProgress?.exposureCount;
    const averageResponseTimeMs = trainingProgress?.averageResponseTimeMs ?? progress?.avgTimeMs;
    const lastActivityAt = trainingProgress?.lastActivityAt;
    const responseTimeFact = Number.isFinite(averageResponseTimeMs)
      ? `<div><dt>Ortalama süre</dt><dd>${escapeHtml(formatAvgTime(averageResponseTimeMs))}</dd></div>`
      : "";
    return `<article class="insight-panel skill-progress-card" data-skill-code="${escapeHtml(card.aliases[0])}">
      <div class="skill-title"><span aria-hidden="true"><svg class="ui-icon" viewBox="0 0 24 24"><use href="/assets/ui-icons.svg#${skillIcons[card.aliases[0]] || "book"}"></use></svg></span><h4>${card.label}</h4><strong class="skill-stage">${state.label}</strong></div>
      <p class="muted skill-state-detail">${state.detail}</p>
      ${insightBar(state.value, label)}
      ${progress ? `<dl class="insight-facts"><div><dt>Egzersiz</dt><dd class="skill-sessions">${sessionCount ?? 0}</dd></div><div><dt>Puanlanan cevap</dt><dd class="skill-attempts">${attemptCount ?? 0}</dd></div>${exposureCount !== undefined ? `<div><dt>Farklı çalışma</dt><dd>${exposureCount}</dd></div>` : `<div><dt>Doğru</dt><dd class="skill-correct">${progress.correctCount}</dd></div>`}${responseTimeFact}</dl>${lastActivityAt ? `<time class="muted skill-last-activity">Son çalışma: ${escapeHtml(insightDate(lastActivityAt))}</time>` : ""}` : `<p class="muted skill-no-data">Çalıştığında gerçek ilerleme verin burada görünecek.</p>`}
    </article>`;
  }).join("");
  uiMotion.enhanceProgress($("progress-skills"), "skills");
}
function developmentJourneySummary(skills) {
  const supported = (skills || []).find(
    (skill) =>
      Number.isFinite(skill?.recentAccuracy) &&
      (skill.trend === "DEVELOPING" || skill.trend === "STABLE" || skill.masteryState === "STABLE"),
  );
  if (!supported) return "Her çalışma, gelişim yolculuğunda yeni bir adım.";
  if (supported.trend === "DEVELOPING") {
    return `Son çalışmalarında ${supported.label} becerinde ilerleme gösteriyorsun.`;
  }
  return `${supported.label} becerinde istikrarlı ilerleme gösteriyorsun.`;
}
function renderDevelopmentJourneySummary(skills) {
  const summary = $("development-journey-summary");
  if (summary) summary.textContent = developmentJourneySummary(skills);
}
function renderTrainingSeparationNotice() {
  const container = $("development-comparison");
  if (!container) return;
  container.innerHTML =
    '<p class="muted">Antrenman skorları yalnızca pratik sinyalidir. Akademik başlangıç ve gelişim karşılaştırmalarını Ölçme &amp; Değerlendirme alanında, tamamlanan assessment sonuçlarıyla görebilirsin.</p>';
}
function developmentTargetText(target) {
  const current = Number(target.currentValue) || 0;
  const goal = Number(target.targetValue) || 0;
  if (target.category === "MILESTONE" && goal > current) {
    return `${goal - current} GP daha kazanırsan sonraki kilometre taşına ulaşırsın.`;
  }
  return goal > 0 ? `${current}/${goal} ilerleme` : "İlerleme başladı.";
}
function renderDevelopmentGamification(data) {
  const badges = (data?.badges || []).filter((badge) => badge.kind !== "TROPHY");
  const trophies =
    data?.trophies || (data?.badges || []).filter((badge) => badge.kind === "TROPHY");
  const totalPoints = Number(data?.totalPoints);
  const currentDays = Number(data?.currentDays);
  const recentBadges = badges.slice(0, 3);
  const nextTargets = data?.nextTargets || [];
  const total = $("development-total-gp");
  const streak = $("development-streak");
  const count = $("development-achievement-count");
  const badgesEl = $("development-badges");
  const trophiesEl = $("development-trophies");
  const targetsEl = $("development-next-targets");
  if (total) total.textContent = Number.isFinite(totalPoints) ? String(totalPoints) : "—";
  if (streak)
    streak.textContent =
      Number.isFinite(currentDays) && currentDays > 0 ? `🔥 ${currentDays} günlük seri` : "";
  if (count)
    count.textContent =
      badges.length + trophies.length
        ? `${badges.length + trophies.length} başarı kazandın`
        : "Henüz kazanılmış başarı yok";
  if (badgesEl)
    badgesEl.innerHTML = recentBadges.length
      ? recentBadges
          .map(
            (badge) =>
              `<article class="development-award"><span aria-hidden="true">${escapeHtml(badge.icon || "🏅")}</span><div><strong>${escapeHtml(badge.name)}</strong><small>${escapeHtml(badge.description || "Başarın kaydedildi.")}</small></div></article>`,
          )
          .join("")
      : '<p class="muted development-empty">İlk rozetin için küçük bir adım yeterli.</p>';
  if (trophiesEl)
    trophiesEl.innerHTML = trophies.length
      ? trophies
          .slice(0, 3)
          .map(
            (trophy) =>
              `<article class="development-award"><span aria-hidden="true">${escapeHtml(trophy.icon || "🏆")}</span><div><strong>${escapeHtml(trophy.name)}</strong><small>${escapeHtml(trophy.description || "Kupaların gelişimini kutlar.")}</small></div></article>`,
          )
          .join("")
      : '<p class="muted development-empty">Kupaların büyük hedeflerde seni bekliyor.</p>';
  if (targetsEl)
    targetsEl.innerHTML = nextTargets.length
      ? nextTargets
          .slice(0, 3)
          .map(
            (target) =>
              `<article class="development-target"><strong>${escapeHtml(target.icon || "🏅")} ${escapeHtml(target.name)}</strong><span>${escapeHtml(developmentTargetText(target))}</span></article>`,
          )
          .join("")
      : '<p class="muted development-empty">Şimdilik sıradaki hedeflerin güncel.</p>';
}
function renderInsightHistory(data) {
  insightHistoryPage = data.page;
  const status = {
    COMPLETED: "✓ Tamamlandı",
    IN_PROGRESS: "◷ Devam ediyor",
    ABANDONED: "Yarım kaldı",
    CANCELLED: "İptal edildi",
  };
  $("progress-history").innerHTML = data.items.length
    ? data.items
        .map(
          (s) =>
            `<article class="insight-activity"><span aria-hidden="true">${s.assessmentId ? "📋" : "📚"}</span><div><h4>${escapeHtml(s.templateVersion.template.title)}</h4><p>${s.assessmentId ? "Değerlendirme" : s.assignmentId ? "Ödev" : "Alıştırma"} · ${escapeHtml(status[s.status] || s.status)}</p><time>${insightDate(s.completedAt || s.startedAt, true)}</time>${s.scoreSummary && Number.isFinite(s.scoreSummary.averageScore) ? `<p>Puan: ${formatAccuracy(s.scoreSummary.averageScore)}</p>` : ""}</div></article>`,
        )
        .join("")
    : '<p class="muted">Henüz çalışma kaydın yok. Hazır olduğunda öğrenme yolundan başlayabilirsin.</p>';
  $("history-page").textContent = data.total
    ? `${data.page} / ${Math.ceil(data.total / data.pageSize)}`
    : "0 çalışma";
  $("history-prev").disabled = data.page <= 1;
  $("history-next").disabled = data.page * data.pageSize >= data.total;
}
function analyticsResponseLabel(value, options) {
  if (value === null || value === undefined) return "Süre ölçülmedi";
  const optionList = Array.isArray(options) ? options : [];
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const optionIds = value.correctOptionIds || value.answers || value.optionIds;
    if (Array.isArray(optionIds)) return analyticsResponseLabel(optionIds, optionList);
    const fields = Object.entries(value).map(([key, field]) => {
      const fieldValue = Array.isArray(field)
        ? analyticsResponseLabel(field, optionList)
        : typeof field === "object" && field !== null
          ? JSON.stringify(field)
          : String(field ?? "");
      return `${key}: ${fieldValue}`;
    });
    return fields.filter(Boolean).join(" · ") || "Yanıt kaydedildi";
  }
  const ids = Array.isArray(value) ? value : [value];
  const labels = ids.map((id) => {
    const option = optionList.find((item) => item && item.id === id);
    if (option) return option.text || option.label || String(id);
    if (typeof id === "boolean") return id ? "Doğru" : "Yanlış";
    return typeof id === "string" || typeof id === "number" ? String(id) : "";
  });
  return labels.filter(Boolean).join(", ") || "Yanıt kaydedildi";
}
function correctAnswerLabel(value, options) {
  if (value === null || value === undefined) return "Puanlanmadı";
  if (typeof value === "object" && !Array.isArray(value)) {
    const ids = value.correctOptionIds || value.correctAnswerIds || value.optionIds;
    if (Array.isArray(ids)) return analyticsResponseLabel(ids, options);
    if (typeof value.value === "boolean") return value.value ? "Doğru" : "Yanlış";
    if (typeof value.value === "string" || typeof value.value === "number")
      return String(value.value);
  }
  return analyticsResponseLabel(value, options);
}
function questionSourceLabel(source) {
  return (
    {
      LEARNING_PATH: "Öğrenme yolu",
      TRAINING: "Antrenman",
      ASSESSMENT: "Ölçme",
      ASSIGNMENT: "Ödev",
      PRACTICE: "Bağımsız çalışma",
    }[source] || "Çalışma"
  );
}
function renderStudentQuestionHistory(data) {
  const container = $("progress-question-history");
  if (!container) return;
  const firstAttempt = data.firstAttempt || { correct: 0, scored: 0, accuracy: null };
  $("progress-questions-summary").textContent =
    `${data.uniqueQuestionCount} farklı soru · ${data.totalAttempts} yanıt · ilk denemede ${firstAttempt.scored ? `${Math.round(firstAttempt.accuracy * 100)}% başarı` : "henüz puanlanan yanıt yok"}`;
  container.innerHTML = data.items.length
    ? data.items
        .map((item) => {
          const version = item.questionVersion || {};
          const session = item.session || {};
          const content = version.contentVersion;
          const state =
            item.isCorrect === null ? "Puanlanmadı" : item.isCorrect ? "Doğru" : "Yanlış";
          const stateClass =
            item.isCorrect === null ? "" : item.isCorrect ? "insight-green" : "insight-orange";
          const duration =
            item.measuredDurationMs === null || item.measuredDurationMs === undefined
              ? "Süre ölçülmedi"
              : analyticsDuration(item.measuredDurationMs);
          return `<article class="insight-activity question-history-item"><div class="student-progress-label"><strong>${escapeHtml(version.prompt || "Soru metni bulunamadı")}</strong><span class="${stateClass}">${state} · ${item.responseOrder === 1 ? "İlk deneme" : `Tekrar ${item.responseOrder}`}</span></div><p class="muted">${escapeHtml(questionSourceLabel(item.source))}${session.learningStep?.title ? ` · ${escapeHtml(session.learningStep.title)}` : session.templateVersion?.template?.title ? ` · ${escapeHtml(session.templateVersion.template.title)}` : ""} · ${escapeHtml(version.question?.skill?.name || version.question?.skill?.code || "Beceri bilgisi yok")}${Number.isFinite(version.difficulty) ? ` · Güçlük ${version.difficulty}` : ""} · Oturum ${escapeHtml(item.sessionId.slice(0, 8))} · Soru v${version.version} · ${escapeHtml(insightDate(item.answeredAt, true))}</p>${content?.body ? `<details><summary>Okuma metni</summary><p>${escapeHtml(content.body)}</p></details>` : ""}<dl class="insight-facts"><div><dt>Cevabın</dt><dd>${escapeHtml(analyticsResponseLabel(item.answer, version.options))}</dd></div><div><dt>Doğru cevap</dt><dd>${escapeHtml(correctAnswerLabel(version.correctAnswer, version.options))}</dd></div><div><dt>İlk deneme</dt><dd>${item.firstAttemptCorrect === null ? "Veri yok" : item.firstAttemptCorrect ? "Doğru" : "Yanlış"}</dd></div><div><dt>Sonuç</dt><dd>${item.finalResult === null ? state : item.finalResult ? "Doğru" : "Yanlış"}</dd></div><div><dt>Yanıt süresi</dt><dd>${escapeHtml(duration)}</dd></div><div><dt>Etkileşim süresi</dt><dd>${item.interactionDurationMs === null || item.interactionDurationMs === undefined ? "Süre ölçülmedi" : escapeHtml(analyticsDuration(item.interactionDurationMs))}</dd></div><div><dt>İpucu</dt><dd>${item.hintUsed ? "Kullanıldı" : "Kullanılmadı"}</dd></div></dl>${version.explanation ? `<p><strong>Açıklama:</strong> ${escapeHtml(version.explanation)}</p>` : ""}</article>`;
        })
        .join("")
    : '<p class="muted">Bu filtrelerle eşleşen yanıtlanmış soru yok.</p>';
  $("question-history-page").textContent = data.totalAttempts
    ? `${data.page} / ${Math.ceil(data.totalAttempts / data.pageSize)} sayfa`
    : "0 soru";
  $("question-history-prev").disabled = data.page <= 1;
  $("question-history-next").disabled = data.page * data.pageSize >= data.totalAttempts;
}
async function loadStudentQuestionHistory(page = 1) {
  const run = ++questionHistoryRequest;
  const params = new URLSearchParams({ page: String(page), pageSize: "10" });
  for (const [id, key] of [
    ["progress-question-skill", "skillCode"],
    ["progress-question-source", "source"],
    ["progress-question-result", "result"],
  ]) {
    const value = $(id)?.value;
    if (value) params.set(key, value);
  }
  const container = $("progress-question-history");
  container.innerHTML = '<p class="muted" role="status">Soru geçmişin yükleniyor…</p>';
  try {
    const data = await insightApi(`progress/questions?${params.toString()}`);
    if (run === questionHistoryRequest && isStudentUser) {
      insightQuestionHistoryPage = data.page;
      renderStudentQuestionHistory(data);
    }
  } catch {
    if (run === questionHistoryRequest)
      container.innerHTML =
        '<p class="error" role="alert">Soru geçmişin yüklenemedi. Yenile ile tekrar dene.</p>';
  }
}
async function loadInsightHistory(page) {
  const run = ++historyRequest,
    scope = insightScope();
  $("history-prev").disabled = $("history-next").disabled = true;
  try {
    const data = await insightApi("history?page=" + page + "&pageSize=5");
    if (run === historyRequest && scope === insightScope()) renderInsightHistory(data);
  } catch {
    if (run !== historyRequest || scope !== insightScope()) return;
    $("progress-error").textContent = "Çalışma geçmişi yüklenemedi. Yenile ile tekrar dene.";
    $("progress-error").classList.remove("hidden");
  }
}
async function loadProgress() {
  const run = ++progressRequest,
    scope = insightScope();
  historyRequest++;
  $("progress-error").classList.add("hidden");
  $("progress-status").textContent = "İlerlemen yükleniyor…";
  $("progress-refresh").disabled = true;
  $("page-progress").setAttribute("aria-busy", "true");
  for (const id of [
    "progress-summary",
    "progress-path",
    "development-comparison",
    "development-journey-summary",
    "progress-skills",
    "progress-study",
    "progress-history",
    "development-badges",
    "development-trophies",
    "development-next-targets",
  ])
    $(id)?.replaceChildren();
  $("development-total-gp").textContent = "—";
  $("development-achievement-count").textContent = "Başarıların yükleniyor…";
  $("development-streak").textContent = "";
  $("history-prev").disabled = $("history-next").disabled = true;
  const paths = ["progress", "gamification", "history?page=1&pageSize=5", "learning-path"];
  const results = await Promise.allSettled(paths.map(insightApi));
  if (run !== progressRequest || scope !== insightScope()) return;
  const [progress, gamma, history, path] = results.map((r) =>
    r.status === "fulfilled" ? r.value : null,
  );
  const summary = progress?.summary;
  $("progress-summary").innerHTML =
    insightMetric("⭐", "Toplam GP", gamma?.totalPoints ?? "—", "insight-gold", "progress-gp") +
    insightMetric(
      "🔥",
      "Seri (gün)",
      gamma?.currentDays ?? "—",
      "insight-orange",
      "progress-streak",
    ) +
    insightMetric(
      "📚",
      "Tamamlanan antrenman",
      progress?.training?.completedTrainingSessionCount ?? "—",
      "",
      "progress-sessions",
    ) +
    insightMetric(
      "🎯",
      "Alıştırma doğruluğu",
      formatAccuracy(summary?.accuracy),
      "insight-purple",
      "progress-accuracy",
    );
  renderDevelopmentJourneySummary(progress?.training?.skills);
  renderTrainingSeparationNotice();
  if (progress) {
    renderProgressList(progress.items, progress.training?.skills);
    $("progress-study").innerHTML =
      `<dl class="insight-facts"><div><dt>Farklı soru</dt><dd id="progress-unique-questions">${summary.uniqueQuestionCount}</dd></div><div><dt>Yanıt denemesi</dt><dd id="progress-attempts">${summary.attemptCount}</dd></div><div><dt>İlk denemede doğru</dt><dd>${summary.firstAttemptCorrectCount} / ${summary.firstAttemptScoredCount}</dd></div><div><dt>İlk deneme başarısı</dt><dd>${summary.firstAttemptAccuracy === null ? "Veri yok" : formatAccuracy(summary.firstAttemptAccuracy)}</dd></div><div><dt>Tüm puanlanan denemeler</dt><dd id="progress-correct">${summary.correctCount} / ${summary.scoredCount}</dd></div></dl><p class="muted">Aynı soruya verilen tekrar yanıtları farklı soru sayısını artırmaz. İlk deneme başarısı, tekrar sonrası başarıdan ayrı gösterilir.</p>`;
  }
  if (history) renderInsightHistory(history);
  if (gamma) renderDevelopmentGamification(gamma);
  if (path) {
    const p = path.overallProgress;
    $("progress-path").innerHTML =
      `<div><p class="insight-eyebrow">MEVCUT BÖLÜM İLERLEMESİ</p><h3>${path.currentLevel ? escapeHtml(path.currentLevel.name) : "Seviyen henüz belirlenmedi"}</h3><p>${p.completed} / ${p.total} adım tamamlandı · ${p.percent}%</p>${insightBar(p.total ? p.completed / p.total : null, "Mevcut bölüm ilerlemesi")}</div><button type="button" class="btn btn-primary" data-insight-path>Öğrenme yoluna git</button>`;
    renderHomeInsights(path, progress, history);
  }
  if (gamma) observeInsightAwards(gamma);
  if (isStudentUser) void loadStudentQuestionHistory(1);
  const failed = results.some((r) => r.status === "rejected");
  $("progress-status").textContent = failed ? "" : "İlerlemen güncel.";
  if (failed) {
    $("progress-error").textContent = "Bazı bilgiler yüklenemedi. Yenile ile tekrar dene.";
    $("progress-error").classList.remove("hidden");
  }
  $("progress-refresh").disabled = false;
  $("page-progress").setAttribute("aria-busy", "false");
}
function setupProgressEvents() {
  $("home-start-next")?.addEventListener("click", () => {
    if ($("home-start-next").hasAttribute("data-retry")) void loadLearningPath();
    else startStudentHomeNext();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape")
      document.querySelector(".student-home-notifications")?.removeAttribute("open");
  });
  $("progress-refresh").addEventListener("click", loadProgress);
  $("home-progress-link").addEventListener("click", () => navigate("progress"));
  $("home-path-link")?.addEventListener("click", () => navigateFromMenu("lessons"));
  $("history-prev").addEventListener("click", () => loadInsightHistory(insightHistoryPage - 1));
  $("history-next").addEventListener("click", () => loadInsightHistory(insightHistoryPage + 1));
  for (const id of [
    "progress-question-skill",
    "progress-question-source",
    "progress-question-result",
  ]) {
    $(id)?.addEventListener("change", () => void loadStudentQuestionHistory(1));
  }
  $("question-history-prev")?.addEventListener("click", () => {
    if (insightQuestionHistoryPage > 1)
      void loadStudentQuestionHistory(insightQuestionHistoryPage - 1);
  });
  $("question-history-next")?.addEventListener(
    "click",
    () => void loadStudentQuestionHistory(insightQuestionHistoryPage + 1),
  );
  $("page-progress").addEventListener("click", (event) => {
    if (event.target.closest("[data-insight-path]")) {
      navigate("lessons");
    }
  });
}
const GAMIFICATION_EVENT_LABELS = {
  DAILY_LOGIN: "Günlük giriş",
  CORRECT_ANSWER: "Doğru cevap",
  EXERCISE_COMPLETED: "Egzersiz tamamlandı",
  TRAINING_SESSION_COMPLETED: "Günlük antrenman tamamlandı",
};
const INSIGHT_SOURCE_LABELS = {
  AUTH_LOGIN: "Giriş",
  ATTEMPT: "Cevap",
  EXERCISE_SESSION: "Alıştırma",
  STREAK: "Seri",
};
function observeInsightAwards(data) {
  if (!insightsIdentity || isPlatformUser) return new Set();
  $("topbar-gp").textContent = String(data.totalPoints ?? "—");
  $("topbar-streak").textContent = String(data.currentDays ?? "—");
  const key = "oku.badges.seen." + insightsIdentity;
  let previous = null;
  try {
    previous = JSON.parse(sessionStorage.getItem(key) || "null");
  } catch {
    /* optional storage */
  }
  const fresh = insightNewAwards.get(insightsIdentity) || new Set();
  if (Array.isArray(previous))
    for (const badge of data.badges || []) if (!previous.includes(badge.id)) fresh.add(badge.id);
  insightNewAwards.set(insightsIdentity, fresh);
  try {
    sessionStorage.setItem(key, JSON.stringify((data.badges || []).map((b) => b.id)));
  } catch {
    /* optional storage */
  }
  return fresh;
}
function renderGamification(data) {
  const fresh = observeInsightAwards(data);
  renderDevelopmentGamification(data);
  insightAwards = (data.badges || []).filter((badge) => badge.kind !== "TROPHY");
  const trophies = data.trophies || (data.badges || []).filter((badge) => badge.kind === "TROPHY");
  $("gamification-total-points").textContent = String(data.totalPoints);
  $("gamification-current-days").textContent = String(data.currentDays);
  $("gamification-longest-days").textContent = String(data.longestDays);
  $("gamification-badge-count").textContent = String((data.badges || []).length);
  $("gamification-last-activity").textContent = data.lastActivityDate
    ? "Son aktivite: " + insightDate(data.lastActivityDate)
    : "Henüz aktivite kaydı yok.";
  $("badge-celebration").textContent = insightAwards.some((b) => fresh.has(b.id))
    ? "✨ Yeni bir başarı kazandın!"
    : "";
  $("gamification-badges").innerHTML = insightAwards.length
    ? insightAwards
        .map(
          (b, index) =>
            `<button type="button" class="gamification-badge ${fresh.has(b.id) ? "badge-new" : ""}" data-badge-index="${index}" aria-label="${escapeHtml(b.name)} rozet ayrıntısı"><span class="gamification-badge-icon" aria-hidden="true">${escapeHtml(b.icon || "🏅")}</span><strong>${escapeHtml(b.name)}</strong><small>✓ ${insightDate(b.awardedAt)}</small>${fresh.has(b.id) ? '<span class="badge-new-label">Yeni</span>' : ""}</button>`,
        )
        .join("")
    : '<div class="insight-empty"><span aria-hidden="true">🌱</span><h4>Rozetlerin burada parlayacak</h4><p>Henüz kazanılmış rozet yok. Çalışmaya devam et!</p></div>';
  $("gamification-trophies").innerHTML = trophies.length
    ? trophies
        .map(
          (trophy) =>
            `<article class="gamification-badge ${fresh.has(trophy.id) ? "badge-new" : ""}"><span class="gamification-badge-icon" aria-hidden="true">${escapeHtml(trophy.icon || "🏆")}</span><strong>${escapeHtml(trophy.name)}</strong><small>✓ ${insightDate(trophy.awardedAt)}</small></article>`,
        )
        .join("")
    : '<p class="muted">Kupaların büyük hedeflerde seni bekliyor.</p>';
  const categoryLabels = {
    TRAINING: "Antrenman",
    READING: "Okuma",
    COMPREHENSION: "Anlama",
    CONSISTENCY: "Devamlılık",
    MILESTONE: "Kilometre taşı",
  };
  const categoryProgress = data.categoryProgress || {};
  $("gamification-category-progress").innerHTML = Object.entries(categoryProgress)
    .map(
      ([category, progress]) =>
        `<div><dt>${escapeHtml(categoryLabels[category] || category)}</dt><dd>${progress.completed}/${progress.total} · ${progress.percent}%</dd></div>`,
    )
    .join("");
  $("gamification-next-targets").innerHTML = data.nextTargets?.length
    ? data.nextTargets
        .map(
          (target) =>
            `<p><strong>${escapeHtml(target.icon || "🏅")} ${escapeHtml(target.name)}</strong>${target.targetValue ? ` · ${target.currentValue}/${target.targetValue}` : ""}</p>`,
        )
        .join("")
    : '<p class="muted">Şimdilik tüm hedeflerin güncel.</p>';
  $("gamification-events").innerHTML = data.recentPointEvents?.length
    ? data.recentPointEvents
        .map(
          (e) =>
            `<article class="insight-activity"><span aria-hidden="true">⭐</span><div><h4>${escapeHtml(GAMIFICATION_EVENT_LABELS[e.eventType] || e.eventType)}</h4>${e.sourceType ? `<p>${escapeHtml(INSIGHT_SOURCE_LABELS[e.sourceType] || e.sourceType)}</p>` : ""}<time>${insightDate(e.createdAt, true)}</time></div><strong class="gamification-points">${e.points > 0 ? "+" : ""}${e.points} GP</strong></article>`,
        )
        .join("")
    : '<p class="muted">Henüz puan hareketi yok.</p>';
  uiMotion.enhanceAwards($("gamification-badges"), "badges");
  uiMotion.enhanceAwards($("gamification-trophies"), "trophies");
}
async function loadGamification() {
  const run = ++gamificationRequest,
    scope = insightScope();
  $("gamification-error").classList.add("hidden");
  $("gamification-status").textContent = "Kazanımların yükleniyor…";
  $("gamification-refresh").disabled = true;
  $("page-badges").setAttribute("aria-busy", "true");
  $("badge-detail").close();
  for (const id of [
    "gamification-total-points",
    "gamification-current-days",
    "gamification-longest-days",
    "gamification-badge-count",
  ])
    $(id).textContent = "—";
  for (const id of [
    "gamification-badges",
    "gamification-trophies",
    "gamification-category-progress",
    "gamification-next-targets",
    "gamification-events",
    "gamification-last-activity",
    "badge-celebration",
  ])
    $(id).replaceChildren();
  try {
    const data = await insightApi("gamification");
    if (run !== gamificationRequest || scope !== insightScope()) return;
    renderGamification(data);
    $("gamification-status").textContent = "Kazanımların güncel.";
  } catch {
    if (run !== gamificationRequest || scope !== insightScope()) return;
    $("gamification-status").textContent = "";
    $("gamification-error").textContent = "Kazanımların yüklenemedi. Yenile ile tekrar dene.";
    $("gamification-error").classList.remove("hidden");
  } finally {
    if (run === gamificationRequest && scope === insightScope()) {
      $("gamification-refresh").disabled = false;
      $("page-badges").setAttribute("aria-busy", "false");
    }
  }
}
function setupGamificationEvents() {
  $("gamification-refresh").addEventListener("click", loadGamification);
  $("badge-detail-close").addEventListener("click", () => $("badge-detail").close());
  $("gamification-badges").addEventListener("click", (event) => {
    const button = event.target.closest("[data-badge-index]");
    if (!button) return;
    const badge = insightAwards[Number(button.dataset.badgeIndex)];
    if (!badge) return;
    $("badge-detail-title").textContent = badge.name;
    $("badge-detail-icon").textContent = badge.icon || "🏅";
    $("badge-detail-description").textContent =
      badge.description || "Bu rozet için açıklama eklenmemiş.";
    $("badge-detail-date").textContent = "Kazanılma tarihi: " + insightDate(badge.awardedAt, true);
    $("badge-detail-source").textContent = badge.sourceType
      ? "Kaynak: " +
        (INSIGHT_SOURCE_LABELS[badge.sourceType] || badge.sourceType) +
        (badge.sourceId ? " · " + badge.sourceId : "")
      : "Kaynak belirtilmemiş.";
    $("badge-detail").showModal();
  });
}

// ---------- Ölçme & Değerlendirme ----------

var ASSESSMENT_PAGE_SIZE = 20;
var assessmentPage = 1;
var assessmentData = [];
var assessmentFormMode = "create";
var assessmentEditingId = null;

var ASSESSMENT_STATUS_LABELS = {
  DRAFT: "Taslak",
  PUBLISHED: "Yayınlanmış",
  ARCHIVED: "Arşivlenmiş",
};

var ASSESSMENT_TYPE_LABELS = {
  PLACEMENT: "Seviye Tespit",
  DIAGNOSTIC: "Tanılama",
  BENCHMARK: "Benchmark",
};

function assessmentApi(path, options) {
  options = options || {};
  var tokens = getStoredTokens();
  var method = options.method || "GET";
  var headers = Object.assign(
    {},
    authHeaders(tokens.accessToken, tokens.tenantId),
    options.headers || {},
  );
  if (method === "DELETE") delete headers["content-type"];
  return fetch(
    "/admin/assessments" + path,
    Object.assign({}, options, { method: method, headers: headers }),
  );
}
function studentAssessmentApi(path, options) {
  options = options || {};
  var method = options.method || "GET";
  return authenticatedFetch(
    "/student/assessments" + path,
    Object.assign({}, options, {
      method: method,
    }),
  );
}
function studentMeasurementApi(options) {
  options = options || {};
  return authenticatedFetch(
    "/student/measurements",
    Object.assign({}, options, {
      method: options.method || "GET",
    }),
  );
}

function assessmentStatusBadge(status) {
  var cls = {
    DRAFT: "badge badge-neutral",
    PUBLISHED: "badge badge-success",
    ARCHIVED: "badge badge-warning",
  }[status];
  return (
    '<span class="' +
    (cls || "badge") +
    '">' +
    (ASSESSMENT_STATUS_LABELS[status] || status) +
    "</span>"
  );
}

function assessmentTypeBadge(type) {
  return '<span class="badge badge-info">' + (ASSESSMENT_TYPE_LABELS[type] || type) + "</span>";
}

function showAssessmentError(msg) {
  var el = $("assessment-error");
  if (el) {
    el.textContent = msg;
    el.classList.remove("hidden");
  }
}
function hideAssessmentError() {
  var el = $("assessment-error");
  if (el) el.classList.add("hidden");
}

async function loadAssessments() {
  hideAssessmentError();
  var tbody = $("assessment-list-body");
  $("student-assessment-view")?.classList.toggle("hidden", isPlatformUser !== false);
  document
    .querySelectorAll("#page-assessments > .card")
    .forEach((panel) => panel.classList.toggle("hidden", isPlatformUser === false));
  if (tbody)
    tbody.innerHTML =
      '<tr><td colspan="7" class="muted" style="text-align:center;padding:24px">Yükleniyor…</td></tr>';
  var search = $("assessment-search") ? $("assessment-search").value.trim() : "";
  var type = $("assessment-type-filter") ? $("assessment-type-filter").value : "";
  var status = $("assessment-status-filter") ? $("assessment-status-filter").value : "";
  var params = new URLSearchParams({ page: assessmentPage, pageSize: ASSESSMENT_PAGE_SIZE });
  if (search) params.set("search", search);
  if (type) params.set("type", type);
  if (status) params.set("status", status);
  try {
    if (isPlatformUser === false) {
      var studentBody = await parseResponse(await studentMeasurementApi());
      assessmentData = studentBody.availableMeasurements || [];
      renderStudentMeasurementDashboard(studentBody);
      return;
    }
    var res = await assessmentApi("?" + params.toString());
    var body = await parseResponse(res);
    assessmentData = body.items;
    renderAssessmentList(body.total);
  } catch (err) {
    if (tbody)
      tbody.innerHTML =
        '<tr><td colspan="7" class="muted" style="text-align:center;padding:24px">—</td></tr>';
    showAssessmentError(err.message || "Değerlendirmeler yüklenemedi.");
  }
}

function measurementSourceLabel(source) {
  return (
    {
      OFFICIAL_PLACEMENT: "Başlangıç ölçümü",
      DEVELOPMENT_MEASUREMENT: "Gelişim ölçümü",
      LEARNING_PATH: "Öğrenme Yolu değerlendirmesi",
    }[source] || "Ölçüm"
  );
}

function measurementScore(value) {
  return Number.isFinite(value) ? formatAccuracy(value) : "Puan henüz oluşmadı";
}

function measurementChange(value) {
  if (!Number.isFinite(value)) return "Henüz karşılaştırılabilir iki ölçüm yok";
  var points = value * 100;
  var sign = points > 0 ? "+" : "";
  return sign + points.toFixed(1).replace(".", ",") + " puan";
}

function renderMeasurementHistory(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return '<p class="muted measurement-empty">Henüz tamamlanmış bir ölçüm bulunmuyor.</p>';
  }
  return items
    .map(
      (item) => `<article class="measurement-history-item">
        <div class="measurement-history-icon" aria-hidden="true">${item.source === "OFFICIAL_PLACEMENT" ? "🧭" : "📊"}</div>
        <div class="measurement-history-copy">
          <div class="measurement-history-topline"><span class="badge badge-info">${escapeHtml(measurementSourceLabel(item.source))}</span><time>${escapeHtml(insightDate(item.completedAt, true))}</time></div>
          <h4>${escapeHtml(item.title)}</h4>
          <p class="muted">Sonuç: ${escapeHtml(measurementScore(item.score))}${item.level ? ` · ${escapeHtml(item.level.name)}` : ""}</p>
        </div>
      </article>`,
    )
    .join("");
}

function renderStudentMeasurementDashboard(data) {
  var baseline = data?.baseline || {};
  var last = data?.lastMeasurement || null;
  var development = data?.development || {};
  var overview = $("measurement-overview");
  var skills = $("measurement-skills");
  var available = $("student-assessment-cards");
  var history = $("measurement-history");
  var learningPath = $("measurement-learning-path");
  var learningPathSection = $("measurement-learning-path-section");

  if (overview) {
    var baselineLevel = baseline.level?.name || "Henüz belirlenmedi";
    var lastScore = last ? measurementScore(last.score) : "Henüz ölçüm yok";
    var developmentValue = development.available ? measurementChange(development.scoreChange) : "—";
    var statusText =
      baseline.status === "REVIEW_REQUIRED"
        ? "Başlangıç ölçümün var; seviye sonucu henüz kesinleşmemiş."
        : baseline.status === "NOT_AVAILABLE"
          ? "Başlangıç seviyeni görmek için resmi seviye ölçümünü tamamla."
          : "Bu alan yalnızca tamamlanan resmi ölçümlerden gelen verileri gösterir.";
    overview.innerHTML = `
      <div class="measurement-stat-grid">
        ${insightMetric("🧭", "Başlangıç seviyem", baselineLevel, "insight-blue")}
        ${insightMetric("📌", "Son ölçüm", lastScore, "insight-purple")}
        ${insightMetric("↗", "Gelişimim", developmentValue, "insight-green")}
        ${insightMetric("🧾", "Tamamlanan ölçüm", Array.isArray(data?.history) ? data.history.length : 0, "insight-gold")}
      </div>
      ${last ? `<p class="muted measurement-last-detail">Son ölçüm: <strong>${escapeHtml(last.title)}</strong> · ${escapeHtml(insightDate(last.completedAt, true))}</p>` : ""}
      <p class="muted measurement-disclaimer">${escapeHtml(statusText)} Antrenman skorları akademik ölçüm sonuçlarına dahil edilmez.</p>`;
  }

  var skillData = data?.skillResults;
  if (skills) {
    skills.innerHTML = skillData?.items?.length
      ? skillData.items
          .map(
            (item) => `<article class="measurement-skill-card">
              <div class="measurement-skill-heading"><h4>${escapeHtml(item.label)}</h4><strong>${escapeHtml(measurementScore(item.score))}</strong></div>
              ${item.score !== null ? insightBar(item.score, item.label) : '<p class="muted">Bu beceri için henüz puanlanan veri yok.</p>'}
              <p class="muted measurement-skill-meta">${item.scoredCount ? `${item.scoredCount} puanlanan cevap` : "Puanlanan cevap bulunmuyor"}</p>
            </article>`,
          )
          .join("")
      : '<p class="muted measurement-empty">Henüz beceri sonucu bulunmuyor. Yeterli ölçüm oluştuğunda burada görünecek.</p>';
  }

  if (available) {
    var availableItems = data?.availableMeasurements || [];
    available.innerHTML = availableItems.length
      ? availableItems
          .map(function (item) {
            var inProgress = item.sessionStatus === "IN_PROGRESS" || item.hasInProgressSession;
            var action = inProgress ? "Devam Et" : item.hasResult ? "Sonuçları Gör" : "Başla";
            var typeCopy =
              {
                PLACEMENT: "Seviye Belirleme",
                DIAGNOSTIC: "Tanılama",
                BENCHMARK: "Gelişim Ölçümü",
              }[item.type] || "Ölçüm";
            return `<article class="learning-card assessment-student-card"><div class="learning-card-icon assessment-icon" aria-hidden="true">${item.type === "PLACEMENT" ? "🧭" : "📊"}</div><div class="learning-card-content"><div class="learning-card-topline"><span class="badge badge-info">${typeCopy}</span>${item.levelName ? `<span class="muted">${escapeHtml(item.levelName)}</span>` : ""}</div><h3>${escapeHtml(item.title)}</h3><p class="muted">${item.type === "PLACEMENT" ? "Resmi başlangıç seviyeni belirler." : "Yeni bir ölçümle akademik gelişimini takip et."}</p>${item.questionCount ? `<p class="assessment-meta">${item.questionCount} soru${item.attemptedCount ? ` · ${item.attemptedCount} cevaplandı` : ""}</p>` : ""}${item.hasResult ? `<p class="assessment-result-line">Sonuç: ${escapeHtml(measurementScore(item.score))}${item.resultLevelName ? " · " + escapeHtml(item.resultLevelName) : ""}</p>` : ""}<div class="learning-card-actions"><button type="button" class="btn ${item.hasResult ? "btn-ghost" : "btn-primary"}" data-assessment-student-action="${item.id}">${action}</button><button type="button" class="btn btn-ghost" data-assessment-student-detail="${item.id}">Detay</button></div></div></article>`;
          })
          .join("")
      : '<div class="empty-learning-state"><div aria-hidden="true">🧭</div><h3>Şu anda kullanılabilir ölçüm yok.</h3><p class="muted">Yeni bir ölçüm yayınlandığında burada görünecek.</p></div>';
  }

  if (history) history.innerHTML = renderMeasurementHistory(data?.history);
  if (learningPath)
    learningPath.innerHTML = renderMeasurementHistory(data?.learningPathAssessments);
  if (learningPathSection)
    learningPathSection.classList.toggle("hidden", !data?.learningPathAssessments?.length);
}

function renderAssessmentList(total) {
  var tbody = $("assessment-list-body");
  if (isPlatformUser === false) {
    var cards = $("student-assessment-cards");
    cards.innerHTML = assessmentData.length
      ? assessmentData
          .map(function (a) {
            var inProgress = a.sessionStatus === "IN_PROGRESS" || a.hasInProgressSession;
            var typeCopy =
              {
                PLACEMENT: "Seviye Belirleme",
                DIAGNOSTIC: "Tanılama",
                BENCHMARK: "Gelişim Ölçümü",
              }[a.type] || "Değerlendirme";
            var action = inProgress ? "Devam Et" : a.hasResult ? "Sonuçları Gör" : "Başla";
            return `<article class="learning-card assessment-student-card"><div class="learning-card-icon assessment-icon" aria-hidden="true">${a.type === "PLACEMENT" ? "🧭" : "📊"}</div><div class="learning-card-content"><div class="learning-card-topline"><span class="badge badge-info">${typeCopy}</span>${a.levelName ? `<span class="muted">${escapeHtml(a.levelName)}</span>` : ""}</div><h3>${escapeHtml(a.title)}</h3><p class="muted">${a.type === "PLACEMENT" ? "Seviyeni ölç, sana uygun öğrenme yolunu keşfet." : "Gelişimini sakin bir tempoda gör."}</p>${a.questionCount ? `<p class="assessment-meta">${a.questionCount} soru${a.attemptedCount ? ` · ${a.attemptedCount} cevaplandı` : ""}</p>` : ""}${a.hasResult ? `<p class="assessment-result-line">Sonuç: ${a.score == null ? "puan henüz yok" : Math.round(a.score * 100) + "%"}${a.resultLevelName ? " · " + escapeHtml(a.resultLevelName) : ""}</p>` : ""}<div class="learning-card-actions"><button type="button" class="btn ${a.hasResult ? "btn-ghost" : "btn-primary"}" data-assessment-student-action="${a.id}">${action}</button><button type="button" class="btn btn-ghost" data-assessment-student-detail="${a.id}">Detay</button></div></div></article>`;
          })
          .join("")
      : '<div class="empty-learning-state"><div aria-hidden="true">🧭</div><h3>Henüz uygun bir değerlendirme yok.</h3><p class="muted">Öğrenme yolun hazır olduğunda burada görünecek.</p></div>';
    tbody.innerHTML = "";
    $("assessment-page-info").textContent = "";
    $("assessment-prev-btn").disabled = true;
    $("assessment-next-btn").disabled = true;
    return;
  }
  if (assessmentData.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="7" class="muted" style="text-align:center;padding:24px">Değerlendirme bulunamadı.</td></tr>';
  } else {
    tbody.innerHTML = assessmentData
      .map(function (a) {
        return (
          "<tr>" +
          "<td>" +
          escapeHtml(a.title) +
          "</td>" +
          "<td>" +
          assessmentTypeBadge(a.type) +
          "</td>" +
          "<td>" +
          escapeHtml(a.levelName || "—") +
          "</td>" +
          "<td>" +
          assessmentStatusBadge(a.status) +
          "</td>" +
          '<td class="numeric">' +
          a.sessionCount +
          "</td>" +
          '<td class="numeric">' +
          a.resultCount +
          "</td>" +
          '<td class="text-right">' +
          '<button type="button" class="btn btn-ghost btn-sm" data-assessment-edit-id="' +
          a.id +
          '">Düzenle</button> ' +
          '<button type="button" class="btn btn-ghost btn-sm btn-danger" data-assessment-delete-id="' +
          a.id +
          '">Sil</button>' +
          "</td></tr>"
        );
      })
      .join("");
  }
  var totalPages = Math.max(1, Math.ceil(total / ASSESSMENT_PAGE_SIZE));
  var info = $("assessment-page-info");
  if (info)
    info.textContent = total + " değerlendirme · sayfa " + assessmentPage + "/" + totalPages;
  var prevBtn = $("assessment-prev-btn");
  var nextBtn = $("assessment-next-btn");
  if (prevBtn) prevBtn.disabled = assessmentPage <= 1;
  if (nextBtn) nextBtn.disabled = assessmentPage >= totalPages;
}

function setAssessmentFormLoading(isLoading) {
  setAsyncButtonState($("assessment-form-submit"), isLoading, "Kaydediliyor…");
}

function closeAssessmentForm() {
  var modal = $("assessment-form-modal");
  if (modal) modal.classList.add("hidden");
}

async function populateAssessmentFormDropdowns() {
  var templateSel = $("assessment-form-template");
  if (!templateSel) return;
  templateSel.innerHTML = '<option value="">Yükleniyor…</option>';
  var hdrs = authHeaders(getStoredTokens().accessToken, getStoredTokens().tenantId);
  try {
    var templateRes = await fetch("/admin/templates?page=1&pageSize=100&status=PUBLISHED", {
      headers: hdrs,
    }).then(function (r) {
      return parseResponse(r);
    });
    templateSel.innerHTML = templateRes.items.length
      ? '<option value="">Şablon seçin…</option>' +
        templateRes.items
          .map(function (t) {
            return '<option value="' + t.id + '">' + escapeHtml(t.title) + "</option>";
          })
          .join("")
      : '<option value="">Yayınlanmış şablon bulunamadı</option>';
  } catch (_e) {
    void _e;
    templateSel.innerHTML = '<option value="">Şablonlar yüklenemedi</option>';
  }
}

async function openAssessmentForm(mode, a) {
  assessmentFormMode = mode;
  assessmentEditingId = (a && a.id) || null;
  var titleEl = $("assessment-form-title");
  if (titleEl)
    titleEl.textContent = mode === "create" ? "Yeni Değerlendirme" : "Değerlendirmeyi düzenle";
  var errorEl = $("assessment-form-error");
  if (errorEl) errorEl.classList.add("hidden");
  var titleInput = $("assessment-form-title-input");
  var typeSelect = $("assessment-form-type");
  var templateSelect = $("assessment-form-template");
  if (mode === "edit" && a) {
    if (titleInput) titleInput.value = a.title || "";
    if (typeSelect) typeSelect.value = a.type || "PLACEMENT";
    var config = a.config || {};
    if (templateSelect) templateSelect.value = config.templateId || "";
  } else {
    if (titleInput) titleInput.value = "";
    if (typeSelect) typeSelect.value = "PLACEMENT";
    if (templateSelect) templateSelect.value = "";
  }
  await populateAssessmentFormDropdowns();
  if (mode === "edit" && a) {
    var config2 = a.config || {};
    if (templateSelect) templateSelect.value = config2.templateId || "";
  }
  var modal = $("assessment-form-modal");
  if (modal) modal.classList.remove("hidden");
}

async function handleAssessmentFormSubmit(e) {
  e.preventDefault();
  hideAssessmentFormError();
  setAssessmentFormLoading(true);
  var titleInput = $("assessment-form-title-input");
  var typeSelect = $("assessment-form-type");
  var templateSelect = $("assessment-form-template");
  var payload = {
    title: titleInput ? titleInput.value.trim() : "",
    type: typeSelect ? typeSelect.value : "PLACEMENT",
    config: { templateId: templateSelect ? templateSelect.value : "" },
  };
  try {
    if (assessmentFormMode === "edit" && assessmentEditingId) {
      await assessmentApi("/" + assessmentEditingId, {
        method: "PUT",
        body: JSON.stringify({ title: payload.title, type: payload.type }),
      });
    } else {
      await assessmentApi("", { method: "POST", body: JSON.stringify(payload) });
    }
    closeAssessmentForm();
    await loadAssessments();
  } catch (err) {
    showAssessmentFormError(err.message || "İşlem başarısız.");
  } finally {
    setAssessmentFormLoading(false);
  }
}

function showAssessmentFormError(msg) {
  var el = $("assessment-form-error");
  if (el) {
    el.textContent = msg;
    el.classList.remove("hidden");
  }
}
function hideAssessmentFormError() {
  var el = $("assessment-form-error");
  if (el) el.classList.add("hidden");
}

async function handleAssessmentDelete(id) {
  if (!confirm("Bu değerlendirmeyi silmek istediğinize emin misiniz?")) return;
  try {
    await assessmentApi("/" + id, { method: "DELETE" });
    await loadAssessments();
  } catch (err) {
    showAssessmentError(err.message || "Silme başarısız.");
  }
}

function setupAssessmentEvents() {
  var createBtn = $("assessment-create-btn");
  if (createBtn)
    createBtn.addEventListener("click", function () {
      openAssessmentForm("create");
    });

  var form = $("assessment-form");
  if (form) form.addEventListener("submit", handleAssessmentFormSubmit);

  var closeBtn = $("assessment-form-close");
  if (closeBtn) closeBtn.addEventListener("click", closeAssessmentForm);

  var cancelBtn = $("assessment-form-cancel");
  if (cancelBtn) cancelBtn.addEventListener("click", closeAssessmentForm);

  var searchInput = $("assessment-search");
  if (searchInput)
    searchInput.addEventListener("input", function () {
      assessmentPage = 1;
      void loadAssessments();
    });

  var typeFilter = $("assessment-type-filter");
  if (typeFilter)
    typeFilter.addEventListener("change", function () {
      assessmentPage = 1;
      void loadAssessments();
    });

  var statusFilter = $("assessment-status-filter");
  if (statusFilter)
    statusFilter.addEventListener("change", function () {
      assessmentPage = 1;
      void loadAssessments();
    });

  var prevBtn = $("assessment-prev-btn");
  if (prevBtn)
    prevBtn.addEventListener("click", function () {
      if (assessmentPage > 1) {
        assessmentPage--;
        void loadAssessments();
      }
    });

  var nextBtn = $("assessment-next-btn");
  if (nextBtn)
    nextBtn.addEventListener("click", function () {
      assessmentPage++;
      void loadAssessments();
    });

  var listBody = $("assessment-list-body");
  if (listBody)
    listBody.addEventListener("click", function (e) {
      var target = e.target;
      var editId = target.getAttribute && target.getAttribute("data-assessment-edit-id");
      var deleteId = target.getAttribute && target.getAttribute("data-assessment-delete-id");
      if (editId) {
        var item = assessmentData.find(function (a) {
          return a.id === editId;
        });
        if (item) openAssessmentForm("edit", item);
      } else if (deleteId) {
        void handleAssessmentDelete(deleteId);
      }
    });
  var studentCards = $("student-assessment-cards");
  if (studentCards)
    studentCards.addEventListener("click", function (e) {
      var target = e.target.closest(
        "[data-assessment-student-action], [data-assessment-student-detail]",
      );
      if (!target) return;
      var id = target.dataset.assessmentStudentAction || target.dataset.assessmentStudentDetail;
      var item = assessmentData.find(function (a) {
        return a.id === id;
      });
      if (!item) return;
      if (target.dataset.assessmentStudentDetail) return void openStudentAssessmentDetail(id);
      if (item.hasResult) return void openStudentAssessmentDetail(id);
      void startStudentAssessment(id);
    });
  $("assessment-detail-close")?.addEventListener("click", function () {
    $("assessment-detail-modal").classList.add("hidden");
  });
  $("assessment-detail-start")?.addEventListener("click", function () {
    var id = $("assessment-detail-start").dataset.assessmentId;
    if (id) {
      $("assessment-detail-modal").classList.add("hidden");
      void startStudentAssessment(id);
    }
  });
}

async function openStudentAssessmentDetail(id) {
  var modal = $("assessment-detail-modal");
  var body = $("assessment-detail-body");
  modal.classList.remove("hidden");
  body.innerHTML = '<p class="muted">Yükleniyor…</p>';
  try {
    var item = await parseResponse(await studentAssessmentApi("/" + encodeURIComponent(id)));
    var typeCopy =
      { PLACEMENT: "Seviye Belirleme", DIAGNOSTIC: "Tanılama", BENCHMARK: "Gelişim Ölçümü" }[
        item.type
      ] || "Değerlendirme";
    $("assessment-detail-title").textContent = item.title;
    body.innerHTML = `<div class="assessment-detail-hero"><span class="learning-card-icon assessment-icon" aria-hidden="true">${item.type === "PLACEMENT" ? "🧭" : "📊"}</span><div><p class="insight-eyebrow">${typeCopy}</p><h4>${escapeHtml(item.title)}</h4><p class="muted">${item.type === "PLACEMENT" ? "Seviyemi Ölç: sonuçların öğrenme yolunu kişiselleştirmeye yardımcı olur." : "Kendini ölç ve gelişimini takip et."}</p></div></div><dl class="info-grid"><div class="info-item"><dt>Soru sayısı</dt><dd>${item.questionCount || "—"}</dd></div><div class="info-item"><dt>Seviye</dt><dd>${escapeHtml(item.levelName || "Belirlenmedi")}</dd></div><div class="info-item"><dt>Durum</dt><dd>${item.hasInProgressSession ? "Devam ediyor" : item.hasResult ? "Tamamlandı" : "Hazır"}</dd></div>${item.hasResult ? `<div class="info-item"><dt>Sonuç</dt><dd>${item.score == null ? "Puan henüz hesaplanmadı" : Math.round(item.score * 100) + "%"}${item.resultLevelName ? " · " + escapeHtml(item.resultLevelName) : ""}</dd></div>` : ""}</dl>`;
    var btn = $("assessment-detail-start");
    btn.dataset.assessmentId = item.id;
    btn.textContent = item.hasInProgressSession
      ? "Devam Et"
      : item.hasResult
        ? "Sonucu Gör"
        : "Başla";
    btn.classList.toggle("hidden", item.hasResult && !item.hasInProgressSession);
  } catch (err) {
    body.innerHTML = `<p class="error">${escapeHtml(err.message || "Değerlendirme yüklenemedi.")}</p>`;
  }
}
async function startStudentAssessment(id) {
  try {
    var data = await parseResponse(
      await studentAssessmentApi("/" + encodeURIComponent(id) + "/start", {
        method: "POST",
        body: JSON.stringify({}),
      }),
    );
    exerciseRequestedSessionId = data.sessionId;
    navigate("exercise");
  } catch (err) {
    showAssessmentError(err.message || "Değerlendirme başlatılamadı.");
  }
}
