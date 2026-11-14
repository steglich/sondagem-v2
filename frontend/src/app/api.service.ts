import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

const API_URL = 'http://localhost:3000/api';

export type RunStatus = 'queued' | 'running' | 'waiting_login' | 'done' | 'failed';

export interface LogEntry { at: string; level: 'info' | 'warn' | 'error'; message: string; }

export interface LoadSample {
  index: number;
  ttfbMs: number | null;
  fcpMs: number | null;
  domContentLoadedMs: number | null;
  loadMs: number | null;
  heapMB: number | null;
  domNodes: number | null;
}
export type LoadMedian = Omit<LoadSample, 'index'>;
export interface LoadResult { samples: LoadSample[]; median: LoadMedian | null; }

export interface LeakSample { iteration: number; heapMB: number; }
export interface LeakResult {
  actionSelector: string;
  samples: LeakSample[];
  slopeMBPerIteration: number | null;
  thresholdMB: number;
  verdict: 'suspect' | 'ok' | null;
}

export interface RunResults { load?: LoadResult; leak?: LeakResult; }

export interface Run {
  id: string;
  createdAt: string;
  url: string;
  requireLogin: boolean;
  scenarios: string[];
  config: Record<string, unknown>;
  status: RunStatus;
  error: string | null;
  logs: LogEntry[];
  results: RunResults;
}

export interface RunSummary {
  id: string; url: string; status: RunStatus; createdAt: string; scenarios: string[];
}

export interface CreateRunRequest {
  url: string;
  requireLogin: boolean;
  scenarios: string[];
  loadRepeats?: number;
  leakIterations?: number;
  actionSelector?: string;
  leakThresholdMB?: number;
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);

  listRuns(): Observable<RunSummary[]> { return this.http.get<RunSummary[]>(`${API_URL}/runs`); }
  getRun(id: string): Observable<Run> { return this.http.get<Run>(`${API_URL}/runs/${id}`); }
  createRun(body: CreateRunRequest): Observable<Run> { return this.http.post<Run>(`${API_URL}/runs`, body); }
  continueRun(id: string): Observable<void> { return this.http.post<void>(`${API_URL}/runs/${id}/continue`, null); }
}
