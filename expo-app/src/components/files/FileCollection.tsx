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
  groupByDate?: boolean;
  sortOrder?: 'desc' | 'asc';
  header?: ReactElement | null;
  footer?: ReactElement | null;
  empty?: ReactElement | null;
  refreshControl?: ReactElement<RefreshControlProps>;
  onEndReached?: () => void;
  contentContainerStyle?: ViewStyle;
}

type VirtualizedRow =
  | { type: 'header'; key: string; label: string; count: number }
  | { type: 'grid_row'; key: string; items: VaultFile[] }
  | { type: 'list_item'; key: string; file: VaultFile };

/**
 * Virtualised list/grid with Month & Year gallery grouping.
 * Only visible rows/headers are mounted, keeping large libraries responsive and battery-light.
 */
export function FileCollection({
  files,
  viewMode,
  selectionActive,
  selectedIds,
  onOpen,
  onToggleSelect,
  onMore,
  groupByDate = true,
  sortOrder = 'desc',
  header,
  footer,
  empty,
  refreshControl,
  onEndReached,
  contentContainerStyle,
}: FileCollectionProps) {
  const { width } = useWindowDimensions();
  const columns = width >= 900 ? 6 : width >= 600 ? 5 : 3;
  const tileSize = Math.floor((width - 4) / columns);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const grid = viewMode === 'grid';

  const handlePress = useCallback(
    (file: VaultFile) => (selectionActive ? onToggleSelect(file) : onOpen(file)),
    [selectionActive, onOpen, onToggleSelect]
  );

  const rows = useMemo<VirtualizedRow[]>(() => {
    if (files.length === 0) return [];
    const output: VirtualizedRow[] = [];

    if (!groupByDate) {
      if (grid) {
        for (let i = 0; i < files.length; i += columns) {
          const slice = files.slice(i, i + columns);
          output.push({
            type: 'grid_row',
            key: `row_${slice[0]?.id ?? i}`,
            items: slice,
          });
        }
      } else {
        for (const file of files) {
          output.push({ type: 'list_item', key: `item_${file.id}`, file });
        }
      }
      return output;
    }

    const groups = groupFilesByMonthYear(files, sortOrder);
    for (const group of groups) {
      output.push({
        type: 'header',
        key: `hdr_${group.key}`,
        label: group.label,
        count: group.files.length,
      });
      if (grid) {
        for (let i = 0; i < group.files.length; i += columns) {
          const slice = group.files.slice(i, i + columns);
          output.push({
            type: 'grid_row',
            key: `grid_${group.key}_${slice[0]?.id ?? i}`,
            items: slice,
          });
        }
      } else {
        for (const file of group.files) {
          output.push({
            type: 'list_item',
            key: `list_${group.key}_${file.id}`,
            file,
          });
        }
      }
    }
    return output;
  }, [files, groupByDate, sortOrder, grid, columns]);

  return (
    <FlatList
      key={grid ? `grouped-grid-${columns}` : 'grouped-list'}
      data={rows}
      keyExtractor={(row) => row.key}
      numColumns={1}
      extraData={selectedSet}
      ListHeaderComponent={header ?? undefined}
      ListFooterComponent={footer ?? undefined}
      ListEmptyComponent={empty ?? undefined}
      refreshControl={refreshControl}
      onEndReached={onEndReached}
      onEndReachedThreshold={0.6}
      initialNumToRender={grid ? 12 : 16}
      maxToRenderPerBatch={grid ? 8 : 10}
      windowSize={7}
      removeClippedSubviews
      contentContainerStyle={[{ paddingBottom: 104 }, contentContainerStyle]}
      renderItem={({ item }) => {
        if (item.type === 'header') {
          return (
            <View className="flex-row items-center justify-between px-4 pt-4 pb-1.5">
              <Text className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {item.label}
              </Text>
              <Text className="text-xs text-slate-500 dark:text-slate-400">
                {item.count} {item.count === 1 ? 'item' : 'items'}
              </Text>
            </View>
          );
        }

        if (item.type === 'grid_row') {
          return (
            <View className="flex-row px-[2px]">
              {item.items.map((file) => (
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

