import {
  importDatabaseFromAssetAsync,
  openDatabaseAsync,
  type SQLiteDatabase,
} from 'expo-sqlite';
import React, { useEffect, useState } from 'react';

import {
  AddMedicationScreen,
  type AddMedicationScreenProps,
  type CatalogInitializationState,
  type SearchCatalog,
} from '../features/medications/AddMedicationScreen';
import { medicationCatalogAsset } from './catalogAsset';
import {
  MEDICATION_CATALOG_DATABASE_NAME,
  searchMedicationCatalog,
  validateMedicationCatalog,
} from './medicationCatalog';

type CatalogScreenProps = Omit<
  AddMedicationScreenProps,
  'catalogInitializationState' | 'searchCatalog'
>;

interface CatalogConnection {
  state: CatalogInitializationState;
  search?: SearchCatalog;
}

/**
 * One catalog connection for the whole app run. It is never closed: SQLiteProvider closed the directory every
 * time the form unmounted, while a validation or search query could still be running on a native thread. On a
 * real OnePlus that use-after-free crashed the app (SIGSEGV in expo-sqlite) right after saving or closing the form.
 */
let catalogConnection: Promise<SearchCatalog> | undefined;
let resolvedCatalog: SearchCatalog | undefined;

function connectCatalog(): Promise<SearchCatalog> {
  if (!catalogConnection) {
    catalogConnection = (async () => {
      await importDatabaseFromAssetAsync(MEDICATION_CATALOG_DATABASE_NAME, {
        assetId: medicationCatalogAsset,
      });
      const db: SQLiteDatabase = await openDatabaseAsync(MEDICATION_CATALOG_DATABASE_NAME);
      await validateMedicationCatalog(db);
      const search: SearchCatalog = (query: string) => searchMedicationCatalog(db, query);
      resolvedCatalog = search;
      return search;
    })();
    // A failed open may be temporary (e.g. no space for the first copy): try again next time the form opens.
    catalogConnection.catch(() => {
      catalogConnection = undefined;
      resolvedCatalog = undefined;
    });
  }
  return catalogConnection;
}

/**
 * The course form with ЕСКЛП suggestions. The form is on screen at once; the bundled directory opens in the
 * background (the first launch copies it out of the app package) and, if it cannot be opened or does not match
 * this build, the form keeps working with a hand-typed name.
 */
export function CatalogMedicationScreen(props: CatalogScreenProps) {
  const [connection, setConnection] = useState<CatalogConnection>(() =>
    resolvedCatalog ? { state: 'ready', search: resolvedCatalog } : { state: 'loading' },
  );

  useEffect(() => {
    if (resolvedCatalog) return;
    let active = true;
    connectCatalog().then(
      (search) => {
        if (active) setConnection({ state: 'ready', search });
      },
      (error: unknown) => {
        // A wrong or damaged directory must never suggest wrong medicines: fall back to typing the name.
        console.error('[catalog] open failed', error);
        if (active) setConnection({ state: 'unavailable' });
      },
    );
    return () => {
      active = false;
    };
  }, []);

  return (
    <AddMedicationScreen
      {...props}
      catalogInitializationState={connection.state}
      searchCatalog={connection.search}
    />
  );
}
