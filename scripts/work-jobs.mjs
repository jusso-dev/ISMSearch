import { spawn } from "node:child_process";
import { Queue, Worker } from "bullmq";
import IORedis from "ioredis";

const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const JOB_TIMEOUT_MS = Math.max(30_000, Number(process.env.JOB_TIMEOUT_MS ?? 15 * 60_000) || 15 * 60_000);
const TAIL_LINES = 8;

const connection = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });
connection.on("error", (error) => console.error(`Redis connection error: ${error.message}`));

const queues = {
  ism: new Queue("ism-sync", { connection }),
  acsc: new Queue("acsc-advisories-sync", { connection }),
};
for (const queue of Object.values(queues)) {
  queue.on("error", (error) => console.error(`Queue ${queue.name} error: ${error.message}`));
}

const activeChildren = new Set();

function terminateChild(child) {
  if (child.exitCode !== null || child.killed) return;
  child.kill("SIGTERM");
  const killTimer = setTimeout(() => {
    if (child.exitCode === null) child.kill("SIGKILL");
  }, 5_000);
  killTimer.unref();
}

function createLineBuffer(onLine) {
  let pending = "";
  return {
    push(chunk) {
      pending += chunk.toString("utf8");
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (line) onLine(line);
      }
    },
    flush() {
      if (pending) {
        onLine(pending);
        pending = "";
      }
    },
  };
}

function runScript(job, script, progressLabel) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], {
      cwd: process.cwd(),
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    activeChildren.add(child);

    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      void job.log(`Timed out after ${Math.round(JOB_TIMEOUT_MS / 1000)}s; terminating ${script}`).catch(() => undefined);
      terminateChild(child);
    }, JOB_TIMEOUT_MS);

    const tail = [];
    const recordLine = (line, isStdout) => {
      tail.push(line);
      if (tail.length > TAIL_LINES) tail.shift();
      void job.log(line).catch(() => undefined);
      if (isStdout && line.startsWith(progressLabel)) {
        void job.updateProgress(line).catch(() => undefined);
      }
    };

    const stdoutLines = createLineBuffer((line) => recordLine(line, true));
    const stderrLines = createLineBuffer((line) => recordLine(line, false));

    child.stdout.on("data", (chunk) => stdoutLines.push(chunk));
    child.stderr.on("data", (chunk) => stderrLines.push(chunk));

    const cleanup = () => {
      clearTimeout(timeout);
      activeChildren.delete(child);
    };

    child.on("error", (error) => {
      cleanup();
      reject(error);
    });
    child.on("close", (code, signal) => {
      stdoutLines.flush();
      stderrLines.flush();
      cleanup();
      if (timedOut) {
        reject(new Error(`${script} timed out after ${Math.round(JOB_TIMEOUT_MS / 1000)}s`));
        return;
      }
      if (code === 0) {
        resolve({
          completedAt: new Date().toISOString(),
          tail,
        });
        return;
      }
      reject(new Error(signal ? `${script} terminated by ${signal}` : `${script} exited with code ${code}`));
    });
  });
}

/** Remove job schedulers whose ids are no longer in use (e.g. renamed schedulers). */
async function removeStaleSchedulers(queue, keepId) {
  try {
    for (const scheduler of await queue.getJobSchedulers()) {
      const key = scheduler.key ?? scheduler.id;
      if (!key || key === keepId) continue;
      await queue.removeJobScheduler(key).catch(() => false);
      console.log(`Removed stale scheduler ${key} from ${queue.name}`);
    }
  } catch (error) {
    console.error(`Could not inspect schedulers on ${queue.name}: ${error.message}`);
  }
}

async function scheduleRecurringJobs() {
  // Job schedulers are idempotent upserts keyed by id, so restarts do not pile up
  // duplicate repeatable jobs and cron changes take effect on the next start.
  await removeStaleSchedulers(queues.ism, "scheduled-ism-refresh");
  await removeStaleSchedulers(queues.acsc, "scheduled-acsc-refresh");
  await queues.ism.upsertJobScheduler(
    "scheduled-ism-refresh",
    { pattern: process.env.ISM_SYNC_CRON ?? "0 */6 * * *" },
    {
      name: "refresh-ism-controls",
      data: { source: "scheduler" },
      opts: { removeOnComplete: 20, removeOnFail: 20 },
    },
  );
  await queues.acsc.upsertJobScheduler(
    "scheduled-acsc-refresh",
    { pattern: process.env.ACSC_SYNC_CRON ?? "*/30 * * * *" },
    {
      name: "refresh-acsc-advisories",
      data: { source: "scheduler" },
      opts: { removeOnComplete: 30, removeOnFail: 30 },
    },
  );
}

const workers = [
  new Worker(
    "ism-sync",
    async (job) => {
      await job.updateProgress("Starting ISM release discovery and Meilisearch upsert");
      return runScript(job, "scripts/sync-ism.mjs", "Wrote ");
    },
    { connection, concurrency: 1 },
  ),
  new Worker(
    "acsc-advisories-sync",
    async (job) => {
      await job.updateProgress("Starting ACSC advisory refresh and Meilisearch upsert");
      return runScript(job, "scripts/sync-acsc-advisories.mjs", "Synced ");
    },
    { connection, concurrency: 1 },
  ),
];

for (const worker of workers) {
  worker.on("completed", (job) => console.log(`${job.queueName} job ${job.id} completed`));
  worker.on("failed", (job, error) =>
    console.error(`${job?.queueName ?? "unknown"} job ${job?.id ?? "unknown"} failed: ${error?.message ?? error}`),
  );
  worker.on("error", (error) => console.error(`Worker ${worker.name} error: ${error.message}`));
}

let shuttingDown = null;
function shutdown(signal) {
  if (shuttingDown) return shuttingDown;
  console.log(`Received ${signal}; closing workers.`);
  for (const child of activeChildren) terminateChild(child);
  shuttingDown = (async () => {
    let exitCode = 0;
    try {
      await Promise.allSettled(workers.map((worker) => worker.close()));
      await Promise.allSettled(Object.values(queues).map((queue) => queue.close()));
      await connection.quit().catch(() => connection.disconnect());
    } catch (error) {
      console.error(`Shutdown error: ${error?.message ?? error}`);
      exitCode = 1;
    }
    process.exit(exitCode);
  })();
  return shuttingDown;
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await scheduleRecurringJobs();
console.log("BullMQ workers ready for ism-sync and acsc-advisories-sync.");
