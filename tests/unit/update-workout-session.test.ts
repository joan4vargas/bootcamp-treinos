import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  NotFoundError,
  SessionAlreadyCompletedError,
} from "../../src/errors/index.js";
import { prisma } from "../../src/lib/db.js";
import { UpdateWorkoutSession } from "../../src/usecases/UpdateWorkoutSession.js";

vi.mock("../../src/lib/db.js", () => ({
  prisma: {
    workoutSession: { findFirst: vi.fn(), update: vi.fn() },
  },
}));

const dto = {
  userId: "user-1",
  workoutPlanId: "plan-1",
  workoutDayId: "day-1",
  sessionId: "session-1",
  completedAt: "2026-11-25T13:00:00.000Z",
};

// Transições do ciclo de vida da sessão: iniciada -> concluída (e só isso).
describe("UpdateWorkoutSession (FSM da sessão)", () => {
  let useCase: UpdateWorkoutSession;

  beforeEach(() => {
    vi.clearAllMocks();
    useCase = new UpdateWorkoutSession();
  });

  it("sessão inexistente ou de outro usuário -> NotFoundError", async () => {
    vi.mocked(prisma.workoutSession.findFirst).mockResolvedValue(null);

    await expect(useCase.execute(dto)).rejects.toBeInstanceOf(NotFoundError);
    expect(prisma.workoutSession.update).not.toHaveBeenCalled();
  });

  it("transição ilegal: concluir sessão já concluída -> SessionAlreadyCompletedError", async () => {
    vi.mocked(prisma.workoutSession.findFirst).mockResolvedValue({
      id: "session-1",
      completedAt: new Date("2026-11-25T12:30:00.000Z"),
    } as never);

    await expect(useCase.execute(dto)).rejects.toBeInstanceOf(
      SessionAlreadyCompletedError,
    );
    expect(prisma.workoutSession.update).not.toHaveBeenCalled();
  });

  it("transição legal: sessão iniciada passa a concluída com o completedAt informado", async () => {
    vi.mocked(prisma.workoutSession.findFirst).mockResolvedValue({
      id: "session-1",
      completedAt: null,
    } as never);
    vi.mocked(prisma.workoutSession.update).mockResolvedValue({
      id: "session-1",
      workoutDayId: "day-1",
      startedAt: new Date("2026-11-25T12:00:00.000Z"),
      completedAt: new Date(dto.completedAt),
    } as never);

    const result = await useCase.execute(dto);

    expect(result.completedAt).toBe("2026-11-25T13:00:00.000Z");
    expect(prisma.workoutSession.update).toHaveBeenCalledWith({
      where: { id: "session-1" },
      data: { completedAt: new Date(dto.completedAt) },
    });
  });
});
