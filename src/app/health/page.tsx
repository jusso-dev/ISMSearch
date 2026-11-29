import type { Metadata } from "next";
import { AlertTriangle, CheckCircle2, Clock, Database, Globe2, Server, XCircle } from "lucide-react";
import { AppNav } from "@/components/app-nav";
import {
  ACSC_ALERTS_RSS_URL,
  CYBER_OSCAL_PAGE,
  GITHUB_TAGS_URL,
  runFullHealthChecks,
  type HealthStatus,
} from "@/lib/health";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Operational health | ISM Search Workbench",
};

function statusTone(status: HealthStatus) {
  if (status === "ok") return "border-[oklch(0.75_0.08_158)] bg-[oklch(0.965_0.025_158)] text-[oklch(0.32_0.09_158)]";
  if (status === "warn") return "border-[oklch(0.78_0.11_78)] bg-[oklch(0.972_0.03_78)] text-[oklch(0.42_0.1_78)]";
  return "border-[oklch(0.76_0.1_31)] bg-[oklch(0.968_0.026_31)] text-[oklch(0.38_0.1_31)]";
}

function StatusIcon({ status }: { status: HealthStatus }) {
  if (status === "ok") return <CheckCircle2 size={18} aria-hidden />;
  if (status === "warn") return <AlertTriangle size={18} aria-hidden />;
  return <XCircle size={18} aria-hidden />;
}

export default async function HealthPage() {
  const { checks, localSync, status: overall } = await runFullHealthChecks();
  const okCount = checks.filter((check) => check.status === "ok").length;

  return (
    <main id="main-content" className="mx-auto w-[min(1180px,calc(100%-32px))] py-8 max-sm:w-[calc(100%-20px)] max-sm:py-4">
      <div className="mb-6">
        <AppNav active="health" />
      </div>
      <header className="mb-6 flex items-start justify-between gap-4 max-sm:grid">
        <div>
          <p className="mb-2 text-xs font-bold uppercase text-[var(--muted)]">Operational health</p>
          <h1 className="m-0 text-3xl font-bold text-[var(--ink)]">ISM Search Health</h1>
          <p className="mt-3 max-w-[70ch] leading-relaxed text-[var(--muted)]">
            Live checks for local data, Ollama, Meilisearch and official ASD/ACSC source reachability. External
            source checks are cached for 60 seconds. JSON probes are available at{" "}
            <code className="rounded bg-[var(--paper-2)] px-1 py-0.5 text-[var(--ink)]">/api/health</code>.
          </p>
        </div>
        <div className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 font-bold ${statusTone(overall)}`}>
          <StatusIcon status={overall} />
          {okCount}/{checks.length} healthy
        </div>
      </header>

      <section className="mb-5 grid gap-3 md:grid-cols-3">
        <SummaryCard icon={<Server size={18} aria-hidden />} label="App" value="Running" />
        <SummaryCard icon={<Database size={18} aria-hidden />} label="Data releases" value={localSync.summary} />
        <SummaryCard icon={<Clock size={18} aria-hidden />} label="Checked" value={new Date().toLocaleString()} />
      </section>

      <section className="grid gap-3">
        {checks.map((check) => (
          <article key={check.name} className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4">
            <div className="flex items-start justify-between gap-4 max-sm:grid">
              <div className="flex gap-3">
                <div className={`grid size-10 place-items-center rounded-lg border ${statusTone(check.status)}`}>
                  <StatusIcon status={check.status} />
                </div>
                <div>
                  <h2 className="m-0 text-base font-bold text-[var(--ink)]">{check.name}</h2>
                  <p className="mb-0 mt-1 text-[var(--muted)]">{check.summary}</p>
                  {check.detail && <p className="mb-0 mt-2 break-words text-sm leading-relaxed text-[var(--subtle)]">{check.detail}</p>}
                </div>
              </div>
              <span className="inline-flex min-h-7 items-center rounded-full border border-[var(--line)] bg-[oklch(0.982_0.006_92_/_0.78)] px-3 text-xs uppercase text-[var(--muted)]">
                {check.status}
              </span>
            </div>
          </article>
        ))}
      </section>

      <footer className="mt-6 rounded-lg border border-[var(--line)] bg-[oklch(0.986_0.006_92_/_0.9)] p-4 text-sm leading-relaxed text-[var(--muted)]">
        <div className="mb-2 flex items-center gap-2 font-bold text-[var(--ink)]">
          <Globe2 size={16} aria-hidden />
          Source endpoints
        </div>
        <p className="m-0 break-words">
          ACSC page: {CYBER_OSCAL_PAGE}. RSS: {ACSC_ALERTS_RSS_URL}. GitHub mirror: {GITHUB_TAGS_URL}.
        </p>
      </footer>
    </main>
  );
}

function SummaryCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4">
      <div className="mb-2 flex items-center gap-2 text-[var(--accent-strong)]">
        {icon}
        <span className="text-xs font-bold uppercase">{label}</span>
      </div>
      <p className="m-0 font-bold text-[var(--ink)]">{value}</p>
    </div>
  );
}
