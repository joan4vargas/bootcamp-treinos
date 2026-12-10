import dayjs from "dayjs";
import { describe, expect, it } from "vitest";

import {
  getEndOfWeek,
  getStartOfWeek,
  getWeekDay,
  listDatesBetween,
  toDateKey,
} from "../../src/lib/dates.js";
import {
  buildConsistencyByDay,
  calculateWorkoutStreak,
} from "../../src/lib/workout-consistency.js";
import { estimateWorkoutDayDurationInSeconds } from "../../src/lib/workout-mappers.js";

// Datas em horário local, para o teste não depender do fuso da máquina.
const day = (isoDate: string, time = "12:00:00") => dayjs(`${isoDate}T${time}`);

const session = (isoDate: string, completed: boolean) => ({
  startedAt: day(isoDate).toDate(),
  completedAt: completed ? day(isoDate, "13:00:00").toDate() : null,
});

describe("dates: semana de segunda a domingo (fronteiras)", () => {
  it("quarta-feira pertence à semana que começa na segunda 2026-11-23", () => {
    expect(toDateKey(getStartOfWeek(day("2026-11-25")))).toBe("2026-11-23");
    expect(toDateKey(getEndOfWeek(day("2026-11-25")))).toBe("2026-11-29");
  });

  it("segunda-feira é o primeiro dia da própria semana", () => {
    expect(toDateKey(getStartOfWeek(day("2026-11-23")))).toBe("2026-11-23");
  });

  it("domingo é o último dia da semana (e não o primeiro da seguinte)", () => {
    expect(toDateKey(getStartOfWeek(day("2026-11-29")))).toBe("2026-11-23");
    expect(getEndOfWeek(day("2026-11-29")).format("HH:mm:ss")).toBe("23:59:59");
  });

  it("mapeia a data para o WeekDay do enum do Prisma", () => {
    expect(getWeekDay(day("2026-11-23"))).toBe("MONDAY");
    expect(getWeekDay(day("2026-11-29"))).toBe("SUNDAY");
  });

  it("listDatesBetween inclui as duas pontas", () => {
    const dates = listDatesBetween(day("2026-11-23"), day("2026-11-29"));
    expect(dates).toHaveLength(7);
  });
});

describe("buildConsistencyByDay", () => {
  const from = getStartOfWeek(day("2026-11-25"));
  const to = getEndOfWeek(day("2026-11-25"));

  it("devolve sempre 7 entradas, todas falsas sem sessões", () => {
    const result = buildConsistencyByDay([], from, to);

    expect(Object.keys(result)).toHaveLength(7);
    expect(Object.values(result).every((d) => !d.workoutDayStarted)).toBe(true);
    expect(Object.values(result).every((d) => !d.workoutDayCompleted)).toBe(
      true,
    );
  });

  it("sessão iniciada e não concluída marca só 'started'", () => {
    const result = buildConsistencyByDay(
      [session("2026-11-24", false)],
      from,
      to,
    );

    expect(result["2026-11-24"]).toEqual({
      workoutDayStarted: true,
      workoutDayCompleted: false,
    });
  });

  it("sessão concluída marca 'started' e 'completed'", () => {
    const result = buildConsistencyByDay(
      [session("2026-11-24", true)],
      from,
      to,
    );

    expect(result["2026-11-24"]).toEqual({
      workoutDayStarted: true,
      workoutDayCompleted: true,
    });
    expect(result["2026-11-25"]).toEqual({
      workoutDayStarted: false,
      workoutDayCompleted: false,
    });
  });
});

describe("calculateWorkoutStreak (sequência)", () => {
  const today = day("2026-11-25"); // quarta-feira

  it("sem nenhuma sessão concluída a sequência é 0", () => {
    expect(calculateWorkoutStreak([], [], today)).toBe(0);
  });

  it("dias de descanso sozinhos não criam sequência", () => {
    expect(calculateWorkoutStreak([], ["TUESDAY", "WEDNESDAY"], today)).toBe(0);
  });

  it("treino concluído hoje conta 1", () => {
    expect(
      calculateWorkoutStreak([session("2026-11-25", true)], [], today),
    ).toBe(1);
  });

  it("hoje ainda sem treino não quebra a sequência de ontem", () => {
    expect(
      calculateWorkoutStreak([session("2026-11-24", true)], [], today),
    ).toBe(1);
  });

  it("três dias seguidos concluídos somam 3", () => {
    const sessions = [
      session("2026-11-23", true),
      session("2026-11-24", true),
      session("2026-11-25", true),
    ];

    expect(calculateWorkoutStreak(sessions, [], today)).toBe(3);
  });

  it("um dia sem treino (que não é descanso) interrompe a sequência", () => {
    const sessions = [session("2026-11-23", true), session("2026-11-25", true)];

    // terça (24) não foi treinada nem é descanso: só conta a quarta.
    expect(calculateWorkoutStreak(sessions, [], today)).toBe(1);
  });

  it("dia de descanso do plano mantém a sequência", () => {
    const sessions = [session("2026-11-23", true), session("2026-11-25", true)];

    expect(calculateWorkoutStreak(sessions, ["TUESDAY"], today)).toBe(3);
  });

  it("sessão apenas iniciada (sem concluir) não conta", () => {
    expect(
      calculateWorkoutStreak([session("2026-11-25", false)], [], today),
    ).toBe(0);
  });
});

describe("estimateWorkoutDayDurationInSeconds", () => {
  it("aplica séries x (reps x 4s + descanso)", () => {
    expect(
      estimateWorkoutDayDurationInSeconds([
        { sets: 4, reps: 10, restTimeInSeconds: 60 },
      ]),
    ).toBe(400);
  });

  it("soma vários exercícios", () => {
    expect(
      estimateWorkoutDayDurationInSeconds([
        { sets: 4, reps: 10, restTimeInSeconds: 60 },
        { sets: 3, reps: 12, restTimeInSeconds: 30 },
      ]),
    ).toBe(400 + 3 * (12 * 4 + 30));
  });

  it("dia sem exercícios dura 0", () => {
    expect(estimateWorkoutDayDurationInSeconds([])).toBe(0);
  });
});
