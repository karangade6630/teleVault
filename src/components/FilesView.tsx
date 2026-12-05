import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckSquare,
  ChevronRight,
  Columns3,
  Download,
  Eye,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  FolderUp,
  Image as ImageIcon,
  Info,
  Lock,
  Music,
  Pencil,
  RotateCcw,
  Shield,
  ShieldOff,
  Trash2,
  Upload,
} from 'lucide-react';
import { classifyMimeType, FileCategory, formatBytes, SortField } from '../lib/metadata';
import {
  buildFolderBreadcrumbs,
  buildFolderPathMap,
  CloudFileRecord,
  filterAndSortFiles,
  getObjectPrefixPath,
  VirtualFolder,
} from '../lib/syncEngine';
import { ObjectTableColumn } from '../services/localSqlVault';
import { useCloudDriveStore } from '../stores/useCloudDriveStore';
import { ConfirmationModal, TextPromptModal } from './ConfirmationModal';

const COLUMN_LABELS: Array<{ id: ObjectTableColumn; label: string }> = [
  { id: 'prefix', label: 'Prefix Path' },
  { id: 'type', label: 'Content Type' },
  { id: 'size', label: 'Size' },
  { id: 'generation', label: 'Generation (Msg #)' },
  { id: 'hold', label: 'Hold Status' },
  { id: 'date', label: 'Uploaded Date' },
];

