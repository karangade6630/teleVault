import React, { useCallback, useMemo, type ReactElement } from 'react';
import {
  FlatList,
  Text,
  View,
  useWindowDimensions,
  type RefreshControlProps,
  type ViewStyle,
} from 'react-native';
import { useRouter } from 'expo-router';
import { FileListItem } from './FileListItem';
import { FileGridTile } from './FileGridTile';
import type { VaultFile } from '../../types/domain';
import { classifyMimeType, groupFilesByMonthYear } from '../../utils/formatters';
import { useViewStore, type FilesViewMode } from '../../stores/viewStore';

/** Opens photos/videos in the swipeable gallery; everything else on the details screen. */
export function useOpenFile(files: VaultFile[]) {
  const router = useRouter();
  const openViewer = useViewStore((s) => s.openViewer);
  return useCallback(
    (file: VaultFile) => {
      const kind = classifyMimeType(file.mime_type, file.file_name);
      if (kind === 'image' || kind === 'video') {
        const ids = files
          .filter((f) => {
            const k = classifyMimeType(f.mime_type, f.file_name);
            return k === 'image' || k === 'video';
          })
          .map((f) => f.id);
        openViewer(ids, file.id);
        router.push('/viewer');
      } else {
        router.push(`/files/${file.id}`);
      }
    },
    [files, openViewer, router]
  );
}

interface FileCollectionProps {
  files: VaultFile[];
  viewMode: FilesViewMode;
  selectionActive: boolean;
  selectedIds: string[];
  onOpen: (file: VaultFile) => void;
  onToggleSelect: (file: VaultFile) => void;
  /** 3-dot menu (list view only). */
  onMore: (file: VaultFile) => void;
  groupByMonth?: boolean;
  header?: ReactElement | null;
  footer?: ReactElement | null;
  empty?: ReactElement | null;
  refreshControl?: ReactElement<RefreshControlProps>;
  onEndReached?: () => void;
  contentContainerStyle?: ViewStyle;
}

type RenderRow =
  | { type: 'month_header'; key: string; label: string; count: number }
  | { type: 'grid_row'; key: string; files: VaultFile[] }
  | { type: 'list_row'; key: string; file: VaultFile };

/**
 * Virtualised list/grid supporting Month-Year sections in both list and multi-column grid modes.
 */
export function FileCollection({
  files,
  viewMode,
  selectionActive,
  selectedIds,
  onOpen,
  onToggleSelect,
  onMore,
  groupByMonth = true,
  header,
  footer,
  empty,
  refreshControl,
  onEndReached,
  contentContainerStyle,
}: FileCollectionProps) {
  const { width } = useWindowDimensions();
  const dateGroupingSource = useViewStore((s) => s.dateGroupingSource);
  const columns = width >= 900 ? 6 : width >= 600 ? 5 : 3;
  const tileSize = Math.floor((width - 4) / columns);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const grid = viewMode === 'grid';

  const handlePress = useCallback(
    (file: VaultFile) => (selectionActive ? onToggleSelect(file) : onOpen(file)),
    [selectionActive, onOpen, onToggleSelect]
  );

  const rows: RenderRow[] = useMemo(() => {
    if (files.length === 0) return [];
    if (!groupByMonth) {
      if (!grid) {
        return files.map((file) => ({ type: 'list_row', key: `f:${file.id}`, file }));
      }
      const ungroupedGrid: RenderRow[] = [];
      for (let i = 0; i < files.length; i += columns) {
        const slice = files.slice(i, i + columns);
        ungroupedGrid.push({
          type: 'grid_row',
          key: `g:${slice[0]?.id ?? i}`,
          files: slice,
        });
      }
      return ungroupedGrid;
    }

    const groups = groupFilesByMonthYear(files, 'desc', dateGroupingSource);
    const out: RenderRow[] = [];
    for (const group of groups) {
      out.push({
        type: 'month_header',
        key: `mh:${group.key}`,
        label: group.label,
        count: group.files.length,
      });
      if (!grid) {
        for (const file of group.files) {
          out.push({ type: 'list_row', key: `f:${group.key}:${file.id}`, file });
        }
      } else {
        for (let i = 0; i < group.files.length; i += columns) {
          const slice = group.files.slice(i, i + columns);
          out.push({
            type: 'grid_row',
            key: `g:${group.key}:${slice[0]?.id ?? i}`,
            files: slice,
          });
        }
      }
    }
    return out;
  }, [files, groupByMonth, dateGroupingSource, grid, columns]);

  return (
    <FlatList
      key={grid ? `grouped-grid-${columns}` : 'grouped-list'}
      data={rows}
      keyExtractor={(row) => row.key}
      extraData={{ selectedSet, grid, tileSize, selectionActive }}
      ListHeaderComponent={header ?? undefined}
      ListFooterComponent={footer ?? undefined}
      ListEmptyComponent={empty ?? undefined}
      refreshControl={refreshControl}
      onEndReached={onEndReached}
      onEndReachedThreshold={0.6}
      initialNumToRender={grid ? 10 : 16}
      maxToRenderPerBatch={grid ? 6 : 10}
      windowSize={7}
      removeClippedSubviews
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={[{ paddingBottom: 104 }, contentContainerStyle]}
      renderItem={({ item }) => {
        if (item.type === 'month_header') {
          return (
            <View className="px-4 pt-3.5 pb-1.5 flex-row items-center justify-between">
              <Text className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                {item.label}
              </Text>
              <Text className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
                {item.count} {item.count === 1 ? 'item' : 'items'}
              </Text>
            </View>
          );
        }

        if (item.type === 'grid_row') {
          return (
            <View className="flex-row px-[2px]">
              {item.files.map((file) => (
                <FileGridTile
                  key={file.id}
                  file={file}
                  size={tileSize}
                  selectable={selectionActive}
                  selected={selectedSet.has(file.id)}
                  onPress={handlePress}
                  onLongPress={onToggleSelect}
                />
              ))}
            </View>
          );
        }

        return (
          <FileListItem
            file={item.file}
            selectable={selectionActive}
            selected={selectedSet.has(item.file.id)}
            onToggleSelect={onToggleSelect}
            onLongPress={onToggleSelect}
            onPress={handlePress}
            onMore={onMore}
          />
        );
      }}
    />
  );
}
