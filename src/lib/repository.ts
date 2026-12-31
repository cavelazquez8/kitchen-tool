import type { InventoryState } from '../domain/types';
import { createLocalRepository } from './localRepository';

export interface RepositorySnapshot {
  state: InventoryState;
  status: 'ready' | 'error';
  error: string | null;
}

/** Reducers must be pure: they run on the latest saved kitchen, not the one on screen. */
export type InventoryReducer = (state: InventoryState) => InventoryState;

export interface InventoryRepository {
  getSnapshot(): RepositorySnapshot;
  subscribe(listener: () => void): () => void;
  update(reducer: InventoryReducer): Promise<void>;
  /** Replace only after user confirmation; also repairs a malformed saved state. */
  replace(state: InventoryState): Promise<void>;
}

let repository: InventoryRepository | undefined;

export function getInventoryRepository(): InventoryRepository {
  repository ??= createLocalRepository();
  return repository;
}
