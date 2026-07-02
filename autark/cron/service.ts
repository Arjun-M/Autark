import * as cron from "node-cron";
import { readJsonFile, writeJsonFile, getAutarkDir, ensureDir } from "../utils/helpers.js";

interface CronJob {
  id: string;
  name: string;
  schedule: string;
  payload: Record<string, unknown>;
  lastRun?: number;
  enabled: boolean;
}

interface CronJobsData {
  [id: string]: CronJob;
}

export class CronService {
  private jobs = new Map<string, CronJob>();
  private storePath: string;
  private tasks = new Map<string, cron.ScheduledTask>();
  private onJobHandler: ((job: CronJob) => Promise<string | null>) | null = null;

  constructor(storePath?: string) {
    this.storePath = storePath || getAutarkDir() + "/cron/jobs.json";
    this.load();
  }

  private load(): void {
    const data = readJsonFile<CronJobsData>(this.storePath, {});
    for (const [id, job] of Object.entries(data)) {
      this.jobs.set(id, job);
    }
  }

  private save(): void {
    const dir = this.storePath.substring(0, this.storePath.lastIndexOf("/"));
    ensureDir(dir);
    const data: CronJobsData = {};
    for (const [id, job] of this.jobs) {
      data[id] = job;
    }
    writeJsonFile(this.storePath, data);
  }

  register(id: string, name: string, schedule: string, payload: Record<string, unknown> = {}, enabled = true): void {
    const job: CronJob = { id, name, schedule, payload, enabled };
    this.jobs.set(id, job);
    this.save();
    if (enabled) this.startJob(id);
  }

  unregister(id: string): void {
    this.stopJob(id);
    this.jobs.delete(id);
    this.save();
  }

  get(id: string): CronJob | undefined {
    return this.jobs.get(id);
  }

  list(): CronJob[] {
    return Array.from(this.jobs.values());
  }

  enable(id: string): void {
    const job = this.jobs.get(id);
    if (job) {
      job.enabled = true;
      this.save();
      this.startJob(id);
    }
  }

  disable(id: string): void {
    const job = this.jobs.get(id);
    if (job) {
      job.enabled = false;
      this.save();
      this.stopJob(id);
    }
  }

  status(): { jobs: number; running: number } {
    return { jobs: this.jobs.size, running: this.tasks.size };
  }

  setHandler(handler: (job: CronJob) => Promise<string | null>): void {
    this.onJobHandler = handler;
  }

  start(): void {
    for (const [id, job] of this.jobs) {
      if (job.enabled) this.startJob(id);
    }
    console.log(`Cron service started (${this.tasks.size} jobs)`);
  }

  stop(): void {
    for (const task of this.tasks.values()) {
      task.stop();
    }
    this.tasks.clear();
    console.log("Cron service stopped");
  }

  private startJob(id: string): void {
    const job = this.jobs.get(id);
    if (!job || !job.enabled) return;

    if (this.tasks.has(id)) {
      this.tasks.get(id)!.stop();
    }

    if (!cron.validate(job.schedule)) {
      console.warn(`Invalid cron schedule for ${job.name}: ${job.schedule}`);
      return;
    }

    const task = cron.schedule(job.schedule, async () => {
      console.log(`Running cron job: ${job.name}`);
      const updated = { ...job, lastRun: Date.now() };
      this.jobs.set(id, updated);
      this.save();

      if (this.onJobHandler) {
        try {
          await this.onJobHandler(job);
        } catch (e) {
          console.error(`Cron job ${job.name} failed:`, e);
        }
      }
    });

    this.tasks.set(id, task);
  }

  private stopJob(id: string): void {
    const task = this.tasks.get(id);
    if (task) {
      task.stop();
      this.tasks.delete(id);
    }
  }
}