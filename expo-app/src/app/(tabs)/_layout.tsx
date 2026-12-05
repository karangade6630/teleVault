import React from 'react';
import { View } from 'react-native';
import { Tabs } from 'expo-router';
import { Home, Folder, ArrowUpDown, Settings, type LucideIcon } from '../../components/common/icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../../theme/tokens';
import { useDriveStore } from '../../stores/driveStore';

/** Drive-style nav icon: the active tab gets a rounded "pill" indicator behind the icon. */
function NavIcon({ Icon, focused }: { Icon: LucideIcon; focused: boolean }) {
  const { colors } = useAppTheme();
  return (
    <View
      className="items-center justify-center rounded-full"
      style={{
        width: 64,
        height: 32,
        backgroundColor: focused ? colors.navIndicator : 'transparent',
      }}
    >
      <Icon
        size={24}
        color={focused ? colors.primaryText : colors.textSecondary}
        fill={focused && Icon !== Settings && Icon !== ArrowUpDown ? colors.primaryText : 'none'}
      />
    </View>
  );
}

export default function TabsLayout() {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const transfers = useDriveStore((s) => s.transfers);
  const activeCount = transfers.filter((t) => t.status === 'active' || t.status === 'queued').length;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.textPrimary,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarStyle: {
          backgroundColor: colors.tabBarBg,
          borderTopWidth: 0,
          elevation: 0,
          height: 72 + insets.bottom,
          paddingBottom: Math.max(12, insets.bottom),
          paddingTop: 12,
        },
        tabBarLabelStyle: { fontSize: 12, fontWeight: '500', marginTop: 2 },
        tabBarHideOnKeyboard: true,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ focused }) => <NavIcon Icon={Home} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="files"
        options={{
          title: 'Files',
          tabBarIcon: ({ focused }) => <NavIcon Icon={Folder} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="uploads"
        options={{
          title: 'Transfers',
          tabBarBadge: activeCount > 0 ? activeCount : undefined,
          tabBarIcon: ({ focused }) => <NavIcon Icon={ArrowUpDown} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarIcon: ({ focused }) => <NavIcon Icon={Settings} focused={focused} />,
        }}
      />
      {/* Search is reached from the search bar on Home, like Google Drive; keep the route but hide the tab. */}
      <Tabs.Screen name="search" options={{ href: null }} />
    </Tabs>
  );
}
