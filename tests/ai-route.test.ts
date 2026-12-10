import "./env.js";

import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "../src/lib/db.js";
import {
  authHeaders,
  createTestApp,
  resetDatabase,
  signUp,
} from "./helpers.js";

// Só cobre o que não depende do provedor de IA (sem chamada de rede ao modelo).
describe("POST /ai (controle de acesso e validação)", () => {
  let app: FastifyInstance;
  let cookie: string;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase();
    cookie = await signUp({ app, email: "ai@example.com" });
  });

  afterAll(async () => {
    await resetDatabase();
    await app.close();
    await prisma.$disconnect();
  });

  it("responde 401 sem sessão", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/ai",
      payload: { messages: [] },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: "Unauthorized",
      code: "UNAUTHORIZED",
    });
  });

  it("responde 400 INVALID_MESSAGES quando as mensagens não seguem o formato UIMessage", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/ai",
      headers: authHeaders(cookie),
      payload: { messages: [{ formato: "invalido" }] },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: "Invalid messages",
      code: "INVALID_MESSAGES",
    });
  });

  it("responde 400 quando o corpo não tem o campo messages", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/ai",
      headers: authHeaders(cookie),
      payload: {},
    });

    expect(response.statusCode).toBe(400);
  });
});
