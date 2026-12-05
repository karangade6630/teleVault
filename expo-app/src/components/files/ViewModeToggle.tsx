import React from 'react';
import { Pressable } from 'react-native';
import { LayoutGrid, List } from '../common/icons';
import { useViewStore } from '../../stores/viewStore';
import { useAppTheme } from '../../theme/tokens';

/** List ⇄ Grid switch. Shows the icon of the view you will switch TO. */
export function ViewModeToggle() {
  const { colors } = useAppTheme();
  const viewMode = useViewStore((s) => s.viewMode);
  const toggle = useViewStore((s) => s.toggleViewMode);
  return (
    <Pressable
      onPress={toggle}
      accessibilityRole="button"
      accessibilityLabel={viewMode === 'list' ? 'Switch to grid view' : 'Switch to list view'}
      className="w-11 h-11 items-center justify-center rounded-full active:bg-slate-200 dark:active:bg-slate-800"
    >
      {viewMode === 'list' ? (
        <LayoutGrid size={22} color={colors.textSecondary} />
      ) : (
        <List size={22} color={colors.textSecondary} />
      )}
    </Pressable>
  );
}
