"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { requestJson, ReadRequestGate } from "@/lib/http/client-request";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { PlanWeek, StoredPlan } from "@/lib/training/weekly-plan";
export type PlanState = {
  recordedRuns?: import("@/lib/garmin/running-summary").RunningSummary["activities"];
  recordsUnavailable?: boolean;
  period: { start: string; end: string; today: string; timezone: string };
  plan: StoredPlan | null;
  races?: import("@/lib/training/goal").RaceGoal[];
  generating: boolean;
  generationError: string | null;
  inputsChanged: boolean;
};
import { addCalendarDays } from "@/lib/garmin/running-summary";
import { IMPORT_FINISHED_EVENT } from "@/lib/garmin/collection";
const EVENT = "traini:plan-changed";
async function request<T>(
  path: string,
  signal: AbortSignal,
  body?: unknown,
): Promise<T> {
  const {
    data: { session },
  } = await getSupabaseBrowserClient().auth.getSession();
  if (!session) throw new Error("관리자 로그인 상태를 확인해 주세요.");
  return requestJson<T>(`/api/training/${path}`, {
    method: body === undefined ? "GET" : "POST",
    body,
    signal,
    timeoutMs: path === "generate" ? 240_000 : 25_000,
  });
}
export function useWeeklyPlan(week: PlanWeek | "previous", expectedStart?: string) {
  const [data, setData] = useState<PlanState | null>(null),
    [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [completing, setCompleting] = useState(false);
  const action = useRef<AbortController | null>(null),
    read = useRef(new ReadRequestGate()),
    inFlight = useRef(false);
  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    const controller = read.current.start();
    if (!controller) return;
    try {
      const result = await request<PlanState>(
        `plan?week=${week}`,
        controller.signal,
      );
      if (!controller.signal.aborted) {
        if (expectedStart && (result.period.start !== expectedStart ||
            result.period.end !== addCalendarDays(expectedStart, 6))) {
          throw new Error("계획 주간이 아직 반영되지 않았어요. 다시 확인해 주세요.");
        }
        setData(result);
        setLoading(false);
        setReadError(null);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setLoading(false);
        setReadError(
          err instanceof Error ? err.message : "계획을 불러오지 못했어요.",
        );
      }
    } finally {
      read.current.finish(controller);
    }
  }, [week, expectedStart]);
  const generating = Boolean(data?.generating);
  useEffect(() => {
    const reads = read.current;
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) void refresh();
    });
    const timer = setInterval(() => void refresh(), generating ? 2000 : 60_000);
    const listener = () => void refresh();
    window.addEventListener("focus", listener);
    window.addEventListener(EVENT, listener);
    window.addEventListener(IMPORT_FINISHED_EVENT, listener);
    return () => {
      mounted = false;
      clearInterval(timer);
      reads.abort();
      window.removeEventListener("focus", listener);
      window.removeEventListener(EVENT, listener);
      window.removeEventListener(IMPORT_FINISHED_EVENT, listener);
    };
  }, [refresh, generating]);
  useEffect(
    () => () => {
      action.current?.abort();
    },
    [],
  );
  async function mutate(
    kind: "generate" | "complete" | "match" | "feedback",
    workoutId?: string,
    match?: { revision: string; activityIds: string[] },
    feedback?: import("@/lib/training/workout-feedback").FeedbackInput,
  ) {
    if (inFlight.current) return false;
    inFlight.current = true;
    read.current.abort();
    setError(null);
    if (kind === "generate") setBusy(true);
    else setCompleting(true);
    const controller = new AbortController();
    action.current = controller;
    let saved = false;
    try {
      if (kind === "generate") {
        const result = await request<PlanState>("generate", controller.signal, {
          week, startsOn: data?.period.start,
        });
        if (controller.signal.aborted) return false;
        if (!result.plan || result.plan.startsOn !== data?.period.start)
          throw new Error("대상 주의 저장된 계획을 확인하지 못했어요. 다시 확인해 주세요.");
        setData(result);
      } else if (kind === "feedback")
        await request("feedback", controller.signal, feedback);
      else if (kind === "match")
        await request("match", controller.signal, { workoutId, ...match });
      else {
        await request("complete", controller.signal, { workoutId });
        // The server confirmed the save. Reflect it before the background read
        // so the slider does not briefly return to its uncompleted state.
        if (!controller.signal.aborted) setData(previous => previous?.plan ? {
          ...previous,
          plan: { ...previous.plan, workouts: previous.plan.workouts.map(workout =>
            workout.id === workoutId ? { ...workout, completed: true } : workout) },
        } : previous);
      }
      saved = true;
    } catch (err) {
      if (!controller.signal.aborted)
        setError(
          err instanceof Error
            ? err.message
            : "결과를 확인하지 못했어요. 새로고침해 주세요.",
        );
    } finally {
      inFlight.current = false;
      if (!controller.signal.aborted) {
        setBusy(false);
        setCompleting(false);
        void refresh();
        window.dispatchEvent(new Event(EVENT));
      }
    }
    return saved;
  }
  return {
    data,
    error: error ?? readError,
    readError,
    loading,
    busy,
    completing,
    refresh,
    feedback: (
      input: import("@/lib/training/workout-feedback").FeedbackInput,
    ) => mutate("feedback", input.workoutId, undefined, input),
    generate: () => mutate("generate"),
    complete: (id: string) => mutate("complete", id),
    match: (id: string, revision: string, activityIds: string[]) =>
      mutate("match", id, { revision, activityIds }),
  };
}
