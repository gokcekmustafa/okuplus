import { PrismaClient, Prisma } from "@prisma/client";
import {
  getCurrentRlsTransaction,
  getRequestRlsContext,
  runWithRlsTransaction,
  setTransactionRlsContext,
} from "./rls-context.js";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function addConnectionTimeouts(databaseUrl: string): string {
  const params = ["connect_timeout=10", "pool_timeout=10", "socket_timeout=30"];
  const missing = params.filter((param) => {
    const key = param.split("=", 1)[0];
    return !new RegExp(`(?:^|[?&])${key}=`, "u").test(databaseUrl);
  });
  if (missing.length === 0) return databaseUrl;
  return `${databaseUrl}${databaseUrl.includes("?") ? "&" : "?"}${missing.join("&")}`;
}

const configuredDatabaseUrl = process.env.DATABASE_URL;
const prismaOptions: Prisma.PrismaClientOptions = {
  transactionOptions: { maxWait: 10_000, timeout: 30_000 },
  ...(configuredDatabaseUrl
    ? { datasources: { db: { url: addConnectionTimeouts(configuredDatabaseUrl) } } }
    : {}),
};

const basePrisma = globalForPrisma.prisma ?? new PrismaClient(prismaOptions);

const modelDelegates = new Map(
  Prisma.dmmf.datamodel.models.map((model) => [
    `${model.name[0]!.toLowerCase()}${model.name.slice(1)}`,
    model.name,
  ]),
);
const queryOperations = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "create",
  "createMany",
  "createManyAndReturn",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "upsert",
  "delete",
  "deleteMany",
  "count",
  "aggregate",
  "groupBy",
]);
const rawOperations = new Set(["$queryRaw", "$queryRawUnsafe", "$executeRaw", "$executeRawUnsafe"]);

/**
 * Adds transaction-local RLS context to every runtime Prisma operation.
 * Explicit `withTenantContext` transactions remain authoritative; nested calls
 * through the exported client reuse the active transaction instead of opening
 * another connection. Without a verified request context, no GUC is invented.
 */
export function createRlsAwarePrismaClient<T extends PrismaClient>(client: T): T {
  const delegateCache = new Map<PropertyKey, unknown>();

  const withContext = async <R>(
    operation: (tx: Prisma.TransactionClient) => Promise<R>,
  ): Promise<R> => {
    const activeTransaction = getCurrentRlsTransaction();
    if (activeTransaction) return operation(activeTransaction);

    const context = getRequestRlsContext();
    if (!context) throw new Error("Database operation requires a verified RLS context");

    return client.$transaction(async (tx) => {
      await setTransactionRlsContext(tx, context);
      return runWithRlsTransaction(tx, () => operation(tx));
    });
  };

  return new Proxy(client, {
    get(target, property, receiver) {
      const transaction = getCurrentRlsTransaction();
      if (typeof property === "string" && modelDelegates.has(property)) {
        const txDelegate = transaction
          ? Reflect.get(transaction, property, transaction)
          : undefined;
        const baseDelegate = Reflect.get(target, property, target) as object;
        const delegate = txDelegate ?? baseDelegate;
        if (delegateCache.has(property) && !transaction) return delegateCache.get(property);
        const proxied = new Proxy(delegate, {
          get(delegateTarget, operation, delegateReceiver) {
            const value = Reflect.get(delegateTarget, operation, delegateReceiver);
            if (typeof operation !== "string" || !queryOperations.has(operation)) {
              return typeof value === "function" ? value.bind(delegateTarget) : value;
            }
            if (transaction) return value.bind(delegateTarget);
            return (...args: unknown[]) => {
              const activeTransaction = getCurrentRlsTransaction();
              if (activeTransaction) {
                const scopedDelegate = Reflect.get(
                  activeTransaction,
                  property,
                  activeTransaction,
                ) as object;
                const scopedOperation = Reflect.get(scopedDelegate, operation, scopedDelegate) as (
                  ...parameters: unknown[]
                ) => unknown;
                return Reflect.apply(scopedOperation, scopedDelegate, args);
              }
              if (!getRequestRlsContext()) return Reflect.apply(value, delegateTarget, args);
              return withContext(async (tx) => {
                const scopedDelegate = Reflect.get(tx, property, tx) as object;
                const scopedOperation = Reflect.get(scopedDelegate, operation, scopedDelegate) as (
                  ...parameters: unknown[]
                ) => Promise<unknown>;
                return Reflect.apply(scopedOperation, scopedDelegate, args) as Promise<unknown>;
              });
            };
          },
        });
        if (!transaction) delegateCache.set(property, proxied);
        return proxied;
      }

      const value = Reflect.get(target, property, receiver);
      if (property === "$transaction" && typeof value === "function") {
        return (arg: unknown, options?: unknown) => {
          const active = getCurrentRlsTransaction();
          if (active) {
            if (Array.isArray(arg)) {
              throw new Error("Batch transactions are unsupported inside an RLS transaction");
            }
            return (arg as (tx: Prisma.TransactionClient) => unknown)(active);
          }
          if (Array.isArray(arg)) {
            if (getRequestRlsContext()) {
              throw new Error("Batch transactions cannot carry a verified RLS context");
            }
            return Reflect.apply(value, target, [arg, options]);
          }
          return Reflect.apply(value, target, [
            async (tx: Prisma.TransactionClient) => {
              const context = getRequestRlsContext();
              if (context) await setTransactionRlsContext(tx, context);
              return runWithRlsTransaction(tx, () =>
                (arg as (tx: Prisma.TransactionClient) => unknown)(tx),
              );
            },
            options,
          ]);
        };
      }

      if (
        typeof property === "string" &&
        rawOperations.has(property) &&
        typeof value === "function"
      ) {
        if (transaction) return value.bind(transaction);
        return (...args: unknown[]) => {
          if (!getRequestRlsContext()) return Reflect.apply(value, target, args);
          return withContext(async (tx) => {
            const scopedRaw = Reflect.get(tx, property, tx) as (
              ...parameters: unknown[]
            ) => Promise<unknown>;
            return Reflect.apply(scopedRaw, tx, args);
          });
        };
      }

      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export const prisma = createRlsAwarePrismaClient(basePrisma);

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
