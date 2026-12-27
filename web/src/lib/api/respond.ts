import { NextResponse } from "next/server";
import type { z } from "zod";

export type ApiErrorCode =
  | "validation_failed"
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "not_configured"
  | "internal";

const statusFor: Record<ApiErrorCode, number> = {
  validation_failed: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  not_configured: 503,
  internal: 500,
};

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly issues?: unknown,
  ) {
    super(message);
  }
}

export function ok<T>(data: T, meta?: Record<string, unknown>, init?: ResponseInit) {
  return NextResponse.json(meta ? { data, meta } : { data }, init);
}

export function fail(code: ApiErrorCode, message: string, issues?: unknown) {
  return NextResponse.json(
    { error: issues === undefined ? { code, message } : { code, message, issues } },
    { status: statusFor[code], headers: { "Cache-Control": "no-store" } },
  );
}

export function validationError(error: z.ZodError) {
  return fail(
    "validation_failed",
    "The request is not valid.",
    error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  );
}

/** Maps Postgres errors raised by RLS, constraints and our triggers to API errors without leaking details. */
export function fromPostgresError(error: { code?: string; hint?: string | null }): ApiError {
  if (error.hint === "rate_limited") return new ApiError("rate_limited", "Too many requests. Try again later.");
  switch (error.code) {
    case "42501":
      return new ApiError("forbidden", "You do not have permission to do that.");
    case "23505":
      return new ApiError("conflict", "That already exists.");
    case "23514":
    case "22P02":
      return new ApiError("validation_failed", "The request is not valid.");
    case "23503":
      return new ApiError("not_found", "A referenced item does not exist.");
    default:
      return new ApiError("internal", "Something went wrong.");
  }
}

/** Wraps a route handler so thrown ApiErrors become JSON responses and anything else is a generic 500. */
export function handle<Args extends unknown[]>(fn: (...args: Args) => Promise<Response>) {
  return async (...args: Args): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (error) {
      if (error instanceof ApiError) return fail(error.code, error.message, error.issues);
      console.error("[api] unhandled error", error instanceof Error ? error.message : error);
      return fail("internal", "Something went wrong.");
    }
  };
}
