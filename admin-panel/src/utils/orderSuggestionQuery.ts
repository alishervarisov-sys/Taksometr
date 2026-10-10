import { auth, db } from '../firebase';
import { abortable } from './latestSuggestionSearch';

type SuggestionCollection = 'deliveries' | 'users';
interface StringFilter {
  field: string;
  op: 'EQUAL' | 'GREATER_THAN_OR_EQUAL' | 'LESS_THAN';
  value: string;
}
interface FirestoreValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  mapValue?: { fields?: Record<string, FirestoreValue> };
}

// Projections avoid downloading/decoding routes and other large order fields.
// REST also avoids a new IndexedDB query/listener for every typed prefix. These
// client reads use the same Firebase user and Firestore security rules as the SDK.
const FIELDS: Record<SuggestionCollection, string[]> = {
  deliveries: ['clientPhone', 'createdAt', 'pickup.address', 'pickup.latitude',
    'pickup.longitude', 'destination.address', 'destination.latitude', 'destination.longitude'],
  users: ['phone', 'name', 'role'],
};

function decodeFields(fields: Record<string, FirestoreValue>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => {
    const decoded = value.stringValue ?? value.doubleValue ?? value.booleanValue ??
      (value.integerValue != null ? Number(value.integerValue) :
        value.mapValue ? decodeFields(value.mapValue.fields || {}) : null);
    return [key, decoded];
  }));
}

export async function querySuggestionDocuments<T>(
  collection: SuggestionCollection, filters: StringFilter[], limit: number, signal: AbortSignal,
): Promise<T[]> {
  if (signal.aborted) throw new DOMException('Search cancelled', 'AbortError');
  const { projectId, apiKey } = db.app.options;
  if (!projectId) throw new Error('Firebase project is not configured');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (auth.currentUser) {
    const token = await abortable(auth.currentUser.getIdToken(), signal);
    headers.Authorization = `Bearer ${token}`;
  }
  const fieldFilters = filters.map(filter => ({ fieldFilter: {
    field: { fieldPath: filter.field }, op: filter.op, value: { stringValue: filter.value },
  } }));
  const url = new URL(`https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents:runQuery`);
  if (apiKey) url.searchParams.set('key', apiKey);
  const response = await abortable(fetch(url.toString(), {
    method: 'POST', headers, signal,
    body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: collection }],
      select: { fields: FIELDS[collection].map(fieldPath => ({ fieldPath })) },
      where: fieldFilters.length === 1 ? fieldFilters[0] : {
        compositeFilter: { op: 'AND', filters: fieldFilters },
      },
      limit,
    } }),
  }), signal);
  if (!response.ok) throw new Error(`Suggestion search failed (${response.status})`);
  const rows = await abortable(response.json(), signal) as Array<{ document?: { fields?: Record<string, FirestoreValue> } }>;
  if (signal.aborted) throw new DOMException('Search cancelled', 'AbortError');
  return rows.flatMap(row => row.document ? [decodeFields(row.document.fields || {}) as T] : []);
}

export function querySuggestionPrefix<T>(collection: SuggestionCollection, field: string, prefix: string, signal: AbortSignal): Promise<T[]> {
  return querySuggestionDocuments<T>(collection, [
    { field, op: 'GREATER_THAN_OR_EQUAL', value: prefix },
    { field, op: 'LESS_THAN', value: prefix + '\uf8ff' },
  ], 10, signal);
}
