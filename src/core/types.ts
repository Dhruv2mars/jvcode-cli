export type EventKind = "create" | "modify" | "delete";

export interface EventRecord {
  seq: number;
  eventHash: string;
  prevHash: string | null;
  kind: EventKind;
  path: string;
  oldHash: string | null;
  newHash: string | null;
  size: number | null;
  observedAt: string;
}

export interface CurrentEntry {
  path: string;
  hash: string;
  size: number;
  updatedSeq: number;
}

export interface HistoryState {
  seq: number;
  path: string;
  hash: string | null;
  size: number | null;
  kind: EventKind;
}

export interface VerificationReport {
  events: number;
  blobs: number;
  headHash: string | null;
}

export interface StatusReport {
  root: string;
  events: number;
  files: number;
  headHash: string | null;
  watcherPid: number | null;
  watcherRunning: boolean;
}
