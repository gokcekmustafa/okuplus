import type { FastifyInstance, FastifyRequest } from "fastify";
import { ok } from "../../lib/response.js";
import { validationError } from "../../lib/errors.js";
import type { AuthProvider } from "../auth/index.js";
import { requireAuth } from "../../middleware/authenticate.js";
import { z } from "zod/v3";
import {
  listStudentProgress,
  getStudentSkillProgress,
  listStudentQuestionHistory,
} from "./student-service.js";

const questionHistoryQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
  skillCode: z.string().trim().min(1).max(80).optional(),
  source: z.enum(["LEARNING_PATH", "TRAINING", "ASSESSMENT", "ASSIGNMENT", "PRACTICE"]).optional(),
  result: z.enum(["CORRECT", "INCORRECT", "UNSCORED"]).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

function readParamId(request: FastifyRequest, label: string, key = "id"): string {
  const id = (request.params as Record<string, string | undefined>)[key];
  if (!id || id.trim().length === 0) throw validationError(`${label} kimliği gerekli`);
  return id;
}

/**
 * Öğrenci ilerleme uçları (authenticated student).
 *
 *  GET    /student/progress              — öğrencinin tüm beceri ilerlemesi
 *  GET    /student/progress/:skillId     — belirli bir beceri ilerlemesi
 */
export async function progressStudentRoutes(
  app: FastifyInstance,
  opts: { authProvider: AuthProvider },
): Promise<void> {
  const { authProvider } = opts;
  const requireStudentAuth = [requireAuth(authProvider)];

  app.get("/student/progress", { preHandler: requireStudentAuth }, async (request) => {
    const actor = {
      userId: request.authUser!.id,
      tenantId: request.tenantContext?.tenantId ?? null,
      platformRole: request.authUser!.platformRole ?? null,
    };
    return ok(await listStudentProgress(actor));
  });

  app.get("/student/progress/questions", { preHandler: requireStudentAuth }, async (request) => {
    const query = questionHistoryQuery.parse(request.query);
    if (query.from && query.to && query.from > query.to) {
      throw validationError("Tarih aralığı geçersiz");
    }
    const actor = {
      userId: request.authUser!.id,
      tenantId: request.tenantContext?.tenantId ?? null,
      platformRole: request.authUser!.platformRole ?? null,
    };
    return ok(await listStudentQuestionHistory(actor, query));
  });

  app.get("/student/progress/:skillId", { preHandler: requireStudentAuth }, async (request) => {
    const actor = {
      userId: request.authUser!.id,
      tenantId: request.tenantContext?.tenantId ?? null,
      platformRole: request.authUser!.platformRole ?? null,
    };
    const result = await getStudentSkillProgress(readParamId(request, "Beceri", "skillId"), actor);
    if (!result) return ok(null);
    return ok(result);
  });
}
