import React from 'react';
import { Cloud, Download, Eye, Info, Search } from 'lucide-react';
import { FileCategory, formatBytes, SortField } from '../lib/metadata';
import { filterAndSortFiles } from '../lib/syncEngine';
import { useCloudDriveStore } from '../stores/useCloudDriveStore';

export function SearchView() {
  const {
    session,
    files,
    folders,
    searchQuery,
    setSearchQuery,
    filterCategory,
    setFilterCategory,
    sortField,
    sortDirection,
    setSort,
    setPreviewFileId,
    setInspectedFileId,
    downloadFile,
    remoteSearchResults,
    searchingRemote,
    searchChannelRemote,
    includeRemoteFileInSession,
  } = useCloudDriveStore();

  const folderMap = new Map(folders.map((f) => [f.id, f.name]));
  const results = filterAndSortFiles(files, {
    query: searchQuery,
    category: filterCategory,
    sortField,
    sortDirection,
  });

  const localIds = new Set(results.map((r) => r.id));
  const extraRemoteMatches = remoteSearchResults.filter((f) => !localIds.has(f.id));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Search Files</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Filter across your encrypted local index or query older files directly in your Telegram storage channel.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <label htmlFor="global-search-input" className="sr-only">
              Search files
            </label>
            <input
              id="global-search-input"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by file name, caption, or MIME type (e.g. pdf, Kyoto, mp4)..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>
          {session?.channel && (
            <button
              type="button"
              disabled={searchingRemote || !searchQuery.trim()}
              onClick={() => void searchChannelRemote(searchQuery)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Cloud className="w-4 h-4 text-sky-600" />
              <span>{searchingRemote ? 'Searching Telegram...' : 'Search Older Files in Telegram'}</span>
            </button>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'images', label: 'Images' },
                { id: 'videos', label: 'Videos' },
                { id: 'documents', label: 'Documents' },
                { id: 'music', label: 'Music' },
                { id: 'other', label: 'Other' },
              ] as Array<{ id: FileCategory; label: string }>
            ).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setFilterCategory(cat.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  filterCategory === cat.id
                    ? 'bg-sky-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="search-sort" className="text-xs text-slate-500">
              Sort
            </label>
            <select
              id="search-sort"
              value={sortField}
              onChange={(e) => setSort(e.target.value as SortField, sortDirection)}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800 bg-white"
            >
              <option value="date">Date</option>
              <option value="name">Name</option>
              <option value="size">Size</option>
            </select>
            <button
              type="button"
              onClick={() => setSort(sortField, sortDirection === 'asc' ? 'desc' : 'asc')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 cursor-pointer"
            >
              {sortDirection === 'asc' ? 'Asc' : 'Desc'}
            </button>
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 text-xs font-semibold text-slate-500 tabular-nums">
          {results.length} local matches
        </div>
        {results.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No cached files match your search. Try clicking &ldquo;Search Older Files in Telegram&rdquo; above to search your full channel history.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {results.map((file) => (
              <div key={file.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                <button
                  type="button"
                  onClick={() => setInspectedFileId(file.id)}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="text-sm font-semibold text-slate-900 truncate">{file.fileName}</div>
                  <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {folderMap.get(file.folderId) || 'Root'} · {formatBytes(file.fileSize)} · {file.mimeType}
                    {file.sourceType === 'telegram_direct' ? ' · Telegram Direct' : ''}
                    {file.temporaryHold ? ' · Hold Active' : ''}
                  </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={`Inspect ${file.fileName}`}
                    onClick={() => setInspectedFileId(file.id)}
                    className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    <Info className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Preview ${file.fileName}`}
                    onClick={() => setPreviewFileId(file.id)}
                    className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Download ${file.fileName}`}
                    onClick={() => downloadFile(file.id)}
                    className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {extraRemoteMatches.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 text-xs font-semibold text-sky-700 tabular-nums">
            {extraRemoteMatches.length} older match(es) found in Telegram channel
          </div>
          <div className="divide-y divide-slate-100">
            {extraRemoteMatches.map((file) => (
              <div key={file.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                <button
                  type="button"
                  onClick={() => {
                    includeRemoteFileInSession(file);
                    setInspectedFileId(file.id);
                  }}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="text-sm font-semibold text-slate-900 truncate">{file.fileName}</div>
                  <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {folderMap.get(file.folderId) || 'Root'} · {formatBytes(file.fileSize)} · #{file.telegramMessageId}
                  </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={`Inspect remote ${file.fileName}`}
                    onClick={() => {
                      includeRemoteFileInSession(file);
                      setInspectedFileId(file.id);
                    }}
                    className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    <Info className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Preview remote ${file.fileName}`}
                    onClick={() => {
                      includeRemoteFileInSession(file);
                      setPreviewFileId(file.id);
                    }}
                    className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Download remote ${file.fileName}`}
                    onClick={() => {
                      includeRemoteFileInSession(file);
                      void downloadFile(file.id);
                    }}
                    className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