export function FilesView() {
  const {
    session,
    folders,
    files,
    currentFolderId,
    setCurrentFolderId,
    sortField,
    sortDirection,
    setSort,
    createFolder,
    renameFolder,
    deleteFolder,
    renameFile,
    moveFile,
    deleteFile,
    restoreFile,
    purgeDeletedFile,
    downloadFile,
    queueUploadFiles,
    queueUploadFolderFiles,
    setPreviewFileId,
    setInspectedFileId,
    selectedFileIds,
    toggleSelectFile,
    selectAllFiles,
    clearSelection,
    visibleColumns,
    toggleVisibleColumn,
    batchMoveFiles,
    batchSetHold,
    batchDeleteFiles,
    batchDownloadFiles,
    setActiveTab,
    channelDeferred,
    hasMoreRemote,
    loadingMoreFiles,
    loadMoreFiles,
    syncNotice,
  } = useCloudDriveStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);

  const [filesSubView, setFilesSubView] = useState<'active' | 'trash'>('active');
  const [categoryFilter, setCategoryFilter] = useState<FileCategory>('all');
  const [prefixFilter, setPrefixFilter] = useState('');
  const [suffixFilter, setSuffixFilter] = useState('');
  const [holdOnly, setHoldOnly] = useState(false);
  const [showColumnMenu, setShowColumnMenu] = useState(false);

  const [showNewFolder, setShowNewFolder] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [renamingFolder, setRenamingFolder] = useState<VirtualFolder | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<VirtualFolder | null>(null);
  const [renamingFile, setRenamingFile] = useState<CloudFileRecord | null>(null);
  const [movingFile, setMovingFile] = useState<CloudFileRecord | null>(null);
  const [batchMoving, setBatchMoving] = useState(false);
  const [moveTargetId, setMoveTargetId] = useState<string>('root');
  const [deletingFile, setDeletingFile] = useState<CloudFileRecord | null>(null);
  const [purgingFile, setPurgingFile] = useState<CloudFileRecord | null>(null);
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);

  const isSelecting = selectionMode || selectedFileIds.length > 0;
  const exitSelectionMode = () => {
    setSelectionMode(false);
    clearSelection();
  };

  const activeFolders = useMemo(() => folders.filter((f) => !f.deletedAt), [folders]);
  const folderPathMap = useMemo(() => buildFolderPathMap(folders), [folders]);
  const childFolders = activeFolders.filter((f) => f.parentId === currentFolderId);
  const breadcrumbs = buildFolderBreadcrumbs(activeFolders, currentFolderId);

  const trashedFilesCount = useMemo(
    () => files.filter((f) => Boolean(f.deletedAt)).length,
    [files]
  );

  const visibleFiles = useMemo(
    () =>
      filterAndSortFiles(files, {
        folderId: filesSubView === 'active' ? currentFolderId ?? undefined : undefined,
        category: categoryFilter,
        sortField,
        sortDirection,
        onlyDeleted: filesSubView === 'trash',
        prefixFilter,
        suffixFilter,
        holdOnly: filesSubView === 'active' ? holdOnly : false,
        folderPathMap,
      }),
    [
      files,
      filesSubView,
      currentFolderId,
      categoryFilter,
      sortField,
      sortDirection,
      prefixFilter,
      suffixFilter,
      holdOnly,
      folderPathMap,
    ]
  );

  const allVisibleSelected =
    visibleFiles.length > 0 && visibleFiles.every((f) => selectedFileIds.includes(f.id));

  const handleToggleSort = (field: SortField) => {
    if (sortField === field) {
      setSort(field, sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSort(field, field === 'date' || field === 'size' ? 'desc' : 'asc');
    }
  };

  const renderSortIndicator = (field: SortField) => {
    if (sortField !== field) return null;
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3 h-3 inline ml-1" />
    ) : (
      <ArrowDown className="w-3 h-3 inline ml-1" />
    );
  };

  const CATEGORY_OPTIONS: Array<{ id: FileCategory; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'images', label: 'Images' },
    { id: 'videos', label: 'Videos' },
    { id: 'documents', label: 'Documents' },
    { id: 'music', label: 'Music' },
  ];

  const isColVisible = (col: ObjectTableColumn) => visibleColumns.includes(col);

  useEffect(() => {
    const node = loadMoreSentinelRef.current;
    if (!node || filesSubView !== 'active' || !hasMoreRemote || !session?.channel) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting) && !loadingMoreFiles) {
          void loadMoreFiles();
        }
      },
      { rootMargin: '160px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [filesSubView, hasMoreRemote, session?.channel, loadingMoreFiles, loadMoreFiles]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <nav aria-label="Folder breadcrumbs" className="flex items-center flex-wrap gap-1.5 text-sm">
            <button
              type="button"
              onClick={() => {
                setFilesSubView('active');
                setCurrentFolderId(null);
              }}
              className={`font-semibold cursor-pointer ${
                currentFolderId === null && filesSubView === 'active'
                  ? 'text-slate-900'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {session?.channel?.title || 'My Cloud Storage'}
            </button>
            {filesSubView === 'active' &&
              breadcrumbs.map((crumb) => (
                <React.Fragment key={crumb.id}>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                  <button
                    type="button"
                    onClick={() => setCurrentFolderId(crumb.id)}
                    className={`font-semibold cursor-pointer ${
                      crumb.id === currentFolderId
                        ? 'text-slate-900'
                        : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {crumb.name}
                  </button>
                </React.Fragment>
              ))}
          </nav>

          <div className="flex items-center gap-3 mt-1.5">
            <p className="text-xs text-slate-500 tabular-nums">
              {filesSubView === 'active'
                ? `${childFolders.length} folders · ${visibleFiles.length} objects`
                : `${visibleFiles.length} soft-deleted objects`}
            </p>
            <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/70">
              <button
                type="button"
                onClick={() => {
                  setFilesSubView('active');
                  exitSelectionMode();
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                  filesSubView === 'active'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Active Objects
              </button>
              <button
                type="button"
                onClick={() => {
                  setFilesSubView('trash');
                  exitSelectionMode();
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap tabular-nums cursor-pointer ${
                  filesSubView === 'trash'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Trash ({trashedFilesCount})
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {filesSubView === 'active' && visibleFiles.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (isSelecting) {
                  exitSelectionMode();
                } else {
                  setSelectionMode(true);
                }
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                isSelecting
                  ? 'border-sky-300 bg-sky-50 text-sky-900'
                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              <CheckSquare className="w-4 h-4" />
              <span>{isSelecting ? 'Done' : 'Select'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={channelDeferred || !session?.channel}
            onClick={() => setShowNewFolder(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderPlus className="w-4 h-4" />
            <span>New Folder</span>
          </button>

          <input
            ref={folderInputRef}
            type="file"
            multiple
            {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
            className="hidden"
            onChange={(e) => {
              const selected = Array.from(e.target.files ?? []);
              if (selected.length > 0) {
                void queueUploadFolderFiles(selected, currentFolderId ?? 'root');
                setActiveTab('uploads');
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={channelDeferred || !session?.channel}
            onClick={() => folderInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderUp className="w-4 h-4" />
            <span>Upload Folder</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const selected = Array.from(e.target.files ?? []);
              if (selected.length > 0) {
                void queueUploadFiles(selected, currentFolderId ?? 'root');
                setActiveTab('uploads');
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={channelDeferred || !session?.channel}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>Upload Files</span>
          </button>
        </div>
      </div>

      {syncNotice && (
        <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3 text-xs text-slate-700">
          {syncNotice}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-1 overflow-x-auto">
            {CATEGORY_OPTIONS.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryFilter(cat.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  categoryFilter === cat.id
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {cat.label}
              </button>
            ))}
            {filesSubView === 'active' && (
              <button
                type="button"
                onClick={() => setHoldOnly((v) => !v)}
                className={`ml-1 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  holdOnly
                    ? 'bg-amber-100 text-amber-900'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Lock className="w-3 h-3" />
                <span>Held Only</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 relative">
            <label htmlFor="files-sort-field" className="text-xs text-slate-500 whitespace-nowrap">
              Sort
            </label>
            <select
              id="files-sort-field"
              value={sortField}
              onChange={(e) => setSort(e.target.value as SortField, sortDirection)}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800 bg-white"
            >
              <option value="date">Date</option>
              <option value="name">Name</option>
              <option value="size">Size</option>
              <option value="type">Type</option>
              <option value="generation">Generation</option>
              <option value="hold">Hold</option>
            </select>
            <button
              type="button"
              onClick={() => setSort(sortField, sortDirection === 'asc' ? 'desc' : 'asc')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              {sortDirection === 'asc' ? 'Asc' : 'Desc'}
            </button>

            <button
              type="button"
              onClick={() => setShowColumnMenu((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              <Columns3 className="w-3.5 h-3.5" />
              <span>Columns</span>
            </button>

            {showColumnMenu && (
              <div className="absolute right-0 top-10 z-30 w-52 bg-white border border-slate-200 rounded-xl p-2 shadow-sm">
                <div className="px-2 py-1 text-xs font-semibold text-slate-500">
                  Visible Columns
                </div>
                {COLUMN_LABELS.map((col) => (
                  <label
                    key={col.id}
                    className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-50 text-xs text-slate-800 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={isColVisible(col.id)}
                      onChange={() => void toggleVisibleColumn(col.id)}
                      className="rounded border-slate-300 text-sky-600"
                    />
                    <span>{col.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
          <div>
            <label htmlFor="prefix-filter-input" className="sr-only">
              Filter by prefix
            </label>
            <input
              id="prefix-filter-input"
              type="text"
              value={prefixFilter}
              onChange={(e) => setPrefixFilter(e.target.value)}
              placeholder="Prefix filter (e.g. Photos/ or invoice_)"
              className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>
          <div>
            <label htmlFor="suffix-filter-input" className="sr-only">
              Filter by suffix
            </label>
            <input
              id="suffix-filter-input"
              type="text"
              value={suffixFilter}
              onChange={(e) => setSuffixFilter(e.target.value)}
              placeholder="Suffix filter (e.g. .pdf, .jpg, .mp4)"
              className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>
        </div>
      </div>

      {isSelecting && filesSubView === 'active' && (
        <div className="bg-sky-50 border border-sky-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-sky-950 tabular-nums">
              {selectedFileIds.length} of {visibleFiles.length} object{visibleFiles.length === 1 ? '' : 's'} selected
            </span>
            <button
              type="button"
              disabled={visibleFiles.length === 0}
              onClick={() =>
                allVisibleSelected
                  ? clearSelection()
                  : selectAllFiles(visibleFiles.map((f) => f.id))
              }
              className="text-xs font-semibold text-sky-700 hover:underline disabled:opacity-50 cursor-pointer"
            >
              {allVisibleSelected ? 'Deselect All' : 'Select All'}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={selectedFileIds.length === 0}
              onClick={() => {
                setMoveTargetId(activeFolders[0]?.id ?? 'root');
                setBatchMoving(true);
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap cursor-pointer"
            >
              <FolderInput className="w-3.5 h-3.5" />
              <span>Move</span>
            </button>
            <button
              type="button"
              disabled={selectedFileIds.length === 0}
              onClick={() => void batchDownloadFiles(selectedFileIds)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
            <button
              type="button"
              disabled={selectedFileIds.length === 0}
              onClick={() => void batchSetHold(selectedFileIds, true)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-amber-200 text-xs font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-45 whitespace-nowrap cursor-pointer"
            >
              <Shield className="w-3.5 h-3.5" />
              <span>Hold</span>
            </button>
            <button
              type="button"
              disabled={selectedFileIds.length === 0}
              onClick={() => void batchSetHold(selectedFileIds, false)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap cursor-pointer"
            >
              <ShieldOff className="w-3.5 h-3.5" />
              <span>Unhold</span>
            </button>
            <button
              type="button"
              disabled={selectedFileIds.length === 0}
              onClick={() => setConfirmBatchDelete(true)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-45 whitespace-nowrap cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
            <button
              type="button"
              onClick={exitSelectionMode}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {filesSubView === 'active' && childFolders.length > 0 && (
        <div>
          <h2 className="text-xs font-semibold text-slate-500 mb-2.5">Prefixes & Folders</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {childFolders.map((folder) => {
              const directFiles = files.filter((f) => !f.deletedAt && f.folderId === folder.id).length;
              const subFolders = activeFolders.filter((sf) => sf.parentId === folder.id).length;
              return (
                <div
                  key={folder.id}
                  className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-2 hover:border-sky-300 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => setCurrentFolderId(folder.id)}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
                      <Folder className="w-5 h-5 text-amber-600" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">{folder.name}</div>
                      <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {subFolders > 0 ? `${subFolders} ${subFolders === 1 ? 'folder' : 'folders'} · ` : ''}
                        {directFiles} {directFiles === 1 ? 'object' : 'objects'}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      aria-label={`Rename folder ${folder.name}`}
                      onClick={() => setRenamingFolder(folder)}
                      className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete folder ${folder.name}`}
                      onClick={() => setDeletingFolder(folder)}
                      className="p-2 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900">
            {filesSubView === 'active' ? 'Objects' : 'Trash (Soft-Deleted Objects)'}
          </h2>
          {filesSubView === 'active' && hasMoreRemote && session?.channel && (
            <button
              type="button"
              disabled={loadingMoreFiles}
              onClick={() => void loadMoreFiles()}
              className="text-xs font-semibold text-sky-700 hover:text-sky-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {loadingMoreFiles ? 'Loading older files...' : 'Load More from Telegram'}
            </button>
          )}
        </div>

        {visibleFiles.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-slate-700">
              {filesSubView === 'trash'
                ? 'Trash is empty'
                : 'No objects match this view'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {filesSubView === 'trash'
                ? 'Deleted objects stay listed here so you can restore them anytime.'
                : 'Upload files or folders directly here, adjust prefix/suffix filters, or load older objects from Telegram.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-semibold text-slate-500 bg-slate-50/70">
                  {filesSubView === 'active' && (
                    <th className="py-2.5 pl-4 pr-2 w-9">
                      <input
                        type="checkbox"
                        aria-label="Select all objects"
                        checked={allVisibleSelected}
                        onChange={() =>
                          allVisibleSelected
                            ? clearSelection()
                            : selectAllFiles(visibleFiles.map((f) => f.id))
                        }
                        className="rounded border-slate-300 text-sky-600 cursor-pointer"
                      />
                    </th>
                  )}
                  <th className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => handleToggleSort('name')}
                      className="font-semibold hover:text-slate-900 cursor-pointer whitespace-nowrap"
                    >
                      Name{renderSortIndicator('name')}
                    </button>
                  </th>
                  {isColVisible('prefix') && (
                    <th className="py-2.5 px-3 whitespace-nowrap hidden md:table-cell">Prefix</th>
                  )}
                  {isColVisible('type') && (
                    <th className="py-2.5 px-3 whitespace-nowrap hidden lg:table-cell">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('type')}
                        className="font-semibold hover:text-slate-900 cursor-pointer"
                      >
                        Type{renderSortIndicator('type')}
                      </button>
                    </th>
                  )}
                  {isColVisible('size') && (
                    <th className="py-2.5 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('size')}
                        className="font-semibold hover:text-slate-900 cursor-pointer"
                      >
                        Size{renderSortIndicator('size')}
                      </button>
                    </th>
                  )}
                  {isColVisible('generation') && (
                    <th className="py-2.5 px-3 whitespace-nowrap hidden sm:table-cell">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('generation')}
                        className="font-semibold hover:text-slate-900 cursor-pointer"
                      >
                        Generation{renderSortIndicator('generation')}
                      </button>
                    </th>
                  )}
                  {isColVisible('hold') && filesSubView === 'active' && (
                    <th className="py-2.5 px-3 whitespace-nowrap hidden md:table-cell">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('hold')}
                        className="font-semibold hover:text-slate-900 cursor-pointer"
                      >
                        Hold{renderSortIndicator('hold')}
                      </button>
                    </th>
                  )}
                  {isColVisible('date') && (
                    <th className="py-2.5 px-3 whitespace-nowrap hidden xl:table-cell">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('date')}
                        className="font-semibold hover:text-slate-900 cursor-pointer"
                      >
                        {filesSubView === 'trash' ? 'Deleted' : 'Uploaded'}
                        {renderSortIndicator('date')}
                      </button>
                    </th>
                  )}
                  <th className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {visibleFiles.map((file) => {
                  const kind = classifyMimeType(file.mimeType, file.fileName);
                  const Icon =
                    kind === 'images'
                      ? ImageIcon
                      : kind === 'videos'
                        ? Film
                        : kind === 'music'
                          ? Music
                          : FileText;
                  const checked = selectedFileIds.includes(file.id);
                  const prefixPath = getObjectPrefixPath(file, folderPathMap);

                  return (
                    <tr
                      key={file.id}
                      className={`hover:bg-slate-50/70 transition-colors ${checked ? 'bg-sky-50/60' : ''}`}
                    >
                      {filesSubView === 'active' && (
                        <td className="py-3 pl-4 pr-2 align-middle">
                          <input
                            type="checkbox"
                            aria-label={`Select ${file.fileName}`}
                            checked={checked}
                            onChange={() => {
                              setSelectionMode(true);
                              toggleSelectFile(file.id);
                            }}
                            className="rounded border-slate-300 text-sky-600 cursor-pointer"
                          />
                        </td>
                      )}
                      <td className="py-3 px-3 align-middle max-w-[260px]">
                        <button
                          type="button"
                          onClick={() => {
                            if (selectionMode && filesSubView === 'active') {
                              toggleSelectFile(file.id);
                            } else {
                              setInspectedFileId(file.id);
                            }
                          }}
                          className="flex items-center gap-3 min-w-0 w-full text-left cursor-pointer group"
                        >
                          {file.thumbnailDataUrl ? (
                            <img
                              src={file.thumbnailDataUrl}
                              alt={file.fileName}
                              referrerPolicy="no-referrer"
                              className="w-8 h-8 rounded-lg object-cover border border-slate-200 shrink-0"
                            />
                          ) : (
                            <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                              <Icon className="w-4 h-4 text-slate-600" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 truncate group-hover:text-sky-700">
                              {file.fileName}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate sm:hidden tabular-nums">
                              {formatBytes(file.fileSize)} · #{file.telegramMessageId}
                              {file.sourceType === 'telegram_direct' ? ' · Telegram Direct' : ''}
                              {file.temporaryHold ? ' · Hold' : ''}
                            </div>
                            {file.sourceType === 'telegram_direct' && (
                              <div className="hidden sm:block text-[11px] text-slate-500 truncate">
                                Synced directly from Telegram
                              </div>
                            )}
                          </div>
                        </button>
                      </td>

                      {isColVisible('prefix') && (
                        <td className="py-3 px-3 align-middle font-mono text-slate-600 hidden md:table-cell max-w-[160px] truncate">
                          {prefixPath}
                        </td>
                      )}

                      {isColVisible('type') && (
                        <td className="py-3 px-3 align-middle font-mono text-slate-600 hidden lg:table-cell max-w-[160px] truncate">
                          {file.mimeType}
                        </td>
                      )}

                      {isColVisible('size') && (
                        <td className="py-3 px-3 align-middle font-mono text-slate-800 tabular-nums whitespace-nowrap">
                          {formatBytes(file.fileSize)}
                        </td>
                      )}

                      {isColVisible('generation') && (
                        <td className="py-3 px-3 align-middle font-mono text-slate-600 tabular-nums whitespace-nowrap hidden sm:table-cell">
                          #{file.telegramMessageId}
                        </td>
                      )}

                      {isColVisible('hold') && filesSubView === 'active' && (
                        <td className="py-3 px-3 align-middle whitespace-nowrap hidden md:table-cell">
                          {file.temporaryHold ? (
                            <span className="inline-flex items-center gap-1 text-amber-800 font-medium">
                              <Lock className="w-3.5 h-3.5 text-amber-600" />
                              <span>Protected</span>
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      )}

                      {isColVisible('date') && (
                        <td className="py-3 px-3 align-middle font-mono text-slate-600 tabular-nums whitespace-nowrap hidden xl:table-cell">
                          {new Date(
                            filesSubView === 'trash' && file.deletedAt
                              ? file.deletedAt
                              : file.uploadedAt
                          ).toLocaleDateString()}
                        </td>
                      )}

                      <td className="py-3 pl-3 pr-4 align-middle text-right whitespace-nowrap">
                        {filesSubView === 'active' ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              aria-label={`Inspect ${file.fileName}`}
                              onClick={() => setInspectedFileId(file.id)}
                              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                            >
                              <Info className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Preview ${file.fileName}`}
                              onClick={() => setPreviewFileId(file.id)}
                              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Download ${file.fileName}`}
                              onClick={() => void downloadFile(file.id)}
                              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Move ${file.fileName}`}
                              onClick={() => {
                                setMovingFile(file);
                                setMoveTargetId(
                                  activeFolders.find((f) => f.id !== file.folderId)?.id ?? 'root'
                                );
                              }}
                              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 hidden sm:inline-flex cursor-pointer"
                            >
                              <FolderInput className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Rename ${file.fileName}`}
                              onClick={() => setRenamingFile(file)}
                              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 hidden sm:inline-flex cursor-pointer"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(file.temporaryHold)}
                              aria-label={`Delete ${file.fileName}`}
                              title={
                                file.temporaryHold
                                  ? 'Protected by Temporary Hold'
                                  : `Delete ${file.fileName}`
                              }
                              onClick={() => setDeletingFile(file)}
                              className="p-1.5 rounded-lg text-slate-600 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void restoreFile(file.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Restore</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setPurgingFile(file)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-700 text-xs font-semibold hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Purge</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {filesSubView === 'active' && hasMoreRemote && session?.channel && (
          <div
            ref={loadMoreSentinelRef}
            className="px-5 py-3 border-t border-slate-100 bg-slate-50/60 flex justify-center"
          >
            <button
              type="button"
              disabled={loadingMoreFiles}
              onClick={() => void loadMoreFiles()}
              className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              {loadingMoreFiles ? 'Fetching older files from Telegram...' : 'Load More Files from Telegram'}
            </button>
          </div>
        )}
      </div>

      <TextPromptModal
        open={showNewFolder}
        title="Create Virtual Folder"
        label="Folder Name"
        submitLabel="Create Folder"
        onCancel={() => setShowNewFolder(false)}
        onSubmit={async (name) => {
          await createFolder(name, currentFolderId);
          setShowNewFolder(false);
        }}
      />

      <TextPromptModal
        open={Boolean(renamingFolder)}
        title="Rename Folder"
        label="New Folder Name"
        initialValue={renamingFolder?.name ?? ''}
        submitLabel="Save Name"
        onCancel={() => setRenamingFolder(null)}
        onSubmit={async (name) => {
          if (renamingFolder) await renameFolder(renamingFolder.id, name);
          setRenamingFolder(null);
        }}
      />

      <ConfirmationModal
        open={Boolean(deletingFolder)}
        title={`Delete folder "${deletingFolder?.name}"?`}
        message="This publishes a deletion tombstone to your Telegram storage channel so this folder stays deleted across all devices."
        confirmLabel="Delete Folder"
        destructive
        onCancel={() => setDeletingFolder(null)}
        onConfirm={async () => {
          if (deletingFolder) await deleteFolder(deletingFolder.id);
          setDeletingFolder(null);
        }}
      />

      <TextPromptModal
        open={Boolean(renamingFile)}
        title="Rename Object"
        label="Object Name"
        initialValue={renamingFile?.fileName ?? ''}
        submitLabel="Save Name"
        onCancel={() => setRenamingFile(null)}
        onSubmit={async (name) => {
          if (renamingFile) await renameFile(renamingFile.id, name);
          setRenamingFile(null);
        }}
      />

      {(movingFile || batchMoving) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="move-file-title"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 p-6">
            <h2 id="move-file-title" className="text-lg font-bold text-slate-900">
              {batchMoving
                ? `Move ${selectedFileIds.length} Selected Object(s)`
                : `Move "${movingFile?.fileName}"`}
            </h2>
            <label htmlFor="move-folder-select" className="block text-xs font-medium text-slate-700 mt-4 mb-1.5">
              Destination Prefix / Folder
            </label>
            <select
              id="move-folder-select"
              value={moveTargetId}
              onChange={(e) => setMoveTargetId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-900"
            >
              <option value="root">Root (/)</option>
              {activeFolders.map((f) => (
                <option key={f.id} value={f.id}>
                  {folderPathMap.get(f.id) || f.name}
                </option>
              ))}
            </select>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => {
                  setMovingFile(null);
                  setBatchMoving(false);
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (batchMoving) {
                    await batchMoveFiles(selectedFileIds, moveTargetId);
                    setBatchMoving(false);
                    setSelectionMode(false);
                  } else if (movingFile) {
                    await moveFile(movingFile.id, moveTargetId);
                    setMovingFile(null);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-sky-600 text-sm font-semibold text-white cursor-pointer"
              >
                Move
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmationModal
        open={Boolean(deletingFile)}
        title={`Move "${deletingFile?.fileName}" to Trash?`}
        message="A soft-delete tombstone will be published to your private channel. You can restore the object anytime from Trash."
        confirmLabel="Move to Trash"
        destructive
        onCancel={() => setDeletingFile(null)}
        onConfirm={async () => {
          if (deletingFile) await deleteFile(deletingFile.id);
          setDeletingFile(null);
        }}
      />

      <ConfirmationModal
        open={confirmBatchDelete}
        title={`Move ${selectedFileIds.length} object(s) to Trash?`}
        message="Objects protected by a Temporary Hold will be skipped automatically."
        confirmLabel="Move Selected to Trash"
        destructive
        onCancel={() => setConfirmBatchDelete(false)}
        onConfirm={async () => {
          await batchDeleteFiles(selectedFileIds);
          setConfirmBatchDelete(false);
          setSelectionMode(false);
        }}
      />

      <ConfirmationModal
        open={Boolean(purgingFile)}
        title={`Delete "${purgingFile?.fileName}" permanently from Telegram?`}
        message="This permanently removes the file message from your Telegram storage channel and clears it from your local index."
        confirmLabel="Purge from Telegram"
        destructive
        onCancel={() => setPurgingFile(null)}
        onConfirm={async () => {
          if (purgingFile) await purgeDeletedFile(purgingFile.id);
          setPurgingFile(null);
        }}
      />
    </div>
  );
}
