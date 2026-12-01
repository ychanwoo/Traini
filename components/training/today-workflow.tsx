"use client";
import { useEffect, useState } from "react";
import { useWeeklyPlan } from "./use-weekly-plan";
import { useRouter } from "next/navigation";
import { addCalendarDays } from "@/lib/garmin/running-summary";
import { todayWorkflow } from "@/lib/training/today-workflow";
import { WeeklySyncCard } from "@/components/garmin/weekly-sync-card";
import { TodayPlan } from "./weekly-plan-view";
import { WeeklyCloseoutCard } from "./weekly-closeout-card";
import { WeeklyReviewCard } from "./weekly-review-card";
import { PlanManagement } from "./plan-management";
import styles from "./today-workflow.module.css";
type Flow = ReturnType<typeof todayWorkflow>;
function WeeklySteps({ flow, timezone }: { flow: Flow; timezone: string }) {
  const [closing, setClosing] = useState(false);
  const [selection, setSelection] = useState<{ week?: string; revision?: string; attempt: number }>({ attempt: 0 });
  const [stage, setStage] = useState<"pending" | "reviewed" | "complete">("pending");
  const [planRefresh, setPlanRefresh] = useState(0);
  const router = useRouter();
  const sunday = flow.planWeek === "next";
  const title = sunday ? "다음 주 계획" : "이번 주 남은 훈련";
  const steps = [["today-import", "기록 가져오기"], ["today-review", "주간 리뷰"], ["today-next", "계획 생성"]];
  return <>
    <nav className={styles.guide} aria-label="오늘 탭 사용 순서">
      <h2 className={styles.title}>주간 계획 준비</h2>
      <ol className={styles.steps}>{steps.map(([id, label], index) => <li key={id}><a href={`#${id}`}><span>0{index + 1}</span>{label}</a></li>)}</ol>
    </nav>
    <section id="today-import" className={styles.group} aria-label="기록 가져오기 단계">
      <h2 className={styles.step}><span className={styles.number}>1</span>러닝 기록 가져오기</h2>
      <WeeklySyncCard initialSelection={flow.importWeek} />
      {!sunday && <p className={styles.hint}>이번 주 러닝도 있다면 함께 가져와 주세요.</p>}
    </section>
    <section id="today-review" className={styles.group} aria-label="주간 마감과 리뷰 단계">
      <h2 className={styles.step}><span className={styles.number}>2</span>{sunday ? "이번 주 리뷰와 마감" : "지난주 훈련 리뷰"}</h2>
      <p className={styles.hint}>{sunday ? "리뷰를 저장한 뒤 이번 주를 마감해 주세요." : "지난주 기록으로 리뷰를 생성해 주세요."} 주간 피드백은 선택이에요.</p>
      {closing && <p className={styles.hint} role="status">마감한 주의 기록을 확인하고 있어요.</p>}
      <div hidden={closing} inert={closing}>
        <WeeklyReviewCard key={selection.attempt} initialWeek={selection.week} closeoutRevision={selection.revision}
          requiredWeek={addCalendarDays(flow.planStart, -7)} timezone={timezone} sunday={sunday} onReadyChange={setStage}
          onReviewSaved={() => setPlanRefresh(value => value + 1)} compact />
      </div>
      <WeeklyCloseoutCard reviewReady={stage !== "pending"} onStart={() => setClosing(true)} onFinish={(week, revision) => {
        if (week) {
          setStage("pending");
          setSelection(last => ({ week, revision, attempt: last.attempt + 1 }));
        }
        setClosing(false);
      }} />
    </section>
    <section id="today-next" className={styles.group} aria-label="훈련 계획 준비 단계">
      <h2 className={styles.step}><span className={styles.number}>3</span>{title}</h2>
      <PlanManagement key={planRefresh} reviewReady={stage === "complete" && !closing} awaitingCloseout={sunday && stage === "reviewed"} expectedStart={flow.planStart}
        week={flow.planWeek} onSaved={start => router.push(`/schedule?start=${start}`)} />
    </section>
  </>;
}

export function TodayWorkflow() {
  const { data, error, refresh } = useWeeklyPlan("current");
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const update = () => setNow(new Date());
    const timer = window.setInterval(update, 30_000);
    queueMicrotask(update);
    window.addEventListener("focus", update);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", update); };
  }, []);
  const flow = data && now ? todayWorkflow(data.period.timezone, now) : null;
  return <div className={styles.surface} data-coaching-surface>
    <section id="today-session" aria-label="오늘 훈련"><TodayPlan key={flow?.today} concise /></section>
    {flow && data ? <WeeklySteps key={flow.today + data.period.timezone} flow={flow} timezone={data.period.timezone} />
      : error ? <div><p role="alert" className={styles.hint}>{error}</p><button type="button" onClick={() => void refresh()}>다시 확인</button></div>
      : <p className={styles.hint}>훈련 시간대와 대상 주간을 확인하고 있어요.</p>}
  </div>;
}
