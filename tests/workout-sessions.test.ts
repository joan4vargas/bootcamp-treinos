import "./env.js";

import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "../src/lib/db.js";
import {
  authHeaders,
  createPlan,
  createTestApp,
  defaultPlanPayload,
  firstWorkoutDay,
  resetDatabase,
  signUp,
} from "./helpers.js";

const randomUuid = "00000000-0000-4000-8000-000000000000";

describe("workout sessions (integração)", () => {
  let app: FastifyInstance;
  let cookie: string;

  const startSession = (
    planId: string,
    dayId: string,
    sessionCookie = cookie,
  ) =>
    app.inject({
      method: "POST",
      url: `/workout-plans/${planId}/days/${dayId}/sessions`,
      headers: authHeaders(sessionCookie),
    });

  const completeSession = (
    planId: string,
    dayId: string,
    sessionId: string,
    payload: unknown,
  ) =>
    app.inject({
      method: "PATCH",
      url: `/workout-plans/${planId}/days/${dayId}/sessions/${sessionId}`,
      headers: authHeaders(cookie),
      payload: payload as Record<string, unknown>,
    });

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase();
    cookie = await signUp({ app, email: "sessions@example.com" });
  });

  afterAll(async () => {
    await resetDatabase();
    await app.close();
    await prisma.$disconnect();
  });

  it("exige autenticação para iniciar e concluir sessão (401)", async () => {
    const start = await app.inject({
      method: "POST",
      url: `/workout-plans/${randomUuid}/days/${randomUuid}/sessions`,
    });
    const finish = await app.inject({
      method: "PATCH",
      url: `/workout-plans/${randomUuid}/days/${randomUuid}/sessions/${randomUuid}`,
      payload: { completedAt: new Date().toISOString() },
    });

    expect(start.statusCode).toBe(401);
    expect(start.json()).toEqual({
      error: "Unauthorized",
      code: "UNAUTHORIZED",
    });
    expect(finish.statusCode).toBe(401);
  });

  it("percorre o ciclo iniciar -> concluir e bloqueia as transições ilegais", async () => {
    const plan = await createPlan({ app, cookie });
    const day = firstWorkoutDay(plan);

    const started = await startSession(plan.id, day.id);
    expect(started.statusCode).toBe(201);
    expect(started.json()).toMatchObject({
      workoutDayId: day.id,
      completedAt: null,
    });

    const repeated = await startSession(plan.id, day.id);
    expect(repeated.statusCode).toBe(409);
    expect(repeated.json().code).toBe("SESSION_ALREADY_STARTED");

    const sessionId = started.json().id as string;
    const completedAt = new Date().toISOString();

    const completed = await completeSession(plan.id, day.id, sessionId, {
      completedAt,
    });
    expect(completed.statusCode).toBe(200);
    expect(completed.json().completedAt).toBe(completedAt);

    const completedAgain = await completeSession(plan.id, day.id, sessionId, {
      completedAt,
    });
    expect(completedAgain.statusCode).toBe(409);
    expect(completedAgain.json().code).toBe("SESSION_ALREADY_COMPLETED");
  });

  it("não inicia sessão em dia de descanso (409 REST_DAY)", async () => {
    const plan = await createPlan({
      app,
      cookie,
      payload: {
        ...defaultPlanPayload,
        workoutDays: [
          { name: "Descanso", weekDay: "TUESDAY", isRest: true, exercises: [] },
        ],
      },
    });

    const response = await startSession(plan.id, firstWorkoutDay(plan).id);

    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("REST_DAY");
  });

  it("não inicia sessão em plano inativo (409 WORKOUT_PLAN_NOT_ACTIVE)", async () => {
    const plan = await createPlan({
      app,
      cookie,
      payload: { ...defaultPlanPayload, isActive: false },
    });

    const response = await startSession(plan.id, firstWorkoutDay(plan).id);

    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("WORKOUT_PLAN_NOT_ACTIVE");
  });

  it("não revela o plano de outro usuário (404 NOT_FOUND_ERROR)", async () => {
    const plan = await createPlan({ app, cookie });
    const otherCookie = await signUp({ app, email: "other@example.com" });

    const response = await startSession(
      plan.id,
      firstWorkoutDay(plan).id,
      otherCookie,
    );

    expect(response.statusCode).toBe(404);
    expect(response.json().code).toBe("NOT_FOUND_ERROR");
  });

  it("valida parâmetros e corpo (400)", async () => {
    const plan = await createPlan({ app, cookie });
    const day = firstWorkoutDay(plan);

    const badParams = await startSession("nao-e-uuid", day.id);
    expect(badParams.statusCode).toBe(400);

    const started = await startSession(plan.id, day.id);
    const sessionId = started.json().id as string;

    const badBody = await completeSession(plan.id, day.id, sessionId, {
      completedAt: "ontem",
    });
    expect(badBody.statusCode).toBe(400);

    // z.iso.datetime() só aceita UTC (sufixo Z): offset -03:00 é rejeitado.
    const offsetBody = await completeSession(plan.id, day.id, sessionId, {
      completedAt: "2026-12-09T10:00:00-03:00",
    });
    expect(offsetBody.statusCode).toBe(400);
  });
});
