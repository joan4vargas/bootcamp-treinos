import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  NotFoundError,
  RestDayError,
  SessionAlreadyStartedError,
  WorkoutPlanNotActiveError,
} from "../../src/errors/index.js";
import { prisma } from "../../src/lib/db.js";
import { StartWorkoutSession } from "../../src/usecases/StartWorkoutSession.js";

vi.mock("../../src/lib/db.js", () => ({
  prisma: {
    workoutDay: { findFirst: vi.fn() },
    workoutSession: { findFirst: vi.fn(), create: vi.fn() },
  },
}));

const dto = {
  userId: "user-1",
  workoutPlanId: "plan-1",
  workoutDayId: "day-1",
};

const mockDay = (overrides: { isRest?: boolean; isActive?: boolean } = {}) =>
  vi.mocked(prisma.workoutDay.findFirst).mockResolvedValue({
    id: "day-1",
    isRest: overrides.isRest ?? false,
    workoutPlan: { isActive: overrides.isActive ?? true },
  } as never);

// CFG de execute(): 4 predicados (!workoutDay, !isActive, isRest, sessionThisWeek)
// N = 12 nós, E = 15 arestas -> V(G) = E - N + 2 = 5 = P + 1 = nº de regiões.
// Um teste por caminho independente (5 caminhos).
describe("StartWorkoutSession (caixa-branca: caminhos do CFG)", () => {
  let useCase: StartWorkoutSession;

  beforeEach(() => {
    vi.clearAllMocks();
    useCase = new StartWorkoutSession();
  });

  it("caminho 1: dia inexistente ou de outro usuário -> NotFoundError", async () => {
    vi.mocked(prisma.workoutDay.findFirst).mockResolvedValue(null);

    await expect(useCase.execute(dto)).rejects.toBeInstanceOf(NotFoundError);
    expect(prisma.workoutSession.create).not.toHaveBeenCalled();
  });

  it("caminho 2: plano inativo -> WorkoutPlanNotActiveError", async () => {
    mockDay({ isActive: false });

    await expect(useCase.execute(dto)).rejects.toBeInstanceOf(
      WorkoutPlanNotActiveError,
    );
    expect(prisma.workoutSession.create).not.toHaveBeenCalled();
  });

  it("caminho 3: dia de descanso -> RestDayError", async () => {
    mockDay({ isRest: true });

    await expect(useCase.execute(dto)).rejects.toBeInstanceOf(RestDayError);
    expect(prisma.workoutSession.findFirst).not.toHaveBeenCalled();
  });

  it("caminho 4: já existe sessão na semana -> SessionAlreadyStartedError", async () => {
    mockDay();
    vi.mocked(prisma.workoutSession.findFirst).mockResolvedValue({
      id: "existing",
    } as never);

    await expect(useCase.execute(dto)).rejects.toBeInstanceOf(
      SessionAlreadyStartedError,
    );
    expect(prisma.workoutSession.create).not.toHaveBeenCalled();
  });

  it("caminho 5 (feliz): cria a sessão e devolve o DTO com completedAt nulo", async () => {
    mockDay();
    vi.mocked(prisma.workoutSession.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.workoutSession.create).mockResolvedValue({
      id: "session-1",
      workoutDayId: "day-1",
      startedAt: new Date("2026-11-25T12:00:00.000Z"),
      completedAt: null,
    } as never);

    const result = await useCase.execute(dto);

    expect(result).toEqual({
      id: "session-1",
      workoutDayId: "day-1",
      startedAt: "2026-11-25T12:00:00.000Z",
      completedAt: null,
    });
    expect(prisma.workoutSession.create).toHaveBeenCalledTimes(1);
  });

  it("a busca do dia filtra pelo dono do plano (não vaza recurso de outro usuário)", async () => {
    vi.mocked(prisma.workoutDay.findFirst).mockResolvedValue(null);

    await expect(useCase.execute(dto)).rejects.toBeInstanceOf(NotFoundError);

    expect(prisma.workoutDay.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "day-1",
          workoutPlanId: "plan-1",
          workoutPlan: { userId: "user-1" },
        },
      }),
    );
  });

  it("precedência: plano inativo é avaliado antes de dia de descanso", async () => {
    mockDay({ isActive: false, isRest: true });

    await expect(useCase.execute(dto)).rejects.toBeInstanceOf(
      WorkoutPlanNotActiveError,
    );
  });
});
