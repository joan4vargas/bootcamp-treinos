import "./env.js";

import dayjs from "dayjs";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { getWeekDay } from "../src/lib/dates.js";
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

const validTrainData = {
  weightInGrams: 70000,
  heightInCentimeters: 175,
  age: 30,
  bodyFatPercentage: 15,
};

describe("home, /me e /stats (integração)", () => {
  let app: FastifyInstance;
  let cookie: string;

  const get = (url: string, withCookie = true) =>
    app.inject({
      method: "GET",
      url,
      ...(withCookie ? { headers: authHeaders(cookie) } : {}),
    });

  const putMe = (payload: Record<string, unknown>) =>
    app.inject({
      method: "PUT",
      url: "/me",
      headers: authHeaders(cookie),
      payload,
    });

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase();
    cookie = await signUp({ app, email: "home@example.com" });
  });

  afterAll(async () => {
    await resetDatabase();
    await app.close();
    await prisma.$disconnect();
  });

  describe("GET /home/:date", () => {
    it("responde 401 sem sessão", async () => {
      const response = await get("/home/2026-11-23", false);

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        error: "Unauthorized",
        code: "UNAUTHORIZED",
      });
    });

    it("rejeita datas inexistentes ou em formato errado (400)", async () => {
      for (const date of ["2026-02-30", "2026-13-01", "26-11-2026"]) {
        const response = await get(`/home/${date}`);
        expect(response.statusCode, date).toBe(400);
      }
    });

    it("aceita 29/02 em ano bissexto (fronteira válida)", async () => {
      const response = await get("/home/2028-02-29");
      expect(response.statusCode).toBe(200);
    });

    it("sem plano ativo responde 200 com 7 dias e sequência 0 (regressão do 404)", async () => {
      const response = await get("/home/2026-11-25");
      const body = response.json();

      expect(response.statusCode).toBe(200);
      expect(body.activeWorkoutPlanId).toBeUndefined();
      expect(body.todayWorkoutDay).toBeUndefined();
      expect(body.workoutStreak).toBe(0);
      expect(Object.keys(body.consistencyByDay)).toHaveLength(7);
    });

    it("com plano ativo devolve o treino do dia da semana consultado", async () => {
      await createPlan({ app, cookie });

      // 2026-11-23 é segunda-feira; defaultPlanPayload tem "Treino A" na segunda.
      const monday = await get("/home/2026-11-23");
      expect(monday.json().todayWorkoutDay).toMatchObject({
        name: "Treino A",
        weekDay: "MONDAY",
        exercisesCount: 1,
        estimatedDurationInSeconds: 400,
      });

      const tuesday = await get("/home/2026-11-24");
      expect(tuesday.json().todayWorkoutDay).toBeUndefined();
    });

    it("sessão concluída hoje pinta o dia e gera sequência 1", async () => {
      const today = dayjs();
      const plan = await createPlan({
        app,
        cookie,
        payload: {
          ...defaultPlanPayload,
          workoutDays: [
            {
              ...defaultPlanPayload.workoutDays[0]!,
              weekDay: getWeekDay(today),
            },
          ],
        },
      });
      const day = firstWorkoutDay(plan);

      const started = await app.inject({
        method: "POST",
        url: `/workout-plans/${plan.id}/days/${day.id}/sessions`,
        headers: authHeaders(cookie),
      });
      await app.inject({
        method: "PATCH",
        url: `/workout-plans/${plan.id}/days/${day.id}/sessions/${started.json().id}`,
        headers: authHeaders(cookie),
        payload: { completedAt: new Date().toISOString() },
      });

      const response = await get(`/home/${today.format("YYYY-MM-DD")}`);
      const body = response.json();

      expect(body.consistencyByDay[today.format("YYYY-MM-DD")]).toEqual({
        workoutDayCompleted: true,
        workoutDayStarted: true,
      });
      expect(body.workoutStreak).toBe(1);
    });
  });

  describe("GET/PUT /me (análise de valor limite)", () => {
    it("exige autenticação (401)", async () => {
      expect((await get("/me", false)).statusCode).toBe(401);
      const put = await app.inject({
        method: "PUT",
        url: "/me",
        payload: validTrainData,
      });
      expect(put.statusCode).toBe(401);
    });

    it("antes do cadastro devolve null e depois devolve os dados salvos", async () => {
      const before = await get("/me");
      expect(before.statusCode).toBe(200);
      expect(JSON.parse(before.body || "null")).toBeNull();

      expect((await putMe(validTrainData)).statusCode).toBe(200);

      const after = await get("/me");
      expect(after.json()).toMatchObject(validTrainData);
    });

    it("bodyFatPercentage: 0 e 100 passam; -1, 101 e 50.5 falham", async () => {
      expect(
        (await putMe({ ...validTrainData, bodyFatPercentage: 0 })).statusCode,
      ).toBe(200);
      expect(
        (await putMe({ ...validTrainData, bodyFatPercentage: 100 })).statusCode,
      ).toBe(200);
      for (const invalid of [-1, 101, 50.5]) {
        const response = await putMe({
          ...validTrainData,
          bodyFatPercentage: invalid,
        });
        expect(response.statusCode, String(invalid)).toBe(400);
      }
    });

    it("weightInGrams: 1 passa; 0 e -1 falham (z.number().positive())", async () => {
      expect(
        (await putMe({ ...validTrainData, weightInGrams: 1 })).statusCode,
      ).toBe(200);
      for (const invalid of [0, -1]) {
        const response = await putMe({
          ...validTrainData,
          weightInGrams: invalid,
        });
        expect(response.statusCode, String(invalid)).toBe(400);
      }
    });
  });

  describe("GET /stats", () => {
    it("exige autenticação (401)", async () => {
      expect(
        (await get("/stats?from=2026-11-01&to=2026-11-30", false)).statusCode,
      ).toBe(401);
    });

    it("rejeita período com data inválida (400)", async () => {
      expect(
        (await get("/stats?from=2026-02-30&to=2026-11-30")).statusCode,
      ).toBe(400);
    });

    it("sem sessões: taxa de conclusão 0 (sem divisão por zero) e 30 dias no mapa", async () => {
      const response = await get("/stats?from=2026-11-01&to=2026-11-30");
      const body = response.json();

      expect(response.statusCode).toBe(200);
      expect(body.conclusionRate).toBe(0);
      expect(body.completedWorkoutsCount).toBe(0);
      expect(body.totalTimeInSeconds).toBe(0);
      expect(Object.keys(body.consistencyByDay)).toHaveLength(30);
    });
  });
});
