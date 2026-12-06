import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  Pressable,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Search as SearchIcon, X } from '../../components/common/icons';
import { useAuthStore } from '../../stores/authStore';
import { useDriveStore } from '../../stores/driveStore';
import { FileListItem } from '../../components/files/FileListItem';
import { EmptyState } from '../../components/common/EmptyState';
import { DisconnectedChannelBanner } from '../../components/common/DisconnectedChannelBanner';
import { classifyMimeType } from '../../utils/formatters';
import { useAppTheme } from '../../theme/tokens';
import type { MediaCategory } from '../../types/domain';

const FILTERS: readonly MediaCategory[] = ['all', 'image', 'video', 'document', 'audio'];

export default function SearchScreen() {
  const router = useRouter();
  const { colors } = useAppTheme();
  const { channel } = useAuthStore();
  const {
    files,
    remoteSearchResults,
    searchingRemote,
    searchCategoryFilter,
    setSearchCategoryFilter,
    searchRemoteFiles,
    includeRemoteFileInSession,
  } = useDriveStore();

  const [query, setQuery] = useState('');

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files.filter((f) => {
      const name = (f.file_name || '').toLowerCase();
      const mime = (f.mime_type || '').toLowerCase();
      if (q && !name.includes(q) && !mime.includes(q)) return false;
      if (searchCategoryFilter !== 'all') {
        return classifyMimeType(f.mime_type, f.file_name) === searchCategoryFilter;
      }
      return true;
    });
  }, [files, query, searchCategoryFilter]);

  const localIds = useMemo(() => new Set(results.map((r) => r.id)), [results]);
  const extraRemoteResults = useMemo(
    () => remoteSearchResults.filter((f) => !localIds.has(f.id)),
    [remoteSearchResults, localIds]
  );

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-50 dark:bg-[#131314]">
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 64 : 24}
        className="flex-1"
      >
      <View className="px-4 pt-4 pb-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <DisconnectedChannelBanner compact />
        <Text className="text-2xl font-bold text-slate-900 dark:text-slate-50 mb-3">
          Search
        </Text>
        <View className="flex-row items-center bg-slate-100 dark:bg-slate-800 rounded-xl px-3.5 min-h-[48px]">
          <SearchIcon size={18} color={colors.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search files, extensions, or MIME types..."
            placeholderTextColor={colors.textMuted}
            className="flex-1 px-2.5 py-2.5 text-sm text-slate-900 dark:text-slate-50"
          />
          {query.length > 0 ? (
            <Pressable onPress={() => setQuery('')} className="p-1.5">
              <X size={16} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>

        {channel ? (
          <Pressable
            disabled={searchingRemote || !query.trim()}
            onPress={() => void searchRemoteFiles(channel, query)}
            className="mt-2.5 min-h-[42px] justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 items-center"
          >
            <Text className="text-xs font-semibold text-sky-700 dark:text-sky-400">
              {searchingRemote
                ? 'Searching Telegram channel...'
                : 'Search Older Files in Telegram'}
            </Text>
          </Pressable>
        ) : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mt-3">
          <View className="flex-row gap-2">
            {FILTERS.map((f) => {
              const active = searchCategoryFilter === f;
              return (
                <Pressable
                  key={f}
                  onPress={() => setSearchCategoryFilter(f)}
                  className={`px-3.5 min-h-[36px] justify-center rounded-lg ${
                    active
                      ? 'bg-sky-600 dark:bg-sky-500'
                      : 'bg-slate-100 dark:bg-slate-800'
                  }`}
                >
                  <Text
                    className={`text-xs font-semibold capitalize ${
                      active ? 'text-white' : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {f}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      </View>

      <ScrollView
        className="flex-1 px-4 pt-3"
        contentContainerStyle={{ paddingBottom: 48 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
      >
        {results.length === 0 && extraRemoteResults.length === 0 ? (
          <EmptyState
            icon={<SearchIcon size={22} color={colors.textSecondary} />}
            title="No Matching Files"
            description="Try a different filename, category filter, or search older messages in your Telegram channel."
          />
        ) : null}

        {results.length > 0 ? (
          <View className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden mb-4">
            {results.map((file) => (
              <FileListItem
                key={file.id}
                file={file}
                onPress={(item) => router.push(`/files/${item.id}`)}
              />
            ))}
          </View>
        ) : null}

        {extraRemoteResults.length > 0 ? (
          <View className="mb-8">
            <Text className="text-xs font-semibold text-sky-700 dark:text-sky-400 mb-2 px-1">
              Older Matches in Telegram ({extraRemoteResults.length})
            </Text>
            <View className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              {extraRemoteResults.map((file) => (
                <FileListItem
                  key={file.id}
                  file={file}
                  onPress={(item) => {
                    includeRemoteFileInSession(item);
                    router.push(`/files/${item.id}`);
                  }}
                />
              ))}
            </View>
          </View>
        ) : null}
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
