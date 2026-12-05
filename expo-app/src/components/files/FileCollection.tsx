import React, { useCallback, useMemo, type ReactElement } from 'react';
import { FlatList, useWindowDimensions, type RefreshControlProps, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import { FileListItem } from './FileListItem';
import { FileGridTile } from './FileGridTile';
import type { VaultFile } from '../../types/domain';
import { classifyMimeType } from '../../utils/formatters';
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
  header?: ReactElement | null;
  footer?: ReactElement | null;
  empty?: ReactElement | null;
  refreshControl?: ReactElement<RefreshControlProps>;
  onEndReached?: () => void;
  contentContainerStyle?: ViewStyle;
}

/**
 * Virtualised list/grid. Only the rows on screen are mounted, which is what keeps big libraries
 * (thousands of backed-up photos) smooth and light on battery compared to a ScrollView + map().
 */
export function FileCollection({
  files,
  viewMode,
  selectionActive,
  selectedIds,
  onOpen,
  onToggleSelect,
  onMore,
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

  const handlePress = useCallback(
    (file: VaultFile) => (selectionActive ? onToggleSelect(file) : onOpen(file)),
    [selectionActive, onOpen, onToggleSelect]
  );

  const grid = viewMode === 'grid';

  return (
    <FlatList
      key={grid ? `grid-${columns}` : 'list'}
      data={files}
      keyExtractor={(f) => f.id}
      numColumns={grid ? columns : 1}
      extraData={selectedSet}
      ListHeaderComponent={header ?? undefined}
      ListFooterComponent={footer ?? undefined}
      ListEmptyComponent={empty ?? undefined}
      refreshControl={refreshControl}
      onEndReached={onEndReached}
      onEndReachedThreshold={0.6}
      initialNumToRender={grid ? columns * 6 : 14}
      maxToRenderPerBatch={grid ? columns * 3 : 8}
      windowSize={7}
      removeClippedSubviews
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={[{ paddingBottom: 104 }, contentContainerStyle]}
      columnWrapperStyle={grid ? { paddingHorizontal: 2 } : undefined}
      renderItem={({ item }) =>
        grid ? (
          <FileGridTile
            file={item}
            size={tileSize}
            selectable={selectionActive}
            selected={selectedSet.has(item.id)}
            onPress={handlePress}
            onLongPress={onToggleSelect}
          />
        ) : (
          <FileListItem
            file={item}
            selectable={selectionActive}
            selected={selectedSet.has(item.id)}
            onToggleSelect={onToggleSelect}
            onLongPress={onToggleSelect}
            onPress={handlePress}
            onMore={onMore}
          />
        )
      }
    />
  );
}
