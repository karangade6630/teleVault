import { getDatabase } from '../database';
import type {
  AutoBackupConfig,
  DateGroupingSource,
  LifecycleRule,
  ThemeMode,
} from '../../../types/domain';

export const DEFAULT_LOCAL_METADATA_LIMIT = 50;
export const MIN_LOCAL_METADATA_LIMIT = 5;
export const MAX_LOCAL_METADATA_LIMIT = 5000;

export function sanitizeLocalMetadataLimit(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_LOCAL_METADATA_LIMIT;
  return Math.max(MIN_LOCAL_METADATA_LIMIT, Math.min(MAX_LOCAL_METADATA_LIMIT, Math.floor(num)));
}

export async function getSetting(key: string): Promise<string | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    [key]
  );
  return row ? row.value : null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, String(value)]
  );
}

export async function getLocalMetadataLimit(): Promise<number> {
  const raw = await getSetting('local_metadata_limit');
  if (!raw) return DEFAULT_LOCAL_METADATA_LIMIT;
  return sanitizeLocalMetadataLimit(Number.parseInt(raw, 10));
}

export async function setLocalMetadataLimit(limit: number): Promise<number> {
  const safe = sanitizeLocalMetadataLimit(limit);
  await setSetting('local_metadata_limit', String(safe));
  return safe;
}

export async function getSavedThemeMode(): Promise<ThemeMode> {
  const raw = await getSetting('theme_mode');
  if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  return 'system';
}

export async function saveThemeMode(mode: ThemeMode): Promise<void> {
  await setSetting('theme_mode', mode);
}

export async function getDateGroupingSource(): Promise<DateGroupingSource> {
  const raw = await getSetting('date_grouping_source');
  return raw === 'upload_date' ? 'upload_date' : 'photo_date';
}

export async function saveDateGroupingSource(source: DateGroupingSource): Promise<void> {
  await setSetting('date_grouping_source', source);
}

const DEFAULT_AUTO_BACKUP_CONFIG: AutoBackupConfig = {
  enabled: false,
  selectedAlbums: [],
  selectedFolders: [],
  includePhotos: true,
  includeVideos: true,
  includeDocuments: false,
  includeAudio: false,
  wifiOnly: true,
  pauseOnLowBattery: true,
  syncIntervalHours: 6,
  lastBackedUpAt: null,
  totalBackedUpCount: 0,
  lastBackgroundOutcome: null,
  lastFolderStats: [],
};

export async function getAutoBackupConfig(): Promise<AutoBackupConfig> {
  const raw = await getSetting('auto_backup_config');
  if (!raw) return DEFAULT_AUTO_BACKUP_CONFIG;
  try {
    const parsed = JSON.parse(raw) as Partial<AutoBackupConfig>;
    const rawHours = Number(parsed.syncIntervalHours ?? 6);
    const syncIntervalHours = Number.isFinite(rawHours)
      ? Math.max(1, Math.min(24, Math.floor(rawHours)))
      : 6;
    return {
      enabled: Boolean(parsed.enabled),
      selectedAlbums: Array.isArray(parsed.selectedAlbums) ? parsed.selectedAlbums : [],
      selectedFolders: Array.isArray(parsed.selectedFolders) ? parsed.selectedFolders : [],
      includePhotos: parsed.includePhotos !== false,
      includeVideos: Boolean(parsed.includeVideos),
      includeDocuments: Boolean(parsed.includeDocuments),
      includeAudio: Boolean(parsed.includeAudio),
      wifiOnly: parsed.wifiOnly !== false,
      pauseOnLowBattery: parsed.pauseOnLowBattery !== false,
      syncIntervalHours,
      lastBackedUpAt: parsed.lastBackedUpAt ?? null,
      totalBackedUpCount: Number(parsed.totalBackedUpCount || 0),
      lastBackgroundOutcome: parsed.lastBackgroundOutcome ?? null,
      lastFolderStats: Array.isArray(parsed.lastFolderStats) ? parsed.lastFolderStats : [],
    };
  } catch {
    return DEFAULT_AUTO_BACKUP_CONFIG;
  }
}

export async function saveAutoBackupConfig(config: AutoBackupConfig): Promise<void> {
  await setSetting('auto_backup_config', JSON.stringify(config));
}

export async function listLifecycleRules(): Promise<LifecycleRule[]> {
  const db = await getDatabase();
  return db.getAllAsync<LifecycleRule>('SELECT * FROM lifecycle_rules ORDER BY created_at DESC');
}

export async function toggleLifecycleRuleEnabled(ruleId: string): Promise<LifecycleRule[]> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<LifecycleRule>(
    'SELECT * FROM lifecycle_rules WHERE id = ?',
    [ruleId]
  );
  if (row) {
    await db.runAsync('UPDATE lifecycle_rules SET enabled = ? WHERE id = ?', [
      row.enabled ? 0 : 1,
      ruleId,
    ]);
  }
  return listLifecycleRules();
}

export async function deleteLifecycleRuleRecord(ruleId: string): Promise<LifecycleRule[]> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM lifecycle_rules WHERE id = ?', [ruleId]);
  return listLifecycleRules();
}
