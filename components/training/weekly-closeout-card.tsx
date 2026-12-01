"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { requestJson, ReadRequestGate } from "@/lib/http/client-request";
import { IMPORT_FINISHED_EVENT } from "@/lib/garmin/collection";
import type { CloseoutState } from "@/lib/training/week-closeout";
import styles from "./training.module.css";
export function WeeklyCloseoutCard({ onStart, onFinish, reviewReady = true }: {
  reviewReady?: boolean;
  onStart?: () => void;
  onFinish?: (week?: string, revision?: string) => void;
} = {}) {
  const [data, setData] = useState<CloseoutState | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const previous = useRef<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const read = useRef(new ReadRequestGate());
  const action = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    const c = read.current.start();
    if (!c) return;
    try {
      const next = await requestJson<CloseoutState>("/api/training/closeout", {
        signal: c.signal,
      });
      if (!c.signal.aborted) {
        if (previous.current !== `${next.startsOn}:${next.revision}`)
          setConfirmed(false);
        previous.current = `${next.startsOn}:${next.revision}`;
        setData(next);
        setReadError(null);
      }
    } catch (e) {
      if (!c.signal.aborted)
        setReadError(
          e instanceof Error ? e.message : "마감 상태를 확인하지 못했어요.",
        );
    } finally {
      read.current.finish(c);
    }
  }, []);
  useEffect(() => {
    const reads = read.current;
    let active = true;
    queueMicrotask(() => {
      if (active) void refresh();
    });
    const listener = () => void refresh();
    const events = ["focus", "traini:plan-changed", IMPORT_FINISHED_EVENT];
    events.forEach((e) => window.addEventListener(e, listener));
    const timer = setInterval(listener, 60000);
    return () => {
      active = false;
      reads.abort();
      action.current?.abort();
      clearInterval(timer);
      events.forEach((e) => window.removeEventListener(e, listener));
    };
  }, [refresh]);
  async function close() {
    if (!reviewReady || !data || !confirmed || inFlight.current) return;
    inFlight.current = true;
    read.current.abort();
    onStart?.();
    setBusy(true);
    setError(null);
    const c = new AbortController();
    action.current = c;
    let confirmedWeek: string | undefined;
    try {
      const next = await requestJson<CloseoutState>("/api/training/closeout", {
        method: "POST",
        body: {
          startsOn: data.startsOn,
          revision: data.revision,
          confirmed: true,
        },
        signal: c.signal,
      });
      if (!c.signal.aborted) {
        if (next.closeout?.fresh && next.startsOn === data.startsOn) confirmedWeek = next.startsOn;
        setData(next);
        setConfirmed(false);
        window.dispatchEvent(new Event("traini:plan-changed"));
      }
    } catch (e) {
      // A lost POST response can still mean the closeout was saved.
      if (!c.signal.aborted) {
        try {
          const latest = await requestJson<CloseoutState>("/api/training/closeout", { signal: c.signal });
          if (!c.signal.aborted) setData(latest);
          if (latest.closeout?.fresh && latest.startsOn === data.startsOn) confirmedWeek = latest.startsOn;
        } catch {
          // Keep the review gated until the selected week can be verified.
        }
      }
      if (!c.signal.aborted)
        setError(
          e instanceof Error ? e.message : "저장 여부를 먼저 확인해 주세요.",
        );
    } finally {
      inFlight.current = false;
      if (!c.signal.aborted) {
        onFinish?.(confirmedWeek, data.early ? data.revision : undefined);
        setBusy(false);
        void refresh();
      }
    }
  }
  return (
    <section className={styles.card} aria-label="주간 마감" aria-busy={busy}>
      <div className={styles.heading}>
        <h2>주간 마감</h2>
      </div>
      {(error ?? readError) && (
        <p role="alert" className={styles.error}>
          {error ?? readError}
        </p>
      )}
      {!data ? (
        <>
          <p className={styles.note}>마감할 주를 확인하고 있어요.</p>
          {(error ?? readError) && (
            <button
              className={styles.planAction}
              onClick={() => void refresh()}
            >
              다시 확인
            </button>
          )}
        </>
      ) : (
        <>
          <p className={styles.closeoutPeriod}>
            {data.startsOn} – {data.endsOn}
            <span className={styles.closeoutTimezone}> · {data.timezone}</span>
          </p>
          <p className={styles.closeoutNext}>
            <span>다음 계획 주간 · </span>
            <strong>{data.nextStartsOn}부터 7일</strong>
          </p>
          <dl className={styles.closeoutMetrics}>
            <div>
              <dt>확인된 러닝</dt>
              <dd>{data.activityCount}<small>회</small></dd>
            </div>
            <div className={data.unconfirmed ? styles.closeoutUnconfirmed : undefined}>
              <dt>수행 미확인 훈련</dt>
              <dd>{data.unconfirmed ?? "—"}{data.unconfirmed !== null && <small>개</small>}</dd>
            </div>
          </dl>
          {data.unconfirmed === null && <p className={styles.help}>저장된 계획 없음</p>}
          {!!data.incompleteActivities && <p className={styles.error}>거리·시간 누락 기록 {data.incompleteActivities}개</p>}
          <p className={styles.closeoutGuide}>
            {data.early
              ? "이번 주 리뷰를 저장한 뒤 마감해 주세요."
              : "지난주 리뷰는 마감 없이도 만들 수 있어요."}
          </p>
          <Link className={styles.link} href="/garmin-connect">
            Garmin 기록 가져오기·확인
          </Link>
          {data.closeout?.fresh ? (
            <p className={styles.note}>
              이 주의 기록으로 마감을 확인했어요.{" "}
              <br />
              3단계에서 계획을 만들 수 있어요.
            </p>
          ) : (
            <>
              {data.closeout && (
                <p className={styles.error}>
                  마감 이후 기록·목표·피드백이 바뀌었어요. 내용을 확인하고
                  마감을 갱신해 주세요.
                </p>
              )}
              <label className={styles.help}>
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy || !reviewReady}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />{" "}
                이 주의 훈련을 마쳤고 현재 기록을 확인했어요.
              </label>
              <button
                type="button"
                className={styles.planAction}
                disabled={!confirmed || busy || !reviewReady}
                onClick={() => void close()}
              >
                {busy
                  ? "마감 확인 중…"
                  : data.closeout
                    ? "주간 마감 갱신"
                    : "주간 마감 확인"}
              </button>
            </>
          )}
          <p className={styles.caution}>
            <strong>주의</strong>
            못한 훈련은 다음 주에 몰아서 보충하지 않아요.
          </p>
        </>
      )}
    </section>
  );
}
