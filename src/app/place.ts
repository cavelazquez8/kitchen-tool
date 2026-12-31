import { STORAGE_LOCATIONS, type StorageLocation } from '../domain/types';

const PLACE_KEY = 'mise.last-place.v1';

/** Where food last went, for when nothing about it says where it belongs. */
export function lastPlace(): StorageLocation {
  try {
    const saved = localStorage.getItem(PLACE_KEY) as StorageLocation;
    return STORAGE_LOCATIONS.includes(saved) ? saved : 'fridge';
  } catch {
    return 'fridge';
  }
}

export function rememberPlace(place: StorageLocation): void {
  try {
    localStorage.setItem(PLACE_KEY, place);
  } catch {
    /* The usual guess is used next time. */
  }
}
